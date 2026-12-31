import assert from 'node:assert/strict';
import test from 'node:test';

import type { Activity } from './activity';
import { placeHistory, sortPlaces } from './place-history';
import type { LibraryPlace } from './place-library';

const place = (
  name: string,
  elevationM: number | null,
  activityCount = 1,
  latestVisit = '2026-01-01T00:00:00.000Z',
): LibraryPlace => ({
  id: name,
  name,
  elevationM,
  activityCount,
  latestVisit,
  firstVisit: latestVisit,
  activityIds: [],
  kinds: ['peak'],
  latitude: 47,
  longitude: 8,
});

void test('places sort both ways with unknown elevations last and ties by name', () => {
  const places = [
    place('Zug', 400, 3),
    place('Älpli', null, 3, '2026-05-01T00:00:00.000Z'),
    place('Berg', 0, 9),
    place('Alp', null),
  ];
  const order = (id: string, desc: boolean) =>
    sortPlaces(places, [{ id, desc }]).map(({ name }) => name);
  assert.deepEqual(order('elevation', true), ['Zug', 'Berg', 'Alp', 'Älpli']);
  assert.deepEqual(order('elevation', false), ['Berg', 'Zug', 'Alp', 'Älpli']);
  assert.deepEqual(order('visits', true), ['Berg', 'Älpli', 'Zug', 'Alp']);
  assert.deepEqual(order('latest', true), ['Älpli', 'Alp', 'Berg', 'Zug']);
  assert.deepEqual(order('name', false), ['Alp', 'Älpli', 'Berg', 'Zug']);
  assert.deepEqual(
    sortPlaces(places, []).map(({ name }) => name),
    order('latest', true),
  );
  assert.deepEqual(order('name', true), ['Zug', 'Berg', 'Älpli', 'Alp']);
});

void test('places sort by country and region with unknown ones last', () => {
  const places = [
    place('Unknown', 1),
    { ...place('Matterhorn', 1), regions: ['CH-VS', 'IT-23'] },
    { ...place('Säntis', 1), regions: ['CH-AI'] },
    { ...place('Vaduz', 1), regions: ['LI'] },
  ];
  const order = (id: string, desc: boolean) =>
    sortPlaces(places, [{ id, desc }]).map(({ name }) => name);
  assert.deepEqual(order('country', false), [
    'Vaduz',
    'Säntis',
    'Matterhorn',
    'Unknown',
  ]);
  assert.deepEqual(order('country', true), [
    'Matterhorn',
    'Säntis',
    'Vaduz',
    'Unknown',
  ]);
  assert.deepEqual(order('region', true).slice(0, 2), ['Matterhorn', 'Säntis']);
});

const activity = (
  id: number,
  date: string,
  sport_type: Activity['sport_type'],
) => ({ id, start_date_local: new Date(date), sport_type });

void test('history covers every year to the current one and groups sports', () => {
  const byID = new Map(
    [
      // Local wall time encoded as UTC: still 31 December and 1 January.
      activity(1, '2022-12-31T23:59:00.000Z', 'Hike'),
      activity(2, '2023-01-01T00:01:00.000Z', 'TrailRun'),
      activity(3, '2025-01-01T12:00:00.000Z', 'BackcountrySki'),
      activity(4, '2025-06-01T12:00:00.000Z', 'Run'),
    ].map((item) => [item.id, item]),
  );
  const history = placeHistory({ activityIds: [2, 1, 3, 99] }, byID, 2026);
  assert.deepEqual(
    history.visits.map(({ id }) => id),
    [3, 2, 1],
  );
  assert.deepEqual(
    history.years.map(({ year, total }) => [year, total]),
    [
      [2022, 1],
      [2023, 1],
      [2024, 0],
      [2025, 1],
      [2026, 0],
    ],
  );
  assert.deepEqual(
    [...history.sports],
    [
      ['bcXcSki', 1],
      ['trailHike', 2],
    ],
  );
  assert.equal(history.months[0], 2);
  assert.equal(history.months[11], 1);
  assert.equal(history.longestGapDays, 731);
  assert.deepEqual(placeHistory({ activityIds: [] }, byID, 2026).years, []);
});
