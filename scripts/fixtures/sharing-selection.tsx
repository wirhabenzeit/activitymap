'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';

import { SelectionBar } from '~/components/activity-selection-controls';
import { AppHeader } from '~/components/layout/app-header';
import { ActivityListView } from '~/components/list/activity-list';
import { ActivityCardContent } from '~/components/list/card';
import { MapResultsTable } from '~/components/map/map-results-table';
import { PanelColumnMenu } from '~/components/map/panel-column-menu';
import { PanelResizeHandle } from '~/components/map/panel-resize-handle';
import { MergeActivitiesProvider } from '~/components/merge/merge-activities-dialog';
import { Button } from '~/components/ui/button';
import { SidebarProvider } from '~/components/ui/sidebar';
import { activityDTOSchema } from '~/contracts/v1/activity';
import { dtoToActivity } from '~/lib/sync/v1-mappers';
import { upsertActivityDTOs } from '~/lib/sync/v1-store';
import { store, useShallowStore } from '~/store';

import fixture from '../../ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json';

const defaults = Object.fromEntries(
  Object.keys(activityDTOSchema.shape)
    .filter((key) => key !== 'streams')
    .map((key) => [key, null]),
);
const dtos = Array.from({ length: 205 }, (_, index) =>
  activityDTOSchema.parse({
    ...defaults,
    ...fixture.activities[index % 5],
    id: String(index + 1),
    name: `Activity ${index + 1}`,
  }),
);

function MapResults({
  detailID,
  filterIDs,
  onOpenDetail,
}: {
  detailID: number;
  filterIDs: number[];
  onOpenDetail: (id: number) => void;
}) {
  const activities = useMemo(() => dtos.map(dtoToActivity), []);
  const selected = useShallowStore((state) => state.selected);
  const filterIDSet = useMemo(() => new Set(filterIDs), [filterIDs]);
  // Like the real Map panel: rows are the visible selected activities.
  const rows = useMemo(
    () =>
      activities.filter(
        (activity) =>
          selected.includes(activity.id) && filterIDSet.has(activity.id),
      ),
    [activities, selected, filterIDSet],
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const detail = activities.find((activity) => activity.id === detailID);
  return (
    <div
      ref={panelRef}
      className="flex flex-col overflow-hidden"
      style={{ height: height ?? undefined }}
    >
      <PanelResizeHandle
        panelRef={panelRef}
        height={height}
        onHeightChange={setHeight}
      />
      <SelectionBar
        filterIDs={filterIDs}
        activities={activities}
        showActions={!detail}
        controls={
          !detail && (
            <div className="flex shrink-0 items-center gap-0.5">
              <PanelColumnMenu className="size-11" />
              <Button size="icon" variant="ghost" className="size-11" disabled>
                Fit
              </Button>
            </div>
          )
        }
      />
      {detail ? (
        <ActivityCardContent activity={detail} showMapButton={false} />
      ) : (
        <MapResultsTable
          rows={rows}
          filterIDSet={filterIDSet}
          detailId={0}
          onOpenDetail={onOpenDetail}
          onDetailBack={() => onOpenDetail(0)}
        />
      )}
    </div>
  );
}

/** Complete store state, including picks hidden by filters. */
function FixtureState() {
  const state = useShallowStore((state) => ({
    selected: state.selected,
    highlighted: state.highlighted,
    combine: state.combineSelections,
  }));
  return (
    <output hidden data-fixture-state>
      {JSON.stringify(state)}
    </output>
  );
}

function SharingFixture() {
  const [ready, setReady] = useState(false);
  const [surface, setSurface] = useState<'map' | 'list'>('map');
  const [detailID, setDetailID] = useState(0);
  const [filterIDs, setFilterIDs] = useState<number[] | null>(null);
  const activities = useMemo(() => dtos.map(dtoToActivity), []);
  const visibleFilterIDs =
    filterIDs ?? activities.map((activity) => activity.id);
  useEffect(() => {
    void (async () => {
      await upsertActivityDTOs('auth:sharing-review', dtos);
      store.getState().initializeAuth({
        currentUser: {
          id: 'sharing-review',
          name: 'Sharing review',
          email: null,
          image: null,
          athleteId: Number(dtos[0]!.athlete),
          stravaConnected: true,
          stravaPermissions: null,
        },
      });
      store.getState().reconcileSelection(
        activities.map((a) => a.id),
        activities.map((a) => a.id),
      );
      store.getState().pickActivities([1, 2, 3, 4]);
      setReady(true);
    })();
  }, [activities]);
  if (!ready) return null;
  return (
    <div data-sharing-ready className="flex h-dvh flex-col pt-14">
      <AppHeader />
      <div className="flex shrink-0 flex-wrap gap-2 p-2">
        <button onClick={() => setDetailID(2)}>Open map detail 2</button>
        <button onClick={() => setDetailID(0)}>Close map detail</button>
        <button onClick={() => store.getState().setCombineSelections(true)}>
          Enable Combine
        </button>
        <button onClick={() => store.getState().setCombineSelections(false)}>
          Disable Combine
        </button>
        <button onClick={() => store.getState().clearSelection()}>
          Clear group
        </button>
        <button
          id="change-selection"
          onClick={() => store.getState().setSelected([1, 3, 4, 5])}
        >
          Change selection
        </button>
        <button onClick={() => store.getState().setSelected([1, 2, 3, 4])}>
          Restore selection
        </button>
        <button
          onClick={() =>
            setFilterIDs(activities.slice(4).map((activity) => activity.id))
          }
        >
          Hide selected activities
        </button>
        <button
          onClick={() =>
            setFilterIDs(activities.slice(2).map((activity) => activity.id))
          }
        >
          Hide activities 1 and 2
        </button>
        <button onClick={() => setFilterIDs(null)}>Show all activities</button>
        <button
          onClick={() =>
            store.setState((state) => {
              if (state.user)
                state.user.stravaPermissions = {
                  activities: 'all',
                  edit: false,
                };
            })
          }
        >
          Deny editing permission
        </button>
        <button
          onClick={() =>
            store.setState((state) => {
              if (state.user) state.user.stravaPermissions = null;
            })
          }
        >
          Restore unknown permissions
        </button>
        <button onClick={() => setSurface(surface === 'list' ? 'map' : 'list')}>
          Switch surface
        </button>
        <button onClick={() => store.setState({ isGuest: true })}>
          Become guest
        </button>
        <button
          onClick={() =>
            store.setState((state) => {
              if (state.user)
                state.user.features = {
                  activityGPXExport: true,
                  activityMerge: true,
                };
            })
          }
        >
          Enable admin tools
        </button>
      </div>
      <FixtureState />
      <main className="min-h-0 flex-1 overflow-auto">
        {surface === 'map' ? (
          <MapResults
            detailID={detailID}
            filterIDs={visibleFilterIDs}
            onOpenDetail={setDetailID}
          />
        ) : (
          <ActivityListView
            activities={activities}
            filterIDs={visibleFilterIDs}
          />
        )}
      </main>
    </div>
  );
}

export default function SharingReview() {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <Suspense>
      <QueryClientProvider client={client}>
        <SidebarProvider>
          <MergeActivitiesProvider>
            <SharingFixture />
          </MergeActivitiesProvider>
        </SidebarProvider>
      </QueryClientProvider>
    </Suspense>
  );
}
