import type { LibraryPlace } from '~/lib/place-library';

export type PlaceKind = LibraryPlace['kinds'][number];
/** The Places table's column filters; an absent or empty one is off. */
export type PlaceFilterValues = {
  kind: PlaceKind[];
  /** Metres. Unknown elevations never match. */
  elevation: number;
  visits: number;
};
export type PlaceFilterID = keyof PlaceFilterValues;

export const placeFilters: {
  [ID in PlaceFilterID]: (
    place: LibraryPlace,
    value: PlaceFilterValues[ID],
  ) => boolean;
} = {
  kind: (place, kinds) =>
    !kinds.length || place.kinds.some((kind) => kinds.includes(kind)),
  elevation: (place, least) =>
    place.elevationM !== null && place.elevationM >= least,
  visits: (place, least) => place.activityCount >= least,
};

/** The table's own rule, for places looked up outside it. */
export function matchesPlaceFilters(
  place: LibraryPlace,
  filters: readonly { id: string; value: unknown }[],
) {
  return filters.every(({ id, value }) =>
    id in placeFilters
      ? placeFilters[id as PlaceFilterID](place, value as never)
      : true,
  );
}
