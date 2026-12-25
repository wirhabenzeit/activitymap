'use client';

import { usePathname } from 'next/navigation';

import { appViewForPath } from '~/components/layout/nav-view';
import { ALL_PLACE_KINDS, allPlaceKinds } from '~/lib/place-history';

import { useBrowsingState } from './use-browsing-context';

/** Places also restricts its own list by kind; the other views ignore that. */
export function usePlaceKindRestriction() {
  const places = appViewForPath(usePathname()) === 'places';
  const [kinds, setKinds] = useBrowsingState('places:kinds', ALL_PLACE_KINDS);
  return {
    restricted: places && !allPlaceKinds(kinds),
    resetKinds: () => {
      if (places) setKinds(ALL_PLACE_KINDS);
    },
  };
}
