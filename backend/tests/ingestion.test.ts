import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, mock } from 'node:test';

import polyline from '@mapbox/polyline';
import { convexTest } from 'convex-test';

import { createProviderGatewayHandler } from '../../src/app/api/internal/provider/v1/handler';
import { activityRegions } from '../../src/lib/place-library';
import {
  EMPTY_SET_DIGEST,
  LIVE_CATALOGUE,
  type PlaceRow,
  addToSetDigest,
  rowHash,
  tileOf,
} from '../../src/server/places/catalogue-rows';
import { createSyntheticCatalogue } from '../../src/server/places/catalogue.fixture';
import {
  catalogueIdentity,
  matchingVersion as versionFor,
} from '../../src/server/places/matching-version';
import { forgetRegionTiles } from '../../src/server/places/region-tiles';
import type {
  GatewayFailure,
  GatewayOperation,
} from '../../src/server/provider-gateway/contract';
import type { RawActivityStreams } from '../../src/server/strava/streams';
import { api, internal } from '../convex/_generated/api';
import {
  BACKFILL_SPREAD_MS,
  LEASE_MS,
  MAX_ATTEMPTS,
  isBackfill,
  requestMatch,
} from '../convex/ingestion';
import {
  ACTIVE_FOR_MS,
  CONFIRM_INTERVAL_MS,
  CONFIRM_LIMIT,
  EXPLICIT_REQUEST_COOLDOWN_MS,
  SWEEP_INTERVAL_MS,
} from '../convex/ingestionSweep';
import { isMatched } from '../convex/placeCounts';
import schema from '../convex/schema';
import { activitySource } from '../ingestion/provider';
import {
  stravaDetail as detail,
  stravaPhoto as photo,
  regionTile,
} from './fixtures';

/**
 * Convex ingestion end to end: provider events, the job model, the Node
 * worker, the real gateway client and route handler, and a stand-in for
 * Strava behind them.
 */

// Every test gets its own clock: a backend left over from an earlier test
// still has work scheduled days ahead, which must not run in a later one.
const startedAt = Date.now();

const modules = {
  './_generated/api.js': () => import('../convex/_generated/api.js'),
  './activityWrites.ts': () => import('../convex/activityWrites'),
  './catalogue.ts': () => import('../convex/catalogue'),
  './catalogueWorker.ts': () => import('../convex/catalogueWorker'),
  './erasure.ts': () => import('../convex/erasure'),
  './ingestion.ts': () => import('../convex/ingestion'),
  './ingestionSweep.ts': () => import('../convex/ingestionSweep'),
  './ingestionWorker.ts': () => import('../convex/ingestionWorker'),
  './livePlaces.ts': () => import('../convex/livePlaces'),
  './placeOverrides.ts': () => import('../convex/placeOverrides'),
  './placeOverridesActions.ts': () => import('../convex/placeOverridesActions'),
  './maintenance.ts': () => import('../convex/maintenance'),
  './owners.ts': () => import('../convex/owners'),
  './placeCounts.ts': () => import('../convex/placeCounts'),
  './places.ts': () => import('../convex/places'),
  './providerEvents.ts': () => import('../convex/providerEvents'),
  './recordingWorker.ts': () => import('../convex/recordingWorker'),
  './sync.ts': () => import('../convex/sync'),
  './library.ts': () => import('../convex/library'),
  './shares.ts': () => import('../convex/shares'),
  './authStore.ts': () => import('../convex/authStore'),
};

const actor = { userId: 'owner', athleteId: '42' };
const scope = { ...actor, epoch: 'test-owner-epoch-01' };
const secret = 'a'.repeat(64);
const streams: RawActivityStreams = {
  time: {
    data: [0, 1],
    original_size: 2,
    resolution: 'high',
    series_type: 'time',
  },
};

class Refused extends Error {
  constructor(readonly failure: GatewayFailure) {
    super(failure.kind);
  }
}

/** Strava as the gateway sees it, behind the real route handler. */
function fakeProvider() {
  const activities = new Map<string, ReturnType<typeof detail>>();
  const photos = new Map<string, ReturnType<typeof photo>[]>();
  const withoutStreams = new Set<string>();
  const recorded = new Map<string, RawActivityStreams>();
  let hidden = false;
  const reads: string[] = [];
  /** The reads that were marked as completing an account's history. */
  const backfills: string[] = [];
  /** Reads of the activity list, kept apart from reads of one activity. */
  const lists: string[] = [];
  const failures: { failure: GatewayFailure; kind?: string }[] = [];
  const provider = {
    reads,
    backfills,
    lists,
    set(activity: ReturnType<typeof detail>, withPhotos: string[] = []) {
      const id = String(activity.id);
      activities.set(id, {
        ...activity,
        total_photo_count: withPhotos.length,
      });
      photos.set(
        id,
        withPhotos.map((key) => photo(key, activity.id)),
      );
    },
    remove: (id: string) => activities.delete(id),
    /** Make the activity list come back empty until restored. */
    hide() {
      hidden = true;
      return { restore: () => (hidden = false) };
    },
    noStreams: (id: string) => withoutStreams.add(id),
    /** What the activity's streams read answers, instead of the default. */
    record: (id: string, payload: RawActivityStreams) =>
      recorded.set(id, payload),
    /** Answer the next read (of this kind, if given) with a failure. */
    fail: (failure: GatewayFailure, kind?: GatewayOperation['kind']) =>
      failures.push({ failure, kind }),
    /** Runs once, while the next read is under way: after the provider has
     * decided its answer and before the worker receives it. */
    during: null as null | (() => Promise<unknown>),
    /** The region tile service does not answer. */
    tilesFail: false,
  };
  const handler = createProviderGatewayHandler({
    config: () => ({ keys: { k1: secret } }),
    serves: async (userId) => userId === actor.userId,
    athleteFor: async () => 42,
    failureFor: (error) => (error instanceof Refused ? error.failure : null),
    read: async (_owner, operation: GatewayOperation, { backfill }) => {
      const id = 'id' in operation ? operation.id : '';
      if (operation.kind === 'activities') lists.push(`page ${operation.page}`);
      else reads.push(`${operation.kind} ${id}`);
      if (backfill) backfills.push(`${operation.kind} ${id}`);
      const answer = () => {
        const index = failures.findIndex(
          (entry) => !entry.kind || entry.kind === operation.kind,
        );
        if (index >= 0)
          throw new Refused(failures.splice(index, 1)[0]!.failure);
        if (operation.kind === 'activities') {
          if (hidden) return [];
          const before = (operation.before ?? Infinity) * 1000;
          const start = (operation.page - 1) * operation.perPage;
          return [...activities.values()]
            .filter((entry) => Date.parse(entry.start_date) < before)
            .slice(start, start + operation.perPage);
        }
        const activity = activities.get(id);
        if (!activity) throw new Refused({ kind: 'not_found' });
        switch (operation.kind) {
          case 'activity':
            return activity;
          case 'photos':
            return photos.get(id);
          case 'streams':
            if (withoutStreams.has(id))
              throw new Refused({ kind: 'not_found' });
            return recorded.get(id) ?? streams;
          default:
            throw new Error('Unexpected read');
        }
      };
      let outcome: { value: unknown } | { error: unknown };
      try {
        outcome = { value: answer() };
      } catch (error) {
        outcome = { error };
      }
      const hook = provider.during;
      provider.during = null;
      await hook?.();
      if ('error' in outcome) throw outcome.error;
      return outcome.value;
    },
  });
  mock.method(globalThis, 'fetch', (url: string | URL, init?: RequestInit) => {
    const tile = regionTile(url);
    if (!tile) return handler(new Request(url, init));
    return provider.tilesFail
      ? Promise.reject(new Error('Tile service unavailable'))
      : Promise.resolve(tile);
  });
  return provider;
}

beforeEach(() => {
  forgetRegionTiles();
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: startedAt });
  process.env.ACTIVITYMAP_APP_ORIGIN = 'https://app.test';
  process.env.ACTIVITYMAP_PROVIDER_GATEWAY_KEY_ID = 'k1';
  process.env.ACTIVITYMAP_PROVIDER_GATEWAY_SECRET = secret;
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
});

type Convex = ReturnType<typeof convexTest<typeof schema>>;

/** Run what is due now, and what that schedules for now. As in Convex, a
 * transaction starts later than the last one committed, so what it schedules
 * for "now" is due a millisecond ahead of a clock that stands still. */
async function settle(convex: Convex) {
  for (let i = 0; i < 20; i++) {
    mock.timers.tick(1);
    await convex.finishInProgressScheduledFunctions();
  }
  const jobs = await convex.run((ctx) =>
    ctx.db.system.query('_scheduled_functions').collect(),
  );
  assert(
    !jobs.some((job) => job.state.kind === 'failed'),
    'scheduled function failed',
  );
  await checkMatchCounts(convex);
}

/** A duration to the second: `settle` moves the clock by milliseconds. */
const seconds = (ms: number) => Math.round(ms / 1000) * 1000;

/** The stored match counts are what the library holds. */
async function checkMatchCounts(convex: Convex) {
  await convex.run(async (ctx) => {
    const activities = await ctx.db.query('activities').collect();
    for (const counts of await ctx.db.query('placeMatchCounts').collect()) {
      if (counts.rebuildAfter !== undefined) continue;
      const owner = await ctx.db.get('owners', counts.owner);
      // An erasure deletes the counts with the owner, not with each match.
      if (!owner || owner.revoked) continue;
      assert.equal(
        counts.matched,
        activities.filter(
          (row) => row.owner === owner._id && isMatched(owner, row),
        ).length,
        'match count',
      );
    }
  });
}

const matchCounts = (convex: Convex) =>
  convex.run((ctx) => ctx.db.query('placeMatchCounts').first());
const publicationRows = (convex: Convex) =>
  convex.run((ctx) => ctx.db.query('placePublications').collect());

async function advance(convex: Convex, ms: number) {
  mock.timers.tick(ms);
  await settle(convex);
}

/** The owner uses the app at this time: a sign-in, or a renewed session. */
async function visit(convex: Convex, at = Date.now()) {
  const updatedAt = new Date(at).toISOString();
  const renewed = await convex.mutation(internal.authStore.update, {
    model: 'session',
    where: [{ field: 'userId', value: actor.userId }],
    update: { updatedAt },
  });
  if (!renewed)
    await convex.mutation(internal.authStore.create, {
      model: 'session',
      data: { id: 's1', token: 't1', userId: actor.userId, updatedAt },
    });
}

/** An owner that reads from Convex and that Convex writes for, and who uses
 * the app all the time unless a test says otherwise. */
async function owner(
  matching = { catalogue: 'a'.repeat(64), matchingVersion: 'b'.repeat(64) },
) {
  const convex = convexTest(schema, modules);
  await visit(convex, Date.now() + 365 * 86_400_000);
  await convex.mutation(internal.owners.provision, {
    ...scope,
    backend: 'convex',
    generation: 'test-generation-01',
    ...matching,
  });
  await convex.mutation(internal.owners.setWriter, {
    ...actor,
    writer: 'convex',
    expectedEpoch: 0,
  });
  await settle(convex);
  return convex;
}

let delivery = 0;
function event(
  convex: Convex,
  activityId: string,
  aspect: 'create' | 'update' | 'delete' = 'create',
  id = `event-${++delivery}`,
) {
  return convex.mutation(internal.providerEvents.record, {
    scope,
    events: [{ event: id, activityId, aspect, eventTime: 1 }],
  });
}

/** One event after another, each brought to rest. convex-test cannot store
 * files from several actions at once, which concurrent recordings would. */
async function ingest(convex: Convex, ...ids: string[]) {
  for (const id of ids) {
    await event(convex, id);
    await settle(convex);
  }
}

const state = (convex: Convex) =>
  convex.run(async (ctx) => {
    const sweep = await ctx.db.query('ingestionSweeps').first();
    const [activities, photos, recordings, changes, jobs] = await Promise.all([
      ctx.db.query('activities').collect(),
      ctx.db.query('photos').collect(),
      ctx.db.query('recordings').collect(),
      ctx.db.query('changes').collect(),
      ctx.db.query('ingestionJobs').collect(),
    ]);
    return { activities, photos, recordings, changes, jobs, sweep };
  });

void test('an event brings in the activity, its photos and its recording', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Morning ride'), ['p1', 'p2']);

  await event(convex, '7');
  await settle(convex);

  const { activities, photos, recordings, changes, jobs } = await state(convex);
  assert.deepEqual(provider.reads, ['activity 7', 'photos 7', 'streams 7']);
  assert.equal(activities.length, 1);
  const [activity] = activities;
  assert.equal(activity!.dto?.name, 'Morning ride');
  assert.equal(activity!.dto?.athlete, '42');
  assert.equal(activity!.dto?.photos_state, 'current');
  assert.equal(activity!.dto?.geometry_state, 'detailed');
  assert.equal(activity!.sourceRevision, jobs[0]!.revision);
  assert.deepEqual(photos.map((row) => row.key).sort(), ['p1', 'p2']);
  assert.equal(recordings.length, 1);
  assert.equal(activity!.recording, recordings[0]!._id);
  assert.equal(recordings[0]!.revision, '1');
  assert.equal(activity!.projection?.streams?.state, 'current');
  assert.deepEqual(activity!.projection?.streams?.available_types, ['time']);
  // The owner's matching version is not the live catalogue's: no match.
  assert.equal(activity!.projection?.match, undefined);
  assert.deepEqual(
    changes.map((row) => `${row.entityType} ${row.operation} ${row.entityId}`),
    [
      'activity upsert 7',
      'photo upsert p1',
      'photo upsert p2',
      'activity upsert 7',
    ],
  );
  assert.equal(jobs.length, 1);
  assert.deepEqual(
    { status: jobs[0]!.status, lease: jobs[0]!.lease, dueAt: jobs[0]!.dueAt },
    { status: 'idle', lease: undefined, dueAt: undefined },
  );

  // A repeated delivery is one receipt and no further read.
  await event(convex, '7', 'create', `event-${delivery}`);
  await settle(convex);
  assert.equal(provider.reads.length, 3);
});

