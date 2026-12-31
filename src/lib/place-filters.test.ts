import assert from 'node:assert/strict';
import test from 'node:test';

import { matchesPlaceFilters } from './place-filters';
import type { LibraryPlace } from './place-library';

const place = (overrides: Partial<LibraryPlace>) =>
  ({
    kinds: ['peak'],
    elevationM: 3000,
    activityCount: 2,
    ...overrides,
  }) as LibraryPlace;

void test('place filters combine, include their minimum and drop unknown elevations', () => {
  const filters = [
    { id: 'kind', value: ['peak', 'hut'] },
    { id: 'elevation', value: 3000 },
    { id: 'visits', value: 2 },
  ];
  assert.ok(matchesPlaceFilters(place({}), filters));
  assert.ok(matchesPlaceFilters(place({ kinds: ['pass', 'hut'] }), filters));
  assert.ok(!matchesPlaceFilters(place({ kinds: ['pass'] }), filters));
  assert.ok(!matchesPlaceFilters(place({ elevationM: 2999 }), filters));
  assert.ok(!matchesPlaceFilters(place({ elevationM: null }), filters));
  assert.ok(!matchesPlaceFilters(place({ activityCount: 1 }), filters));
  assert.ok(matchesPlaceFilters(place({ elevationM: null }), []));
});

void test('a border place matches either side, and a country all its regions', () => {
  const border = place({ regions: ['CH-VS', 'IT-23'] });
  const matches = (candidate: LibraryPlace, id: string, value: string[]) =>
    matchesPlaceFilters(candidate, [{ id, value }]);
  assert.ok(matches(border, 'region', ['CH-VS']));
  assert.ok(matches(border, 'region', ['CH-GR', 'IT-23']));
  assert.ok(!matches(border, 'region', ['CH-GR']));
  assert.ok(matches(border, 'country', ['IT']));
  assert.ok(!matches(border, 'country', ['FR']));
  assert.ok(!matches(place({}), 'country', ['CH']), 'unknown never matches');
  assert.ok(matches(place({}), 'country', []));
});
