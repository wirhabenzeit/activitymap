import assert from 'node:assert/strict';

import test from 'node:test';

import { createSyncBootstrapHandler } from '~/app/api/v1/sync/bootstrap/handler.ts';
import { createSyncChangesHandler } from '~/app/api/v1/sync/changes/handler.ts';
import type { ActivityPlacesResponse } from '~/contracts/activity-places';
import type { ActivityDTO } from '~/contracts/v1/activity.ts';
import type { PhotoDTO } from '~/contracts/v1/photo.ts';
import { syncedActivityPlaces } from '~/lib/activity-places';
import type { Actor } from '~/server/auth/actor.ts';
import type { Activity, Photo, SyncChange } from '~/server/records';
import type { PlaceMatchingRepository } from '~/server/repositories/place-matching';
import { encodeSyncCursor } from '~/server/sync/cursor.ts';

import { SyncOwnerMismatchError } from './owner.ts';
import type { FetchLike } from './v1-client.ts';
import {
  SyncCheckpointMovedError,
  type V1SyncState,
  checkpointToken,
} from './v1-store.ts';
import { type V1SyncStoreDeps, runV1Sync } from './v1-sync.ts';

/**
 * `runV1Sync` end to end: real bootstrap/changes handler logic (same as
 * `~/server/sync/sqlite-client-proof.test.ts` and `v1-client.test.ts`)
 * behind a fake `fetchImpl`, plus an in-memory fake of `~/lib/sync/v1-store`
 * (`V1SyncStoreDeps`) standing in for IndexedDB. This proves the
 * orchestration logic itself — bootstrap-then-catch-up, and
 * rebootstrap-on-409 — without needing a browser.
 */

const ACTOR: Actor = {
  userId: 'user-1',
  athleteId: 42,
  authentication: 'cookie',
};
const NOW = new Date('2026-09-20T12:00:00.000Z');
const SCOPE = 'auth:user-1';

function buildActivity(
  overrides: Partial<Activity> & { id: number },
): Activity {
  return {
    athlete: ACTOR.athleteId,
    public_id: overrides.id * 7,
    name: `Activity ${overrides.id}`,
    description: null,
    distance: 1000,
    moving_time: 100,
    elapsed_time: 100,
    total_elevation_gain: 0,
    sport_type: 'Run',
    start_date: new Date('2026-01-01T00:00:00.000Z'),
    start_date_local: new Date('2026-01-01T00:00:00.000Z'),
    timezone: 'UTC',
    start_latlng: null,
    end_latlng: null,
    achievement_count: null,
    kudos_count: null,
    comment_count: null,
    athlete_count: null,
    photo_count: null,
    total_photo_count: null,
    map_id: null,
    map_polyline: null,
    map_summary_polyline: null,
    map_bbox: null,
    trainer: null,
    commute: null,
    manual: null,
    private: null,
    flagged: null,
    workout_type: null,
    upload_id: null,
    average_speed: null,
    max_speed: null,
    calories: null,
    has_heartrate: null,
    average_heartrate: null,
    max_heartrate: null,
    heartrate_opt_out: null,
    display_hide_heartrate_option: null,
    elev_high: null,
    elev_low: null,
    pr_count: null,
    has_kudoed: null,
    hide_from_home: null,
    gear_id: null,
    device_watts: null,
    average_watts: null,
    max_watts: null,
    weighted_average_watts: null,
    kilojoules: null,
    last_updated: new Date('2026-01-01T00:00:00.000Z'),
    geometryState: 'summary',
    photosState: null,
    lastSummarySeenAt: null,
    lastDetailedFetchedAt: null,
    is_complete: false,
    ...overrides,
  };
}

class FakeServer {
  activities = new Map<number, Activity>();
  photos = new Map<string, Photo>();
  changes: SyncChange[] = [];
  private nextSequence = 1;

  private recordChange(
    entry: Omit<SyncChange, 'sequence' | 'athleteId' | 'changedAt'>,
  ) {
    this.changes.push({
      sequence: this.nextSequence++,
      athleteId: ACTOR.athleteId,
      changedAt: NOW,
      ...entry,
    });
  }

  upsertActivity(activity: Activity) {
    this.activities.set(activity.id, activity);
    this.recordChange({
      entityType: 'activity',
      entityId: String(activity.id),
      operation: 'upsert',
    });
  }

  deleteActivity(id: number) {
    this.activities.delete(id);
    this.recordChange({
      entityType: 'activity',
      entityId: String(id),
      operation: 'delete',
    });
  }

  activitiesRepo() {
    return {
      findPageByAthlete: async (
        athleteId: number,
        { afterId = 0, limit }: { afterId?: number; limit: number },
      ) =>
        [...this.activities.values()]
          .filter((a) => a.athlete === athleteId && a.id > afterId)
          .sort((a, b) => a.id - b.id)
          .slice(0, limit),
      findManyByIds: async (ids: number[]) => {
        const idSet = new Set(ids);
        return [...this.activities.values()].filter((a) => idSet.has(a.id));
      },
    };
  }

