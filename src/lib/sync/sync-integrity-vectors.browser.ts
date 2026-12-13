/** Browser verification through the production sync client and IndexedDB adapter. */
import { QueryClient } from '@tanstack/react-query';
import { getFunctionName } from 'convex/server';

import type { ActivityPlacesResponse } from '~/contracts/activity-places';
import type { ActivityDTO } from '~/contracts/v1/activity';
import type { ActivityCompactStreamSummaryDTO } from '~/contracts/v1/activity-streams';
import type { StreamMetadata } from '~/contracts/v1/activity-streams';
import type { PhotoDTO } from '~/contracts/v1/photo';
import { syncedActivityPlaces } from '~/lib/activity-places';
import {
  reconcileStreamSummaryMetadata,
  reloadStreamSummaryScope,
  removeStreamSummaryActivity,
  streamSummaryQueryKey,
} from '~/lib/activity-stream-summary';
import { encodeStreamSummary } from '~/lib/streams/compact-summary';

import { compactStreamCorpus } from '../../../scripts/fixtures/compact-stream-corpus';
import fixtures from '../../../shared/sync-integrity-fixtures.v1.json';
import type { LiveClient } from './convex-live';
import { startLiveSession } from './live-session';
import {
  clearStreamSummarySyncAttempts,
  syncStoredStreamSummaries,
} from './stream-summary-sync';
import * as store from './v1-store';
import type { V1SyncMutation, V1SyncState } from './v1-store';
import { runV1Sync } from './v1-sync';

function check(value: unknown, expected: unknown, message: string) {
  if (JSON.stringify(value) !== JSON.stringify(expected)) {
    throw new Error(
      `${message}: ${JSON.stringify(value)} != ${JSON.stringify(expected)}`,
    );
  }
}
const mutations = (
  activities: ActivityDTO[],
  photos: PhotoDTO[] = [],
): V1SyncMutation[] => [
  ...activities.map((activity) => ({
    sequence: '1',
    entityType: 'activity' as const,
    operation: 'upsert' as const,
    id: activity.id,
    activity,
  })),
  ...photos.map((photo) => ({
    sequence: '1',
    entityType: 'photo' as const,
    operation: 'upsert' as const,
    id: photo.unique_id,
    photo,
  })),
];
const vectorScope = (id: string) =>
  `deployment:sync-integrity-${id}:auth:${fixtures.owner.userId}`;
const checkpoint = (scope: string): V1SyncState => ({
  scope,
  bootstrapCursor: 'snapshot',
  bootstrapComplete: true,
  changesCursor: 'old',
  lastSyncAt: '2026-10-17T00:00:00.000Z',
  updatedAt: '2026-10-17T00:00:00.000Z',
  ownerAthleteId: fixtures.owner.athleteId,
});
const envelope = (body: unknown) => ({
  schemaVersion: '1',
  serverTime: '2026-10-18T00:00:00.000Z',
  data: body,
});

async function seedSummary(scope: string) {
  const data = fixtures.summary as ActivityCompactStreamSummaryDTO;
  await store.putCachedStreamSummaries(
    scope,
    [{ data, requestedAgainst: data.metadata }],
    () => true,
  );
}

