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
