import assert from 'node:assert/strict';
import test, { after, mock } from 'node:test';

import { convexTest } from 'convex-test';

import {
  EMPTY_SET_DIGEST,
  LIVE_CATALOGUE,
  type PlaceRow,
  addToSetDigest,
  rowHash,
  tileOf,
} from '../../src/server/places/catalogue-rows';
import { MATCHER_VERSION } from '../../src/server/places/matcher-version';
import type { RawActivityStreams } from '../../src/server/strava/streams';
import { api, internal } from '../convex/_generated/api';
import schema from '../convex/schema';
import { encodeWhole } from '../recording/codec';
import { previewFixtureActivity, regionTile } from './fixtures';
import { seedModule, testWrites } from './seed-api';

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
mock.method(globalThis, 'fetch', async (url: string | URL) => {
  const tile = regionTile(url);
  if (!tile) throw new Error(`Unexpected request: ${String(url)}`);
  return tile;
});
after(() => mock.timers.reset());

const modules = {
  ...seedModule,
  './_generated/api.js': () => import('../convex/_generated/api.js'),
  './activityWrites.ts': () => import('../convex/activityWrites'),
  './catalogue.ts': () => import('../convex/catalogue'),
  './erasure.ts': () => import('../convex/erasure'),
  './ingestion.ts': () => import('../convex/ingestion'),
  './library.ts': () => import('../convex/library'),
  './livePlaces.ts': () => import('../convex/livePlaces'),
  './owners.ts': () => import('../convex/owners'),
  './placeCounts.ts': () => import('../convex/placeCounts'),
  './placeOverrides.ts': () => import('../convex/placeOverrides'),
  './placeOverridesActions.ts': () => import('../convex/placeOverridesActions'),
  './places.ts': () => import('../convex/places'),
  './recordingWorker.ts': () => import('../convex/recordingWorker'),
  './stats.ts': () => import('../convex/stats'),
  './sync.ts': () => import('../convex/sync'),
};

const scope = {
  userId: 'override-owner',
  athleteId: '77',
  epoch: 'override-owner-epoch-01',
};
const generation = 'override-generation-01';
const catalogue = 'a'.repeat(64);
const matchingVersion = 'b'.repeat(64);
const identity = { subject: scope.userId, issuer: 'https://test.invalid' };

const PILATUS_ID = '11111111-1111-4111-8111-111111111111';
const TOMLISHORN_ID = '22222222-2222-4222-8222-222222222222';
const FRAKMUNTEGG_ID = '33333333-3333-4333-8333-333333333333';
const DISTANT_PEAK_ID = '44444444-4444-4444-8444-444444444444';

const samplePlaces: PlaceRow[] = [
  {
    id: PILATUS_ID,
    displayName: 'Pilatus Kulm',
    kinds: ['peak'],
    subtypes: ['peak'],
    location: { longitude: 8.255, latitude: 46.979 },
    elevationM: 2128,
  },
  {
    id: TOMLISHORN_ID,
    displayName: 'Tomlishorn',
    kinds: ['peak'],
    subtypes: ['peak'],
    // ~150m north of the track at (8.255, 46.979)
    location: { longitude: 8.255, latitude: 46.9804 },
    elevationM: 2128,
  },
  {
    id: FRAKMUNTEGG_ID,
    displayName: 'Fräkmüntegg',
    kinds: ['hut'],
    subtypes: ['alpine_hut'],
    // ~500m east of the track
    location: { longitude: 8.2615, latitude: 46.979 },
    elevationM: 1416,
  },
  {
    id: DISTANT_PEAK_ID,
    displayName: 'Matterhorn',
    kinds: ['peak'],
    subtypes: ['peak'],
    location: { longitude: 7.65846, latitude: 45.97643 },
    elevationM: 4478,
  },
];

// Simple straight track passing right by Pilatus at distance 500m
const trackStreams: RawActivityStreams = {
  time: {
    data: [0, 60, 120],
    original_size: 3,
    resolution: 'high',
    series_type: 'time',
  },
  distance: {
    data: [0, 500, 1000],
    original_size: 3,
    resolution: 'high',
    series_type: 'distance',
  },
  latlng: {
    data: [
      [46.979, 8.248],
      [46.979, 8.255],
      [46.979, 8.262],
    ],
    original_size: 3,
    resolution: 'high',
    series_type: 'distance',
  },
  altitude: {
    data: [1900, 2120, 1950],
    original_size: 3,
    resolution: 'high',
    series_type: 'distance',
  },
};