void test('an update reads the activity again and keeps a recording that still fits', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Morning ride'));
  await event(convex, '7');
  await settle(convex);
  const before = await state(convex);

  // A new title does not change what the samples were recorded from.
  provider.set(detail(7, 'Evening ride'));
  mock.timers.tick(1000);
  await event(convex, '7', 'update');
  await settle(convex);
  let after = await state(convex);
  assert.deepEqual(provider.reads, ['activity 7', 'streams 7', 'activity 7']);
  assert.equal(after.activities[0]!.dto?.name, 'Evening ride');
  assert.equal(after.activities[0]!.recording, before.recordings[0]!._id);
  assert(
    after.activities[0]!.sourceRevision > before.activities[0]!.sourceRevision,
  );

  // A new distance does: the recording is replaced, one revision on.
  provider.set(detail(7, 'Evening ride', { distance: 2000 }));
  mock.timers.tick(1000);
  await event(convex, '7', 'update');
  await settle(convex);
  after = await state(convex);
  assert.deepEqual(provider.reads.slice(3), ['activity 7', 'streams 7']);
  assert.equal(after.recordings.length, 1);
  assert.notEqual(after.recordings[0]!._id, before.recordings[0]!._id);
  assert.equal(after.recordings[0]!.revision, '2');
  assert.equal(after.activities[0]!.projection?.streams?.state, 'current');
});

void test('an activity the provider no longer has is deleted with its photos', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Morning ride'), ['p1']);
  await event(convex, '7');
  await settle(convex);

  provider.remove('7');
  mock.timers.tick(1000);
  await event(convex, '7', 'delete');
  await settle(convex);

  const { activities, photos, recordings, changes, jobs } = await state(convex);
  assert.equal(activities[0]!.deleted, true);
  assert.equal(activities[0]!.dto, undefined);
  assert.deepEqual([photos.length, recordings.length], [0, 0]);
  assert.equal(
    changes.at(-1)!.operation + ' ' + changes.at(-1)!.entityId,
    'delete 7',
  );
  assert.equal(jobs[0]!.status, 'idle');

  // An event for an activity that never existed here leaves a tombstone.
  await event(convex, '8', 'delete');
  await settle(convex);
  const tombstone = (await state(convex)).activities.find(
    (row) => row.key.endsWith('8') && row.deleted,
  );
  assert(tombstone);
});

void test('activities without samples get an empty recording, so nothing stays pending', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Typed in by hand', { manual: true }));
  provider.set(detail(8, 'No samples'));
  provider.noStreams('8');

  await ingest(convex, '7', '8');

  const { activities, recordings, jobs } = await state(convex);
  // The manual activity is never asked for samples.
  assert.deepEqual(provider.reads, ['activity 7', 'activity 8', 'streams 8']);
  assert.equal(activities.length, 2);
  assert.deepEqual(
    recordings.map((row) => row.manifest.counts),
    [{}, {}],
  );
  for (const activity of activities) {
    assert.equal(activity.projection?.streams?.state, 'current');
    assert.deepEqual(activity.projection?.streams?.available_types, []);
  }
  assert.deepEqual(
    jobs.map((job) => job.status),
    ['idle', 'idle'],
  );

  // The next event finds the recording and asks for nothing more.
  mock.timers.tick(1000);
  await ingest(convex, '8');
  assert.deepEqual(provider.reads.slice(3), ['activity 8']);
});

void test('an activity typed in by hand is stored although the provider leaves fields out', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  // What the provider does not send for such an activity is absent from
  // its answer, not null.
  const omitted = [
    'elev_high',
    'elev_low',
    'upload_id',
    'gear_id',
    'workout_type',
    'kilojoules',
    'average_watts',
    'device_watts',
    'max_watts',
    'weighted_average_watts',
    'hide_from_home',
    'calories',
  ];
  provider.set(
    detail(7, 'Rowing machine', {
      manual: true,
      sport_type: 'Rowing',
      start_latlng: [],
      end_latlng: [],
      map: { id: 'a7', resource_state: 3 },
      ...Object.fromEntries(omitted.map((field) => [field, undefined])),
    }),
  );

  await ingest(convex, '7');

  const { activities, recordings, jobs } = await state(convex);
  const dto = activities[0]!.dto as unknown as Record<string, unknown>;
  assert.equal(dto.manual, true);
  assert.deepEqual(
    [...omitted, 'map_polyline', 'map_summary_polyline'].map(
      (field) => dto[field],
    ),
    Array.from({ length: omitted.length + 2 }, () => null),
  );
  // Nothing to fetch for it: an empty recording, and the job is done.
  assert.equal(recordings.length, 1);
  assert.deepEqual(provider.reads, ['activity 7']);
  assert.deepEqual(
    jobs.map((job) => [job.status, job.error]),
    [['idle', undefined]],
  );
});

void test('a sport the app does not know is stored as the coarser one', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  const cases = [
    ['7', { sport_type: 'SkateNordicSki', type: 'NordicSki' }],
    ['8', { sport_type: 'MoonSki', type: 'NordicSki' }],
    ['9', { sport_type: 'MoonSki', type: 'MoonSki' }],
  ] as const;
  for (const [id, sport] of cases) {
    provider.set(detail(Number(id), 'Evening ski', sport));
    await ingest(convex, id);
  }
  const { activities } = await state(convex);
  assert.deepEqual(
    activities.map((row) => row.dto?.sport_type),
    ['SkateNordicSki', 'NordicSki', 'Workout'],
  );
});

void test('a rate limit waits for the time the gateway names and counts no attempt', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Morning ride'));
  provider.fail({ kind: 'rate_limited', retryAfterSeconds: 120 });

  await event(convex, '7');
  await settle(convex);
  let { activities, jobs } = await state(convex);
  assert.equal(activities.length, 0);
  assert.deepEqual(
    {
      status: jobs[0]!.status,
      error: jobs[0]!.error,
      attempt: jobs[0]!.attempt,
      lease: jobs[0]!.lease,
      wait: seconds(jobs[0]!.dueAt! - Date.now()),
    },
    {
      status: 'queued',
      error: 'rate_limited',
      attempt: 0,
      lease: undefined,
      wait: 120_000,
    },
  );

  // Another event in the meantime does not ask the provider sooner.
  await event(convex, '7', 'update');
  await advance(convex, 119_000);
  assert.equal(provider.reads.length, 1);

  await advance(convex, 1000);
  ({ activities, jobs } = await state(convex));
  assert.equal(activities[0]!.dto?.name, 'Morning ride');
  assert.equal(jobs[0]!.status, 'idle');
  assert.equal(jobs[0]!.error, undefined);

  // A limit that hits the samples keeps the activity and retries that phase.
  provider.set(detail(9, 'Second ride'));
  provider.fail({ kind: 'rate_limited', retryAfterSeconds: 60 }, 'streams');
  await event(convex, '9');
  await settle(convex);
  const second = async () =>
    (await state(convex)).jobs.find((job) => job.activity.endsWith('9'))!;
  assert.deepEqual(
    [(await second()).phase, (await second()).error, (await second()).attempt],
    ['recording', 'rate_limited', 0],
  );
  assert.equal((await state(convex)).activities.length, 2);
  const readsBefore = provider.reads.length;
  await advance(convex, 60_000);
  assert.equal((await second()).status, 'idle');
  assert.deepEqual(provider.reads.slice(readsBefore), ['streams 9']);
  assert.equal((await state(convex)).recordings.length, 2);
});

void test('rejected credentials block the job until the activity is asked for again', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Morning ride'));
  provider.fail({ kind: 'credentials_rejected' });

  await event(convex, '7');
  await settle(convex);
  await advance(convex, 24 * 60 * 60_000);
  let { jobs } = await state(convex);
  assert.deepEqual(
    [jobs[0]!.status, jobs[0]!.error, jobs[0]!.dueAt],
    ['blocked', 'credentials_rejected', undefined],
  );
  assert.equal(provider.reads.length, 1);

  await event(convex, '7', 'update');
  await settle(convex);
  ({ jobs } = await state(convex));
  assert.equal(jobs[0]!.status, 'idle');
  assert.equal((await state(convex)).activities.length, 1);
});

void test('a failing provider is retried with growing delays, then the job is given up', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Morning ride'));
  const down: GatewayFailure = {
    kind: 'upstream_error',
    status: 503,
    retryable: true,
  };
  for (let i = 0; i < MAX_ATTEMPTS; i++) provider.fail(down);

  await event(convex, '7');
  await settle(convex);
  let { jobs } = await state(convex);
  assert.deepEqual(
    [jobs[0]!.attempt, jobs[0]!.error, seconds(jobs[0]!.dueAt! - Date.now())],
    [1, 'upstream_error 503', 60_000],
  );
  await advance(convex, 60_000);
  ({ jobs } = await state(convex));
  assert.deepEqual(
    [jobs[0]!.attempt, seconds(jobs[0]!.dueAt! - Date.now())],
    [2, 120_000],
  );

  for (let i = 0; i < 12; i++) await advance(convex, 6 * 60 * 60_000);
  ({ jobs } = await state(convex));
  assert.deepEqual(
    [jobs[0]!.status, jobs[0]!.attempt, jobs[0]!.dueAt],
    ['failed', MAX_ATTEMPTS, undefined],
  );
  assert.equal(provider.reads.length, MAX_ATTEMPTS);
  assert.equal((await state(convex)).activities.length, 0);

  // A failure that no retry can change gives up at once.
  provider.set(detail(8, 'Other ride'));
  provider.fail({ kind: 'upstream_error', status: 400, retryable: false });
  await event(convex, '8');
  await settle(convex);
  const other = (await state(convex)).jobs.find((job) =>
    job.activity.endsWith('8'),
  )!;
  assert.deepEqual(
    [other.status, other.error, other.attempt],
    ['failed', 'upstream_error 400', 0],
  );

  // Asking for the activity again starts over.
  await event(convex, '7', 'update');
  await settle(convex);
  assert.equal((await state(convex)).activities[0]!.dto?.name, 'Morning ride');
});

void test('an activity of another athlete is never stored', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Not mine', { athlete: { id: 43 } }));

  await event(convex, '7');
  await settle(convex);
  await advance(convex, 24 * 60 * 60_000);

  const { activities, jobs } = await state(convex);
  assert.equal(activities.length, 0);
  assert.deepEqual(
    [jobs[0]!.status, jobs[0]!.error],
    ['failed', 'foreign_activity'],
  );
  assert.deepEqual(provider.reads, ['activity 7']);
});

void test('an event that arrives during a run makes the job run again', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'First name', { manual: true }));
  // The activity changes after the provider answered the first read.
  provider.during = async () => {
    provider.set(detail(7, 'Second name', { manual: true }));
    await event(convex, '7', 'update');
  };

  await event(convex, '7');
  await settle(convex);

  const { activities, jobs } = await state(convex);
  assert.deepEqual(provider.reads, ['activity 7', 'activity 7']);
  assert.equal(activities[0]!.dto?.name, 'Second name');
  assert.deepEqual(
    [jobs[0]!.status, jobs[0]!.requested, jobs[0]!.claims],
    ['idle', 2, 2],
  );
});

void test('a run that started before a handoff publishes nothing after it', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Morning ride'));
  provider.during = () =>
    convex.mutation(internal.owners.setWriter, {
      ...actor,
      writer: 'handoff',
      expectedEpoch: 1,
    });

  await event(convex, '7');
  await settle(convex);

  let { activities, jobs } = await state(convex);
  assert.deepEqual(provider.reads, ['activity 7']);
  assert.equal(activities.length, 0);
  assert.deepEqual(
    [jobs[0]!.status, jobs[0]!.error, jobs[0]!.lease, jobs[0]!.attempt],
    ['queued', 'fenced', undefined, 0],
  );

  // Nothing runs for the owner while another store writes, however long.
  await advance(convex, 24 * 60 * 60_000);
  await convex.mutation(internal.owners.setWriter, {
    ...actor,
    writer: 'postgres',
    expectedEpoch: 2,
  });
  await advance(convex, 24 * 60 * 60_000);
  assert.deepEqual(provider.reads, ['activity 7']);
  await assert.rejects(event(convex, '7', 'update'));

  // Convex writes again: the waiting job is scheduled and finishes.
  await convex.mutation(internal.owners.setWriter, {
    ...actor,
    writer: 'convex',
    expectedEpoch: 3,
  });
  await settle(convex);
  ({ activities, jobs } = await state(convex));
  assert.equal(activities[0]!.dto?.name, 'Morning ride');
  assert.equal(jobs[0]!.status, 'idle');

  // A run that is already scheduled when the owner is handed off is not
  // even started.
  const reads = provider.reads.length;
  await event(convex, '7', 'update');
  await convex.mutation(internal.owners.setWriter, {
    ...actor,
    writer: 'handoff',
    expectedEpoch: 4,
  });
  await advance(convex, 60 * 60_000);
  assert.equal(provider.reads.length, reads);
  assert.equal((await state(convex)).jobs[0]!.status, 'queued');
});

void test('a lost run is retried, and its late publication changes nothing', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Current name', { manual: true }));

  await event(convex, '7');
  // A worker takes the job and is never heard from in time.
  const { job } = await convex.run(async (ctx) => ({
    job: (await ctx.db.query('ingestionJobs').first())!._id,
  }));
  const lost = await convex.mutation(internal.ingestion.claim, { job });
  assert.equal(lost?.claim, 1);
  await settle(convex);
  assert.deepEqual(provider.reads, []);

  await advance(convex, LEASE_MS);
  let { jobs } = await state(convex);
  assert.deepEqual(
    [jobs[0]!.status, jobs[0]!.error, jobs[0]!.attempt, jobs[0]!.lease],
    ['queued', 'lease_expired', 1, undefined],
  );
  await advance(convex, 60_000);
  let { activities } = await state(convex);
  ({ jobs } = await state(convex));
  assert.equal(activities[0]!.dto?.name, 'Current name');
  assert.equal(jobs[0]!.status, 'idle');
  const revision = activities[0]!.sourceRevision;

  // The lost worker comes back with what it read long ago.
  const late = await convex.mutation(internal.ingestion.publishSource, {
    job,
    claim: lost!.claim,
    dto: { ...activities[0]!.dto!, name: 'Old name' },
    photos: [],
  });
  assert.equal(late, null);
  await convex.mutation(internal.ingestion.fail, {
    job,
    claim: lost!.claim,
    failure: { kind: 'permanent', reason: 'late' },
  });
  ({ activities, jobs } = await state(convex));
  assert.equal(activities[0]!.dto?.name, 'Current name');
  assert.equal(activities[0]!.sourceRevision, revision);
  assert.equal(jobs[0]!.status, 'idle');
});

