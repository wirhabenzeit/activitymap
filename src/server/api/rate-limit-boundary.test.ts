import assert from 'node:assert/strict';
import test from 'node:test';

import { withApiV1Observability } from './observability.ts';
import {
  type RateLimitRule,
  withApiV1RateLimit,
} from './rate-limit-boundary.ts';

void test('batched admission keeps pre-auth limits ahead of authentication and user limits', async () => {
  const calls: string[] = [];
  const handler = withApiV1RateLimit(
    async () => {
      calls.push('handler');
      return Response.json({ ok: true });
    },
    {
      route: 'GET /test',
      now: () => new Date(500_001),
      repo: {
        incrementManyAndGet: async (windows) => {
          calls.push('batch');
          assert.deepEqual(
            windows.map((window) => window.windowStart),
            [300_000, 300_000],
          );
          return [1, 1];
        },
        incrementAndGet: async (key) => {
          assert(key.startsWith('user:'));
          calls.push('user');
          return 1;
        },
      },
      resolveUserId: async () => {
        calls.push('auth');
        return 'owner';
      },
    },
  );
  const response = await handler(
    new Request('https://example.com/test', {
      headers: { authorization: 'Bearer test', 'x-forwarded-for': '192.0.2.1' },
    }),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(calls, ['batch', 'auth', 'user', 'handler']);
});

function fakeRepo() {
  const buckets = new Map<string, number>();
  return {
    calls: 0,
    async incrementAndGet(
      this: { calls: number },
      key: string,
      windowStart: Date,
    ) {
      this.calls++;
      const bucketKey = `${key}@${windowStart.toISOString()}`;
      const next = (buckets.get(bucketKey) ?? 0) + 1;
      buckets.set(bucketKey, next);
      return next;
    },
  };
}

const TIGHT_RULE: RateLimitRule = { limit: 2, windowMs: 60_000 };

void test('withApiV1RateLimit passes requests through to the handler while under the limit', async () => {
  let handlerCalls = 0;
  const handler = async () => {
    handlerCalls++;
    return Response.json({ ok: true });
  };
  const repo = fakeRepo();
  const wrapped = withApiV1RateLimit(handler, {
    route: 'GET /api/v1/test',
    repo,
    sessionRule: TIGHT_RULE,
    ipRule: TIGHT_RULE,
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  });

  const request = new Request('https://example.com', {
    headers: { authorization: 'Bearer token-a' },
  });
  const response = await wrapped(request);

  assert.equal(response.status, 200);
  assert.equal(handlerCalls, 1);
});

void test('withApiV1RateLimit rejects with the stable v1 rate_limited envelope once the session limit trips, without calling the handler', async () => {
  let handlerCalls = 0;
  const handler = async () => {
    handlerCalls++;
    return Response.json({ ok: true });
  };
  const repo = fakeRepo();
  const wrapped = withApiV1RateLimit(handler, {
    route: 'GET /api/v1/test',
    repo,
    sessionRule: TIGHT_RULE,
    ipRule: { limit: 1000, windowMs: 60_000 },
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  });

  const request = () =>
    new Request('https://example.com', {
      headers: { authorization: 'Bearer token-b', 'x-request-id': 'req-1' },
    });

  await wrapped(request());
  await wrapped(request());
  const third = await wrapped(request());

  assert.equal(third.status, 429);
  assert.equal(third.headers.get('Retry-After') !== null, true);
  const body = (await third.json()) as {
    error: { code: string; requestId: string; retryable: boolean };
  };
  assert.equal(body.error.code, 'rate_limited');
  assert.equal(body.error.requestId, 'req-1');
  assert.equal(body.error.retryable, true);
  assert.equal(
    handlerCalls,
    2,
    'the third, rejected call must not reach the inner handler',
  );
});

void test('withApiV1RateLimit keeps distinct sessions in independent buckets', async () => {
  const handler = async () => Response.json({ ok: true });
  const repo = fakeRepo();
  const wrapped = withApiV1RateLimit(handler, {
    route: 'GET /api/v1/test',
    repo,
    sessionRule: TIGHT_RULE,
    ipRule: { limit: 1000, windowMs: 60_000 },
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  });

  const forToken = (token: string) =>
    new Request('https://example.com', {
      headers: { authorization: `Bearer ${token}` },
    });

  await wrapped(forToken('a'));
  await wrapped(forToken('a'));
  const aThird = await wrapped(forToken('a'));
  const bFirst = await wrapped(forToken('b'));

  assert.equal(aThird.status, 429);
  assert.equal(bFirst.status, 200);
});

void test('withApiV1RateLimit falls back to per-IP limiting when no session credential is present', async () => {
  const handler = async () => Response.json({ ok: true });
  const repo = fakeRepo();
  const wrapped = withApiV1RateLimit(handler, {
    route: 'GET /api/v1/auth/mobile/start',
    repo,
    sessionRule: { limit: 1000, windowMs: 60_000 },
    ipRule: TIGHT_RULE,
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  });

  const request = () =>
    new Request('https://example.com', {
      headers: { 'x-forwarded-for': '203.0.113.5' },
    });

  await wrapped(request());
  await wrapped(request());
  const third = await wrapped(request());

  assert.equal(third.status, 429);
});

void test('mobile OAuth shares a strict IP bucket that sync traffic cannot exhaust', async () => {
  const repo = fakeRepo();
  const now = () => new Date('2026-01-01T00:00:00.000Z');
  const handler = async () => Response.json({ ok: true });
  const sync = withApiV1RateLimit(handler, {
    route: 'GET /api/v1/sync/bootstrap',
    repo,
    now,
  });
  const oauthOptions = {
    repo,
    now,
    ipGroup: { name: 'mobile-oauth', rule: TIGHT_RULE },
  };
  const start = withApiV1RateLimit(handler, {
    ...oauthOptions,
    route: 'GET /api/v1/auth/mobile/start',
  });
  const exchange = withApiV1RateLimit(handler, {
    ...oauthOptions,
    route: 'POST /api/v1/auth/mobile/exchange',
  });
  const request = () =>
    new Request('https://example.com', {
      headers: { 'x-forwarded-for': '203.0.113.5' },
    });

  for (let i = 0; i < 25; i++) {
    assert.equal((await sync(request())).status, 200);
  }
  assert.equal((await start(request())).status, 200);
  assert.equal((await exchange(request())).status, 200);
  assert.equal((await start(request())).status, 429);
  assert.equal((await sync(request())).status, 200);
});

void test('withApiV1RateLimit aggregates distinct sessions into one per-user bucket', async () => {
  const handler = async () => Response.json({ ok: true });
  const repo = fakeRepo();
  const limitedScopes: string[] = [];
  const wrapped = withApiV1RateLimit(handler, {
    route: 'GET /api/v1/test',
    repo,
    sessionRule: { limit: 1000, windowMs: 60_000 },
    userRule: TIGHT_RULE,
    ipRule: { limit: 1000, windowMs: 60_000 },
    resolveUserId: async () => 'shared-user',
    onLimited: ({ scope }) => limitedScopes.push(scope),
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  });

  const forToken = (token: string) =>
    new Request('https://example.com', {
      headers: { authorization: `Bearer ${token}` },
    });

  assert.equal((await wrapped(forToken('session-a'))).status, 200);
  assert.equal((await wrapped(forToken('session-b'))).status, 200);
  assert.equal((await wrapped(forToken('session-c'))).status, 429);
  assert.deepEqual(limitedScopes, ['user']);
});

void test('a user group limits only its own routes, across all of a user’s sessions', async () => {
  const repo = fakeRepo();
  let handled = 0;
  const route = (userGroup?: { name: string; rule: RateLimitRule }) =>
    withApiV1RateLimit(
      async () => {
        handled++;
        return Response.json({ ok: true });
      },
      {
        route: 'POST /test',
        now: () => new Date(0),
        repo,
        userGroup,
        resolveUserId: async (request) => request.headers.get('x-test-user'),
      },
    );
  const send = (
    handler: ReturnType<typeof route>,
    token: string,
    user = 'owner',
  ) =>
    handler(
      new Request('https://example.com/test', {
        headers: { authorization: `Bearer ${token}`, 'x-test-user': user },
      }),
    );
  const merge = route({ name: 'merge', rule: TIGHT_RULE });
  assert.equal((await send(merge, 'phone')).status, 200);
  assert.equal((await send(merge, 'laptop')).status, 200);
  const limited = await send(merge, 'tablet');
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '60');
  assert.equal(handled, 2);
  assert.equal((await send(route(), 'phone')).status, 200);
  assert.equal((await send(merge, 'phone-2', 'someone-else')).status, 200);
});

