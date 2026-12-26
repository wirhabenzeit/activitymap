'use client';

import type { ColumnFiltersState, Table } from '@tanstack/react-table';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { useShallow } from 'zustand/shallow';

import { BrowsingEmptyState } from '~/components/list/browsing-empty-state';
import { ActivityCardContent } from '~/components/list/card';
import { DataTable } from '~/components/list/data-table';
import {
  detailPresentation,
  inspectedActivity,
} from '~/components/list/inspection';
import type { Features } from '~/components/list/table-extensions';
import { Button } from '~/components/ui/button';
import { useActiveFilterCount } from '~/hooks/use-active-filter-count';
import { useBrowsingIDs } from '~/hooks/use-browsing-activities';
import { useBrowsingState } from '~/hooks/use-browsing-context';
import { useBrowsingLibrary } from '~/hooks/use-browsing-library';
import { useElementSize } from '~/hooks/use-element-size';
import { usePlaceLibrary } from '~/hooks/use-place-library';
import { useShowOnMap } from '~/hooks/use-show-on-map';
import { useShowPlace } from '~/hooks/use-show-place';
import {
  browsingHistoryServerSnapshot,
  browsingHistorySnapshot,
  closeActivityInspection,
  closePlace,
  openActivityInspection,
  openPlace,
  subscribeBrowsingHistory,
} from '~/lib/browsing-history';
import { matchesPlaceFilters } from '~/lib/place-filters';
import { sortPlaces } from '~/lib/place-history';
import {
  type LibraryPlace,
  type PlaceLibrary,
  buildPlaceLibrary,
  normalizePlaceSearch,
} from '~/lib/place-library';
import { useShallowStore } from '~/store';
import { useHeaderSearch } from '~/store/header-search';

import { ClearPlaceFilters } from './column-filters';
import { placeColumns } from './columns';
import { PlacePage } from './place-page';
import { inspectedPlace } from './url';

const NO_FILTERS: ColumnFiltersState = [];
const nouns = {
  one: 'Place',
  many: 'places',
  previous: 'Previous place',
  next: 'Next place',
};

/** The `/places` view, rendered by `AppViews`: the places visited by the
 * activities the shared filters include. Column filters, sorting and header search
 * only concern this list; a place's page always covers the whole library. */
