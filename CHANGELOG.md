## [0.1.0] - 2026-11-28

- Initial release. Registers the `beavernet` provider; models are discovered
  dynamically from `GET /v1/models` on every refresh (alias entries filtered
  out), and the refreshed catalog is persisted so the provider is usable
  offline and in print mode.
