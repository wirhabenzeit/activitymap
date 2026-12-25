# Skitourenguru ski routes

The overlay is limited to admins (`ACTIVITYMAP_ADMIN_ATHLETE_IDS`) on web and
iOS until the publishers have agreed to its use. This hides it in the clients
only. The tile service itself stays public.

One optional overlay covers Switzerland, Austria with Bavaria and South Tyrol,
the French Alps, and the Pyrenees. The existing swisstopo service remains
independent. The Swiss Skitourenguru selection overlaps that service.

Use solid lines for ski sections, dots for walking and dashes for extra
caution where the source records these distinctions. In release v1 only the
Austrian dataset marks extra caution, and the Swiss dataset marks neither
caution nor walking. Outside the Austrian dataset, a solid line does not mean
that no extra caution is needed. The apps show no legend. Coverage is
incomplete.
No live avalanche assessment is provided. Verify local conditions, closures
and avalanche bulletins before planning a tour.

## Published sources

The [shared configuration](../shared/ski-routes.json) pins the tile release.
Each source has its own TileJSON with bounds, zoom limits, XYZ URL and credit.
Both MapLibre clients can overzoom the level 14 tiles. All geometry is
preprocessed offline. The clients never need the original files.

| Source at [e0bb9fd4](https://github.com/skitourenguru/Routes/tree/e0bb9fd4e90ec9e49ba614f81b44e5b26fef4df6) | Lines in release v1 | Terms                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------- | ------------------: | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [Switzerland](https://tiles.activitymap.cc/ski-ch-e0bb9fd4-v1.json)                                         |              12,579 | ©swisstopo, SAC, Skitourenguru · [swisstopo OGD](https://www.swisstopo.admin.ch/de/nutzungsbedingungen-kostenlose-geodaten-und-geodienste) |
| [Austria, Bavaria and South Tyrol](https://tiles.activitymap.cc/ski-at-e0bb9fd4-v1.json)                    |              10,412 | © ÖAV, DAV, AVS – Ski Touring Routes for Austria, Germany and South Tyrol, [CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/) |
| [French Alps](https://tiles.activitymap.cc/ski-fr-e0bb9fd4-v1.json)                                         |              11,156 | Petzl Foundation in cooperation with Skitourenguru GmbH · [CC BY-ND 4.0](https://download.skitourenguru.com/public/License.html)           |
| [Pyrenees](https://tiles.activitymap.cc/ski-pyrenees-e0bb9fd4-v1.json)                                      |               1,004 | Same Petzl Foundation and Skitourenguru [terms and disclaimer](https://download.skitourenguru.com/public/License.html)                     |

Counts refer to source records rendered at maximum tile zoom. A line may
consist of multiple parts. The data providers make no guarantee of accuracy
or completeness. Attribution is carried in each archive and served by the
Worker. Keep it available on the map.

## Selection and conversion

- Pin the [regional terms](https://github.com/skitourenguru/Routes/blob/e0bb9fd4e90ec9e49ba614f81b44e5b26fef4df6/README.md#b-regions)
  and checksums in the [importer](../scripts/ski-routes/build.py). Exclude
  the private Italian package, other unreviewed folders and section C's
  combined download. The overlay never calls Skitourenguru's map services.
- For the raw Swiss and Austrian snapshots, render the union of referenced
  segments once. Skip any composition marked non-ski or containing a non-ski
  segment. Skip explicit publication exclusions at either level. Stop on
  unknown target rules. The two pinned releases lack both `target` and
  `publish`. This release treats their absence as no per-record exclusion
  under the regional grants. This is an interpretation. The optional
  `publish` field in [specification 1.0.6, §§3.19 and 4.12](https://github.com/skitourenguru/Routes/blob/e0bb9fd4e90ec9e49ba614f81b44e5b26fef4df6/Doc/Skitouring_Network_Specification_1.0.6.pdf)
  describes a restrictive default. Recheck this on each refresh.
- Austria has 1,541 unreferenced segments including 14 empty ones. One
  referenced 1 cm connector (12590) collapses at tile resolution and is
  omitted. No alternative paths are drawn to bridge gaps.
- For the [French Alps](https://download.skitourenguru.com/public/France-Alps/)
  and [Pyrenees](https://download.skitourenguru.com/public/France-Pyrenees/),
  use the publisher's 24 December 2026 smoothed SQLite networks with foot
  sections included. Never smooth the raw French lines locally.
- Transform to longitude/latitude and encode only the display geometry,
  segment ID and line type. Tippecanoe clips and quantizes coordinates with
  line simplification disabled. The release treats rendering conversions as
  technical changes under [CC BY-ND §2(a)(4)](https://creativecommons.org/licenses/by-nd/4.0/legalcode.en).
  No separate permission for adapted data was obtained. Keep regions separate
  and review any changes to filtering, geometry or licensing before updating.

## Build and verify

Run the manual [Build ski route tiles](../.github/workflows/ski-routes.yml)
workflow to produce verified archives without production credentials. To
build locally, use Node 22.12 or later, pnpm, uv and Tippecanoe (tested with 2.79.0).
From the repository root run

```sh
pnpm --dir cloudflare/tiles install --frozen-lockfile
uv run --with pyproj --with shapely --with pmtiles --with mapbox-vector-tile scripts/ski-routes/test_build.py
uv run scripts/ski-routes/build.py
node cloudflare/tiles/verify.mjs
pnpm map-catalog:generate
pnpm map-catalog:check
```

The build caches verified inputs under `output/ski-routes`. It checks
geometry, references, projections and attribution and decodes every maximum
zoom tile to compare IDs and line types with the input selection. The local service check
uses real archives, simulates R2 range reads and checks map coverage, cache
reuse, missing tiles and invalid paths.

## Refresh and rollback

The private R2 bucket and Worker are both named `activitymap-ski-tiles`.
The public endpoint accepts only the declared tilesets. No user account,
GPS track or API credential is needed. Tile coordinates reveal viewed areas.
Request logging is disabled on this Worker.

For a refresh, pin the new inputs and a new release ID. Never overwrite an
existing release. Keep prior archive names in the Worker's allowlist while
installed clients still use them. Build and verify before uploading. With a
Cloudflare account authorized for the bucket and domain, run

```sh
release=$(node -p "require('./shared/ski-routes.json').release")
for file in output/ski-routes/ski-*-"$release".pmtiles; do
  pnpm dlx wrangler@4 r2 object put "activitymap-ski-tiles/${file##*/}" --file "$file" --remote || exit 1
done
pnpm dlx wrangler@4 deploy --config cloudflare/tiles/wrangler.jsonc
node cloudflare/tiles/verify.mjs --live
node scripts/verify-ski-routes.mjs
```

Check cold and cached downloads, attribution, layer ordering, style reloads
and saved visibility in both clients. Roll back by restoring the preceding
Worker deployment and client configuration. To withdraw a region, remove
its archive from the Worker allowlist before deleting its object. Clients
may retain previously downloaded tiles for up to a day.
