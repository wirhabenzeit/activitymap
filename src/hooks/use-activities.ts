'use client';

import type { FeatureCollection } from 'geojson';
import { useMemo } from 'react';

import type { Activity } from '~/lib/activity';
import { createFeature } from '~/lib/activity-utils';
import { hasStoredLibraryAccess } from '~/lib/stored-library-access';
import { libraryQueryState } from '~/lib/sync/library-query-state';
import { dtoToActivityWithPlaces } from '~/lib/sync/v1-mappers';
import { useShallowStore } from '~/store';

import { useLibrarySnapshot } from './use-library-snapshot';

/** Signed out, or on a retired share link: there is nothing to load. */
const noLibraryState = {
  ...libraryQueryState(null, undefined, 0),
  hasNextPage: false,
};

export function useActivities() {
  const library = useLibrarySnapshot();
  const activityDTOs = library.snapshot?.activities;
  const loaded = library.snapshot?.loaded;
  const matchingVersion = library.snapshot?.syncState?.placeMatchingVersion;
  const placeUserId = useShallowStore((state) =>
    !state.isGuest && hasStoredLibraryAccess(state.user)
      ? state.user?.id
      : undefined,
  );
  const authenticatedData = useMemo(
    () =>
      loaded && activityDTOs
        ? activityDTOs.map((dto) =>
            dtoToActivityWithPlaces(dto, placeUserId ?? '', matchingVersion),
          )
        : undefined,
    [loaded, activityDTOs, placeUserId, matchingVersion],
  );
  const state = useMemo(
    () =>
      library.scope
        ? libraryQueryState(
            library.snapshot,
            library.sync,
            authenticatedData?.length ?? 0,
          )
        : noLibraryState,
    [library.scope, library.snapshot, library.sync, authenticatedData?.length],
  );
  // A search-only render must not publish a new browsing-context value before
  // its deferred projection changes. Preserve query identity for that pass.
  return useMemo(
    () => ({
      ...state,
      data: authenticatedData,
      refetch: library.refetch,
      fetchNextPage: library.refetch,
    }),
    [state, authenticatedData, library.refetch],
  );
}

export function useActivityGeoJson() {
  const { data: activities } = useActivities();

  return useActivityGeoJsonFromActivities(activities);
}

export function useActivityGeoJsonFromActivities(
  activities: Activity[] | undefined,
) {
  return useMemo<FeatureCollection>(() => {
    if (!activities) return { type: 'FeatureCollection', features: [] };

    return {
      type: 'FeatureCollection',
      features: activities
        .filter((act) => act.map_polyline ?? act.map_summary_polyline)
        .map(createFeature),
    };
  }, [activities]);
}
