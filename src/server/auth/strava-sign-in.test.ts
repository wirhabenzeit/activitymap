import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ConvexWriter } from '~/server/sync/convex-writer';

import { resumeRefusedImport } from './strava-sign-in';

void test('connecting again lets a refused import go on', async () => {
  const run = async (state: unknown) => {
    const calls: unknown[] = [];
    const writer: ConvexWriter = {
      write: async <T>(operation: { kind: string }, epoch?: string) => {
        calls.push([operation, epoch]);
        return (operation.kind === 'state' ? state : true) as T;
      },
    };
    await resumeRefusedImport(writer);
    return calls.slice(1);
  };
  const state = { epoch: 'epoch', writer: 'convex', revoked: false };
  assert.deepEqual(await run(state), [
    [{ kind: 'sweepNow', reconnected: true }, 'epoch'],
  ]);
  // A new account has no library yet, and a revoked one no import.
  assert.deepEqual(await run(null), []);
  assert.deepEqual(await run({ ...state, revoked: true }), []);
  assert.deepEqual(await run({ ...state, writer: 'postgres' }), []);
  assert.equal(await resumeRefusedImport(null), false);
});
