'use client';

/** Ordered, page-atomic v1 synchronization for one account/deployment scope. */
import type { StreamMetadata } from '~/contracts/v1/activity-streams';
import type { SyncOwner } from '~/contracts/v1/sync-owner';
import {
  type ExpectedLibraryOwner,
  assertActivityOwner,
  assertPhotoOwner,
  assertSyncOwner,
  resolveExpectedOwner,
} from '~/lib/sync/owner';
import {
  type FetchLike,
  SyncRebootstrapRequiredError,
  drainSyncBootstrap,
  drainSyncChanges,
} from '~/lib/sync/v1-client';
import * as v1Store from '~/lib/sync/v1-store';
import {
  SyncCheckpointMovedError,
  type V1CheckpointToken,
  type V1SyncMutation,
  type V1SyncState,
  checkpointToken,
} from '~/lib/sync/v1-store';

export type V1SyncStoreDeps = Pick<
  typeof v1Store,
  'getV1SyncState' | 'applyV1SyncPage'
>;

export type V1SyncResult = {
  mode: 'bootstrap' | 'changes';
  activityUpserts: number;
  photoUpserts: number;
  activityDeletes: number;
  photoDeletes: number;
  cursor: string;
};

export type V1SyncOptions = {
  scope: string;
  /** Expected authenticated account owner. Derived from `auth:<userId>` when omitted. */
  expectedOwner?: ExpectedLibraryOwner;
  signal?: AbortSignal;
  /** Test overrides; production uses the real network and IndexedDB adapter. */
  store?: V1SyncStoreDeps;
  fetchImpl?: FetchLike;
  /** Fence dependent caches before a fresh bootstrap clears the scope. A
   * replacement of a completed library reports its changes instead. */
  onScopeReset?: () => void | Promise<void>;
  /** Observations are published only after the corresponding data commits. */
  onActivityChanges?: (
    changes: V1ActivityStreamChange[],
  ) => void | Promise<void>;
};

export type V1ActivityStreamChange = {
  activityId: string;
  operation: 'upsert' | 'delete';
  metadata?: StreamMetadata;
};

const nowIso = (): string => new Date().toISOString();
const observations = (items: V1SyncMutation[]): V1ActivityStreamChange[] =>
  items.flatMap((item) =>
    item.entityType === 'activity'
      ? [
          {
            activityId: item.id,
            operation: item.operation,
            metadata: item.activity?.streams,
          },
        ]
      : [],
  );

const emptyResult = (
  mode: V1SyncResult['mode'],
  cursor = '',
): V1SyncResult => ({
  mode,
  cursor,
  activityUpserts: 0,
  photoUpserts: 0,
  activityDeletes: 0,
  photoDeletes: 0,
});

function count(result: V1SyncResult, items: V1SyncMutation[]) {
  for (const item of items) {
    if (item.entityType === 'activity') {
      if (item.operation === 'upsert') result.activityUpserts++;
      else result.activityDeletes++;
    } else if (item.operation === 'upsert') result.photoUpserts++;
    else result.photoDeletes++;
  }
}

type Commit = (items: V1SyncMutation[], state: V1SyncState) => Promise<void>;

/** Commit a page and report only the changes the store actually took. */
async function commitPage(
  { scope, onActivityChanges }: V1SyncOptions,
  store: V1SyncStoreDeps,
  items: V1SyncMutation[],
  state: V1SyncState,
  applyOptions: Parameters<V1SyncStoreDeps['applyV1SyncPage']>[3],
): Promise<V1CheckpointToken> {
  const stale = new Set<V1SyncMutation>();
  const removed: string[] = [];
  const checkpoint = await store.applyV1SyncPage(scope, items, state, {
    ...applyOptions,
    onStale: (item) => stale.add(item),
    onRemoved: (id) => removed.push(id),
  });
  let taken = items.filter((item) => !stale.has(item));
  if (applyOptions?.replace) {
    // A snapshot and its catch-up can hold several cards for one activity.
    // Only the last one describes what was stored.
    const last = new Map(
      taken
        .filter((item) => item.entityType === 'activity')
        .map((item) => [item.id, item]),
    );
    taken = taken.filter(
      (item) => item.operation === 'delete' || last.get(item.id) === item,
    );
  }
  await onActivityChanges?.([
    ...observations(taken),
    ...removed.map((activityId) => ({
      activityId,
      operation: 'delete' as const,
    })),
  ]);
  return checkpoint;
}

