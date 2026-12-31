import config from '../../../shared/regions.json';
import type { PlacePoint } from './types';

/**
 * Which countries and regions a point or a route lies in, from the boundary
 * tiles scripts/regions/build.py makes. Plain TypeScript without packages:
 * the ingestion worker runs it.
 *
 * All tiles have one zoom level. Neighbouring regions share the exact line
 * between them, so inside a tile every point on land lies in one region.
 */

/** Names the boundaries in use. Activities tagged with others are tagged
 * again (convex/ingestion.ts, `regionsOwed`). */
export const REGION_RELEASE = config.release;

/** A place this near a region belongs to it too: summits and passes on a
 * border are mapped a few metres off it. */
const PLACE_TOLERANCE_M = 10;
/** A route is looked up this often along its length... */
const ROUTE_STEP_M = 25;
/** ...and visits a region when this much of it is inside: more than a
 * recording strays over a border it only runs along for a moment. */
const ROUTE_LEAST_M = 100;
/** About 13,000 km of tiles; no recording comes near it. */
const MAX_TILES = 512;
/** As the contract allows (src/contracts/activity-places.ts). */
const MAX_REGIONS = 64;
const PARALLEL_READS = 8;

const SIZE = 2 ** config.zoom;
const EQUATOR_M = 40_075_016.7;

type RegionArea = { code: string; rings: Int32Array[] };
export type RegionTile = RegionArea[];
/** Reads one tile, `[]` where there is none (the high seas). */
export type ReadRegionTile = (x: number, y: number) => Promise<RegionTile>;

const text = new TextDecoder();

/** Decodes the polygons and their `code` from a vector tile. */
export function decodeRegionTile(bytes: Uint8Array): RegionTile {
  let position = 0;
  const varint = () => {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = bytes[position++];
      if (byte === undefined) throw new Error('Truncated region tile');
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
    }
  };
  /** Calls `visit` for each field up to `end`, and skips what it leaves. */
  const fields = (end: number, visit: (field: number, end: number) => void) => {
    while (position < end) {
      const key = varint();
      const wire = key & 7;
      if (wire === 0) varint();
      else if (wire === 2) {
        const length = varint();
        const next = position + length;
        if (next > end) throw new Error('Truncated region tile');
        visit(key >> 3, next);
        position = next;
      } else throw new Error('Unexpected region tile field');
    }
  };
  const areas: { value: number; rings: Int32Array[] }[] = [];
  const codes: string[] = [];
  const delta = () => {
    const value = varint();
    return value & 1 ? -(value + 1) / 2 : value / 2;
  };
  const geometry = (end: number) => {
    const rings: Int32Array[] = [];
    let points: number[] = [];
    let x = 0;
    let y = 0;
    while (position < end) {
      const command = varint();
      if ((command & 7) === 7) {
        rings.push(Int32Array.from(points));
        points = [];
        continue;
      }
      for (let count = command >> 3; count > 0; count--)
        points.push((x += delta()), (y += delta()));
    }
    return rings;
  };
  fields(bytes.length, (_layer, layerEnd) =>
    fields(layerEnd, (field, end) => {
      if (field === 2) {
        const area = { value: 0, rings: [] as Int32Array[] };
        fields(end, (part, partEnd) => {
          if (part === 2) {
            varint();
            area.value = varint();
          } else if (part === 4) area.rings = geometry(partEnd);
        });
        areas.push(area);
      } else if (field === 4)
        fields(end, (_type, valueEnd) =>
          codes.push(text.decode(bytes.subarray(position, valueEnd))),
        );
    }),
  );
  return areas.map(({ value, rings }) => ({ code: codes[value]!, rings }));
}

/** The point's tile, and where in it the point lies. */
function locate({ longitude, latitude }: PlacePoint) {
  const radians = (Math.max(-85, Math.min(85, latitude)) * Math.PI) / 180;
  const column = (((longitude / 360 + 0.5) % 1) + 1) % 1;
  const x = column * SIZE;
  const y = (0.5 - Math.asinh(Math.tan(radians)) / (2 * Math.PI)) * SIZE;
  const tileX = Math.floor(x);
  const tileY = Math.floor(y);
  return {
    tileX,
    tileY,
    key: tileX * SIZE + tileY,
    x: (x - tileX) * config.extent,
    y: (y - tileY) * config.extent,
    unitM: (EQUATOR_M * Math.cos(radians)) / (SIZE * config.extent),
  };
}
type Located = ReturnType<typeof locate>;

/** Even-odd over all rings, so holes need no special care. */
function contains({ rings }: RegionArea, { x, y }: Located) {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const ay = ring[i + 1]!;
      const by = ring[j + 1]!;
      if (
        ay > y !== by > y &&
        x < ring[i]! + ((y - ay) / (by - ay)) * (ring[j]! - ring[i]!)
      )
        inside = !inside;
    }
  return inside;
}