export async function runVectors() {
  const results: string[] = [];
  for (const vector of fixtures.vectors) {
    const scope = vectorScope(vector.id);
    await store.clearV1Scope(scope);
    if (vector.initialComplete)
      await store.applyV1SyncPage(
        scope,
        mutations([fixtures.activity as ActivityDTO], [fixtures.photo]),
        checkpoint(scope),
        { expectedOwner: fixtures.owner },
      );
    if (vector.seedSummary) await seedSummary(scope);
    for (const [roundIndex, round] of vector.rounds.entries()) {
      let index = 0;
      const controller = new AbortController();
      const published: string[] = [];
      let failed = false;
      let aborts = 0;
      // eslint-disable-next-line @typescript-eslint/unbound-method -- Invoked with .call(this, ...).
      const originalPut = IDBObjectStore.prototype.put;
      if (round.failSave) {
        IDBObjectStore.prototype.put = function (value, key) {
          if (this.name === 'sync_state') {
            aborts++;
            // Abort after the page's activity/photo requests have been queued.
            this.transaction.abort();
            throw new DOMException('Injected save failure', 'AbortError');
          }
          return key === undefined
            ? originalPut.call(this, value)
            : originalPut.call(this, value, key);
        };
      }
      try {
        await runV1Sync({
          scope,
          expectedOwner: fixtures.owner,
          signal: controller.signal,
          onScopeReset: () => {
            published.push('reset');
          },
          onActivityChanges: (changes) => {
            published.push(...changes.map((change) => change.operation));
          },
          fetchImpl: async (input) => {
            const step = round.steps[index++];
            if (!step) throw new Error('Unexpected request');
            const url = new URL(input, location.origin);
            check(url.pathname, `/api/v1/sync/${step.kind}`, vector.id);
            check(url.searchParams.get('cursor'), step.cursor, vector.id);
            if ('resource' in step)
              check(url.searchParams.get('resource'), step.resource, vector.id);
            if ('error' in step) {
              if (step.error === 'network') throw new Error('offline');
              if (step.error === 'cancel') {
                controller.abort();
                return Response.json(envelope({}));
              }
              return Response.json(
                {
                  error: {
                    code: 'sync_rebootstrap_required',
                    message: 'Expired',
                    retryable: false,
                    requestId: 'test',
                  },
                },
                { status: 409 },
              );
            }
            return Response.json(envelope(step.body));
          },
        });
      } catch {
        failed = true;
      } finally {
        IDBObjectStore.prototype.put = originalPut;
      }
      if (
        vector.initialComplete &&
        round.expected.error &&
        vector.id !== 'cursor-cycle'
      ) {
        check(published, [], `${vector.id}: uncommitted data must not publish`);
      }
      const expected = round.expected as typeof round.expected & {
        names?: Record<string, string>;
        summaries?: string[];
      };
      check(failed, round.expected.error, `${vector.id}: error`);
      check(index, round.steps.length, `${vector.id}: consumed requests`);
      if (round.failSave) check(aborts, 1, `${vector.id}: actual IDB abort`);
      const activities = await store.getCachedActivityDTOs(scope);
      const photos = await store.getCachedPhotoDTOs(scope);
      const state = await store.getV1SyncState(scope);
      check(
        activities.map((a) => a.id).sort(),
        round.expected.activities,
        `${vector.id}: activities`,
      );
      check(
        photos.map((p) => p.unique_id).sort(),
        round.expected.photos,
        `${vector.id}: photos`,
      );
      if (expected.names)
        check(
          Object.fromEntries(
            activities.map((a) => [a.id, a.name] as const).sort(),
          ),
          expected.names,
          `${vector.id}:${roundIndex}: names`,
        );
      if (expected.summaries)
        check(
          [...(await store.getCachedStreamSummaries(scope, ['1'])).keys()],
          expected.summaries,
          `${vector.id}:${roundIndex}: summaries`,
        );
      check(
        state?.changesCursor ?? null,
        round.expected.cursor,
        `${vector.id}: cursor`,
      );
      check(
        state?.bootstrapComplete ?? false,
        round.expected.complete,
        `${vector.id}: completion`,
      );
      check(
        !!state?.lastSyncAt,
        round.expected.success,
        `${vector.id}: last success`,
      );
      check(
        state?.ownerAthleteId,
        fixtures.owner.athleteId,
        `${vector.id}: checkpoint owner`,
      );
      check(
        typeof state?.revision === 'string' && state.revision.length > 0,
        true,
        `${vector.id}: checkpoint revision`,
      );
      results.push(`${vector.id}:${roundIndex}`);
    }
  }
  return results;
}

