import assert from 'node:assert/strict';

import type { QueryClient } from '@tanstack/react-query';
import test from 'node:test';

import type { ActivityDTO } from '~/contracts/v1/activity';
import { makeEnvelope } from '~/contracts/v1/envelope';

import { loadLiveActivityDetail, setLiveDetailLoader } from './live-detail';
import { createVerifiedTokenFetcher, startLiveSession } from './live-session';
import { SyncOwnerMismatchError, decodeJwtSubject } from './owner';
import { verifyActiveSession } from './session-verify';

function fakeJwt(payload: Record<string, unknown>) {
  const header = Buffer.from(
    JSON.stringify({ alg: 'ES256', typ: 'JWT' }),
  ).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

void test('decodeJwtSubject extracts sub and rejects malformed tokens', () => {
  assert.equal(
    decodeJwtSubject(fakeJwt({ sub: 'synthetic-a' })),
    'synthetic-a',
  );
  assert.equal(decodeJwtSubject(fakeJwt({ sub: '' })), null);
  assert.equal(decodeJwtSubject(fakeJwt({ other: 'value' })), null);
  assert.equal(decodeJwtSubject('not-a-jwt'), null);
});

void test('verifyActiveSession classifies same_owner, replaced, signed_out, and indeterminate states', async () => {
  const mePayload = (id: string, athleteId: string | null) =>
    Response.json(
      makeEnvelope({
        id,
        name: id,
        email: null,
        image: null,
        athleteId,
        stravaConnected: true,
        stravaPermissions: { activities: 'all', edit: true },
        authentication: {
          method: 'cookie',
          sessionExpiresAt: '2027-01-01T00:00:00.000Z',
        },
      }),
    );

  const same = await verifyActiveSession('synthetic-a', {
    fetchImpl: async () => mePayload('synthetic-a', '42'),
  });
  assert.equal(same.status, 'same_owner');
  if (same.status === 'same_owner') {
    assert.equal(same.user.id, 'synthetic-a');
    assert.equal(same.user.athleteId, 42);
  }

  const replaced = await verifyActiveSession('synthetic-a', {
    fetchImpl: async () => mePayload('synthetic-b', '99'),
  });
  assert.equal(replaced.status, 'replaced');
  if (replaced.status === 'replaced') {
    assert.equal(replaced.user.id, 'synthetic-b');
    assert.equal(replaced.user.athleteId, 99);
  }

  const signedOut = await verifyActiveSession('synthetic-a', {
    fetchImpl: async () => new Response('', { status: 401 }),
  });
  assert.deepEqual(signedOut, { status: 'signed_out' });

  const offline = await verifyActiveSession('synthetic-a', {
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  assert.deepEqual(offline, { status: 'indeterminate', retryAt: null });

  const outage = await verifyActiveSession('synthetic-a', {
    fetchImpl: async () =>
      new Response('', { status: 503, headers: { 'Retry-After': '30' } }),
  });
  assert.equal(outage.status, 'indeterminate');
  if (outage.status === 'indeterminate') {
    assert.equal(typeof outage.retryAt, 'number');
  }
});

void test('live detail loader release handle only clears its own registration and validates owner', async () => {
  const scope = 'auth:synthetic-a';
  const activityA = { id: '1', athlete: '42' } as unknown as ActivityDTO;
  const activityB = { id: '2', athlete: '99' } as unknown as ActivityDTO;

  const releaseFirst = setLiveDetailLoader(scope, async () => activityB);
  const releaseSecond = setLiveDetailLoader(scope, async () => activityA);

  // Old session releasing after new session started must not remove the new loader.
  releaseFirst();
  const loaded = await loadLiveActivityDetail(scope, '1', {
    userId: 'synthetic-a',
    athleteId: '42',
  });
  assert.equal(loaded?.id, '1');

  // Foreign athlete detail is rejected.
  const releaseForeign = setLiveDetailLoader(scope, async () => activityB);
  await assert.rejects(
    loadLiveActivityDetail(scope, '2', {
      userId: 'synthetic-a',
      athleteId: '42',
    }),
    SyncOwnerMismatchError,
  );
  releaseSecond();
  releaseForeign();
});

void test('startLiveSession routes owner mismatch to onOwnerMismatch without falling back to REST (#646)', async () => {
  const originalWindow = globalThis.window;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  (globalThis as unknown as { window: typeof globalThis }).window = {
    ...globalThis,
    setTimeout: ((fn: () => void, ms?: number) => {
      const id = setTimeout(fn, ms);
      timers.add(id);
      return id;
    }) as typeof setTimeout,
    clearTimeout: ((id: ReturnType<typeof setTimeout>) => {
      timers.delete(id);
      clearTimeout(id);
    }) as typeof clearTimeout,
  };

  try {
    const queryClient = {} as QueryClient;
    let mismatches = 0;
    let fallbacks = 0;
    let readyCalls = 0;
    const stop = startLiveSession({
      url: 'https://convex.invalid',
      scope: 'auth:synthetic-a',
      expectedOwner: { userId: 'synthetic-a', athleteId: '42' },
      queryClient,
      refresh: async () => undefined,
      isCurrent: () => true,
      onSyncing: () => undefined,
      onComplete: () => {
        readyCalls += 1;
      },
      onOwnerMismatch: () => {
        mismatches += 1;
      },
      fallBack: () => {
        fallbacks += 1;
      },
      client: {
        onUpdate: () => () => undefined,
        query: (async () => ({
          reload: true,
          owner: { userId: 'synthetic-b', athleteId: '99' },
          sequence: 1,
          version: 'v-b',
          matchingVersion: 'm',
        })) as never,
        close: () => undefined,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    assert.equal(mismatches, 1);
    assert.equal(fallbacks, 0, 'owner mismatch must never fall back to REST');
    assert.equal(readyCalls, 0);
  } finally {
    for (const id of timers) clearTimeout(id);
    (globalThis as unknown as { window: unknown }).window = originalWindow;
  }
});

void test('createVerifiedTokenFetcher blocks foreign JWTs before authenticating Convex and ignores retired sessions (#646)', async () => {
  const mismatches: Error[] = [];
  let active = true;
  let currentToken = fakeJwt({ sub: 'synthetic-a' });
  const fetcher = createVerifiedTokenFetcher({
    expectedOwner: { userId: 'synthetic-a', athleteId: '42' },
    readToken: async () => currentToken,
    isActive: () => active,
    onMismatch: (error) => mismatches.push(error),
  });

  // Matching token passes through.
  assert.equal(await fetcher(), currentToken);
  assert.equal(mismatches.length, 0);

  // Cookie switches to B before refresh: foreign token is never returned.
  currentToken = fakeJwt({ sub: 'synthetic-b' });
  assert.equal(await fetcher(), null);
  assert.equal(mismatches.length, 1);
  assert(mismatches[0] instanceof SyncOwnerMismatchError);

  // Retired session returns null without raising mismatch.
  active = false;
  assert.equal(await fetcher(), null);
  assert.equal(mismatches.length, 1);
});
