import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import polyline from '@mapbox/polyline';

import { recapURL, recapYearOf } from '~/components/stats/recap/url';

import {
  type RecapActivity,
  type RecapTotals,
  recapPeak,
  recapPlaces,
  recapSeason,
  recapSports,
  recapStandouts,
  recapYears,
  yearRecap,
} from './recap';
import { recapRouteMap, recapRoutePath } from './recap-routes';
import { type Sport, dayFromISODate, isoDate } from './tile-data';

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

void test('routes are framed around the busiest area and counted elsewhere', () => {
  const route = (day: number, lat: number, lon: number) => ({
    day,
    sport: 'run' as const,
    polyline: polyline.encode([
      [lat, lon],
      [lat + 0.01, lon + 0.01],
    ]),
  });
  const map = recapRouteMap([
    route(3, 47.3, 8.5),
    route(1, 47.4, 8.6),
    route(2, -33.9, 18.4),
    { day: 4, sport: 'run', polyline: null },
    { day: 5, sport: 'run', polyline: '???' },
  ])!;
  assert.deepEqual(
    map.routes.map(({ day }) => day),
    [1, 3],
  );
  assert.equal(map.elsewhere, 1);
  assert.ok(map.bounds.minX < map.bounds.maxX);
  assert.ok(map.bounds.minY < map.bounds.maxY);
  assert.equal(recapRouteMap([]), null);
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

void test('places are distinct, highest first, and split new from known', () => {
  const place = (
    id: string,
    elevationM: number | null,
    kinds: ('peak' | 'pass' | 'hut')[] = ['peak'],
  ) => ({ id, name: id, kinds, elevationM });
  const window = { first: 100, last: 200 };
  const year = [
    { day: 100, places: [place('low', 900), place('low', 900)] },
    {
      day: 150,
      places: [place('high', 3000, ['hut', 'pass']), place('low', 900)],
    },
    { day: 160, places: [place('unknown', null)] },
    { day: 201, places: [place('later', 4000)] },
  ];
  const result = recapPlaces(
    [{ day: 50, places: [place('low', 900)] }, ...year],
    window,
  )!;
  assert.deepEqual(
    result.places.map(({ id, kind, visits }) => [id, kind, visits]),
    [
      ['high', 'pass', 1],
      ['low', 'peak', 2],
      ['unknown', 'peak', 1],
    ],
  );
  assert.equal(result.firstVisits, 2);
  // Unmatched earlier routes could hide visits, so no claim is made.
  assert.equal(
    recapPlaces([{ day: 50, places: null }, ...year], window)!.firstVisits,
    null,
  );
  assert.equal(recapPlaces([{ day: 150, places: [] }], window), null);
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
