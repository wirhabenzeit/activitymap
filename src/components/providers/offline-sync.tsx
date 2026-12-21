'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import type { PhotoDTO } from '~/contracts/v1/photo';
import {
  ACCOUNT_DELETED_STORAGE_KEY,
  clearDeletedAccountData,
  registerAccountDeletionCleanup,
} from '~/lib/account-deletion';
import {
  StreamSummaryBatchError,
  type StreamSummaryResult,
  mergeStoredStreamSummaryResult,
  reconcileStreamSummaryMetadata,
  reloadStreamSummaryScope,
  removeStreamSummaryActivity,
  removeStreamSummaryScope,
  streamSummaryQueryKey,
} from '~/lib/activity-stream-summary';
import { isGalleryFixtureActive } from '~/lib/gallery-fixture';
import { hasStoredLibraryAccess } from '~/lib/stored-library-access';
import {
  retainConfirmedAccount,
  retainVerifiedAccountSession,
} from '~/lib/sync/account-retention';
import {
  clearBrowserSyncStatus,
  updateBrowserSyncStatus,
  useBrowserSyncStatus,
} from '~/lib/sync/browser-status';
import {
  createPeriodicGate,
  followLibraryLeader,
  holdLibraryLease,
  requestLeaderSync,
  serveLibraryFollowers,
} from '~/lib/sync/library-lease';
import {
  authenticatedLibraryScope,
  disposeLibraryScope,
  getLibraryOwner,
} from '~/lib/sync/library-owner';
import {
  registerLibrarySync,
  requestLibrarySync,
  retireLibrarySync,
  waitForRetiredLibrarySync,
} from '~/lib/sync/library-sync';
import { syncLivePhotos } from '~/lib/sync/live-photos';
import { createLiveOwnerRecovery } from '~/lib/sync/live-recovery';
import { startLiveSession } from '~/lib/sync/live-session';
import {
  type ExpectedLibraryOwner,
  SyncOwnerMismatchError,
} from '~/lib/sync/owner';
import {
  SESSION_CHANGED_STORAGE_KEY,
  type VerifiedSessionResult,
  notifySessionChanged,
  verifyActiveSession,
} from '~/lib/sync/session-verify';
import {
  clearStreamSummarySyncAttempts,
  syncStoredStreamSummaries,
} from '~/lib/sync/stream-summary-sync';
import { SyncApiError } from '~/lib/sync/v1-client';
import {
  OfflineCacheUpgradeBlockedError,
  clearRetiredGuestScopes,
  clearV1Scope,
  deleteLegacyOfflineDatabase,
} from '~/lib/sync/v1-store';
import { type V1ActivityStreamChange, runV1Sync } from '~/lib/sync/v1-sync';
import { useShallowStore } from '~/store';
import type { InitialAuth } from '~/store/auth';

const LIBRARY_SYNC_INTERVAL_MS = 2 * 60_000;
const SAME_OWNER_RECOVERY_COOLDOWN_MS = 5_000;
const LIVE_RESTART_DELAY_MS = 1_000;

