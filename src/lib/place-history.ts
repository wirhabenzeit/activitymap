import type { Activity } from '~/lib/activity';
import type { LibraryPlace } from '~/lib/place-library';
import { type CategorySetting, aliasMap } from '~/settings/category';

export type PlaceKindFilter = 'all' | LibraryPlace['kinds'][number];
export type PlaceSortKey = 'name' | 'elevation' | 'visits' | 'latest';
export type PlaceSort = { key: PlaceSortKey; descending: boolean };

const sortValue = {
  name: () => 0,
  elevation: (place: LibraryPlace) => place.elevationM,
  visits: (place: LibraryPlace) => place.activityCount,
  latest: (place: LibraryPlace) => Date.parse(place.latestVisit),
} satisfies Record<PlaceSortKey, (place: LibraryPlace) => number | null>;

/** Unknown elevations stay last in both directions; ties go by name. */
export function sortPlaces(
  places: readonly LibraryPlace[],
  { key, descending }: PlaceSort,
): LibraryPlace[] {
  const collator = new Intl.Collator(undefined, { sensitivity: 'base' });
  const direction = descending ? -1 : 1;
  const value = sortValue[key];
  return [...places].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null) {
      if (x !== y) return x === null ? 1 : -1;
    } else if (x !== y) return (x - y) * direction;
    return (
      collator.compare(a.name, b.name) * (key === 'name' ? direction : 1) ||
      (a.id < b.id ? -1 : 1)
    );
  });
}

type VisitActivity = Pick<Activity, 'id' | 'start_date_local' | 'sport_type'>;
export type VisitSport = keyof CategorySetting;

const DAY_MS = 86_400_000;

/** One place's visits, one per activity. Dates are activity-local wall time
 * encoded as UTC, so calendar parts are read in UTC. */
export function placeHistory<T extends VisitActivity>(
  place: Pick<LibraryPlace, 'activityIds'>,
  byID: ReadonlyMap<number, T>,
  currentYear: number,
) {
  const visits = place.activityIds
    .flatMap((id) => byID.get(id) ?? [])
    .sort(
      (a, b) =>
        b.start_date_local.getTime() - a.start_date_local.getTime() ||
        b.id - a.id,
    );
  const sports = new Map<VisitSport, number>();
  const months = Array<number>(12).fill(0);
  const byYear = new Map<number, Map<VisitSport, number>>();
  let longestGapDays = 0;
  visits.forEach((visit, index) => {
    const date = visit.start_date_local;
    const sport = aliasMap[visit.sport_type] ?? 'misc';
    const year =
      byYear.get(date.getUTCFullYear()) ?? new Map<VisitSport, number>();
    byYear.set(date.getUTCFullYear(), year);
    year.set(sport, (year.get(sport) ?? 0) + 1);
    sports.set(sport, (sports.get(sport) ?? 0) + 1);
    months[date.getUTCMonth()]!++;
    const earlier = visits[index + 1];
    if (earlier)
      longestGapDays = Math.max(
        longestGapDays,
        Math.floor(date.getTime() / DAY_MS) -
          Math.floor(earlier.start_date_local.getTime() / DAY_MS),
      );
  });
  const known = [...byYear.keys()];
  const first = Math.min(...known);
  const last = Math.max(currentYear, ...known);
  const years = known.length
    ? Array.from({ length: last - first + 1 }, (_, index) => {
        const counts = byYear.get(first + index);
        return {
          year: first + index,
          total: [...(counts?.values() ?? [])].reduce((a, b) => a + b, 0),
          sports: counts ?? new Map<VisitSport, number>(),
        };
      })
    : [];
  return { visits, sports, months, years, longestGapDays };
}
