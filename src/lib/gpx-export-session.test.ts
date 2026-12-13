import assert from 'node:assert/strict';

import test from 'node:test';
import { immer } from 'zustand/middleware/immer';
import { createStore } from 'zustand/vanilla';

import type { ActivityDTO } from '~/contracts/v1/activity';
import type { CurrentUserDTO } from '~/server/auth/current-user';
import type { RootState } from '~/store';
import { createAuthSlice } from '~/store/auth';

import type { Activity } from './activity';
import { buildActivitiesGPXArchive } from './export-activities-gpx';
import {
  loadGPXCoordinates,
  loadSingleActivityGPX,
  observeSampledGPXAvailability,
  runGPXExport,
} from './gpx-export-session';
import { encodeStreamSummary } from './streams/compact-summary';
import type { CachedStreamSummary } from './streams/summary-cache-record';
import { authenticatedLibraryScope } from './sync/library-owner';
import { setLiveDetailLoader } from './sync/live-detail';
import {
  notifyCachedStreamSummaries,
  subscribeCachedStreamSummaries,
} from './sync/v1-store';

const alice = { id: 'alice', stravaConnected: true } as CurrentUserDTO;
const route = {
  id: 123,
  name: 'Morning route',
  start_date: new Date(0),
  start_date_local: new Date(0),
  map_polyline: null,
  map_summary_polyline: '????',
} as Activity;

function authStore() {
  const store = createStore<RootState>()(
    immer((...args) => ({ ...createAuthSlice(...args) }) as RootState),
  );
  store.getState().initializeAuth({ currentUser: alice });
  return store;
}

for (const kind of ['single', 'zip']) {
  for (const change of ['switch', 'sign out and return', 'profile refresh']) {
    void test(`${kind} GPX during ${change} fences delayed detail and fallback`, async (t) => {
      t.mock.method(
        globalThis,
        'fetch',
        async () => new Response(null, { status: 503 }),
      );
      const store = authStore();
      const { authSession, initializeAuth } = store.getState();
      const scope = authenticatedLibraryScope(alice.id);
      t.after(() => setLiveDetailLoader(scope, null));
      let finish!: (value: ActivityDTO | null) => void;
      const detail = new Promise<ActivityDTO | null>((resolve) => {
        finish = resolve;
      });
      const started = new Promise<void>((resolve) => {
        setLiveDetailLoader(scope, () => {
          resolve();
          return detail;
        });
      });
      const events: string[] = [];
      const run = (session: number) =>
        runGPXExport(
          store,
          session,
          async (signal) => {
            signal.addEventListener('abort', () => events.push('abort'));
            if (kind === 'zip')
              return (
                await buildActivitiesGPXArchive([route], alice.id, signal)
              ).exported;
            return (await loadGPXCoordinates(route, alice.id)).length;
          },
          (count) => events.push('download:' + count),
          () => events.push('error'),
        );
      const pending = run(authSession);
      await Promise.race([started, pending]);
      assert.deepEqual(events, [], 'export should be waiting for detail');
      if (change === 'switch')
        initializeAuth({ currentUser: { ...alice, id: 'bob' } });
      if (change === 'sign out and return') {
        initializeAuth({ currentUser: null });
        initializeAuth({ currentUser: alice });
      }
      if (change === 'profile refresh')
        initializeAuth({ currentUser: { ...alice, name: 'Updated' } });
      finish(
        change === 'switch' ? ({ map_polyline: '????' } as ActivityDTO) : null,
      );
      await pending;
      const success = kind === 'zip' ? 'download:1' : 'download:2';
      assert.deepEqual(
        events,
        change === 'profile refresh' ? [success] : ['abort'],
      );
      initializeAuth({ currentUser: alice });
      await run(store.getState().authSession);
      assert.equal(events.at(-1), success);
      assert.equal(events.length, 2);
    });
  }
}

