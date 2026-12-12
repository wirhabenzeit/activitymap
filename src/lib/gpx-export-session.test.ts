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
import { loadGPXCoordinates, runGPXExport } from './gpx-export-session';
import { authenticatedLibraryScope } from './sync/library-owner';
import { setLiveDetailLoader } from './sync/live-detail';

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