void test('nothing is read or written without gateway settings', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Morning ride'));
  delete process.env.ACTIVITYMAP_PROVIDER_GATEWAY_SECRET;

  await event(convex, '7');
  await settle(convex);

  const { activities, jobs } = await state(convex);
  assert.deepEqual(provider.reads, []);
  assert.equal(activities.length, 0);
  assert.deepEqual(
    [jobs[0]!.status, jobs[0]!.attempt, jobs[0]!.error],
    ['queued', 1, 'The provider gateway is not configured'],
  );
});

const manual = (id: number, name: string) => detail(id, name, { manual: true });

void test('a sweep finds an activity, a change and a deletion that no event reported', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  // The first sweep ran when Convex became the writer, on an empty list.
  assert.deepEqual(provider.lists, ['page 1']);
  for (const activity of [
    manual(1, 'Unchanged'),
    manual(3, 'Old name'),
    manual(4, 'Goes away'),
  ]) {
    provider.set(activity);
    await ingest(convex, String(activity.id));
  }
  assert.equal(provider.reads.length, 3);

  provider.set(manual(2, 'Missed'));
  provider.set(manual(3, 'New name'));
  provider.remove('4');
  await advance(convex, SWEEP_INTERVAL_MS);

  let { activities, sweep } = await state(convex);
  assert.deepEqual(provider.lists.slice(1), ['page 1', 'page 2']);
  // The unchanged activity is not read again.
  assert.deepEqual(provider.reads.slice(3).sort(), [
    'activity 2',
    'activity 3',
    'activity 4',
  ]);
  assert.deepEqual(
    activities
      .map(
        (row) =>
          `${Number(row.key)} ${row.deleted ? 'deleted' : row.dto?.name}`,
      )
      .sort(),
    ['1 Unchanged', '2 Missed', '3 New name', '4 deleted'],
  );
  assert.deepEqual(
    [
      sweep!.phase,
      sweep!.number,
      sweep!.lease,
      seconds(sweep!.dueAt - Date.now()),
    ],
    ['idle', 2, undefined, SWEEP_INTERVAL_MS],
  );
  assert.equal(seconds(Date.now() - sweep!.listReadAt!), 0);

  // Nothing changed: the next sweep reads the list and nothing else.
  await advance(convex, SWEEP_INTERVAL_MS);
  assert.equal(provider.reads.length, 6);
  assert.equal(provider.lists.length, 5);

  // A later change is found by its fingerprint.
  provider.set(manual(1, 'Renamed'));
  await advance(convex, SWEEP_INTERVAL_MS);
  assert.deepEqual(provider.reads.slice(6), ['activity 1']);
  ({ activities, sweep } = await state(convex));
  assert.equal(
    activities.find((row) => Number(row.key) === 1)!.dto?.name,
    'Renamed',
  );
  assert.equal(sweep!.number, 4);
});

void test('the list counts as read when a scan reaches its end, not when one starts', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(manual(1, 'Ride'));
  const readAt = (await state(convex)).sweep!.listReadAt;
  assert.equal(seconds(Date.now() - readAt!), 0);

  provider.fail({ kind: 'upstream_error', status: 503, retryable: true });
  await advance(convex, SWEEP_INTERVAL_MS);
  let { sweep } = await state(convex);
  assert.deepEqual([sweep!.phase, sweep!.listReadAt], ['scanning', readAt]);

  await advance(convex, 60_000);
  ({ sweep } = await state(convex));
  assert.equal(seconds(Date.now() - sweep!.listReadAt!), 0);
});

void test('activities missing from the list are confirmed a bounded number at a time', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  const count = CONFIRM_LIMIT + 5;
  for (let id = 1; id <= count; id++) {
    provider.set(manual(id, `Ride ${id}`));
    await ingest(convex, String(id));
  }
  assert.equal(provider.reads.length, count);

  // The list comes back empty, although only some activities are gone.
  const gone = new Set([3, 22]);
  const hidden = provider.hide();
  for (const id of gone) provider.remove(String(id));
  await advance(convex, SWEEP_INTERVAL_MS);
  assert.equal(provider.reads.length, count + CONFIRM_LIMIT);
  assert.equal((await state(convex)).sweep!.phase, 'confirming');

  await advance(convex, CONFIRM_INTERVAL_MS - 1000);
  assert.equal(provider.reads.length, count + CONFIRM_LIMIT);
  await advance(convex, 1000);
  assert.equal(provider.reads.length, 2 * count);

  const { activities, sweep } = await state(convex);
  assert.equal(sweep!.phase, 'idle');
  // Only what the provider confirmed as gone is deleted.
  assert.deepEqual(
    activities
      .filter((row) => row.deleted)
      .map((row) => Number(row.key))
      .sort((a, b) => a - b),
    [...gone],
  );
  hidden.restore();
});

void test('a sweep waits out a rate limit and never trusts a list of another athlete', async () => {
  const provider = fakeProvider();
  provider.fail({ kind: 'rate_limited', retryAfterSeconds: 300 }, 'activities');
  const convex = await owner();
  let { sweep } = await state(convex);
  assert.deepEqual(
    [
      sweep!.phase,
      sweep!.error,
      sweep!.attempt,
      seconds(sweep!.dueAt - Date.now()),
    ],
    ['scanning', 'rate_limited', 0, 300_000],
  );
  await advance(convex, 300_000);
  ({ sweep } = await state(convex));
  assert.deepEqual([sweep!.phase, sweep!.error], ['idle', undefined]);

  provider.set(detail(7, 'Not mine', { athlete: { id: 43 }, manual: true }));
  await advance(convex, SWEEP_INTERVAL_MS);
  const after = await state(convex);
  assert.deepEqual(provider.reads, []);
  assert.equal(after.jobs.length, 0);
  assert.deepEqual(
    [after.sweep!.phase, after.sweep!.error, after.sweep!.attempt],
    ['scanning', 'foreign_activity', 1],
  );
});

void test('a sweep stops with its writer and goes on when Convex writes again', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(manual(7, 'Missed'));
  provider.during = () =>
    convex.mutation(internal.owners.setWriter, {
      ...actor,
      writer: 'handoff',
      expectedEpoch: 1,
    });

  await advance(convex, SWEEP_INTERVAL_MS);
  let { jobs, sweep } = await state(convex);
  // The page was read, but nothing was recorded from it.
  assert.deepEqual(provider.lists, ['page 1', 'page 1']);
  assert.equal(jobs.length, 0);
  assert.deepEqual(
    [sweep!.phase, sweep!.error, sweep!.lease, sweep!.page],
    ['scanning', 'fenced', undefined, 1],
  );
  await advance(convex, SWEEP_INTERVAL_MS);
  assert.equal(provider.lists.length, 2);

  await convex.mutation(internal.owners.setWriter, {
    ...actor,
    writer: 'convex',
    expectedEpoch: 2,
  });
  await settle(convex);
  ({ jobs, sweep } = await state(convex));
  assert.deepEqual(provider.reads, ['activity 7']);
  assert.equal(sweep!.phase, 'idle');
  assert.equal(jobs[0]!.status, 'idle');
});

void test('a lost sweep run is retried and its late page is ignored', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(manual(7, 'Missed'));
  const ownerId = (await state(convex)).sweep!.owner;
  mock.timers.tick(SWEEP_INTERVAL_MS);
  const lost = await convex.mutation(internal.ingestionSweep.claim, {
    owner: ownerId,
  });
  assert.equal(lost?.phase, 'scanning');
  await settle(convex);
  assert.equal(provider.lists.length, 1);

  await advance(convex, LEASE_MS);
  assert.equal((await state(convex)).sweep!.error, 'lease_expired');
  await advance(convex, 60_000);
  assert.equal((await state(convex)).sweep!.phase, 'idle');
  assert.deepEqual(provider.reads, ['activity 7']);

  const late = await convex.mutation(internal.ingestionSweep.applyPage, {
    owner: ownerId,
    claim: lost!.claim,
    page: 1,
    items: [],
  });
  assert.equal(late, null);
  assert.equal((await state(convex)).sweep!.phase, 'idle');
});

void test('old event receipts are removed', async () => {
  fakeProvider();
  const convex = await owner();
  await event(convex, '7');
  await advance(convex, 29 * 86_400_000);
  await event(convex, '8');
  await advance(convex, 2 * 86_400_000);

  assert.equal(
    await convex.mutation(internal.maintenance.expireProviderEvents, {}),
    1,
  );
  const left = await convex.run((ctx) =>
    ctx.db.query('providerEvents').collect(),
  );
  assert.deepEqual(
    left.map((row) => Number(row.activity)),
    [8],
  );
});

const peak: PlaceRow = {
  id: '11111111-1111-4111-8111-111111111111',
  displayName: 'Synthetic',
  kinds: ['peak'],
  subtypes: ['peak'],
  location: { longitude: 8.123456789, latitude: 46.987654321 },
  elevationM: 100,
};
const sampled = (data: unknown[]) => ({
  data,
  original_size: data.length,
  resolution: 'high',
  series_type: 'time',
});
/** A short track along a line of latitude through a point. */
const track = (latitude: number, longitude: number) =>
  ({
    latlng: sampled(
      [-0.0001, 0, 0.0001].map((dx) => [latitude, longitude + dx]),
    ),
    time: sampled([0, 10, 20]),
    distance: sampled([0, 10, 20]),
    altitude: sampled([100, 100, 100]),
  }) as RawActivityStreams;
const pastThePeak = track(peak.location.latitude, peak.location.longitude);

/** An owner on the live catalogue, whose first publication, with one peak,
 * matches can read once `complete` has run. */
async function matchingOwner() {
  const convex = await liveOwner();
  const { complete } = await beginLive(convex, [peak]);
  return {
    convex,
    identity: catalogueIdentity(liveVersion),
    version: liveVersion,
    complete,
  };
}

/** Put the library on an earlier matching recipe, which matched no places,
 * as a deployment that changes the recipe leaves it until it is adopted. */
async function outdateRecipe(convex: Convex) {
  const matchingVersion = versionFor(LIVE_CATALOGUE, 'an-earlier-recipe');
  const catalogue = catalogueIdentity(matchingVersion);
  await convex.run(async (ctx) => {
    for (const row of await ctx.db.query('owners').collect())
      await ctx.db.patch('owners', row._id, { catalogue, matchingVersion });
    for (const row of await ctx.db.query('activities').collect()) {
      const match = row.projection?.match;
      if (match)
        await ctx.db.patch('activities', row._id, {
          projection: {
            ...row.projection!,
            match: {
              ...match,
              catalogue,
              value: { ...match.value, matchingVersion, places: [] },
            },
          },
        });
    }
  });
  return { identity: catalogue, version: matchingVersion };
}

void test('a new recording is matched against the owner’s place catalogue', async () => {
  const provider = fakeProvider();
  const { convex, identity, version, complete } = await matchingOwner();
  await complete();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  provider.set(detail(8, 'Elsewhere'));
  provider.record('8', track(46.5, 8.5));

  await ingest(convex, '7', '8');

  let { activities, recordings, changes, jobs } = await state(convex);
  const matchOf = (id: number) =>
    activities.find((row) => Number(row.key) === id)!.projection?.match;
  assert.equal(matchOf(7)?.catalogue, identity);
  assert.deepEqual(
    [
      matchOf(7)!.value.status,
      matchOf(7)!.value.places.length,
      matchOf(7)!.value.matchingVersion,
      matchOf(7)!.value.streamRevision,
    ],
    ['complete', 1, version, '1'],
  );
  assert.equal(
    matchOf(7)!.value.streamGeneration,
    recordings.find(
      (row) =>
        row._id ===
        activities.find((activity) => Number(activity.key) === 7)!.recording,
    )!.generation,
  );
  assert.deepEqual(
    [matchOf(8)!.value.status, matchOf(8)!.value.places.length],
    ['complete', 0],
  );
  // Source, recording and match each tell clients once.
  assert.equal(changes.filter((row) => row.entityId === '7').length, 3);
  assert.deepEqual(
    jobs.map((job) => [job.status, job.phase]),
    [
      ['idle', 'source'],
      ['idle', 'source'],
    ],
  );

  // A new title keeps recording and match; nothing is matched again.
  const before = matchOf(7)!.value.resultRevision;
  provider.set(detail(7, 'Renamed'));
  mock.timers.tick(1000);
  await event(convex, '7', 'update');
  await settle(convex);
  ({ activities, recordings, changes, jobs } = await state(convex));
  assert.equal(matchOf(7)!.value.resultRevision, before);

  // A new recording is matched again, for its own revision.
  provider.set(detail(7, 'Renamed', { distance: 2000 }));
  provider.record('7', track(46.5, 8.5));
  mock.timers.tick(1000);
  await event(convex, '7', 'update');
  await settle(convex);
  ({ activities, recordings, changes, jobs } = await state(convex));
  assert.deepEqual(
    [
      matchOf(7)!.value.streamRevision,
      matchOf(7)!.value.places.length,
      matchOf(7)!.catalogue,
    ],
    ['2', 0, identity],
  );
});

/** The catalogue tiles recorded for each activity's match. */
async function placeTiles(convex: Convex) {
  const tiles = new Map<number, string[]>();
  for (const row of await convex.run((ctx) =>
    ctx.db.query('activityPlaceTiles').collect(),
  ))
    tiles.set(Number(row.activity), [
      ...(tiles.get(Number(row.activity)) ?? []),
      row.tile,
    ]);
  for (const list of tiles.values()) list.sort();
  return tiles;
}

