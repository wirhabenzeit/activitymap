import type { StravaRateLimitUsage } from './client';

export type StravaBudgetTicket = { startedAt: Date; read: boolean };
export interface StravaRequestBudget {
  reserve(read: boolean): Promise<StravaBudgetTicket>;
  observe(
    ticket: StravaBudgetTicket,
    usage: StravaRateLimitUsage | null,
    status: number,
  ): Promise<void>;
}
export class StravaBudgetExceededError extends Error {
  readonly status = 429;
  constructor(public readonly retryAfterSeconds: number) {
    super('The shared Strava request budget is exhausted');
    this.name = 'StravaBudgetExceededError';
  }
}

/** Optional work yields to current app load without exhausting a quota window. */
export class StravaBudgetBusyError extends StravaBudgetExceededError {
  constructor() {
    super(30);
    this.name = 'StravaBudgetBusyError';
    this.message = 'The shared Strava request budget is busy';
  }
}

/**
 * What reading account histories leaves of each window for everything else:
 * the activity lists of new accounts (one read for 100 activities), sign-ins,
 * token refreshes, new activities and edits. All accounts share
 * what remains, so any number of new accounts reads at most 2,000 of
 * Strava's 3,000 reads a day.
 */
export const STRAVA_BACKFILL_RESERVES = { fifteenMinutes: 175, daily: 1000 };

export const STRAVA_RATE_LIMIT_15_MINUTE_RESERVE = 25;
export const STRAVA_RATE_LIMIT_DAILY_RESERVE = 100;
