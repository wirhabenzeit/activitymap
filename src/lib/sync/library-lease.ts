'use client';

/**
 * Cross-tab coordination for one library scope (#647).
 *
 * Tabs of the same browser profile share one IndexedDB library. The writer
 * registry in `library-sync.ts` serializes writers inside one tab only, so a
 * Web Lock elects one tab per scope to run the network sync (REST or live).
 * Other tabs follow: they read IndexedDB, refresh on the commit broadcasts in
 * `v1-store.ts`, ask the leader for a sync over a BroadcastChannel and mirror
 * its sync status. When the leader closes, freezes or signs out, the browser
 * releases the lock and a waiting tab takes over from the stored checkpoint.
 *
 * Without Web Locks every tab leads, as before; the checkpoint compare-and-swap
 * in `applyV1SyncPage` then keeps overlapping writers from corrupting the
 * library, at the cost of repeated work.
 */
import type { BrowserSyncStatus } from '~/lib/sync/browser-status';

export const LIBRARY_LEASE_PREFIX = 'activitymap:library-writer:';
const CHANNEL_NAME = 'activitymap:library-leader-v1';
/** A frozen or busy leader must not block a follower's caller forever. */
export const LEADER_SYNC_TIMEOUT_MS = 60_000;

type LockManagerLike = {
  request: (
    name: string,
    options: { signal?: AbortSignal; ifAvailable?: boolean },
    callback: (lock: unknown) => Promise<void>,
  ) => Promise<unknown>;
};

const browserLocks = (): LockManagerLike | null => {
  if (typeof navigator === 'undefined') return null;
  const locks = (navigator as Navigator & { locks?: LockManagerLike }).locks;
  return typeof locks?.request === 'function' ? locks : null;
};

/** Whether this browser elects one writer tab; otherwise every tab writes. */
export const supportsLibraryLease = () => browserLocks() !== null;

type LeaseEvents = Pick<
  EventTarget,
  'addEventListener' | 'removeEventListener'
>;

/** Leases this tab is still giving up, by lock name. */
type LocalReleases = Map<string, Promise<void>>;
const tabReleases: LocalReleases = new Map();

/**
 * Run `lead` while this tab holds the scope's writer lease, and `follow` while
 * another tab holds it. `lead`'s cleanup runs when the lease is given up, and
 * the lock is released only after that cleanup settles, so the next leader
 * starts after this tab's final commit. A page freeze gives the lease up at
 * once (a frozen page cannot finish cleanup) and resuming queues for it again.
 * Until the first lock request answers, neither runs.
 */
export function holdLibraryLease(
  scope: string,
  roles: {
    lead: () => () => Promise<void> | void;
    follow: () => () => void;
  },
  options: {
    locks?: LockManagerLike | null;
    events?: LeaseEvents | null;
    /** Tests model several tabs; a page has one. */
    releases?: LocalReleases;
  } = {},
): () => void {
  const locks = options.locks === undefined ? browserLocks() : options.locks;
  if (!locks) {
    const cleanup = roles.lead();
    return () => void cleanup();
  }
  const events =
    options.events === undefined
      ? typeof document === 'undefined'
        ? null
        : document
      : options.events;
  const name = LIBRARY_LEASE_PREFIX + scope;
  let stopped = false;
  let hold: AbortController | null = null;
  let frozen = false;
  let stopFollowing: (() => void) | null = null;
  const unfollow = () => {
    stopFollowing?.();
    stopFollowing = null;
  };
  const releases = options.releases ?? tabReleases;
  const acquire = () => {
    const current = new AbortController();
    hold = current;
    // Settles once the lock itself is free again: a lock request's promise
    // resolves only after its callback finished and the lock was released.
    let released: (() => void) | null = null;
    const markReleased = () => released?.();
    const held = async () => {
      unfollow();
      if (current.signal.aborted) return;
      const release = new Promise<void>((resolve) => {
        released = () => {
          if (releases.get(name) === release) releases.delete(name);
          resolve();
        };
      });
      releases.set(name, release);
      const cleanup = roles.lead();
      await new Promise<void>((resolve) =>
        current.signal.addEventListener('abort', () => resolve(), {
          once: true,
        }),
      );
      const settled = cleanup();
      if (!frozen) await settled;
    };
    const request = () => {
      if (current.signal.aborted) return;
      // `ifAvailable` answers at once, so a tab that will lead never briefly
      // follows (and never sends sync requests that nobody answers).
      void locks
        .request(name, { ifAvailable: true }, async (lock) => {
          if (current.signal.aborted) return;
          if (lock) return held();
          stopFollowing ??= roles.follow();
          void locks
            .request(name, { signal: current.signal }, held)
            .catch(() => undefined) // Aborted while waiting for the lease.
            .finally(markReleased);
        })
        .catch(() => undefined)
        .finally(markReleased);
    };
    // An account switch back in this tab (A -> B -> A) waits for its own
    // departing session instead of following it.
    const releasing = releases.get(name);
    if (releasing) void releasing.then(request);
    else request();
  };
  const freeze = () => {
    frozen = true;
    hold?.abort();
    hold = null;
  };
  // A frozen follower stays a follower: it keeps no lock and writes nothing.
  const resume = () => {
    frozen = false;
    if (!stopped && !hold) acquire();
  };
  events?.addEventListener('freeze', freeze);
  events?.addEventListener('resume', resume);
  acquire();
  return () => {
    stopped = true;
    events?.removeEventListener('freeze', freeze);
    events?.removeEventListener('resume', resume);
    hold?.abort();
    hold = null;
    unfollow();
  };
}

