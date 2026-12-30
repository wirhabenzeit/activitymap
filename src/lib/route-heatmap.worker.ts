import { type ProjectedRoute, drawTile } from '~/lib/route-heatmap';
import type { WorkerReply } from '~/lib/route-heatmap-pool';

/**
 * Draws heatmap tiles off the main thread so map interaction stays smooth.
 * Messages: `routes` replaces the data; `tile` draws one tile and replies
 * with a transferable ImageBitmap (or null for an empty tile).
 */
type Request =
  | { type: 'routes'; routes: ProjectedRoute[] }
  | { type: 'tile'; id: number; z: number; x: number; y: number };

const scope = self as unknown as {
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<Request>) => void,
  ): void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

let routes: ProjectedRoute[] = [];

async function draw(tile: Extract<Request, { type: 'tile' }>) {
  const reply: WorkerReply = { image: null };
  try {
    const pixels = drawTile(routes, tile);
    // Not a canvas's transferToImageBitmap(): Safari uploads those to WebGL
    // with wrong colours and unblended edges.
    if (pixels) reply.image = await createImageBitmap(pixels);
  } catch (error) {
    console.error('Heatmap tile failed', error);
    reply.failed = true;
  }
  scope.postMessage(reply, reply.image ? [reply.image] : []);
}

scope.addEventListener('message', ({ data }) => {
  if (data.type === 'routes') {
    routes = data.routes;
    return;
  }
  void draw(data);
});
