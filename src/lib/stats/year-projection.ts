import { type StatsMetric } from '~/settings/stats-tiles.generated';

import { type StatsActivity, dayOf } from './tile-data';
import { cumulativeYearPoints, dateOfDay, yearStart } from './tile-series';

export type YearProjection = {
  /** The expected total on 31 December. */
  total: number;
  /** Past years behind the seasonal shape; 0 continues at the daily average. */
  seasonalYears: number;
  /** From today's total to `total`, on the leap reference year's days. */
  points: { x: number; y: number }[];
};

const lastX = 365;

/**
 * Where this year is heading; shared/stats-rules.md pins the rules. The rest
 * of the year follows the mean shape of up to five past full years, so a
 * winter sport does not promise a winter's pace through the summer.
 */
export function yearProjection(
  activities: readonly StatsActivity[],
  today: number,
  metric: StatsMetric,
): YearProjection | undefined {
  const year = dateOfDay(today).getUTCFullYear();
  const now = cumulativeYearPoints(activities, metric, year, today).at(-1)!;
  // January says too little about a year, and 31 December needs no forecast.
  if (now.x < 31 || now.x >= lastX || now.y <= 0) return undefined;
  const firstDay = activities.reduce(
    (first, activity) => Math.min(first, dayOf(activity.start_date_local)),
    Infinity,
  );
  const shapes = [1, 2, 3, 4, 5]
    .map((back) => year - back)
    .filter((past) => firstDay <= yearStart(past))
    .flatMap((past) => {
      const points = cumulativeYearPoints(
        activities,
        metric,
        past,
        yearStart(past + 1) - 1,
      );
      const total = points.at(-1)!.y;
      if (total <= 0) return [];
      return [new Map(points.map((point) => [point.x, point.y / total]))];
    });
  // 29 February uses 28 February in other years.
  const share = (x: number) =>
    shapes.reduce(
      (sum, shape) => sum + (shape.get(x) ?? shape.get(x - 1)!),
      0,
    ) / shapes.length;
  const xs = Array.from({ length: lastX + 1 - now.x }, (_, i) => now.x + i);
  // Dividing by a tiny share would blow a few early activities up into a
  // record year; below 5% the past years do not say enough yet.
  if (shapes.length > 0 && share(now.x) >= 0.05) {
    const total = now.y / share(now.x);
    return {
      total,
      seasonalYears: shapes.length,
      points: xs.map((x) => ({ x, y: total * share(x) })),
    };
  }
  const first = yearStart(year);
  const total = (now.y / (today - first + 1)) * (yearStart(year + 1) - first);
  return {
    total,
    seasonalYears: 0,
    points: xs.map((x) => ({
      x,
      y: now.y + ((total - now.y) * (x - now.x)) / (lastX - now.x),
    })),
  };
}