function verifyPage(
  owner: ExpectedLibraryOwner | undefined,
  pageOwner: SyncOwner | undefined,
  items: V1SyncMutation[],
): ExpectedLibraryOwner | undefined {
  if (!owner) return undefined;
  const verified = assertSyncOwner(owner, pageOwner);
  const effective: ExpectedLibraryOwner =
    !owner.athleteId && verified?.athleteId
      ? { userId: owner.userId, athleteId: verified.athleteId }
      : owner;
  for (const item of items) {
    if (item.activity) assertActivityOwner(effective, item.activity);
    if (item.photo) assertPhotoOwner(effective, item.photo);
  }
  return effective;
}

async function catchUp(
  initial: V1SyncState,
  result: V1SyncResult,
  commit: Commit,
  options: V1SyncOptions,
  ownerRef: { current: ExpectedLibraryOwner | undefined },
): Promise<V1SyncState> {
  let state = initial;
  await drainSyncChanges(
    initial.changesCursor!,
    async (page) => {
      ownerRef.current = verifyPage(ownerRef.current, page.owner, page.items);
      // A cache created before place bundles existed needs one full snapshot.
      // Stage it before replacing the completed offline library.
      if (page.freshness.placeMatchingVersion && !state.placesSyncReady)
        throw new SyncRebootstrapRequiredError({ requestId: null });
      const caughtUp =
        page.items.length === 0 && page.nextCursor === state.changesCursor;
      state = {
        ...state,
        changesCursor: page.nextCursor,
        bootstrapComplete: caughtUp || state.bootstrapComplete,
        lastSyncAt: caughtUp ? nowIso() : state.lastSyncAt,
        updatedAt: nowIso(),
        placeMatchingVersion:
          page.freshness.placeMatchingVersion ?? state.placeMatchingVersion,
        ...(ownerRef.current?.athleteId
          ? { ownerAthleteId: ownerRef.current.athleteId }
          : {}),
      };
      await commit(page.items, state);
      count(result, page.items);
      result.cursor = page.nextCursor;
    },
    { ...options, expectedUserId: ownerRef.current?.userId },
  );
  return state;
}

/** The checkpoint this writer last read or committed (#647). */
type CheckpointRef = { current: V1CheckpointToken };