void test('a match records the catalogue tiles it read, and they go with the match', async () => {
  const provider = fakeProvider();
  const { convex, complete } = await matchingOwner();
  await complete();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  provider.set(detail(8, 'Elsewhere'));
  provider.record('8', track(46.5, 8.5));
  await ingest(convex, '7', '8');

  // Each activity has the tiles of its own track, the peak's among them.
  let tiles = await placeTiles(convex);
  const peakTile = `${Math.floor((peak.location.longitude + 180) * 4)},${Math.floor((peak.location.latitude + 90) * 4)}`;
  const elsewhere = tiles.get(8)!;
  assert(tiles.get(7)!.includes(peakTile));
  assert(elsewhere.length > 0 && !elsewhere.includes(peakTile));

  // A new recording drops the tiles with the match until it is matched
  // again, which replaces them.
  let between: Map<number, string[]> | undefined;
  provider.during = async () => {
    // The activity has been read; the samples are next.
    provider.during = async () => {
      between = await placeTiles(convex);
    };
  };
  provider.set(detail(7, 'Past the peak', { distance: 2000 }));
  provider.record('7', track(46.5, 8.5));
  mock.timers.tick(1000);
  await event(convex, '7', 'update');
  await settle(convex);
  assert.equal(between!.get(7), undefined);
  tiles = await placeTiles(convex);
  assert.deepEqual(tiles.get(7), elsewhere);
  assert.deepEqual(tiles.get(8), elsewhere);

  // A deleted activity has none.
  provider.remove('7');
  mock.timers.tick(1000);
  await event(convex, '7', 'delete');
  await settle(convex);
  tiles = await placeTiles(convex);
  assert.deepEqual([...tiles.keys()], [8]);

  // Nor does an erased account.
  await convex.mutation(internal.erasure.start, actor);
  await settle(convex);
  assert.equal((await placeTiles(convex)).size, 0);
});

void test('matches are recounted for libraries from before the counts, while writes go on', async () => {
  const provider = fakeProvider();
  const { convex, complete } = await matchingOwner();
  await complete();
  for (const id of ['7', '8']) {
    provider.set(detail(Number(id), 'Past the peak'));
    provider.record(id, pastThePeak);
  }
  await ingest(convex, '7', '8');
  await convex.run(async (ctx) => {
    const row = (await ctx.db.query('placeMatchCounts').first())!;
    await ctx.db.delete('placeMatchCounts', row._id);
  });
  // Uncounted, not wrong, until the recount.
  provider.set(detail(9, 'Past the peak'));
  provider.record('9', pastThePeak);
  await ingest(convex, '9');
  assert.equal(await matchCounts(convex), null);

  await convex.mutation(internal.placeCounts.rebuild, {});
  // Deleted before the recount reaches it.
  provider.remove('9');
  await convex.mutation(internal.ingestion.apply, {
    scope,
    id: '9',
    dto: null,
  });
  assert.equal((await matchCounts(convex))!.matched, 0);
  await settle(convex);
  const { matched, rebuildAfter } = (await matchCounts(convex))!;
  assert.deepEqual([matched, rebuildAfter], [2, undefined]);
  // Repeating it changes nothing.
  await convex.mutation(internal.placeCounts.rebuild, {});
  await convex.mutation(internal.placeCounts.rebuild, {});
  await settle(convex);
  assert.equal((await matchCounts(convex))!.matched, 2);
});

void test('a match result that started at an older or the same catalogue revision is dropped', async () => {
  const provider = fakeProvider();
  const { convex, complete } = await matchingOwner();
  await complete();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  await ingest(convex, '7');
  const stored = async () =>
    (await state(convex)).activities[0]!.projection!.match!;
  const first = await stored();
  assert.equal(first.revision, 1);
  const tiles = (await placeTiles(convex)).get(7);
  const { activities, jobs } = await state(convex);
  const { resultRevision: _revision, ...result } = first.value;

  /** A worker's result for activity 7, as if it held the job's lease. */
  const publish = async (revision: number, tiles: string[]) => {
    const claim = jobs[0]!.claims + 1;
    await convex.run((ctx) =>
      ctx.db.patch('ingestionJobs', jobs[0]!._id, {
        claims: claim,
        lease: {
          claim,
          expiresAt: Date.now() + LEASE_MS,
          requested: jobs[0]!.requested,
        },
      }),
    );
    jobs[0]!.claims = claim;
    await convex.mutation(internal.ingestion.matched, {
      job: jobs[0]!._id,
      claim,
      recording: activities[0]!.recording!,
      result,
      revision,
      tiles,
    });
  };

  // The same revision changes nothing: not the match, not its tiles.
  await publish(1, ['1,1']);
  assert.equal(
    (await stored()).value.resultRevision,
    first.value.resultRevision,
  );
  assert.deepEqual((await placeTiles(convex)).get(7), tiles);

  // A newer one replaces both.
  await publish(2, ['1,1']);
  const second = await stored();
  assert.equal(second.revision, 2);
  assert.notEqual(second.value.resultRevision, first.value.resultRevision);
  assert.deepEqual((await placeTiles(convex)).get(7), ['1,1']);

  // An older one is dropped.
  await publish(1, ['2,2']);
  assert.deepEqual(await stored(), second);
  assert.deepEqual((await placeTiles(convex)).get(7), ['1,1']);

  // Tiles that no match can have read are refused.
  await assert.rejects(publish(3, ['x']), /Invalid match tiles/);
  await assert.rejects(
    publish(
      3,
      Array.from({ length: 257 }, (_, x) => `${x},0`),
    ),
    /Invalid match tiles/,
  );
});

void test('a new matching recipe moves every library to it and matches every recording again', async () => {
  const provider = fakeProvider();
  const { convex, identity, version, complete } = await matchingOwner();
  const adopt = () => convex.action(internal.catalogueWorker.adopt, {});
  await assert.rejects(adopt(), /No place catalogue has been published/);
  await complete();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  provider.set(detail(8, 'Elsewhere'));
  provider.record('8', track(46.5, 8.5));
  provider.set(detail(9, 'Typed in by hand', { manual: true }));
  provider.noStreams('9');
  await ingest(convex, '7', '8', '9');
  const reads = provider.reads.length;
  const matches = async () => {
    const { activities } = await state(convex);
    return new Map(
      activities.map((row) => [Number(row.key), row.projection?.match]),
    );
  };
  const earlier = await outdateRecipe(convex);
  const before = await matches();
  assert.equal(before.get(7)!.catalogue, earlier.identity);
  assert.deepEqual(before.get(7)!.value.places, []);

  const feed = async () =>
    (
      await convex.query(internal.sync.read, {
        ...scope,
        operation: { kind: 'head' },
      })
    ).sequence;
  const sequence = await feed();
  assert.deepEqual(await adopt(), { ...LIVE_CATALOGUE, libraries: 1 });
  const moved = await convex.run((ctx) => ctx.db.query('owners').first());
  assert.deepEqual(
    [moved!.catalogue, moved!.matchingVersion],
    [identity, version],
  );

  await settle(convex);
  const after = await matches();
  for (const [id, places] of [
    [7, [peak.id]],
    [8, []],
  ] as const) {
    const match = after.get(id)!;
    assert.equal(match.catalogue, identity);
    assert.equal(match.value.matchingVersion, version);
    assert.deepEqual(
      match.value.places.map((item) => item.id),
      places,
    );
  }
  assert.equal((await matchCounts(convex))!.matched, 3);
  // Clients are told; the provider is not asked for anything.
  assert((await feed()) > sequence);
  assert.equal(provider.reads.length, reads);
  const { jobs } = await state(convex);
  assert(jobs.every((job) => job.status === 'idle'));

  // Adopting again changes nothing.
  const settled = await feed();
  assert.equal((await adopt()).libraries, 0);
  await settle(convex);
  assert.equal(await feed(), settled);

  // An activity that arrives later is matched under the new recipe.
  provider.set(detail(10, 'Later'));
  provider.record('10', pastThePeak);
  await ingest(convex, '10');
  assert.deepEqual(
    (await matches()).get(10)!.value.places.map((item) => item.id),
    [peak.id],
  );
});

void test('a recipe change during a run is matched afterwards without another provider read', async () => {
  const provider = fakeProvider();
  const { convex, identity, complete } = await matchingOwner();
  await complete();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  await ingest(convex, '7');
  await outdateRecipe(convex);

  // An update is being read from the provider when the recipe changes
  // and the walk over the library reaches the activity.
  provider.set(detail(7, 'Renamed'));
  const reads = provider.reads.length;
  let marked: boolean | undefined;
  provider.during = async () => {
    await convex.action(internal.catalogueWorker.adopt, {});
    await convex.mutation(internal.catalogue.next, {
      scope,
      catalogue: identity,
      writer: 'convex',
    });
    marked = (await state(convex)).jobs[0]!.rematch;
  };
  mock.timers.tick(1000);
  await event(convex, '7', 'update');
  await settle(convex);

  assert.equal(marked, true);
  const { activities, jobs } = await state(convex);
  const match = activities[0]!.projection!.match!;
  assert.equal(activities[0]!.dto!.name, 'Renamed');
  assert.equal(match.catalogue, identity);
  assert.deepEqual(
    match.value.places.map((item) => item.id),
    [peak.id],
  );
  // The update's own read of the activity, and nothing for the rematch.
  assert.deepEqual(provider.reads.slice(reads), ['activity 7']);
  assert.deepEqual(
    jobs.map((job) => [job.status, job.phase, job.rematch, job.requested]),
    [['idle', 'source', undefined, 2]],
  );
});

const unavailable: GatewayFailure = {
  kind: 'upstream_error',
  status: 400,
  retryable: false,
};
const outcomes = async (convex: Convex) =>
  (await state(convex)).jobs.map((job) => [
    job.status,
    job.phase,
    job.error,
    job.failure,
  ]);
/** Adopt the deployed recipe for a library on an earlier one. */
async function adoptRecipe(convex: Convex) {
  await outdateRecipe(convex);
  await convex.action(internal.catalogueWorker.adopt, {});
}

void test('a match says nothing about a failed or blocked read, which stays on the job', async () => {
  const provider = fakeProvider();
  const { convex, identity, complete } = await matchingOwner();
  await complete();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  await ingest(convex, '7');

  for (const [failure, status, error] of [
    [unavailable, 'failed', 'upstream_error 400'],
    [{ kind: 'credentials_rejected' }, 'blocked', 'credentials_rejected'],
  ] as const) {
    provider.fail(failure);
    await event(convex, '7', 'update');
    await settle(convex);
    const ended = [[status, 'source', error, undefined]];
    assert.deepEqual(await outcomes(convex), ended);

    const reads = provider.reads.length;
    await adoptRecipe(convex);
    await settle(convex);
    const { activities } = await state(convex);
    assert.equal(
      activities[0]!.projection!.match!.catalogue,
      identity,
      'matched again',
    );
    assert.deepEqual(await outcomes(convex), ended);
    assert.equal(provider.reads.length, reads);
  }

  // The next read of the activity decides anew.
  await event(convex, '7', 'update');
  await settle(convex);
  assert.deepEqual(await outcomes(convex), [
    ['idle', 'source', undefined, undefined],
  ]);
});

void test('a read that fails while a match is owed is still failed after the match', async () => {
  const provider = fakeProvider();
  const { convex, identity, complete } = await matchingOwner();
  await complete();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  await ingest(convex, '7');

  await outdateRecipe(convex);
  provider.fail(unavailable);
  provider.during = async () => {
    await convex.action(internal.catalogueWorker.adopt, {});
    await convex.mutation(internal.catalogue.next, {
      scope,
      catalogue: identity,
      writer: 'convex',
    });
  };
  await event(convex, '7', 'update');
  await settle(convex);
  const { activities } = await state(convex);
  assert.equal(activities[0]!.projection!.match!.catalogue, identity);
  assert.deepEqual(await outcomes(convex), [
    ['failed', 'source', 'upstream_error 400', undefined],
  ]);
});

void test('a read given up after its retries while a match is owed is still failed after the match', async () => {
  const provider = fakeProvider();
  const { convex, identity, complete } = await matchingOwner();
  await complete();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  await ingest(convex, '7');

  await event(convex, '7', 'update');
  const job = (await state(convex)).jobs[0]!;
  await convex.run((ctx) =>
    ctx.db.patch('ingestionJobs', job._id, { attempt: MAX_ATTEMPTS - 1 }),
  );
  await outdateRecipe(convex);
  provider.fail({ ...unavailable, status: 503, retryable: true });
  provider.during = async () => {
    await convex.action(internal.catalogueWorker.adopt, {});
    await convex.mutation(internal.catalogue.next, {
      scope,
      catalogue: identity,
      writer: 'convex',
    });
  };
  await settle(convex);
  const after = (await state(convex)).jobs[0]!;
  assert.equal(
    (await state(convex)).activities[0]!.projection!.match!.catalogue,
    identity,
  );
  assert.deepEqual(
    [after.status, after.error, after.attempt],
    ['failed', 'upstream_error 503', MAX_ATTEMPTS],
  );
});

void test('an activity that is requested while its match runs drops the earlier failure', async () => {
  const provider = fakeProvider();
  const { convex, complete } = await matchingOwner();
  await complete();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  await ingest(convex, '7');
  provider.fail(unavailable);
  await event(convex, '7', 'update');
  await settle(convex);

  await adoptRecipe(convex);
  const job = (await state(convex)).jobs[0]!;
  await convex.mutation(internal.catalogue.next, {
    scope,
    catalogue: (await convex.run((ctx) => ctx.db.query('owners').first()))!
      .catalogue,
    writer: 'convex',
  });
  const step = await convex.mutation(internal.ingestion.claim, {
    job: job._id,
  });
  assert.equal(step?.phase, 'match');
  await event(convex, '7', 'update');
  const { claims, failure } = (await state(convex)).jobs[0]!;
  assert.equal(failure?.error, 'upstream_error 400');
  await convex.mutation(internal.ingestion.complete, {
    job: job._id,
    claim: claims,
  });
  await settle(convex);
  assert.deepEqual(await outcomes(convex), [
    ['idle', 'source', undefined, undefined],
  ]);
});

/** How many of the owner's activities a yearly stats link would count. */
const counted = async (convex: Convex) => {
  const { owner: id } = await convex.query(internal.shares.recapOwner, {
    scope,
  });
  const { rows } = await convex.query(internal.shares.recapRows, {
    owner: id,
    year: new Date(detail(7, '').start_date).getUTCFullYear(),
    cursor: null,
  });
  return rows.length;
};
const publicRide = (name = 'Morning ride') => ({
  ...detail(7, name),
  private: false,
});