export default function PlacesView() {
  const {
    query: { data: activities, hasNextPage, isFetching },
    filterIDs,
    byID,
  } = useBrowsingLibrary();
  const { library } = usePlaceLibrary();
  const browsingIDs = useBrowsingIDs(filterIDs);
  const matching = useMemo(() => new Set(browsingIDs), [browsingIDs]);
  const eligible = useMemo(() => new Set(filterIDs), [filterIDs]);
  const filtered = useActiveFilterCount() > 0;
  const visited = useMemo(
    () =>
      buildPlaceLibrary(
        (activities ?? []).filter(({ id }) => matching.has(id)),
        library.userId,
      ),
    [activities, matching, library.userId],
  );

  const [filters, setFilters] = useBrowsingState('places:filters', NO_FILTERS);
  const tableState = useShallowStore((state) => state.placesList);
  const { searching, query, endSearch } = useHeaderSearch(
    useShallow((state) => ({
      searching: state.active,
      query: state.query,
      endSearch: state.end,
    })),
  );
  const narrowing = useDeferredValue(
    searching ? normalizePlaceSearch(query) : '',
  );
  const listed = useMemo(
    () =>
      visited.searchEntries
        .filter(({ name }) => name.includes(narrowing))
        .map(({ place }) => place),
    [visited, narrowing],
  );

  const href = useSyncExternalStore(
    subscribeBrowsingHistory,
    browsingHistorySnapshot,
    browsingHistoryServerSnapshot,
  );
  const search = href ? new URL(href).search : '';
  const placeId = inspectedPlace(search);
  const place = placeId ? library.byId.get(placeId) : undefined;
  const activityId = place ? inspectedActivity(search) : 0;
  const activity =
    activityId && place?.activityIds.includes(activityId)
      ? byID.get(activityId)
      : undefined;
  const loaded = activities !== undefined && !hasNextPage && !isFetching;
  // Only a complete library proves that a linked place or activity is gone.
  useEffect(() => {
    if (!loaded || !placeId) return;
    if (!place) closePlace();
    else if (activityId && !activity) closeActivityInspection('places');
  }, [loaded, placeId, place, activityId, activity]);

  // Enter in header search opens the first place, as typed so far. The rows
  // narrow from a deferred query, so match the current text here instead.
  const firstRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    firstRef.current = () => {
      const typed = normalizePlaceSearch(query);
      const first = typed
        ? sortPlaces(
            visited.searchEntries
              .filter(
                ({ name, place }) =>
                  name.includes(typed) && matchesPlaceFilters(place, filters),
              )
              .map(({ place }) => place),
            tableState.sorting,
          )[0]
        : undefined;
      if (!first) return;
      openPlace(first.id);
      endSearch();
    };
  }, [query, visited, filters, tableState.sorting, endSearch]);
  useEffect(() => {
    useHeaderSearch.setState({ openFirstPlace: () => firstRef.current() });
    return () => useHeaderSearch.setState({ openFirstPlace: null });
  }, []);

  const [containerRef, { width, ready }] = useElementSize({ box: 'client' });
  const root = useRef<HTMLDivElement>(null);
  const attachRoot = useCallback(
    (element: HTMLDivElement | null) => {
      root.current = element;
      return containerRef(element);
    },
    [containerRef],
  );
  // Returning from an activity restores the place page's scroll and focus.
  const visit = useRef<{ id: number; top: number } | null>(null);
  const openVisit = (id: number) => {
    const scroller = root.current?.querySelector('[data-detail-scroll]');
    visit.current = { id, top: scroller?.scrollTop ?? 0 };
    openActivityInspection('places', id);
  };
  const shownActivity = activity?.id;
  useEffect(() => {
    if (shownActivity || !visit.current) return;
    const { id, top } = visit.current;
    visit.current = null;
    root.current?.querySelector('[data-detail-scroll]')?.scrollTo({ top });
    root.current
      ?.querySelector<HTMLElement>(`[data-visit-id="${id}"]`)
      ?.focus({ preventScroll: true });
  }, [shownActivity]);

  const showPlace = useShowPlace(activities);
  const showOnMap = useShowOnMap(activities);
  const show = useCallback(
    (place: LibraryPlace, destination: 'map' | 'list') => {
      if (library.userId)
        showPlace(
          { id: place.id, name: place.name, userId: library.userId },
          destination,
        );
    },
    [library.userId, showPlace],
  );
  const columns = useMemo(() => placeColumns(show), [show]);

  return (
    <div
      ref={attachRoot}
      data-testid="places-view"
      className="h-full w-full bg-muted"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <DataTable
        browsingKey="places"
        browsingDataReady={loaded}
        className="h-full"
        columns={columns}
        data={listed}
        sortRows={sortPlaces}
        rowAttribute="data-place-id"
        rowNouns={nouns}
        panelColumn="latest"
        activeId={ready && place ? place.id : ''}
        onRowClick={(row) => openPlace(row.original.id)}
        detailStepping
        detailPresentation={detailPresentation(width)}
        detailBackLabel={activity ? `Back to ${place?.name}` : 'Back to places'}
        onDetailBack={() =>
          activity ? closeActivityInspection('places') : closePlace()
        }
        detailProps={{
          label: activity ? undefined : 'Place detail',
          closeLabel: 'Close place details',
          nested: Boolean(activity),
        }}
        detail={
          !ready || !place ? undefined : activity ? (
            <ActivityCardContent
              key={activity.id}
              activity={activity}
              stickyHeader
              onShowOnMap={showOnMap}
              mapActionVariant={
                eligible.has(activity.id) ? 'show' : 'clear-filters-and-show'
              }
            />
          ) : (
            <PlacePage
              key={place.id}
              place={place}
              byID={byID}
              matching={matching}
              filtered={filtered}
              onOpenActivity={openVisit}
              onShow={(destination) => show(place, destination)}
            />
          )
        }
        emptyState={
          activities && browsingIDs.length > 0 ? (
            <div className="flex flex-col items-center gap-2 p-8 text-center text-sm">
              <p role="status">
                {visited.places.length
                  ? 'No matching places'
                  : countStatuses(visited, WAITING) > 0
                    ? 'Places on these activities have not been checked yet. They appear after matching and the next sync.'
                    : filtered
                      ? 'No visited places on these activities'
                      : 'No visited peaks, passes or huts yet'}
              </p>
              {visited.places.length > 0 && filters.length > 0 && (
                <Button
                  variant="link"
                  className="h-auto p-0"
                  onClick={() => setFilters(NO_FILTERS)}
                >
                  Clear table filters
                </Button>
              )}
            </div>
          ) : (
            <BrowsingEmptyState libraryCount={activities?.length ?? 0} />
          )
        }
        columnFilters={filters}
        setColumnFilters={setFilters}
        status={(table) => <PlacesStatus table={table} library={visited} />}
        {...tableState}
      />
    </div>
  );
}

/** Unknown is not "never visited": count the activities without a result. */
const WAITING = ['pending', 'unknown'];
const countStatuses = (
  { statusCounts }: PlaceLibrary,
  statuses: readonly string[],
) => statuses.reduce((sum, status) => sum + (statusCounts[status] ?? 0), 0);

function PlacesStatus({
  table,
  library,
}: {
  table: Table<Features, LibraryPlace>;
  library: PlaceLibrary;
}) {
  const waiting = countStatuses(library, WAITING);
  const count = table.getCoreRowModel().rows.length;
  const filtered = table.store.state.columnFilters.length > 0;
  return (
    <div
      data-testid="places-footer"
      className="flex min-h-6 flex-wrap items-center gap-x-1.5 px-1 text-xs text-muted-foreground tabular-nums"
    >
      <span role="status">
        {filtered && `${table.getFilteredRowModel().rows.length} of `}
        {count} {count === 1 ? 'place' : 'places'}
      </span>
      {filtered && <ClearPlaceFilters table={table} />}
      {/* Only this makes the list incomplete; activities without place data,
          such as those without GPS, stay that way. */}
      {waiting > 0 && (
        <span>
          · {waiting} {waiting === 1 ? 'activity' : 'activities'} not checked
          yet
        </span>
      )}
    </div>
  );
}