async function bootstrap(
  options: V1SyncOptions,
  store: V1SyncStoreDeps,
  ownerRef: { current: ExpectedLibraryOwner | undefined },
): Promise<V1SyncResult> {
  const { scope, signal, onScopeReset } = options;
  signal?.throwIfAborted();
  const previous = await store.getV1SyncState(scope);
  const checkpoint: CheckpointRef = { current: checkpointToken(previous) };
  // Initial/interrupted bootstraps persist partial pages, explicitly incomplete.
  // Completed libraries stay usable until their entire replacement is ready.
  const replacing =
    previous?.bootstrapComplete === true && previous.lastSyncAt !== null;
  const staged: V1SyncMutation[] = [];
  const result = emptyResult('bootstrap');
  let resetDone = false;
  let state: V1SyncState = {
    scope,
    bootstrapCursor: null,
    bootstrapComplete: false,
    changesCursor: null,
    lastSyncAt: null,
    updatedAt: nowIso(),
    placesSyncReady: undefined,
    ...(ownerRef.current?.athleteId
      ? { ownerAthleteId: ownerRef.current.athleteId }
      : {}),
  };
  const commit: Commit = async (items, pageState) => {
    signal?.throwIfAborted();
    if (replacing) {
      staged.push(...items);
    } else {
      // Defer clearing until the first server page passes owner verification,
      // preserving the last valid local data if the session has changed. The
      // clear commits with that page, and only if the checkpoint this pass
      // read is still stored: a library another tab completed meanwhile is
      // never erased by a delayed bootstrap (#647).
      const reset = !resetDone;
      if (reset) {
        await onScopeReset?.();
        signal?.throwIfAborted();
      }
      checkpoint.current = await commitPage(options, store, items, pageState, {
        reset,
        signal,
        expectedOwner: ownerRef.current,
        expectedCheckpoint: checkpoint.current,
      });
      resetDone = true;
    }
  };
  for (const resource of ['activities', 'photos'] as const) {
    await drainSyncBootstrap(
      resource,
      async (page) => {
        const items: V1SyncMutation[] =
          page.resource === 'activities'
            ? page.items.map((activity) => ({
                sequence: '0',
                entityType: 'activity',
                operation: 'upsert',
                id: activity.id,
                activity,
              }))
            : page.items.map((photo) => ({
                sequence: '0',
                entityType: 'photo',
                operation: 'upsert',
                id: photo.unique_id,
                photo,
              }));
        ownerRef.current = verifyPage(ownerRef.current, page.owner, items);
        if (page.snapshotCursor) state.bootstrapCursor = page.snapshotCursor;
        if (page.resource === 'activities')
          state.placesSyncReady =
            (state.placesSyncReady ?? true) &&
            Boolean(page.freshness.placeMatchingVersion);
        state = {
          ...state,
          updatedAt: nowIso(),
          placeMatchingVersion:
            page.freshness.placeMatchingVersion ?? state.placeMatchingVersion,
          ...(ownerRef.current?.athleteId
            ? { ownerAthleteId: ownerRef.current.athleteId }
            : {}),
        };
        await commit(items, state);
        count(result, items);
      },
      { ...options, expectedUserId: ownerRef.current?.userId },
    );
  }
  if (!state.bootstrapCursor)
    throw new Error('Missing bootstrap snapshot cursor');
  state.changesCursor = state.bootstrapCursor;
  state = await catchUp(state, result, commit, options, ownerRef);
  if (replacing) {
    signal?.throwIfAborted();
    // Fails if another tab committed since `previous` was read: its newer
    // library is kept and the next attempt starts from it.
    await commitPage(options, store, staged, state, {
      replace: true,
      signal,
      expectedOwner: ownerRef.current,
      expectedCheckpoint: checkpoint.current,
    });
  }
  return result;
}

/**
 * A rejected cursor triggers exactly one replacement attempt. Failed staging,
 * cancellation, owner mismatch, or IDB save leaves the completed
 * library/checkpoint intact. Initial partial bootstraps restart from a clean
 * scope only after the first page's owner is verified.
 */
export async function runV1Sync(options: V1SyncOptions): Promise<V1SyncResult> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await runV1SyncOnce(options);
    } catch (error) {
      // Another tab (or a fallback writer without Web Locks) committed or
      // cleared the checkpoint mid-pass. Nothing of this pass was kept past
      // that point; restart from the stored state.
      if (
        !(error instanceof SyncCheckpointMovedError) ||
        attempt >= CHECKPOINT_ATTEMPTS
      )
        throw error;
    }
  }
}

const CHECKPOINT_ATTEMPTS = 3;

async function runV1SyncOnce(options: V1SyncOptions): Promise<V1SyncResult> {
  const { scope, signal } = options;
  const store = options.store ?? v1Store;
  signal?.throwIfAborted();
  const state = await store.getV1SyncState(scope);
  const resolved = resolveExpectedOwner(scope, options.expectedOwner);
  const ownerRef: { current: ExpectedLibraryOwner | undefined } = {
    current:
      resolved && !resolved.athleteId && state?.ownerAthleteId
        ? { userId: resolved.userId, athleteId: state.ownerAthleteId }
        : resolved,
  };
  try {
    if (!state?.bootstrapComplete || !state.changesCursor)
      return await bootstrap(options, store, ownerRef);
    const result = emptyResult('changes', state.changesCursor);
    let expected = checkpointToken(state);
    await catchUp(
      state,
      result,
      async (items, checkpoint) => {
        signal?.throwIfAborted();
        expected = await commitPage(options, store, items, checkpoint, {
          signal,
          expectedOwner: ownerRef.current,
          expectedCheckpoint: expected,
        });
      },
      options,
      ownerRef,
    );
    return result;
  } catch (error) {
    if (error instanceof SyncRebootstrapRequiredError)
      return bootstrap(options, store, ownerRef);
    throw error;
  }
}
