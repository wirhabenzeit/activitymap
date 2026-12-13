'use client';

import type { VerifiedSessionResult } from './session-verify';

export const LIVE_SAME_OWNER_RECOVERY_COOLDOWN_MS = 5_000;

export type LiveOwnerRecoveryController = {
  /** Enter pending-verification mode after a live ownership mismatch. */
  onOwnerMismatch: () => Promise<void>;
  /** Re-attempt verification while pending (online, visibility, timer, or manual retry). */
  retry: (options?: { manual?: boolean }) => Promise<void>;
  /** Reflect an offline transition while waiting to confirm the owner. */
  onOffline: () => void;
  /** Whether live sync is paused waiting to establish the owner and restart. */
  isPending: () => boolean;
  /** Cancel any future recovery when the session is retired or unmounted. */
  dispose: () => void;
};

/**
 * Keeps live sync recoverable after an ownership mismatch when session
 * verification is inconclusive (`indeterminate`) or deferred by the
 * same-owner recovery cooldown. Lives outside an individual `startLiveSession`
 * instance so stopping a mismatched live session never tears down the
 * listeners needed to confirm the owner and restart live sync without reload.
 */
export function createLiveOwnerRecovery(options: {
  verify: () => Promise<VerifiedSessionResult>;
  isCurrent: () => boolean;
  isOnline?: () => boolean;
  now?: () => number;
  cooldownMs?: number;
  onRestartLive: () => void;
  onIndeterminate: (retryAt: number | null) => void;
  onOfflineStatus: () => void;
  onSignedOut: () => void;
  onReplaced: (
    user: Extract<VerifiedSessionResult, { status: 'replaced' }>['user'],
  ) => void;
}): LiveOwnerRecoveryController {
  const isOnline =
    options.isOnline ??
    (() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const now = options.now ?? Date.now;
  const cooldownMs = options.cooldownMs ?? LIVE_SAME_OWNER_RECOVERY_COOLDOWN_MS;

  let disposed = false;
  let pending = false;
  let retryAt: number | null = null;
  let lastRecoveryAt: number | null = null;
  let inFlight: Promise<void> | null = null;

  const active = () => !disposed && options.isCurrent();

  const runVerification = (manual: boolean): Promise<void> => {
    if (!active() || !pending) return Promise.resolve();
    if (!isOnline()) {
      options.onOfflineStatus();
      return Promise.resolve();
    }
    if (!manual && retryAt !== null && now() < retryAt) {
      return Promise.resolve();
    }
    if (inFlight) return inFlight;

    const task = (async () => {
      const verified = await options.verify();
      if (!active() || !pending) return;

      if (verified.status === 'signed_out') {
        pending = false;
        retryAt = null;
        options.onSignedOut();
        return;
      }
      if (verified.status === 'replaced') {
        pending = false;
        retryAt = null;
        options.onReplaced(verified.user);
        return;
      }
      if (verified.status === 'indeterminate') {
        retryAt = verified.retryAt;
        options.onIndeterminate(verified.retryAt);
        return;
      }

      const currentTime = now();
      const coolingDown =
        !manual &&
        lastRecoveryAt !== null &&
        currentTime - lastRecoveryAt < cooldownMs;
      if (coolingDown) {
        retryAt = lastRecoveryAt! + cooldownMs;
        options.onIndeterminate(null);
        return;
      }

      pending = false;
      retryAt = null;
      lastRecoveryAt = currentTime;
      options.onRestartLive();
    })().finally(() => {
      if (inFlight === task) inFlight = null;
    });

    inFlight = task;
    return task;
  };

  return {
    onOwnerMismatch: () => {
      if (!active()) return Promise.resolve();
      pending = true;
      retryAt = null;
      return runVerification(false);
    },
    retry: (retryOptions = {}) => runVerification(Boolean(retryOptions.manual)),
    onOffline: () => {
      if (active() && pending) options.onOfflineStatus();
    },
    isPending: () => pending && active(),
    dispose: () => {
      disposed = true;
      pending = false;
      retryAt = null;
    },
  };
}
