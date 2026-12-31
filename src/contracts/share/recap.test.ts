import assert from 'node:assert/strict';
import { test } from 'node:test';

import { statsFormat } from '~/components/stats/tiles/format';

import {
  type RecapStatsRow,
  sharedRecapCountries,
  sharedRecapStats,
  sharedRecapStatsSchema,
} from './recap';

const row = (
  start_date_local: string,
  overrides: Partial<RecapStatsRow> = {},
): RecapStatsRow => ({
  sport_type: 'Run',
  start_date_local,
  distance: 10_040,
  moving_time: 3600,
  total_elevation_gain: 100.4,
  ...overrides,
});
const during = Date.UTC(2026, 11, 30, 12);

void test('a year is reduced to totals; other years do not count', () => {
  const stats = sharedRecapStats(
    [
      row('2025-12-31T23:30:00.000Z'),
      row('2026-01-01T00:10:00.000Z'),
      row('2026-01-02T08:00:00.000Z'),
      row('2026-03-05T08:00:00.000Z', {
        sport_type: 'Ride',
        moving_time: 7200,
        distance: null,
      }),
      // Ahead of the server's clock, but today where the athlete is.
      row('2026-12-31T01:00:00.000Z', { sport_type: 'SomethingNew' }),
      row('2027-01-01T00:00:00.000Z'),
    ],
    2026,
    during,
  );
  assert.deepEqual(stats, {
    year: 2026,
    complete: false,
    count: 4,
    distance: 30,
    elevation: 402,
    time: 5,
    active_days: 4,
    longest_streak: 2,
    sports: [
      { sport: 'run', percent: 40 },
      { sport: 'ride', percent: 40 },
      { sport: 'misc', percent: 20 },
    ],
    months: [2, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1],
  });
});

void test('totals leave the server no more precise than they are shown', () => {
  const stats = sharedRecapStats(
    [
      row('2026-01-01T08:00:00.000Z', { distance: 400, moving_time: 37_440 }),
      row('2026-02-01T08:00:00.000Z', { distance: 0, moving_time: 1500 }),
    ],
    2026,
    during,
  );
  assert.equal(stats.distance, 0);
  assert.equal(stats.time, 11);
  assert.deepEqual(stats.months.slice(0, 3), [10, 0.4, 0]);
  const format = statsFormat();
  assert.equal(format.formatWithUnit(stats.distance, 'distance'), '0 km');
  assert.equal(format.formatWithUnit(stats.months[0]!, 'time'), '10 h');
  assert.equal(format.formatWithUnit(stats.months[1]!, 'time'), '0.4 h');
  for (const precise of [
    { distance: 0.4 },
    { elevation: 100.4 },
    { time: 10.4 },
    { time: 9.96 },
    { months: [10.4, ...stats.months.slice(1)] },
  ])
    assert.equal(
      sharedRecapStatsSchema.safeParse({ ...stats, ...precise }).success,
      false,
      JSON.stringify(precise),
    );
});

void test('an empty year has zero totals, and a past year is complete', () => {
  const stats = sharedRecapStats([], 2025, during);
  assert.equal(stats.complete, true);
  assert.equal(stats.count, 0);
  assert.deepEqual(stats.sports, []);
  assert.throws(() => sharedRecapStats([], 1, during));
});

void test('countries are counted once, and not while too many routes wait', () => {
  const visit = (countries?: string[] | null, date = '2026-02-01') =>
    row(`${date}T08:00:00.000Z`, { countries });
  const known = Array.from({ length: 9 }, () => visit(['CH', 'IT']));
  assert.equal(
    sharedRecapCountries(
      [...known, visit(null), visit(), visit(['FR'], '2025-02-01')],
      2026,
    ),
    2,
  );
  assert.equal(
    sharedRecapCountries([...known, visit(null), visit(null)], 2026),
    undefined,
  );
  assert.equal(sharedRecapCountries([visit(), visit([])], 2026), 0);
  // Never which ones.
  const stats = sharedRecapStats(known, 2026, during);
  assert.equal(JSON.stringify(stats).includes('CH'), false);
});
