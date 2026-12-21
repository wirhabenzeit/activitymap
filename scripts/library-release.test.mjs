import assert from 'node:assert/strict';
import test from 'node:test';

import { checkRelease } from './check-library-release.mjs';
import { incident, monitor } from './monitor-convex.mjs';

const env = {
  VERCEL_ENV: 'production',
  ACTIVITYMAP_CONVEX_URL: 'https://artful-mosquito-425.convex.cloud',
};
const pause = async () => undefined;
test('preview does not contact production and production fails closed', async () => {
  let calls = 0;
  const old = async () => {
    calls++;
    return {};
  };
  await checkRelease({ VERCEL_ENV: 'preview' }, old, pause);
  await assert.rejects(
    checkRelease(
      { ...env, ACTIVITYMAP_CONVEX_URL: 'https://other.convex.cloud' },
      old,
      pause,
    ),
    /must use/,
  );
  assert.equal(calls, 0);
  await assert.rejects(checkRelease(env, old, pause), /Cannot verify/);
  assert.equal(calls, 13);
  await assert.rejects(
    checkRelease(
      { CONVEX_PRODUCTION_SMOKE: '1' },
      async () => {
        throw Error('network');
      },
      pause,
    ),
    /Cannot verify/,
  );
});
test('concurrent backend rollout can finish during the production build', async () => {
  let n = 0;
  await checkRelease(
    env,
    async () => ({ libraryOwner: ++n === 2 ? 1 : 0 }),
    pause,
  );
  assert.equal(n, 2);
});
const waiting = {
  created_at: new Date(0).toISOString(),
  status: 'waiting',
  html_url: 'old',
};
const pending = {
  ...waiting,
  status: 'pending',
  created_at: new Date(900000).toISOString(),
  html_url: 'new',
};
test('new pushes cannot hide a stalled approval and a failed deploy alerts immediately', () => {
  assert.equal(incident([pending, waiting], 899999), null);
  assert.equal(incident([pending, waiting], 900000), waiting);
  const failed = { status: 'completed', conclusion: 'failure' };
  assert.equal(incident([failed], 0), failed);
});
test('one incident issue stays open through retry and closes on success', async () => {
  let runs = [pending, waiting];
  const issues = [];
  const writes = [];
  const api = async (path, method, data) => {
    if (path.startsWith('/actions/')) return { workflow_runs: runs };
    if (!method) return issues;
    writes.push([path, method, data.state]);
    if (method === 'POST')
      issues.push({
        ...data,
        user: { login: 'github-actions[bot]' },
        number: 123,
      });
  };
  await monitor(api, 900000);
  await monitor(api, 900000);
  runs = [pending];
  await monitor(api, 900000);
  runs = [{ status: 'completed', conclusion: 'success' }];
  await monitor(api, 900000);
  assert.deepEqual(writes, [
    ['/issues', 'POST', undefined],
    ['/issues/123', 'PATCH', 'closed'],
  ]);
});
