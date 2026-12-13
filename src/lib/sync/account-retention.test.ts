import assert from 'node:assert/strict';

import test from 'node:test';

import type { CurrentUserDTO } from '~/server/auth/current-user';

import {
  type AccountRetentionOptions,
  retainConfirmedAccount,
  retainVerifiedAccountSession,
} from './account-retention';

const user = (id: string, stravaConnected = true): CurrentUserDTO => ({
  id,
  name: id,
  email: null,
  image: null,
  athleteId: 42,
  stravaConnected,
  stravaPermissions: null,
});

function fixture(scopes: readonly string[], marker: string | null | undefined) {
  const events: string[] = [];
  let retainedMarker = marker;
  const options: AccountRetentionOptions = {
    clearAccount: async (userId) => {
      events.push(`clear:${userId}`);
    },
    listScopes: async () => scopes,
    readRetainedAccountId: () => retainedMarker,
    clearAuthenticatedShell: async () => {
      events.push('clear:shell');
    },
    writeRetainedAccountId: (userId) => {
      retainedMarker = userId;
      events.push(`marker:${userId ?? 'none'}`);
    },
  };
  return { events, options, marker: () => retainedMarker };
}

void test('an indeterminate fresh session preserves every scoped library and authenticated shell (#488)', async () => {
  const { events, options, marker } = fixture(
    ['auth:alice', 'auth:bob'],
    'alice',
  );

  assert.deepEqual(
    await retainVerifiedAccountSession(
      { status: 'indeterminate', retryAt: null },
      { ...options, departingUserId: 'alice' },
    ),
    { status: 'indeterminate' },
  );
  assert.deepEqual(events, []);
  assert.equal(marker(), 'alice');
});

void test('a confirmed fresh signed-out load clears every auth scope and legacy authenticated shell (#488)', async () => {
  const { events, options, marker } = fixture(
    ['auth:bob', 'share:public', 'deployment-b:auth:other', 'auth:alice'],
    undefined,
  );

  const result = await retainVerifiedAccountSession(
    { status: 'signed_out' },
    { ...options, departingUserId: 'alice' },
  );

  assert.deepEqual(result, {
    status: 'retained',
    retainedUserId: null,
    clearedUserIds: ['alice', 'bob'],
    shellCleared: true,
  });
  assert.deepEqual(events, [
    'clear:alice',
    'clear:bob',
    'clear:shell',
    'marker:none',
  ]);
  assert.equal(marker(), null);
});

void test('confirmed replacement retains only the new connected account (#488)', async () => {
  const { events, options, marker } = fixture(
    ['auth:alice', 'auth:bob', 'auth:orphan', 'guest:shared'],
    'alice',
  );

  const result = await retainVerifiedAccountSession(
    { status: 'replaced', user: user('bob') },
    { ...options, departingUserId: 'alice' },
  );

  assert.deepEqual(result, {
    status: 'retained',
    retainedUserId: 'bob',
    clearedUserIds: ['alice', 'orphan'],
    shellCleared: true,
  });
  assert.deepEqual(events, [
    'clear:alice',
    'clear:orphan',
    'clear:shell',
    'marker:bob',
  ]);
  assert.equal(marker(), 'bob');
});

void test('unchanged connected account keeps its authorized offline shell (#488)', async () => {
  const { events, options, marker } = fixture(
    ['auth:alice', 'share:public'],
    'alice',
  );

  const result = await retainVerifiedAccountSession(
    { status: 'same_owner', user: user('alice') },
    { ...options, departingUserId: 'alice' },
  );

  assert.deepEqual(result, {
    status: 'retained',
    retainedUserId: 'alice',
    clearedUserIds: [],
    shellCleared: false,
  });
  assert.deepEqual(events, ['marker:alice']);
  assert.equal(marker(), 'alice');
});

void test('an orphaned scope also retires shell URLs that were not reopened online (#488)', async () => {
  const { events, options } = fixture(
    ['auth:alice', 'auth:orphaned-rows'],
    'alice',
  );

  const result = await retainConfirmedAccount(user('alice'), options);

  assert.deepEqual(result, {
    status: 'retained',
    retainedUserId: 'alice',
    clearedUserIds: ['orphaned-rows'],
    shellCleared: true,
  });
  assert.deepEqual(events, [
    'clear:orphaned-rows',
    'clear:shell',
    'marker:alice',
  ]);
});

void test('confirmed Strava disconnection clears the disconnected account and all older scopes (#488)', async () => {
  const { events, options, marker } = fixture(
    ['auth:alice', 'auth:bob'],
    'alice',
  );

  const result = await retainVerifiedAccountSession(
    { status: 'same_owner', user: user('alice', false) },
    { ...options, departingUserId: 'alice' },
  );

  assert.deepEqual(result, {
    status: 'retained',
    retainedUserId: null,
    clearedUserIds: ['alice', 'bob'],
    shellCleared: true,
  });
  assert.deepEqual(events, [
    'clear:alice',
    'clear:bob',
    'clear:shell',
    'marker:none',
  ]);
  assert.equal(marker(), null);
});

void test('a departing in-memory owner is retired even without persisted rows (#488)', async () => {
  const { events, options } = fixture([], 'alice');

  const result = await retainConfirmedAccount(user('bob'), {
    ...options,
    departingUserId: 'alice',
  });

  assert.equal(result.retainedUserId, 'bob');
  assert.deepEqual(result.clearedUserIds, ['alice']);
  assert.deepEqual(events, ['clear:alice', 'clear:shell', 'marker:bob']);
});