void test('yearly stats leave out an activity whose latest visibility Strava did not confirm', async () => {
  const provider = fakeProvider();
  for (const refusal of [
    { kind: 'forbidden' },
    { kind: 'credentials_rejected' },
    // What Strava answers for a private activity without activity:read_all.
    { kind: 'upstream_error', status: 404, retryable: false },
    { kind: 'upstream_error', status: 503, retryable: true },
  ] satisfies GatewayFailure[]) {
    const convex = await owner();
    provider.set(publicRide());
    await ingest(convex, '7');
    assert.equal(await counted(convex), 1);

    // Made private: the stored copy still says public.
    provider.fail(refusal);
    await event(convex, '7', 'update');
    assert.equal(await counted(convex), 0, 'while the read is owed');
    await settle(convex);
    const [activity] = (await state(convex)).activities;
    assert.equal(activity!.dto?.private, false);
    assert.equal(await counted(convex), 0, refusal.kind);

    if (refusal.kind === 'upstream_error' && refusal.retryable) continue;
    // A match that runs afterwards says nothing about visibility.
    await convex.run((ctx) =>
      requestMatch(ctx, activity!.owner, activity!.key),
    );
    assert.equal((await state(convex)).jobs[0]!.phase, 'match');
    assert.equal(await counted(convex), 0, 'behind a match');
    await settle(convex);
    assert.equal(await counted(convex), 0, 'after the match');

    // Strava answers again.
    await ingest(convex, '7');
    assert.equal(await counted(convex), 1);
  }
});

void test('a recording that fails leaves the confirmed activity in yearly stats', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(publicRide());
  provider.fail(unavailable, 'streams');
  await event(convex, '7');
  await settle(convex);
  assert.deepEqual(await outcomes(convex), [
    ['failed', 'recording', 'upstream_error 400', undefined],
  ]);
  assert.equal(await counted(convex), 1);
});

void test('a change reported while the recording is read is not lost when that read fails', async () => {
  const provider = fakeProvider();
  for (const failure of [
    unavailable,
    { kind: 'upstream_error', status: 503, retryable: true },
    { kind: 'rate_limited', retryAfterSeconds: 60 },
  ] satisfies GatewayFailure[]) {
    // The new owner's first list read must not bring it in already.
    provider.remove('7');
    const convex = await owner();
    provider.set(publicRide());
    await event(convex, '7');
    const { jobs } = await state(convex);
    const step = await convex.mutation(internal.ingestion.claim, {
      job: jobs[0]!._id,
    });
    provider.fail(failure, 'streams');
    assert.equal(step?.phase, 'source');
    const claim = step!.claim;
    const next = await convex.mutation(internal.ingestion.publishSource, {
      job: jobs[0]!._id,
      claim,
      dto: activitySource(
        publicRide(),
        { id: '7', athleteId: '42' },
        { photosCurrent: true, observedAt: new Date() },
      ),
      photos: [],
    });
    assert.equal(next?.phase, 'recording');
    assert.equal(await counted(convex), 1);
    await event(convex, '7', 'update');
    assert.equal(await counted(convex), 0);
    await convex.mutation(internal.ingestion.fail, {
      job: jobs[0]!._id,
      claim,
      failure:
        failure.kind === 'rate_limited'
          ? failure
          : {
              kind: failure === unavailable ? 'permanent' : 'retry',
              reason: 'streams',
            },
    });
    const [job] = (await state(convex)).jobs;
    assert.deepEqual([job!.status, job!.phase], ['queued', 'source']);
    assert.equal(await counted(convex), 0);
  }
});

void test('yearly stats leave out an activity that Strava no longer lists', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(publicRide());
  await ingest(convex, '7');
  const patchSweep = (fields: object) =>
    convex.run(async (ctx) => {
      const sweep = (await ctx.db.query('ingestionSweeps').first())!;
      await ctx.db.patch('ingestionSweeps', sweep._id, fields);
    });
  const { sweep } = await state(convex);
  const scan = {
    number: sweep!.number + 1,
    scanBefore: Math.floor(Date.now() / 1000),
  };
  await patchSweep({ ...scan, phase: 'scanning' });
  assert.equal(await counted(convex), 1);
  await patchSweep({ phase: 'confirming' });
  assert.equal(await counted(convex), 0);
  // It began after the list was read, which therefore could not hold it.
  await patchSweep({ scanBefore: 0 });
  assert.equal(await counted(convex), 1);
});

void test('stats links close while Strava refuses the list, and connecting again resumes it', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(publicRide());
  await ingest(convex, '7');
  const tokenHash = 'A'.repeat(43);
  await convex.mutation(internal.shares.createRecap, {
    scope,
    tokenHash,
    expiresAt: Date.now() + 365 * 24 * 60 * 60_000,
    year: 2026,
    showName: false,
  });
  const link = () => convex.query(internal.shares.recapLink, { tokenHash });
  const denied = async () =>
    (await convex.query(internal.shares.recapOwner, { scope })).denied;
  const reconnect = () =>
    convex.mutation(internal.ingestionSweep.requestNow, {
      scope,
      reconnected: true,
    });
  assert.ok(await link());
  assert.equal(await reconnect(), false, 'nothing was refused');

  for (const kind of ['forbidden', 'credentials_rejected'] as const) {
    provider.fail({ kind }, 'activities');
    await convex.run(async (ctx) => {
      const sweep = (await ctx.db.query('ingestionSweeps').first())!;
      await ctx.db.patch('ingestionSweeps', sweep._id, { dueAt: Date.now() });
      await ctx.scheduler.runAfter(0, internal.ingestionWorker.sweep, {
        owner: sweep.owner,
      });
    });
    await settle(convex);
    assert.equal((await state(convex)).sweep?.error, kind);
    assert.equal(await denied(), true);
    assert.equal(await link(), null);

    assert.equal(await reconnect(), true);
    await settle(convex);
    assert.equal(await denied(), false);
    assert.ok(await link());
    assert.equal(await counted(convex), 1);
  }
});

void test('an operator can request one known activity again', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  const request = (id: string, userId = actor.userId) =>
    convex.mutation(internal.ingestion.request, { userId, id });
  provider.set(detail(7, 'Morning ride'));
  provider.fail(unavailable);
  await event(convex, '7');
  await settle(convex);
  assert.equal((await state(convex)).jobs[0]!.status, 'failed');

  const requested = await request('7');
  assert.equal(requested.status, 'queued');
  assert.equal(seconds(requested.dueAt! - Date.now()), 0);
  await settle(convex);
  assert.equal((await state(convex)).jobs[0]!.status, 'idle');
  assert.equal((await state(convex)).activities.length, 1);

  const reads = provider.reads.length;
  await assert.rejects(request('8'), /Unknown activity/);
  await assert.rejects(request('x'), /Invalid external activity/);
  await assert.rejects(request('7', 'nobody'), /does not ingest/);
  await settle(convex);
  assert.equal(provider.reads.length, reads);
});

void test('an adoption that a newer one overtook moves no library back', async () => {
  const convex = convexTest(schema, modules);
  const owners = 33;
  for (let index = 1; index <= owners; index++) {
    const who = { userId: `owner-${index}`, athleteId: String(100 + index) };
    await convex.mutation(internal.owners.provision, {
      ...who,
      epoch: `test-owner-epoch-${String(index).padStart(2, '0')}`,
      backend: 'convex',
      generation: 'test-generation-01',
      catalogue: 'a'.repeat(64),
      matchingVersion: 'b'.repeat(64),
    });
    await convex.mutation(internal.owners.setWriter, {
      ...who,
      writer: 'convex',
      expectedEpoch: 0,
    });
  }
  await settle(convex);
  const on = async () => {
    const rows = await convex.run((ctx) => ctx.db.query('owners').collect());
    return [...new Set(rows.map((row) => row.catalogue))];
  };
  const adopt = (
    target: { identity: string; version: string },
    cursor?: string,
  ) =>
    convex.mutation(internal.catalogue.adopt, {
      catalogue: target.identity,
      matchingVersion: target.version,
      cursor,
    });

  // The first adoption moves a page of owners and leaves the rest to a
  // continuation, which has not run when the next recipe is adopted.
  const recipe = (name: string) => {
    const version = versionFor(LIVE_CATALOGUE, name);
    return { identity: catalogueIdentity(version), version };
  };
  const first = recipe('first');
  assert.equal(await adopt(first), 32);
  const second = recipe('second');
  assert.equal(await adopt(second), 32);
  await settle(convex);
  assert.deepEqual(await on(), [second.identity]);

  // The first adoption's second page, arriving after all of that.
  const { continueCursor } = await convex.run((ctx) =>
    ctx.db.query('owners').paginate({ numItems: 32, cursor: null }),
  );
  assert.equal(await adopt(first, continueCursor), 0);
  await settle(convex);
  assert.deepEqual(await on(), [second.identity]);
});

const liveVersion = versionFor(LIVE_CATALOGUE);
let publications = 0;

/** Begin a publication of `places` as the whole live catalogue, under the
 * synthetic manifest of a new snapshot, and write its rows; `complete`
 * finishes it. */
async function beginLive(convex: Convex, places: PlaceRow[]) {
  const artifact = createSyntheticCatalogue({
    dataAsOf: new Date(Date.UTC(2026, 10, ++publications)).toISOString(),
  });
  const liveSnapshot = artifact.manifest.catalogue_snapshot_id;
  const metadata = await convex.run((ctx) =>
    ctx.storage.store(
      new Blob([
        JSON.stringify({
          manifest: artifact.manifest,
          coverage: artifact.coverage,
        }),
      ]),
    ),
  );
  let setDigest = EMPTY_SET_DIGEST;
  for (const place of places)
    setDigest = addToSetDigest(setDigest, await rowHash(place));
  const current = await convex.query(internal.livePlaces.state, {});
  const begun = await convex.mutation(internal.livePlaces.beginApply, {
    expectCurrent: current?.snapshotId ?? null,
    snapshotId: liveSnapshot,
    metadata,
    count: places.length,
    setDigest,
  });
  assert(begun.ok);
  const keys = new Set(places.map((place) => place.id));
  const deletes = (
    await convex.run((ctx) => ctx.db.query('livePlaces').collect())
  )
    .map((row) => row.key)
    .filter((key) => !keys.has(key));
  await convex.mutation(internal.livePlaces.applyBatch, {
    snapshotId: liveSnapshot,
    upserts: places,
    deletes,
    tiles: [],
  });
  const complete = async () => {
    const completed = await convex.mutation(internal.livePlaces.completeApply, {
      snapshotId: liveSnapshot,
    });
    assert(completed.ok);
    return completed.revision;
  };
  return { snapshotId: liveSnapshot, complete };
}

async function publishLive(convex: Convex, places: PlaceRow[]) {
  const publication = await beginLive(convex, places);
  return { ...publication, revision: await publication.complete() };
}

/** An owner on the live catalogue, as one provisioned after its first
 * publication. */
const liveOwner = () =>
  owner({
    catalogue: catalogueIdentity(liveVersion),
    matchingVersion: liveVersion,
  });

async function matches(convex: Convex) {
  const { activities } = await state(convex);
  return new Map(
    activities.map((row) => [Number(row.key), row.projection?.match]),
  );
}

const other: PlaceRow = {
  ...peak,
  id: '33333333-3333-4333-8333-333333333333',
  displayName: 'Other',
  location: { longitude: 8.5, latitude: 46.5 },
};

void test('an owner on an earlier recipe keeps its matches and gets no new ones until it is adopted', async () => {
  const provider = fakeProvider();
  const { convex, identity, version, complete } = await matchingOwner();
  await complete();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  await ingest(convex, '7');
  const earlier = await outdateRecipe(convex);

  // Neither a publication nor a new recording is matched under a recipe
  // that is no longer deployed.
  const renamed = { ...peak, id: '22222222-2222-4222-8222-222222222222' };
  const live = await publishLive(convex, [renamed]);
  await settle(convex);
  provider.set(detail(8, 'Same track'));
  provider.record('8', pastThePeak);
  await ingest(convex, '8');
  const kept = await matches(convex);
  assert.deepEqual(
    [kept.get(7)!.catalogue, kept.get(7)!.revision],
    [earlier.identity, 1],
  );
  assert.equal(kept.get(8), undefined);
  assert((await state(convex)).jobs.every((job) => job.status === 'idle'));
  const reads = provider.reads.length;

  // Adoption matches every recording, which also records its tiles.
  await convex.action(internal.catalogueWorker.adopt, {});
  await convex.run(async (ctx) => {
    for (const row of await ctx.db.query('activityPlaceTiles').collect())
      await ctx.db.delete('activityPlaceTiles', row._id);
  });
  await settle(convex);
  const after = await matches(convex);
  assert.equal(after.size, 2);
  for (const match of after.values())
    assert.deepEqual(
      [
        match!.catalogue,
        match!.revision,
        match!.value.matchingVersion,
        match!.value.catalogueSnapshotId,
        match!.value.places.map((place) => place.id),
      ],
      [identity, live.revision, version, live.snapshotId, [renamed.id]],
    );
  assert.deepEqual([...(await placeTiles(convex)).keys()].sort(), [7, 8]);
  assert.equal(provider.reads.length, reads);
});

