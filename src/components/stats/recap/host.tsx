'use client';

import dynamic from 'next/dynamic';

import { useRecapYear } from '~/hooks/use-recap-year';
import { type Activity } from '~/lib/activity';

// The story code and its animation library load when a recap is first opened.
const RecapOverlay = dynamic(() => import('./overlay'), { ssr: false });

export type RecapStatus = 'ready' | 'loading' | 'error';

/** Always receives the whole library: a recap ignores the Stats filters. */
export function StatsRecap(props: {
  activities: readonly Activity[] | undefined;
  status: RecapStatus;
  onRetry?: () => void;
  // Fixed reporting date for development previews.
  reportingDay?: number;
  // Absent when no activity view is mounted to open one in.
  onOpenActivity?: (id: number) => void;
}) {
  const year = useRecapYear();
  if (year === null) return null;
  return <RecapOverlay {...props} year={year} />;
}