  photosRepo() {
    return {
      findPageByAthlete: async () => [] as Photo[],
      findManyByIds: async () => [] as Photo[],
    };
  }

  changesRepo() {
    return {
      latestSequence: async () => this.changes.at(-1)?.sequence ?? 0,
      findAfter: async (
        athleteId: number,
        afterSequence: number,
        { limit = 500 }: { limit?: number } = {},
      ) =>
        this.changes
          .filter(
            (c) => c.athleteId === athleteId && c.sequence > afterSequence,
          )
          .sort((a, b) => a.sequence - b.sequence)
          .slice(0, limit),
    };
  }
}

function buildFetchImpl(
  server: FakeServer,
  placesRepo?: Pick<PlaceMatchingRepository, 'sync'>,
): FetchLike {
  const deps = {
    now: () => NOW,
    resolveActor: async () => ACTOR,
    activitiesRepo: server.activitiesRepo(),
    photosRepo: server.photosRepo(),
    changesRepo: server.changesRepo(),
    placesRepo,
  };
  const bootstrapGET = createSyncBootstrapHandler(deps);
  const changesGET = createSyncChangesHandler(deps);

  return async (input, init) => {
    const url = new URL(input, 'https://example.test');
    const request = new Request(url, init);
    if (url.pathname === '/api/v1/sync/bootstrap') return bootstrapGET(request);
    if (url.pathname === '/api/v1/sync/changes') return changesGET(request);
    throw new Error(`Unexpected URL in test fetchImpl: ${input}`);
  };
}

function createFakeStore() {
  const activities = new Map<string, Map<string, ActivityDTO>>();
  const photos = new Map<string, Map<string, PhotoDTO>>();
  const states = new Map<string, V1SyncState>();

  const forActivities = (scope: string) => {
    let m = activities.get(scope);
    if (!m) {
      m = new Map();
      activities.set(scope, m);
    }
    return m;
  };
  const forPhotos = (scope: string) => {
    let m = photos.get(scope);
    if (!m) {
      m = new Map();
      photos.set(scope, m);
    }
    return m;
  };

  const legacy = {
    getV1SyncState: async (scope: string) => states.get(scope) ?? null,
    setV1SyncState: async (state: V1SyncState) => {
      states.set(state.scope, state);
    },
    upsertActivityDTOs: async (scope: string, items: ActivityDTO[]) => {
      const m = forActivities(scope);
      for (const item of items) m.set(item.id, item);
    },
    upsertPhotoDTOs: async (scope: string, items: PhotoDTO[]) => {
      const m = forPhotos(scope);
      for (const item of items) m.set(item.unique_id, item);
    },
    deleteActivityDTOsByIds: async (scope: string, ids: string[]) => {
      const m = forActivities(scope);
      for (const id of ids) m.delete(id);
    },
    deletePhotoDTOsByActivityIds: async (
      scope: string,
      activityIds: string[],
    ) => {
      const m = forPhotos(scope);
      const idSet = new Set(activityIds);
      for (const [key, photo] of m) {
        if (idSet.has(photo.activity_id)) m.delete(key);
      }
    },
    deletePhotoDTOsByIds: async (scope: string, ids: string[]) => {
      const m = forPhotos(scope);
      for (const id of ids) m.delete(id);
    },
    clearV1Scope: async (scope: string) => {
      activities.delete(scope);
      photos.delete(scope);
      states.delete(scope);
    },
  };

  let revisions = 0;
  const deps = {
    ...legacy,
    applyV1SyncPage: async (scope, items, state, options) => {
      // Mirrors the IndexedDB compare-and-swap of the stored checkpoint.
      if (
        options?.expectedCheckpoint !== undefined &&
        checkpointToken(states.get(scope)) !== options.expectedCheckpoint
      )
        throw new SyncCheckpointMovedError();
      if (options?.replace || options?.reset) await legacy.clearV1Scope(scope);
      for (const item of items) {
        if (item.entityType === 'activity') {
          if (item.operation === 'upsert')
            await legacy.upsertActivityDTOs(scope, [item.activity!]);
          else {
            await legacy.deleteActivityDTOsByIds(scope, [item.id]);
            await legacy.deletePhotoDTOsByActivityIds(scope, [item.id]);
          }
        } else if (item.operation === 'upsert')
          await legacy.upsertPhotoDTOs(scope, [item.photo!]);
        else await legacy.deletePhotoDTOsByIds(scope, [item.id]);
      }
      const committed = { ...state, revision: `r${++revisions}` };
      await legacy.setV1SyncState(committed);
      return checkpointToken(committed);
    },
  } satisfies V1SyncStoreDeps & typeof legacy;
  return { deps, activities, photos, states };
}

