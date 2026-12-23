import assert from 'node:assert/strict';
import test from 'node:test';

import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';

import {
  PREVIEW_CONVEX_SITE,
  previewSignInAthleteId,
} from '~/server/config/preview-sign-in';

import {
  PREVIEW_ACCESS_TOKEN,
  previewSignInPlugins,
} from './preview-sign-in.ts';

const ORIGIN = 'https://preview.example.vercel.app';

const preview = {
  VERCEL_ENV: 'preview',
  ACTIVITYMAP_ADMIN_ATHLETE_IDS: '4242, 7',
  ACTIVITYMAP_CONVEX_SITE: PREVIEW_CONVEX_SITE,
};

/** Each changes one condition of an otherwise valid Preview. */
const refused: Record<string, Record<string, string | undefined>> = {
  production: { VERCEL_ENV: 'production' },
  development: { VERCEL_ENV: 'development' },
  'outside Vercel': { VERCEL_ENV: undefined },
  'no athlete': { ACTIVITYMAP_ADMIN_ATHLETE_IDS: undefined },
  'no numeric athlete': { ACTIVITYMAP_ADMIN_ATHLETE_IDS: 'someone' },
  'external effects': { ACTIVITYMAP_EXTERNAL_EFFECTS: 'enabled' },
  'another backend': {
    ACTIVITYMAP_CONVEX_SITE: 'https://artful-mosquito-425.convex.site',
  },
  'no backend': { ACTIVITYMAP_CONVEX_SITE: undefined },
};

function harness(environment: Record<string, string | undefined>) {
  const db: Record<string, Record<string, unknown>[]> = {
    user: [
      {
        id: 'seeded',
        name: 'Ada Rider',
        email: '4242@strava.local',
        emailVerified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    account: [
      {
        id: 'account',
        userId: 'seeded',
        providerId: 'strava',
        accountId: '4242',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    session: [],
    verification: [],
  };
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret-0123',
    database: memoryAdapter(db),
    logger: { disabled: true },
    plugins: previewSignInPlugins(environment),
  });
  const signIn = (headers: Record<string, string> = {}) =>
    auth.handler(
      new Request(`${ORIGIN}/api/auth/preview/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: '{}',
      }),
    );
  return { db, auth, signIn };
}

void test('the sign-in route exists only when every condition holds', async (t) => {
  assert.equal(previewSignInAthleteId(preview), '4242');
  for (const [name, change] of Object.entries(refused))
    await t.test(name, async () => {
      const { db, signIn } = harness({ ...preview, ...change });
      assert.equal((await signIn()).status, 404);
      assert.equal(db.session!.length, 0);
      assert.equal(db.account![0]!.accessToken, undefined);
    });
});

void test('a Preview signs into the seeded account without Strava', async () => {
  const { db, auth, signIn } = harness(preview);
  const response = await signIn({ origin: ORIGIN });
  assert.equal(response.status, 200);
  const session = await auth.api.getSession({
    headers: new Headers({
      cookie: response.headers
        .getSetCookie()
        .map((cookie) => cookie.split(';')[0])
        .join('; '),
    }),
  });
  assert.equal(session?.user.id, 'seeded');
  assert.equal(db.account![0]!.accessToken, PREVIEW_ACCESS_TOKEN);
  assert.equal(db.account![0]!.scope, 'read,activity:read_all');
});

void test('an unseeded Preview signs nobody in', async () => {
  const { db, signIn } = harness({
    ...preview,
    ACTIVITYMAP_ADMIN_ATHLETE_IDS: '1',
  });
  assert.equal((await signIn()).status, 404);
  assert.equal(db.session!.length, 0);
});
