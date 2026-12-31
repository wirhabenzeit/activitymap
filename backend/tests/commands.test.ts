import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

import { convexTest } from 'convex-test';

import {
  createRefreshActivityHandler,
  createUpdateActivityHandler,
} from '../../src/app/api/v1/activities/[id]/mutation-handler';
import { createShareLinksHandler } from '../../src/app/api/v1/share-links/handler';
import { sharedRecapStatsSchema } from '../../src/contracts/share/recap';
import { ActivityMutationError } from '../../src/server/application/activities';
import {
  type ConvexActivityCommandDeps,
  refreshActivityThroughConvex,
  updateActivityThroughConvex,
} from '../../src/server/application/convex-activity-commands';
import {
  ForbiddenError,
  ShareLinkNotFoundError,
  ShareLinkUnavailableError,
  type ShareLinksServiceDeps,
  createShareLinkForActor,
  getShareView,
  listShareLinksForActor,
  revokeShareLinkForActor,
} from '../../src/server/application/share-links';
import {
  RecapAccountChangedError,
  type ShareRecapsDeps,
  createRecapLinkForActor,
  getSharedRecap,
  ownRecapForActor,
} from '../../src/server/application/share-recaps';
import type { Actor } from '../../src/server/auth/actor';
import { startLibrary } from '../../src/server/library';
import { convexLiveUrlFor } from '../../src/server/library/live-configuration';
import type { Activity, Photo } from '../../src/server/records';
import { StravaApiError } from '../../src/server/strava/client';
import {
  transformStravaActivity,
  transformStravaPhoto,
} from '../../src/server/strava/transforms';
import type {
  StravaActivity,
  StravaPhoto,
} from '../../src/server/strava/types';
import { convexActivityCommands } from '../../src/server/sync/convex-commands';
import {
  convexRecapView,
  convexShareLinks,
  convexShareView,
  revokeAllSharesInConvex,
} from '../../src/server/sync/convex-shares';
import { convexWriteBridge } from '../../src/server/sync/convex-writer';
import { api, internal } from '../convex/_generated/api';
import { PROJECTION_VERSION } from '../convex/activityProjection';
import schema from '../convex/schema';
import { activitySource } from '../ingestion/provider';
import { stravaDetail, stravaPhoto } from './fixtures';
import { seedModule, testWrites } from './seed-api';

/**
 * Edit and refresh for an account Convex writes for, end to end: the app's
 * command functions, the signed write bridge and backend/convex in
 * convex-test, with a stand-in for the Strava client.
 */

const modules = {
  ...seedModule,
  './_generated/api.js': () => import('../convex/_generated/api.js'),
  './activityWrites.ts': () => import('../convex/activityWrites'),
  './bridge.ts': () => import('../convex/bridge'),
  './catalogue.ts': () => import('../convex/catalogue'),
  './erasure.ts': () => import('../convex/erasure'),
  './http.ts': () => import('../convex/http'),
  './ingestion.ts': () => import('../convex/ingestion'),
  './ingestionSweep.ts': () => import('../convex/ingestionSweep'),
  './ingestionWorker.ts': () => import('../convex/ingestionWorker'),
  './maintenance.ts': () => import('../convex/maintenance'),
  './nativeSync.ts': () => import('../convex/nativeSync'),
  './owners.ts': () => import('../convex/owners'),
  './places.ts': () => import('../convex/places'),
  './providerEvents.ts': () => import('../convex/providerEvents'),
  './recordingWorker.ts': () => import('../convex/recordingWorker'),
  './shares.ts': () => import('../convex/shares'),
  './sync.ts': () => import('../convex/sync'),
};

const actor: Actor = {
  userId: 'owner',
  athleteId: 42,
  authentication: 'bearer',
};
const scope = {
  userId: actor.userId,
  athleteId: '42',
  epoch: 'test-owner-epoch-01',
};
const secret = 'f'.repeat(64);
const manual = (id: number, name: string, overrides: object = {}) =>
  stravaDetail(id, name, { manual: true, ...overrides }) as StravaActivity;

/** Scheduled functions are not run: these tests look at what the command
 * itself writes. */
mock.timers.enable({ apis: ['setTimeout'] });