void test('runV1Sync bootstraps a scope with no prior state', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  server.upsertActivity(buildActivity({ id: 2 }));
  const { deps, activities, states } = createFakeStore();

  const result = await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
  });

  assert.equal(result.mode, 'bootstrap');
  assert.equal(result.activityUpserts, 2);
  assert.deepEqual([...activities.get(SCOPE)!.keys()].sort(), ['1', '2']);
  assert.equal(states.get(SCOPE)?.bootstrapComplete, true);
  assert.equal(states.get(SCOPE)?.changesCursor, result.cursor);
});

void test('runV1Sync catches up mutations that happen during bootstrap before returning', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  const { deps, activities } = createFakeStore();
  const serverFetch = buildFetchImpl(server);
  let mutatedDuringBootstrap = false;
  const fetchImpl: FetchLike = async (input, init) => {
    const url = new URL(input, 'https://example.test');
    if (
      !mutatedDuringBootstrap &&
      url.pathname === '/api/v1/sync/bootstrap' &&
      url.searchParams.get('resource') === 'photos'
    ) {
      mutatedDuringBootstrap = true;
      server.upsertActivity(buildActivity({ id: 2 }));
      server.deleteActivity(1);
    }
    return serverFetch(input, init);
  };

  const result = await runV1Sync({ scope: SCOPE, store: deps, fetchImpl });

  assert.equal(result.mode, 'bootstrap');
  assert.equal(result.activityUpserts, 2);
  assert.equal(result.activityDeletes, 1);
  assert.deepEqual(
    [...activities.get(SCOPE)!.keys()],
    ['2'],
    'the completed sync pass must include changes after its bootstrap snapshot',
  );
});

void test('runV1Sync clears partial rows before retrying an interrupted bootstrap', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  const { deps, activities } = createFakeStore();
  let interruptOnce = true;
  const interruptedStore: V1SyncStoreDeps = {
    ...deps,
    applyV1SyncPage: async (scope, items, state, options) => {
      const token = await deps.applyV1SyncPage(scope, items, state, options);
      if (interruptOnce) {
        interruptOnce = false;
        throw new Error('simulated browser interruption');
      }
      return token;
    },
  };

  await assert.rejects(
    runV1Sync({
      scope: SCOPE,
      store: interruptedStore,
      fetchImpl: buildFetchImpl(server),
    }),
    /simulated browser interruption/,
  );
  assert.deepEqual([...activities.get(SCOPE)!.keys()], ['1']);

  server.deleteActivity(1);
  server.upsertActivity(buildActivity({ id: 2 }));

  await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
  });

  assert.deepEqual(
    [...activities.get(SCOPE)!.keys()],
    ['2'],
    'a row deleted between bootstrap attempts must not survive locally',
  );
});

void test('runV1Sync catches up via /sync/changes once a scope has already bootstrapped', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  const { deps, activities } = createFakeStore();

  await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
  });

  server.upsertActivity(buildActivity({ id: 2 }));
  server.deleteActivity(1);

  const result = await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
  });

  assert.equal(result.mode, 'changes');
  assert.equal(result.activityUpserts, 1);
  assert.equal(result.activityDeletes, 1);
  assert.deepEqual([...activities.get(SCOPE)!.keys()].sort(), ['2']);
});

void test('runV1Sync atomically replaces local state after re-bootstrap on 409 sync_rebootstrap_required', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  const { deps, activities, states } = createFakeStore();

  // Seed a sync state whose cursor the server will reject (sequence far
  // beyond the feed's current high-water mark), simulating retention
  // expiry or a corrupted local cursor.
  await deps.setV1SyncState({
    scope: SCOPE,
    bootstrapCursor: 'stale',
    bootstrapComplete: true,
    changesCursor: encodeSyncCursor({
      sequence: 999,
      athleteId: ACTOR.athleteId,
      issuedAt: NOW,
    }),
    lastSyncAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  });
  await deps.upsertActivityDTOs(SCOPE, [
    { id: '999' } as ActivityDTO, // stale row a real bootstrap for this fixture would never produce
  ]);

  const result = await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
  });

  assert.equal(
    result.mode,
    'bootstrap',
    'a rejected cursor must fall back to a fresh bootstrap',
  );
  assert.deepEqual(
    [...activities.get(SCOPE)!.keys()].sort(),
    ['1'],
    'rows absent from the completed replacement must disappear',
  );
  assert.equal(states.get(SCOPE)?.bootstrapComplete, true);
});

