'use client';

import { useRouter } from 'next/navigation';
import { useCallback } from 'react';

import type { Activity } from '~/lib/activity';
import { navigateToView } from '~/lib/app-views';
import type { PlaceFilter } from '~/lib/place-library';
import { store } from '~/store';
import { applyFilters } from '~/store/filter';

/** Frame every route that matches the filters. */
function fitFiltered(activities: readonly Activity[] | undefined) {
  const state = store.getState();
  state.requestRouteFit(
    (activities ?? [])
      .filter((activity) => applyFilters(state, activity))
      .map((activity) => activity.id),
  );
}

/** Filter to a country or region, keeping the other filters, and go to the
 * map with every matching route in view. */
export function useShowRegion(activities: readonly Activity[] | undefined) {
  const router = useRouter();
  return useCallback(
    (code: string) => {
      store.getState().setRegion(code);
      store.getState().setOnlySelected(false);
      fitFiltered(activities);
      navigateToView(router, '/map');
    },
    [activities, router],
  );
}

/** Show activities / Show on map: filter to the place, keeping the other
 * filters, and go to that view. */
export function useShowPlace(activities: readonly Activity[] | undefined) {
  const router = useRouter();
  return useCallback(
    (place: PlaceFilter, destination: 'map' | 'list') => {
      store.getState().setPlace(place);
      store.getState().setOnlySelected(false);
      if (destination === 'map') {
        store.setState({ showPlaces: true });
        fitFiltered(activities);
      }
      navigateToView(router, destination === 'map' ? '/map' : '/list');
    },
    [activities, router],
  );
}
