import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';

import type { ExternalEffectsEnvironment } from '~/server/config/external-effects';
import { previewSignInAthleteId } from '~/server/config/preview-sign-in';

export const PREVIEW_SIGN_IN_PATH = '/preview/sign-in';

/**
 * Stands where a Strava token would. The app shows a stored library only for
 * a connected account; Strava itself is unreachable from a Preview.
 */
export const PREVIEW_ACCESS_TOKEN = 'preview-without-strava';

/** Without `activity:write`, so the app offers no editing. */
const PREVIEW_SCOPE = 'read,activity:read_all';

const PREVIEW_TOKEN_EXPIRY = new Date('2100-01-01T00:00:00Z');

/** Signs a Preview into the seeded athlete's account, without Strava. */
function previewSignIn(athleteId: string) {
  return {
    id: 'preview-sign-in',
    endpoints: {
      previewSignIn: createAuthEndpoint(
        PREVIEW_SIGN_IN_PATH,
        { method: 'POST', body: z.object({}) },
        async (ctx) => {
          const { internalAdapter } = ctx.context;
          const account = await internalAdapter.findAccountByKey({
            providerId: 'strava',
            accountId: athleteId,
          });
          const user =
            account && (await internalAdapter.findUserById(account.userId));
          if (!account || !user) {
            throw new APIError('NOT_FOUND', {
              code: 'preview_account_not_seeded',
              message: 'No seeded account. Run `pnpm preview:seed`.',
            });
          }
          // Also replaces any real token an earlier sign-in left here.
          await internalAdapter.updateAccount(account.id, {
            accessToken: PREVIEW_ACCESS_TOKEN,
            refreshToken: PREVIEW_ACCESS_TOKEN,
            accessTokenExpiresAt: PREVIEW_TOKEN_EXPIRY,
            scope: PREVIEW_SCOPE,
          });
          const session = await internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ userId: user.id });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}

/** Empty, so the route does not exist, unless every guard condition holds. */
export function previewSignInPlugins(
  environment: ExternalEffectsEnvironment = process.env,
) {
  const athleteId = previewSignInAthleteId(environment);
  return athleteId ? [previewSignIn(athleteId)] : [];
}