void test('runV1Sync publishes ordered activity tombstones to client cache fences', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  const { deps } = createFakeStore();
  const observed: string[] = [];
  const onActivityChanges = (
    changes: Array<{ activityId: string; operation: 'upsert' | 'delete' }>,
  ) => {
    observed.push(
      ...changes.map((change) => `${change.operation}:${change.activityId}`),
    );
  };

  await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
    onActivityChanges,
  });
  observed.length = 0;
  server.deleteActivity(1);

  await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
    onActivityChanges,
  });
  assert.deepEqual(observed, ['delete:1']);
});

void test('runV1Sync does not publish an upsert the store skipped as stale', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  server.upsertActivity(buildActivity({ id: 2 }));
  const { deps } = createFakeStore();
  const observed: string[] = [];

  await runV1Sync({
    scope: SCOPE,
    store: {
      ...deps,
      applyV1SyncPage: async (scope, items, state, options) => {
        const checkpoint = await deps.applyV1SyncPage(
          scope,
          items,
          state,
          options,
        );
        for (const item of items) if (item.id === '1') options?.onStale?.(item);
        return checkpoint;
      },
    },
    fetchImpl: buildFetchImpl(server),
    onActivityChanges: (changes) => {
      observed.push(...changes.map((change) => change.activityId));
    },
  });

  assert.deepEqual(observed, ['2']);
});

void test('runV1Sync reports a cursor-expiry replacement as changes instead of resetting the scope', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  const { deps } = createFakeStore();
  await deps.setV1SyncState({
    scope: SCOPE,
    bootstrapCursor: 'stale',
    bootstrapComplete: true,
    changesCursor: encodeSyncCursor({
      sequence: 999,
      athleteId: ACTOR.athleteId,
      issuedAt: NOW,
    }),
    lastSyncAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  });
  const observed: string[] = [];

  await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
    onScopeReset: () => {
      observed.push('reset');
    },
    onActivityChanges: (changes) => {
      observed.push(
        ...changes.map((change) => `${change.operation}:${change.activityId}`),
      );
    },
  });

  // Dependent caches that still agree with their activity are kept (#651).
  assert.deepEqual(observed, ['upsert:1']);
});

void test('real filtered change pages cannot hide later tombstones', async () => {
  const server = new FakeServer();
  for (let id = 1; id <= 501; id++)
    server.upsertActivity(buildActivity({ id }));
  for (let id = 1; id <= 501; id++) server.deleteActivity(id);
  const { deps, activities } = createFakeStore();
  const cursor = encodeSyncCursor({
    sequence: 0,
    athleteId: ACTOR.athleteId,
    issuedAt: NOW,
  });
  await deps.setV1SyncState({
    scope: SCOPE,
    bootstrapCursor: cursor,
    bootstrapComplete: true,
    changesCursor: cursor,
    lastSyncAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  });
  await deps.upsertActivityDTOs(SCOPE, [{ id: '501' } as ActivityDTO]);
  const result = await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
  });
  assert.equal(result.activityDeletes, 501);
  assert.deepEqual([...activities.get(SCOPE)!.keys()], []);
});

void test('real delete then recreate feed leaves the recreated activity present', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  const { deps, activities } = createFakeStore();
  await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
  });
  server.deleteActivity(1);
  server.upsertActivity(buildActivity({ id: 1, name: 'Recreated' }));
  await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
  });
  assert.equal(activities.get(SCOPE)?.get('1')?.name, 'Recreated');
});

void test('place bundles bootstrap, replace visits with zeroes, invalidate on empty pages and disappear with their activity', async () => {
  const server = new FakeServer();
  const activity = buildActivity({ id: 1 });
  server.upsertActivity(activity);
  const { deps, activities, states } = createFakeStore();
  let version = 'a'.repeat(64);
  let bundle: ActivityPlacesResponse = {
    userId: ACTOR.userId,
    activityId: '1',
    status: 'complete',
    streamGeneration: 'g',
    streamRevision: '1',
    catalogueSnapshotId: 'catalogue',
    matcherVersion: 'v5',
    matchingVersion: version,
    resultRevision: 'first',
    places: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        name: 'Summit',
        kinds: ['peak'],
        longitude: 8,
        latitude: 46,
        elevationM: 2000,
        visits: [{ distanceM: 300 }],
      },
    ],
  };
  const requests: string[][] = [];
  const fetchImpl = buildFetchImpl(server, {
    sync: async (actor, ids) => {
      assert.deepEqual(actor, ACTOR);
      requests.push(ids);
      return { version, results: new Map(ids.map((id) => [id, bundle])) };
    },
  });
  const sync = () => runV1Sync({ scope: SCOPE, store: deps, fetchImpl });
  const saved = () => activities.get(SCOPE)!.get('1')!;
  await sync();
  assert.equal(saved().placeMatches?.places.length, 1);
  assert.equal(states.get(SCOPE)?.placeMatchingVersion, version);
  assert.equal(states.get(SCOPE)?.placesSyncReady, true);
  assert.deepEqual(
    requests[0],
    ['1'],
    'results are fetched for the whole page',
  );

  bundle = { ...bundle, resultRevision: 'zero', places: [] };
  server.upsertActivity(activity); // Same activity metadata, new matching event.
  await sync();
  assert.deepEqual(saved().placeMatches?.places, []);
  assert.equal(saved().placeMatches?.resultRevision, 'zero');

  version = 'b'.repeat(64); // Catalogue/algorithm changed; no completed result yet.
  await sync();
  assert.equal(states.get(SCOPE)?.placeMatchingVersion, version);
  assert.equal(syncedActivityPlaces(saved(), ACTOR.userId, version), undefined);
  bundle = {
    ...bundle,
    matchingVersion: version,
    resultRevision: 'new-version',
  };
  server.upsertActivity(activity);
  await sync();
  assert.equal(
    syncedActivityPlaces(saved(), ACTOR.userId, version)?.resultRevision,
    'new-version',
  );
  server.deleteActivity(1);
  await sync();
  assert.equal(activities.get(SCOPE)?.size, 0);
});

