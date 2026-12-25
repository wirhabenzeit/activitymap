import type { PaginationState } from '@tanstack/react-table';
import { create } from 'zustand';

import type { PlaceKindFilter } from '~/lib/place-history';
import type { HistoryRange } from '~/lib/stats/history';
import type { Sport } from '~/lib/stats/tile-data';
import type { StatsTileID } from '~/settings/stats-tiles.generated';

export type BrowsingValues = {
  'list:pagination': PaginationState;
  'places:kind': PlaceKindFilter;
  'places:pagination': PaginationState;
  'stats:options': Partial<Record<StatsTileID, string>>;
  'stats:calendarDay': number | null;
  'stats:monthDay': number | null;
  'stats:yearMonth': number | null;
  'stats:recordsPeriod': 'currentYear' | 'allTime';
  'stats:volumeGrouping': HistoryRange;
  'stats:volumePeriod': number | null;
  'stats:hillinessSport': Sport;
  'stats:hillinessMonth': number | null;
  'stats:comparison:year': number;
  'stats:comparison:month': number;
  // The recap card an activity was opened from, to return to it.
  'stats:recapCard': { year: number; card: string } | null;
};
export type BrowsingKey = keyof BrowsingValues;
export type BrowsingScrollKey =
  | 'list:scroll'
  | 'places:scroll'
  | 'stats:dashboard'
  | 'stats:calendarScroll'
  | `stats:focus:${StatsTileID}`;

// Session-only context: keys determine their value type; no activity payloads.
export const browsing = create<{
  values: Partial<BrowsingValues>;
  positions: Partial<Record<BrowsingScrollKey, { top: number; left: number }>>;
}>()(() => ({ values: {}, positions: {} }));

export function resetBrowsingContext() {
  browsing.setState({ values: {}, positions: {} });
}
