import { errorEnvelope } from '~/contracts/v1/error';
import { toIdString } from '~/contracts/v1/primitives';
import {
  EXPECTED_OWNER_HEADER,
  type SyncOwner,
} from '~/contracts/v1/sync-owner';
import type { Actor } from '~/server/auth/actor';

export function syncOwnerFor(
  actor: Pick<Actor, 'userId' | 'athleteId'>,
): SyncOwner {
  return {
    userId: actor.userId,
    athleteId: toIdString(actor.athleteId),
  };
}

/**
 * If a client sends `X-ActivityMap-Expected-User`, enforce that the active
 * authenticated actor still matches that user before reading or mutating rows.
 * Never include details about the current session's owner in the rejection body.
 */
export function rejectUnexpectedOwner(
  request: Request,
  actor: Pick<Actor, 'userId'>,
  requestId: string,
  headers?: HeadersInit,
): Response | null {
  const expected = request.headers.get(EXPECTED_OWNER_HEADER)?.trim();
  if (!expected || expected === actor.userId) return null;
  return Response.json(
    errorEnvelope(
      'session_owner_mismatch',
      'The active session belongs to a different account.',
      {
        requestId,
        retryable: false,
      },
    ),
    { status: 409, ...(headers ? { headers } : {}) },
  );
}
