'use client';

import { useSyncExternalStore } from 'react';

import {
  currentRecapYear,
  subscribeBrowsingHistory,
} from '~/lib/browsing-history';

/** The year whose recap is open, from the URL. */
export function useRecapYear(): number | null {
  return useSyncExternalStore(
    subscribeBrowsingHistory,
    currentRecapYear,
    () => null,
  );
}