export async function extraStorageChecks() {
  const scope = 'auth:atomic';
  const otherScopes = ['auth:other-account', 'deployment:other:auth:atomic'];
  for (const current of [scope, ...otherScopes]) {
    await store.applyV1SyncPage(
      current,
      mutations([fixtures.activity as ActivityDTO], [fixtures.photo]),
      checkpoint(current),
    );
  }
  const metadata: StreamMetadata = {
    generation: '00000000-0000-4000-8000-000000000001',
    revision: '1',
    state: 'current',
    fetch_status: 'succeeded',
    available_types: ['distance', 'altitude'],
    fetched_at: '2026-10-18T00:00:00.000Z',
    expires_at: null,
  };
  await store.putCachedStreamSummaries(
    scope,
    [
      {
        data: {
          activity_id: '1',
          metadata,
          summary: encodeStreamSummary(compactStreamCorpus()[0]!.summary),
          last_error: null,
          next_retry_at: null,
        },
        requestedAgainst: metadata,
      },
    ],
    () => true,
  );
  check(
    (await store.getCachedStreamSummaries(scope, ['1'])).size,
    1,
    'seed summary',
  );
  const before = await store.getV1SyncState(scope);
  const controller = new AbortController();
  // eslint-disable-next-line @typescript-eslint/unbound-method -- Invoked with .call(this, ...).
  const originalPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    const request =
      key === undefined
        ? originalPut.call(this, value)
        : originalPut.call(this, value, key);
    if (this.name === 'sync_state') controller.abort();
    return request;
  };
  let failed = false;
  try {
    await store.applyV1SyncPage(
      scope,
      [{ sequence: '1', entityType: 'activity', operation: 'delete', id: '1' }],
      { ...checkpoint(scope), changesCursor: 'cancelled' },
      { signal: controller.signal },
    );
  } catch {
    failed = true;
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
  check(failed, true, 'cancellation abort');
  check(await store.getV1SyncState(scope), before, 'cancelled checkpoint');
  check(
    (await store.getCachedActivityDTOs(scope)).map((a) => a.id),
    ['1'],
    'cancelled activity',
  );
  check(
    (await store.getCachedStreamSummaries(scope, ['1'])).size,
    1,
    'cancelled summary deletion rolls back',
  );
  await store.applyV1SyncPage(
    scope,
    mutations([
      {
        ...fixtures.activity,
        streams: { ...metadata, revision: '2' },
      } as ActivityDTO,
    ]),
    checkpoint(scope),
  );
  check(
    (await store.getCachedStreamSummaries(scope, ['1'])).size,
    0,
    'page metadata invalidates summary',
  );
  await store.applyV1SyncPage(
    scope,
    [],
    { ...checkpoint(scope), changesCursor: 'replacement' },
    { replace: true },
  );
  for (const current of otherScopes) {
    check(
      (await store.getCachedActivityDTOs(current)).map((a) => a.id),
      ['1'],
      'scope isolation',
    );
    check(
      (await store.getCachedPhotoDTOs(current)).map((a) => a.unique_id),
      ['photo:1'],
      'photo scope isolation',
    );
    check(
      (await store.getV1SyncState(current))?.changesCursor,
      'old',
      'checkpoint scope isolation',
    );
  }
  const placesScope = 'auth:places-atomic';
  const version = 'a'.repeat(64);
  const bundle: ActivityPlacesResponse = {
    userId: 'places-atomic',
    activityId: '1',
    status: 'complete',
    streamGeneration: metadata.generation,
    streamRevision: metadata.revision,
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
        visits: [{ distanceM: 10 }],
      },
    ],
  };
  const activity = {
    ...fixtures.activity,
    streams: metadata,
    placeMatches: bundle,
  } as ActivityDTO;
  const state = {
    ...checkpoint(placesScope),
    placesSyncReady: true,
    placeMatchingVersion: version,
  };
  await store.applyV1SyncPage(placesScope, mutations([activity]), state);
  const zero = {
    ...activity,
    placeMatches: { ...bundle, resultRevision: 'zero', places: [] },
  };
  // Fail after result writes are queued: the old bundle and cursor must survive.
  IDBObjectStore.prototype.put = function (value, key) {
    if (this.name === 'sync_state') {
      this.transaction.abort();
      throw new Error('injected place save failure');
    }
    return key === undefined
      ? originalPut.call(this, value)
      : originalPut.call(this, value, key);
  };
  let placeFailed = false;
  try {
    await store.applyV1SyncPage(placesScope, mutations([zero]), {
      ...state,
      changesCursor: 'uncommitted',
    });
  } catch {
    placeFailed = true;
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
  check(placeFailed, true, 'places rollback injected');
  check(
    (await store.getCachedActivityDTOs(placesScope))[0]?.placeMatches?.places
      .length,
    1,
    'places rollback',
  );
  check(
    (await store.getV1SyncState(placesScope))?.changesCursor,
    'old',
    'places cursor rollback',
  );
  await store.applyV1SyncPage(placesScope, mutations([zero]), {
    ...state,
    changesCursor: 'zero',
  });
  check(
    (await store.getCachedActivityDTOs(placesScope))[0]?.placeMatches?.places,
    [],
    'zero replaces visits',
  );
  const newer = 'b'.repeat(64);
  await store.applyV1SyncPage(placesScope, [], {
    ...state,
    placeMatchingVersion: newer,
  });
  check(
    syncedActivityPlaces(
      (await store.getCachedActivityDTOs(placesScope))[0],
      'places-atomic',
      newer,
    ),
    undefined,
    'empty-page global invalidation',
  );
  let rejected = false;
  try {
    await store.applyV1SyncPage(
      'auth:someone-else',
      mutations([activity]),
      checkpoint('auth:someone-else'),
    );
  } catch {
    rejected = true;
  }
  check(rejected, true, 'cross-account bundle rejected');
  await store.applyV1SyncPage(
    placesScope,
    [{ sequence: '2', entityType: 'activity', operation: 'delete', id: '1' }],
    state,
  );
  check(
    (await store.getCachedActivityDTOs(placesScope)).length,
    0,
    'activity deletion removes bundle',
  );
  // Each stale mutation must be reported once, including a repeated ID
  // already rejected during catch-up before comparison with the saved edit.
  const bulkScope = vectorScope('many-stale');
  const saved = Array.from(
    { length: 256 },
    (_, index) =>
      ({
        ...fixtures.activity,
        id: String(index + 1),
        last_updated: '2026-10-18T03:00:00.000Z',
      }) as ActivityDTO,
  );
  await store.applyV1SyncPage(
    bulkScope,
    mutations(saved),
    checkpoint(bulkScope),
  );
  const incoming = mutations(
    saved.map((card) => ({
      ...card,
      last_updated: '2026-10-18T02:00:00.000Z',
    })),
  );
  incoming.push(
    ...mutations([{ ...saved[0]!, last_updated: '2026-10-18T01:00:00.000Z' }]),
  );
  const skipped: V1SyncMutation[] = [];
  await store.applyV1SyncPage(bulkScope, incoming, checkpoint(bulkScope), {
    replace: true,
    onStale: (item) => skipped.push(item),
  });
  check(skipped.length, incoming.length, 'one callback per stale mutation');
  const reported = new Set(skipped);
  check(
    incoming.every((item) => reported.has(item)),
    true,
    'all stale mutations reported',
  );
  await store.clearV1Scope(bulkScope);
  return [
    'many-stale-replacement',
    'cancellation-aborts-transaction',
    'account-and-deployment-isolation',
    'summary-rollback-and-metadata-invalidation',
    'places-atomic-replacement-zeroes-invalidation-and-deletion',
  ];
}