void test('a legacy cache upgrades once when the server supports place sync, preserving it if staged bootstrap fails', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  const { deps, activities, states } = createFakeStore();
  await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: buildFetchImpl(server),
  });
  assert.equal(states.get(SCOPE)?.placesSyncReady, false);
  const version = 'c'.repeat(64);
  const network = buildFetchImpl(server, {
    sync: async () => ({ version, results: new Map() }),
  });
  const failing: FetchLike = async (input, init) => {
    if (input.includes('/bootstrap')) throw new Error('offline');
    return network(input, init);
  };
  await assert.rejects(
    runV1Sync({ scope: SCOPE, store: deps, fetchImpl: failing }),
    /offline/,
  );
  assert.equal(activities.get(SCOPE)?.size, 1);
  assert.equal(states.get(SCOPE)?.placesSyncReady, false);
  const result = await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: network,
  });
  assert.equal(result.mode, 'bootstrap');
  assert.equal(states.get(SCOPE)?.placesSyncReady, true);
  assert.equal(
    (await runV1Sync({ scope: SCOPE, store: deps, fetchImpl: network })).mode,
    'changes',
  );
});

void test('REST sync rejects a 409 for another athlete without rebootstrapping or altering scope auth:A (#646)', async () => {
  const actorA: Actor = {
    userId: 'synthetic-a',
    athleteId: 42,
    authentication: 'cookie',
  };
  const actorB: Actor = {
    userId: 'synthetic-b',
    athleteId: 99,
    authentication: 'cookie',
  };
  const scopeA = 'auth:synthetic-a';
  let activeActor: Actor = actorA;

  const serverA = new FakeServer();
  serverA.upsertActivity(
    buildActivity({ id: 101, athlete: actorA.athleteId, name: 'A Ride' }),
  );
  const serverB = new FakeServer();
  serverB.upsertActivity(
    buildActivity({ id: 202, athlete: actorB.athleteId, name: 'B Ride' }),
  );

  const serverFor = (actor: Actor) =>
    actor.userId === actorA.userId ? serverA : serverB;
  const bootstrapGET = createSyncBootstrapHandler({
    now: () => NOW,
    resolveActor: async () => activeActor,
    activitiesRepo: {
      findPageByAthlete: (athleteId, opts) =>
        serverFor(activeActor)
          .activitiesRepo()
          .findPageByAthlete(athleteId, opts),
    },
    photosRepo: {
      findPageByAthlete: () =>
        serverFor(activeActor).photosRepo().findPageByAthlete(),
    },
    changesRepo: {
      latestSequence: () =>
        serverFor(activeActor).changesRepo().latestSequence(),
    },
  });
  const changesGET = createSyncChangesHandler({
    now: () => NOW,
    resolveActor: async () => activeActor,
    activitiesRepo: {
      findManyByIds: (ids) =>
        serverFor(activeActor).activitiesRepo().findManyByIds(ids),
    },
    photosRepo: {
      findManyByIds: () => serverFor(activeActor).photosRepo().findManyByIds(),
    },
    changesRepo: {
      findAfter: (athleteId, seq, opts) =>
        serverFor(activeActor).changesRepo().findAfter(athleteId, seq, opts),
      latestSequence: () =>
        serverFor(activeActor).changesRepo().latestSequence(),
    },
  });
  let bootstrapCalls = 0;
  const fetchImpl: FetchLike = async (input, init) => {
    const url = new URL(input, 'https://example.test');
    const request = new Request(url, init);
    if (url.pathname === '/api/v1/sync/bootstrap') {
      bootstrapCalls += 1;
      return bootstrapGET(request);
    }
    if (url.pathname === '/api/v1/sync/changes') return changesGET(request);
    throw new Error(`Unexpected URL ${input}`);
  };

  const { deps, activities, states } = createFakeStore();
  await runV1Sync({
    scope: scopeA,
    expectedOwner: {
      userId: actorA.userId,
      athleteId: String(actorA.athleteId),
    },
    store: deps,
    fetchImpl,
  });
  const initialCursor = states.get(scopeA)?.changesCursor;
  assert.deepEqual([...(activities.get(scopeA)?.keys() ?? [])], ['101']);
  const callsAfterInitial = bootstrapCalls;

  // Browser cookie switches to B; even without the expected-owner header, the
  // cursor mismatch returns owner_mismatch and must NOT trigger a bootstrap.
  activeActor = actorB;
  const fetchWithoutHeader: FetchLike = (input, init) => {
    const headers = new Headers(init?.headers);
    headers.delete('x-activitymap-expected-user');
    return fetchImpl(input, { ...init, headers });
  };
  await assert.rejects(
    runV1Sync({
      scope: scopeA,
      expectedOwner: {
        userId: actorA.userId,
        athleteId: String(actorA.athleteId),
      },
      store: deps,
      fetchImpl: fetchWithoutHeader,
    }),
    SyncOwnerMismatchError,
  );
  assert.equal(
    bootstrapCalls,
    callsAfterInitial,
    'must not rebootstrap on foreign-athlete 409',
  );
  assert.deepEqual([...(activities.get(scopeA)?.keys() ?? [])], ['101']);
  assert.equal(states.get(scopeA)?.changesCursor, initialCursor);

  // With the expected-owner header intact, server fast-fails with 409 session_owner_mismatch.
  await assert.rejects(
    runV1Sync({
      scope: scopeA,
      expectedOwner: {
        userId: actorA.userId,
        athleteId: String(actorA.athleteId),
      },
      store: deps,
      fetchImpl,
    }),
    SyncOwnerMismatchError,
  );
  assert.deepEqual([...(activities.get(scopeA)?.keys() ?? [])], ['101']);
  assert.equal(states.get(scopeA)?.changesCursor, initialCursor);

  // Same-owner recovery: once cookie returns to A, sync resumes and picks up new changes.
  activeActor = actorA;
  serverA.upsertActivity(
    buildActivity({
      id: 102,
      athlete: actorA.athleteId,
      name: 'A Recovery Ride',
    }),
  );
  const recovered = await runV1Sync({
    scope: scopeA,
    expectedOwner: {
      userId: actorA.userId,
      athleteId: String(actorA.athleteId),
    },
    store: deps,
    fetchImpl,
  });
  assert.equal(recovered.mode, 'changes');
  assert.deepEqual([...(activities.get(scopeA)?.keys() ?? [])].sort(), [
    '101',
    '102',
  ]);
});

