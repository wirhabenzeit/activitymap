import assert from 'node:assert/strict';

import test from 'node:test';

import {
  createPeriodicGate,
  holdLibraryLease,
  requestLeaderSync,
  serveLibraryFollowers,
} from './library-lease.ts';

/** An exclusive, FIFO Web Locks stand-in shared by "tabs" in one test. */
function fakeLocks() {
  const holders = new Set<string>();
  const queues = new Map<string, (() => void)[]>();
  const release = (name: string) => {
    holders.delete(name);
    queues.get(name)?.shift()?.();
  };
  return {
    held: (name: string) => holders.has(name),
    request: (
      name: string,
      options: { signal?: AbortSignal; ifAvailable?: boolean },
      callback: (lock: unknown) => Promise<void>,
    ) => {
      const run = async () => {
        holders.add(name);
        try {
          await callback({ name });
        } finally {
          release(name);
        }
      };
      if (!holders.has(name)) return run();
      if (options.ifAvailable) return callback(null);
      return new Promise<void>((resolve, reject) => {
        const queue = queues.get(name) ?? [];
        queues.set(name, queue);
        const grant = () => {
          options.signal?.removeEventListener('abort', abort);
          run().then(resolve, reject);
        };
        const abort = () => {
          queue.splice(queue.indexOf(grant), 1);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        options.signal?.addEventListener('abort', abort, { once: true });
        queue.push(grant);
      });
    },
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function tab(locks: ReturnType<typeof fakeLocks>, events = new EventTarget()) {
  const log: string[] = [];
  let finishCleanup: (() => void) | null = null;
  const stop = holdLibraryLease(
    'auth:alice',
    {
      lead: () => {
        log.push('lead');
        return () => {
          log.push('cleanup');
          return new Promise<void>((resolve) => {
            finishCleanup = resolve;
          });
        };
      },
      follow: () => {
        log.push('follow');
        return () => log.push('unfollow');
      },
    },
    { locks, events, releases: new Map() },
  );
  return { log, stop, events, finishCleanup: () => finishCleanup?.() };
}

void test('one tab leads a scope; another follows and takes over only after cleanup settles (#647)', async () => {
  const locks = fakeLocks();
  const first = tab(locks);
  await tick();
  const second = tab(locks);
  await tick();
  assert.deepEqual(first.log, ['lead']);
  assert.deepEqual(
    second.log,
    ['follow'],
    'A tab that will lead never follows first',
  );

  first.stop();
  await tick();
  assert.deepEqual(first.log, ['lead', 'cleanup']);
  assert.deepEqual(
    second.log,
    ['follow'],
    "The next leader waits for the departing leader's final commit",
  );
  first.finishCleanup();
  await tick();
  assert.deepEqual(second.log, ['follow', 'unfollow', 'lead']);
  second.stop();
  await tick();
  second.finishCleanup();
  await tick();
  assert.equal(locks.held('activitymap:library-writer:auth:alice'), false);
});

void test('a stopped follower never leads, and a frozen leader hands off at once (#647)', async () => {
  const locks = fakeLocks();
  const leader = tab(locks);
  await tick();
  const departed = tab(locks);
  const waiting = tab(locks);
  await tick();
  departed.stop();
  assert.deepEqual(departed.log, ['follow', 'unfollow']);

  leader.events.dispatchEvent(new Event('freeze'));
  await tick();
  assert.deepEqual(leader.log, ['lead', 'cleanup']);
  assert.deepEqual(
    waiting.log,
    ['follow', 'unfollow', 'lead'],
    'A frozen page cannot finish cleanup, so it must not hold the lease',
  );
  assert.deepEqual(departed.log, ['follow', 'unfollow']);

  leader.events.dispatchEvent(new Event('resume'));
  await tick();
  assert.deepEqual(leader.log, ['lead', 'cleanup', 'follow']);
  waiting.stop();
  await tick();
  waiting.finishCleanup();
  await tick();
  assert.deepEqual(leader.log, [
    'lead',
    'cleanup',
    'follow',
    'unfollow',
    'lead',
  ]);
  leader.stop();
  await tick();
  leader.finishCleanup();
});

void test('a session restarting in the same tab waits for its own release instead of following', async () => {
  const locks = fakeLocks();
  const releases = new Map<string, Promise<void>>();
  const log: string[] = [];
  let finish!: () => void;
  const roles = (label: string) => ({
    lead: () => {
      log.push(`${label}:lead`);
      return () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        });
    },
    follow: () => {
      log.push(`${label}:follow`);
      return () => undefined;
    },
  });
  const stopA = holdLibraryLease('auth:alice', roles('a1'), {
    locks,
    releases,
  });
  await tick();
  stopA();
  holdLibraryLease('auth:alice', roles('a2'), { locks, releases });
  await tick();
  assert.deepEqual(log, ['a1:lead']);
  finish();
  await tick();
  assert.deepEqual(log, ['a1:lead', 'a2:lead']);
});

void test('without Web Locks every tab leads immediately', () => {
  const log: string[] = [];
  const stop = holdLibraryLease(
    'auth:alice',
    {
      lead: () => {
        log.push('lead');
        return () => void log.push('cleanup');
      },
      follow: () => {
        log.push('follow');
        return () => undefined;
      },
    },
    { locks: null },
  );
  assert.deepEqual(log, ['lead']);
  stop();
  assert.deepEqual(log, ['lead', 'cleanup']);
});

void test('polling ticks from the leader and visible followers share one gate', () => {
  let time = 0;
  const gate = createPeriodicGate(60_000, () => time);
  assert.equal(gate.claim(), true);
  time = 30_000;
  assert.equal(
    gate.claim(),
    false,
    'A second tab inside the window is skipped',
  );
  time = 60_000;
  assert.equal(gate.claim(), true);
});

void test('a visible follower reaches a hidden leader; its polls are marked periodic (#647)', async () => {
  // Node's BroadcastChannel connects the "tabs" in this process.
  const globals = globalThis as { window?: typeof globalThis };
  const previous = globals.window;
  globals.window = globalThis;
  const requests: boolean[] = [];
  const stop = serveLibraryFollowers('auth:alice', {
    sync: async ({ periodic }) => {
      requests.push(periodic);
      if (periodic) throw new Error('Leader failure is reported');
    },
    status: () => undefined,
    subscribeStatus: () => () => undefined,
  });
  try {
    await requestLeaderSync('auth:alice', { timeoutMs: 2_000 });
    await assert.rejects(
      requestLeaderSync('auth:alice', { periodic: true, timeoutMs: 2_000 }),
      /could not download/,
    );
    assert.deepEqual(requests, [false, true]);
  } finally {
    stop();
    globals.window = previous;
  }
});