/** The live transport's own path to the store: resume, pushed results and a
 * reload, through `startLiveSession` and IndexedDB with a scripted Convex. */
export async function liveTransportChecks() {
  const scope = vectorScope('live-order');
  await store.clearV1Scope(scope);
  const card = (name: string, hour: number | null, id = '1') =>
    ({
      ...fixtures.activity,
      id,
      name,
      last_updated: hour === null ? null : `2026-10-18T0${hour}:00:00.000Z`,
      streams:
        hour === 1
          ? {
              ...fixtures.summary.metadata,
              generation: '00000000-0000-4000-8000-000000000001',
              revision: '1',
            }
          : fixtures.summary.metadata,
    }) as ActivityDTO;
  const stale = card('Stale', 1);
  await store.applyV1SyncPage(
    scope,
    mutations([card('Original', 1), card('Other', 1, '2')]),
    {
      ...checkpoint(scope),
      changesCursor: null,
      placesSyncReady: true,
      live: { sequence: 1, version: 'v' },
    },
    { expectedOwner: fixtures.owner },
  );
  await store.commitActivityResponse(
    scope,
    card('Edited', 2),
    undefined,
    new AbortController().signal,
    fixtures.owner,
  );
  await seedSummary(scope);

  const position = {
    owner: fixtures.owner,
    version: 'v',
    matchingVersion: 'm',
  };
  const feed = (sequence: number, upserts: ActivityDTO[], deletes: string[]) =>
    ({
      ...position,
      reload: false,
      more: false,
      sequence,
      upserts,
      deletes,
    }) as const;
  let following: { after: number; push: (result: unknown) => void } | undefined;
  const client = {
    query: async (
      query: Parameters<typeof getFunctionName>[0],
      args: { after: number | null },
    ) => {
      if (getFunctionName(query) === 'library:list')
        return {
          owner: fixtures.owner,
          page: [stale],
          isDone: true,
          continueCursor: '',
        };
      return args.after === null
        ? { ...position, reload: true, sequence: 10 }
        : feed(2, [stale], []);
    },
    onUpdate: (
      _query: unknown,
      { after }: { after: number },
      push: (result: unknown) => void,
    ) => {
      following = { after, push };
      return () => undefined;
    },
    close: () => undefined,
  } as unknown as LiveClient;

  const observed: string[] = [];
  let failure: Error | undefined;
  const stop = startLiveSession({
    url: '',
    scope,
    expectedOwner: fixtures.owner,
    queryClient: new QueryClient(),
    client,
    refresh: async () => undefined,
    isCurrent: () => true,
    onSyncing: () => undefined,
    onComplete: () => undefined,
    onActivityChanges: (changes) => {
      observed.push(
        ...changes.map((c) => `${c.operation}:${c.activityId}`).sort(),
      );
    },
    fallBack: (error) => {
      failure = error;
    },
  });
  // The session subscribes again only after it has committed and reported.
  const expectStore = async (
    after: number,
    names: Record<string, string>,
    reported: string[],
  ) => {
    for (let attempt = 0; following?.after !== after; attempt++) {
      if (failure) throw failure;
      if (attempt > 500) throw new Error(`Live did not reach ${after}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const activities = await store.getCachedActivityDTOs(scope);
    check(
      Object.fromEntries(activities.map((a) => [a.id, a.name] as const).sort()),
      names,
      `live ${after}: names`,
    );
    check(
      (await store.getV1SyncState(scope))?.live?.sequence,
      after,
      `live ${after}: cursor`,
    );
    check(observed.splice(0), reported, `live ${after}: observed`);
  };
  const expectSummary = async (message: string) =>
    check(
      [...(await store.getCachedStreamSummaries(scope, ['1'])).keys()],
      ['1'],
      message,
    );
  try {
    await expectStore(2, { '1': 'Edited', '2': 'Other' }, []);
    await expectSummary('stale card keeps the summary');
    following!.push(feed(3, [card('Equal', 2)], []));
    await expectStore(3, { '1': 'Equal', '2': 'Other' }, ['upsert:1']);
    following!.push(feed(4, [card('Later', 3)], []));
    await expectStore(4, { '1': 'Later', '2': 'Other' }, ['upsert:1']);
    following!.push(feed(5, [card('Undated', null)], []));
    await expectStore(5, { '1': 'Later', '2': 'Other' }, []);
    // Reload: the list is behind for one card and no longer has the other.
    following!.push({ ...position, reload: true, sequence: 10 });
    await expectStore(10, { '1': 'Later' }, ['delete:2']);
    await expectSummary('stale reload keeps the summary');
    following!.push(feed(11, [], ['1']));
    await expectStore(11, {}, ['delete:1']);
  } finally {
    stop();
  }
  return 'live-transport-revision-order';
}

/** Live failures on both sides of the first live commit, then the REST
 * fallback, through the production live session, REST sync, summary catch-up
 * and IndexedDB. Returns the requests each boundary cost. */
export async function liveFallbackChecks(size = 250) {
  const userId = fixtures.owner.userId;
  const scope = `auth:${userId}`;
  await store.clearV1Scope(scope);
  const metadata = fixtures.summary.metadata as StreamMetadata;
  const card = (index: number, revision = metadata.revision, hour = 1) =>
    ({
      ...fixtures.activity,
      id: String(1000 + index),
      last_updated: `2026-10-18T0${hour}:00:00.000Z`,
      streams: { ...metadata, revision },
    }) as ActivityDTO;
  let server = Array.from({ length: size }, (_, index) => card(index));
  const [kept, changed, removed] = server.map((activity) => activity.id) as [
    string,
    string,
    string,
  ];

  const requests = {
    changes: 0,
    activityPages: 0,
    photoPages: 0,
    summaryIds: 0,
    liveQueries: 0,
  };
  const taken = () => {
    const result = { ...requests };
    for (const key of Object.keys(requests) as (keyof typeof requests)[])
      requests[key] = 0;
    return result;
  };
  let failCatchUp = false;
  const meta = {
    owner: fixtures.owner,
    retention: {
      retentionDays: 30,
      cursorValidUntil: '2026-11-17T00:00:00.000Z',
    },
    freshness: { lastSummaryReconciledAt: null },
  };
  const restFetch = async (input: string) => {
    const url = new URL(input, location.origin);
    const cursor = url.searchParams.get('cursor');
    if (url.pathname === '/api/v1/sync/changes') {
      requests.changes++;
      if (failCatchUp) throw new Error('offline');
      return Response.json(
        envelope({ ...meta, items: [], nextCursor: cursor }),
      );
    }
    const resource = url.searchParams.get('resource');
    const start = Number(cursor ?? 0);
    const items =
      resource === 'activities' ? server.slice(start, start + 100) : [];
    if (resource === 'activities') requests.activityPages++;
    else requests.photoPages++;
    return Response.json(
      envelope({
        ...meta,
        resource,
        items,
        nextCursor:
          resource === 'activities' && start + 100 < server.length
            ? String(start + 100)
            : null,
        snapshotCursor:
          resource === 'activities' && !cursor ? 'snapshot' : null,
      }),
    );
  };
  const summaryFetch = async (input: string) => {
    const ids = new URL(input, location.origin).searchParams
      .get('ids')!
      .split(',');
    requests.summaryIds += ids.length;
    return Response.json(
      envelope({
        summaries: ids.map((id) => ({
          ...fixtures.summary,
          activity_id: id,
          metadata: server.find((activity) => activity.id === id)!.streams,
        })),
      }),
    );
  };

  const queryClient = new QueryClient();
  // As `OfflineSyncProvider` wires the REST sync.
  const restSync = () =>
    runV1Sync({
      scope,
      expectedOwner: fixtures.owner,
      fetchImpl: restFetch,
      onScopeReset: () => {
        clearStreamSummarySyncAttempts(userId);
        return reloadStreamSummaryScope(queryClient, userId);
      },
      onActivityChanges: async (changes) => {
        for (const change of changes) {
          if (change.operation === 'delete')
            await removeStreamSummaryActivity(
              queryClient,
              userId,
              change.activityId,
            );
          else
            await reconcileStreamSummaryMetadata(
              queryClient,
              userId,
              change.activityId,
              change.metadata,
            );
        }
      },
    });
  const summarySync = () =>
    syncStoredStreamSummaries({
      userId,
      athleteId: fixtures.owner.athleteId,
      signal: new AbortController().signal,
      fetchImpl: summaryFetch,
    });
  const summaryCount = async () =>
    (
      await store.getCachedStreamSummaries(
        scope,
        Array.from({ length: size }, (_, index) => String(1000 + index)),
      )
    ).size;

  /** One live session against a scripted Convex that fails in `mode`. */
  const liveUntilFailure = (mode: 'error' | 'timeout' | 'after-commit') =>
    new Promise<string>((resolve) => {
      const position = {
        owner: fixtures.owner,
        version: 'v',
        matchingVersion: 'm',
      };
      const client = {
        query: async (query: Parameters<typeof getFunctionName>[0]) => {
          requests.liveQueries++;
          if (mode === 'error') throw new Error('Convex unavailable');
          if (mode === 'timeout') return new Promise(() => undefined);
          if (getFunctionName(query) === 'library:list')
            return {
              owner: fixtures.owner,
              page: server,
              isDone: true,
              continueCursor: '',
            };
          return { ...position, reload: true, sequence: 10 };
        },
        onUpdate: (
          _query: unknown,
          _args: unknown,
          _push: unknown,
          onError: (error: Error) => void,
        ) => {
          window.setTimeout(() => onError(new Error('Connection lost')));
          return () => undefined;
        },
        close: () => undefined,
      } as unknown as LiveClient;
      const stop = startLiveSession({
        url: '',
        scope,
        expectedOwner: fixtures.owner,
        queryClient,
        client,
        timeoutMs: mode === 'timeout' ? 50 : 30_000,
        refresh: async () => undefined,
        isCurrent: () => true,
        onSyncing: () => undefined,
        onComplete: () => undefined,
        fallBack: (error) => {
          stop();
          resolve(error.message);
        },
      });
    });

  const measured: Record<string, ReturnType<typeof taken>> = {};
  await restSync();
  await summarySync();
  check(await summaryCount(), size, 'seeded summaries');
  taken();

  // Before any live write, the REST checkpoint still resumes.
  for (const mode of ['error', 'timeout'] as const) {
    const before = await store.getV1SyncState(scope);
    await liveUntilFailure(mode);
    check(await store.getV1SyncState(scope), before, `${mode}: checkpoint`);
    await restSync();
    await summarySync();
    check(await summaryCount(), size, `${mode}: summaries`);
    measured[`${mode} before a live write`] = taken();
    check(
      measured[`${mode} before a live write`],
      {
        changes: 1,
        activityPages: 0,
        photoPages: 0,
        summaryIds: 0,
        liveQueries: 1,
      },
      `${mode}: requests`,
    );
  }

  // After a live commit there is no REST cursor left to resume.
  await liveUntilFailure('after-commit');
  const live = await store.getV1SyncState(scope);
  check(
    [live?.changesCursor, live?.live?.sequence, live?.bootstrapComplete],
    [null, 10, true],
    'live commit: checkpoint',
  );
  check(await summaryCount(), size, 'live commit: summaries');
  measured['failure after a live commit'] = taken();
  // A later session that fails before writing leaves that checkpoint as it is:
  // a returning live library has no REST cursor either.
  await liveUntilFailure('error');
  check(await store.getV1SyncState(scope), live, 'returning live: checkpoint');
  measured['failure of a returning live library'] = taken();

  // The activity list moves on: one recording changed, one activity deleted.
  server = [server[0]!, card(1, '3', 2), ...server.slice(3)];
  for (const id of [kept, changed, removed])
    queryClient.setQueryData(streamSummaryQueryKey(userId, id), {
      summary: fixtures.summary.summary,
      metadata,
      requestedAgainst: metadata,
      status: 'ready',
      message: null,
      retryAt: null,
      pollStartedAt: 0,
      pollAttempts: 0,
    });
  const inMemory = () =>
    [kept, changed, removed].filter((id) =>
      queryClient.getQueryData(streamSummaryQueryKey(userId, id)),
    );

  failCatchUp = true;
  let failed = false;
  try {
    await restSync();
  } catch {
    failed = true;
  }
  failCatchUp = false;
  check(failed, true, 'failed replacement: error');
  check(await store.getV1SyncState(scope), live, 'failed replacement: state');
  check(await summaryCount(), size, 'failed replacement: summaries');
  check(inMemory(), [kept, changed, removed], 'failed replacement: in memory');
  measured['failed replacement'] = taken();

  await restSync();
  check(await summaryCount(), size - 2, 'replacement: summaries kept');
  check(inMemory(), [kept], 'replacement: in memory');
  await summarySync();
  check(await summaryCount(), size - 1, 'replacement: summaries refilled');
  measured['successful replacement'] = taken();
  check(
    measured['successful replacement'],
    {
      changes: 1,
      activityPages: Math.ceil(server.length / 100),
      photoPages: 1,
      summaryIds: 1,
      liveQueries: 0,
    },
    'replacement: requests',
  );

  // The next live load reads the library again and keeps the summaries too.
  await liveUntilFailure('after-commit');
  check(await summaryCount(), size - 1, 'next live load: summaries');
  measured['next live load'] = taken();
  return { activities: size, measured };
}

export async function inspectReopened() {
  for (const id of ['page-save-rollback', 'replacement-save-rollback']) {
    const scope = vectorScope(id);
    check(
      (await store.getCachedActivityDTOs(scope)).map((a) => a.id),
      ['1'],
      'reopened activities',
    );
    check(
      (await store.getCachedPhotoDTOs(scope)).map((a) => a.unique_id),
      ['photo:1'],
      'reopened photos',
    );
    check(
      (await store.getV1SyncState(scope))?.changesCursor,
      'old',
      'reopened checkpoint',
    );
  }
  return 'aborted-transactions-survive-reopen';
}
