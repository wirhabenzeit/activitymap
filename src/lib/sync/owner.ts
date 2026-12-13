import type { ActivityDTO } from '~/contracts/v1/activity';
import type { PhotoDTO } from '~/contracts/v1/photo';
import type { SyncOwner } from '~/contracts/v1/sync-owner';

/** Expected library owner for an authenticated local scope (`auth:<userId>`). */
export type ExpectedLibraryOwner = {
  userId: string;
  athleteId?: string | null;
};

/**
 * Thrown whenever a server response, live payload, or session token belongs to
 * a different account than the local library scope being synchronized.
 *
 * Distinct from transient errors and `SyncRebootstrapRequiredError`: callers
 * must reject the payload before publishing or persisting it, never rebootstrap
 * or fall back to another transport, preserve the last valid scoped library,
 * and re-verify the active session against the server.
 */
export class SyncOwnerMismatchError extends Error {
  constructor(message = 'The active session belongs to a different account.') {
    super(message);
    this.name = 'SyncOwnerMismatchError';
  }
}

export function expectedUserIdFromScope(scope: string): string | null {
  return scope.startsWith('auth:') && scope.length > 5 ? scope.slice(5) : null;
}

export function resolveExpectedOwner(
  scope: string,
  expectedOwner?: ExpectedLibraryOwner,
): ExpectedLibraryOwner | undefined {
  const scopedUserId = expectedUserIdFromScope(scope);
  if (expectedOwner) {
    if (scopedUserId && expectedOwner.userId !== scopedUserId) {
      throw new SyncOwnerMismatchError(
        'Sync target scope does not match the expected owner.',
      );
    }
    return expectedOwner;
  }
  return scopedUserId ? { userId: scopedUserId } : undefined;
}

/**
 * Verify page/response owner metadata against the expected owner. When
 * `allowMissing` is false (default), an absent owner is rejected so an
 * unverified payload cannot cross into a scoped library.
 */
export function assertSyncOwner(
  expected: ExpectedLibraryOwner,
  actual: SyncOwner | undefined,
  options: { allowMissing?: boolean } = {},
): SyncOwner | undefined {
  if (!actual) {
    if (options.allowMissing) return undefined;
    throw new SyncOwnerMismatchError(
      'Sync response is missing owner identity.',
    );
  }
  if (actual.userId !== expected.userId) {
    throw new SyncOwnerMismatchError();
  }
  if (expected.athleteId && actual.athleteId !== expected.athleteId) {
    throw new SyncOwnerMismatchError();
  }
  return actual;
}

export function assertActivityOwner(
  expected: ExpectedLibraryOwner,
  activity: Pick<ActivityDTO, 'id' | 'athlete' | 'placeMatches'>,
): void {
  if (expected.athleteId && activity.athlete !== expected.athleteId) {
    throw new SyncOwnerMismatchError();
  }
  const matches = activity.placeMatches;
  if (matches) {
    if (matches.userId !== expected.userId) {
      throw new SyncOwnerMismatchError();
    }
    if (matches.activityId !== activity.id) {
      throw new Error('Matching result activity mismatch');
    }
  }
}

export function assertPhotoOwner(
  expected: ExpectedLibraryOwner,
  photo: Pick<PhotoDTO, 'athlete_id'>,
): void {
  if (expected.athleteId && photo.athlete_id !== expected.athleteId) {
    throw new SyncOwnerMismatchError();
  }
}

/**
 * Decode the `sub` claim from a JWT without verifying the cryptographic
 * signature (Convex verifies the signature server-side). Used as a fail-fast
 * client gate so a foreign user's token is never installed on a live client.
 */
export function decodeJwtSubject(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const payload: unknown = JSON.parse(json);
    if (
      typeof payload === 'object' &&
      payload !== null &&
      'sub' in payload &&
      typeof payload.sub === 'string' &&
      payload.sub.length > 0
    ) {
      return payload.sub;
    }
    return null;
  } catch {
    return null;
  }
}
