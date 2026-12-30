import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type RecapStatsRow, sharedRecapStats } from './recap';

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
    distance: 30.1,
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

void test('an empty year has zero totals, and a past year is complete', () => {
  const stats = sharedRecapStats([], 2025, during);
  assert.equal(stats.complete, true);
  assert.equal(stats.count, 0);
  assert.deepEqual(stats.sports, []);
  assert.throws(() => sharedRecapStats([], 1, during));
});
