// Integration check using the actual local PMTiles archives or deployed XYZ service.
import assert from 'node:assert/strict';
import { open } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

import config from '../../shared/ski-routes.json' with { type: 'json' };
import { serve } from './index.mjs';

let reads = 0;
const bucket = {
  async get(name, { range: { offset, length } }) {
    reads++;
    const file = await open(
      new URL('../../output/ski-routes/' + name, import.meta.url),
    );
    try {
      const { buffer, bytesRead } = await file.read(
        Buffer.alloc(length),
        0,
        length,
        offset,
      );
      return { arrayBuffer: () => buffer.buffer.slice(0, bytesRead) };
    } finally {
      await file.close();
    }
  },
};
const memory = new Map();
const cache = {
  match: (key) => memory.get(key)?.clone(),
  put: (key, value) => memory.set(key, value),
};
const live = process.argv.includes('--live');
const get = (url) =>
  live
    ? fetch(url)
    : serve(new Request(url), bucket, cache, { waitUntil: () => undefined });
const probes = {
  ch: [9.84, 46.8],
  at: [11.4, 47.26],
  fr: [6.87, 45.92],
  pyrenees: [-0.004, 42.87],
};
for (const region of config.regions) {
  const base = config.origin + '/ski-' + region + '-' + config.release;
  const response = await get(base + '.json');
  assert.equal(response.status, 200, base);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const meta = await response.json();
  assert.equal(meta.minzoom, config.minZoom);
  assert.equal(meta.maxzoom, config.maxZoom);
  assert.equal(meta.vector_layers[0].id, config.layer);
  assert.ok(meta.attribution);
  assert.deepEqual(meta.tiles, [base + '/{z}/{x}/{y}.mvt']);
  const [lng, lat] = probes[region];
  const [west, south, east, north] = meta.bounds;
  assert.ok(lng > west && lng < east && lat > south && lat < north);
  const x = Math.floor(((180 + lng) / 360) * 1024);
  const y = Math.floor(
    (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) * 512,
  );
  const tile = base + '/10/' + x + '/' + y + '.mvt';
  const result = await get(tile);
  assert.equal(result.status, 200, tile);
  assert.match(result.headers.get('content-type'), /vector-tile/);
  const data = await result.arrayBuffer();
  // Every MVT starts with the length-delimited layer field (3).
  assert.equal(new Uint8Array(data)[0], 0x1a, tile);
  if (!live) {
    const request = new Request(tile, {
      headers: { 'Accept-Encoding': 'gzip' },
    });
    for (const path of ['miss', 'hit']) {
      const encoded = await serve(request, bucket, cache, {
        waitUntil: () => undefined,
      });
      assert.equal(encoded.headers.get('Content-Encoding'), 'gzip', path);
      assert.deepEqual(
        gunzipSync(await encoded.arrayBuffer()),
        Buffer.from(data),
      );
    }
  }
  const before = reads;
  assert.deepEqual(await (await get(tile)).arrayBuffer(), data);
  assert.equal(reads, before);
  assert.equal((await get(base + '/10/0/0.mvt')).status, 204);
  assert.equal((await get(base + '/7/0/0.mvt')).status, 404);
  console.log(
    region,
    tile,
    data.byteLength,
    result.headers.get('content-encoding'),
  );
}
assert.equal((await get(config.origin + '/unlisted.json')).status, 404);
