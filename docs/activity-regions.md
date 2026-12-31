# Countries and regions

Every activity names the countries and regions its route visited, and every
matched place the ones it lies in ([#716](https://github.com/wirhabenzeit/activitymap/issues/716)).
Both come from one set of boundaries, read while the backend matches places.

| Where             | Field                                                 | Meaning                                                 |
| ----------------- | ----------------------------------------------------- | ------------------------------------------------------- |
| Activity          | `placeMatches.regions`                                | Regions of the route, in the order it first enters them |
| Place             | `placeMatches.places[].regions`                       | Regions of the place, every side of a border, sorted    |
| Shown to a person | `activityRegions` (web), `PlaceLibrary.regions` (iOS) | The route's regions and those of its visited places     |

The fields are optional. Absent means not determined yet; `[]` means that there
are none (the high seas, or a virtual activity, whose route is not where the
person was). Clients that do not know them ignore them.

They are used by the Places columns and filters, the activity filters, and the
Countries tile and recap card in Stats, whose rules are in
[stats-rules.md](../shared/stats-rules.md#countries-and-regions). `knownRegions`
(web) and `PlaceLibrary.visitedRegions` (iOS) tell "not determined yet" apart
from "none" there. Shared yearly stats hold only how many countries
there were, never which.

## Codes and names

A code is ISO 3166-2 (`CH-GR`): canton, Land, _regione_, state. It is ISO 3166-1
(`LI`, `SI`) where the regions have no code, or where they are municipalities
(median below 500 km²).

Names are in `shared/region-names.json`: the local name in Latin script, else
the English one. The iOS app has a copy, which a unit test compares. Country
names come from the platform, in English.

Areas that Overture codes as disputed are left out, except those with an
ISO 3166-1 code of their own (`ISO_CODES` in the build script): unknown rather
than decided here.

## Rules

- **Place:** in the region, or within 10 m of it. Summits on a border are mapped
  a few metres off it. A summit on one side of a border belongs to that side:
  the Zugspitze's mapped point is only in Bavaria.
- **Route:** looked up every 25 m travelled; gaps in the recording are not. A
  region counts from 100 m inside it, and the region of the start always.
- **Virtual activity:** visits no region. Its places keep theirs, but clients do
  not count them for the activity.
- **Added place:** looked up when its owner adds it. One that could not be looked
  up, or that the catalogue has moved since, is looked up again with the
  activity's next match, or by itself when the activity has no route.

The rules are in `src/server/places/region-tiles.ts`. After a change to them, or
to the boundaries, raise `release` in `shared/regions.json`: each match records
its release, and matches with another one are made again.

## Boundaries

The source is the divisions theme of
[Overture Maps](https://docs.overturemaps.org/guides/divisions/), mostly
OpenStreetMap, under the [ODbL](https://opendatacommons.org/licenses/odbl/).
Both are credited on the map beside the places. Land and territorial waters are
used, unsimplified.

`scripts/regions/build.py` cuts them into vector tiles of one zoom level. They
are served by the tile Worker in `cloudflare/tiles` from the bucket that also
holds the ski routes. Only the backend reads them.

```sh
uv run scripts/regions/build.py   # about a minute after the 700 MB download
pnpm --dir cloudflare/tiles install --frozen-lockfile
pnpm regions:verify               # places and a route with known regions
```

## Publishing

With a Cloudflare account authorized for the bucket and domain:

```sh
name=regions-$(node -p "require('./shared/regions.json').release").pmtiles
pnpm dlx wrangler@4 r2 object put "activitymap-ski-tiles/$name" --file "output/regions/$name" --remote
pnpm dlx wrangler@4 deploy --config cloudflare/tiles/wrangler.jsonc
pnpm regions:verify --live
```

Do this before the backend that names the release is deployed. Otherwise
matches are published without regions, and are made again later: nothing is
lost, but the work is done twice.

Matches without the current boundaries are asked for by each owner's sweep,
within about a week. To ask for them at once, run this in `backend` after the
deployment:

```sh
pnpm exec convex run catalogue:fillMissing --prod
```

Existing places stay visible meanwhile.

## New boundaries

Boundaries rarely change; there is no schedule. Set `source` to a current
[Overture release](https://docs.overturemaps.org/release-calendar/) (only recent
ones can be downloaded) and `release` to its date with `-v1`, then build, verify
and publish. The build is deterministic; check the difference of
`shared/region-names.json`. Keep the preceding archive in the bucket until every
match is made again, so that a rollback only needs the previous
`shared/regions.json`, with the Worker deployed from it.