async function setup(t: test.TestContext, writer: 'convex' | 'postgres') {
  const convex = convexTest(schema, modules);
  const env = {
    ACTIVITYMAP_CONVEX_SITE: 'https://convex.invalid',
    ACTIVITYMAP_CONVEX_WRITER_KEY_ID: 'writer',
    ACTIVITYMAP_CONVEX_WRITER_SIGNING_KEY: secret,
    ACTIVITYMAP_BRIDGE_WRITER_KEYS: JSON.stringify({ writer: secret }),
  };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  await convex.mutation(internal.owners.provision, {
    ...scope,
    backend: 'convex',
    generation: 'test-generation-01',
    catalogue: 'a'.repeat(64),
    matchingVersion: 'b'.repeat(64),
  });
  if (writer === 'convex')
    await convex.mutation(internal.owners.setWriter, {
      userId: scope.userId,
      athleteId: scope.athleteId,
      writer,
      expectedEpoch: 0,
    });

  /** Put an activity in the library as its writer would. */
  const seed = (activity: StravaActivity, revision = 1) =>
    convex.mutation(testWrites.applySource, {
      scope,
      id: String(activity.id),
      generation: 'test-generation-01',
      sourceRevision: revision,
      writer,
      dto: activitySource(
        activity,
        { id: String(activity.id), athleteId: '42' },
        { photosCurrent: true, observedAt: new Date(0) },
      ),
    });

  const strava = {
    updates: [] as { id: number; name?: string }[],
    fetches: [] as number[],
    /** What Strava holds; an absent activity answers "Record Not Found". */
    activities: new Map<number, StravaActivity>(),
    photos: new Map<number, StravaPhoto[]>(),
    photosFail: false,
  };
  const missing = () => new StravaApiError('Record Not Found', 404);
  const deps: ConvexActivityCommandDeps = {
    commands: (owner) =>
      convexActivityCommands(owner, (url, init) =>
        convex.fetch(new URL(String(url)).pathname, init),
      ),
    resolveAccount: (async () => ({
      access_token: 'token',
      accountId: '42',
      revokedAt: null,
      scheduledErasureAt: null,
    })) as unknown as ConvexActivityCommandDeps['resolveAccount'],
    createClient: () => ({
      updateActivity: async (id, data) => {
        strava.updates.push({ id, name: data.name });
        const current = strava.activities.get(id);
        if (!current) throw missing();
        const next = { ...current, ...(data.name && { name: data.name }) };
        strava.activities.set(id, next);
        return next;
      },
    }),
    fetchActivities: (async (input) => {
      const id = input.activityIds![0]!;
      strava.fetches.push(id);
      assert.equal(input.persist, false);
      const current = strava.activities.get(id);
      if (!current) return { activities: [], photos: [], notFoundIds: [id] };
      const complete = !strava.photosFail;
      return {
        activities: [
          {
            ...transformStravaActivity(current, true, {
              photosCurrent: complete,
            }),
            athlete: 42,
          } as Activity,
        ],
        photos: complete
          ? (strava.photos.get(id) ?? []).flatMap(
              (item) => transformStravaPhoto(item, 42) ?? [],
            )
          : ([] as Photo[]),
        notFoundIds: [],
        photoRefreshAuthoritativeIds: complete ? [id] : [],
        photoRefreshFailedIds: complete ? [] : [id],
        photoRefreshFailures: complete
          ? []
          : [{ activityId: id, error: new StravaApiError('down', 503) }],
      };
    }) as NonNullable<ConvexActivityCommandDeps['fetchActivities']>,
  };
  const state = () =>
    convex.run(async (ctx) => ({
      activities: await ctx.db.query('activities').collect(),
      photos: await ctx.db.query('photos').collect(),
      changes: await ctx.db.query('changes').collect(),
      jobs: await ctx.db.query('ingestionJobs').collect(),
    }));
  return { convex, seed, strava, deps, state };
}

const failure = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    assert(error instanceof ActivityMutationError, String(error));
    return error;
  }
  assert.fail('The command did not fail');
};

void test('an edit is sent to Strava and its result is written to Convex', async (t) => {
  const { seed, strava, deps, state } = await setup(t, 'convex');
  const original = manual(7, 'Old name');
  strava.activities.set(7, original);
  await seed(original);
  const before = await state();

  const edited = await updateActivityThroughConvex(
    actor,
    { id: 7, name: 'New name' },
    deps,
  );

  assert.deepEqual(strava.updates, [{ id: 7, name: 'New name' }]);
  assert.equal(edited.name, 'New name');
  assert.equal(edited.id, '7');
  const after = await state();
  assert.equal(after.activities[0]!.dto?.name, 'New name');
  assert(
    after.activities[0]!.sourceRevision > before.activities[0]!.sourceRevision,
  );
  assert.equal(after.changes.length, before.changes.length + 1);
  // The edit did not read photos: what was known about them stands.
  assert.equal(edited.photos_state, 'current');
  // The source is current; the job goes on to what is missing (here the
  // empty recording of an activity typed in by hand).
  assert.deepEqual(
    after.jobs.map((job) => [job.status, job.phase]),
    [['queued', 'recording']],
  );
});

