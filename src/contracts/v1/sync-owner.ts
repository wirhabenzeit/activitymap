import { z } from 'zod';

import { idString } from './primitives';

/**
 * Optional request header sent by web clients to bind cookie-authenticated
 * requests to the tab's expected account owner. Servers that recognize it
 * reject a mismatched session cookie with `409 session_owner_mismatch` before
 * reading or returning another account's rows.
 */
export const EXPECTED_OWNER_HEADER = 'x-activitymap-expected-user';

/**
 * Authoritative owner identity attached to sync and stream-summary responses so
 * clients can verify every payload matches the target local library scope
 * before publishing or persisting it.
 */
export const syncOwnerSchema = z.object({
  userId: z.string().min(1),
  athleteId: idString,
});

export type SyncOwner = z.infer<typeof syncOwnerSchema>;
