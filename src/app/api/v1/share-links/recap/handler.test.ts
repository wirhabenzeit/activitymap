import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sharedRecapStats } from '~/contracts/share/recap';
import type { Actor } from '~/server/auth/actor';

import { createRecapLinksHandler } from './handler';

const actor: Actor = {
  userId: 'owner',
  athleteId: 42,
  authentication: 'cookie',
};
const input = { year: 2026, showName: false, expiresInMs: 3_600_000 };
const expiresAt = new Date('2026-12-31T12:00:00Z');
const own = {
  stats: sharedRecapStats([], 2026, 0),
  name: 'Sample',
  imported: true,
};

function setup(
  overrides: Partial<Parameters<typeof createRecapLinksHandler>[0]> = {},
) {
  const calls: unknown[] = [];
  const deps: Parameters<typeof createRecapLinksHandler>[0] = {
    resolveActor: async () => actor,
    preview: async (...args) => {
      calls.push(args);
      return own;
    },
    create: async (...args) => {
      calls.push(args);
      return { id: 'link', token: 'secret-capability', expiresAt };
    },
    ...overrides,
  };
  return { deps, calls };
}
const url = 'https://example.test/api/v1/share-links/recap';
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, { method: 'POST', headers, body: JSON.stringify(body) });

void test('the preview is the signed-in athlete’s own year', async () => {
  const { deps, calls } = setup();
  const handler = createRecapLinksHandler(deps, 'preview');
  const response = await handler(new Request(`${url}?year=2026`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(((await response.json()) as { data: unknown }).data, own);
  assert.deepEqual(calls, [[actor, 2026]]);
  for (const query of ['', '?year=', '?year=2026.5', '?year=abc'])
    assert.equal((await handler(new Request(url + query))).status, 400);
});

void test('creation takes a year and options, never stats or activities', async () => {
  const { deps, calls } = setup();
  const handler = createRecapLinksHandler(deps, 'create');
  const response = await handler(post(input));
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.deepEqual(((await response.json()) as { data: unknown }).data, {
    id: 'link',
    token: 'secret-capability',
    expiresAt: expiresAt.toISOString(),
  });
  assert.deepEqual(calls, [[actor, input]]);
  for (const body of [
    null,
    { ...input, year: 0 },
    { ...input, expiresInMs: 2_592_000_001 },
    { ...input, stats: own.stats },
    { ...input, activityIds: ['1'] },
  ])
    assert.equal((await handler(post(body))).status, 400);
  assert.equal(
    (await handler(post(input, { Origin: 'https://other.test' }))).status,
    403,
  );
  assert.equal(calls.length, 1);
});

void test('both need a session, and failures never repeat the token', async () => {
  const anonymous = setup({ resolveActor: async () => null });
  for (const operation of ['preview', 'create'] as const)
    assert.equal(
      (await createRecapLinksHandler(anonymous.deps, operation)(post(input)))
        .status,
      401,
    );
  assert.deepEqual(anonymous.calls, []);
  const failing = setup({
    create: async () => {
      throw new Error('secret-capability');
    },
  });
  const response = await createRecapLinksHandler(
    failing.deps,
    'create',
  )(post(input));
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /secret-capability/);
});
