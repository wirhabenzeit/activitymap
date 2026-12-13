import assert from 'node:assert/strict';

import test from 'node:test';

import { toActivityDTO } from '~/contracts/v1/activity';
import { responseEnvelope } from '~/contracts/v1/envelope.ts';
import { errorEnvelopeSchema } from '~/contracts/v1/error.ts';
import { syncBootstrapPageDTOSchema } from '~/contracts/v1/sync.ts';
import type { Actor } from '~/server/auth/actor.ts';
import type { Activity, Photo } from '~/server/records';
import { encodeScopedBootstrapCursor } from '~/server/sync/bootstrap-cursor';
import { encodeBootstrapCursor } from '~/server/sync/bootstrap-cursor.ts';
import { decodeSyncCursor } from '~/server/sync/cursor.ts';

import { createSyncBootstrapHandler } from './handler.ts';

const now = new Date('2026-09-20T12:00:00.000Z');

const ACTOR: Actor = {
  userId: 'user-1',
  athleteId: 42,
  authentication: 'cookie',
};

void test('native snapshot keeps byte-limited continuations and the first high-water without extra reads', async () => {
  const unexpected = async (): Promise<never> => {
    throw new Error('Unexpected separate repository read');
  };
  const requests: { resource: string; afterKey?: string; limit: number }[] = [];
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    cursorBackend: 'preview-owner',
    defaultPageSize: 250,
    activitiesRepo: { findPageByAthlete: unexpected },
    photosRepo: { findPageByAthlete: unexpected },
    changesRepo: { latestSequence: unexpected },
    freshnessRepo: { lastCompletedAt: unexpected },
    placesRepo: { sync: unexpected },
    bootstrapPage: async (actor, args) => {
      assert.deepEqual(actor, ACTOR);
      requests.push(args);
      return {
        sequence: requests.length === 1 ? 42 : 43,
        lastSummaryReconciledAt: now,
        matchingVersion: 'a'.repeat(64),
        more: args.resource === 'activities' && !args.afterKey,
        page:
          args.resource === 'activities'
            ? {
                resource: 'activities',
                items: [
                  toActivityDTO(buildActivity({ id: args.afterKey ? 2 : 1 })),
                ],
              }
            : { resource: 'photos', items: [] },
      };
    },
  });
  const call = async (query = '') => {
    const response = await GET(
      new Request(`https://example.test/api/v1/sync/bootstrap${query}`),
    );
    assert.equal(response.status, 200);
    return responseEnvelope(syncBootstrapPageDTOSchema).parse(
      await response.json(),
    ).data;
  };
  const first = await call();
  assert.equal(requests[0]!.limit, 250);
  assert(
    first.nextCursor,
    'A short byte-limited page still has a continuation',
  );
  assert(first.snapshotCursor);
  assert.equal(decodeSyncCursor(first.snapshotCursor).sequence, 42);
  const next = await call(
    `?cursor=${encodeURIComponent(first.nextCursor)}&limit=2`,
  );
  assert.equal(requests[1]!.afterKey, '1');
  assert.equal(requests[1]!.limit, 2);
  assert.equal(next.snapshotCursor, null);
  assert.equal(next.nextCursor, null);
  assert.equal((await call('?resource=photos')).snapshotCursor, null);
  const foreign = encodeScopedBootstrapCursor(
    '1',
    'different-owner.activities',
  );
  assert.equal(
    (
      await GET(
        new Request(
          `https://example.test/api/v1/sync/bootstrap?cursor=${foreign}`,
        ),
      )
    ).status,
    409,
  );
  assert.equal(
    requests.length,
    3,
    'Foreign cursors fail before the backend read',
  );
});

