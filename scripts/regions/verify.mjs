// Checks places and a route with known countries and regions, through the tile
// Worker, against the built archive or, with --live, the deployed service:
//   pnpm regions:verify [--live]
import assert from 'node:assert/strict';
import { open } from 'node:fs/promises';

import { serve } from '../../cloudflare/tiles/index.mjs';
import config from '../../shared/regions.json' with { type: 'json' };
import {
  fetchRegionTile,
  placeRegions,
  routeRegions,
} from '../../src/server/places/region-tiles.ts';

const live = process.argv.includes('--live');
const name = `regions-${config.release}`;
if (!live) {
  const file = await open(
    new URL(`../../output/regions/${name}.pmtiles`, import.meta.url),
  );
  const bucket = {
    async get(_name, { range: { offset, length } }) {
      const { buffer, bytesRead } = await file.read(
        Buffer.alloc(length),
        0,
        length,
        offset,
      );
      return { arrayBuffer: () => buffer.buffer.slice(0, bytesRead) };
    },
  };
  const cache = { match: () => undefined, put: () => undefined };
  const context = { waitUntil: () => undefined };
  globalThis.fetch = (url, init) =>
    serve(new Request(url, init), bucket, cache, context);
}

const meta = await (await fetch(`${config.origin}/${name}.json`)).json();
assert.equal(meta.vector_layers[0].id, config.layer);
assert.match(meta.attribution, /OpenStreetMap.*Overture/);

/** Longitude, latitude, and every region the place is in or on the border of. */
const places = {
  Säntis: [9.34332, 47.24944, 'CH-AI CH-AR CH-SG'],
  Matterhorn: [7.65846, 45.97643, 'CH-VS IT-23'],
  Jungfrau: [7.96247, 46.53672, 'CH-BE CH-VS'],
  Dufourspitze: [7.86687, 45.93693, 'CH-VS'],
  Schneefernerkopf: [10.96966, 47.40523, 'AT-7 DE-BY'],
  Vaduz: [9.5215, 47.141, 'LI'],
  Bolzano: [11.35, 46.5, 'IT-32'],
  Geneva: [6.1466, 46.2017, 'CH-GE'],
  Ljubljana: [14.5, 46.05, 'SI'],
  'New York': [-73.97, 40.78, 'US-NY'],
  'Mid-Atlantic': [-40, 40, ''],
};
const found = await placeRegions(
  Object.values(places).map(([longitude, latitude]) => ({
    longitude,
    latitude,
  })),
  fetchRegionTile,
);
assert.deepEqual(
  Object.fromEntries(
    Object.keys(places).map((place, index) => [place, found[index].join(' ')]),
  ),
  Object.fromEntries(
    Object.entries(places).map(([place, [, , regions]]) => [place, regions]),
  ),
);
// Vaduz to Feldkirch, over the border at Schaanwald.
assert.deepEqual(
  await routeRegions(
    [
      [
        { longitude: 9.5215, latitude: 47.141 },
        { longitude: 9.6, latitude: 47.24 },
      ],
    ],
    fetchRegionTile,
  ),
  ['LI', 'AT-8'],
);
console.log(`${name}: ${found.length} places and a route are as expected.`);
process.exit(0);
