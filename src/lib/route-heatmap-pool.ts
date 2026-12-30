import type { ProjectedRoute } from '~/lib/route-heatmap';

type TileID = { z: number; x: number; y: number };
type Job = TileID & {
  id: number;
  resolve: (image: ImageBitmap | null) => void;
  signal?: AbortSignal;
};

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
 * and a request that never settles would keep its slot forever.
 */
export class RouteHeatmapPool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: Job[] = [];
  private running = new Map<Worker, Job>();
  private nextId = 0;

  constructor(size = defaultSize(), create: () => Worker = createWorker) {
    for (let i = 0; i < size; i++) {
      const worker = create();
      worker.addEventListener(
        'message',
        (event: MessageEvent<{ id: number; image: ImageBitmap | null }>) =>
          this.finish(worker, event.data.image),
      );
      worker.addEventListener('error', () => this.finish(worker, null));
      this.workers.push(worker);
      this.idle.push(worker);
    }
  }

  setRoutes(routes: ProjectedRoute[]) {
    // Structured clone copies the typed arrays; the caller keeps its copy.
    for (const worker of this.workers)
      worker.postMessage({ type: 'routes', routes });
  }

  drawTile(tile: TileID, signal?: AbortSignal): Promise<ImageBitmap | null> {
    return new Promise((resolve) => {
      if (signal?.aborted || this.workers.length === 0) {
        resolve(null);
        return;
      }
      const job: Job = { ...tile, id: this.nextId++, resolve, signal };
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
    for (const worker of this.workers) worker.terminate();
    for (const job of [...this.queue, ...this.running.values()])
      job.resolve(null);
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.running.clear();
  }

  private finish(worker: Worker, image: ImageBitmap | null) {
    const job = this.running.get(worker);
    // An error outside a job, such as a failed script load, has none to end.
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
      const { id, z, x, y } = job;
      worker.postMessage({ type: 'tile', id, z, x, y });
    }
  }
}