function buildActivity(
  overrides: Partial<Activity> & { id: number },
): Activity {
  return {
    athlete: ACTOR.athleteId,
    public_id: overrides.id * 7,
    name: `Activity ${overrides.id}`,
    description: null,
    distance: null,
    moving_time: null,
    elapsed_time: null,
    total_elevation_gain: null,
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

function buildPhoto(overrides: Partial<Photo> & { unique_id: string }): Photo {
  return {
    activity_id: 1,
    athlete_id: ACTOR.athleteId,
    activity_name: null,
    caption: null,
    type: 0,
    source: null,
    urls: null,
    sizes: null,
    default_photo: null,
    location: null,
    uploaded_at: null,
    created_at: null,
    post_id: null,
    status: null,
    resource_state: null,
    ...overrides,
  };
}

function fakeActivitiesRepo(rows: Activity[]) {
  return {
    async findPageByAthlete(
      athleteId: number,
      { afterId = 0, limit }: { afterId?: number; limit: number },
    ) {
      return rows
        .filter((row) => row.athlete === athleteId && row.id > afterId)
        .sort((a, b) => a.id - b.id)
        .slice(0, limit);
    },
  };
}

function fakePhotosRepo(rows: Photo[]) {
  return {
    async findPageByAthlete(
      athleteId: number,
      { afterId = '', limit }: { afterId?: string; limit: number },
    ) {
      return rows
        .filter(
          (row) => row.athlete_id === athleteId && row.unique_id > afterId,
        )
        .sort((a, b) => (a.unique_id < b.unique_id ? -1 : 1))
        .slice(0, limit);
    },
  };
}

function fakeChangesRepo(latestSequence: number) {
  return {
    async latestSequence() {
      return latestSequence;
    },
  };
}

void test('GET /api/v1/sync/bootstrap returns 401 without an actor', async () => {
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => null,
    activitiesRepo: fakeActivitiesRepo([]),
    photosRepo: fakePhotosRepo([]),
    changesRepo: fakeChangesRepo(0),
  });

  const response = await GET(
    new Request('https://example.test/api/v1/sync/bootstrap'),
  );
  const body: unknown = await response.json();

  assert.equal(response.status, 401);
  assert.equal(errorEnvelopeSchema.safeParse(body).success, true);
});

void test('GET /api/v1/sync/bootstrap first page returns a snapshotCursor at the change-feed high-water mark', async () => {
  const activities = [buildActivity({ id: 1 }), buildActivity({ id: 2 })];
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    activitiesRepo: fakeActivitiesRepo(activities),
    photosRepo: fakePhotosRepo([]),
    changesRepo: fakeChangesRepo(17),
  });

  const response = await GET(
    new Request('https://example.test/api/v1/sync/bootstrap'),
  );
  const body: unknown = await response.json();

  assert.equal(response.status, 200);
  assert.equal(
    responseEnvelope(syncBootstrapPageDTOSchema).safeParse(body).success,
    true,
  );
  const data = (body as { data: { snapshotCursor: string | null } }).data;
  assert.ok(data.snapshotCursor);
  assert.deepEqual(decodeSyncCursor(data.snapshotCursor), {
    version: 2,
    sequence: 17,
    athleteId: ACTOR.athleteId,
    issuedAt: now.toISOString(),
  });
});

void test('GET /api/v1/sync/bootstrap does not repeat snapshotCursor on later pages, and paginates activities by keyset, not offset', async () => {
  const activities = [1, 2, 3].map((id) => buildActivity({ id }));
  const activitiesRepo = fakeActivitiesRepo(activities);
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    activitiesRepo,
    photosRepo: fakePhotosRepo([]),
    changesRepo: fakeChangesRepo(5),
  });

  const first = await GET(
    new Request('https://example.test/api/v1/sync/bootstrap?limit=2'),
  );
  const firstBody = (await first.json()) as {
    data: {
      items: { id: string }[];
      nextCursor: string | null;
      snapshotCursor: string | null;
    };
  };
  assert.deepEqual(
    firstBody.data.items.map((i) => i.id),
    ['1', '2'],
  );
  assert.ok(firstBody.data.nextCursor);
  assert.ok(firstBody.data.snapshotCursor);

  const second = await GET(
    new Request(
      `https://example.test/api/v1/sync/bootstrap?limit=2&cursor=${encodeURIComponent(firstBody.data.nextCursor)}`,
    ),
  );
  const secondBody = (await second.json()) as {
    data: {
      items: { id: string }[];
      nextCursor: string | null;
      snapshotCursor: string | null;
    };
  };
  assert.deepEqual(
    secondBody.data.items.map((i) => i.id),
    ['3'],
  );
  assert.equal(
    secondBody.data.nextCursor,
    null,
    'exhausted resource must return a null nextCursor',
  );
  assert.equal(
    secondBody.data.snapshotCursor,
    null,
    'snapshotCursor must only be captured on the very first page',
  );
});