void test('HTTP edit and refresh persist omitted provider fields and return the committed Convex activity', async (t) => {
  const { seed, strava, deps, state } = await setup(t, 'convex');
  const sparse = manual(7, 'Sparse ride');
  // Strava omits fields that do not apply instead of sending JSON nulls.
  for (const field of [
    'average_watts',
    'device_watts',
    'max_watts',
    'weighted_average_watts',
    'kilojoules',
    'calories',
    'hide_from_home',
    'upload_id',
    'workout_type',
    'gear_id',
  ])
    delete (sparse as unknown as Record<string, unknown>)[field];
  strava.activities.set(7, sparse);
  await seed(sparse);
  const handlers = {
    resolveActor: async () => actor,
    updateThroughConvex: (
      owner: Actor,
      input: Parameters<typeof updateActivityThroughConvex>[1],
    ) => updateActivityThroughConvex(owner, input, deps),
    refreshThroughConvex: (owner: Actor, id: number) =>
      refreshActivityThroughConvex(owner, id, deps),
  };
  const edited = await createUpdateActivityHandler(handlers)(
    new Request('https://app.test/api/v1/activities/7', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Edited sparse ride' }),
    }),
    7,
  );
  assert.equal(edited.status, 200);
  assert.equal((await edited.json()).data.average_watts, null);
  const refreshed = await createRefreshActivityHandler(handlers)(
    new Request('https://app.test/api/v1/activities/7/refresh', {
      method: 'POST',
    }),
    7,
  );
  assert.equal(refreshed.status, 200);
  const body = await refreshed.json();
  assert.equal(body.data.activity.name, 'Edited sparse ride');
  assert.equal(body.data.activity.calories, null);
  assert.equal(body.data.activity.commute, false);
  assert.equal(body.data.activity.photo_count, 0);
  assert.equal((await state()).activities[0]!.dto?.name, 'Edited sparse ride');
});

void test('HTTP refresh persists photos whose optional provider fields are omitted', async (t) => {
  const { seed, strava, deps } = await setup(t, 'convex');
  const activity = manual(7, 'Ride with photo', {
    photo_count: 1,
    total_photo_count: 1,
  });
  await seed(activity);
  strava.activities.set(7, activity);
  const photo = stravaPhoto('photo-7', 7);
  for (const field of [
    'activity_name',
    'caption',
    'source',
    'post_id',
    'resource_state',
  ])
    delete (photo as unknown as Record<string, unknown>)[field];
  strava.photos.set(7, [photo as StravaPhoto]);
  const response = await createRefreshActivityHandler({
    resolveActor: async () => actor,
    refreshThroughConvex: (owner, id) =>
      refreshActivityThroughConvex(owner, id, deps),
  })(
    new Request('https://app.test/api/v1/activities/7/refresh', {
      method: 'POST',
    }),
    7,
  );
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.photos_status, 'complete');
  assert.equal(data.photos.length, 1);
  assert.equal(data.photos[0].unique_id, 'photo-7');
  assert.equal(data.photos[0].caption, null);
  assert.equal(data.photos[0].resource_state, null);
});

