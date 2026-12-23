// Numbers behind the yearly recap. shared/stats-rules.md ("Yearly recap")
// defines the rules and shared/stats-recap-fixtures.v1.json pins the results,
// so a native recap can reproduce them. Nothing here knows about cards,
// animation or the current stats filters.
import { type MatchedPlace } from '~/contracts/activity-places';
import { type PlaceKind, primaryPlaceKind } from '~/lib/place-symbols';
import { type StatsMetric } from '~/settings/stats-tiles.generated';

import {
  type Sport,
  type StatsActivity,
  best30Days,
  compareStatsActivities,
  dayOf,
  metricValue,
  sameDateLastYear,
  sportOrder,
} from './tile-data';

type Day = number;
export type RecapTotals = Record<StatsMetric, number>;
export type RecapStreak = { days: number; start: Day; end: Day };
export type RecapDay = { sport: Sport; time: number };

export type YearRecap = {
  year: number;
  first: Day;
  // 31 December, or today while the year is still running.
  last: Day;
  complete: boolean;
  totals: RecapTotals;
  // The previous year through the same calendar date; null without activities.
  previous: RecapTotals | null;
  // Active days only, with the sport that took the most moving time.
  days: Map<Day, RecapDay>;
  longestStreak: RecapStreak | null;
};

const utcDay = (year: number, month: number, date: number): Day =>
  dayOf(new Date(Date.UTC(year, month, date)));
const partsOf = (day: Day) => {
  const date = new Date(day * 86_400_000);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    date: date.getUTCDate(),
  };
};

/** Years with at least one activity up to today, newest first. */
export function recapYears(
  activities: readonly StatsActivity[],
  today: Day,
): number[] {
  const years = new Set<number>();
  for (const { start_date_local } of activities)
    if (dayOf(start_date_local) <= today)
      years.add(start_date_local.getUTCFullYear());
  return [...years].sort((a, b) => b - a);
}

/**
 * The year the dashboard offers. January still belongs to the year that just
 * ended, and the recap is promoted from 15 December through 31 January.
 */
export function recapSeason(today: Day): { year: number; promoted: boolean } {
  const { year, month, date } = partsOf(today);
  if (month === 0) return { year: year - 1, promoted: true };
  return { year, promoted: month === 11 && date >= 15 };
}

function totalsBetween(
  activities: readonly StatsActivity[],
  first: Day,
  last: Day,
): RecapTotals {
  const totals: RecapTotals = { count: 0, distance: 0, elevation: 0, time: 0 };
  for (const activity of activities) {
    const day = dayOf(activity.start_date_local);
    if (day < first || day > last) continue;
    for (const metric of Object.keys(totals) as StatsMetric[])
      totals[metric] += metricValue(activity, metric);
  }
  return totals;
}

function activeDays(
  activities: readonly StatsActivity[],
  first: Day,
  last: Day,
): Map<Day, RecapDay> {
  const timeByDay = new Map<Day, Map<Sport, number>>();
  for (const activity of activities) {
    const day = dayOf(activity.start_date_local);
    if (day < first || day > last) continue;
    const bySport = timeByDay.get(day) ?? new Map<Sport, number>();
    bySport.set(
      activity.sport,
      (bySport.get(activity.sport) ?? 0) + metricValue(activity, 'time'),
    );
    timeByDay.set(day, bySport);
  }
  const days = new Map<Day, RecapDay>();
  for (const [day, bySport] of [...timeByDay].sort(([a], [b]) => a - b)) {
    let best: Sport | undefined;
    let time = 0;
    for (const sport of sportOrder) {
      const value = bySport.get(sport);
      if (value === undefined) continue;
      time += value;
      if (best === undefined || value > bySport.get(best)!) best = sport;
    }
    days.set(day, { sport: best!, time });
  }
  return days;
}