void test('late GPX failures are silent but current errors reach the caller', async () => {
  const store = authStore();
  const errors: unknown[] = [];
  const run = () =>
    runGPXExport(
      store,
      store.getState().authSession,
      async () => {
        throw new Error('failed');
      },
      () => assert.fail(),
      (e) => errors.push(e),
    );
  const stale = run();
  store.getState().initializeAuth({ currentUser: null });
  await stale;
  assert.equal(errors.length, 0);
  await run();
  assert.equal(errors.length, 1);
});

void test('an obsolete click cannot start work or interfere with the replacement export', async () => {
  const store = authStore();
  const { authSession, initializeAuth } = store.getState();
  const files: string[] = [];
  const publish = (file: string) => files.push(file);
  let release!: (file: string) => void;
  const pending = runGPXExport(
    store,
    authSession,
    () =>
      new Promise<string>((resolve) => {
        release = resolve;
      }),
    publish,
  );
  initializeAuth({ currentUser: { ...alice, id: 'bob' } });
  await runGPXExport(
    store,
    authSession,
    async () => assert.fail('stale click'),
    publish,
  );
  await runGPXExport(
    store,
    store.getState().authSession,
    async () => 'new.gpx',
    publish,
  );
  release('obsolete.gpx');
  await pending;
  assert.deepEqual(files, ['new.gpx']);
});

void test('offline single-activity GPX prefers cached paired elevation and supports sample-only tracks without network', async (t) => {
  const scope = authenticatedLibraryScope(alice.id);
  t.after(() => setLiveDetailLoader(scope, null));
  let detailCalls = 0;
  setLiveDetailLoader(scope, async () => {
    detailCalls++;
    throw new Error('offline');
  });

  const cached: CachedStreamSummary = {
    data: {
      activity_id: '555',
      metadata: {
        generation: 'gen-1',
        revision: '1',
        state: 'current',
        fetch_status: 'succeeded',
        available_types: ['distance', 'altitude', 'latlng'],
        fetched_at: '2026-12-13T00:00:00.000Z',
        expires_at: null,
      },
      summary: encodeStreamSummary({
        version: 1,
        basis: 'distance',
        distance: [0, 500],
        altitude: [410.5, 425],
        latlng: [
          [46.5, 8.1],
          [46.51, 8.12],
        ],
      }),
      last_error: null,
      next_retry_at: null,
    },
    requestedAgainst: null,
  };
  const summaryStore = {
    getCachedStreamSummaries: async (_scope: string, ids: string[]) =>
      new Map(ids.includes('555') ? [['555', cached]] : []),
  };

  const samplesOnly = {
    id: 555,
    map_polyline: null,
    map_summary_polyline: null,
  } as Activity;
  const resolved = await loadSingleActivityGPX(samplesOnly, alice.id, {
    summaryStore,
  });
  assert.equal(detailCalls, 0, 'cached sampled track must not fetch detail');
  assert.equal(resolved.source, 'sampled_elevation');
  assert.equal(resolved.hasElevation, true);
  assert.deepEqual(resolved.points, [
    [8.1, 46.5, 410.5],
    [8.12, 46.51, 425],
  ]);

  const offlineSummaryOnly = {
    id: 556,
    map_polyline: null,
    map_summary_polyline: '????',
  } as Activity;
  const fallback = await loadSingleActivityGPX(offlineSummaryOnly, alice.id, {
    summaryStore,
  });
  assert.equal(detailCalls, 1);
  assert.equal(fallback.source, 'summary');
  assert.equal(fallback.hasElevation, false);
  assert.equal(fallback.points.length, 2);
});

