'use client';

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { useShallow } from 'zustand/shallow';

import {
  BrowsingEmptyState,
  ClearFiltersButton,
} from '~/components/list/browsing-empty-state';
import { ActivityCardContent } from '~/components/list/card';
import { DataTable } from '~/components/list/data-table';
import {
  detailPresentation,
  inspectedActivity,
} from '~/components/list/inspection';
import { PlaceSymbol } from '~/components/place-symbol';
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
import { type PlaceKindFilter, sortPlaces } from '~/lib/place-history';
import {
  type LibraryPlace,
  type PlaceLibrary,
  buildPlaceLibrary,
  normalizePlaceSearch,
} from '~/lib/place-library';
import { cn } from '~/lib/utils';
import { useShallowStore } from '~/store';
import { useHeaderSearch } from '~/store/header-search';

import { placeColumns } from './columns';
import { PlacePage } from './place-page';
import { inspectedPlace } from './url';

const kinds: { value: PlaceKindFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'peak', label: 'Peaks' },
  { value: 'pass', label: 'Passes' },
  { value: 'hut', label: 'Huts' },
];
const nouns = {
  one: 'Place',
  many: 'places',
  previous: 'Previous place',
  next: 'Next place',
};

/** The `/places` view, rendered by `AppViews`: the places visited by the
 * activities the shared filters include. Kind, sorting and header search only
 * concern this list; a place's page always covers the whole library. */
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

  const [kind, setKind] = useBrowsingState('places:kind', 'all');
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
        .filter(
          ({ name, place }) =>
            (kind === 'all' || place.kinds.includes(kind)) &&
            name.includes(narrowing),
        )
        .map(({ place }) => place),
    [visited, kind, narrowing],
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

  // Enter in header search opens the first place, as typed so far.
  const firstRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    firstRef.current = () => {
      const typed = normalizePlaceSearch(query);
      const first = typed
        ? sortPlaces(listed, tableState.sorting).find(({ name }) =>
            normalizePlaceSearch(name).includes(typed),
          )
        : undefined;
      if (!first) return;
      openPlace(first.id);
      endSearch();
    };
  }, [query, listed, tableState.sorting, endSearch]);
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
        listHeader={
          <>
            <KindSwitch kind={kind} onChange={setKind} />
            {filtered && activities && (
              <div
                data-testid="places-scope"
                className="flex items-center justify-between gap-3 border-b bg-header-background/10 px-3 py-1.5 text-xs"
              >
                <span>
                  Visits on <strong>{browsingIDs.length}</strong> of{' '}
                  {activities.length} activities
                </span>
                <ClearFiltersButton className="shrink-0 text-xs" />
              </div>
            )}
          </>
        }
        emptyState={
          activities && browsingIDs.length > 0 ? (
            <p role="status" className="p-8 text-center text-sm">
              {visited.places.length
                ? 'No matching places'
                : countStatuses(visited, WAITING) > 0
                  ? 'Places on these activities have not been checked yet. They appear after matching and the next sync.'
                  : filtered
                    ? 'No visited places on these activities'
                    : 'No visited peaks, passes or huts yet'}
            </p>
          ) : (
            <BrowsingEmptyState libraryCount={activities?.length ?? 0} />
          )
        }
        status={<PlacesStatus count={listed.length} library={visited} />}
        {...tableState}
      />
    </div>
  );
}

function KindSwitch({
  kind,
  onChange,
}: {
  kind: PlaceKindFilter;
  onChange: (kind: PlaceKindFilter) => void;
}) {
  return (
    <div className="flex items-center border-b bg-background px-2 py-1.5">
      <div
        role="group"
        aria-label="Kind of place"
        className="flex rounded-lg bg-muted p-0.5"
      >
        {kinds.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            className={cn(
              'flex h-9 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
              kind === value &&
                'bg-background font-semibold text-foreground shadow-sm',
            )}
            onClick={() => onChange(value)}
          >
            {value !== 'all' && (
              <PlaceSymbol kind={value} className="size-3.5" />
            )}
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Unknown is not "never visited": count the activities without a result. */
const WAITING = ['pending', 'unknown'];
const UNCHECKED = ['missing_streams', 'uncovered', 'partial', 'unavailable'];
const countStatuses = (
  { statusCounts }: PlaceLibrary,
  statuses: readonly string[],
) => statuses.reduce((sum, status) => sum + (statusCounts[status] ?? 0), 0);

function PlacesStatus({
  count,
  library,
}: {
  count: number;
  library: PlaceLibrary;
}) {
  const waiting = countStatuses(library, WAITING);
  const unchecked = countStatuses(library, UNCHECKED);
  const activities = (n: number) =>
    `${n} ${n === 1 ? 'activity' : 'activities'}`;
  return (
    <div
      data-testid="places-footer"
      className="flex flex-wrap items-center gap-x-1.5 px-1 text-xs text-muted-foreground tabular-nums"
    >
      <span role="status">
        {count} {count === 1 ? 'place' : 'places'}
      </span>
      {waiting > 0 && <span>· {activities(waiting)} not checked yet</span>}
      {unchecked > 0 && (
        <span title="Without GPS, incompletely recorded or outside the covered regions">
          · {activities(unchecked)} without place data
        </span>
      )}
    </div>
  );
}