async function seedLivePlaces(
  convex: ReturnType<typeof convexTest>,
  places: PlaceRow[],
) {
  let digest = EMPTY_SET_DIGEST;
  for (const place of places) {
    digest = addToSetDigest(digest, await rowHash(place));
  }
  const metadata = await convex.run((ctx) =>
    ctx.storage.store(
      new Blob([JSON.stringify({ manifest: {}, coverage: {} })]),
    ),
  );
  const begun = await convex.mutation(internal.livePlaces.beginApply, {
    expectCurrent: null,
    snapshotId: 'snap-1',
    metadata,
    count: places.length,
    setDigest: digest,
  });
  assert.equal(begun.ok, true);
  await convex.mutation(internal.livePlaces.applyBatch, {
    snapshotId: 'snap-1',
    upserts: places,
    deletes: [],
    tiles: [],
  });
  await convex.mutation(internal.livePlaces.completeApply, {
    snapshotId: 'snap-1',
  });
}

async function setup() {
  const convex = convexTest({ schema, modules });
  await convex.mutation(internal.owners.provision, {
    ...scope,
    backend: 'convex',
    generation,
    catalogue,
    matchingVersion,
  });
  await seedLivePlaces(convex, samplePlaces);
  const act = {
    ...previewFixtureActivity(
      '1001',
      scope.athleteId,
      'Pilatus Ridge',
      Date.UTC(2026, 5, 1),
    ),
    start_latlng: [46.979, 8.248],
  };
  const noGpsAct = previewFixtureActivity(
    '1002',
    scope.athleteId,
    'Indoor Climb',
    Date.UTC(2026, 5, 2),
  );
  await convex.mutation(testWrites.applySources, {
    scope,
    generation,
    sourceRevision: 10,
    items: [act, noGpsAct],
    recordings: [],
  });

  // Upload recording for activity 1001
  const encoded = encodeWhole(trackStreams);
  const file = await convex.run((ctx) =>
    ctx.storage.store(new Blob([new Uint8Array(encoded.file)])),
  );
  await convex.action(testWrites.prepareRecordings, {
    scope,
    generation,
    sourceRevision: 10,
    items: [
      {
        id: '1001',
        file,
        manifest: encoded.manifest,
        recordingGeneration: 'stream-gen-1',
        recordingRevision: '1',
      },
    ],
  });

  // Publish automatic match with Pilatus
  const recordingId = await convex.run(async (ctx) => {
    const row = await ctx.db
      .query('activities')
      .filter((q) => q.eq(q.field('dto.id'), '1001'))
      .unique();
    return row!.recording!;
  });
  await convex.mutation(testWrites.publishMatch, {
    scope,
    id: '1001',
    generation,
    sourceRevision: 10,
    recording: recordingId,
    catalogue,
    revision: 1,
    result: {
      userId: scope.userId,
      activityId: '1001',
      status: 'complete',
      streamGeneration: 'stream-gen-1',
      streamRevision: '1',
      catalogueSnapshotId: LIVE_CATALOGUE.snapshotId,
      matcherVersion: MATCHER_VERSION,
      places: [
        {
          id: PILATUS_ID,
          name: 'Pilatus Kulm',
          kinds: ['peak'],
          longitude: 8.255,
          latitude: 46.979,
          elevationM: 2128,
          visits: [{ distanceM: 500 }],
        },
      ],
    },
  });

  return { convex, authed: convex.withIdentity(identity), recordingId };
}

test('remove, restore, and reset auto matches update projected activity', async () => {
  const { authed } = await setup();

  let state = await authed.query(api.placeOverrides.editorState, {
    activityId: '1001',
  });
  assert.equal(state?.visited.length, 1);
  assert.equal(state?.visited[0]?.id, PILATUS_ID);
  assert.equal(state?.removedAuto.length, 0);
  assert.equal(state?.hasOverrides, false);

  await authed.mutation(api.placeOverrides.remove, {
    activityId: '1001',
    placeId: PILATUS_ID,
  });

  state = await authed.query(api.placeOverrides.editorState, {
    activityId: '1001',
  });
  assert.equal(state?.visited.length, 0);
  assert.equal(state?.removedAuto.length, 1);
  assert.equal(state?.removedAuto[0]?.id, PILATUS_ID);
  assert.equal(state?.hasOverrides, true);

  const dtoAfterRemove = await authed.query(api.library.activity, {
    id: '1001',
  });
  assert.equal(dtoAfterRemove?.placeMatches?.places.length, 0);

  await authed.mutation(api.placeOverrides.restore, {
    activityId: '1001',
    placeId: PILATUS_ID,
  });

  state = await authed.query(api.placeOverrides.editorState, {
    activityId: '1001',
  });
  assert.equal(state?.visited.length, 1);
  assert.equal(state?.removedAuto.length, 0);
  assert.equal(state?.hasOverrides, false);
});