void test('single-activity GPX cancellation via AbortSignal and account replacement preserves #639 guards', async (t) => {
  const store = authStore();
  const { authSession, initializeAuth } = store.getState();
  const scope = authenticatedLibraryScope(alice.id);
  t.after(() => setLiveDetailLoader(scope, null));

  let releaseSummary!: () => void;
  const summaryStore = {
    getCachedStreamSummaries: async () => {
      await new Promise<void>((resolve) => {
        releaseSummary = resolve;
      });
      return new Map<string, CachedStreamSummary>();
    },
  };
  let detailCalls = 0;
  setLiveDetailLoader(scope, async () => {
    detailCalls++;
    return { map_polyline: '????' } as ActivityDTO;
  });

  const published: string[] = [];
  const pending = runGPXExport(
    store,
    authSession,
    (signal) =>
      loadSingleActivityGPX(route, alice.id, { summaryStore, signal }),
    (result) => published.push(result.source),
  );
  initializeAuth({ currentUser: { ...alice, id: 'bob' } });
  releaseSummary();
  await pending;
  assert.deepEqual(published, []);
  assert.equal(
    detailCalls,
    0,
    'aborted cached summary lookup must not proceed to detail fetch',
  );
});

void test('sampled GPX availability updates while open when a paired summary is cached and stays session-fenced', async () => {
  const store = authStore();
  const { authSession, initializeAuth } = store.getState();
  const scope = authenticatedLibraryScope(alice.id);
  const cache = new Map<string, CachedStreamSummary>();
  const summaryStore = {
    getCachedStreamSummaries: async (_scope: string, ids: string[]) =>
      new Map(
        ids.flatMap((id) => {
          const entry = cache.get(id);
          return entry ? [[id, entry] as const] : [];
        }),
      ),
  };

  const states: boolean[] = [];
  const stop = observeSampledGPXAvailability({
    activityId: 777,
    userId: alice.id,
    authSession,
    source: store,
    summaryStore,
    subscribe: subscribeCachedStreamSummaries,
    onChange: (available) => states.push(available),
  });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(states, [false]);

  // A paired summary arrives while the detail/menu stays open.
  cache.set('777', {
    data: {
      activity_id: '777',
      metadata: {
        generation: 'gen-1',
        revision: '1',
        state: 'current',
        fetch_status: 'succeeded',
        available_types: ['distance', 'altitude', 'latlng'],
        fetched_at: '2026-12-13T00:00:00.000Z',
        expires_at: null,
      },
      summary: encodeStreamSummary({
        version: 1,
        basis: 'distance',
        distance: [0, 500],
        altitude: [410.5, 425],
        latlng: [
          [46.5, 8.1],
          [46.51, 8.12],
        ],
      }),
      last_error: null,
      next_retry_at: null,
    },
    requestedAgainst: null,
  });
  // Unrelated scope/activity updates must not trigger a change.
  notifyCachedStreamSummaries(authenticatedLibraryScope('bob'), ['777']);
  notifyCachedStreamSummaries(scope, ['999']);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(states, [false]);

  // Matching scope + activity updates availability immediately.
  notifyCachedStreamSummaries(scope, ['777']);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(states, [false, true]);

  // Clearing the scope disables export again.
  cache.clear();
  notifyCachedStreamSummaries(scope);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(states, [false, true, false]);

  // Account replacement fences subsequent notifications for the old session.
  initializeAuth({ currentUser: { ...alice, id: 'bob' } });
  notifyCachedStreamSummaries(scope, ['777']);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(states, [false, true, false]);

  stop();
});

void test('malformed live detail geometry preserves a valid cached route', async (t) => {
  const scope = authenticatedLibraryScope(alice.id);
  t.after(() => setLiveDetailLoader(scope, null));
  setLiveDetailLoader(
    scope,
    async () =>
      ({
        map_polyline: null,
        map_summary_polyline: '???',
      }) as ActivityDTO,
  );
  const summaryStore = {
    getCachedStreamSummaries: async () =>
      new Map<string, CachedStreamSummary>(),
  };

  const single = await loadSingleActivityGPX(route, alice.id, { summaryStore });
  assert.equal(single.source, 'summary');
  assert.equal(single.hasElevation, false);
  assert.equal(single.points.length, 2);

  const coords = await loadGPXCoordinates(route, alice.id);
  assert.equal(coords.length, 2);
});
