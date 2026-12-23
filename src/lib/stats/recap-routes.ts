// Route shapes for the recap's opening card: one drawable frame around the
// area with the most routes, without map tiles.
import { decodeStrictPolyline } from '~/lib/polyline';
import { statsRecap } from '~/settings/stats-recap.generated';

import { type Sport } from './tile-data';

export type RecapRouteSource = {
  day: number;
  sport: Sport;
  polyline: string | null;
};
export type RecapRoute = {
  day: number;
  sport: Sport;
  // Web Mercator, in units of the world's width, y pointing down.
  points: [number, number][];
};
export type RecapRouteMap = {
  routes: RecapRoute[];
  // Routes outside the drawn area, for example from a trip abroad.
  elsewhere: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
};

const areaRadiusKm = statsRecap.routeAreaKm;
const earthCircumferenceKm = statsRecap.facts.earthKm;

function project([lon, lat]: [number, number]): [number, number] {
  const clamped = Math.max(-85, Math.min(85, lat));
  const sine = Math.sin((clamped * Math.PI) / 180);
  return [
    (lon + 180) / 360,
    0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI),
  ];
}

function quantile(sorted: number[], fraction: number): number {
  return sorted[Math.round((sorted.length - 1) * fraction)]!;
}

/** A year with one trip abroad would shrink every route to a speck, so draw
 * only the area around the start with the most other starts nearby. */
export function recapRouteMap(
  sources: readonly RecapRouteSource[],
): RecapRouteMap | null {
  const all = sources
    .flatMap(({ day, sport, polyline }) => {
      const decoded = decodeStrictPolyline(polyline);
      return decoded && decoded.length > 1
        ? [{ day, sport, start: decoded[0]!, points: decoded.map(project) }]
        : [];
    })
    .sort((a, b) => a.day - b.day);
  if (all.length === 0) return null;

  const near = (a: (typeof all)[number], b: (typeof all)[number]) => {
    // Mercator stretches distances by 1 / cos(latitude).
    const scale = earthCircumferenceKm * Math.cos((a.start[1] * Math.PI) / 180);
    return (
      Math.hypot(
        a.points[0]![0] - b.points[0]![0],
        a.points[0]![1] - b.points[0]![1],
      ) *
        scale <=
      areaRadiusKm
    );
  };
  let home = all[0]!;
  let most = 0;
  for (const candidate of all) {
    let count = 0;
    for (const other of all) if (near(candidate, other)) count += 1;
    if (count > most) {
      most = count;
      home = candidate;
    }
  }
  const routes = all.filter((route) => near(home, route));

  // Trim the outermost points: one long ride may run off the edge instead of
  // squeezing all the others into the middle.
  const xs = routes.flatMap(({ points }) => points.map(([x]) => x));
  const ys = routes.flatMap(({ points }) => points.map(([, y]) => y));
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  return {
    routes: routes.map(({ day, sport, points }) => ({ day, sport, points })),
    elsewhere: all.length - routes.length,
    bounds: {
      minX: quantile(xs, 0.01),
      maxX: quantile(xs, 0.99),
      minY: quantile(ys, 0.01),
      maxY: quantile(ys, 0.99),
    },
  };
}

/** How much of a route is drawn when the opening animation is at `now` (0 to
 * 1). Routes start through the first 80% by date and take 20% each. */
export function recapRoutePart(
  day: number,
  { first, last }: { first: number; last: number },
  now: number,
): number {
  // Rounding must not leave the last day's routes a hair short of their end.
  if (now >= 1) return 1;
  const start = ((day - first) / Math.max(last - first, 1)) * 0.8;
  return Math.max(0, Math.min((now - start) / 0.2, 1));
}

/** One route as an SVG path in a square box, for a thumbnail. */
export function recapRoutePath(
  encoded: string | null,
  size = 100,
): string | null {
  const points = decodeStrictPolyline(encoded)?.map(project);
  if (!points || points.length < 2) return null;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const width = Math.max(...xs) - minX;
  const height = Math.max(...ys) - minY;
  const span = Math.max(width, height);
  if (span <= 0) return null;
  const pad = size * 0.06;
  const scale = (size - 2 * pad) / span;
  return `M${points
    .map(
      ([x, y]) =>
        `${(size / 2 + (x - minX - width / 2) * scale).toFixed(1)},${(size / 2 + (y - minY - height / 2) * scale).toFixed(1)}`,
    )
    .join('L')}`;
}