void test('observability remains the outer boundary for a rate-limited response', async () => {
  const rateLimited = withApiV1RateLimit(
    async () => Response.json({ ok: true }),
    {
      route: 'GET /api/v1/test',
      repo: fakeRepo(),
      sessionRule: { limit: 0, windowMs: 60_000 },
      ipRule: { limit: 1000, windowMs: 60_000 },
      now: () => new Date('2026-01-01T00:00:00.000Z'),
    },
  );
  const wrapped = withApiV1Observability(rateLimited, {
    route: 'GET /api/v1/test',
    createRequestId: () => 'observed-rate-limit',
  });

  const response = await wrapped(
    new Request('https://example.com', {
      headers: { authorization: 'Bearer x' },
    }),
  );
  const body = (await response.json()) as { error: { requestId: string } };

  assert.equal(response.status, 429);
  assert.equal(response.headers.get('x-request-id'), 'observed-rate-limit');
  assert.equal(body.error.requestId, 'observed-rate-limit');
});

void test('withApiV1RateLimit generates a requestId when none was supplied', async () => {
  const handler = async () => Response.json({ ok: true });
  const repo = fakeRepo();
  const wrapped = withApiV1RateLimit(handler, {
    route: 'GET /api/v1/test',
    repo,
    sessionRule: { limit: 0, windowMs: 60_000 },
    ipRule: { limit: 1000, windowMs: 60_000 },
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  });

  const response = await wrapped(
    new Request('https://example.com', {
      headers: { authorization: 'Bearer x' },
    }),
  );
  assert.equal(response.status, 429);
  const body = (await response.json()) as { error: { requestId: string } };
  assert.ok(body.error.requestId.length > 0);
});
