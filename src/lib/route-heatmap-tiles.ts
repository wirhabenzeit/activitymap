import { addProtocol } from 'maplibre-gl';

import type { ProjectedRoute } from '~/lib/route-heatmap';
import { RouteHeatmapPool } from '~/lib/route-heatmap-pool';

const PROTOCOL = 'activity-heatmap';
const pools = new Map<number, RouteHeatmapPool>();
let nextPoolId = 0;
let registered = false;

/** MapLibre protocols are global, so one handler serves every open heatmap. */
function registerProtocol() {
  if (registered) return;
  registered = true;
  addProtocol(PROTOCOL, async ({ url }, { signal }) => {
    const [pool, , z, x, y] = url
      .slice(`${PROTOCOL}://`.length)
      .split('/')
      .map(Number);
    const image = await pools
      .get(pool!)
      ?.drawTile({ z: z!, x: x!, y: y! }, signal);
    // MapLibre treats an empty image response as a tile without content.
    return { data: image ?? new ArrayBuffer(0) };
  });
}

export type RouteHeatmapTiles = {
  /** Replaces the drawn routes and returns the tile URL template for them. */
  setRoutes: (routes: ProjectedRoute[]) => string;
  dispose: () => void;
};

/** `onFailure` is called when this browser turns out unable to draw tiles. */
export function createRouteHeatmapTiles(
  onFailure: () => void,
): RouteHeatmapTiles {
  registerProtocol();
  const id = nextPoolId++;
  const pool = new RouteHeatmapPool(onFailure);
  pools.set(id, pool);
  let revision = 0;
  return {
    setRoutes(routes) {
      pool.setRoutes(routes);
      // A new URL per route set makes the map reload tiles it already has.
      return `${PROTOCOL}://${id}/${++revision}/{z}/{x}/{y}`;
    },
    dispose() {
      pools.delete(id);
      pool.terminate();
    },
  };
}