void test('GET /api/v1/sync/bootstrap resource=photos paginates independently of activities', async () => {
  const photos = ['a', 'b', 'c'].map((id) => buildPhoto({ unique_id: id }));
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    activitiesRepo: fakeActivitiesRepo([]),
    photosRepo: fakePhotosRepo(photos),
    changesRepo: fakeChangesRepo(0),
  });

  const response = await GET(
    new Request(
      'https://example.test/api/v1/sync/bootstrap?resource=photos&limit=10',
    ),
  );
  const body = (await response.json()) as {
    data: {
      resource: string;
      items: { unique_id: string }[];
      nextCursor: string | null;
    };
  };

  assert.equal(body.data.resource, 'photos');
  assert.deepEqual(
    body.data.items.map((p) => p.unique_id),
    ['a', 'b', 'c'],
  );
  assert.equal(body.data.nextCursor, null);
});

void test('GET /api/v1/sync/bootstrap resource=photos first page does not mint its own snapshotCursor', async () => {
  // Only `resource=activities` with no `cursor` - the documented start of a
  // bootstrap run - may capture the high-water mark. A `resource=photos`
  // first page must not mint a second, later one.
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    activitiesRepo: fakeActivitiesRepo([]),
    photosRepo: fakePhotosRepo([buildPhoto({ unique_id: 'a' })]),
    changesRepo: fakeChangesRepo(9),
  });

  const response = await GET(
    new Request('https://example.test/api/v1/sync/bootstrap?resource=photos'),
  );
  const body = (await response.json()) as {
    data: { snapshotCursor: string | null };
  };

  assert.equal(body.data.snapshotCursor, null);
});

void test('GET /api/v1/sync/bootstrap rejects a malformed cursor', async () => {
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    activitiesRepo: fakeActivitiesRepo([]),
    photosRepo: fakePhotosRepo([]),
    changesRepo: fakeChangesRepo(0),
  });

  const response = await GET(
    new Request(
      'https://example.test/api/v1/sync/bootstrap?cursor=not-a-real-cursor',
    ),
  );
  const body: unknown = await response.json();

  assert.equal(response.status, 400);
  assert.equal(errorEnvelopeSchema.safeParse(body).success, true);
});

void test('GET /api/v1/sync/bootstrap rejects a cursor encoded for the wrong resource', async () => {
  // A photo-resource cursor decodes fine as a bootstrap cursor (both wrap an
  // opaque string key), but using it to resume `resource=activities` with a
  // non-numeric key must fail loudly rather than silently misinterpreting it.
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    activitiesRepo: fakeActivitiesRepo([buildActivity({ id: 1 })]),
    photosRepo: fakePhotosRepo([]),
    changesRepo: fakeChangesRepo(0),
  });

  const response = await GET(
    new Request(
      `https://example.test/api/v1/sync/bootstrap?resource=activities&cursor=${encodeURIComponent(encodeBootstrapCursor('not-a-number'))}`,
    ),
  );
  const body: unknown = await response.json();

  assert.equal(response.status, 400);
  assert.equal(errorEnvelopeSchema.safeParse(body).success, true);
});

void test('GET /api/v1/sync/bootstrap includes retention and completed-summary freshness metadata', async () => {
  const reconciledAt = new Date('2026-09-19T06:00:00.000Z');
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    activitiesRepo: fakeActivitiesRepo([]),
    photosRepo: fakePhotosRepo([]),
    changesRepo: fakeChangesRepo(0),
    freshnessRepo: { lastCompletedAt: async () => reconciledAt },
    retentionDays: 90,
  });

  const response = await GET(
    new Request('https://example.test/api/v1/sync/bootstrap'),
  );
  const body = (await response.json()) as {
    data: {
      retention: { retentionDays: number; cursorValidUntil: string };
      freshness: { lastSummaryReconciledAt: string | null };
    };
  };

  assert.equal(body.data.retention.retentionDays, 90);
  assert.equal(
    body.data.retention.cursorValidUntil,
    new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString(),
  );
  assert.equal(
    body.data.freshness.lastSummaryReconciledAt,
    reconciledAt.toISOString(),
  );
});

