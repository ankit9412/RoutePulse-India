# Offline Test Fixtures (`fixture_offline`)

> **WARNING — NOT LIVE DATA**
>
> Files in this directory are strictly labeled `fixture_offline` for **local automated tests and offline UI development only**.
>
> - RoutePulse India **never** loads or auto-serves these fixtures in production.
> - Normal `npm run ingest` and `POST /api/refresh` runs only query live public endpoints (and record honest `blocked` / `error` / `missing` states when a feed is gated or unreachable).
> - To load this fixture dataset manually for offline inspection, you must pass the explicit CLI flag `npm run ingest:fixtures` (which writes `[FIXTURE_OFFLINE]` markers into every record's `confidence_note` and displays an amber banner in the UI).
