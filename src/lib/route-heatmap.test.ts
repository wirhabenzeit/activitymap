import assert from 'node:assert/strict';
import test from 'node:test';

import {
  firstLabelLayer,
  orderByCategory,
  projectRoutes,
} from './route-heatmap';
import { RouteHeatmapPool } from './route-heatmap-pool';

class FakeWorker extends EventTarget {
  sent: { type: string; id?: number }[] = [];
  terminated = false;
  postMessage(message: { type: string; id?: number }) {
    this.sent.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  reply(image: unknown) {
    const id = this.sent.at(-1)?.id;
    this.dispatchEvent(new MessageEvent('message', { data: { id, image } }));
  }
}

const poolWithOneWorker = () => {
  const worker = new FakeWorker();
  const pool = new RouteHeatmapPool(1, () => worker as unknown as Worker);
  return { pool, worker };
};
const tile = { z: 1, x: 0, y: 0 };
const image = { width: 512 } as ImageBitmap;

void test('routes project to web mercator with their bounds', () => {
  const [route, ...rest] = projectRoutes([
    {
      color: '#ff0000',
      coordinates: [
        [0, 0],
        [90, 66.51326],
      ],
    },
    { color: '#ff0000', coordinates: [[0, 0]] },
  ]);
  assert.equal(rest.length, 0, 'a single point is not a route');
  assert.ok(route);
  assert.deepEqual([...route.points.slice(0, 2)], [0.5, 0.5]);
  assert.equal(route.maxX, 0.75);
  assert.ok(Math.abs(route.minY - 0.25) < 1e-6);
  assert.equal(route.maxY, 0.5);
});

void test('categories stack in one order, also when equally common', () => {
  const order = (colors: string[]) =>
    orderByCategory(colors.map((color) => ({ color }))).map((r) => r.color);
  assert.deepEqual(order(['b', 'a', 'c', 'a', 'b']), ['a', 'a', 'b', 'b', 'c']);
  assert.deepEqual(order(['a', 'b', 'c', 'b', 'a']), ['a', 'a', 'b', 'b', 'c']);
});

void test('the heatmap goes below the main block of labels', () => {
  const layers = [...'fslsssfsRs'].map((type, i) => ({
    id: type === 'R' ? 'routes' : `${type}${i}`,
    type: type === 's' ? 'symbol' : 'fill',
  }));
  assert.equal(firstLabelLayer(layers, 'routes'), 's3');
  assert.equal(firstLabelLayer([{ id: 'a', type: 'raster' }], 'x'), undefined);
});

void test('a worker draws one tile at a time, newest request first', async () => {
  const { pool, worker } = poolWithOneWorker();
  const first = pool.drawTile(tile);
  void pool.drawTile(tile);
  void pool.drawTile(tile);
  assert.deepEqual(
    worker.sent.map(({ id }) => id),
    [0],
  );
  worker.reply(image);
  assert.equal(await first, image);
  assert.deepEqual(
    worker.sent.map(({ id }) => id),
    [0, 2],
  );
});

void test('an aborted queued tile settles and is never drawn', async () => {
  const { pool, worker } = poolWithOneWorker();
  void pool.drawTile(tile);
  const abort = new AbortController();
  const queued = pool.drawTile(tile, abort.signal);
  abort.abort();
  assert.equal(await queued, null);
  worker.reply(image);
  assert.equal(worker.sent.length, 1);
});

void test('a failed tile settles and frees its worker', async () => {
  const { pool, worker } = poolWithOneWorker();
  const failed = pool.drawTile(tile);
  worker.dispatchEvent(new Event('error'));
  assert.equal(await failed, null);
  void pool.drawTile(tile);
  assert.equal(worker.sent.length, 2);
});

void test('terminating settles running, queued and later tiles', async () => {
  const { pool, worker } = poolWithOneWorker();
  const pending = [pool.drawTile(tile), pool.drawTile(tile)];
  pool.terminate();
  assert.ok(worker.terminated);
  assert.deepEqual(await Promise.all([...pending, pool.drawTile(tile)]), [
    null,
    null,
    null,
  ]);
});