void test('GET /api/v1/sync/bootstrap pagination boundary: a page exactly filling the limit still returns a non-null nextCursor, and the following page is empty with nextCursor null', async () => {
  // Off-by-one risk: if the handler mistook "returned exactly `limit` rows"
  // for "there might be more" only when it happened to be followed by a
  // partial page, a dataset whose size is an exact multiple of the page
  // size could terminate one page too early and silently drop the last
  // page's worth of rows.
  const limit = 5;
  const activities = Array.from({ length: limit }, (_, i) =>
    buildActivity({ id: i + 1 }),
  );
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    activitiesRepo: fakeActivitiesRepo(activities),
    photosRepo: fakePhotosRepo([]),
    changesRepo: fakeChangesRepo(0),
  });

  const first = await GET(
    new Request(`https://example.test/api/v1/sync/bootstrap?limit=${limit}`),
  );
  const firstBody = (await first.json()) as {
    data: { items: { id: string }[]; nextCursor: string | null };
  };
  assert.equal(firstBody.data.items.length, limit);
  assert.ok(
    firstBody.data.nextCursor,
    'a full page must still signal "there might be more" via a non-null nextCursor',
  );

  const second = await GET(
    new Request(
      `https://example.test/api/v1/sync/bootstrap?limit=${limit}&cursor=${encodeURIComponent(firstBody.data.nextCursor)}`,
    ),
  );
  const secondBody = (await second.json()) as {
    data: { items: unknown[]; nextCursor: string | null };
  };
  assert.deepEqual(secondBody.data.items, []);
  assert.equal(secondBody.data.nextCursor, null);
});

void test('GET /api/v1/sync/bootstrap holds up for a large account: thousands of activities paginate completely, in order, with no duplicates or gaps', async () => {
  const TOTAL = 4237; // Deliberately not a round number or a multiple of the page size.
  const limit = 200;
  const activities = Array.from({ length: TOTAL }, (_, i) =>
    buildActivity({ id: i + 1 }),
  );
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    activitiesRepo: fakeActivitiesRepo(activities),
    photosRepo: fakePhotosRepo([]),
    changesRepo: fakeChangesRepo(0),
  });

  const seenIds: number[] = [];
  let cursor: string | undefined;
  let pages = 0;
  const MAX_PAGES = Math.ceil(TOTAL / limit) + 1;
  do {
    const url = new URL('https://example.test/api/v1/sync/bootstrap');
    url.searchParams.set('limit', String(limit));
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await GET(new Request(url));
    const body = (await response.json()) as {
      data: { items: { id: string }[]; nextCursor: string | null };
    };
    for (const item of body.data.items) seenIds.push(Number(item.id));
    cursor = body.data.nextCursor ?? undefined;
    pages += 1;
    assert.ok(
      pages <= MAX_PAGES,
      'pagination must terminate within the expected number of pages',
    );
  } while (cursor);

  assert.equal(
    seenIds.length,
    TOTAL,
    'every activity must be returned exactly once',
  );
  assert.equal(
    new Set(seenIds).size,
    TOTAL,
    'no activity id may repeat across pages',
  );
  assert.deepEqual(
    seenIds,
    activities.map((a) => a.id),
    'activities must retain repository order across page boundaries',
  );
});

void test('GET /api/v1/sync/bootstrap returns owner identity and rejects mismatched X-ActivityMap-Expected-User before querying rows (#646)', async () => {
  let repoTouched = false;
  const GET = createSyncBootstrapHandler({
    now: () => now,
    resolveActor: async () => ACTOR,
    activitiesRepo: {
      findPageByAthlete: async () => {
        repoTouched = true;
        return [];
      },
    },
    photosRepo: fakePhotosRepo([]),
    changesRepo: fakeChangesRepo(0),
  });

  const mismatch = await GET(
    new Request('https://example.test/api/v1/sync/bootstrap', {
      headers: { 'x-activitymap-expected-user': 'different-user' },
    }),
  );
  assert.equal(mismatch.status, 409);
  assert.equal(
    repoTouched,
    false,
    'must reject before querying another account',
  );
  const mismatchBody = (await mismatch.json()) as {
    error: { code: string; message: string; details?: unknown };
  };
  assert.equal(mismatchBody.error.code, 'session_owner_mismatch');
  assert.equal(
    JSON.stringify(mismatchBody).includes(ACTOR.userId),
    false,
    'must not leak active user identity in mismatch response',
  );

  const ok = await GET(
    new Request('https://example.test/api/v1/sync/bootstrap', {
      headers: { 'x-activitymap-expected-user': ACTOR.userId },
    }),
  );
  assert.equal(ok.status, 200);
  const okBody = (await ok.json()) as {
    data: { owner?: { userId: string; athleteId: string } };
  };
  assert.deepEqual(okBody.data.owner, {
    userId: ACTOR.userId,
    athleteId: String(ACTOR.athleteId),
  });
});
