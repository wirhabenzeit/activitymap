# Shared client configuration

`map-catalog.json` contains only declarative map sources that both web and native clients can render: stable IDs, labels, URLs, attribution, tile sizes, visibility defaults, and opacity.

Platform implementations compose this catalogue with native additions. For example, the web client adds the React-based Friflyt GeoJSON layer, while iOS adds Mapbox Standard. Component types, bundled asset paths, SDK layer code, icons, and gestures do not belong in the shared file.

`ski-routes.json` supplies the regional Skitourenguru TileJSON release, zoom range and legend for both clients and the tile Worker. See [ski route tiles](../docs/skitourenguru-overlay-plan.md) for the release procedure.

After changing either configuration, run `pnpm map-catalog:generate`. CI runs `pnpm map-catalog:check` to validate the data and ensure the committed Swift representation is current.

`parity/` holds synthetic, versioned map/list behavior fixtures shared by web and native tests. See [the fixture guide](parity/README.md) and [the behavior contract](../docs/map-list-parity-contract.md). These are portable data and expected outcomes, not shared UI code or complete API DTOs.

`stats-tiles.json` lists the stats tiles in their sections (Now, This year, Patterns), with their bento spans, time windows, which tiles get the large headline, and the one toggle each tile offers. `stats-rules.md` pins how each tile's numbers are computed, and `stats-fixtures/` holds activities with the numbers both clients must produce from them. Rendering, charts and interaction stay native. After changing the tiles, run `pnpm stats-tiles:generate`; CI runs `pnpm stats-tiles:check`. The same command generates the yearly recap's settings from `stats-recap.json`.

`ingestion-status-fixtures.v1.json` holds named server import-status scenarios: the read-model input, the exact `GET /api/v1/ingestion-status` data derived from it, and what each client should tell the user. See [the ingestion status guide](../docs/ingestion-status.md).

`presentation/` extends the same boundary to recurring meaning: semantic action/metric IDs, sport/category membership, message references and translator context. Its generated native String Catalog, typed resources, platform glyph metadata and TypeScript adapters retain native rendering. See [the presentation contract and migration inventory](presentation/README.md). Run `pnpm presentation:generate`; `pnpm check:generated` validates the catalog and committed resources, including the deliberate sport artwork.
