import { z } from 'zod';

import { categoryForSport, sportCategoryIDs } from '~/lib/presentation/sports';
import { recapSports, yearRecap } from '~/lib/stats/recap';
import { type StatsActivity, dayOf } from '~/lib/stats/tile-data';

export const MIN_RECAP_YEAR = 1970;
export const MAX_RECAP_YEAR = 2100;
export const recapYearSchema = z
  .number()
  .int()
  .min(MIN_RECAP_YEAR)
  .max(MAX_RECAP_YEAR);

/**
 * Everything a yearly stats link discloses: totals over one calendar year.
 * This is an explicit allow-list of aggregates. It never holds an activity,
 * a name, a date within the year, a place or a route, so a recipient cannot
 * read the athlete's activities out of it. See docs/strava-data-policy.md §5.
 */
export const sharedRecapStatsSchema = z
  .object({
    year: recapYearSchema,
    /** False while the year is still running. */
    complete: z.boolean(),
    count: z.number().int().nonnegative(),
    /** Kilometres. */
    distance: z.number().nonnegative(),
    /** Metres. */
    elevation: z.number().nonnegative(),
    /** Moving hours. */
    time: z.number().nonnegative(),
    active_days: z.number().int().min(0).max(366),
    /** Days in a row; when the streak was is not disclosed. */
    longest_streak: z.number().int().min(0).max(366),
    /** Percent of moving time, largest first. */
    sports: z
      .array(
        z
          .object({
            sport: z.enum(sportCategoryIDs),
            percent: z.number().int().min(0).max(100),
          })
          .strict(),
      )
      .max(sportCategoryIDs.length),
    /** Moving hours per month, January first. */
    months: z.array(z.number().nonnegative()).length(12),
  })
  .strict();
export type SharedRecapStats = z.infer<typeof sharedRecapStatsSchema>;

/** The only activity fields the totals need. */
export type RecapStatsRow = {
  sport_type: string;
  start_date_local: string;
  distance: number | null;
  moving_time: number | null;
  total_elevation_gain: number | null;
};

const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * Totals of one year by the recap's own rules (shared/stats-rules.md). Rows
 * of other years are ignored. The caller leaves out private activities.
 */
export function sharedRecapStats(
  rows: readonly RecapStatsRow[],
  year: number,
  now: number,
): SharedRecapStats {
  const activities: StatsActivity[] = rows.map((row) => ({
    sport:
      (categoryForSport as Partial<Record<string, StatsActivity['sport']>>)[
        row.sport_type
      ] ?? 'misc',
    start_date_local: new Date(row.start_date_local),
    distance: row.distance,
    moving_time: row.moving_time,
    total_elevation_gain: row.total_elevation_gain,
  }));
  // The server does not know the athlete's time zone, so take the whole year
  // instead of cutting off at its own date. Nothing lies in the future.
  const nextYear = Date.UTC(year + 1, 0, 1);
  const recap = yearRecap(activities, year, dayOf(new Date(nextYear)));
  const sports = recapSports(activities, recap);
  const months = Array.from({ length: 12 }, (_, month) =>
    tenth(sports.reduce((sum, sport) => sum + sport.months[month]!, 0)),
  );
  return sharedRecapStatsSchema.parse({
    year,
    complete: now >= nextYear,
    count: recap.totals.count,
    distance: tenth(recap.totals.distance),
    elevation: Math.round(recap.totals.elevation),
    time: tenth(recap.totals.time),
    active_days: recap.days.size,
    longest_streak: recap.longestStreak?.days ?? 0,
    sports: sports.map(({ sport, share }) => ({
      sport,
      percent: Math.round(share * 100),
    })),
    months,
  });
}
