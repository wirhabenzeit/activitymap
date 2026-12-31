import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Shared by standalone proofs and the owned harness: source is identical in both.
export const browserFixtures = {
  accessibility: {
    route: 'accessibility-review-test',
    source:
      "export { default } from '../../../scripts/fixtures/accessibility-review';\n",
  },
  reconciliation: {
    route: 'react-ui-reconciliation-test',
    source:
      "export { default } from '../../../scripts/fixtures/react-ui-reconciliation';\n",
  },
  presentation: {
    route: 'presentation-test',
    source: `
'use client';
import { Suspense, useEffect } from 'react';
import { StravaConnectProvider, SignedOutConnectPanel } from '~/components/auth/strava-connect';
import { useShallowStore } from '~/store';
function Connection() {
  useEffect(() => { useShallowStore.setState({ isInitialized: true, user: null, isGuest: false }); }, []);
  return <StravaConnectProvider><SignedOutConnectPanel /></StravaConnectProvider>;
}
export default function Review() { return <Suspense><Connection /></Suspense>; }
`,
  },
  sharing: {
    route: 'sharing-selection-test',
    source:
      "export { default } from '../../../scripts/fixtures/sharing-selection';\n",
  },
  list: {
    route: 'list-inspection-test',
    source: `
'use client';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ActivityListView } from '~/components/list/activity-list';
import { AppSidebar } from '~/components/layout/app-sidebar';
import { AppHeader } from '~/components/layout/app-header';
import { SidebarProvider } from '~/components/ui/sidebar';
import { useFilteredActivities } from '~/hooks/use-filtered-activities';
import { useSelectionReconciliation } from '~/hooks/use-selection-reconciliation';
import { activityDTOSchema } from '~/contracts/v1/activity';
import { dtoToActivity } from '~/lib/sync/v1-mappers';
import { store } from '~/store';
import fixture from '../../../ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json';
const defaults = Object.fromEntries(Object.keys(activityDTOSchema.shape).filter(key => key !== 'streams').map(key => [key, null]));
function FixtureList() {
  useEffect(() => { store.getState().initializeAuth({ currentUser: { id: 'list-review', name: 'List review', email: null, image: null, athleteId: Number(fixture.activities[0].athlete), stravaConnected: true, stravaPermissions: null } }); }, []);
  const dense = useSearchParams().has('dense');
  const activities = useMemo(() => {
    const raw = dense ? Array.from({length:205}, (_, index) => ({...fixture.activities[0], id:String(index+1), name:'Activity '+String(index+1).padStart(3,'0')})) : fixture.activities;
    return raw.map(item => dtoToActivity(activityDTOSchema.parse({...defaults, ...item})));
  }, [dense]);
  const { filterIDs } = useFilteredActivities(activities);
  useSelectionReconciliation(activities, true, filterIDs);
  return <ActivityListView activities={activities} filterIDs={filterIDs} />;
}
export default function Review() {
  const [client] = useState(() => new QueryClient());
  const [shown, setShown] = useState(true);
  return <Suspense><QueryClientProvider client={client}><SidebarProvider className="flex h-dvh flex-col"><AppHeader /><div className="flex min-h-0 flex-1 overflow-hidden"><AppSidebar /><main className="flex min-w-0 flex-1 flex-col overflow-hidden"><div className="h-14 w-full shrink-0"/><div className="min-h-0 w-full flex-1 overflow-hidden"><button id="test-peer-destination" className="sr-only" onClick={() => setShown(value => !value)}>Switch destination</button>{shown ? <FixtureList /> : <div>Map destination</div>}</div></main></div></SidebarProvider></QueryClientProvider></Suspense>;
}
`,
  },
  mapPace: {
    route: 'map-pace-order-test',
    source: `
'use client';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowsingProvider } from '~/hooks/use-browsing-library';
import { prepareGalleryReady } from '~/lib/gallery-fixture';
import { store } from '~/store';
const Map = dynamic(() => import('~/components/map/interactive-map'), { ssr: false });
export default function Review() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } }));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let current = true;
    void prepareGalleryReady(client).then((fixtureReady) => {
      if (!current || !fixtureReady) return;
      (window as any).__MAP_PACE_ORDER_TEST__ = {
        snapshot: () => {
          const state = store.getState();
          return { selected: state.selected, highlighted: state.highlighted, sorting: state.compactList.sorting, search: state.search };
        },
        setSearch: (search: string) => store.getState().setSearch(search),
      };
      setReady(true);
    });
    return () => { current = false; };
  }, [client]);
  return <QueryClientProvider client={client}>{ready && <BrowsingProvider><main className="h-dvh w-full"><Map /></main></BrowsingProvider>}</QueryClientProvider>;
}
`,
  },
  routeFraming: {
    route: 'route-framing-test',
    source: `
'use client';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowsingProvider } from '~/hooks/use-browsing-library';
import { prepareGalleryReady } from '~/lib/gallery-fixture';
import { store } from '~/store';
const Map = dynamic(() => import('~/components/map/interactive-map'), { ssr: false });
export default function Review() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } }));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let current = true;
    void prepareGalleryReady(client).then((fixtureReady) => {
      if (!current || !fixtureReady) return;
      (window as any).__ROUTE_FRAMING_TEST__ = {
        snapshot: () => {
          const state = store.getState();
          return {
            selected: state.selected,
            highlighted: state.highlighted,
            routeFitRequest: state.routeFitRequest,
            position: state.position,
          };
        },
        requestFit: (activityIDs: number[]) => store.getState().requestRouteFit(activityIDs),
        setHighlighted: (id: number) => store.getState().setHighlighted(id),
      };
      setReady(true);
    });
    return () => { current = false; };
  }, [client]);
  return <QueryClientProvider client={client}>{ready && <BrowsingProvider><main className="h-dvh w-full"><Map /></main></BrowsingProvider>}</QueryClientProvider>;
}
`,
  },
  credits: {
    route: 'map-credits-test',
    source: `
'use client';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowsingProvider } from '~/hooks/use-browsing-library';
import { prepareGalleryReady } from '~/lib/gallery-fixture';
import { store } from '~/store';
const Map = dynamic(() => import('~/components/map/interactive-map'), { ssr: false });
export default function Review() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } }));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let current = true;
    void prepareGalleryReady(client).then((fixtureReady) => {
      if (!current || !fixtureReady) return;
      (window as any).__MAP_CREDITS_TEST__ = {
        show: (state: object) => store.getState().hydrateMapState(state),
        clear: () => store.getState().setSelected([]),
      };
      setReady(true);
    });
    return () => { current = false; };
  }, [client]);
  return <QueryClientProvider client={client}>{ready && <BrowsingProvider><main className="h-dvh w-full"><Map /></main></BrowsingProvider>}</QueryClientProvider>;
}
`,
  },
  recap: {
    route: 'stats-recap-test',
    // With ?library, the real Stats screen over a seeded library. With
    // ?user, the preview is signed in and can share. ?shared, ?compare,
    // ?signin and ?reconnect are what the pages behind a yearly stats link render.
    source: `
'use client';
import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StatsTiles from '~/components/stats/tiles';
import { BrowsingProvider } from '~/hooks/use-browsing-library';
import { prepareGalleryReady } from '~/lib/gallery-fixture';
import { store } from '~/store';
import { CompareSignIn } from '~/components/share/recap/compare-sign-in';
import { RecapComparison } from '~/components/share/recap/recap-comparison';
import { SharedRecap } from '~/components/share/recap/shared-recap';
import Preview from '../stats-recap-preview/preview';
const theirs = { year: 2026, complete: false, count: 212, distance: 3120, elevation: 68240, time: 319, active_days: 171, longest_streak: 12, countries: 6, sports: [{ sport: 'ride', percent: 46 }, { sport: 'run', percent: 31 }, { sport: 'trailHike', percent: 14 }, { sport: 'misc', percent: 9 }], months: [14, 19, 22, 26, 31, 38, 42, 40, 29, 24, 18, 16] } as const;
const mine = { ...theirs, count: 98, distance: 5210, elevation: 21030, time: 201, active_days: 90, longest_streak: 1, countries: 3, sports: [{ sport: 'ride', percent: 88 }, { sport: 'bcXcSki', percent: 12 }], months: [4, 8, 12, 20, 30, 34, 36, 30, 15, 8, 3, 1.2] } as const;
function StatsLink({ page }: { page: string }) {
  const stats = theirs as never;
  if (page === 'signin') return <CompareSignIn year={2026} sharedHref="?shared" previewSignIn={false} returnedFailure="cancelled" />;
  if (page === 'reconnect') return <CompareSignIn reconnect year={2026} sharedHref="?shared" previewSignIn={false} returnedFailure={null} />;
  if (page === 'compare') return <RecapComparison theirs={stats} mine={mine as never} name="Sample" sharedHref="?shared" />;
  return <SharedRecap stats={stats} name="Sample" expiresAt="2027-01-29T12:00:00.000Z" compareHref="?compare" />;
}
function SignedIn() {
  useEffect(() => { store.getState().initializeAuth({ currentUser: { id: 'recap-review', name: 'Sample Athlete', email: null, image: null, athleteId: 1, stravaConnected: true, stravaPermissions: null } }); }, []);
  return <Preview />;
}
function Library() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } }));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let current = true;
    void prepareGalleryReady(client).then((seeded) => {
      if (!current || !seeded) return;
      store.getState().setStatsSports((sports) => Object.fromEntries(Object.keys(sports).map((sport) => [sport, sport === 'misc'])) as typeof sports);
      setReady(true);
    });
    return () => { current = false; };
  }, [client]);
  return <QueryClientProvider client={client}>{ready && <BrowsingProvider><main className="h-dvh w-full"><StatsTiles /></main></BrowsingProvider>}</QueryClientProvider>;
}
export default function Review() {
  const [mode, setMode] = useState<string | null>(null);
  useEffect(() => {
    const search = new URLSearchParams(location.search);
    setMode(['library', 'user', 'shared', 'compare', 'signin', 'reconnect'].find((name) => search.has(name)) ?? '');
  }, []);
  if (mode === null) return null;
  if (mode === 'library') return <Library />;
  if (mode === 'user') return <SignedIn />;
  return mode ? <StatsLink page={mode} /> : <Preview />;
}
`,
  },
  stats: {
    route: 'stats-focus-test',
    source: `
'use client';
import { useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StatsTileGrid } from '~/components/stats/tiles';
import { StatsActivityInspector } from '~/components/stats/tiles/activity-inspector';
import { AppSidebar } from '~/components/layout/app-sidebar';
import { AppHeader } from '~/components/layout/app-header';
import { SidebarProvider } from '~/components/ui/sidebar';
import { activityDTOSchema } from '~/contracts/v1/activity';
import { dtoToActivity } from '~/lib/sync/v1-mappers';
import { toStatsActivity } from '~/lib/stats/tile-series';
import { dayFromISODate } from '~/lib/stats/tile-data';
import fixture from '../../../ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json';
const defaults = Object.fromEntries(Object.keys(activityDTOSchema.shape).filter(key => key !== 'streams').map(key => [key, null]));
function FixtureStats() {
  const activities = useMemo(() => fixture.activities.map(item => dtoToActivity(activityDTOSchema.parse({...defaults, ...item}))), []);
  const stats = useMemo(() => activities.map(toStatsActivity), [activities]);
  return <StatsActivityInspector activities={activities}>{(open, detailsOpen, inspection) => <StatsTileGrid {...inspection} activities={stats} reportingDay={dayFromISODate('2026-09-22')} onOpenActivity={open} detailsOpen={detailsOpen} />}</StatsActivityInspector>;
}
export default function Review() {
  const [client] = useState(() => new QueryClient());
  const [shown, setShown] = useState(true);
  return <QueryClientProvider client={client}><SidebarProvider className="flex h-dvh flex-col"><AppHeader /><div className="flex min-h-0 flex-1 overflow-hidden"><AppSidebar /><main className="flex min-w-0 flex-1 flex-col overflow-hidden"><div className="h-14 w-full shrink-0"/><div className="min-h-0 w-full flex-1 overflow-hidden"><button id="test-peer-destination" className="sr-only" onClick={() => setShown(value => !value)}>Switch destination</button>{shown ? <FixtureStats /> : <div>Map destination</div>}</div></main></div></SidebarProvider></QueryClientProvider>;
}
`,
  },
  retiredLinks: {
    route: 'retired-link-test',
    source: `
'use client';
import { Suspense, useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { SignedOutConnectPanel, StravaConnectProvider } from '~/components/auth/strava-connect';
import { AppViews } from '~/components/layout/app-views';
import { MergeActivitiesProvider } from '~/components/merge/merge-activities-dialog';
import { AuthProvider } from '~/components/providers/auth';
import { OfflineSyncProvider } from '~/components/providers/offline-sync';
import { SidebarProvider } from '~/components/ui/sidebar';
import { BrowsingProvider } from '~/hooks/use-browsing-library';
import { QueryProvider } from '~/providers/query-provider';
import { activityDTOSchema } from '~/contracts/v1/activity';
import { applyV1SyncPage, listV1LibraryScopes, readV1LibrarySnapshot } from '~/lib/sync/v1-store';
import type { InitialAuth } from '~/store/auth';
import fixture from '../../../ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json';
const defaults = Object.fromEntries(Object.keys(activityDTOSchema.shape).filter(key => key !== 'streams').map(key => [key, null]));
// React StrictMode replays mount effects in development. Seed once so the
// second replay cannot clear __scopeReads after the app has read its library.
let seeding = false;
async function seed(scope: string, name: string) {
  const activity = activityDTOSchema.parse({ ...defaults, ...fixture.activities[0], name });
  await applyV1SyncPage(scope, [{ sequence: 'fixture', entityType: 'activity', operation: 'upsert', id: activity.id, activity }], { scope, bootstrapCursor: 'fixture', bootstrapComplete: true, changesCursor: 'fixture', lastSyncAt: '2026-09-22T12:00:00.000Z', updatedAt: '2026-09-22T12:00:00.000Z' }, { reset: true });
}
function Shell() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [seeded, setSeeded] = useState<{ initialAuth: InitialAuth; location: string }>();
  useEffect(() => {
    if (seeding) return;
    seeding = true;
    void (async () => {
      const config = (window as any).__RETIRED_LINK__ as { signedIn: boolean; path: string };
      await seed('auth:alice', 'Retained ride');
      await seed('guest:user:legacy-athlete', 'Cached guest history');
      await seed('guest:activities:101,102', 'Cached guest selection');
      const seeded = await readV1LibrarySnapshot('auth:alice');
      (window as any).__retiredLinkProof = {
        snapshot: async () => {
          const reads = (window as any).__scopeReads;
          const before = reads.length;
          const alice = await readV1LibrarySnapshot('auth:alice');
          reads.splice(before);
          return { seeded, alice, scopes: (await listV1LibraryScopes()).sort() };
        },
      };
      (window as any).__scopeReads.length = 0;
      const url = new URL(config.path, window.location.href);
      window.history.replaceState(null, '', url);
      setSeeded({ location: url.pathname + url.searchParams, initialAuth: { currentUser: config.signedIn ? { id: 'alice', name: 'Alice', email: null, image: null, athleteId: Number(fixture.activities[0].athlete), stravaConnected: true, stravaPermissions: null } : null } });
    })();
  }, []);
  // Mount the providers only once the router reports the rewritten URL.
  const [shown, setShown] = useState(false);
  if (!shown && seeded?.location === pathname + search) setShown(true);
  if (!shown || !seeded) return null;
  const { initialAuth } = seeded;
  return <QueryProvider><OfflineSyncProvider initialAuth={initialAuth} /><AuthProvider initialAuth={initialAuth}><BrowsingProvider><MergeActivitiesProvider><StravaConnectProvider><SidebarProvider className="flex h-dvh flex-col"><main data-retired-link-ready className="relative min-h-0 w-full flex-1 overflow-hidden"><AppViews /><SignedOutConnectPanel /></main></SidebarProvider></StravaConnectProvider></MergeActivitiesProvider></BrowsingProvider></AuthProvider></QueryProvider>;
}
export default function Review() { return <Suspense><Shell /></Suspense>; }
`,
  },
  account: {
    route: 'account-deletion-test',
    source: `
'use client';
import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SettingsDialog } from '~/components/settings/settings-dialog';
import { OfflineSyncProvider } from '~/components/providers/offline-sync';
import { useShallowStore } from '~/store';
import { applyV1SyncPage, getCachedActivityDTOs } from '~/lib/sync/v1-store';
import { activityDTOSchema } from '~/contracts/v1/activity';
import fixture from '../../../ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json';
export default function Review() {
  const [client] = useState(() => new QueryClient());
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    void (async () => {
      const defaults = Object.fromEntries(Object.keys(activityDTOSchema.shape).filter(key => key !== 'streams').map(key => [key, null]));
      const activity = activityDTOSchema.parse({...defaults, ...fixture.activities[0]});
      await applyV1SyncPage('auth:deletion-fixture', [{sequence:'fixture',entityType:'activity',operation:'upsert',id:activity.id,activity}], {scope:'auth:deletion-fixture',bootstrapCursor:'fixture',bootstrapComplete:true,changesCursor:'fixture',lastSyncAt:new Date().toISOString(),updatedAt:new Date().toISOString()}, {reset:true});
      useShallowStore.getState().initializeAuth({currentUser:{id:'deletion-fixture',name:'Deletion fixture',email:null,image:null,athlete_id:42,stravaConnected:true}} as never);
      (window as any).__deletionProof = { cached: () => getCachedActivityDTOs('auth:deletion-fixture'), user: () => useShallowStore.getState().user };
      setReady(true);
    })();
  }, []);
  return <QueryClientProvider client={client}>{ready && <><OfflineSyncProvider/><SettingsDialog open={open} onOpenChange={setOpen}/></>}</QueryClientProvider>;
}
`,
  },
};