function near({ rings }: RegionArea, { x, y, unitM }: Located) {
  const limit = (PLACE_TOLERANCE_M / unitM) ** 2;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const ax = ring[j]!;
      const ay = ring[j + 1]!;
      const dx = ring[i]! - ax;
      const dy = ring[i + 1]! - ay;
      const along = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1);
      const t = Math.max(0, Math.min(1, along));
      if ((x - ax - dx * t) ** 2 + (y - ay - dy * t) ** 2 <= limit) return true;
    }
  return false;
}

/** Reads the tiles the points lie in, each once. */
async function readTiles(points: readonly Located[], read: ReadRegionTile) {
  const wanted = [...new Map(points.map((point) => [point.key, point]))];
  if (wanted.length > MAX_TILES) return null;
  const tiles = new Map<number, RegionTile>();
  for (let start = 0; start < wanted.length; start += PARALLEL_READS)
    await Promise.all(
      wanted
        .slice(start, start + PARALLEL_READS)
        .map(async ([key, { tileX, tileY }]) => {
          tiles.set(key, await read(tileX, tileY));
        }),
    );
  return tiles;
}

/** The regions each place lies in or on the border of, sorted by code. */
export async function placeRegions(
  places: readonly PlacePoint[],
  read: ReadRegionTile,
): Promise<string[][]> {
  const points = places.map(locate);
  const tiles = await readTiles(points, read);
  return points.map((point) =>
    (tiles?.get(point.key) ?? [])
      .filter((area) => contains(area, point) || near(area, point))
      .map(({ code }) => code)
      .sort(),
  );
}

/** Points every `ROUTE_STEP_M` along the route, from its start. */
function alongRoute(sections: readonly (readonly PlacePoint[])[]) {
  const found: Located[] = [];
  for (const points of sections) {
    let toNext = 0;
    for (const [index, point] of points.entries()) {
      const before = points[index - 1];
      if (!before) {
        found.push(locate(point));
        toNext = ROUTE_STEP_M;
        continue;
      }
      const east =
        (((point.longitude - before.longitude + 540) % 360) - 180) *
        Math.cos((before.latitude * Math.PI) / 180);
      const north = point.latitude - before.latitude;
      const length = (Math.hypot(east, north) * EQUATOR_M) / 360;
      let at = toNext;
      for (; at <= length; at += ROUTE_STEP_M)
        found.push(
          locate({
            longitude:
              before.longitude +
              ((((point.longitude - before.longitude + 540) % 360) - 180) *
                at) /
                length,
            latitude: before.latitude + (north * at) / length,
          }),
        );
      toNext = at - length;
    }
  }
  return found;
}

/**
 * The regions a route visits, in the order it first enters them: those with
 * at least `ROUTE_LEAST_M` of it inside, and always the one it starts in.
 */
export async function routeRegions(
  sections: readonly (readonly PlacePoint[])[],
  read: ReadRegionTile,
): Promise<string[]> {
  const points = alongRoute(sections);
  const tiles = await readTiles(points, read);
  if (!tiles) return [];
  const steps = new Map<string, number>();
  let last: RegionArea | undefined;
  let lastKey = -1;
  for (const point of points) {
    // Mostly the region of the point before.
    if (point.key !== lastKey || !last || !contains(last, point)) {
      last = tiles.get(point.key)!.find((area) => contains(area, point));
      lastKey = point.key;
    }
    if (!last) continue;
    // The first region counts from the start.
    const least = steps.size === 0 ? ROUTE_LEAST_M / ROUTE_STEP_M : 0;
    steps.set(last.code, (steps.get(last.code) ?? least) + 1);
  }
  return [...steps]
    .filter(([, count]) => count * ROUTE_STEP_M >= ROUTE_LEAST_M)
    .map(([code]) => code)
    .slice(0, MAX_REGIONS);
}

const FETCH_TIMEOUT_MS = 10_000;
const CACHED_TILES = 256;
const cached = new Map<string, RegionTile>();
/** For tests. */
export const forgetRegionTiles = () => cached.clear();

/** Reads tiles from the tile service, and keeps the latest ones for the next
 * activity: they mostly lie close together. */
export const fetchRegionTile: ReadRegionTile = async (x, y) => {
  const path = `regions-${REGION_RELEASE}/${config.zoom}/${x}/${y}.mvt`;
  let tile = cached.get(path);
  if (!tile) {
    const response = await fetch(`${config.origin}/${path}`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Region tile: ${response.status}`);
    tile =
      response.status === 204
        ? []
        : decodeRegionTile(new Uint8Array(await response.arrayBuffer()));
  }
  cached.delete(path);
  cached.set(path, tile);
  if (cached.size > CACHED_TILES) cached.delete(cached.keys().next().value!);
  return tile;
};