test('nearbyCandidates ranks unmatched places and add snaps within 1km', async () => {
  const { authed } = await setup();

  const nearby = await authed.action(
    api.placeOverridesActions.nearbyCandidates,
    { activityId: '1001' },
  );
  // Pilatus is already visited; Matterhorn is far away; Tomlishorn & Fräkmüntegg are nearby
  assert.deepEqual(
    nearby.map((c) => c.id),
    [FRAKMUNTEGG_ID, TOMLISHORN_ID],
  );
  assert.ok(nearby[0]!.distanceFromTrackM < 100);
  assert.ok(
    nearby[1]!.distanceFromTrackM > 100 && nearby[1]!.distanceFromTrackM < 250,
  );

  // Add Tomlishorn without explicit visitDistanceM -> should snap to ~500m
  await authed.action(api.placeOverridesActions.add, {
    activityId: '1001',
    placeId: TOMLISHORN_ID,
  });
  // Add Matterhorn -> >1km away so visitDistanceM should be null
  await authed.action(api.placeOverridesActions.add, {
    activityId: '1001',
    placeId: DISTANT_PEAK_ID,
  });

  const dto = await authed.query(api.library.activity, { id: '1001' });
  const byId = new Map(dto?.placeMatches?.places.map((p) => [p.id, p]));
  assert.equal(byId.size, 3);
  assert.equal(byId.get(TOMLISHORN_ID)?.source, 'manual');
  // On the border of Valais and the Aosta Valley.
  assert.deepEqual(byId.get(DISTANT_PEAK_ID)?.regions, ['CH-VS', 'IT-23']);
  assert.ok(
    Math.abs((byId.get(TOMLISHORN_ID)?.visits[0]?.distanceM ?? -1) - 500) < 25,
  );
  assert.equal(byId.get(DISTANT_PEAK_ID)?.source, 'manual');
  assert.equal(byId.get(DISTANT_PEAK_ID)?.visits[0]?.distanceM, null);

  // Reset removes both manual adds and keeps Pilatus
  await authed.mutation(api.placeOverrides.reset, { activityId: '1001' });
  const afterReset = await authed.query(api.library.activity, { id: '1001' });
  assert.deepEqual(
    afterReset?.placeMatches?.places.map((p) => p.id),
    [PILATUS_ID],
  );
});

test('overrides survive a subsequent rematch', async () => {
  const { convex, authed, recordingId } = await setup();

  await authed.mutation(api.placeOverrides.remove, {
    activityId: '1001',
    placeId: PILATUS_ID,
  });
  await authed.action(api.placeOverridesActions.add, {
    activityId: '1001',
    placeId: TOMLISHORN_ID,
  });

  // Simulate a new automatic match at revision 2
  await convex.mutation(testWrites.publishMatch, {
    scope,
    id: '1001',
    generation,
    sourceRevision: 10,
    recording: recordingId,
    catalogue,
    revision: 2,
    result: {
      userId: scope.userId,
      activityId: '1001',
      status: 'complete',
      streamGeneration: 'stream-gen-1',
      streamRevision: '1',
      catalogueSnapshotId: LIVE_CATALOGUE.snapshotId,
      matcherVersion: MATCHER_VERSION,
      places: [
        {
          id: PILATUS_ID,
          name: 'Pilatus Kulm',
          kinds: ['peak'],
          longitude: 8.255,
          latitude: 46.979,
          elevationM: 2128,
          visits: [{ distanceM: 500 }],
        },
      ],
    },
  });

  const dto = await authed.query(api.library.activity, { id: '1001' });
  assert.deepEqual(
    dto?.placeMatches?.places.map((p) => p.id),
    [TOMLISHORN_ID],
  );
});

