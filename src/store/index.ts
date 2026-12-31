import { create } from 'zustand';
import {
  type StateStorage,
  createJSONStorage,
  devtools,
  persist,
} from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { useShallow } from 'zustand/shallow';

import { sanitizePlaceFilter } from '~/lib/place-library';
import { baseMaps, defaultMapPosition, overlayMaps } from '~/settings/map';

import { type AuthSlice, createAuthSlice } from './auth';
import {
  type FilterSlice,
  type ValueColumn,
  createFilterSlice,
  initializeValues,
  restorePersistedSportSelection,
  sanitizePersistedBinary,
  sanitizePersistedDateRange,
  sanitizeRegionFilter,
} from './filter';
import { type ListSlice, createListSlice } from './list';
import { type MapSlice, createMapSlice, isRouteDisplay } from './map';
import {
  type NotificationSlice,
  createNotificationSlice,
} from './notifications';
import { type PersistedUiState, persistedUiState } from './persistence';
import { type SelectionSlice, createSelectionSlice } from './selection';
import {
  type StatsScopeSlice,
  createStatsScopeSlice,
  initialStatsSports,
  sanitizeStatsSports,
} from './stats-scope';

// Combine all slice types into the root state type
export type RootState = ListSlice &
  SelectionSlice &
  MapSlice &
  FilterSlice &
  StatsScopeSlice &
  AuthSlice &
  NotificationSlice;

const noopStorage: StateStorage = {
  getItem: () => null,
  // eslint-disable-next-line @typescript-eslint/no-empty-function
  setItem: () => {},
  // eslint-disable-next-line @typescript-eslint/no-empty-function
  removeItem: () => {},
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export const sanitizeValues = (value: unknown): RootState['values'] => {
  const values = initializeValues();
  if (!isRecord(value)) return values;

  for (const key of Object.keys(values) as ValueColumn[]) {
    const candidate = value[key];
    if (
      isRecord(candidate) &&
      isFiniteNumber(candidate.value) &&
      (candidate.operator === '>=' || candidate.operator === '<=')
    ) {
      values[key] = {
        value: candidate.value,
        operator: candidate.operator,
      };
    }
  }
  return values;
};

const sanitizePosition = (
  value: unknown,
): RootState['position'] | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const longitude = value.longitude;
  const latitude = value.latitude;
  const zoom = value.zoom;
  if (
    !isFiniteNumber(longitude) ||
    !isFiniteNumber(latitude) ||
    !isFiniteNumber(zoom)
  ) {
    return undefined;
  }

  const bearing = isFiniteNumber(value.bearing)
    ? value.bearing
    : defaultMapPosition.bearing;
  const pitch = isFiniteNumber(value.pitch)
    ? value.pitch
    : defaultMapPosition.pitch;

  const paddingValue = value.padding;
  const padding =
    isRecord(paddingValue) &&
    isFiniteNumber(paddingValue.top) &&
    isFiniteNumber(paddingValue.right) &&
    isFiniteNumber(paddingValue.bottom) &&
    isFiniteNumber(paddingValue.left)
      ? {
          top: paddingValue.top,
          right: paddingValue.right,
          bottom: paddingValue.bottom,
          left: paddingValue.left,
        }
      : defaultMapPosition.padding;

  return {
    longitude,
    latitude,
    zoom,
    bearing,
    pitch,
    padding,
  };
};

// Create the store with all middlewares and slices
export const store = create<RootState>()(
  devtools(
    persist(
      immer((set, get, store) => ({
        ...createListSlice(set, get, store),
        ...createSelectionSlice(set, get, store),
        ...createMapSlice(set, get, store),
        ...createFilterSlice(set, get, store),
        ...createStatsScopeSlice(set, get, store),
        ...createAuthSlice(set, get, store),
        ...createNotificationSlice(set, get, store),
      })),
      {
        name: 'activitymap-ui-state',
        version: 1,
        storage: createJSONStorage(() =>
          typeof window === 'undefined' ? noopStorage : window.localStorage,
        ),
        partialize: persistedUiState,
        merge: (persistedState, currentState) => {
          const persisted = (persistedState ?? {}) as Partial<PersistedUiState>;
          const place = sanitizePlaceFilter(persisted.place);

          const baseMap =
            typeof persisted.baseMap === 'string' &&
            persisted.baseMap in baseMaps
              ? persisted.baseMap
              : currentState.baseMap;

          const overlayMapsState = Array.isArray(persisted.overlayMaps)
            ? persisted.overlayMaps.filter(
                (overlay): overlay is keyof typeof overlayMaps =>
                  typeof overlay === 'string' && overlay in overlayMaps,
              )
            : currentState.overlayMaps;

          const { sportType, sportGroup } = restorePersistedSportSelection(
            persisted,
            currentState.sportType,
          );

          return {
            ...currentState,
            baseMap,
            overlayMaps: overlayMapsState,
            position:
              sanitizePosition(persisted.position) ?? currentState.position,
            threeDim:
              typeof persisted.threeDim === 'boolean'
                ? persisted.threeDim
                : currentState.threeDim,
            showPhotos:
              typeof persisted.showPhotos === 'boolean'
                ? persisted.showPhotos
                : currentState.showPhotos,
            showPlaces:
              typeof persisted.showPlaces === 'boolean'
                ? persisted.showPlaces
                : currentState.showPlaces,
            routeDisplay: isRouteDisplay(persisted.routeDisplay)
              ? persisted.routeDisplay
              : currentState.routeDisplay,
            statsSports: sanitizeStatsSports(
              persisted.statsSports,
              initialStatsSports(sportType),
            ),
            sportType,
            sportGroup,
            dateRange: sanitizePersistedDateRange(persisted.dateRange),
            values: sanitizeValues(persisted.values),
            search:
              typeof persisted.search === 'string'
                ? persisted.search
                : currentState.search,
            // Boolean values from version 1 were invisible false defaults,
            // not user choices, so only the explicit Any/Yes/No modes carry
            // forward.
            binary: sanitizePersistedBinary(persisted.binary),
            region: sanitizeRegionFilter(persisted.region),
            place:
              !currentState.isInitialized ||
              (currentState.user?.stravaConnected &&
                place?.userId === currentState.user?.id)
                ? place
                : undefined,
          };
        },
      },
    ),
    { name: 'Strava Store' },
  ),
);

export const useStore = store;

export const useShallowStore = Object.assign(
  <T>(selector: (state: RootState) => T) => useStore(useShallow(selector)),
  {
    subscribe: (...args: Parameters<typeof store.subscribe>) =>
      store.subscribe(...args),
    getState: () => store.getState(),
    setState: (...args: Parameters<typeof store.setState>) =>
      store.setState(...args),
  },
);
