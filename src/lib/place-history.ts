import type { Activity } from '~/lib/activity';
import { placeKindLabel } from '~/lib/activity-places';
import type { LibraryPlace } from '~/lib/place-library';
import { countriesOf, countryName, regionName } from '~/lib/regions';
import { type CategorySetting, aliasMap } from '~/settings/category';

export type PlaceSorting = readonly { id: string; desc: boolean }[];
const DEFAULT_SORTING: PlaceSorting = [{ id: 'latest', desc: true }];

const sortValues: Record<string, (place: LibraryPlace) => number | null> = {
  elevation: (place) => place.elevationM,
  visits: (place) => place.activityCount,
  latest: (place) => Date.parse(place.latestVisit),
  first: (place) => Date.parse(place.firstVisit),
};

export const placeCountries = (place: LibraryPlace) =>
  countriesOf(place.regions).map(countryName).join(', ');
/** Without the countries whose regions are not told. */
export const placeRegionNames = (place: LibraryPlace) =>
  (place.regions ?? [])
    .filter((code) => code.length > 2)
    .map(regionName)
    .join(', ');
const sortTexts: Record<string, (place: LibraryPlace) => string> = {
  country: placeCountries,
  region: placeRegionNames,
};

/** Sorts by one table column. Unknown elevations, countries and regions stay
 * last in both directions; ties go by name. */
export function sortPlaces(
  places: readonly LibraryPlace[],
  sorting: PlaceSorting,
): LibraryPlace[] {
  const { id, desc } = sorting[0] ?? DEFAULT_SORTING[0]!;
  const collator = new Intl.Collator(undefined, { sensitivity: 'base' });
  const direction = desc ? -1 : 1;
  const value = sortValues[id];
  const text = sortTexts[id];
  const texts = text && new Map(places.map((place) => [place, text(place)]));
  const byText = (a: string, b: string, column: string) =>
    id === column ? collator.compare(a, b) * direction : 0;
  return [...places].sort((a, b) => {
    const x = value?.(a) ?? null;
    const y = value?.(b) ?? null;
    if (x === null || y === null) {
      if (x !== y) return x === null ? 1 : -1;
    } else if (x !== y) return (x - y) * direction;
    if (texts) {
      const [s, t] = [texts.get(a)!, texts.get(b)!];
      if (!s !== !t) return s ? -1 : 1;
      const order = collator.compare(s, t) * direction;
      if (order) return order;
    }
    return (
      byText(placeKindLabel(a), placeKindLabel(b), 'kind') ||
      byText(a.name, b.name, 'name') ||
      collator.compare(a.name, b.name) ||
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