test('manual adds work on missing_streams activities and search finds places in route tiles', async () => {
  const { convex, authed } = await setup();

  await convex.run(async (ctx) => {
    const owner = await ctx.db.query('owners').unique();
    await ctx.db.insert('activityPlaceTiles', {
      owner: owner!._id,
      activity: '00000000000000001001',
      tile: tileOf(samplePlaces[1]!.location),
    });
  });

  const hits = await authed.query(api.placeOverrides.search, {
    activityId: '1001',
    query: 'Tomlishorn',
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.id, TOMLISHORN_ID);

  await authed.action(api.placeOverridesActions.add, {
    activityId: '1002',
    placeId: DISTANT_PEAK_ID,
  });

  const dto = await authed.query(api.library.activity, { id: '1002' });
  assert.equal(dto?.placeMatches?.status, 'missing_streams');
  assert.deepEqual(
    dto?.placeMatches?.places.map((p) => p.id),
    [DISTANT_PEAK_ID],
  );
  assert.equal(dto?.placeMatches?.places[0]?.source, 'manual');
});

test('deleting a place from livePlaces drops overrides referencing it', async () => {
  const { convex, authed } = await setup();

  await authed.action(api.placeOverridesActions.add, {
    activityId: '1002',
    placeId: DISTANT_PEAK_ID,
  });

  // Publish a second catalogue revision that deletes Matterhorn
  const remaining = samplePlaces.filter((p) => p.id !== DISTANT_PEAK_ID);
  let digest = EMPTY_SET_DIGEST;
  for (const place of remaining) {
    digest = addToSetDigest(digest, await rowHash(place));
  }
  const metadata = await convex.run((ctx) =>
    ctx.storage.store(
      new Blob([JSON.stringify({ manifest: {}, coverage: {} })]),
    ),
  );
  await convex.mutation(internal.livePlaces.beginApply, {
    expectCurrent: 'snap-1',
    snapshotId: 'snap-2',
    metadata,
    count: remaining.length,
    setDigest: digest,
  });
  await convex.mutation(internal.livePlaces.applyBatch, {
    snapshotId: 'snap-2',
    upserts: [],
    deletes: [DISTANT_PEAK_ID],
    tiles: [tileOf(samplePlaces[3]!.location)],
  });

  const dto = await authed.query(api.library.activity, { id: '1002' });
  assert.equal(dto?.placeMatches, undefined);
  const remainingOverrides = await convex.run((ctx) =>
    ctx.db.query('activityPlaceOverrides').collect(),
  );
  assert.equal(remainingOverrides.length, 0);
});

test('manual places on recording-less activities survive source edits and catalogue walks', async () => {
  const { convex, authed } = await setup();

  await authed.action(api.placeOverridesActions.add, {
    activityId: '1002',
    placeId: DISTANT_PEAK_ID,
  });

  // 1. Source-field edit (distance change invalidates streams/match)
  await convex.mutation(testWrites.applySources, {
    scope,
    generation,
    sourceRevision: 11,
    items: [
      {
        ...previewFixtureActivity(
          '1002',
          scope.athleteId,
          'Indoor Climb',
          Date.UTC(2026, 5, 2),
        ),
        distance: 12345,
      },
    ],
    recordings: [],
  });
  let dto = await authed.query(api.library.activity, { id: '1002' });
  assert.deepEqual(
    dto?.placeMatches?.places.map((p) => p.id),
    [DISTANT_PEAK_ID],
  );

  // 2. Catalogue change + walk (`catalogue.next`)
  const nextCatalogue = 'e'.repeat(64);
  const nextMatchingVersion = 'f'.repeat(64);
  await convex.run(async (ctx) => {
    const owner = await ctx.db.query('owners').unique();
    await ctx.db.patch('owners', owner!._id, {
      catalogue: nextCatalogue,
      matchingVersion: nextMatchingVersion,
    });
    const head = await ctx.db.query('ownerHeads').unique();
    await ctx.db.patch('ownerHeads', head!._id, { catalogueAfter: '' });
  });
  await convex.mutation(internal.catalogue.next, {
    scope,
    catalogue: nextCatalogue,
    writer: 'postgres',
  });
  dto = await authed.query(api.library.activity, { id: '1002' });
  assert.deepEqual(
    dto?.placeMatches?.places.map((p) => p.id),
    [DISTANT_PEAK_ID],
  );
});

test('placeholder match neither inflates placeMatchCounts nor blocks automatic matching', async () => {
  const { convex, authed } = await setup();

  // Add a third activity with a recording but no match yet, then switch to Convex writer
  await convex.mutation(testWrites.applySources, {
    scope,
    generation,
    sourceRevision: 10,
    items: [
      previewFixtureActivity(
        '1003',
        scope.athleteId,
        'Unmatched Ride',
        Date.UTC(2026, 5, 3),
      ),
    ],
    recordings: [],
  });
  const encoded = encodeWhole(trackStreams);
  const file = await convex.run((ctx) =>
    ctx.storage.store(new Blob([new Uint8Array(encoded.file)])),
  );
  await convex.action(testWrites.prepareRecordings, {
    scope,
    generation,
    sourceRevision: 10,
    items: [
      {
        id: '1003',
        file,
        manifest: encoded.manifest,
        recordingGeneration: 'stream-gen-3',
        recordingRevision: '1',
      },
    ],
  });
  await convex.run(async (ctx) => {
    const owner = await ctx.db.query('owners').unique();
    await ctx.db.patch('owners', owner!._id, { writer: 'convex' });
  });

  const beforeCount = await convex.run(async (ctx) => {
    const counts = await ctx.db.query('placeMatchCounts').unique();
    return counts?.matched ?? 0;
  });

  // Manually add a place before auto-matching runs -> creates placeholder match
  await authed.action(api.placeOverridesActions.add, {
    activityId: '1003',
    placeId: DISTANT_PEAK_ID,
  });

  const afterPlaceholderCount = await convex.run(async (ctx) => {
    const counts = await ctx.db.query('placeMatchCounts').unique();
    return counts?.matched ?? 0;
  });
  assert.equal(afterPlaceholderCount, beforeCount);

  // Running catalogue.next must still queue a match job for 1003
  await convex.run(async (ctx) => {
    const head = await ctx.db.query('ownerHeads').unique();
    await ctx.db.patch('ownerHeads', head!._id, { catalogueAfter: '' });
  });
  await convex.mutation(internal.catalogue.next, {
    scope,
    catalogue,
    writer: 'convex',
  });
  const jobs = await convex.run((ctx) =>
    ctx.db.query('ingestionJobs').collect(),
  );
  assert.ok(jobs.some((job) => job.activity.endsWith('1003')));
});

test('add after stale remove and remove after newly auto-matched add both work on first click', async () => {
  const { convex, authed, recordingId } = await setup();

  // Case 1: remove Pilatus (auto), then rematch without Pilatus, then add Pilatus back
  await authed.mutation(api.placeOverrides.remove, {
    activityId: '1001',
    placeId: PILATUS_ID,
  });
  // Case 2: manually add Tomlishorn, then rematch WITH Tomlishorn now auto-matched
  await authed.action(api.placeOverridesActions.add, {
    activityId: '1001',
    placeId: TOMLISHORN_ID,
  });
  await convex.mutation(testWrites.publishMatch, {
    scope,
    id: '1001',
    generation,
    sourceRevision: 10,
    recording: recordingId,
    catalogue,
    revision: 2,
    result: {
      userId: scope.userId,
      activityId: '1001',
      status: 'complete',
      streamGeneration: 'stream-gen-1',
      streamRevision: '1',
      catalogueSnapshotId: LIVE_CATALOGUE.snapshotId,
      matcherVersion: MATCHER_VERSION,
      places: [
        {
          id: TOMLISHORN_ID,
          name: 'Tomlishorn',
          kinds: ['peak'],
          longitude: 8.255,
          latitude: 46.9804,
          elevationM: 2128,
          visits: [{ distanceM: 500 }],
        },
      ],
    },
  });

  // First click on add(PILATUS_ID) must add it immediately
  await authed.action(api.placeOverridesActions.add, {
    activityId: '1001',
    placeId: PILATUS_ID,
  });
  // First click on remove(TOMLISHORN_ID) must remove it immediately
  await authed.mutation(api.placeOverrides.remove, {
    activityId: '1001',
    placeId: TOMLISHORN_ID,
  });

  const dto = await authed.query(api.library.activity, { id: '1001' });
  assert.deepEqual(
    dto?.placeMatches?.places.map((p) => p.id),
    [PILATUS_ID],
  );
});

test('deleting a removed auto-matched place from livePlaces does not make it reappear', async () => {
  const { convex, authed } = await setup();

  await authed.mutation(api.placeOverrides.remove, {
    activityId: '1001',
    placeId: PILATUS_ID,
  });

  // Delete Pilatus from livePlaces before any rematch runs
  const remaining = samplePlaces.filter((p) => p.id !== PILATUS_ID);
  let digest = EMPTY_SET_DIGEST;
  for (const place of remaining) {
    digest = addToSetDigest(digest, await rowHash(place));
  }
  const metadata = await convex.run((ctx) =>
    ctx.storage.store(
      new Blob([JSON.stringify({ manifest: {}, coverage: {} })]),
    ),
  );
  await convex.mutation(internal.livePlaces.beginApply, {
    expectCurrent: 'snap-1',
    snapshotId: 'snap-2',
    metadata,
    count: remaining.length,
    setDigest: digest,
  });
  await convex.mutation(internal.livePlaces.applyBatch, {
    snapshotId: 'snap-2',
    upserts: [],
    deletes: [PILATUS_ID],
    tiles: [tileOf(samplePlaces[0]!.location)],
  });

  const dto = await authed.query(api.library.activity, { id: '1001' });
  assert.deepEqual(dto?.placeMatches?.places, []);
});