/** Owns authenticated network writes. Views observe committed library snapshots. */
export function OfflineSyncProvider({
  initialAuth,
}: {
  /** An SSR payload triggers one authoritative fresh-load session check. */
  initialAuth?: InitialAuth;
}) {
  const previousUserIdRef = useRef<string | undefined>(undefined);
  const sessionLifecycleStartedRef = useRef(false);
  const freshSessionRef = useRef<{
    userId: string | null;
    authSession: number;
    settled: boolean;
  } | null>(null);
  const retentionRef = useRef<Promise<void>>(Promise.resolve());
  const summaryRetryAtRef = useRef(new Map<string, number>());
  const summariesRef = useRef(new Map<string, Promise<void>>());
  const sessionVerifyRef = useRef(
    new Map<string, Promise<VerifiedSessionResult>>(),
  );
  const sameOwnerRecoveryAtRef = useRef(new Map<string, number>());
  const queryClient = useQueryClient();
  const {
    userId,
    athleteId,
    authSession,
    convexLiveUrl,
    isInitialized,
    isGuest,
    storedLibraryAccess,
    initializeAuth,
  } = useShallowStore((state) => ({
    userId: state.user?.id,
    athleteId: state.user?.athleteId,
    authSession: state.authSession,
    convexLiveUrl: state.user?.convexLive?.url,
    isInitialized: state.isInitialized,
    isGuest: state.isGuest,
    storedLibraryAccess: hasStoredLibraryAccess(state.user),
    initializeAuth: state.initializeAuth,
  }));

  const clearAccount = useCallback(
    (departingUserId: string) => {
      const scope = authenticatedLibraryScope(departingUserId);
      disposeLibraryScope(queryClient, scope);
      clearBrowserSyncStatus(departingUserId);
      return retireLibrarySync(queryClient, scope, async () => {
        // The coordinator has aborted and drained the writer before erasing disk.
        await summariesRef.current.get(departingUserId);
        clearStreamSummarySyncAttempts(departingUserId);
        summaryRetryAtRef.current.delete(departingUserId);
        await removeStreamSummaryScope(queryClient, departingUserId);
        await clearV1Scope(scope);
        const queries = {
          predicate: (query: { queryKey: readonly unknown[] }) =>
            [
              'first-summary-fetch',
              'first-summary-import',
              'ingestion-status',
            ].includes(String(query.queryKey[0])) &&
            query.queryKey[1] === departingUserId,
        };
        await queryClient.cancelQueries(queries);
        queryClient.removeQueries(queries);
      });
    },
    [queryClient],
  );

  const queueRetention = useCallback(
    <T,>(operation: () => Promise<T>): Promise<T> => {
      const task = retentionRef.current.then(operation);
      retentionRef.current = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    },
    [],
  );

  const isSessionCurrent = useCallback(
    (expectedUserId: string, expectedSession: number, signal?: AbortSignal) => {
      const state = useShallowStore.getState();
      return (
        !signal?.aborted &&
        !state.isGuest &&
        state.user?.id === expectedUserId &&
        state.authSession === expectedSession
      );
    },
    [],
  );

  const reconcileSessionOwner = useCallback(
    async (
      expectedUserId: string,
      expectedSession: number,
      options: {
        signal?: AbortSignal;
        onSameOwnerRecovery?: () => void;
      } = {},
    ): Promise<VerifiedSessionResult> => {
      const key = `${expectedUserId}\u0000${expectedSession}`;
      let pending = sessionVerifyRef.current.get(key);
      if (!pending) {
        pending = verifyActiveSession(expectedUserId).finally(() => {
          if (sessionVerifyRef.current.get(key) === pending) {
            sessionVerifyRef.current.delete(key);
          }
        });
        sessionVerifyRef.current.set(key, pending);
      }
      const verified = await pending;
      if (!isSessionCurrent(expectedUserId, expectedSession, options.signal)) {
        return verified;
      }
      if (verified.status === 'signed_out') {
        initializeAuth({ currentUser: null });
        return verified;
      }
      if (verified.status === 'replaced') {
        initializeAuth({ currentUser: verified.user });
        return verified;
      }
      if (verified.status === 'indeterminate') {
        updateBrowserSyncStatus(expectedUserId, {
          phase: navigator.onLine ? 'error' : 'offline',
          error:
            'Could not verify your signed-in account. Your cached data remains available; retry when connected.',
          retryAt: verified.retryAt,
        });
        return verified;
      }
      const now = Date.now();
      const lastRecovery = sameOwnerRecoveryAtRef.current.get(key) ?? 0;
      if (
        options.onSameOwnerRecovery &&
        now - lastRecovery >= SAME_OWNER_RECOVERY_COOLDOWN_MS
      ) {
        sameOwnerRecoveryAtRef.current.set(key, now);
        options.onSameOwnerRecovery();
      } else if (options.onSameOwnerRecovery) {
        updateBrowserSyncStatus(expectedUserId, {
          phase: navigator.onLine ? 'error' : 'offline',
          error:
            'Could not verify your signed-in account. Your cached data remains available; retry when connected.',
          retryAt: null,
        });
      }
      return verified;
    },
    [initializeAuth, isSessionCurrent],
  );

  // Profiles are optional resumable follow-up work. A library refresh must
  // not wait for every profile in a large account to download.
  const startSummarySync = useCallback(
    (
      currentUserId: string,
      currentAthleteId: string | null | undefined,
      currentSession: number,
      signal: AbortSignal,
      isCurrent: () => boolean,
    ) => {
      if (
        !summariesRef.current.has(currentUserId) &&
        (summaryRetryAtRef.current.get(currentUserId) ?? 0) <= Date.now()
      ) {
        const task = syncStoredStreamSummaries({
          userId: currentUserId,
          athleteId: currentAthleteId,
          signal,
          onResults: (results) => {
            if (!isCurrent()) return;
            for (const [id, result] of results) {
              const queryKey = streamSummaryQueryKey(currentUserId, id);
              if (queryClient.getQueryState(queryKey)) {
                queryClient.setQueryData<StreamSummaryResult>(
                  queryKey,
                  (current) => mergeStoredStreamSummaryResult(current, result),
                );
              }
            }
          },
        })
          .then(() => {
            summaryRetryAtRef.current.delete(currentUserId);
          })
          .catch(async (error: unknown) => {
            if (!isCurrent()) return;
            if (error instanceof SyncOwnerMismatchError) {
              await reconcileSessionOwner(currentUserId, currentSession, {
                signal,
              });
              return;
            }
            if (
              error instanceof StreamSummaryBatchError &&
              error.status === 401
            ) {
              if (isCurrent()) initializeAuth({ currentUser: null });
              return;
            }
            summaryRetryAtRef.current.set(
              currentUserId,
              error instanceof StreamSummaryBatchError && error.retryAt !== null
                ? error.retryAt
                : Date.now() + 60_000,
            );
            console.warn(
              'Profile downloads paused; missing summaries will be retried on the next sync.',
              error,
            );
          })
          .finally(() => {
            if (summariesRef.current.get(currentUserId) === task) {
              summariesRef.current.delete(currentUserId);
            }
          });
        summariesRef.current.set(currentUserId, task);
      }
    },
    [initializeAuth, queryClient, reconcileSessionOwner],
  );

  // Chart data held in memory belongs to the stream metadata it was loaded
  // for: drop it when a synced activity's recording changed or it was deleted.
  const reconcileSummaries = useCallback(
    async (
      currentUserId: string,
      changes: V1ActivityStreamChange[],
      checkCurrent: () => void,
    ) => {
      for (const change of changes) {
        checkCurrent();
        if (change.operation === 'delete') {
          await removeStreamSummaryActivity(
            queryClient,
            currentUserId,
            change.activityId,
          );
        } else {
          await reconcileStreamSummaryMetadata(
            queryClient,
            currentUserId,
            change.activityId,
            change.metadata,
          );
        }
      }
    },
    [queryClient],
  );

  const runSync = useCallback(
    async (
      currentUserId: string,
      currentAthleteId: string | null | undefined,
      currentSession: number,
      signal: AbortSignal,
    ) => {
      const isCurrent = () =>
        isSessionCurrent(currentUserId, currentSession, signal);
      const checkCurrent = () => {
        signal.throwIfAborted();
        if (!isCurrent())
          throw new DOMException('The library session changed', 'AbortError');
      };
      checkCurrent();
      if (!navigator.onLine) {
        updateBrowserSyncStatus(currentUserId, { phase: 'offline' });
        throw new Error('Connect to the internet to sync your library.');
      }
      const retryAt =
        useBrowserSyncStatus.getState().byUser[currentUserId]?.retryAt;
      if (retryAt && retryAt > Date.now())
        throw new Error('Library sync is waiting before retrying.');
      const scope = authenticatedLibraryScope(currentUserId);
      const expectedOwner: ExpectedLibraryOwner = {
        userId: currentUserId,
        athleteId: currentAthleteId ?? null,
      };
      updateBrowserSyncStatus(currentUserId, {
        phase: 'syncing',
        error: null,
        retryAt: null,
      });
      try {
        await runV1Sync({
          scope,
          expectedOwner,
          signal,
          onScopeReset: () => {
            checkCurrent();
            clearStreamSummarySyncAttempts(currentUserId);
            return reloadStreamSummaryScope(queryClient, currentUserId);
          },
          onActivityChanges: (changes) =>
            reconcileSummaries(currentUserId, changes, checkCurrent),
        });
        checkCurrent();
        const owner = getLibraryOwner(queryClient, scope);
        await owner.refresh();
        checkCurrent();
        updateBrowserSyncStatus(currentUserId, {
          phase: 'ready',
          lastSuccess:
            owner.getSnapshot().syncState?.lastSyncAt ??
            new Date().toISOString(),
          error: null,
        });
        void deleteLegacyOfflineDatabase()
          .then((result) => {
            if (result === 'blocked' || result === 'failed')
              console.warn(
                `Legacy offline cache cleanup ${result}; it will be retried.`,
              );
          })
          .catch(() => undefined);

        startSummarySync(
          currentUserId,
          currentAthleteId,
          currentSession,
          signal,
          isCurrent,
        );
      } catch (error) {
        if (isCurrent()) {
          if (error instanceof SyncOwnerMismatchError) {
            let shouldRecover = false;
            await reconcileSessionOwner(currentUserId, currentSession, {
              signal,
              onSameOwnerRecovery: () => {
                shouldRecover = true;
              },
            });
            if (shouldRecover && isCurrent()) {
              // Schedule after this pass's finally clears `registration.running`.
              window.setTimeout(() => {
                if (isSessionCurrent(currentUserId, currentSession)) {
                  void requestLibrarySync(queryClient, scope).catch(
                    () => undefined,
                  );
                }
              }, 0);
            }
            throw error;
          }
          updateBrowserSyncStatus(currentUserId, {
            phase: navigator.onLine ? 'error' : 'offline',
            error:
              error instanceof OfflineCacheUpgradeBlockedError
                ? error.message
                : error instanceof SyncApiError && error.status === 401
                  ? 'Sign in again to download ActivityMap changes.'
                  : error instanceof SyncApiError &&
                      error.code === 'unreadable_response'
                    ? 'The library download was unreadable. Retry Sync now. Your cached data is preserved.'
                    : error instanceof SyncApiError &&
                        error.code === 'invalid_sync_page'
                      ? 'The server returned an incompatible library update. Reload ActivityMap and retry Sync now.'
                      : error instanceof DOMException &&
                          error.name === 'QuotaExceededError'
                        ? 'Browser storage is full. Free space on this device and retry Sync now.'
                        : 'Could not download ActivityMap changes. Your cached data remains available; retry when connected.',
            retryAt: error instanceof SyncApiError ? error.retryAt : null,
          });
          if (error instanceof SyncApiError && error.status === 401)
            initializeAuth({ currentUser: null });
        }
        throw error;
      }
    },
    [
      initializeAuth,
      isSessionCurrent,
      queryClient,
      reconcileSessionOwner,
      reconcileSummaries,
      startSummarySync,
    ],
  );

  // Needs no session or network: no account can read these any more.
  useEffect(() => {
    void clearRetiredGuestScopes().catch((error: unknown) => {
      console.warn('Retired share cache cleanup failed; it is retried.', error);
    });
  }, []);

  useEffect(() => {
    const unregister = registerAccountDeletionCleanup(async (deletedUserId) => {
      const pending = clearAccount(deletedUserId);
      if (useShallowStore.getState().user?.id === deletedUserId) {
        previousUserIdRef.current = undefined;
        initializeAuth({ currentUser: null });
      }
      await pending;
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_CHANGED_STORAGE_KEY && event.newValue) {
        const state = useShallowStore.getState();
        if (
          state.isInitialized &&
          !state.isGuest &&
          state.user?.id &&
          navigator.onLine
        ) {
          void reconcileSessionOwner(state.user.id, state.authSession).catch(
            () => undefined,
          );
        }
        return;
      }
      if (event.key !== ACCOUNT_DELETED_STORAGE_KEY || !event.newValue) return;
      try {
        const value: unknown = JSON.parse(event.newValue);
        if (
          typeof value === 'object' &&
          value &&
          'userId' in value &&
          typeof value.userId === 'string'
        ) {
          void clearDeletedAccountData(value.userId).catch(() => undefined);
        }
      } catch {
        /* Ignore malformed cross-tab notifications. */
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      unregister();
      window.removeEventListener('storage', onStorage);
    };
  }, [clearAccount, initializeAuth, reconcileSessionOwner]);

  // SSR is authoritative only when it came from the network: an offline shell
  // can contain an older initialAuth payload. Confirm every fresh non-guest
  // session before sweeping storage, and retry while the result is inconclusive.
  useEffect(() => {
    if (!initialAuth || !isInitialized || isGuest || isGalleryFixtureActive())
      return;
    const state = useShallowStore.getState();
    const expected = (freshSessionRef.current ??= {
      userId: state.user?.id ?? null,
      authSession: state.authSession,
      settled: false,
    });
    if (expected.settled) return;

    let disposed = false;
    let running = false;
    const isExpectedSession = () => {
      const current = useShallowStore.getState();
      return (
        !current.isGuest &&
        (current.user?.id ?? null) === expected.userId &&
        current.authSession === expected.authSession
      );
    };
    const retry = () => void confirm();
    const retryVisible = () => {
      if (document.visibilityState === 'visible') retry();
    };
    const interval = window.setInterval(retryVisible, LIBRARY_SYNC_INTERVAL_MS);
    const stop = () => {
      window.clearInterval(interval);
      window.removeEventListener('online', retry);
      window.removeEventListener('activitymap:retry-browser-sync', retry);
      document.removeEventListener('visibilitychange', retryVisible);
    };
    async function confirm() {
      if (disposed || expected.settled || running || !navigator.onLine) return;
      running = true;
      try {
        const key = `${expected.userId ?? ''}\u0000${expected.authSession}`;
        let pending = sessionVerifyRef.current.get(key);
        if (!pending) {
          pending = verifyActiveSession(expected.userId ?? '').finally(() => {
            if (sessionVerifyRef.current.get(key) === pending) {
              sessionVerifyRef.current.delete(key);
            }
          });
          sessionVerifyRef.current.set(key, pending);
        }
        // Effect replay in Strict Mode joins this request instead of aborting
        // it and issuing a second one. A disposed effect only ignores the result.
        const verified = await pending;
        if (disposed) return;
        if (!isExpectedSession()) {
          expected.settled = true;
          stop();
          return;
        }
        if (verified.status === 'indeterminate') {
          if (expected.userId && hasStoredLibraryAccess(state.user)) {
            updateBrowserSyncStatus(expected.userId, {
              phase: navigator.onLine ? 'error' : 'offline',
              error:
                'Could not verify your signed-in account. Your cached data remains available; retry when connected.',
              retryAt: verified.retryAt,
            });
          }
          return;
        }

        const confirmedUser =
          verified.status === 'signed_out' ? null : verified.user;
        if (
          verified.status !== 'same_owner' ||
          state.user?.stravaConnected !== confirmedUser?.stravaConnected
        ) {
          notifySessionChanged();
        }

        // Fence the old in-memory session before any asynchronous disk work.
        if (verified.status === 'signed_out') {
          initializeAuth({ currentUser: null });
        } else if (verified.status === 'replaced') {
          initializeAuth({ currentUser: verified.user });
        } else {
          const current = useShallowStore.getState().user;
          initializeAuth({
            currentUser: current
              ? { ...current, ...verified.user }
              : verified.user,
          });
        }
        await queueRetention(() =>
          retainVerifiedAccountSession(verified, {
            clearAccount,
            departingUserId: expected.userId ?? undefined,
          }),
        );
        expected.settled = true;
        stop();
      } catch (error) {
        if (!disposed) {
          console.warn(
            'Account cache cleanup failed; it will be retried when the session is checked again.',
            error,
          );
        }
      } finally {
        running = false;
      }
    }

    window.addEventListener('online', retry);
    window.addEventListener('activitymap:retry-browser-sync', retry);
    document.addEventListener('visibilitychange', retryVisible);
    retry();
    return () => {
      disposed = true;
      stop();
    };
  }, [
    clearAccount,
    initialAuth,
    initializeAuth,
    isGuest,
    isInitialized,
    queueRetention,
  ]);

  useEffect(() => {
    const activeUserId =
      isInitialized && !isGuest && storedLibraryAccess ? userId : undefined;
    const activeAthleteId =
      activeUserId && athleteId !== null && athleteId !== undefined
        ? String(athleteId)
        : null;
    const activeAuthSession = authSession;
    const lifecycleStarted = sessionLifecycleStartedRef.current;
    if (isInitialized) sessionLifecycleStartedRef.current = true;
    const previous = previousUserIdRef.current;
    previousUserIdRef.current = activeUserId;
    if (isInitialized && lifecycleStarted && previous !== activeUserId) {
      // Later in-tab changes come from an explicit action or #646's verified
      // reconciliation. The initial effect deliberately waits for the fresh
      // network check above so an offline reopen never triggers this sweep.
      void queueRetention(() =>
        retainConfirmedAccount(
          activeUserId ? { id: activeUserId, stravaConnected: true } : null,
          { clearAccount, departingUserId: previous },
        ),
      ).catch(() => undefined);
    }
    if (!activeUserId) return;

    const scope = authenticatedLibraryScope(activeUserId);
    const expectedOwner: ExpectedLibraryOwner = {
      userId: activeUserId,
      athleteId: activeAthleteId,
    };
    const owner = getLibraryOwner(queryClient, scope);
    const releaseOwner = owner.retain();
    let mounted = true;
    const sessionStillActive = () =>
      mounted && isSessionCurrent(activeUserId, activeAuthSession);
    void owner
      .load()
      .then(() => {
        const lastSuccess = owner.getSnapshot().syncState?.lastSyncAt;
        if (
          sessionStillActive() &&
          lastSuccess &&
          !useBrowserSyncStatus.getState().byUser[activeUserId]?.lastSuccess
        )
          updateBrowserSyncStatus(activeUserId, { lastSuccess });
      })
      .catch(() => undefined);

    if (isGalleryFixtureActive()) {
      return () => {
        mounted = false;
        releaseOwner();
      };
    }

    // One tab per library runs the network sync (#647). This tab leads while
    // it holds the scope's writer lease; it follows while another tab does.
    const lead = () => {
      let leading = true;
      const isLeading = () => leading && sessionStillActive();
      const stops: (() => void)[] = [];
      // Polls from this tab and from visible followers share one gate, so a
      // hidden leader keeps a visible follower current without extra polls.
      const periodic = createPeriodicGate(LIBRARY_SYNC_INTERVAL_MS / 2);
      const visible = () => document.visibilityState === 'visible';
      // Live sessions also run profile and photo follow-ups for followers.
      let liveFollowUps: (() => void) | null = null;

      // The REST sync: bootstrap, then poll the change feed.
      const startRest = () => {
        const unregister = registerLibrarySync(queryClient, scope, (signal) =>
          runSync(activeUserId, activeAthleteId, activeAuthSession, signal),
        );
        const sync = () => {
          void requestLibrarySync(queryClient, scope).catch(() => undefined);
        };
        const offline = () =>
          updateBrowserSyncStatus(activeUserId, { phase: 'offline' });
        // Backend jobs publish encounters and other server-side changes through
        // the changes feed; poll it gently while the page is visible.
        const syncVisible = () => {
          if (visible()) sync();
        };
        const interval = window.setInterval(() => {
          if (visible() && periodic.claim()) sync();
        }, LIBRARY_SYNC_INTERVAL_MS);
        periodic.claim();
        sync();
        document.addEventListener('visibilitychange', syncVisible);
        window.addEventListener('online', sync);
        window.addEventListener('offline', offline);
        window.addEventListener('activitymap:retry-browser-sync', sync);
        return () => {
          window.clearInterval(interval);
          document.removeEventListener('visibilitychange', syncVisible);
          window.removeEventListener('online', sync);
          window.removeEventListener('offline', offline);
          window.removeEventListener('activitymap:retry-browser-sync', sync);
          unregister();
        };
      };

      // Live preview owners read from Convex; any capability/transport failure
      // falls back to REST, while owner mismatches stop and verify the session
      // via an independent recovery controller that survives inconclusive checks.
      const startLive = (url: string) => {
        let currentStop: (() => void) | null = null;
        let restartTimer: number | undefined;
        const stopCurrent = () => {
          const stop = currentStop;
          currentStop = null;
          stop?.();
        };
        const launchLiveSession = () => {
          stopCurrent();
          // Convex pushes library changes, but profile downloads still need the
          // REST sync's triggers: after new activities, and as retries.
          let liveSignal: AbortSignal | null = null;
          const summaries = () => {
            if (liveSignal && !liveSignal.aborted && isLeading())
              startSummarySync(
                activeUserId,
                activeAthleteId,
                activeAuthSession,
                liveSignal,
                isLeading,
              );
          };
          const summariesVisible = () => {
            if (document.visibilityState === 'visible') summaries();
          };
          // Photos are not part of the library feed: read the photo list from
          // Convex once the library is current, and again when the feed reports
          // photo changes. A request made during a run starts one more run after
          // it.
          let listPhotos: (() => Promise<PhotoDTO[]>) | null = null;
          let photosRunning = false;
          let photosRequested = false;
          const photos = () => {
            const signal = liveSignal;
            const list = listPhotos;
            if (!signal || signal.aborted || !list || !isLeading()) return;
            if (photosRunning) {
              photosRequested = true;
              return;
            }
            photosRunning = true;
            photosRequested = false;
            void syncLivePhotos({
              scope,
              expectedOwner,
              signal,
              list,
              commit: (write) => requestLibrarySync(queryClient, scope, write),
            })
              .catch((error: unknown) => {
                if (error instanceof SyncOwnerMismatchError) {
                  if (isLeading()) {
                    stopCurrent();
                    void recovery.onOwnerMismatch();
                  }
                  return;
                }
                if (!signal.aborted)
                  console.warn(
                    'Photo download paused; it is retried with the next change.',
                    error,
                  );
              })
              .finally(() => {
                photosRunning = false;
                if (photosRequested && !signal.aborted) photos();
              });
          };
          const followUps = () => {
            summaries();
            photos();
          };
          liveFollowUps = followUps;
          const interval = window.setInterval(() => {
            if (visible() && periodic.claim()) summaries();
          }, LIBRARY_SYNC_INTERVAL_MS);
          document.addEventListener('visibilitychange', summariesVisible);
          window.addEventListener('online', followUps);
          window.addEventListener('activitymap:retry-browser-sync', followUps);
          const stopTriggers = () => {
            if (liveFollowUps === followUps) liveFollowUps = null;
            liveSignal = null;
            listPhotos = null;
            window.clearInterval(interval);
            document.removeEventListener('visibilitychange', summariesVisible);
            window.removeEventListener('online', followUps);
            window.removeEventListener(
              'activitymap:retry-browser-sync',
              followUps,
            );
          };
          const stopSession = startLiveSession({
            url,
            scope,
            expectedOwner,
            queryClient,
            refresh: () => owner.refresh(),
            isCurrent: isLeading,
            onSyncing: () =>
              updateBrowserSyncStatus(activeUserId, {
                phase: 'syncing',
                error: null,
                retryAt: null,
              }),
            onComplete: (signal, photoList) => {
              updateBrowserSyncStatus(activeUserId, {
                phase: 'ready',
                lastSuccess: new Date().toISOString(),
                error: null,
              });
              liveSignal = signal;
              listPhotos = photoList;
              followUps();
            },
            onChange: summaries,
            onPhotoChange: photos,
            onActivityChanges: (changes) =>
              reconcileSummaries(activeUserId, changes, () => {
                if (!isLeading())
                  throw new DOMException(
                    'The library session changed',
                    'AbortError',
                  );
              }),
            onOwnerMismatch: () => {
              if (!isLeading()) return;
              stopCurrent();
              void recovery.onOwnerMismatch();
            },
            // Another tab without Web Locks (or a sign-out clear) replaced the
            // stored library: resume from it instead of mixing the two.
            onCheckpointMoved: () => {
              if (!isLeading()) return;
              stopCurrent();
              window.clearTimeout(restartTimer);
              restartTimer = window.setTimeout(() => {
                if (isLeading()) launchLiveSession();
              }, LIVE_RESTART_DELAY_MS);
            },
            fallBack: (error) => {
              if (!isLeading()) return;
              console.warn(
                'Live library unavailable; using the REST sync.',
                error,
              );
              stopCurrent();
              stopRecovery();
              stops.push(startRest());
            },
          });
          currentStop = () => {
            stopTriggers();
            stopSession();
          };
        };

        const verifySession = () => {
          const key = `${activeUserId}\u0000${activeAuthSession}`;
          let pending = sessionVerifyRef.current.get(key);
          if (!pending) {
            pending = verifyActiveSession(activeUserId).finally(() => {
              if (sessionVerifyRef.current.get(key) === pending) {
                sessionVerifyRef.current.delete(key);
              }
            });
            sessionVerifyRef.current.set(key, pending);
          }
          return pending;
        };

        const recovery = createLiveOwnerRecovery({
          verify: verifySession,
          isCurrent: isLeading,
          onRestartLive: () => {
            if (isLeading()) launchLiveSession();
          },
          onIndeterminate: (retryAt) => {
            updateBrowserSyncStatus(activeUserId, {
              phase: navigator.onLine ? 'error' : 'offline',
              error:
                'Could not verify your signed-in account. Your cached data remains available; retry when connected.',
              retryAt,
            });
          },
          onOfflineStatus: () => {
            updateBrowserSyncStatus(activeUserId, {
              phase: 'offline',
              error:
                'Could not verify your signed-in account. Your cached data remains available; retry when connected.',
            });
          },
          onSignedOut: () => {
            initializeAuth({ currentUser: null });
          },
          onReplaced: (user) => {
            initializeAuth({ currentUser: user });
          },
        });

        const retryAutomatic = () => {
          if (recovery.isPending()) void recovery.retry({ manual: false });
        };
        const retryVisible = () => {
          if (document.visibilityState === 'visible') retryAutomatic();
        };
        const retryManual = () => {
          if (recovery.isPending()) void recovery.retry({ manual: true });
        };
        const onOffline = () => recovery.onOffline();
        const recoveryInterval = window.setInterval(
          retryVisible,
          LIBRARY_SYNC_INTERVAL_MS,
        );
        document.addEventListener('visibilitychange', retryVisible);
        window.addEventListener('online', retryAutomatic);
        window.addEventListener('offline', onOffline);
        window.addEventListener('activitymap:retry-browser-sync', retryManual);
        const stopRecovery = () => {
          recovery.dispose();
          window.clearInterval(recoveryInterval);
          document.removeEventListener('visibilitychange', retryVisible);
          window.removeEventListener('online', retryAutomatic);
          window.removeEventListener('offline', onOffline);
          window.removeEventListener(
            'activitymap:retry-browser-sync',
            retryManual,
          );
        };

        launchLiveSession();
        return () => {
          window.clearTimeout(restartTimer);
          stopRecovery();
          stopCurrent();
        };
      };
      stops.push(convexLiveUrl ? startLive(convexLiveUrl) : startRest());
      const stopServing = serveLibraryFollowers(scope, {
        sync: ({ periodic: tick }) => {
          if (tick && !periodic.claim()) return Promise.resolve();
          liveFollowUps?.();
          return requestLibrarySync(queryClient, scope);
        },
        status: () => useBrowserSyncStatus.getState().byUser[activeUserId],
        subscribeStatus: (publish) =>
          useBrowserSyncStatus.subscribe((state, previous) => {
            if (state.byUser[activeUserId] !== previous.byUser[activeUserId])
              publish();
          }),
      });
      return async () => {
        leading = false;
        stopServing();
        for (const stop of stops.splice(0)) stop();
        await waitForRetiredLibrarySync(queryClient);
      };
    };

    // Followers keep a local writer so edits and refreshes still serialize
    // with snapshot reads; downloads are delegated to the leader tab.
    const follow = () => {
      const unregister = registerLibrarySync(
        queryClient,
        scope,
        async (signal) => {
          await requestLeaderSync(scope, { signal });
          signal.throwIfAborted();
          await owner.refresh();
        },
      );
      const unfollow = followLibraryLeader(scope, (status) => {
        if (sessionStillActive()) updateBrowserSyncStatus(activeUserId, status);
      });
      // Retry buttons, reconnects, becoming visible and polling while visible
      // reach the leader, which may be a hidden tab that no longer polls.
      const sync = () => {
        void requestLibrarySync(queryClient, scope).catch(() => undefined);
      };
      const syncVisible = () => {
        if (document.visibilityState === 'visible') sync();
      };
      const interval = window.setInterval(() => {
        if (document.visibilityState === 'visible' && sessionStillActive())
          void requestLeaderSync(scope, { periodic: true }).catch(
            () => undefined,
          );
      }, LIBRARY_SYNC_INTERVAL_MS);
      document.addEventListener('visibilitychange', syncVisible);
      window.addEventListener('online', sync);
      window.addEventListener('activitymap:retry-browser-sync', sync);
      return () => {
        window.clearInterval(interval);
        document.removeEventListener('visibilitychange', syncVisible);
        window.removeEventListener('online', sync);
        window.removeEventListener('activitymap:retry-browser-sync', sync);
        unfollow();
        unregister();
      };
    };

    const releaseLease = holdLibraryLease(scope, { lead, follow });
    return () => {
      mounted = false;
      releaseLease();
      releaseOwner();
      // Preserve the owner on ordinary remounts (including Strict Mode); hooks
      // retain its subscription and cached reopen must retain persisted rows.
    };
  }, [
    athleteId,
    authSession,
    clearAccount,
    convexLiveUrl,
    initializeAuth,
    isGuest,
    isInitialized,
    isSessionCurrent,
    queryClient,
    queueRetention,
    reconcileSummaries,
    runSync,
    startSummarySync,
    storedLibraryAccess,
    userId,
  ]);

  return null;
}
