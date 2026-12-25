'use client';

import { useRouter } from 'next/navigation';
import { useCallback } from 'react';

import type { Activity } from '~/lib/activity';
import { navigateToView } from '~/lib/app-views';
import type { PlaceFilter } from '~/lib/place-library';
import { store } from '~/store';
import { applyFilters } from '~/store/filter';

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
        const state = store.getState();
        state.requestRouteFit(
          (activities ?? [])
            .filter((activity) => applyFilters(state, activity))
            .map((activity) => activity.id),
        );
      }
      navigateToView(router, destination === 'map' ? '/map' : '/list');
    },
    [activities, router],
  );
}
