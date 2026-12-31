import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import polyline from '@mapbox/polyline';

import { recapURL, recapYearOf } from '~/components/stats/recap/url';
import { type PlaceKind } from '~/lib/place-symbols';

import {
  firstVisitCount,
  leadingAreas,
  recapCountriesText,
  visitedCountries,
} from './countries';
import {
  type RecapActivity,
  type RecapPlaceSource,
  type RecapTotals,
  type StandoutKind,
  recapPeak,
  recapPlaceSource,
  recapPlaces,
  recapSeason,
  recapSports,
  recapStandouts,
  recapYears,
  yearRecap,
} from './recap';
import { recapRouteMap, recapRoutePart, recapRoutePath } from './recap-routes';
import {
  recapChange,
  recapFact,
  recapPlacesText,
  recapStandoutTitle,
} from './recap-text';
import { type Sport, dayFromISODate, isoDate } from './tile-data';

type ExpectedArea = {
  code: string;
  count: number;
  first: string;
  last: string;
};
const corpus = JSON.parse(
  readFileSync('shared/stats-recap-fixtures.v1.json', 'utf8'),
) as {
  activities: {
    id: number;
    sport: Sport;
    startDateLocal: string;
    distance: number | null;
    movingTime: number | null;
    elevationGain: number | null;
    kudos: number | null;
  }[];
  cases: {
    description: string;
    year: number;
    today: string;
    expected: {
      complete: boolean;
      last: string;
      totals: RecapTotals;
      previous: RecapTotals | null;
      days: Record<string, Sport>;
      longestStreak: { days: number; start: string; end: string } | null;
      sports: { sport: Sport; share: number; time: number; count: number }[];
      // 1 is January here.
      biggestMonth: { month: number; time: number; count: number };
      best30Days: { start: string; end: string; time: number };
      standouts: Record<string, number>;
    };
  }[];
  seasons: { today: string; year: number; promoted: boolean }[];
  changes: {
    complete: boolean;
    year: number;
    total: number;
    previous: number;
    text: string | null;
  }[];
  facts: { distance: number; elevation: number; text: string | null }[];
  standoutTitles: { kinds: StandoutKind[]; text: string }[];
  places: {
    description: string;
    year: number;
    today: string;
    sources: { date: string; places: RecapPlaceSource['places'] }[];
    expected: {
      places: { id: string; kind: PlaceKind; visits: number }[];
      firstVisits: number | null;
      lead: { kind: PlaceKind; count: number };
      detail: string;
    } | null;
  }[];
  countries: {
    description: string;
    first: string;
    last: string;
    sources: { date: string; regions?: string[] | null }[];
    expected: {
      countries: (ExpectedArea & { regions: ExpectedArea[] })[];
      waiting: number;
      level: 'country' | 'region';
      leading: string[];
      // Of the first leading area.
      months: number[] | null;
      new: number | null;
      detail: string;
    };
  }[];
  routes: {
    description: string;
    sources: { id: number; date: string; polyline: string | null }[];
    expected: { drawn: number[]; elsewhere: number };
  }[];
};
const activities: RecapActivity[] = corpus.activities.map((item) => ({
  id: item.id,
  sport: item.sport,
  start_date_local: new Date(`${item.startDateLocal}Z`),
  distance: item.distance,
  moving_time: item.movingTime,
  total_elevation_gain: item.elevationGain,
  kudos: item.kudos,
}));

for (const { description, year, today, expected } of corpus.cases)
  void test(`recap fixture: ${description}`, () => {
    const recap = yearRecap(activities, year, dayFromISODate(today));
    const streak = recap.longestStreak;
    const peak = recapPeak(activities, recap)!;
    const best = peak.best30Days!;
    assert.deepEqual(
      {
        complete: recap.complete,
        last: isoDate(recap.last),
        totals: recap.totals,
        previous: recap.previous,
        days: Object.fromEntries(
          [...recap.days].map(([day, { sport }]) => [isoDate(day), sport]),
        ),
        longestStreak: streak && {
          days: streak.days,
          start: isoDate(streak.start),
          end: isoDate(streak.end),
        },
        sports: recapSports(activities, recap).map(
          ({ sport, share, time, count }) => ({ sport, share, time, count }),
        ),
        biggestMonth: {
          ...peak.biggestMonth,
          month: peak.biggestMonth.month + 1,
        },
        best30Days: {
          start: isoDate(best.start),
          end: isoDate(best.end),
          time: best.time,
        },
        standouts: Object.fromEntries(
          recapStandouts(activities, recap).flatMap(({ activity, kinds }) =>
            kinds.map((kind) => [kind, activity.id]),
          ),
        ),
      },
      expected,
    );
  });

void test('the season offers January to the year that ended', () => {
  for (const { today, ...expected } of corpus.seasons)
    assert.deepEqual(recapSeason(dayFromISODate(today)), expected, today);
});

void test('only years that have started are offered', () => {
  assert.deepEqual(
    recapYears(activities, dayFromISODate('2025-06-01')),
    [2025, 2024],
  );
});

