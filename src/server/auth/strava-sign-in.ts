import {
  findStravaAccountInternal,
  setAccountScopeInternal,
  updateUserInternal,
} from '~/server/auth/users';
import { logger } from '~/server/logging/logger';
import {
  type ConvexWriter,
  convexWriteBridge,
} from '~/server/sync/convex-writer';

/**
 * What follows a completed Strava sign-in, whichever way it arrived (the web
 * callback hook in `~/lib/auth.ts`, or the iOS app sign-in): link the user to
 * their athlete, record the scopes the person actually approved, and let an
 * import that Strava had refused go on.
 *
 * Strava reports those scopes only on the authorization redirect; Better Auth
 * never records them (issue #303). `scope` is `null` when the redirect carried
 * none, which leaves a stored grant untouched.
 */
export async function finishStravaSignIn(
  userId: string,
  scope: string | null,
): Promise<void> {
  const account = await findStravaAccountInternal({ userId });
  if (!account) return;
  const athleteId = Number(account.accountId);
  if (!Number.isFinite(athleteId)) return;

  await updateUserInternal(userId, { athlete_id: athleteId });
  if (scope !== null) await setAccountScopeInternal(account.id, scope);
  try {
    await resumeRefusedImport(convexWriteBridge({ userId, athleteId }));
  } catch (error) {
    // The sign-in stands; the import tries again by itself later.
    logger.error('[Strava sign-in] Import not resumed:', error);
  }
}

/** A refused import waits up to a day before it asks Strava again. Someone
 * who just connected again should not. */
export async function resumeRefusedImport(writer: ConvexWriter | null) {
  const state = await writer?.write<{
    epoch: string;
    writer: string;
    revoked: boolean;
  } | null>({ kind: 'state' });
  if (!state || state.revoked || state.writer !== 'convex') return false;
  return writer!.write<boolean>(
    { kind: 'sweepNow', reconnected: true },
    state.epoch,
  );
}
