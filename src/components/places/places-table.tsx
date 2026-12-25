'use client';

import { ArrowDown, ArrowUp } from 'lucide-react';
import { useCallback, useLayoutEffect, useState } from 'react';

import { PlaceBadge } from '~/components/places/place-badge';
import { useRetainedScrollRef } from '~/hooks/use-browsing-context';
import {
  useDateFormat,
  useDisplayUnits,
  useFormattingLocale,
} from '~/hooks/use-display-preferences';
import { formatPreferredDate } from '~/lib/date-preferences';
import type { PlaceSort, PlaceSortKey } from '~/lib/place-history';
import type { LibraryPlace } from '~/lib/place-library';
import { formatMeasurement } from '~/lib/units';
import { cn } from '~/lib/utils';

const columns: { key: PlaceSortKey; label: string; short?: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'elevation', label: 'Elevation', short: 'Elev.' },
  { key: 'visits', label: 'Visits' },
  { key: 'latest', label: 'Last visit' },
];
/** Rows rendered at first and added whenever the end comes near. */
const ROW_STEP = 200;

export function PlacesTable({
  places,
  activeId,
  sort,
  onSort,
  onOpen,
}: {
  places: readonly LibraryPlace[];
  activeId: string | null;
  sort: PlaceSort;
  onSort: (key: PlaceSortKey) => void;
  onOpen: (id: string, origin: HTMLElement) => void;
}) {
  const units = useDisplayUnits();
  const locale = useFormattingLocale();
  const dateFormat = useDateFormat();
  const [scrollerRef, attachScroller] = useRetainedScrollRef('places:scroll');
  const [limit, setLimit] = useState(ROW_STEP);
  const activeIndex = activeId
    ? places.findIndex((place) => place.id === activeId)
    : -1;
  const shown = places.slice(0, Math.max(limit, activeIndex + 20));

  const revealActive = useCallback(() => {
    const scroller = scrollerRef.current;
    const row = scroller?.querySelector(`[data-place-id="${activeId}"]`);
    if (!scroller || !row) return;
    // Scroll only the table, never its ancestors, which may be mid-transition.
    const bounds = scroller.getBoundingClientRect();
    const rowBounds = row.getBoundingClientRect();
    const header =
      scroller.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    if (rowBounds.top < bounds.top + header)
      scroller.scrollTop += rowBounds.top - bounds.top - header;
    else if (rowBounds.bottom > bounds.bottom)
      scroller.scrollTop += rowBounds.bottom - bounds.bottom;
  }, [activeId, scrollerRef]);
  useLayoutEffect(() => {
    if (activeId) revealActive();
  }, [activeId, revealActive]);

  return (
    <div
      ref={attachScroller}
      data-testid="places-scroll"
      className="@container min-h-0 flex-1 overflow-y-auto bg-background"
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        if (
          limit < places.length &&
          scrollHeight - scrollTop - clientHeight < 1000
        )
          setLimit(limit + ROW_STEP);
      }}
    >
      <table
        className="w-full text-xs whitespace-nowrap tabular-nums"
        aria-rowcount={places.length + 1}
      >
        <thead className="sticky top-0 z-10 bg-muted">
          <tr>
            {columns.map(({ key, label, short }) => {
              const sorted = sort.key === key;
              const Arrow = sort.descending ? ArrowDown : ArrowUp;
              return (
                <th
                  key={key}
                  scope="col"
                  className="p-0 font-medium text-muted-foreground"
                  aria-sort={
                    sorted
                      ? sort.descending
                        ? 'descending'
                        : 'ascending'
                      : undefined
                  }
                >
                  <button
                    type="button"
                    className={cn(
                      'flex h-10 w-full cursor-pointer items-center justify-end gap-1 px-1.5 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @md:px-3',
                      key === 'name' && 'flex-row-reverse pl-2 @md:pl-3',
                      sorted && 'font-semibold text-foreground',
                    )}
                    aria-label={label}
                    onClick={() => onSort(key)}
                  >
                    {sorted && (
                      <Arrow className="size-3 shrink-0" aria-hidden />
                    )}
                    {short ? (
                      <>
                        <span className="@md:hidden">{short}</span>
                        <span className="hidden @md:inline">{label}</span>
                      </>
                    ) : (
                      label
                    )}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((place, index) => {
            const active = place.id === activeId;
            return (
              <tr
                key={place.id}
                data-place-id={place.id}
                aria-rowindex={index + 2}
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'h-9 cursor-pointer border-b hover:bg-muted/60',
                  active &&
                    'bg-header-background/10 shadow-[inset_3px_0_0_var(--color-header-background)] hover:bg-header-background/10',
                )}
                onClick={(event) =>
                  onOpen(place.id, event.currentTarget.querySelector('button')!)
                }
              >
                <td className="w-full max-w-0 p-0">
                  <button
                    type="button"
                    className="flex h-9 w-full min-w-0 cursor-pointer items-center gap-2 pr-1 pl-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @md:pl-3"
                    title={place.name}
                  >
                    <PlaceBadge place={place} />
                    <span className="truncate">{place.name}</span>
                  </button>
                </td>
                <td className="px-1.5 text-right @md:px-3">
                  {formatMeasurement(
                    place.elevationM,
                    'elevation',
                    units,
                    locale,
                  )}
                </td>
                <td className="px-1.5 text-right @md:px-3">
                  {place.activityCount}
                </td>
                <td className="px-1.5 text-right @md:px-3">
                  {formatPreferredDate(place.latestVisit, dateFormat, locale)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