for (const { description, sources, expected } of corpus.routes)
  void test(`recap routes: ${description}`, () => {
    const map = recapRouteMap(
      sources.map(({ date, polyline }) => ({
        day: dayFromISODate(date),
        sport: 'run',
        polyline,
      })),
    )!;
    const drawn = expected.drawn.map(
      (id) => sources.find((source) => source.id === id)!.date,
    );
    assert.deepEqual(
      map.routes.map(({ day }) => isoDate(day)),
      drawn,
    );
    assert.equal(map.elsewhere, expected.elsewhere);
    assert.ok(map.bounds.minX < map.bounds.maxX);
    assert.ok(map.bounds.minY < map.bounds.maxY);
  });

void test('every route is complete when the opening animation ends', () => {
  const recap = yearRecap(activities, 2025, dayFromISODate('2026-01-01'));
  for (let day = recap.first; day <= recap.last; day += 1)
    assert.equal(recapRoutePart(day, recap, 1), 1);
  assert.equal(recapRoutePart(recap.last, recap, 0.8), 0);
  assert.equal(recapRoutePart(recap.first, recap, 0.1), 0.5);
});

void test('finished place matches count without a route to draw', () => {
  const places = [
    { id: 'a', name: 'a', kinds: ['peak'], elevationM: 1 },
  ] as never;
  const source = (hasRoute: boolean, matched: boolean) =>
    recapPlaceSource({ day: 1, hasRoute, matched, places });
  assert.deepEqual(source(false, true), { day: 1, places });
  assert.deepEqual(source(true, true), { day: 1, places });
  assert.deepEqual(source(true, false), { day: 1, places: null });
  assert.equal(source(false, false), null);
});

void test('without routes there is no map', () => {
  assert.equal(recapRouteMap([]), null);
});

void test('sentences follow the shared wording', () => {
  const totals = (value: number): RecapTotals => ({
    count: value,
    distance: value,
    elevation: value,
    time: value,
  });
  for (const { total, previous, text, ...recap } of corpus.changes)
    assert.equal(
      recapChange(
        { ...recap, totals: totals(total), previous: totals(previous) },
        'distance',
      ),
      text,
    );
  for (const { text, ...values } of corpus.facts)
    assert.equal(recapFact({ totals: { ...totals(1), ...values } }), text);
  for (const { kinds, text } of corpus.standoutTitles)
    assert.equal(recapStandoutTitle(kinds), text);
});

void test('the recap link keeps unrelated parameters', () => {
  const href = 'https://example.test/stats/tiles?x=1#top';
  assert.equal(recapURL(href, 2026), '/stats/tiles?x=1&recap=2026#top');
  assert.equal(
    recapURL('https://example.test/stats/tiles?recap=2026', null),
    '/stats/tiles',
  );
  assert.equal(recapYearOf('?recap=2026'), 2026);
  assert.equal(recapYearOf('?recap=nope'), null);
  assert.equal(recapYearOf('?recap=2026&activity=5'), null);
});

void test('the rolling line peaks at the best 30 days', () => {
  const recap = yearRecap(activities, 2025, dayFromISODate('2026-01-01'));
  const peak = recapPeak(activities, recap)!;
  assert.equal(peak.rolling.length, 365);
  assert.equal(
    Math.max(...peak.rolling),
    peak.rolling[peak.best30Days!.end - recap.first],
  );
});

void test('best 30 days waits until the year has 30 days', () => {
  const recap = yearRecap(activities, 2026, dayFromISODate('2026-01-20'));
  assert.equal(recapPeak(activities, recap)!.best30Days, null);
});

for (const { description, year, today, sources, expected } of corpus.places)
  void test(`recap places: ${description}`, () => {
    const result = recapPlaces(
      sources.map(({ date, places }) => ({
        day: dayFromISODate(date),
        places,
      })),
      yearRecap([], year, dayFromISODate(today)),
    );
    if (!result || !expected) {
      assert.equal(result, expected);
      return;
    }
    const { detail, ...lead } = recapPlacesText(result);
    assert.deepEqual(
      {
        places: result.places.map(({ id, kind, visits }) => ({
          id,
          kind,
          visits,
        })),
        firstVisits: result.firstVisits,
        lead,
        detail,
      },
      expected,
    );
  });

for (const { description, first, last, sources, expected } of corpus.countries)
  void test(`countries: ${description}`, () => {
    const visited = visitedCountries(
      sources.map(({ date, regions }) => ({
        start_date_local: new Date(`${date}T23:30:00Z`),
        regions,
      })),
      dayFromISODate(first),
      dayFromISODate(last),
    );
    const area = (item: {
      code: string;
      count: number;
      first: number;
      last: number;
    }): ExpectedArea => ({
      code: item.code,
      count: item.count,
      first: isoDate(item.first),
      last: isoDate(item.last),
    });
    const { level, areas } = leadingAreas(visited);
    assert.deepEqual(
      {
        countries: visited.countries.map((country) => ({
          ...area(country),
          regions: country.regions.map(area),
        })),
        waiting: visited.waiting,
        level,
        leading: areas.map(({ code }) => code),
        months: areas[0]?.months ?? null,
        new: firstVisitCount(visited, areas),
        detail: recapCountriesText(visited),
      },
      expected,
    );
  });

void test('a route thumbnail stays inside its box', () => {
  const path = recapRoutePath(
    polyline.encode([
      [47, 8],
      [47.1, 8.3],
      [47.05, 8.1],
    ]),
  )!;
  const values = path.match(/[\d.]+/g)!.map(Number);
  assert.ok(values.every((value) => value >= 0 && value <= 100));
  assert.equal(recapRoutePath(null), null);
});
