import assert from 'node:assert/strict';

import test from 'node:test';

import type { CurrentUserDTO } from '~/server/auth/current-user';

import { createLiveOwnerRecovery } from './live-recovery';
import type { VerifiedSessionResult } from './session-verify';

const user = (id: string, athleteId: number): CurrentUserDTO => ({
  id,
  name: id,
  email: null,
  image: null,
  athleteId,
  stravaConnected: true,
  stravaPermissions: { activities: 'all', edit: true },
});

void test('live owner recovery stays armed after indeterminate verification and restarts on same-owner confirmation without reload (#646)', async () => {
  const now = 10_000;
  let online = true;
  let nextResult: VerifiedSessionResult = {
    status: 'indeterminate',
    retryAt: now + 30_000,
  };
  let verifyCalls = 0;
  const log: string[] = [];

  const recovery = createLiveOwnerRecovery({
    verify: async () => {
      verifyCalls += 1;
      return nextResult;
    },
    isCurrent: () => true,
    isOnline: () => online,
    now: () => now,
    cooldownMs: 5_000,
    onRestartLive: () => log.push('restart-live'),
    onIndeterminate: (retryAt) => log.push(`indeterminate:${retryAt}`),
    onOfflineStatus: () => log.push('offline'),
    onSignedOut: () => log.push('signed-out'),
    onReplaced: (replacement) => log.push(`replaced:${replacement.id}`),
  });

  // 1. Live session mismatches; verification is inconclusive (e.g. 503 with Retry-After).
  await recovery.onOwnerMismatch();
  assert.equal(verifyCalls, 1);
  assert.equal(recovery.isPending(), true);
  assert.deepEqual(log, ['indeterminate:40000']);

  // 2. Automatic retry before Retry-After respects server backoff while staying pending.
  await recovery.retry({ manual: false });
  assert.equal(verifyCalls, 1);
  assert.equal(recovery.isPending(), true);

  // 3. Going offline updates status without dropping pending recovery state.
  online = false;
  recovery.onOffline();
  await recovery.retry({ manual: true });
  assert.equal(verifyCalls, 1);
  assert.equal(recovery.isPending(), true);
  assert.equal(log.at(-1), 'offline');

  // 4. Coming back online + manual retry (or Retry-After elapsed) confirms same owner and restarts live sync.
  online = true;
  nextResult = { status: 'same_owner', user: user('synthetic-a', 42) };
  await recovery.retry({ manual: true });
  assert.equal(verifyCalls, 2);
  assert.equal(recovery.isPending(), false);
  assert.equal(log.at(-1), 'restart-live');
});

void test('cooldown-suppressed same-owner recovery stays recoverable via manual retry or after cooldown elapses (#646)', async () => {
  let now = 1_000;
  let verifyCalls = 0;
  const log: string[] = [];
  const sameOwner: VerifiedSessionResult = {
    status: 'same_owner',
    user: user('synthetic-a', 42),
  };

  const recovery = createLiveOwnerRecovery({
    verify: async () => {
      verifyCalls += 1;
      return sameOwner;
    },
    isCurrent: () => true,
    isOnline: () => true,
    now: () => now,
    cooldownMs: 5_000,
    onRestartLive: () => log.push(`restart@${now}`),
    onIndeterminate: () => log.push(`deferred@${now}`),
    onOfflineStatus: () => log.push('offline'),
    onSignedOut: () => log.push('signed-out'),
    onReplaced: () => log.push('replaced'),
  });

  // First mismatch recovers immediately.
  await recovery.onOwnerMismatch();
  assert.equal(recovery.isPending(), false);
  assert.deepEqual(log, ['restart@1000']);

  // Second mismatch inside cooldown is deferred, NOT permanently wedged.
  now = 2_000;
  await recovery.onOwnerMismatch();
  assert.equal(recovery.isPending(), true);
  assert.deepEqual(log, ['restart@1000', 'deferred@2000']);

  // Automatic retry before cooldown expires does not spin.
  now = 4_000;
  await recovery.retry({ manual: false });
  assert.equal(verifyCalls, 2);
  assert.equal(recovery.isPending(), true);

  // Automatic retry once cooldown expires confirms same owner and restarts live sync.
  now = 6_000;
  await recovery.retry({ manual: false });
  assert.equal(verifyCalls, 3);
  assert.equal(recovery.isPending(), false);
  assert.deepEqual(log, ['restart@1000', 'deferred@2000', 'restart@6000']);

  // Third mismatch inside cooldown can still be recovered immediately by an explicit manual retry.
  now = 7_000;
  await recovery.onOwnerMismatch();
  assert.equal(recovery.isPending(), true);
  await recovery.retry({ manual: true });
  assert.equal(recovery.isPending(), false);
  assert.equal(log.at(-1), 'restart@7000');
});

void test('live owner recovery retires on confirmed sign-out or replacement and ignores late verification after dispose (#646)', async () => {
  let resolveVerify!: (result: VerifiedSessionResult) => void;
  const log: string[] = [];
  const recovery = createLiveOwnerRecovery({
    verify: () =>
      new Promise<VerifiedSessionResult>((resolve) => {
        resolveVerify = resolve;
      }),
    isCurrent: () => true,
    isOnline: () => true,
    onRestartLive: () => log.push('restart'),
    onIndeterminate: () => log.push('indeterminate'),
    onOfflineStatus: () => log.push('offline'),
    onSignedOut: () => log.push('signed-out'),
    onReplaced: (replacement) => log.push(`replaced:${replacement.id}`),
  });

  const pending = recovery.onOwnerMismatch();
  recovery.dispose();
  resolveVerify({ status: 'same_owner', user: user('synthetic-a', 42) });
  await pending;
  assert.deepEqual(log, []);

  // Confirmed replacement transitions cleanly and disarms pending state.
  const replacedLog: string[] = [];
  const replaced = createLiveOwnerRecovery({
    verify: async () => ({
      status: 'replaced',
      user: user('synthetic-b', 99),
    }),
    isCurrent: () => true,
    isOnline: () => true,
    onRestartLive: () => replacedLog.push('restart'),
    onIndeterminate: () => replacedLog.push('indeterminate'),
    onOfflineStatus: () => replacedLog.push('offline'),
    onSignedOut: () => replacedLog.push('signed-out'),
    onReplaced: (replacement) => replacedLog.push(`replaced:${replacement.id}`),
  });
  await replaced.onOwnerMismatch();
  assert.equal(replaced.isPending(), false);
  assert.deepEqual(replacedLog, ['replaced:synthetic-b']);
});