void test('only activities in changed tiles are matched again, and their old matches stay until then', async () => {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [peak, other]);
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  provider.set(detail(8, 'Past the other'));
  provider.record(
    '8',
    track(other.location.latitude, other.location.longitude),
  );
  await ingest(convex, '7', '8');
  const before = await matches(convex);
  assert.deepEqual([before.get(7)!.revision, before.get(8)!.revision], [1, 1]);
  const claims = async () =>
    new Map(
      (await state(convex)).jobs.map((job) => [
        Number(job.activity),
        job.claims,
      ]),
    );
  const ran = await claims();
  const reads = provider.reads.length;

  // The peak is renamed: only its tile changes.
  const second = await beginLive(convex, [
    { ...peak, displayName: 'Renamed peak' },
    other,
  ]);
  const revision = await second.complete();
  // Until the walk has matched it again, the old match is what clients see.
  assert.deepEqual(await matches(convex), before);
  const published = (await publicationRows(convex)).at(-1)!;
  assert.deepEqual(
    [published.revision, published.tiles, published.tilesDone],
    [revision, 1, 0],
  );

  await settle(convex);
  await advance(convex, 2_000);
  const after = await matches(convex);
  assert.deepEqual(
    [
      after.get(7)!.revision,
      after.get(7)!.value.catalogueSnapshotId,
      after.get(7)!.value.places.map((place) => place.name),
    ],
    [revision, second.snapshotId, ['Renamed peak']],
  );
  assert.notEqual(
    after.get(7)!.value.resultRevision,
    before.get(7)!.value.resultRevision,
  );
  assert.deepEqual(after.get(8), before.get(8));
  const now = await claims();
  assert.deepEqual(
    [now.get(7)! - ran.get(7)!, now.get(8)! - ran.get(8)!],
    [1, 0],
  );
  assert.equal(provider.reads.length, reads);
  const counted = (await matchCounts(convex))!;
  assert.deepEqual(
    [counted.matched, counted.revision, counted.rematched],
    [2, revision, 1],
  );
  const walked = (await publicationRows(convex)).at(-1)!;
  assert.equal(walked.tilesDone, 1);
  assert(walked.walkedAt! >= walked.completedAt!);
  // The walk has consumed the revision's tiles.
  assert.deepEqual(
    await convex.run((ctx) => ctx.db.query('placeTileChanges').collect()),
    [],
  );
});

void test('an activity outside the coverage is matched as uncovered and still records its tiles', async () => {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [peak]);
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  // Far outside the synthetic coverage.
  provider.set(detail(9, 'Elsewhere entirely'));
  provider.record('9', track(35.1, 139.1));
  await ingest(convex, '7', '9');

  const found = await matches(convex);
  assert.deepEqual(
    [found.get(7)!.value.status, found.get(9)!.value.status],
    ['complete', 'uncovered'],
  );
  // Its tiles are the demand for a region that covers it, and what a later
  // coverage change there matches again.
  const far = `${Math.floor((139.1 + 180) * 4)},${Math.floor((35.1 + 90) * 4)}`;
  const tiles = await placeTiles(convex);
  assert.deepEqual(tiles.get(9), [far]);
  const demand = await convex.query(internal.livePlaces.demandTiles, {
    cursor: null,
  });
  assert.deepEqual(
    demand.page.find((entry) => entry.tile === far),
    { tile: far, activities: 1 },
  );
});

void test('a match that overlapped an apply is matched again', async () => {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [peak]);

  // Activity 7 is matched while the next publication's rows are written:
  // it reads them, at the revision current when it started.
  const second = await beginLive(convex, [
    { ...peak, displayName: 'Renamed peak' },
  ]);
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  await ingest(convex, '7');
  let match = (await matches(convex)).get(7)!;
  assert.deepEqual(
    [match.revision, match.value.places.map((place) => place.name)],
    [1, ['Renamed peak']],
  );
  const revision = await second.complete();
  await settle(convex);
  await advance(convex, 2_000);
  match = (await matches(convex)).get(7)!;
  assert.deepEqual(
    [match.revision, match.value.catalogueSnapshotId],
    [revision, second.snapshotId],
  );

  // A result that started before a publication completed, and arrives
  // after its walk passed, is matched again too.
  const third = await publishLive(convex, [
    { ...peak, displayName: 'Renamed peak' },
    other,
  ]);
  await settle(convex);
  const { jobs, activities } = await state(convex);
  const { resultRevision: _revision, ...result } = match.value;
  const claim = jobs[0]!.claims + 1;
  await convex.run((ctx) =>
    ctx.db.patch('ingestionJobs', jobs[0]!._id, {
      claims: claim,
      lease: {
        claim,
        expiresAt: Date.now() + LEASE_MS,
        requested: jobs[0]!.requested,
      },
    }),
  );
  await convex.mutation(internal.ingestion.matched, {
    job: jobs[0]!._id,
    claim,
    recording: activities[0]!.recording!,
    result,
    revision,
    tiles: [],
  });
  await settle(convex);
  match = (await matches(convex)).get(7)!;
  assert.equal(match.revision, third.revision);
});

void test('a match whose catalogue metadata a publication replaced meanwhile is retried', async () => {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [peak]);
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  await ingest(convex, '7');
  const { activities } = await state(convex);
  const row = activities[0]!;
  await convex.run(async (ctx) => {
    await ctx.db.patch('activities', row._id, {
      projection: { ...row.projection!, match: undefined },
    });
    const counts = (await ctx.db.query('placeMatchCounts').first())!;
    await ctx.db.patch('placeMatchCounts', counts._id, { matched: 0 });
  });

  // The worker has its step and reads the recording when the next
  // publication completes and deletes the metadata the step names.
  let next: Awaited<ReturnType<typeof publishLive>> | undefined;
  const read = Blob.prototype.arrayBuffer;
  mock.method(Blob.prototype, 'arrayBuffer', async function (this: Blob) {
    Blob.prototype.arrayBuffer = read;
    next = await publishLive(convex, [{ ...peak, displayName: 'Renamed' }]);
    return read.call(this);
  });
  await convex.run((ctx) => requestMatch(ctx, row.owner, row.key));
  await settle(convex);
  assert(next);
  let { jobs } = await state(convex);
  assert.deepEqual(
    [jobs[0]!.status, jobs[0]!.phase, jobs[0]!.error],
    ['queued', 'match', 'Catalogue metadata missing'],
  );
  assert.equal((await matches(convex)).get(7), undefined);

  // The retry reads the new publication.
  await advance(convex, 60_000);
  const match = (await matches(convex)).get(7)!;
  assert.deepEqual(
    [match.revision, match.value.places.map((place) => place.name)],
    [next.revision, ['Renamed']],
  );
  ({ jobs } = await state(convex));
  assert.equal(jobs[0]!.status, 'idle');
});

void test('the re-match walk continues within a tile, leaves pending tiles alone and is harmless twice', async () => {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [peak]);
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  await ingest(convex, '7');
  const { activities, jobs } = await state(convex);
  const tile = tileOf(peak.location);
  // More activities in the peak's tile than one step looks at, ahead of 7.
  await convex.run(async (ctx) => {
    for (let index = 0; index < 40; index++)
      await ctx.db.insert('activityPlaceTiles', {
        owner: activities[0]!.owner,
        activity: `000000000000000000000${String(index).padStart(2, '0')}`,
        tile,
      });
  });
  const walk = (revision: number) =>
    convex.mutation(internal.catalogue.rematchTiles, { revision });
  const left = (revision: number) =>
    convex.run(async (ctx) =>
      (
        await ctx.db
          .query('placeTileChanges')
          .withIndex('by_revision_tile', (q) => q.eq('revision', revision))
          .collect()
      ).map((row) => row.tile),
    );

  // A pending revision is not walked.
  const second = await beginLive(convex, [
    { ...peak, displayName: 'Renamed peak' },
  ]);
  assert.deepEqual(await walk(2), { done: true });
  assert.deepEqual(await left(2), [tile]);
  const revision = await second.complete();

  // A step looks at a page of the tile and keeps it; a second walk runs
  // alongside the one the completion started.
  assert.deepEqual(await walk(revision), { done: false });
  assert.deepEqual(await left(revision), [tile]);
  assert.equal((await state(convex)).jobs[0]!.claims, jobs[0]!.claims);
  await settle(convex);
  await advance(convex, 2_000);
  await advance(convex, 2_000);
  assert.deepEqual(await left(revision), []);
  const match = (await matches(convex)).get(7)!;
  assert.equal(match.revision, revision);
  const { tiles, tilesDone } = (await publicationRows(convex)).at(-1)!;
  assert.deepEqual([tiles, tilesDone], [1, 1]);
  assert.equal((await matchCounts(convex))!.rematched, 1);
  // Matched once, however many walks asked.
  assert.equal((await state(convex)).jobs[0]!.claims, jobs[0]!.claims + 1);

  // An owner Convex does not ingest for is skipped.
  await convex.mutation(internal.owners.setWriter, {
    ...actor,
    writer: 'handoff',
    expectedEpoch: 1,
  });
  await publishLive(convex, [{ ...peak, displayName: 'Again' }]);
  await settle(convex);
  await advance(convex, 2_000);
  assert.equal((await matches(convex)).get(7)!.revision, revision);
  assert.equal((await state(convex)).jobs[0]!.status, 'idle');
});

void test('a match is not published after a handoff or by a worker that lost the job', async () => {
  const provider = fakeProvider();
  const { convex, complete } = await matchingOwner();
  provider.set(detail(7, 'Past the peak'));
  provider.record('7', pastThePeak);
  // The first publication is not complete yet: recorded, but not matched.
  await event(convex, '7');
  await settle(convex);
  let { activities, recordings, jobs } = await state(convex);
  assert.equal(activities[0]!.projection?.match, undefined);
  assert.equal(jobs[0]!.status, 'idle');
  await complete();

  // A second activity on the same track gives a result to publish.
  provider.set(detail(9, 'Same track'));
  provider.record('9', pastThePeak);
  await event(convex, '9');
  await settle(convex);
  ({ activities, recordings, jobs } = await state(convex));
  const other = activities.find((row) => Number(row.key) === 9)!;
  const seven = activities.find((row) => Number(row.key) === 7)!;
  const recording = recordings.find((row) => row._id === seven.recording)!;
  const { resultRevision: _revision, ...value } =
    other.projection!.match!.value;
  const result = {
    ...value,
    activityId: '7',
    streamGeneration: recording.generation,
    streamRevision: recording.revision,
  };

  // A worker takes activity 7 as far as its match step.
  const job = jobs.find((row) => Number(row.activity) === 7)!._id;
  await event(convex, '7', 'update');
  const source = await convex.mutation(internal.ingestion.claim, { job });
  const step = await convex.mutation(internal.ingestion.publishSource, {
    job,
    claim: source!.claim,
    dto: seven.dto!,
    photos: [],
  });
  assert.equal(step?.phase, 'match');
  await settle(convex);

  // The owner is handed off before the worker publishes.
  await convex.mutation(internal.owners.setWriter, {
    ...actor,
    writer: 'handoff',
    expectedEpoch: 1,
  });
  const publish = () =>
    convex.mutation(internal.ingestion.matched, {
      job,
      claim: source!.claim,
      recording: recording._id,
      result,
      revision: 1,
      tiles: [],
    });
  await assert.rejects(publish(), /written by another store/);
  const unmatched = async () =>
    (await state(convex)).activities.find((row) => Number(row.key) === 7)!
      .projection?.match;
  assert.equal(await unmatched(), undefined);

  // Convex writes again; the lost run is recovered and the job matches.
  await convex.mutation(internal.owners.setWriter, {
    ...actor,
    writer: 'convex',
    expectedEpoch: 2,
  });
  await advance(convex, LEASE_MS);
  await advance(convex, 60_000);
  const matched = await unmatched();
  assert.equal(matched?.value.places.length, 1);

  // The first worker's result arrives late and changes nothing.
  await publish();
  assert.equal(
    (await unmatched())?.value.resultRevision,
    matched!.value.resultRevision,
  );
  assert.deepEqual(
    provider.reads.filter((read) => read.startsWith('streams')),
    ['streams 7', 'streams 9'],
  );
});

void test('erasing an account fences it at once and removes everything it had here', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(detail(7, 'Morning ride'), ['p1', 'p2']);
  provider.set(detail(8, 'Evening ride'));
  await ingest(convex, '7', '8');
  await convex.mutation(internal.shares.create, {
    scope,
    tokenHash: 'h'.repeat(43),
    expiresAt: Date.now() + 60 * 60_000,
    fields: { showRouteEnds: false },
    activityIds: ['7'],
  });
  // Another account, which must not be touched.
  const other = {
    userId: 'other',
    athleteId: '43',
    epoch: 'other-owner-epoch-01',
  };
  await convex.mutation(internal.owners.provision, {
    ...other,
    backend: 'convex',
    generation: 'other-generation-01',
    catalogue: 'a'.repeat(64),
    matchingVersion: 'b'.repeat(64),
  });
  const counts = () =>
    convex.run(async (ctx) => {
      const tables = [
        'owners',
        'ownerHeads',
        'ownerStats',
        'placeMatchCounts',
        'ownerEpochs',
        'activities',
        'recordings',
        'photos',
        'photoSets',
        'changes',
        'ingestionJobs',
        'ingestionSweeps',
        'providerEvents',
        'shareLinks',
      ] as const;
      const result: Record<string, number> = {
        files: (await ctx.db.system.query('_storage').collect()).length,
      };
      for (const table of tables)
        result[table] = (await ctx.db.query(table).collect()).length;
      return result;
    });
  const before = await counts();
  assert.deepEqual(
    [before.activities, before.recordings, before.files, before.photos],
    [2, 2, 2, 2],
  );
  assert.deepEqual([before.owners, before.shareLinks], [2, 1]);

  // An unknown user has nothing to erase; the wrong athlete is refused.
  assert.equal(
    await convex.mutation(internal.erasure.start, {
      userId: 'nobody',
      athleteId: '1',
    }),
    false,
  );
  await assert.rejects(
    convex.mutation(internal.erasure.start, { ...actor, athleteId: '43' }),
  );
  assert.deepEqual(await counts(), before);

  assert.equal(await convex.mutation(internal.erasure.start, actor), true);
  // Before a single document is deleted, nothing works for the account.
  await assert.rejects(event(convex, '7', 'update'));
  await assert.rejects(
    convex.mutation(internal.ingestion.apply, {
      scope,
      id: '7',
      dto: null,
    }),
  );
  const reads = provider.reads.length;

  await settle(convex);
  await advance(convex, 7 * 24 * 60 * 60_000);

  const after = await counts();
  assert.deepEqual(after, {
    ...Object.fromEntries(Object.keys(before).map((table) => [table, 0])),
    owners: 1,
    ownerHeads: 1,
    ownerStats: 1,
    placeMatchCounts: 1,
    ownerEpochs: 1,
  });
  assert.equal(
    await convex.query(internal.erasure.status, { userId: actor.userId }),
    null,
  );
  assert.deepEqual(
    await convex.query(internal.erasure.status, { userId: 'other' }),
    { revoked: false },
  );
  // No job or sweep of the erased account asked the provider for anything.
  assert.equal(provider.reads.length, reads);

  // The same person can start again from nothing.
  await convex.mutation(internal.owners.provision, {
    ...scope,
    epoch: 'test-owner-epoch-02',
    backend: 'convex',
    generation: 'test-generation-02',
    catalogue: 'a'.repeat(64),
    matchingVersion: 'b'.repeat(64),
  });
  assert.equal((await counts()).owners, 2);
});

