import assert from 'node:assert/strict';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

import {
  type ReadRegionTile,
  decodeRegionTile,
  placeRegions,
  routeRegions,
} from './region-tiles';
import fixture from './region-tiles.fixture.json';

// Four tiles of the published release: Säntis, Liechtenstein and Zermatt.
const tiles = new Map(Object.entries(fixture));
const read: ReadRegionTile = async (x, y) => {
  const tile = tiles.get(`${x}/${y}`);
  if (!tile) throw new Error(`No fixture for ${x}/${y}`);
  return decodeRegionTile(gunzipSync(Buffer.from(tile, 'base64')));
};
const point = (longitude: number, latitude: number) => ({
  longitude,
  latitude,
});

void test('places on a border belong to every side, others to one', async () => {
  assert.deepEqual(
    await placeRegions(
      [
        point(9.34332, 47.24944), // Säntis: three cantons meet
        point(7.65846, 45.97643), // Matterhorn: two countries
        point(7.86687, 45.93693), // Dufourspitze: 130 m from Italy
        point(9.5215, 47.141), // Vaduz: a country without named regions
      ],
      read,
    ),
    [['CH-AI', 'CH-AR', 'CH-SG'], ['CH-VS', 'IT-23'], ['CH-VS'], ['LI']],
  );
  assert.deepEqual(await placeRegions([], read), []);
});

void test('a route lists its regions in the order it enters them', async () => {
  assert.deepEqual(
    await routeRegions(
      [
        [point(9.5215, 47.141), point(9.6, 47.24)],
        [point(9.45, 47.15), point(9.46, 47.15)],
      ],
      read,
    ),
    ['LI', 'AT-8', 'CH-SG'],
  );
});

void test('a route crossing a border for a few metres stays in one region', async () => {
  // The Rhine south of Vaduz is the border; find the crossing on a parallel.
  let west = 9.48;
  let east = 9.5215;
  while (east - west > 1e-6) {
    const middle = (west + east) / 2;
    const [codes] = await placeRegions([point(middle, 47.141)], read);
    if (codes!.includes('LI') && codes!.length === 1) east = middle;
    else west = middle;
  }
  const metres = (value: number) => value / 75_700;
  const start = east + metres(500);
  const strays = (length: number) =>
    routeRegions(
      [
        [
          point(start, 47.141),
          point(east - metres(length), 47.141),
          point(start, 47.141),
        ],
      ],
      read,
    );
  assert.deepEqual(await strays(30), ['LI']);
  assert.deepEqual(await strays(300), ['LI', 'CH-SG']);
});

void test('the start counts however short the route is', async () => {
  assert.deepEqual(await routeRegions([[point(9.5215, 47.141)]], read), ['LI']);
  assert.deepEqual(await routeRegions([], read), []);
});

void test('the high seas are in no region, and a failed read is an error', async () => {
  assert.deepEqual(await placeRegions([point(-40, 40)], async () => []), [[]]);
  await assert.rejects(routeRegions([[point(-40, 40)]], read), /No fixture/);
  assert.throws(() => decodeRegionTile(Uint8Array.of(0x1a, 200)), /Truncated/);
});

void test('only travelled distance counts after the start', async () => {
  const vaduz = point(9.5215, 47.141);
  const start = [point(9.45, 47.15)];
  // Samples between time gaps, without any distance recorded there.
  assert.deepEqual(
    await routeRegions([start, [vaduz], [vaduz], [vaduz], [vaduz]], read),
    ['CH-SG'],
  );
  // Short pieces between gaps add up.
  const piece = [vaduz, point(9.5215 + 40 / 75_700, 47.141)];
  assert.deepEqual(await routeRegions([start, piece, piece], read), ['CH-SG']);
  assert.deepEqual(await routeRegions([start, piece, piece, piece], read), [
    'CH-SG',
    'LI',
  ]);
  // A start at sea gives no other region the exception.
  assert.deepEqual(
    await routeRegions([[point(-40, 40)], [vaduz]], async (x, y) =>
      x < 500 ? [] : read(x, y),
    ),
    [],
  );
});