void test('HTTP share create, list and revoke accept the actual ID returned by Convex', async (t) => {
  const { convex, seed } = await setup(t, 'convex');
  await seed(manual(7, 'Shared ride'));
  const deps: ShareLinksServiceDeps = {
    links: (owner) =>
      convexShareLinks(owner, (url, init) =>
        convex.fetch(new URL(String(url)).pathname, init),
      ),
  };
  const handlers = {
    resolveActor: async () => actor,
    create: (
      owner: Actor,
      input: Parameters<typeof createShareLinkForActor>[1],
    ) => createShareLinkForActor(owner, input, deps),
    list: (owner: Actor) => listShareLinksForActor(owner, deps),
    revoke: (owner: Actor, id: string) =>
      revokeShareLinkForActor(owner, id, deps),
  };
  const request = (body?: unknown) =>
    new Request('https://app.test/api/v1/share-links', {
      method: body ? 'POST' : 'GET',
      ...(body && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  const created = await createShareLinksHandler(
    handlers,
    'create',
  )(
    request({
      activityIds: ['7'],
      expiresInMs: 3_600_000,
      fields: { showRouteEnds: false },
    }),
  );
  assert.equal(created.status, 201);
  const { data: link } = await created.json();
  const listed = await createShareLinksHandler(handlers, 'list')(request());
  assert.equal(listed.status, 200);
  const text = await listed.text();
  assert.equal(JSON.parse(text).data.links[0].id, link.id);
  assert.equal(text.includes(link.token), false);
  const revoked = await createShareLinksHandler(
    handlers,
    'revoke',
  )(request({ id: link.id }));
  assert.equal(revoked.status, 200);
  const after = await createShareLinksHandler(handlers, 'list')(request());
  assert.equal((await after.json()).data.links[0].status, 'revoked');
});

void test('a command for an activity outside the library changes nothing at Strava', async (t) => {
  const { strava, deps, state } = await setup(t, 'convex');
  strava.activities.set(8, manual(8, 'Not imported'));

  const edit = await failure(
    updateActivityThroughConvex(actor, { id: 8, name: 'Renamed' }, deps),
  );
  const refresh = await failure(refreshActivityThroughConvex(actor, 8, deps));

  assert.deepEqual(
    [edit.code, edit.status, refresh.code, refresh.status],
    ['activity_unavailable', 404, 'activity_unavailable', 404],
  );
  assert.deepEqual([strava.updates, strava.fetches], [[], []]);
  assert.equal((await state()).activities.length, 0);
});

void test('an activity Strava no longer has is deleted by the command that finds out', async (t) => {
  const { seed, deps, state } = await setup(t, 'convex');
  await seed(manual(7, 'Deleted at Strava'));
  await seed(manual(9, 'Also deleted'));

  const edit = await failure(
    updateActivityThroughConvex(actor, { id: 7, name: 'Renamed' }, deps),
  );
  const refresh = await failure(refreshActivityThroughConvex(actor, 9, deps));

  assert.deepEqual(
    [edit.code, refresh.code],
    ['activity_unavailable', 'activity_unavailable'],
  );
  assert.deepEqual(
    (await state()).activities.map((row) => row.deleted),
    [true, true],
  );
});

void test('Convex refuses a command for an owner it does not write for', async (t) => {
  const { seed, strava, deps, state } = await setup(t, 'postgres');
  const original = manual(7, 'Old name');
  strava.activities.set(7, original);
  await seed(original);

  const edit = await failure(
    updateActivityThroughConvex(actor, { id: 7, name: 'New name' }, deps),
  );

  // Refused before Strava was asked to change anything.
  assert.deepEqual(
    [edit.code, edit.details],
    [
      'local_persistence_failed',
      { upstreamSucceeded: false, recovery: 'reconcile_or_retry_explicitly' },
    ],
  );
  assert.deepEqual(strava.updates, []);
  assert.equal((await state()).activities[0]!.dto?.name, 'Old name');
});

void test('a refresh replaces the activity and a complete photo set, and keeps photos it could not read', async (t) => {
  const { seed, strava, deps, state } = await setup(t, 'convex');
  await seed(manual(7, 'Old name'));
  strava.activities.set(7, manual(7, 'New name', { total_photo_count: 2 }));
  strava.photos.set(7, [stravaPhoto('p1', 7), stravaPhoto('p2', 7)]);

  const complete = await refreshActivityThroughConvex(actor, 7, deps);
  assert.equal(complete.activity.name, 'New name');
  assert.equal(complete.photosStatus, 'complete');
  assert.deepEqual(complete.photos.map((item) => item.unique_id).sort(), [
    'p1',
    'p2',
  ]);
  assert.equal(complete.photosError, null);
  assert.equal((await state()).photos.length, 2);

  // The next refresh cannot read the photos.
  strava.activities.set(7, manual(7, 'Newer name', { total_photo_count: 1 }));
  strava.photos.set(7, [stravaPhoto('p1', 7)]);
  strava.photosFail = true;
  const partial = await refreshActivityThroughConvex(actor, 7, deps);
  assert.equal(partial.activity.name, 'Newer name');
  assert.deepEqual(
    [partial.photosStatus, partial.photos, partial.photosError?.retryable],
    ['partial', [], true],
  );
  const { activities, photos } = await state();
  assert.equal(photos.length, 2);
  // What was known about the photos is not overwritten by a guess.
  assert.equal(activities[0]!.dto?.photos_state, 'current');
});

void test('a job run that read the activity before a command loses to it', async (t) => {
  const { convex, seed, strava, deps, state } = await setup(t, 'convex');
  const original = manual(7, 'Old name');
  strava.activities.set(7, original);
  await seed(original);
  // A provider event starts a job, and a worker claims it.
  await convex.mutation(internal.providerEvents.record, {
    scope,
    events: [{ event: 'e1', activityId: '7', aspect: 'update', eventTime: 1 }],
  });
  const job = (await state()).jobs[0]!._id;
  const step = await convex.mutation(internal.ingestion.claim, { job });
  assert.equal(step?.phase, 'source');

  await updateActivityThroughConvex(actor, { id: 7, name: 'New name' }, deps);

  // The worker publishes what it read before the edit.
  await convex.mutation(internal.ingestion.publishSource, {
    job,
    claim: step!.claim,
    dto: (await state()).activities[0]!.dto && {
      ...(await state()).activities[0]!.dto!,
      name: 'Old name',
    },
    photos: [],
  });
  assert.equal((await state()).activities[0]!.dto?.name, 'New name');
});

void test('a command queues the job when the activity now needs a recording', async (t) => {
  const { seed, strava, deps, state } = await setup(t, 'convex');
  const original = stravaDetail(7, 'With samples') as StravaActivity;
  strava.activities.set(7, original);
  await seed(original);

  await updateActivityThroughConvex(actor, { id: 7, name: 'Renamed' }, deps);

  const { jobs } = await state();
  assert.deepEqual(
    [jobs[0]!.status, jobs[0]!.phase, jobs[0]!.requested],
    ['queued', 'recording', 0],
  );
});

void test('the handoff changes the Convex writer through the bridge, by epoch', async (t) => {
  const { convex, seed, strava, deps } = await setup(t, 'convex');
  const bridge = convexWriteBridge(actor, (url, init) =>
    convex.fetch(new URL(String(url)).pathname, init),
  )!;
  const state = () =>
    bridge.write<{ writer: string; writerEpoch: number }>({ kind: 'state' });
  const set = (writer: string, expectedEpoch: number) =>
    bridge.write<number | null>({ kind: 'setWriter', writer, expectedEpoch });
  assert.deepEqual(
    [(await state()).writer, (await state()).writerEpoch],
    ['convex', 1],
  );

  // An epoch that has moved on changes nothing.
  assert.equal(await set('postgres', 0), null);
  assert.equal((await state()).writer, 'convex');

  assert.equal(await set('handoff', 1), 2);
  assert.deepEqual(
    [(await state()).writer, (await state()).writerEpoch],
    ['handoff', 2],
  );
  // While nobody writes, a command is refused before it reaches Strava.
  const original = manual(7, 'Old name');
  strava.activities.set(7, original);
  await assert.rejects(seed(original));
  await failure(
    updateActivityThroughConvex(actor, { id: 7, name: 'New name' }, deps),
  );
  assert.deepEqual(strava.updates, []);

  assert.equal(await set('postgres', 2), 3);
  assert.equal((await state()).writer, 'postgres');
});

void test('the bridge gives an account a library in Convex once, and never reassigns it', async (t) => {
  const { convex } = await setup(t, 'postgres');
  const other = { ...actor, userId: 'newcomer', athleteId: 77 };
  const bridge = convexWriteBridge(other, (url, init) =>
    convex.fetch(new URL(String(url)).pathname, init),
  )!;
  assert.equal(await bridge.write({ kind: 'state' }), null);
  const assignment = {
    kind: 'provision',
    epoch: 'newcomer-epoch-0001',
    generation: 'newcomer-generation-1',
    catalogue: 'c'.repeat(64),
    matchingVersion: 'd'.repeat(64),
  };

  await bridge.write(assignment);

  const state = await bridge.write<Record<string, unknown>>({ kind: 'state' });
  assert.deepEqual(
    [state.backend, state.epoch, state.writer, state.revoked],
    ['convex', 'newcomer-epoch-0001', 'postgres', false],
  );
  // The same assignment again changes nothing; another epoch is refused,
  // even when the caller names the current one.
  await bridge.write(assignment);
  await assert.rejects(
    bridge.write({
      ...assignment,
      epoch: 'newcomer-epoch-0002',
      expectedEpoch: 'newcomer-epoch-0001',
    }),
  );
  assert.equal(
    (await bridge.write<{ epoch: string }>({ kind: 'state' })).epoch,
    'newcomer-epoch-0001',
  );
  assert.equal(
    (await convex.run((ctx) => ctx.db.query('owners').collect())).length,
    2,
  );
});

void test('the app erases an account in Convex through the bridge', async (t) => {
  const { convex, seed, state } = await setup(t, 'convex');
  await seed(manual(7, 'To be erased'));
  const bridge = convexWriteBridge(actor, (url, init) =>
    convex.fetch(new URL(String(url)).pathname, init),
  )!;

  assert.equal(await bridge.write({ kind: 'eraseOwner' }), true);

  assert.equal(
    (await bridge.write<{ revoked: boolean }>({ kind: 'state' })).revoked,
    true,
  );
  // One step removes this small library and then the owner itself.
  await convex.mutation(internal.erasure.step, {
    owner: (await convex.run((ctx) => ctx.db.query('owners').first()))!._id,
  });
  await convex.mutation(internal.erasure.step, {
    owner: (await convex.run((ctx) => ctx.db.query('owners').first()))!._id,
  });
  assert.equal((await state()).activities.length, 0);
  assert.equal(await bridge.write({ kind: 'state' }), null);
  // Asked again, for example after sign-in record deletion failed: nothing to do.
  assert.equal(await bridge.write({ kind: 'eraseOwner' }), false);
});

void test('share links of an account Convex writes for are made, shown and revoked in Convex', async (t) => {
  const { convex, seed } = await setup(t, 'convex');
  const fetcher: typeof fetch = (url, init) =>
    convex.fetch(new URL(String(url)).pathname, init);
  const writer: Actor = actor;
  await seed(
    manual(7, 'Shared ride', {
      description: 'must never be shared',
      private: false,
      average_heartrate: 150,
    }),
  );
  await seed(manual(8, 'Private ride', { private: true }));
  // Convex checks expiry against its own clock.
  let clock = Date.now();
  let accountRevoked = false;
  // The app holds no plaintext link token or duplicate activity for this account.
  const deps: ShareLinksServiceDeps = {
    isAthleteRevoked: async () => accountRevoked,
    now: () => new Date(clock),
    links: (owner) => convexShareLinks(owner, fetcher),
    view: (tokenHash) => convexShareView(tokenHash, fetcher),
  };
  const hour = 60 * 60_000;

  // An activity outside the library is refused as a whole.
  await assert.rejects(
    createShareLinkForActor(
      writer,
      { activityIds: [7, 999], expiresInMs: hour },
      deps,
    ),
    ForbiddenError,
  );

  const link = await createShareLinkForActor(
    writer,
    { activityIds: [7, 8], expiresInMs: 2 * hour },
    deps,
  );
  assert.deepEqual(link.activityIds, [7, 8]);
  assert.deepEqual(link.fields, { showRouteEnds: false });
  const listed = await listShareLinksForActor(writer, deps);
  assert.deepEqual(
    listed.map((item) => [item.id, item.status, item.activityCount]),
    [[link.id, 'active', 2]],
  );

  // The recipient sees the allow-list for the visible activity only.
  const shared = await getShareView(link.token, deps);
  assert.deepEqual(
    shared.activities.map((item) => item.id),
    ['7'],
  );
  assert.deepEqual(Object.keys(shared.activities[0]!).sort(), [
    'average_speed',
    'distance',
    'elevation_profile',
    'id',
    'moving_time',
    'name',
    'route_polyline',
    'sport_type',
    'start_date_local',
    'total_elevation_gain',
  ]);
  assert.equal(shared.activities[0]!.name, 'Shared ride');
  // The stored hash is of the token; the token itself opens nothing else.
  await assert.rejects(
    getShareView(`${link.token}x`, deps),
    ShareLinkUnavailableError,
  );

  // A revoked provider connection closes the link, as required by the share contract.
  accountRevoked = true;
  await assert.rejects(
    getShareView(link.token, deps),
    ShareLinkUnavailableError,
  );
  accountRevoked = false;

  // Another account can neither see nor revoke it.
  await assert.rejects(
    revokeShareLinkForActor(
      { ...writer, userId: 'someone-else' },
      link.id,
      deps,
    ),
  );
  await revokeShareLinkForActor(writer, link.id, deps);
  await assert.rejects(
    getShareView(link.token, deps),
    ShareLinkUnavailableError,
  );
  assert.equal(
    (await listShareLinksForActor(writer, deps))[0]!.status,
    'revoked',
  );
  await assert.rejects(
    revokeShareLinkForActor(writer, 'not-a-link', deps),
    ShareLinkNotFoundError,
  );

  // A link stops working when it expires. Convex reads its own clock, so
  // the link is made to expire by its stored time.
  const brief = await createShareLinkForActor(
    writer,
    { activityIds: [7], expiresInMs: hour },
    deps,
  );
  assert.equal((await getShareView(brief.token, deps)).activities.length, 1);
  await convex.run(async (ctx) => {
    for (const row of await ctx.db.query('shareLinks').collect())
      await ctx.db.patch('shareLinks', row._id, { expiresAt: Date.now() - 1 });
  });
  await assert.rejects(
    getShareView(brief.token, deps),
    ShareLinkUnavailableError,
  );
  clock += 1;
});

void test('a yearly stats link shows current totals without private activities, and nothing else', async (t) => {
  const { convex, seed } = await setup(t, 'convex');
  const fetcher: typeof fetch = (url, init) =>
    convex.fetch(new URL(String(url)).pathname, init);
  const ride = (id: number, day: string, overrides: object = {}) =>
    manual(id, 'Secret name', {
      sport_type: 'Ride',
      start_date: `${day}T08:00:00Z`,
      start_date_local: `${day}T09:00:00Z`,
      distance: 20_000,
      moving_time: 3600,
      total_elevation_gain: 300,
      private: false,
      ...overrides,
    });
  await seed(ride(1, '2025-06-01'));
  await seed(ride(2, '2025-06-02'));
  await seed(ride(3, '2025-06-03', { private: true }));
  // Never told whether it is private.
  await seed(ride(6, '2025-06-04', { private: undefined }));
  await seed(ride(4, '2024-06-03'));
  // New Year's Eve in UTC, but already the new year for the athlete.
  await seed(
    ride(5, '2024-12-31', { start_date_local: '2025-01-01T00:30:00Z' }),
  );

  /** The matching result of an activity: the regions its route visited. */
  const visited = (id: number, regions: string[]) =>
    convex.run(async (ctx) => {
      const row = (await ctx.db.query('activities').collect()).find(
        ({ key }) => Number(key) === id,
      )!;
      await ctx.db.patch('activities', row._id, {
        projection: {
          version: PROJECTION_VERSION,
          generation: row.generation,
          match: {
            catalogue: 'a'.repeat(64),
            value: {
              activityId: String(id),
              userId: scope.userId,
              status: 'complete',
              streamGeneration: null,
              streamRevision: '0',
              catalogueSnapshotId: null,
              matcherVersion: 'test',
              matchingVersion: 'b'.repeat(64),
              resultRevision: null,
              regions,
              places: [],
            },
          },
        },
      });
    });
  await visited(1, ['CH-GR', 'IT-32']);
  await visited(2, ['CH-VS']);
  // A private activity's country does not count either.
  await visited(3, ['FR-ARA']);

  let revokedAt: Date | null = null;
  let granted = 'activity:read_all';
  const deps: ShareRecapsDeps = {
    links: (owner) => convexShareLinks(owner, fetcher),
    view: (tokenHash) => convexRecapView(tokenHash, fetcher),
    startLibrary: async () => undefined,
    nameOf: async () => 'Sample Athlete',
    account: async () => ({ userId: actor.userId, revokedAt, scope: granted }),
  };
  const linkDeps: ShareLinksServiceDeps = {
    isAthleteRevoked: async () => false,
    links: (owner) => convexShareLinks(owner, fetcher),
    view: (tokenHash) => convexShareView(tokenHash, fetcher),
  };
  const input = {
    year: 2025,
    accountId: actor.userId,
    showName: false,
    expiresInMs: 3_600_000,
  };
  const link = await createRecapLinkForActor(actor, input, deps);
  const shared = await getSharedRecap(link.token, deps);
  assert.deepEqual(shared.stats, {
    year: 2025,
    complete: true,
    count: 3,
    distance: 60,
    elevation: 900,
    time: 3,
    active_days: 3,
    longest_streak: 2,
    countries: 2,
    sports: [{ sport: 'ride', percent: 100 }],
    months: [1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0],
  });
  assert.equal(shared.name, null);
  // The preview the athlete confirms is what the recipient gets.
  const own = await ownRecapForActor(actor, 2025, deps);
  assert.deepEqual(own.stats, shared.stats);
  assert.equal(own.name, 'Sample');
  assert.equal(own.reconnect, false);
  assert.equal(own.accountId, actor.userId);
  await assert.rejects(
    createRecapLinkForActor({ ...actor, userId: 'other' }, input, deps),
    RecapAccountChangedError,
  );

  // The bridge itself answers with totals only, before any page renders.
  const raw = await convex.run(async (ctx) =>
    ctx.db.query('shareLinks').collect(),
  );
  assert.deepEqual(raw[0]!.activities, []);
  const view = await convexRecapView(raw[0]!.tokenHash, fetcher);
  assert.deepEqual(Object.keys(view!).sort(), [
    'athleteId',
    'expiresAt',
    'showName',
    'stats',
  ]);
  sharedRecapStatsSchema.parse(view!.stats);

  assert.doesNotMatch(JSON.stringify(view), /CH|IT-32|FR/);

  // The two kinds of link do not open each other's page.
  await assert.rejects(
    getShareView(link.token, linkDeps),
    ShareLinkUnavailableError,
  );
  const activityLink = await createShareLinkForActor(
    actor,
    { activityIds: [1], expiresInMs: 3_600_000 },
    linkDeps,
  );
  await assert.rejects(
    getSharedRecap(activityLink.token, deps),
    ShareLinkUnavailableError,
  );

  // An activity made private afterwards drops out of the open link.
  await seed(ride(2, '2025-06-02', { private: true }), 2);
  assert.equal((await getSharedRecap(link.token, deps)).stats.count, 2);

  // The first name appears only when the athlete chose it.
  const named = await createRecapLinkForActor(
    actor,
    { ...input, showName: true },
    deps,
  );
  assert.equal((await getSharedRecap(named.token, deps)).name, 'Sample');

  // Without permission to read activities nothing can be confirmed.
  granted = 'read';
  assert.equal((await ownRecapForActor(actor, 2025, deps)).reconnect, true);
  await assert.rejects(
    getSharedRecap(link.token, deps),
    ShareLinkUnavailableError,
  );
  granted = 'activity:read_all';

  // Listed and revoked like any other link; withdrawn access closes all.
  const listed = await listShareLinksForActor(actor, linkDeps);
  assert.deepEqual(listed.find(({ id }) => id === link.id)?.recap, {
    year: 2025,
    showName: false,
  });
  await revokeShareLinkForActor(actor, link.id, linkDeps);
  await assert.rejects(
    getSharedRecap(link.token, deps),
    ShareLinkUnavailableError,
  );
  revokedAt = new Date();
  await assert.rejects(
    getSharedRecap(named.token, deps),
    ShareLinkUnavailableError,
  );
});

void test('a year with more activities than one read is added up in full', async (t) => {
  const { convex, seed } = await setup(t, 'convex');
  for (let id = 1; id <= 205; id++)
    await seed(
      manual(id, 'Walk', {
        start_date: '2025-06-01T08:00:00Z',
        start_date_local: '2025-06-01T08:00:00Z',
        private: false,
      }),
    );
  const links = convexShareLinks(actor, (url, init) =>
    convex.fetch(new URL(String(url)).pathname, init),
  );
  assert.equal((await links.recapStats(2025)).stats.count, 205);
});

void test('totals are marked unfinished until the activity list was read once', async (t) => {
  const { convex, seed } = await setup(t, 'convex');
  await seed(manual(1, 'Walk'));
  const links = convexShareLinks(actor, (url, init) =>
    convex.fetch(new URL(String(url)).pathname, init),
  );
  assert.equal((await links.recapStats(2025)).imported, true);
  await convex.run(async (ctx) => {
    const owner = (await ctx.db.query('owners').first())!;
    await ctx.db.insert('ingestionSweeps', {
      owner: owner._id,
      number: 1,
      phase: 'scanning',
      dueAt: 0,
      scanBefore: 0,
      page: 2,
      after: '',
      attempt: 0,
      claims: 1,
    });
  });
  assert.equal((await links.recapStats(2025)).imported, false);
});

void test('deauthorization durably revokes share links so re-sign-in cannot revive them (#481)', async (t) => {
  const { convex, seed } = await setup(t, 'convex');
  const fetcher: typeof fetch = (url, init) =>
    convex.fetch(new URL(String(url)).pathname, init);
  await seed(manual(7, 'Shared ride'));
  let accountRevoked = false;
  const deps: ShareLinksServiceDeps = {
    isAthleteRevoked: async () => accountRevoked,
    links: (owner) => convexShareLinks(owner, fetcher),
    view: (tokenHash) => convexShareView(tokenHash, fetcher),
  };
  const hour = 60 * 60_000;

  const first = await createShareLinkForActor(
    actor,
    { activityIds: [7], expiresInMs: hour },
    deps,
  );
  const second = await createShareLinkForActor(
    actor,
    { activityIds: [7], expiresInMs: hour },
    deps,
  );
  assert.equal((await getShareView(first.token, deps)).activities.length, 1);

  // Deauthorization marks the account revoked and durably revokes all shares.
  accountRevoked = true;
  assert.equal(await revokeAllSharesInConvex(actor, fetcher), 2);
  // Repeating the revocation is a no-op and preserves the original timestamps.
  assert.equal(await revokeAllSharesInConvex(actor, fetcher), 0);

  // Athlete re-signs in within the 30-day window (revokedAt cleared on account).
  accountRevoked = false;
  for (const link of [first, second]) {
    await assert.rejects(
      getShareView(link.token, deps),
      ShareLinkUnavailableError,
    );
  }
  assert.deepEqual(
    (await listShareLinksForActor(actor, deps)).map((item) => item.status),
    ['revoked', 'revoked'],
  );

  // A new link created after re-sign-in works normally.
  const fresh = await createShareLinkForActor(
    actor,
    { activityIds: [7], expiresInMs: hour },
    deps,
  );
  assert.equal((await getShareView(fresh.token, deps)).activities.length, 1);

  // Unknown owners (e.g. never provisioned a Convex library) are harmless.
  assert.equal(
    await revokeAllSharesInConvex({ userId: 'nobody', athleteId: 99 }, fetcher),
    0,
  );
});

void test('a new account can query native sync immediately after first discovery initializes its library', async (t) => {
  const { convex } = await setup(t, 'convex');
  const user = {
    id: 'first-native-owner',
    athlete_id: 43,
    writer: 'postgres',
    convexEpoch: null as string | null,
  };
  let recordedEpoch: string | null = null;
  const fetcher: typeof fetch = (url, init) =>
    convex.fetch(new URL(String(url)).pathname, init);
  const url = await convexLiveUrlFor(user, {
    authentication: 'bearer',
    environment: {
      ACTIVITYMAP_CONVEX_URL: 'https://example.convex.cloud',
      ACTIVITYMAP_AUTH_JWT_ISSUER: 'https://app.example.test',
    },
    start: (candidate) =>
      startLibrary(candidate, {
        writer: convexWriteBridge(candidate, fetcher)!,
        recordAssignment: async (id, assignment) => {
          assert.equal(id, user.id);
          recordedEpoch = assignment.convexEpoch;
        },
      }),
  });
  assert.equal(url, 'https://example.convex.cloud');
  assert(recordedEpoch);
  const owner = await convex.run((ctx) =>
    ctx.db
      .query('owners')
      .withIndex('by_user', (q) => q.eq('userId', user.id))
      .unique(),
  );
  assert.equal(owner?.writer, 'convex');
  assert.equal(owner?.epoch, recordedEpoch);
  const head = await convex
    .withIdentity({ subject: user.id, issuer: 'https://app.example.test' })
    .query(api.nativeSync.head, {});
  assert.equal(head.sequence, 0);
});
