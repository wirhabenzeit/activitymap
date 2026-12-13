'use client';

import { responseEnvelope } from '~/contracts/v1/envelope';
import { currentUserDTOSchema } from '~/contracts/v1/user';
import type { CurrentUserDTO } from '~/server/auth/current-user';

import { retryDeadline } from './retry-deadline';
import type { FetchLike } from './v1-client';

export const SESSION_CHANGED_STORAGE_KEY = 'activitymap:session-changed';

export type VerifiedSessionResult =
  | { status: 'same_owner'; user: CurrentUserDTO }
  | { status: 'replaced'; user: CurrentUserDTO }
  | { status: 'signed_out' }
  | { status: 'indeterminate'; retryAt: number | null };

/**
 * Notify other same-origin tabs that the browser session changed (e.g. sign-out)
 * so they re-verify their active owner against the server instead of waiting
 * for the next sync poll. Listeners never trust this notification on its own.
 */
export function notifySessionChanged() {
  try {
    localStorage.setItem(
      SESSION_CHANGED_STORAGE_KEY,
      JSON.stringify({ at: Date.now() }),
    );
  } catch {
    /* Storage can be unavailable. */
  }
}

/**
 * Establish the browser's current authenticated account owner via `GET /api/v1/me`.
 *
 * Network errors, offline states, 5xx/429 responses, and unreadable payloads
 * return `indeterminate` so callers preserve the last valid scoped library
 * until the current owner can actually be confirmed.
 */
export async function verifyActiveSession(
  expectedUserId: string,
  options: { signal?: AbortSignal; fetchImpl?: FetchLike } = {},
): Promise<VerifiedSessionResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl('/api/v1/me', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal: options.signal,
      headers: { Accept: 'application/json' },
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return { status: 'indeterminate', retryAt: null };
  }
  options.signal?.throwIfAborted();

  if (response.status === 401) {
    return { status: 'signed_out' };
  }
  if (!response.ok) {
    return {
      status: 'indeterminate',
      retryAt:
        response.status === 429 || response.status === 503
          ? retryDeadline(response.headers)
          : null,
    };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { status: 'indeterminate', retryAt: null };
  }
  options.signal?.throwIfAborted();

  const parsed = responseEnvelope(currentUserDTOSchema).safeParse(body);
  if (!parsed.success) {
    return { status: 'indeterminate', retryAt: null };
  }

  const data = parsed.data.data;
  const user: CurrentUserDTO = {
    id: data.id,
    name: data.name,
    email: data.email,
    image: data.image,
    athleteId: data.athleteId === null ? null : Number(data.athleteId),
    stravaConnected: data.stravaConnected,
    stravaPermissions: data.stravaPermissions,
  };
  return user.id === expectedUserId
    ? { status: 'same_owner', user }
    : { status: 'replaced', user };
}