void test('a sweep finishes activities that were copied incomplete, a bounded number at a time', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  const count = CONFIRM_LIMIT + 2;
  for (let id = 1; id <= count; id++) {
    provider.set(manual(id, `Ride ${id}`));
    await ingest(convex, String(id));
  }
  // As the mirror copies an activity Postgres had only as a list entry:
  // never read in full.
  await convex.run(async (ctx) => {
    for (const row of await ctx.db.query('activities').collect())
      await ctx.db.patch('activities', row._id, {
        dto: { ...row.dto!, geometry_state: 'summary' },
      });
  });
  const summaryOnly = async () =>
    (await state(convex)).activities.filter(
      (row) => row.dto?.geometry_state !== 'detailed',
    ).length;
  assert.equal(await summaryOnly(), count);
  const before = provider.reads.length;

  // The list agrees with what is stored, so the scan asks for nothing; the
  // walk that follows asks for the incomplete ones.
  await advance(convex, SWEEP_INTERVAL_MS);
  assert.equal(provider.reads.length - before, CONFIRM_LIMIT);
  assert.equal((await state(convex)).sweep!.phase, 'confirming');
  assert.equal(await summaryOnly(), 2);
  await advance(convex, CONFIRM_INTERVAL_MS);
  assert.equal(provider.reads.length - before, count);
  assert.equal(await summaryOnly(), 0);

  const status = (await convex.query(internal.sync.read, {
    ...scope,
    operation: { kind: 'statusSummary' },
  })) as {
    counts: Record<string, number>;
    active: boolean;
    sweep: { phase: string } | null;
  };
  assert.deepEqual(
    [
      status.counts.total,
      status.counts.runnable,
      status.counts.withoutData,
      status.active,
      status.sweep?.phase,
    ],
    [count, 0, count, true, 'idle'],
  );

  // Complete now: the next sweep reads the list and nothing else.
  await advance(convex, SWEEP_INTERVAL_MS);
  assert.equal(provider.reads.length - before, count);
});

void test('the import command starts the sweep now, but not twice in a row', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(manual(7, 'Missed'));
  // The first sweep finished at the handoff; the next is days away.
  assert.equal(provider.lists.length, 1);
  const now = () =>
    convex.mutation(internal.ingestionSweep.requestNow, { scope });

  // Right after a sweep there is nothing new to find.
  assert.equal(await now(), false);
  await advance(convex, 10 * 60_000);
  assert.equal(provider.lists.length, 1);

  // Settings may ask only an hour after the last sweep; the first fetch
  // after sign-up only five minutes after.
  const explicit = () =>
    convex.mutation(internal.ingestionSweep.requestNow, {
      scope,
      explicit: true,
    });
  assert.equal(await explicit(), false);
  assert.notEqual(
    (
      await convex.query(internal.ingestionSweep.status, {
        userId: scope.userId,
      })
    )?.requestableAt,
    null,
  );
  await advance(convex, EXPLICIT_REQUEST_COOLDOWN_MS);
  assert.equal(
    (
      await convex.query(internal.ingestionSweep.status, {
        userId: scope.userId,
      })
    )?.requestableAt,
    null,
  );
  assert.equal(await explicit(), true);
  assert.equal(await explicit(), false);
  await settle(convex);
  assert.equal(provider.lists.length, 3);
  await advance(convex, 10 * 60_000);

  assert.equal(await now(), true);
  // Asked again before it has run: one sweep, not two.
  assert.equal(await now(), false);
  await settle(convex);
  assert.deepEqual(provider.reads, ['activity 7']);
  assert.equal(provider.lists.length, 5);
  assert.equal((await state(convex)).sweep!.phase, 'idle');

  // Not for an owner another store writes.
  await convex.mutation(internal.owners.setWriter, {
    ...actor,
    writer: 'handoff',
    expectedEpoch: 1,
  });
  await assert.rejects(now());
});

void test('a new library appears from the list at once and is completed newest first, a bounded number at a time', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  // The account's whole history at the provider; nothing here yet.
  const count = CONFIRM_LIMIT + 5;
  for (let id = 1; id <= count; id++) provider.set(manual(id, `Ride ${id}`));
  await advance(convex, 10 * 60_000);
  assert.equal(
    await convex.mutation(internal.ingestionSweep.requestNow, { scope }),
    true,
  );
  await settle(convex);

  let { activities, changes, sweep } = await state(convex);
  // Every activity is in the library after the scan, from the list alone.
  assert.equal(activities.length, count);
  assert.equal(
    changes.filter((row) => row.entityType === 'activity').length >= count,
    true,
  );
  // Only the newest were read in full so far.
  const read = provider.reads.map((entry) => Number(entry.split(' ')[1]));
  assert.equal(read.length, CONFIRM_LIMIT);
  assert.deepEqual(
    [...read].sort((a, b) => b - a),
    Array.from({ length: CONFIRM_LIMIT }, (_, index) => count - index),
  );
  const summaryOnly = () =>
    activities
      .filter((row) => row.dto?.geometry_state === 'summary')
      .map((row) => Number(row.key))
      .sort((a, b) => a - b);
  assert.deepEqual(summaryOnly(), [1, 2, 3, 4, 5]);
  assert.equal(sweep!.phase, 'confirming');
  assert.equal(
    activities.find((row) => Number(row.key) === 1)!.dto?.name,
    'Ride 1',
  );

  await advance(convex, CONFIRM_INTERVAL_MS);
  ({ activities, changes, sweep } = await state(convex));
  assert.equal(provider.reads.length, count);
  assert.deepEqual(summaryOnly(), []);
  assert.equal(sweep!.phase, 'idle');
});

/** An account whose whole history is at the provider, after the first walk;
 * the budget refuses the first `refused` reads for four hours. */
/** Let the walk that asks for missing matches finish, which pauses between
 * its steps (`catalogue.next`). */
async function finishWalk(convex: Convex) {
  const under = () =>
    convex.run(
      async (ctx) =>
        (await ctx.db.query('ownerHeads').first())!.catalogueAfter !==
        undefined,
    );
  for (let i = 0; i < 50 && (await under()); i++) await advance(convex, 2_000);
  assert.equal(await under(), false);
}

async function newLibrary(count: number, refused = 0) {
  const provider = fakeProvider();
  const convex = await owner();
  for (let id = 1; id <= count; id++) provider.set(manual(id, `Ride ${id}`));
  await advance(convex, 10 * 60_000);
  for (let i = 0; i < refused; i++)
    provider.fail(
      { kind: 'rate_limited', retryAfterSeconds: 4 * 3600 },
      'activity',
    );
  await convex.mutation(internal.ingestionSweep.requestNow, { scope });
  await settle(convex);
  await finishWalk(convex);
  return { provider, convex };
}

void test('only the history is read as a backfill, not what an event asks for', async () => {
  const { provider, convex } = await newLibrary(3);
  assert.deepEqual([...provider.backfills].sort(), [
    'activity 1',
    'activity 2',
    'activity 3',
  ]);
  provider.set(manual(9, 'New ride'));
  await ingest(convex, '9', '2');
  assert.equal(provider.reads.length, 5);
  assert.equal(provider.backfills.length, 3);
});

void test('no more history is asked for while the last of it waits for the budget', async () => {
  const { provider, convex } = await newLibrary(
    CONFIRM_LIMIT + 5,
    CONFIRM_LIMIT,
  );
  assert.equal(provider.reads.length, CONFIRM_LIMIT);
  await advance(convex, CONFIRM_INTERVAL_MS);
  await advance(convex, CONFIRM_INTERVAL_MS);
  assert.equal(provider.reads.length, CONFIRM_LIMIT);
  const { jobs, sweep } = await state(convex);
  assert.equal(
    jobs.filter((job) => job.status === 'queued').length,
    CONFIRM_LIMIT,
  );
  assert.equal(sweep!.phase, 'confirming');
  // They come back spread out after the wait, not all at once.
  const due = jobs.flatMap((job) => job.dueAt ?? []);
  assert(new Set(due).size > CONFIRM_LIMIT / 2);
  const end = startedAt + 10 * 60_000 + 4 * 3600_000;
  assert(due.every((at) => at >= end && at <= end + BACKFILL_SPREAD_MS));

  await advance(convex, Math.max(...due) - Date.now());
  await advance(convex, CONFIRM_INTERVAL_MS);
  const after = await state(convex);
  assert.equal(after.sweep!.phase, 'idle');
  assert(
    after.activities.every((row) => row.dto?.geometry_state === 'detailed'),
  );
});

void test('an event lifts the wait of a backfill, also of one under way', async () => {
  const { provider, convex } = await newLibrary(2, 2);
  assert.equal(provider.reads.length, 2);
  await ingest(convex, '1');
  assert.deepEqual(provider.reads.slice(2), ['activity 1']);
  assert.equal(provider.backfills.length, 2);

  // Activity 2 is refused just as an event for it arrives.
  await convex.run(async (ctx) => {
    for (const job of await ctx.db.query('ingestionJobs').collect())
      if (job.status === 'queued')
        await ctx.db.patch('ingestionJobs', job._id, { dueAt: Date.now() });
  });
  const waiting = (await state(convex)).jobs.find(
    (job) => job.status === 'queued',
  )!;
  provider.fail({ kind: 'rate_limited', retryAfterSeconds: 4 * 3600 });
  provider.during = () => event(convex, '2', 'update');
  await convex.run((ctx) =>
    ctx.scheduler.runAfter(0, internal.ingestionWorker.run, {
      job: waiting._id,
    }),
  );
  await settle(convex);
  assert.deepEqual(provider.reads.slice(3), ['activity 2', 'activity 2']);
  assert.equal(provider.backfills.length, 3);
  assert((await state(convex)).jobs.every((job) => job.status === 'idle'));
});

void test('the history of an owner who does not come back is completed only when they do', async () => {
  const count = 2 * CONFIRM_LIMIT + 5;
  const { provider, convex } = await newLibrary(count);
  assert.equal(provider.reads.length, CONFIRM_LIMIT);
  await visit(convex);
  await settle(convex);

  // Within the days after the visit the import goes on; after them it stops.
  await advance(convex, CONFIRM_INTERVAL_MS);
  assert.equal(provider.reads.length, 2 * CONFIRM_LIMIT);
  await visit(convex, Date.now() - ACTIVE_FOR_MS);
  await advance(convex, CONFIRM_INTERVAL_MS);
  assert.equal(provider.reads.length, 2 * CONFIRM_LIMIT);
  let { sweep } = await state(convex);
  assert.deepEqual([sweep!.phase, sweep!.detailsPaused], ['idle', true]);

  // The next sweeps keep the list up to date: a new activity and a deleted
  // one are noticed, and the history stays as it is.
  provider.remove('1');
  await ingest(convex, '1');
  const before = provider.reads.length;
  provider.set(manual(99, 'New ride'));
  await ingest(convex, '99');
  assert.equal(provider.reads.length, before + 1);
  provider.remove('2');
  await advance(convex, SWEEP_INTERVAL_MS);
  assert.deepEqual(provider.reads.slice(before + 1), ['activity 2']);
  ({ sweep } = await state(convex));
  assert.deepEqual([sweep!.phase, sweep!.detailsPaused], ['idle', true]);

  // Back again: the rest follows at once, without reading the list again.
  const lists = provider.lists.length;
  await visit(convex);
  await settle(convex);
  assert.equal(provider.lists.length, lists);
  const after = await state(convex);
  assert.deepEqual(
    [after.sweep!.phase, after.sweep!.detailsPaused],
    ['idle', undefined],
  );
  assert(
    after.activities.every(
      (row) => row.deleted || row.dto?.geometry_state === 'detailed',
    ),
  );
  // Another visit has nothing to resume.
  const reads = provider.reads.length;
  await visit(convex);
  await settle(convex);
  assert.equal(provider.reads.length, reads);
});

void test('an owner who returns in the middle of a walk gets what it had left out', async () => {
  const { provider, convex } = await newLibrary(3);
  await convex.run(async (ctx) => {
    for (const row of await ctx.db.query('activities').collect())
      await ctx.db.patch('activities', row._id, {
        dto: { ...row.dto!, geometry_state: 'summary' },
      });
    const sweep = await ctx.db.query('ingestionSweeps').first();
    // As after a first page without details; the next is due in an hour.
    await ctx.db.patch('ingestionSweeps', sweep!._id, {
      phase: 'confirming',
      after: '00000000000000000002',
      dueAt: Date.now() + CONFIRM_INTERVAL_MS,
      detailsPaused: true,
    });
    await ctx.scheduler.runAfter(
      CONFIRM_INTERVAL_MS,
      internal.ingestionWorker.sweep,
      { owner: sweep!.owner },
    );
  });
  const before = provider.reads.length;
  await visit(convex);
  await settle(convex);
  assert.equal(provider.reads.length, before);
  await advance(convex, CONFIRM_INTERVAL_MS);
  assert.equal(provider.reads.length, before + 3);
});

/** An activity whose summary line passes a place. The few points of the line
 * are further apart than the matcher trusts in a recording. */
const lined = (id: number, name: string, place = peak) => {
  const { latitude, longitude } = place.location;
  return detail(id, name, {
    map: {
      id: `a${id}`,
      polyline: null,
      summary_polyline: polyline.encode([
        [latitude, longitude - 0.01],
        [latitude, longitude + 0.01],
      ]),
    },
  });
};
const placesOf = (
  match: Awaited<ReturnType<typeof matches>> extends Map<number, infer Match>
    ? Match
    : never,
) => match?.value.places.map((place) => place.name);

/** A library known only from the provider's list: nobody uses the app, so
 * no details are read. */
