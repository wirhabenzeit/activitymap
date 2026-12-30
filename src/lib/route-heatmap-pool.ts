import type { ProjectedRoute } from '~/lib/route-heatmap';

type TileID = { z: number; x: number; y: number };
type Job = TileID & {
  id: number;
  resolve: (image: ImageBitmap | null) => void;
};
export type WorkerReply = {
  image: ImageBitmap | null;
  /** The worker could not draw, as opposed to an empty tile. */
  failed?: boolean;
};

/** Every worker holds a copy of the routes, so large libraries get fewer. */
const MAX_COPIED_BYTES = 16 * 1024 * 1024;

const defaultSize = () =>
  Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));

const createWorker = () =>
  new Worker(new URL('./route-heatmap.worker.ts', import.meta.url), {
    type: 'module',
  });

/**
 * A small pool of heatmap tile workers. Requests queue on the main thread and
 * each worker draws one tile at a time, so tiles the map aborts (e.g. while
 * zooming through levels) are dropped before any work is spent on them.
 *
 * Every request settles, also when its worker fails or the pool is terminated:
 * MapLibre shares a fixed number of image request slots between all sources,
 * and a request that never settles would keep its slot forever. Failed workers
 * are not used again; `onFailure` is called when none is left.
 */
export class RouteHeatmapPool {
  private workers = new Set<Worker>();
  private idle: Worker[] = [];
  private queue: Job[] = [];
  private running = new Map<Worker, Job>();
  private nextId = 0;
  private routes: ProjectedRoute[] | null = null;
  /** Workers that have not received `routes` yet. */
  private outdated = new Set<Worker>();
  private closed = false;

  constructor(
    private onFailure: () => void = () => undefined,
    private maxSize = defaultSize(),
    private create: () => Worker = createWorker,
  ) {}

  setRoutes(routes: ProjectedRoute[]) {
    if (this.closed) return;
    const bytes = routes.reduce((sum, r) => sum + r.points.byteLength, 0);
    const size = Math.max(
      1,
      Math.min(this.maxSize, Math.floor(MAX_COPIED_BYTES / Math.max(1, bytes))),
    );
    while (this.workers.size > size && this.idle.length > 0)
      this.remove(this.idle[0]!);
    // The rest are busy; replace them rather than wait with too many copies.
    for (const worker of [...this.workers].slice(size)) this.remove(worker);
    this.routes = routes;
    this.outdated = new Set(this.workers);
    try {
      while (this.workers.size < size) this.add();
    } catch (error) {
      console.error('Heatmap worker could not start', error);
    }
    if (this.workers.size === 0) this.fail();
    else this.pump();
  }

  drawTile(tile: TileID, signal?: AbortSignal): Promise<ImageBitmap | null> {
    return new Promise((resolve) => {
      if (signal?.aborted || this.workers.size === 0) {
        resolve(null);
        return;
      }
      const job: Job = { ...tile, id: this.nextId++, resolve };
      signal?.addEventListener(
        'abort',
        () => {
          const index = this.queue.indexOf(job);
          if (index >= 0) this.queue.splice(index, 1);
          resolve(null);
        },
        { once: true },
      );
      this.queue.push(job);
      this.pump();
    });
  }

  terminate() {
    this.closed = true;
    for (const worker of [...this.workers]) this.remove(worker);
    for (const job of this.queue) job.resolve(null);
    this.queue = [];
    this.routes = null;
  }

  private add() {
    const worker = this.create();
    worker.addEventListener('message', (event: MessageEvent<WorkerReply>) => {
      if (event.data.failed) this.retire(worker);
      else this.finish(worker, event.data.image);
    });
    // For example the script did not load.
    worker.addEventListener('error', () => this.retire(worker));
    this.workers.add(worker);
    this.outdated.add(worker);
    this.idle.push(worker);
  }

  private remove(worker: Worker) {
    worker.terminate();
    this.workers.delete(worker);
    this.outdated.delete(worker);
    this.idle = this.idle.filter((other) => other !== worker);
    this.running.get(worker)?.resolve(null);
    this.running.delete(worker);
  }

  private retire(worker: Worker) {
    if (!this.workers.has(worker)) return;
    this.remove(worker);
    if (this.workers.size === 0) this.fail();
  }

  private fail() {
    this.terminate();
    this.onFailure();
  }

  private finish(worker: Worker, image: ImageBitmap | null) {
    const job = this.running.get(worker);
    if (!job) return;
    this.running.delete(worker);
    job.resolve(image);
    this.idle.push(worker);
    this.pump();
  }

  private pump() {
    while (this.idle.length > 0 && this.queue.length > 0) {
      // Newest request first: it is most likely still on screen.
      const job = this.queue.pop()!;
      const worker = this.idle.pop()!;
      this.running.set(worker, job);
      // Routes travel with the next tile, so a set that is replaced before
      // the worker is free is never copied.
      if (this.outdated.delete(worker))
        worker.postMessage({ type: 'routes', routes: this.routes });
      if (this.outdated.size === 0) this.routes = null;
      const { id, z, x, y } = job;
      worker.postMessage({ type: 'tile', id, z, x, y });
    }
  }
}
