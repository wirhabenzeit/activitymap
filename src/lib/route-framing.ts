import type { Activity } from '~/lib/activity';
import { decodeStrictPolyline, isValidCoordinate } from '~/lib/polyline';

export type RouteBounds = [[number, number], [number, number]];
type Rect = { left: number; top: number; right: number; bottom: number };

/** Camera and clearance policy shared by browsing and recipient maps. */
export const routeFramingPolicy = {
  maxZoom: 16,
  minimumExtent: 80,
  panelGap: 24,
  padding: { top: 32, left: 24, right: 64, bottom: 40 },
} as const;

/**
 * Decode route geometry for map rendering and framing, preferring the compact
 * summary polyline and falling back to detailed geometry when the summary is
 * absent, undecodable, contains invalid coordinates, or has fewer than two
 * vertices while detailed geometry is drawable.
 */
export function routeCoordinates(
  activity: Pick<Activity, 'map_summary_polyline' | 'map_polyline'>,
): [number, number][] {
  let fallback: [number, number][] = [];
  for (const encoded of [
    activity.map_summary_polyline,
    activity.map_polyline,
  ]) {
    const decoded = decodeStrictPolyline(encoded);
    if (!decoded) continue;
    if (decoded.length >= 2) return decoded;
    if (!fallback.length) fallback = decoded;
  }
  return fallback;
}

function validRouteCoordinate([lng, lat]: readonly number[]): boolean {
  return lat !== undefined && lng !== undefined && isValidCoordinate(lat, lng);
}

/**
 * Show on map and Fit require at least two valid polyline vertices so a
 * drawable route line exists (matching native `routableActivityIDs`, #196 C11).
 */
export function canFrameRoute(
  coordinates: readonly (readonly number[])[],
): boolean {
  let valid = 0;
  for (const coordinate of coordinates) {
    if (validRouteCoordinate(coordinate) && ++valid >= 2) return true;
  }
  return false;
}

/** The shortest longitude arc also frames routes crossing the date line. */
export function routeBounds(
  coordinates: readonly (readonly number[])[],
): RouteBounds | null {
  const valid = coordinates.filter(validRouteCoordinate);
  if (!valid.length) return null;
  const longitudes = valid
    .map(([lng]) => (lng! + 360) % 360)
    .sort((a, b) => a - b);
  let gap = -1,
    index = 0;
  longitudes.forEach((lng, i) => {
    const next = longitudes[i + 1] ?? longitudes[0]! + 360;
    if (next - lng > gap) {
      gap = next - lng;
      index = i;
    }
  });
  let west = longitudes[(index + 1) % longitudes.length]!;
  if (west > 180) west -= 360;
  const east = west + 360 - gap;
  let south = 85,
    north = -85;
  for (const [, lat] of valid) {
    south = Math.min(south, Math.max(-85, lat!));
    north = Math.max(north, Math.min(85, lat!));
  }
  // Keep points and very short routes well-defined; the camera also caps zoom.
  return [
    [west - 0.00005, south - 0.00005],
    [east + 0.00005, north + 0.00005],
  ];
}

export type RouteFitTarget = {
  activityIDs: number[];
  label: 'Fit route' | 'Fit selection';
};

/**
 * Fit targets an opened or active (highlighted) route when there is one and
 * otherwise the whole visible selected group, matching the native Map header.
 */
export function routeFitTarget(
  candidateIDs: readonly number[],
  { detailID = 0, activeID = 0 }: { detailID?: number; activeID?: number } = {},
): RouteFitTarget {
  const detail =
    detailID > 0 && candidateIDs.includes(detailID) ? detailID : null;
  const active =
    activeID > 0 && candidateIDs.includes(activeID) ? activeID : null;
  const target = detail ?? active;
  return target !== null
    ? { activityIDs: [target], label: 'Fit route' }
    : { activityIDs: [...candidateIDs], label: 'Fit selection' };
}

/** Choose the larger usable rectangle above or beside a bottom results panel. */
export function routeFitPadding(map: Rect, panel?: Rect | null) {
  const width = map.right - map.left,
    height = map.bottom - map.top;
  const base = { ...routeFramingPolicy.padding };
  const usable = (p: Record<keyof typeof base, number>) =>
    width - p.left - p.right >= routeFramingPolicy.minimumExtent &&
    height - p.top - p.bottom >= routeFramingPolicy.minimumExtent;
  const area = (p: Record<keyof typeof base, number>) =>
    Math.max(0, width - p.left - p.right) *
    Math.max(0, height - p.top - p.bottom);
  let padding: Record<keyof typeof base, number> = base;
  if (
    panel &&
    panel.right > map.left &&
    panel.left < map.right &&
    panel.bottom > map.top &&
    panel.top < map.bottom
  ) {
    const above = {
      ...base,
      bottom: Math.max(
        base.bottom,
        map.bottom - panel.top + routeFramingPolicy.panelGap,
      ),
    };
    const beside = {
      ...base,
      right: Math.max(
        base.right,
        map.right - panel.left + routeFramingPolicy.panelGap,
      ),
    };
    const candidates = [above, beside].filter(usable);
    if (!candidates.length) return null;
    padding = candidates.sort((a, b) => area(b) - area(a))[0]!;
  }
  return usable(padding) ? padding : null;
}