void test('REST bootstrap rejects foreign empty libraries, mid-bootstrap photo switches, and missing owner without clearing prior data (#646)', async () => {
  const scopeA = 'auth:synthetic-a';
  const { deps, activities, photos, states } = createFakeStore();
  let resetCalls = 0;

  // Seed partial state (non-replacing path) to prove clearV1Scope is deferred until page 1 passes owner verification.
  await deps.applyV1SyncPage(
    scopeA,
    [
      {
        sequence: '1',
        entityType: 'activity',
        operation: 'upsert',
        id: '101',
        activity: {
          ...buildActivity({ id: 101, athlete: 42 }),
          id: '101',
          athlete: '42',
          start_date: '2026-01-01T00:00:00.000Z',
          start_date_local: '2026-01-01T00:00:00.000Z',
          upload_id: null,
          last_updated: '2026-01-01T00:00:00.000Z',
          geometry_state: 'summary',
          photos_state: null,
          last_summary_seen_at: null,
          last_detailed_fetched_at: null,
        },
      },
    ],
    {
      scope: scopeA,
      bootstrapCursor: null,
      bootstrapComplete: false,
      changesCursor: null,
      lastSyncAt: null,
      updatedAt: NOW.toISOString(),
      ownerAthleteId: '42',
    },
    {},
  );

  // 1. Foreign empty library must NOT wipe scope A.
  await assert.rejects(
    runV1Sync({
      scope: scopeA,
      expectedOwner: { userId: 'synthetic-a', athleteId: '42' },
      store: deps,
      onScopeReset: () => {
        resetCalls += 1;
      },
      fetchImpl: async () =>
        Response.json({
          schemaVersion: '1',
          serverTime: NOW.toISOString(),
          data: {
            resource: 'activities',
            owner: { userId: 'synthetic-b', athleteId: '99' },
            items: [],
            nextCursor: null,
            snapshotCursor: encodeSyncCursor({
              sequence: 0,
              athleteId: 99,
              issuedAt: NOW,
            }),
            retention: {
              retentionDays: 30,
              cursorValidUntil: '2027-01-01T00:00:00.000Z',
            },
            freshness: { lastSummaryReconciledAt: null },
          },
        }),
    }),
    SyncOwnerMismatchError,
  );
  assert.equal(resetCalls, 0);
  assert.deepEqual([...(activities.get(scopeA)?.keys() ?? [])], ['101']);

  // 2. Missing owner identity on a bootstrap page must also fail closed without wiping scope A.
  await assert.rejects(
    runV1Sync({
      scope: scopeA,
      expectedOwner: { userId: 'synthetic-a', athleteId: '42' },
      store: deps,
      fetchImpl: async () =>
        Response.json({
          schemaVersion: '1',
          serverTime: NOW.toISOString(),
          data: {
            resource: 'activities',
            items: [],
            nextCursor: null,
            snapshotCursor: encodeSyncCursor({
              sequence: 0,
              athleteId: 42,
              issuedAt: NOW,
            }),
            retention: {
              retentionDays: 30,
              cursorValidUntil: '2027-01-01T00:00:00.000Z',
            },
            freshness: { lastSummaryReconciledAt: null },
          },
        }),
    }),
    SyncOwnerMismatchError,
  );
  assert.deepEqual([...(activities.get(scopeA)?.keys() ?? [])], ['101']);

  // 3. Mid-bootstrap switch before resource=photos (replacing a completed scope) preserves A's completed library.
  states.set(scopeA, {
    scope: scopeA,
    bootstrapCursor: 'c-a',
    bootstrapComplete: true,
    changesCursor: 'c-a',
    lastSyncAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ownerAthleteId: '42',
  });
  await assert.rejects(
    runV1Sync({
      scope: scopeA,
      expectedOwner: { userId: 'synthetic-a', athleteId: '42' },
      store: deps,
      fetchImpl: async (input) => {
        const url = new URL(input, 'https://example.test');
        if (url.pathname === '/api/v1/sync/changes') {
          return Response.json(
            {
              error: {
                code: 'sync_rebootstrap_required',
                message: 'Cursor expired',
                retryable: false,
                requestId: 'req-expired',
              },
            },
            { status: 409 },
          );
        }
        const resource = url.searchParams.get('resource');
        if (resource === 'activities') {
          return Response.json({
            schemaVersion: '1',
            serverTime: NOW.toISOString(),
            data: {
              resource: 'activities',
              owner: { userId: 'synthetic-a', athleteId: '42' },
              items: [],
              nextCursor: null,
              snapshotCursor: encodeSyncCursor({
                sequence: 1,
                athleteId: 42,
                issuedAt: NOW,
              }),
              retention: {
                retentionDays: 30,
                cursorValidUntil: '2027-01-01T00:00:00.000Z',
              },
              freshness: { lastSummaryReconciledAt: null },
            },
          });
        }
        return Response.json({
          schemaVersion: '1',
          serverTime: NOW.toISOString(),
          data: {
            resource: 'photos',
            owner: { userId: 'synthetic-b', athleteId: '99' },
            items: [],
            nextCursor: null,
            snapshotCursor: null,
            retention: {
              retentionDays: 30,
              cursorValidUntil: '2027-01-01T00:00:00.000Z',
            },
            freshness: { lastSummaryReconciledAt: null },
          },
        });
      },
    }),
    SyncOwnerMismatchError,
  );
  assert.deepEqual([...(activities.get(scopeA)?.keys() ?? [])], ['101']);
  assert.equal(photos.get(scopeA)?.size ?? 0, 0);
  assert.equal(states.get(scopeA)?.changesCursor, 'c-a');
});

