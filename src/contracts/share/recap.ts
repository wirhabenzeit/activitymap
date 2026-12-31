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
 * Totals leave the server no more precise than they are shown, so what the
 * athlete reviews is all that a recipient can read from the page's data.
 */
const shownHours = (value: number) =>
  value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
const hoursSchema = z
  .number()
  .nonnegative()
  .refine((value) => value === shownHours(value), 'More precise than shown');

/**
 * Everything a yearly stats link discloses: totals over one calendar year.
 * This is an explicit allow-list of aggregates. It never holds an activity,
 * a name, a date within the year, a named place or a route, so a recipient cannot
 * read the athlete's activities out of it. See docs/strava-data-policy.md §5.
 */
export const sharedRecapStatsSchema = z
  .object({
    year: recapYearSchema,
    /** False while the year is still running. */
    complete: z.boolean(),
    count: z.number().int().nonnegative(),
    /** Whole kilometres. */
    distance: z.number().int().nonnegative(),
    /** Whole metres. */
    elevation: z.number().int().nonnegative(),
    /** Moving hours: whole from 10, with one decimal below. */
    time: hoursSchema,
    active_days: z.number().int().min(0).max(366),
    /** Days in a row; when the streak was is not disclosed. */
    longest_streak: z.number().int().min(0).max(366),
    /** How many countries, never which. Absent while too few are known. */
    countries: z.number().int().min(0).max(300).optional(),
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
    /** Moving hours per month like `time`, January first. */
    months: z.array(hoursSchema).length(12),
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
  /** Visited countries; null while a route waits for them, absent without one. */
  countries?: string[] | null;
};

/**
 * Totals of one year by the recap's own rules (shared/stats-rules.md). Rows
 * of other years are ignored. The caller leaves out activities
 * that are private or not confirmed as visible to others.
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
    shownHours(sports.reduce((sum, sport) => sum + sport.months[month]!, 0)),
  );
  return sharedRecapStatsSchema.parse({
    year,
    complete: now >= nextYear,
    count: recap.totals.count,
    distance: Math.round(recap.totals.distance),
    elevation: Math.round(recap.totals.elevation),
    time: shownHours(recap.totals.time),
    active_days: recap.days.size,
    longest_streak: recap.longestStreak?.days ?? 0,
    sports: sports.map(({ sport, share }) => ({
      sport,
      percent: Math.round(share * 100),
    })),
    months,
  });
}

/**
 * How many countries the year's activities visited, by the rules in
 * shared/stats-rules.md. Undefined when more than 10% of the routes still wait
 * for theirs, as a low count would then be wrong rather than small.
 */
export function sharedRecapCountries(
  rows: readonly RecapStatsRow[],
  year: number,
): number | undefined {
  const routes = rows.flatMap(({ start_date_local, countries }) =>
    countries !== undefined &&
    new Date(start_date_local).getUTCFullYear() === year
      ? [countries]
      : [],
  );
  const waiting = routes.filter((countries) => countries === null).length;
  if (waiting > routes.length / 10) return undefined;
  return new Set(routes.flatMap((countries) => countries ?? [])).size;
}
