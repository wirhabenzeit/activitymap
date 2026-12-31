import { toPersistedValues } from './filter';
import { type RootState } from './index';

export type PersistedUiState = Pick<
  RootState,
  | 'baseMap'
  | 'overlayMaps'
  | 'position'
  | 'threeDim'
  | 'showPhotos'
  | 'showPlaces'
  | 'routeDisplay'
  | 'statsSports'
  | 'sportType'
  | 'dateRange'
  | 'values'
  | 'search'
  | 'place'
  | 'region'
  | 'binary'
>;

/** Persist the user's map, stats and filter choices. Derived values such as
 * `sportGroup` are restored from their source instead of being stored twice. */
export const persistedUiState = (state: RootState): PersistedUiState => ({
  baseMap: state.baseMap,
  overlayMaps: state.overlayMaps,
  position: state.position,
  threeDim: state.threeDim,
  showPhotos: state.showPhotos,
  showPlaces: state.showPlaces,
  routeDisplay: state.routeDisplay,
  statsSports: state.statsSports,
  sportType: state.sportType,
  dateRange: state.dateRange,
  values: toPersistedValues(state.values),
  search: state.search,
  place: state.place,
  region: state.region,
  binary: state.binary,
});
