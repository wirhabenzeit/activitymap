'use client';

import type { QueryClient } from '@tanstack/react-query';

import type { PhotoDTO } from '~/contracts/v1/photo';

import {
  LIVE_PAGE_SIZE,
  type LiveClient,
  LiveLibrary,
  createLiveClient,
} from './convex-live';
import { LibrarySyncNotReadyError, registerLibrarySync } from './library-sync';
import { setLiveDetailLoader } from './live-detail';
import {
  type SignalledLiveStore,
  coordinatedLiveStore,
  observedLiveStore,
} from './live-store';
import {
  type ExpectedLibraryOwner,
  SyncOwnerMismatchError,
  decodeJwtSubject,
  resolveExpectedOwner,
} from './owner';
import { setPlaceOverridesBridge } from './place-overrides-client';
import {
  SyncCheckpointMovedError,
  type V1CheckpointToken,
  type V1SyncState,
  applyV1SyncPage,
  checkpointToken,
  getCachedActivityDTOs,
  getV1SyncState,
} from './v1-store';
import type { V1ActivityStreamChange } from './v1-sync';

// The REST sync takes over if the library is not usable by then: resumed
// from the stored position, or its first page loaded.
export const LIVE_FIRST_PAGE_TIMEOUT_MS = 20_000;

/** The browser library store for one scope, as the live session uses it. */
function indexedDbLiveStore(
  scope: string,
  expectedOwner?: ExpectedLibraryOwner,
): SignalledLiveStore {
  // The checkpoint this session resumed from or last committed. A write by
  // another tab in between (a REST bootstrap, a sign-out clear) moves it and
  // fails the next commit instead of mixing two libraries (#647).
  let expected: V1CheckpointToken | undefined;
  return {
    cursor: async (signal) => {
      signal.throwIfAborted();
      const state = await getV1SyncState(scope);
      expected = checkpointToken(state);
      return state?.bootstrapComplete ? (state.live ?? null) : null;
    },
    apply: async ({ upserts, deletes, cursor, matchingVersion }, signal) => {
      const previous = await getV1SyncState(scope);
      if (expected !== undefined && checkpointToken(previous) !== expected)
        throw new SyncCheckpointMovedError();
      const now = new Date().toISOString();
      const state: V1SyncState = {
        scope,
        bootstrapCursor: null,
        bootstrapComplete: cursor
          ? true
          : (previous?.bootstrapComplete ?? false),
        // No REST cursor: a later REST sync starts with a bootstrap.
        changesCursor: null,
        lastSyncAt: cursor ? now : (previous?.lastSyncAt ?? null),
        updatedAt: now,
        placeMatchingVersion: matchingVersion,
        placesSyncReady: true,
        ...(expectedOwner?.athleteId
          ? { ownerAthleteId: expectedOwner.athleteId }
          : previous?.ownerAthleteId
            ? { ownerAthleteId: previous.ownerAthleteId }
            : {}),
        ...(cursor && { live: cursor }),
      };
      const stale = new Set<string>();
      // Sequence numbers in these mutations are diagnostic only.
      const sequence = String(cursor?.sequence ?? 0);
      expected = await applyV1SyncPage(
        scope,
        [
          ...upserts.map((activity) => ({
            sequence,
            entityType: 'activity' as const,
            operation: 'upsert' as const,
            id: activity.id,
            activity,
          })),
          ...deletes.map((id) => ({
            sequence,
            entityType: 'activity' as const,
            operation: 'delete' as const,
            id,
          })),
        ],
        state,
        {
          signal,
          expectedOwner,
          expectedCheckpoint: expected,
          onStale: (item) => stale.add(item.id),
        },
      );
      return stale;
    },
    heldIds: async (signal) => {
      signal.throwIfAborted();
      return (await getCachedActivityDTOs(scope)).map((item) => item.id);
    },
  };
}

/**
 * Wrap a JWT token fetcher so any token whose `sub` claim does not match the
 * tab's expected owner is rejected before it can ever authenticate a Convex
 * client (including on periodic 15-minute token refreshes).
 */
export function createVerifiedTokenFetcher(options: {
  expectedOwner?: ExpectedLibraryOwner;
  readToken: () => Promise<string | null>;
  isActive: () => boolean;
  onMismatch: (error: SyncOwnerMismatchError) => void;
}): () => Promise<string | null> {
  return async () => {
    if (!options.isActive()) return null;
    const token = await options.readToken();
    if (!options.isActive()) return null;
    if (!token) return null;
    if (options.expectedOwner) {
      const subject = decodeJwtSubject(token);
      if (subject !== options.expectedOwner.userId) {
        options.onMismatch(
          new SyncOwnerMismatchError(
            'Live session token belongs to a different account.',
          ),
        );
        return null;
      }
    }
    return token;
  };
}

/** The library writer ended this session (account retired or replaced). */
const fenced = (error: Error) =>
  error.name === 'AbortError' || error instanceof LibrarySyncNotReadyError;