export async function createBrowserFixture(root, name, owner) {
  const fixture = browserFixtures[name];
  assert(fixture, `Unknown browser fixture: ${name}`);
  const route = join(root, 'src/app', fixture.route);
  await mkdir(route); // Refuse any preexisting developer fixture.
  try {
    await writeFile(join(route, 'page.tsx'), fixture.source, { flag: 'wx' });
    if (owner)
      await writeFile(join(route, '.quality-owner'), owner, { flag: 'wx' });
    return route;
  } catch (error) {
    // mkdir succeeded, so this call owns the partial fixture and may remove it.
    await rm(route, { recursive: true, force: true });
    throw error;
  }
}

export async function prepareBrowserFixture(root, name) {
  const owner = process.env.QUALITY_FIXTURE_OWNER;
  if (!owner) return createBrowserFixture(root, name);
  const fixture = browserFixtures[name];
  assert(fixture, `Unknown browser fixture: ${name}`);
  const route = join(root, 'src/app', fixture.route);
  assert.equal(
    await readFile(join(route, '.quality-owner'), 'utf8'),
    owner,
    'Refusing a fixture not created by this harness run',
  );
  assert.equal(
    await readFile(join(route, 'page.tsx'), 'utf8'),
    fixture.source,
    'Refusing a modified prepared fixture',
  );
  return route;
}

export async function cleanupBrowserFixture(root, name) {
  // Prepared routes must stay mounted through all scenarios: deleting one can
  // refresh shared app modules in another tab. The wrapper removes its copy.
  if (process.env.QUALITY_FIXTURE_OWNER) return;
  const fixture = browserFixtures[name];
  assert(fixture, `Unknown browser fixture: ${name}`);
  await rm(join(root, 'src/app', fixture.route), {
    recursive: true,
    force: true,
  });
  await rm(join(root, '.next/dev/types/app', fixture.route), {
    recursive: true,
    force: true,
  });
}
