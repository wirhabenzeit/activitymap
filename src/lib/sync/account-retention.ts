'use client';

import { clearAccountShellCache } from '~/lib/account-deletion';
import { hasStoredLibraryAccess } from '~/lib/stored-library-access';
import type { CurrentUserDTO } from '~/server/auth/current-user';

import type { VerifiedSessionResult } from './session-verify';
import { listV1LibraryScopes } from './v1-store';

export const CONFIRMED_ACCOUNT_STORAGE_KEY =
  'activitymap:confirmed-library-owner';

export type ConfirmedAccount = Pick<CurrentUserDTO, 'id' | 'stravaConnected'>;

export type AccountRetentionOptions = {
  /** Retire this tab's writer and remove all scoped data for one account. */
  clearAccount: (userId: string) => Promise<void>;
  /** An in-memory owner can need retirement even if it never persisted rows. */
  departingUserId?: string;
  listScopes?: () => Promise<readonly string[]>;
  readRetainedAccountId?: () => string | null | undefined;
  clearAuthenticatedShell?: () => Promise<void>;
  writeRetainedAccountId?: (userId: string | null) => void;
};

export type AccountRetentionResult =
  | { status: 'indeterminate' }
  | {
      status: 'retained';
      retainedUserId: string | null;
      clearedUserIds: string[];
      shellCleared: boolean;
    };

/**
 * The last server-confirmed account whose offline data may be retained. This is
 * only a cache-lifecycle marker, never an authentication source. Undefined is
 * deliberately different from a confirmed signed-out/disconnected state: the
 * first confirmed load after rollout retires legacy, unscoped shell entries.
 */
function readRetainedAccountId(): string | null | undefined {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const stored = localStorage.getItem(CONFIRMED_ACCOUNT_STORAGE_KEY);
    if (stored === null) return undefined;
    const value: unknown = JSON.parse(stored);
    if (
      typeof value === 'object' &&
      value !== null &&
      'version' in value &&
      value.version === 1 &&
      'userId' in value &&
      (typeof value.userId === 'string' || value.userId === null)
    ) {
      return value.userId;
    }
  } catch {
    /* Storage can be unavailable or contain an older/malformed value. */
  }
  return undefined;
}

function writeRetainedAccountId(userId: string | null) {
  try {
    localStorage.setItem(
      CONFIRMED_ACCOUNT_STORAGE_KEY,
      JSON.stringify({ version: 1, userId }),
    );
  } catch {
    /* A missing marker conservatively repeats shell cleanup on the next load. */
  }
}

/**
 * Apply an authoritative account state to local persistence. Offline and other
 * indeterminate states must never reach this function: they keep the last
 * valid scope and shell so an authorized account can reopen while offline.
 */
export async function retainConfirmedAccount(
  user: ConfirmedAccount | null,
  options: AccountRetentionOptions,
): Promise<Exclude<AccountRetentionResult, { status: 'indeterminate' }>> {
  const retainedUserId = user && hasStoredLibraryAccess(user) ? user.id : null;
  const listScopes = options.listScopes ?? listV1LibraryScopes;
  const readMarker = options.readRetainedAccountId ?? readRetainedAccountId;
  const clearShell = options.clearAuthenticatedShell ?? clearAccountShellCache;
  const writeMarker = options.writeRetainedAccountId ?? writeRetainedAccountId;

  const retired = new Set<string>();
  for (const scope of await listScopes()) {
    if (scope.startsWith('auth:') && scope.length > 'auth:'.length) {
      retired.add(scope.slice('auth:'.length));
    }
  }
  if (options.departingUserId) retired.add(options.departingUserId);
  if (retainedUserId) retired.delete(retainedUserId);
  const clearedUserIds = [...retired].sort();

  // Each cleanup enters retireLibrarySync before erasing IndexedDB. The
  // checkpoint compare-and-swap then fences an in-flight writer in another tab.
  for (const userId of clearedUserIds) {
    await options.clearAccount(userId);
  }

  // HTML for any retired account may still be cached under URLs that were not
  // part of this navigation. Keep same-account offline reopening when the
  // confirmed owner is unchanged and no orphaned scopes were found.
  const shellCleared =
    readMarker() !== retainedUserId || clearedUserIds.length > 0;
  if (shellCleared) await clearShell();
  writeMarker(retainedUserId);

  return {
    status: 'retained',
    retainedUserId,
    clearedUserIds,
    shellCleared,
  };
}

/** Preserve an inconclusive session check; retain only a confirmed owner. */
export async function retainVerifiedAccountSession(
  verified: VerifiedSessionResult,
  options: AccountRetentionOptions,
): Promise<AccountRetentionResult> {
  if (verified.status === 'indeterminate') return { status: 'indeterminate' };
  return retainConfirmedAccount(
    verified.status === 'signed_out' ? null : verified.user,
    options,
  );
}