/** One page per bootstrap request, so a second writer can interleave. */
function pagedFetch(
  server: FakeServer,
  hook?: (url: URL) => Promise<void> | void,
): FetchLike {
  const serverFetch = buildFetchImpl(server);
  return async (input, init) => {
    const url = new URL(input, 'https://example.test');
    if (url.pathname === '/api/v1/sync/bootstrap')
      url.searchParams.set('limit', '1');
    await hook?.(url);
    return serverFetch(url.pathname + url.search, init);
  };
}

const settle = async (until: () => boolean) => {
  while (!until()) await new Promise((resolve) => setTimeout(resolve, 1));
};

void test('a second tab clearing an in-progress bootstrap cannot leave a complete library missing rows (#647)', async () => {
  const server = new FakeServer();
  for (let id = 1; id <= 4; id++) server.upsertActivity(buildActivity({ id }));
  const { deps, activities, states } = createFakeStore(); // One shared IndexedDB.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let paused = false;
  const first = runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: pagedFetch(server, async (url) => {
      if (
        !paused &&
        url.searchParams.get('resource') === 'activities' &&
        url.searchParams.get('cursor') &&
        (activities.get(SCOPE)?.size ?? 0) >= 2
      ) {
        paused = true;
        await gate;
      }
    }),
  });
  await settle(() => paused);

  // The second tab finds an incomplete bootstrap, starts over, then closes.
  const closed = new AbortController();
  await assert.rejects(
    runV1Sync({
      scope: SCOPE,
      store: deps,
      signal: closed.signal,
      fetchImpl: pagedFetch(server, (url) => {
        if (url.searchParams.get('cursor')) closed.abort();
      }),
    }),
  );
  assert.deepEqual([...activities.get(SCOPE)!.keys()], ['1']);

  release();
  const result = await first;
  assert.equal(result.mode, 'bootstrap');
  assert.deepEqual(
    [...activities.get(SCOPE)!.keys()].sort(),
    ['1', '2', '3', '4'],
    'The first tab restarts from the cleared scope instead of completing it',
  );
  assert.equal(states.get(SCOPE)?.bootstrapComplete, true);
  assert.equal(states.get(SCOPE)?.changesCursor, result.cursor);
});