/**
 * Run a live preview owner's library from Convex: resume the browser library
 * store from its change-feed position (or load it once) and follow new
 * changes. Convex pushes changes, so nothing polls. The session registers as
 * the scope's library writer, and every store read and write runs through
 * that writer, serialized with edit responses and fenced by account cleanup.
 * Any failure (token rejected, query error, not ready in time) stops the
 * session and calls `fallBack`; being fenced only stops it.
 * Returns a function that stops the session.
 */
export function startLiveSession(options: {
  url: string;
  scope: string;
  expectedOwner?: ExpectedLibraryOwner;
  queryClient: QueryClient;
  /** Re-read the committed library snapshot. */
  refresh: () => Promise<void>;
  isCurrent: () => boolean;
  onSyncing: () => void;
  /** The library is current. `photos` reads the owner's photo list from
   * Convex for as long as the session runs. */
  onComplete: (signal: AbortSignal, photos: () => Promise<PhotoDTO[]>) => void;
  /** Activities were added or changed after the first catch-up. */
  onChange?: (signal: AbortSignal) => void;
  /** Photos may have changed after the first catch-up: the feed reported
   * photo changes, or the library was loaded again. */
  onPhotoChange?: (signal: AbortSignal) => void;
  /** Activities committed to the store, with their stream metadata, so
   * chart data loaded for an earlier recording can be dropped. */
  onActivityChanges?: (
    changes: V1ActivityStreamChange[],
  ) => void | Promise<void>;
  /** A token or live payload belonged to a different account. Never falls back to REST. */
  onOwnerMismatch?: (error: SyncOwnerMismatchError) => void;
  /** Another writer replaced or cleared the stored library during the
   * session. Restart from the stored state; falls back to REST if omitted. */
  onCheckpointMoved?: (error: SyncCheckpointMovedError) => void;
  fallBack: (error: Error) => void;
  fetchToken?: () => Promise<string | null>;
  client?: LiveClient;
  timeoutMs?: number;
}): () => void {
  const { scope } = options;
  const expectedOwner = resolveExpectedOwner(scope, options.expectedOwner);
  const session = new AbortController();
  let stopped = false;
  let completed = false;
  let live: LiveLibrary | null = null;
  let releaseDetailLoader: (() => void) | null = null;
  let releasePlaceOverrides: (() => void) | null = null;
  // Registered first: store operations below run through this writer.
  const unregister = registerLibrarySync(options.queryClient, scope, () =>
    options.refresh(),
  );
  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timeout);
    session.abort();
    releaseDetailLoader?.();
    releaseDetailLoader = null;
    releasePlaceOverrides?.();
    releasePlaceOverrides = null;
    unregister();
    live?.dispose();
  };
  const fail = (error: Error) => {
    if (stopped) return;
    stop();
    if (fenced(error)) return;
    if (error instanceof SyncOwnerMismatchError) {
      options.onOwnerMismatch?.(error);
      return;
    }
    if (
      error instanceof SyncCheckpointMovedError &&
      options.onCheckpointMoved
    ) {
      options.onCheckpointMoved(error);
      return;
    }
    options.fallBack(error);
  };
  const timeout = window.setTimeout(
    () => fail(new Error('The live library was not ready in time')),
    options.timeoutMs ?? LIVE_FIRST_PAGE_TIMEOUT_MS,
  );
  options.onSyncing();
  const readToken =
    options.fetchToken ??
    (async () => {
      const { authClient } = await import('~/lib/auth-client');
      return (await authClient.token()).data?.token ?? null;
    });
  const fetchVerifiedToken = createVerifiedTokenFetcher({
    expectedOwner,
    readToken,
    isActive: () => !stopped && options.isCurrent(),
    onMismatch: fail,
  });
  const client =
    options.client ??
    createLiveClient(options.url, fetchVerifiedToken, (authenticated) => {
      if (!authenticated)
        fail(new Error('Convex did not accept the session token'));
    });
  live = new LiveLibrary(
    client,
    coordinatedLiveStore(
      options.queryClient,
      scope,
      observedLiveStore(
        indexedDbLiveStore(scope, expectedOwner),
        async (changes) => {
          if (!stopped && options.isCurrent())
            await options.onActivityChanges?.(changes);
        },
      ),
    ),
    {
      onReady: () => window.clearTimeout(timeout),
      onComplete: () => {
        if (stopped || !options.isCurrent()) return;
        options.refresh().then(
          () => {
            if (stopped || !options.isCurrent()) return;
            completed = true;
            const current = live;
            options.onComplete(session.signal, () =>
              current ? current.photos() : Promise.resolve([]),
            );
          },
          (error: unknown) =>
            fail(error instanceof Error ? error : new Error(String(error))),
        );
      },
      onChange: () => {
        if (completed && !stopped && options.isCurrent())
          options.onChange?.(session.signal);
      },
      onPhotoChange: () => {
        if (completed && !stopped && options.isCurrent())
          options.onPhotoChange?.(session.signal);
      },
      onError: fail,
    },
    LIVE_PAGE_SIZE,
    expectedOwner,
  );
  const current = live;
  releaseDetailLoader = setLiveDetailLoader(scope, (id) =>
    current.activity(id),
  );
  if (client.placeOverrides) {
    releasePlaceOverrides = setPlaceOverridesBridge(
      scope,
      client.placeOverrides,
    );
  }
  return stop;
}
