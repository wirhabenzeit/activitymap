import assert from 'node:assert/strict';
import test from 'node:test';

import {
  firstLabelLayer,
  orderByCategory,
  projectRoutes,
} from './route-heatmap';
import { RouteHeatmapPool } from './route-heatmap-pool';

class FakeWorker extends EventTarget {
  sent: { type: string; id?: number; routes?: unknown }[] = [];
  terminated = false;
  postMessage(message: { type: string; id?: number }) {
    this.sent.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  reply(image: unknown, failed = false) {
    this.dispatchEvent(
      new MessageEvent('message', { data: { image, failed } }),
    );
  }
  get tiles() {
    return this.sent.filter(({ type }) => type === 'tile').map(({ id }) => id);
  }
  get routes() {
    return this.sent.filter(({ type }) => type === 'routes');
  }
}

const routesOf = (points: number) => [
  {
    color: '#ff0000',
    points: new Float32Array(points * 2),
    minX: 0,
    minY: 0,
    maxX: 1,
    maxY: 1,
  },
];
const poolOf = (size: number) => {
  const workers: FakeWorker[] = [];
  let failures = 0;
  const pool = new RouteHeatmapPool(
    () => failures++,
    size,
    () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    },
  );
  pool.setRoutes(routesOf(2));
  return { pool, workers, failures: () => failures };
};
const poolWithOneWorker = () => {
  const { pool, workers, failures } = poolOf(1);
  return { pool, worker: workers[0]!, failures };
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
  assert.equal(route.minX, 0.5);
  // Offsets from the route's top left corner.
  assert.deepEqual([...route.points.slice(0, 1), route.points[3]], [0, 0]);
  assert.ok(Math.abs(route.points[1]! - 0.25) < 1e-6);
  assert.equal(route.points[2], 0.25);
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
  assert.deepEqual(worker.tiles, [0]);
  worker.reply(image);
  assert.equal(await first, image);
  assert.deepEqual(worker.tiles, [0, 2]);
});

void test('an aborted queued tile settles and is never drawn', async () => {
  const { pool, worker } = poolWithOneWorker();
  void pool.drawTile(tile);
  const abort = new AbortController();
  const queued = pool.drawTile(tile, abort.signal);
  abort.abort();
  assert.equal(await queued, null);
  worker.reply(image);
  assert.equal(worker.tiles.length, 1);
});

void test('a worker that fails to start is not used again', async () => {
  const { pool, workers, failures } = poolOf(2);
  workers[1]!.dispatchEvent(new Event('error'));
  assert.ok(workers[1]!.terminated);
  assert.equal(failures(), 0);
  const drawn = pool.drawTile(tile);
  workers[0]!.reply(image);
  assert.equal(await drawn, image);
  assert.equal(workers[1]!.sent.length, 0);
});

void test('without a working worker every tile settles and the pool reports it', async () => {
  const { pool, worker, failures } = poolWithOneWorker();
  worker.dispatchEvent(new Event('error'));
  assert.equal(failures(), 1);
  assert.equal(await pool.drawTile(tile), null);

  const later = poolWithOneWorker();
  const pending = [later.pool.drawTile(tile), later.pool.drawTile(tile)];
  later.worker.reply(null, true);
  assert.deepEqual(await Promise.all(pending), [null, null]);
  assert.equal(later.failures(), 1);
});

void test('a busy worker only receives the latest routes', () => {
  const { pool, worker } = poolWithOneWorker();
  void pool.drawTile(tile);
  assert.equal(worker.routes.length, 1);
  const latest = routesOf(3);
  pool.setRoutes(routesOf(4));
  pool.setRoutes(latest);
  void pool.drawTile(tile);
  assert.equal(worker.routes.length, 1);
  worker.reply(image);
  assert.equal(worker.routes.length, 2);
  assert.equal(worker.routes[1]!.routes, latest);
});

void test('large libraries are copied to fewer workers', async () => {
  const { pool, workers } = poolOf(4);
  const running = [1, 2, 3, 4].map(() => pool.drawTile(tile));
  // 8 MB, of which the limit allows two copies.
  pool.setRoutes(routesOf(1024 * 1024));
  assert.equal(workers.filter(({ terminated }) => !terminated).length, 2);
  for (const worker of workers) if (!worker.terminated) worker.reply(image);
  assert.equal((await Promise.all(running)).filter(Boolean).length, 2);
  pool.setRoutes(routesOf(2));
  assert.equal(workers.filter(({ terminated }) => !terminated).length, 4);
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
