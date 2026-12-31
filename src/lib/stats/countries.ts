// The countries and regions a set of activities visited, for the Countries
// tile and the yearly recap. shared/stats-rules.md ("Countries and regions")
// defines the rules and shared/stats-recap-fixtures.v1.json pins the results
// for both clients.
import { message } from '~/lib/presentation/messages';
import { countryName, countryOf } from '~/lib/regions';

import { type StatsActivity, dayOf } from './tile-data';

type Day = number;

/** One country or region. */
export type VisitedArea = {
  code: string;
  // Activities that visited it. One activity counts in each of its areas.
  count: number;
  first: Day;
  last: Day;
  // Activities per calendar month, January first.
  months: number[];
};
export type VisitedCountry = VisitedArea & { regions: VisitedArea[] };
export type VisitedCountries = {
  // Most activities first.
  countries: VisitedCountry[];
  // Activities with a route whose regions are not known yet.
  waiting: number;
  // Countries and regions without a recorded visit before the window, or
  // null when too much earlier history is missing to tell.
  firstVisits: ReadonlySet<string> | null;
};

type Source = Pick<StatsActivity, 'start_date_local' | 'regions'>;

const byCount = (a: VisitedArea, b: VisitedArea) =>
  b.count - a.count || (a.code < b.code ? -1 : 1);

/** Visits from `first` through `last`. `activities` holds all years, so that
 * first visits can be told from returns. */
export function visitedCountries(
  activities: readonly Source[],
  first: Day,
  last: Day,
): VisitedCountries {
  const areas = new Map<string, VisitedArea>();
  const before = new Set<string>();
  let waiting = 0;
  let earlier = 0;
  let earlierWaiting = 0;
  for (const { start_date_local, regions } of activities) {
    const day = dayOf(start_date_local);
    if (regions === undefined || day > last) continue;
    const codes = new Set([
      ...(regions ?? []),
      ...(regions ?? []).map(countryOf),
    ]);
    if (day < first) {
      earlier += 1;
      if (!regions) earlierWaiting += 1;
      for (const code of codes) before.add(code);
      continue;
    }
    if (!regions) waiting += 1;
    for (const code of codes) {
      const area = areas.get(code) ?? {
        code,
        count: 0,
        first: day,
        last: day,
        months: Array<number>(12).fill(0),
      };
      area.count += 1;
      area.first = Math.min(area.first, day);
      area.last = Math.max(area.last, day);
      area.months[start_date_local.getUTCMonth()]! += 1;
      areas.set(code, area);
    }
  }
  const sorted = [...areas.values()].sort(byCount);
  return {
    countries: sorted
      .filter(({ code }) => code.length === 2)
      .map((country) => ({
        ...country,
        regions: sorted.filter(
          ({ code }) => code.length > 2 && countryOf(code) === country.code,
        ),
      })),
    waiting,
    firstVisits:
      earlier > 0 && earlierWaiting / earlier <= 0.1
        ? new Set([...areas.keys()].filter((code) => !before.has(code)))
        : null,
  };
}

export type LeadingAreas = {
  level: 'country' | 'region';
  areas: VisitedArea[];
};

/** What to count and list: the countries, or the regions of the only one. */
export function leadingAreas({
  countries,
}: Pick<VisitedCountries, 'countries'>): LeadingAreas {
  const [only] = countries;
  return only && countries.length === 1 && only.regions.length > 1
    ? { level: 'region', areas: only.regions }
    : { level: 'country', areas: countries };
}

export const regionCount = ({
  countries,
}: Pick<VisitedCountries, 'countries'>) =>
  countries.reduce((sum, { regions }) => sum + regions.length, 0);

/** How many of `areas` are first visits; null when that cannot be told. */
export const firstVisitCount = (
  { firstVisits }: Pick<VisitedCountries, 'firstVisits'>,
  areas: readonly VisitedArea[],
) => firstVisits && areas.filter(({ code }) => firstVisits.has(code)).length;

/** The recap's line under the number of countries or regions. */
export function recapCountriesText(visited: VisitedCountries): string {
  const { level, areas } = leadingAreas(visited);
  const detail: string[] = [];
  const regions = regionCount(visited);
  if (level === 'region')
    detail.push(
      message('stats.recap.countries.within', {
        country: countryName(areas[0]!.code),
      }),
    );
  else if (regions)
    detail.push(message('stats.recap.countries.regions', { count: regions }));
  const count = firstVisitCount(visited, areas);
  if (count)
    detail.push(
      level === 'region'
        ? message('stats.recap.countries.firstRegions', { count })
        : message('stats.recap.countries.first', { count }),
    );
  return detail.join(' ');
}
