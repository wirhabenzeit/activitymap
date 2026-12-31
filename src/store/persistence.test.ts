import assert from 'node:assert/strict';
import test from 'node:test';

import {
  initializeBinary,
  initializeSportGroup,
  initializeSportType,
  initializeValues,
} from './filter';
import { type RootState } from './index';
import { persistedUiState } from './persistence';

void test('new saved state omits derived sport groups but keeps the toggles', () => {
  const state = {
    baseMap: 'standard',
    overlayMaps: [],
    position: {
      longitude: 8,
      latitude: 47,
      zoom: 10,
      bearing: 0,
      pitch: 0,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    },
    threeDim: false,
    showPhotos: true,
    showPlaces: false,
    routeDisplay: 'routes',
    statsSports: {},
    sportType: { ...initializeSportType(), Ride: false },
    sportGroup: { ...initializeSportGroup(), ride: 'mixed' },
    dateRange: { start: '2026-03-01', end: '2026-03-31' },
    values: {
      ...initializeValues(),
      distance: { value: 1_000, operator: '>=', displayValue: '1.' },
    },
    search: 'ride',
    place: undefined,
    region: 'CH-GR',
    binary: initializeBinary(),
  } as unknown as RootState;

  const persisted = persistedUiState(state);

  assert.equal(Object.hasOwn(persisted, 'sportGroup'), false);
  assert.equal(persisted.sportType.Ride, false);
  assert.equal(persisted.region, 'CH-GR');
  assert.equal(persisted.routeDisplay, 'routes');
  assert.deepEqual(persisted.values.distance, {
    value: 1_000,
    operator: '>=',
  });
});
