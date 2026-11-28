// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 synth-mania
/**
 * beavernet — pi provider for BeaverNet (https://net.beaverai.org/).
 *
 * BeaverNet is a community pool of LLM compute served through one
 * OpenAI-compatible API. The catalog is volatile (models are listed, retired
 * and aliased constantly), so models are discovered dynamically from
 * GET /v1/models on every refresh rather than pinned in models.json.
 * Refreshed catalogs are persisted to models-store.json (like the built-in
 * catalogs) so the provider is usable in print mode and offline; every
 * successful network refresh overwrites the stored entry.
 *
 * Alias entries (is_alias: true) are filtered out: they are alternate names
 * for an already-listed canonical model (alias_of -> the canonical id), not
 * separate compute.
 *
 * Config: run /login and pick beavernet — the key is stored in auth.json
 * (never in this extension). Rotating the key? Run /login again.
 */
import type { ExtensionAPI, ProviderModelConfig } from "@earendil-works/pi-coding-agent";

const BASE_URL = "https://net.beaverai.org/v1";

const DEFAULT_CONTEXT_WINDOW = 128000;
const DEFAULT_MAX_TOKENS = 16384;

interface RawBeaverModel {
	id?: unknown;
	is_alias?: unknown;
	limits?: { context_length?: unknown; max_tokens?: unknown } | null;
	capabilities?: { vision?: unknown } | null;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function asPositiveInt(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? Math.floor(value)
		: undefined;
}

function mapModel(raw: RawBeaverModel): ProviderModelConfig | undefined {
	const id = typeof raw?.id === "string" ? raw.id.trim() : "";
	if (!id) return undefined;
	const limits = asRecord(raw.limits);
	const capabilities = asRecord(raw.capabilities);
	const vision = capabilities?.vision === "verified";
	const contextWindow = asPositiveInt(limits?.context_length) ?? DEFAULT_CONTEXT_WINDOW;
	const maxTokens = asPositiveInt(limits?.max_tokens) ?? DEFAULT_MAX_TOKENS;
	return {
		id,
		name: id,
		reasoning: false,
		input: vision ? ["text", "image"] : ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow,
		maxTokens,
	};
}

export default function (pi: ExtensionAPI) {
	// Last successfully fetched catalog (process-local). Used as a fallback
	// when there is no persisted snapshot to restore.
	let lastKnown: ProviderModelConfig[] = [];

	pi.registerProvider("beavernet", {
		name: "BeaverNet",
		baseUrl: BASE_URL,
		api: "openai-completions",
		async refreshModels(context) {
			// Cache-only phase: no network. Restore the persisted snapshot (or
			// this process's last fetch); the composer applies what we return.
			if (!context.allowNetwork || context.signal.aborted) {
				const stored = context.stored?.models?.filter((model) => model.provider === "beavernet");
				if (stored && stored.length > 0) return stored as ProviderModelConfig[];
				return lastKnown;
			}

			const credential = context.credential;
			const key = credential?.type === "api_key" ? credential.key : undefined;
			if (!key) throw new Error("BeaverNet: no API key configured — run /login");

			const baseUrl = context.baseUrl ?? BASE_URL;
			let response: Response;
			try {
				response = await fetch(`${baseUrl}/models`, {
					headers: { Authorization: `Bearer ${key}` },
					signal: context.signal,
				});
			} catch (error) {
				throw new Error(
					`BeaverNet model catalog request failed: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
			if (!response.ok) throw new Error(`BeaverNet /v1/models returned HTTP ${response.status}`);

			const body = await response.json().catch(() => undefined);
			const data = asRecord(body)?.data;
			if (!Array.isArray(data)) throw new Error("BeaverNet /v1/models returned an unexpected body");
			const models = data
				.filter((raw) => raw && (raw as RawBeaverModel).is_alias !== true)
				.map((raw) => mapModel(raw as RawBeaverModel))
				.filter((model): model is ProviderModelConfig => model !== undefined);

			// Persist the refreshed catalog (full models, same shape as other
			// refreshed providers) so the provider is usable offline and in
			// print mode. A newer refresh overwrites this.
			const persisted = models.map((model) => ({
				...model,
				type: "chat",
				api: "openai-completions",
				provider: "beavernet",
				baseUrl: BASE_URL,
			}));
			await context.publish({ persist: { models: persisted, checkedAt: Date.now() } });

			lastKnown = models;
			return models;
		},
	});
}
