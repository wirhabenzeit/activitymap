'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';

import type { Activity } from '~/lib/activity';
import { navigateToView } from '~/lib/app-views';
import { canFrameRoute, routeCoordinates } from '~/lib/route-framing';
import { showActivityOnMap } from '~/lib/show-on-map';
import { store } from '~/store';

export type MapActionVariant = 'show' | 'clear-filters-and-show';
export type ActivityMapCommand = (
  activity: Activity,
  variant: MapActionVariant,
) => void;

/** Single memoized Show-on-map route predicate for detail actions and row menus. */
export function useCanShowOnMap(
  activity: Pick<Activity, 'map_polyline' | 'map_summary_polyline'>,
): boolean {
  const { map_polyline, map_summary_polyline } = activity;
  return useMemo(
    () =>
      canFrameRoute(routeCoordinates({ map_polyline, map_summary_polyline })),
    [map_polyline, map_summary_polyline],
  );
}

/** A screen owns library access. Rows receive this command, never observers. */
export function useShowOnMap(activities: Activity[] | undefined) {
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(
    (activity: Activity, variant: MapActionVariant) => {
      const result = showActivityOnMap(
        store,
        activity,
        activities ?? [activity],
        variant === 'clear-filters-and-show',
      );
      if (result !== 'shown') {
        store.getState().addNotification({
          type: 'info',
          title: 'Map camera',
          message:
            result === 'no-route'
              ? 'This activity has no GPS route to frame.'
              : result === 'unavailable'
                ? 'This activity is no longer available.'
                : 'This activity is hidden by filters. Clear filters and try again.',
        });
        return;
      }
      if (pathname === '/selection-prototype')
        router.push('/selection-prototype?view=map');
      else navigateToView(router, '/map');
    },
    [activities, pathname, router],
  );
}