void test('a staged replacement yields to a library another tab committed meanwhile (#647)', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  const { deps, activities, states } = createFakeStore();
  await runV1Sync({ scope: SCOPE, store: deps, fetchImpl: pagedFetch(server) });
  // A live session dropped the REST cursor: the next REST pass replaces.
  states.set(SCOPE, { ...states.get(SCOPE)!, changesCursor: null });
  server.upsertActivity(buildActivity({ id: 2 }));

  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let paused = false;
  const first = runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: pagedFetch(server, async (url) => {
      if (!paused && url.searchParams.get('resource') === 'photos') {
        paused = true;
        await gate;
      }
    }),
  });
  await settle(() => paused);
  const second = await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: pagedFetch(server),
  });
  assert.equal(second.mode, 'bootstrap');
  const committed = states.get(SCOPE)!;

  release();
  const result = await first;
  assert.equal(
    result.mode,
    'changes',
    'The stale replacement is discarded; the retry resumes the newer checkpoint',
  );
  assert.deepEqual([...activities.get(SCOPE)!.keys()].sort(), ['1', '2']);
  assert.equal(states.get(SCOPE)?.changesCursor, committed.changesCursor);
});

void test('a page fetched before another tab cleared the scope is not written back (#647)', async () => {
  const server = new FakeServer();
  server.upsertActivity(buildActivity({ id: 1 }));
  const { deps, activities, states } = createFakeStore();
  await runV1Sync({ scope: SCOPE, store: deps, fetchImpl: pagedFetch(server) });
  server.upsertActivity(buildActivity({ id: 2 }));

  let signedOut = false;
  const serverFetch = pagedFetch(server);
  const fetchImpl: FetchLike = async (input, init) => {
    if (signedOut)
      return Response.json(
        {
          error: {
            code: 'not_authenticated',
            message: 'Sign in',
            retryable: false,
            requestId: 'req-401',
          },
        },
        { status: 401 },
      );
    const response = await serverFetch(input, init);
    // Another tab signs out and clears the library while this page is in flight.
    await deps.clearV1Scope(SCOPE);
    signedOut = true;
    return response;
  };
  await assert.rejects(runV1Sync({ scope: SCOPE, store: deps, fetchImpl }));
  assert.equal(activities.get(SCOPE)?.size ?? 0, 0);
  assert.equal(states.get(SCOPE), undefined);
});

void test('a delayed first bootstrap page cannot erase a library another tab completed meanwhile (#647)', async () => {
  const server = new FakeServer();
  for (let id = 1; id <= 4; id++) server.upsertActivity(buildActivity({ id }));
  const { deps, activities, states } = createFakeStore();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let paused = false;
  let offline = false;
  const serverFetch = pagedFetch(server);
  const delayed = runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: async (input, init) => {
      if (offline) throw new TypeError('Failed to fetch');
      if (!paused) {
        // The first page response is held while the other tab syncs.
        paused = true;
        const response = await serverFetch(input, init);
        await gate;
        offline = true;
        return response;
      }
      return serverFetch(input, init);
    },
  });
  await settle(() => paused);
  const other = await runV1Sync({
    scope: SCOPE,
    store: deps,
    fetchImpl: pagedFetch(server),
  });
  assert.equal(other.mode, 'bootstrap');
  assert.equal(activities.get(SCOPE)?.size, 4);

  release();
  await assert.rejects(delayed, TypeError);
  assert.deepEqual(
    [...activities.get(SCOPE)!.keys()].sort(),
    ['1', '2', '3', '4'],
    'The stale first page must not clear the completed library',
  );
  assert.equal(states.get(SCOPE)?.bootstrapComplete, true);
  assert.equal(states.get(SCOPE)?.changesCursor, other.cursor);
});