async function listedLibrary(...ids: number[]) {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [peak, other]);
  await visit(convex, Date.now() - ACTIVE_FOR_MS);
  for (const id of ids) {
    provider.set(lined(id, `Ride ${id}`));
    provider.record(String(id), pastThePeak);
  }
  await advance(convex, 10 * 60_000);
  await convex.mutation(internal.ingestionSweep.requestNow, { scope });
  await settle(convex);
  await finishWalk(convex);
  return { provider, convex };
}

void test('an activity known only from the list gets its places from the summary line', async () => {
  const { provider, convex } = await listedLibrary(1, 2);
  assert.deepEqual(provider.reads, []);
  const found = await matches(convex);
  for (const id of [1, 2]) {
    const { value, revision } = found.get(id)!;
    assert.deepEqual(
      [value.status, value.streamGeneration, value.streamRevision, revision],
      ['complete', null, '0', 1],
    );
    assert.deepEqual(placesOf(found.get(id)), ['Synthetic']);
    // The line has no distances to place the visit on a profile.
    assert.deepEqual(value.places[0]!.visits, [{ distanceM: null }]);
  }
  assert.deepEqual([...(await placeTiles(convex)).keys()].sort(), [1, 2]);

  // A changed catalogue matches the line again, still without a read.
  await publishLive(convex, [{ ...peak, displayName: 'Renamed' }, other]);
  await settle(convex);
  await advance(convex, 2_000);
  assert.deepEqual(placesOf((await matches(convex)).get(1)), ['Renamed']);
  assert.deepEqual(provider.reads, []);
});

void test('the recording replaces the places of the summary line by itself', async () => {
  const { provider, convex } = await listedLibrary(1);
  assert.deepEqual(placesOf((await matches(convex)).get(1)), ['Synthetic']);
  // The recording shows that the ride went elsewhere.
  provider.record(
    '1',
    track(other.location.latitude, other.location.longitude),
  );
  // The details arrive, but the samples are refused at first: the places of
  // the line stay meanwhile.
  provider.fail({ kind: 'rate_limited', retryAfterSeconds: 60 }, 'streams');
  await ingest(convex, '1');
  let { activities } = await state(convex);
  assert.equal(activities[0]!.dto!.geometry_state, 'detailed');
  assert.equal(activities[0]!.recording, undefined);
  assert.deepEqual(placesOf(activities[0]!.projection?.match), ['Synthetic']);

  await advance(convex, 60_000);
  ({ activities } = await state(convex));
  const { recording, projection } = activities[0]!;
  assert(recording);
  assert.deepEqual(placesOf(projection?.match), ['Other']);
  assert.equal(
    projection!.match!.value.streamGeneration,
    projection!.streams!.generation,
  );
});

void test('a changed summary line drops the places found along the old one', async () => {
  const { provider, convex } = await listedLibrary(1);
  provider.set(lined(1, 'Ride 1', other));
  provider.fail({ kind: 'rate_limited', retryAfterSeconds: 60 }, 'streams');
  await ingest(convex, '1');
  assert.equal((await matches(convex)).get(1), undefined);
  assert.deepEqual([...(await placeTiles(convex)).keys()], []);
});

void test('a waiting match of a summary line does not keep the details from being asked for', async () => {
  const count = CONFIRM_LIMIT;
  const { convex } = await listedLibrary(
    ...Array.from({ length: count }, (_, index) => index + 1),
  );
  // Matches wait for all of them, as after a changed catalogue, when the
  // owner returns. They were asked for as history before.
  await convex.run(async (ctx) => {
    for (const job of await ctx.db.query('ingestionJobs').collect())
      await ctx.db.patch('ingestionJobs', job._id, {
        status: 'queued',
        phase: 'match',
        rematch: true,
        backfill: true,
        dueAt: Date.now() + 60_000,
      });
  });
  await visit(convex);
  await settle(convex);
  const { jobs } = await state(convex);
  assert.equal(jobs.length, count);
  assert(jobs.every((job) => job.phase === 'source' && job.backfill));
});

void test('jobs queued before backfills were marked are recognized', () => {
  // Asked for by a sweep's walk, by an event, and seen unchanged in a scan.
  assert.equal(isBackfill({ seen: 1 }), true);
  assert.equal(isBackfill({}), false);
  assert.equal(isBackfill({ seen: 1, summary: 'f' }), false);
  assert.equal(isBackfill({ seen: 1, backfill: false }), false);
});

void test('an explicit import retries a repaired gateway configuration without waiting for its backoff', async () => {
  const provider = fakeProvider();
  const convex = await owner();
  provider.set(manual(7, 'Waiting for configuration'));
  await convex.run(async (ctx) => {
    const sweep = await ctx.db.query('ingestionSweeps').first();
    await ctx.db.patch('ingestionSweeps', sweep!._id, {
      phase: 'scanning',
      page: 1,
      error: 'The provider gateway is not configured',
      attempt: 10,
      dueAt: Date.now() + 6 * 60 * 60_000,
    });
  });
  assert.equal(
    await convex.mutation(internal.ingestionSweep.requestNow, { scope }),
    true,
  );
  assert.equal(
    await convex.mutation(internal.ingestionSweep.requestNow, { scope }),
    false,
  );
  await settle(convex);
  assert.equal((await state(convex)).activities.length, 1);
});

void test('an explicit import never bypasses provider rate limits or rejected credentials', async () => {
  fakeProvider();
  const convex = await owner();
  for (const error of ['rate_limited', 'credentials_rejected']) {
    const dueAt = Date.now() + 60_000;
    await convex.run(async (ctx) => {
      const sweep = await ctx.db.query('ingestionSweeps').first();
      await ctx.db.patch('ingestionSweeps', sweep!._id, {
        phase: 'scanning',
        page: 1,
        error,
        dueAt,
      });
    });
    assert.equal(
      await convex.mutation(internal.ingestionSweep.requestNow, { scope }),
      false,
    );
    assert.equal((await state(convex)).sweep!.dueAt, dueAt);
  }
});

/** In Vaduz, on the way over the Rhine to Switzerland. */
const vaduz: PlaceRow = {
  ...peak,
  displayName: 'Vaduz',
  location: { longitude: 9.5215, latitude: 47.141 },
};
const overTheRhine = () => {
  const { latitude, longitude } = vaduz.location;
  const points = Array.from({ length: 61 }, (_, i) => [
    latitude,
    longitude - i * 0.001,
  ]);
  const distances = points.map((_, i) => i * 75);
  return {
    latlng: sampled(points),
    time: sampled(points.map((_, i) => i * 10)),
    distance: sampled(distances),
    altitude: sampled(points.map(() => 100)),
  } as RawActivityStreams;
};
const regionsOf = (
  match: NonNullable<Awaited<ReturnType<typeof matches>>> extends Map<
    number,
    infer Match
  >
    ? Match
    : never,
) => ({
  route: match?.value.regions,
  places: match?.value.places.map((place) => place.regions),
  known: match?.boundaries !== undefined,
});

void test('a match tells the regions of the route and of its places', async () => {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [vaduz]);
  provider.set(detail(1, 'Over the Rhine'));
  provider.record('1', overTheRhine());
  // The same track in a virtual world says nothing about where its owner was.
  provider.set(detail(2, 'Virtual', { sport_type: 'VirtualRide' }));
  provider.record('2', overTheRhine());
  // Without a visited place the route still has its regions.
  provider.set(detail(3, 'Elsewhere'));
  provider.record('3', track(47.2, 9.45));
  await ingest(convex, '1', '2', '3');
  const found = await matches(convex);
  assert.deepEqual(regionsOf(found.get(1)), {
    route: ['LI', 'CH-SG'],
    places: [['LI']],
    known: true,
  });
  // It passes Vaduz, which lies in Liechtenstein, but its owner did not go.
  assert.deepEqual(regionsOf(found.get(2)), {
    route: [],
    places: [['LI']],
    known: true,
  });
  const visited = (id: number, sport_type: 'Ride' | 'VirtualRide') =>
    activityRegions({ sport_type, placeMatches: found.get(id)!.value });
  assert.deepEqual(visited(2, 'VirtualRide'), []);
  assert.deepEqual(visited(1, 'Ride'), ['LI', 'CH-SG']);
  assert.deepEqual(regionsOf(found.get(3)), {
    route: ['CH-SG'],
    places: [],
    known: true,
  });
});

void test('places do not wait for the boundaries, and get their regions later', async () => {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [vaduz]);
  provider.set(detail(1, 'Over the Rhine'));
  provider.record('1', overTheRhine());
  provider.tilesFail = true;
  await ingest(convex, '1');
  assert.deepEqual(regionsOf((await matches(convex)).get(1)), {
    route: undefined,
    places: [undefined],
    known: false,
  });
  const before = await state(convex);

  // Another failure changes nothing and tells clients nothing.
  await convex.mutation(internal.catalogue.fillMissing, {});
  await settle(convex);
  assert.equal((await state(convex)).changes.length, before.changes.length);

  provider.tilesFail = false;
  const reads = provider.reads.length;
  await convex.mutation(internal.catalogue.fillMissing, {});
  await settle(convex);
  assert.deepEqual(regionsOf((await matches(convex)).get(1)), {
    route: ['LI', 'CH-SG'],
    places: [['LI']],
    known: true,
  });
  const after = await state(convex);
  assert.equal(after.changes.length, before.changes.length + 1);
  // Not a match of a newer catalogue, and no read of the provider.
  assert.equal((await matchCounts(convex))!.rematched, 0);
  assert.equal(provider.reads.length, reads);

  // Nothing is left to fill in.
  await convex.mutation(internal.catalogue.fillMissing, {});
  await settle(convex);
  assert.equal((await state(convex)).changes.length, after.changes.length);
});

void test('a place added before there were boundaries gets its regions with the match', async () => {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [vaduz]);
  provider.set(detail(1, 'Nearby'));
  provider.record('1', track(47.2, 9.45));
  provider.tilesFail = true;
  await ingest(convex, '1');
  await convex.run(async (ctx) => {
    const row = (await ctx.db.query('activities').first())!;
    await ctx.db.insert('activityPlaceOverrides', {
      owner: row.owner,
      activity: row.key,
      placeId: vaduz.id,
      action: 'add',
      updatedAt: 1,
    });
  });
  provider.tilesFail = false;
  await convex.mutation(internal.catalogue.fillMissing, {});
  await settle(convex);
  assert.deepEqual(regionsOf((await matches(convex)).get(1)), {
    route: ['CH-SG'],
    places: [['LI']],
    known: true,
  });
});

const asOwner = (convex: Awaited<ReturnType<typeof liveOwner>>) =>
  convex.withIdentity({
    subject: scope.userId,
    issuer: 'https://test.invalid',
  });

void test('a place added while the boundaries cannot be read gets its regions later', async () => {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [vaduz]);
  provider.set(detail(1, 'Nearby'));
  provider.record('1', track(47.2, 9.45));
  provider.set(detail(2, 'Not read yet'));
  await ingest(convex, '1', '2');
  // Without a recording and a summary line there is nothing to match.
  await convex.run(async (ctx) => {
    const row = (await ctx.db.query('activities').collect()).find(
      ({ dto }) => dto?.id === '2',
    )!;
    await ctx.db.patch('activities', row._id, {
      recording: undefined,
      projection: { ...row.projection!, streams: undefined, match: undefined },
    });
  });
  await convex.mutation(internal.placeCounts.rebuild, {});
  await settle(convex);
  assert.equal(regionsOf((await matches(convex)).get(1)).known, true);

  forgetRegionTiles();
  provider.tilesFail = true;
  for (const activityId of ['1', '2'])
    await asOwner(convex).action(api.placeOverridesActions.add, {
      activityId,
      placeId: vaduz.id,
    });
  const added = (
    route: string[] | undefined,
    regions: string[] | undefined,
  ) => ({
    route,
    places: [regions],
    known: regions !== undefined,
  });
  let found = await matches(convex);
  assert.deepEqual(regionsOf(found.get(1)), added(['CH-SG'], undefined));
  assert.deepEqual(regionsOf(found.get(2)), added(undefined, undefined));

  // Still failing: still owed.
  await convex.mutation(internal.catalogue.fillMissing, {});
  await settle(convex);
  assert.equal(regionsOf((await matches(convex)).get(2)).known, false);

  provider.tilesFail = false;
  await convex.mutation(internal.catalogue.fillMissing, {});
  await settle(convex);
  found = await matches(convex);
  assert.deepEqual(regionsOf(found.get(1)), added(['CH-SG'], ['LI']));
  assert.deepEqual(regionsOf(found.get(2)), added(undefined, ['LI']));

  // Nothing is left to fill in.
  const { changes } = await state(convex);
  await convex.mutation(internal.catalogue.fillMissing, {});
  await settle(convex);
  assert.equal((await state(convex)).changes.length, changes.length);
});

void test('an added place that the catalogue moves gets the regions of its new location', async () => {
  const provider = fakeProvider();
  const convex = await liveOwner();
  await publishLive(convex, [vaduz]);
  provider.set(detail(1, 'Nearby'));
  provider.record('1', track(47.2, 9.45));
  await ingest(convex, '1');
  await asOwner(convex).action(api.placeOverridesActions.add, {
    activityId: '1',
    placeId: vaduz.id,
  });
  assert.deepEqual(regionsOf((await matches(convex)).get(1)).places, [['LI']]);

  const location = { longitude: 9.45, latitude: 47.15 };
  await convex.run(async (ctx) => {
    const live = (await ctx.db
      .query('livePlaces')
      .withIndex('by_key', (q) => q.eq('key', vaduz.id))
      .unique())!;
    await ctx.db.patch('livePlaces', live._id, {
      place: { ...live.place, location },
    });
  });
  // Any other edit shows the new location, and never the old regions with it.
  await asOwner(convex).mutation(api.placeOverrides.remove, {
    activityId: '1',
    placeId: '99999999-9999-4999-8999-999999999999',
  });
  assert.deepEqual(regionsOf((await matches(convex)).get(1)), {
    route: ['CH-SG'],
    places: [undefined],
    known: false,
  });
  await convex.mutation(internal.catalogue.fillMissing, {});
  await settle(convex);
  const match = (await matches(convex)).get(1)!;
  assert.equal(match.value.places[0]!.longitude, location.longitude);
  assert.deepEqual(regionsOf(match), {
    route: ['CH-SG'],
    places: [['CH-SG']],
    known: true,
  });
});