/** The longest run of consecutive active days; a tie keeps the earlier run. */
function longestStreak(days: Iterable<Day>): RecapStreak | null {
  let best: RecapStreak | null = null;
  let start: Day | undefined;
  let previous: Day | undefined;
  for (const day of days) {
    if (start === undefined || day !== previous! + 1) start = day;
    previous = day;
    const length = day - start + 1;
    if (!best || length > best.days) best = { days: length, start, end: day };
  }
  return best;
}

export function yearRecap(
  activities: readonly StatsActivity[],
  year: number,
  today: Day,
): YearRecap {
  const first = utcDay(year, 0, 1);
  const yearEnd = utcDay(year, 11, 31);
  const last = Math.min(yearEnd, today);
  const days = activeDays(activities, first, last);
  const previous = totalsBetween(
    activities,
    utcDay(year - 1, 0, 1),
    sameDateLastYear(last),
  );
  return {
    year,
    first,
    last,
    // 31 December itself can still gain activities.
    complete: today > yearEnd,
    totals: totalsBetween(activities, first, last),
    previous: previous.count > 0 ? previous : null,
    days,
    longestStreak: longestStreak(days.keys()),
  };
}

export type RecapActivity = StatsActivity & { kudos: number | null };

const within = <T extends StatsActivity>(
  activities: readonly T[],
  { first, last }: Pick<YearRecap, 'first' | 'last'>,
): T[] =>
  activities.filter(({ start_date_local }) => {
    const day = dayOf(start_date_local);
    return day >= first && day <= last;
  });

export type RecapSport = {
  sport: Sport;
  share: number;
  time: number;
  count: number;
  // Moving hours, January first.
  months: number[];
};

/** Sports by share of moving time, largest first; empty without any time. */
export function recapSports(
  activities: readonly StatsActivity[],
  recap: YearRecap,
): RecapSport[] {
  const total = recap.totals.time;
  if (total <= 0) return [];
  const sports = new Map<Sport, RecapSport>();
  for (const activity of within(activities, recap)) {
    const { sport, start_date_local } = activity;
    const entry = sports.get(sport) ?? {
      sport,
      share: 0,
      time: 0,
      count: 0,
      months: Array<number>(12).fill(0),
    };
    const time = metricValue(activity, 'time');
    entry.time += time;
    entry.count += 1;
    entry.months[start_date_local.getUTCMonth()]! += time;
    sports.set(sport, entry);
  }
  return sportOrder
    .flatMap((sport) => sports.get(sport) ?? [])
    .filter(({ time }) => time > 0)
    .map((entry) => ({ ...entry, share: entry.time / total }))
    .sort((a, b) => b.share - a.share);
}

export type RecapPeak = {
  // Zero-based month with the most moving time; the earlier one on a tie.
  biggestMonth: { month: number; time: number; count: number };
  // Null until the year has 30 days.
  best30Days: { start: Day; end: Day; time: number } | null;
  // Moving hours over the 30 days ending on each day, clipped at 1 January.
  rolling: number[];
};

export function recapPeak(
  activities: readonly StatsActivity[],
  recap: YearRecap,
): RecapPeak | null {
  if (recap.totals.time <= 0) return null;
  const { first, last } = recap;
  const own = within(activities, recap);
  const months = Array.from({ length: 12 }, (_, month) => ({
    month,
    time: 0,
    count: 0,
  }));
  const perDay = Array<number>(last - first + 1).fill(0);
  for (const activity of own) {
    const time = metricValue(activity, 'time');
    const month = months[activity.start_date_local.getUTCMonth()]!;
    month.time += time;
    month.count += 1;
    perDay[dayOf(activity.start_date_local) - first]! += time;
  }
  let window = 0;
  const rolling = perDay.map((time, index) => {
    window += time - (perDay[index - 30] ?? 0);
    return Math.max(window, 0);
  });
  const best = best30Days(own, last, 'time');
  return {
    biggestMonth: months.reduce((a, b) => (b.time > a.time ? b : a)),
    best30Days:
      perDay.length >= 30
        ? { start: best.start, end: best.end, time: best.total }
        : null,
    rolling,
  };
}