type LeaderMessage =
  | {
      version: 1;
      scope: string;
      type: 'sync';
      id: string;
      /** A visible follower's polling tick, not a user or edit request. */
      periodic?: boolean;
    }
  | { version: 1; scope: string; type: 'synced'; id: string; ok: boolean }
  | { version: 1; scope: string; type: 'status'; status: BrowserSyncStatus }
  | { version: 1; scope: string; type: 'hello' };

const openChannel = (): BroadcastChannel | null => {
  if (
    typeof window === 'undefined' ||
    typeof window.BroadcastChannel !== 'function'
  )
    return null;
  try {
    return new window.BroadcastChannel(CHANNEL_NAME);
  } catch {
    return null;
  }
};

const isMessage = (data: unknown, scope: string): data is LeaderMessage =>
  typeof data === 'object' &&
  data !== null &&
  (data as { version?: unknown }).version === 1 &&
  (data as { scope?: unknown }).scope === scope;

/**
 * Leader side: run a sync for each follower request and publish this tab's
 * sync status. Returns a function that stops serving.
 */
export function serveLibraryFollowers(
  scope: string,
  handlers: {
    sync: (request: { periodic: boolean }) => Promise<void>;
    status: () => BrowserSyncStatus | undefined;
    subscribeStatus: (publish: () => void) => () => void;
  },
): () => void {
  const channel = openChannel();
  if (!channel) return () => undefined;
  let closed = false;
  const post = (message: LeaderMessage) => {
    if (closed) return;
    try {
      channel.postMessage(message);
    } catch {
      /* A closed channel only loses a status update. */
    }
  };
  const publish = () => {
    const status = handlers.status();
    if (status) post({ version: 1, scope, type: 'status', status });
  };
  channel.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (!isMessage(data, scope)) return;
    if (data.type === 'hello') publish();
    if (data.type !== 'sync') return;
    const { id } = data;
    handlers.sync({ periodic: data.periodic === true }).then(
      () => post({ version: 1, scope, type: 'synced', id, ok: true }),
      () => post({ version: 1, scope, type: 'synced', id, ok: false }),
    );
  };
  const unsubscribe = handlers.subscribeStatus(publish);
  publish();
  return () => {
    closed = true;
    unsubscribe();
    channel.close();
  };
}

/** Follower side: mirror the leader's sync status until stopped. */
export function followLibraryLeader(
  scope: string,
  onStatus: (status: BrowserSyncStatus) => void,
): () => void {
  const channel = openChannel();
  if (!channel) return () => undefined;
  channel.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (isMessage(data, scope) && data.type === 'status') onStatus(data.status);
  };
  try {
    channel.postMessage({ version: 1, scope, type: 'hello' });
  } catch {
    /* Status arrives with the leader's next update. */
  }
  return () => channel.close();
}

export class LibraryLeaderSyncError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LibraryLeaderSyncError';
  }
}

/**
 * Polling ticks from the leader and from every visible follower share one
 * gate, so the library is polled about once per interval however many tabs
 * are open, and still polled while the leader itself is hidden.
 */
export function createPeriodicGate(
  minIntervalMs: number,
  now: () => number = Date.now,
) {
  let last = Number.NEGATIVE_INFINITY;
  return {
    /** True (and recorded) when a poll is due. */
    claim: () => {
      const time = now();
      if (time - last < minIntervalMs) return false;
      last = time;
      return true;
    },
  };
}

/** Ask the leader tab for a sync and wait for its result. */
export function requestLeaderSync(
  scope: string,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    periodic?: boolean;
  } = {},
): Promise<void> {
  const channel = openChannel();
  if (!channel)
    return Promise.reject(
      new LibraryLeaderSyncError('Another tab is syncing this library.'),
    );
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      window.clearTimeout(timer);
      options.signal?.removeEventListener('abort', aborted);
      channel.close();
      if (error === undefined) resolve();
      else reject(error);
    };
    const aborted = () => {
      const reason: unknown = options.signal!.reason;
      finish(
        reason instanceof Error
          ? reason
          : new DOMException('The library sync was cancelled', 'AbortError'),
      );
    };
    const timer = window.setTimeout(
      () =>
        finish(
          new LibraryLeaderSyncError(
            'The tab syncing this library did not respond.',
          ),
        ),
      options.timeoutMs ?? LEADER_SYNC_TIMEOUT_MS,
    );
    if (options.signal?.aborted) {
      aborted();
      return;
    }
    options.signal?.addEventListener('abort', aborted, { once: true });
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (!isMessage(data, scope) || data.type !== 'synced' || data.id !== id)
        return;
      finish(
        data.ok
          ? undefined
          : new LibraryLeaderSyncError(
              'The tab syncing this library could not download changes.',
            ),
      );
    };
    channel.postMessage({
      version: 1,
      scope,
      type: 'sync',
      id,
      ...(options.periodic && { periodic: true }),
    } satisfies LeaderMessage);
  });
}