export type StandoutKind = 'distance' | 'elevation' | 'time' | 'kudos';
const standoutKinds = ['distance', 'elevation', 'time', 'kudos'] as const;
export type RecapStandout<T> = { activity: T; kinds: StandoutKind[] };

const standoutValue = (activity: RecapActivity, kind: StandoutKind) =>
  kind === 'kudos' ? (activity.kudos ?? 0) : metricValue(activity, kind);

/** The year's top activity of each kind. One that leads several appears once. */
export function recapStandouts<T extends RecapActivity>(
  activities: readonly T[],
  recap: YearRecap,
): RecapStandout<T>[] {
  const own = within(activities, recap).sort(compareStatsActivities);
  const result: RecapStandout<T>[] = [];
  for (const kind of standoutKinds) {
    let winner: T | undefined;
    for (const activity of own)
      if (
        standoutValue(activity, kind) >
        (winner ? standoutValue(winner, kind) : 0)
      )
        winner = activity;
    if (!winner) continue;
    const known = result.find(({ activity }) => activity === winner);
    if (known) known.kinds.push(kind);
    else result.push({ activity: winner, kinds: [kind] });
  }
  return result;
}

export type RecapPlaceSource = {
  day: Day;
  // Null while the activity's route has not been fully matched.
  places:
    | readonly Pick<MatchedPlace, 'id' | 'name' | 'kinds' | 'elevationM'>[]
    | null;
};
export type RecapPlace = {
  id: string;
  name: string;
  kind: PlaceKind;
  elevationM: number | null;
  visits: number;
};
export type RecapPlaces = {
  // Highest first; places of unknown height last.
  places: RecapPlace[];
  // First recorded visits, or null when too much earlier history is unmatched.
  firstVisits: number | null;
};

/** Finished matches count even when there is no route to draw. Without either,
 * the activity cannot hide a visit and is no source. */
export function recapPlaceSource({
  day,
  hasRoute,
  matched,
  places,
}: {
  day: Day;
  hasRoute: boolean;
  matched: boolean;
  places: NonNullable<RecapPlaceSource['places']>;
}): RecapPlaceSource | null {
  if (matched) return { day, places };
  return hasRoute ? { day, places: null } : null;
}

/** Distinct places of the year. `sources` comes from all years, so that first
 * visits can be told from returns. */
export function recapPlaces(
  sources: readonly RecapPlaceSource[],
  { first, last }: Pick<YearRecap, 'first' | 'last'>,
): RecapPlaces | null {
  const seenBefore = new Set<string>();
  const places = new Map<string, RecapPlace>();
  let earlier = 0;
  let unmatched = 0;
  for (const { day, places: matched } of sources) {
    if (day > last) continue;
    if (day < first) {
      earlier += 1;
      if (!matched) unmatched += 1;
      for (const { id } of matched ?? []) seenBefore.add(id);
      continue;
    }
    // One activity counts as one visit, however often it passes a place.
    for (const place of new Map(
      matched?.map((item) => [item.id, item]),
    ).values()) {
      const known = places.get(place.id);
      if (known) known.visits += 1;
      else
        places.set(place.id, {
          id: place.id,
          name: place.name,
          kind: primaryPlaceKind(place),
          elevationM: place.elevationM,
          visits: 1,
        });
    }
  }
  if (places.size === 0) return null;
  return {
    places: [...places.values()].sort(
      (a, b) =>
        (b.elevationM ?? -1e6) - (a.elevationM ?? -1e6) ||
        (a.id < b.id ? -1 : 1),
    ),
    firstVisits:
      earlier > 0 && unmatched / earlier <= 0.1
        ? [...places.keys()].filter((id) => !seenBefore.has(id)).length
        : null,
  };
}
