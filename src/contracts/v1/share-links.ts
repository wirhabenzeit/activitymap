import { z } from 'zod';

import { sharedRecapStatsSchema } from '~/contracts/share/recap';
import {
  MAX_SHARE_LINK_ACTIVITIES,
  MAX_SHARE_LINK_TTL_MS,
  MIN_SHARE_LINK_TTL_MS,
  createRecapLinkInputSchema,
  shareLinkFieldOptionsSchema,
} from '~/server/sharing/validators';

import { isoDateTime } from './primitives';

// The service stores numeric IDs; reject strings that cannot round-trip safely.
export const createShareLinkRequestSchema = z
  .object({
    activityIds: z
      .array(
        z
          .string()
          .regex(/^[1-9]\d*$/)
          .refine(
            (id) => Number.isSafeInteger(Number(id)),
            'Activity ID exceeds the server storage range',
          ),
      )
      .min(1)
      .max(MAX_SHARE_LINK_ACTIVITIES),
    expiresInMs: z
      .number()
      .int()
      .min(MIN_SHARE_LINK_TTL_MS)
      .max(MAX_SHARE_LINK_TTL_MS),
    fields: shareLinkFieldOptionsSchema,
  })
  .strict();

// IDs belong to the backing store: Convex IDs and legacy UUIDs are opaque
// strings to clients. Ownership and existence are checked by the backend.
const shareLinkIdSchema = z.string().min(1).max(128);

export const createdShareLinkDTOSchema = z.object({
  id: shareLinkIdSchema,
  token: z.string().min(1),
  expiresAt: isoDateTime,
});

export const shareLinkSummaryDTOSchema = z.object({
  id: shareLinkIdSchema,
  createdAt: isoDateTime,
  expiresAt: isoDateTime,
  revokedAt: isoDateTime.nullable(),
  fields: shareLinkFieldOptionsSchema,
  activityCount: z.number().int().nonnegative(),
  /** Set on a link to one year's totals; it shares no activities. */
  recap: z
    .object({ year: z.number().int(), showName: z.boolean() })
    .nullable()
    .optional(),
  status: z.enum(['active', 'expired', 'revoked']),
});
export const shareLinkListDTOSchema = z.object({
  links: z.array(shareLinkSummaryDTOSchema),
});
export const revokeShareLinkRequestSchema = z
  .object({ id: shareLinkIdSchema })
  .strict();
export const revokeShareLinkResultSchema = z.object({
  status: z.literal('revoked'),
});

/** Error code when the preview was another account's. */
export const ACCOUNT_CHANGED = 'account_changed';
export const createRecapLinkRequestSchema = createRecapLinkInputSchema;
/** What a link would show now, for the athlete to check before creating it. */
export const recapLinkPreviewDTOSchema = z.object({
  stats: sharedRecapStatsSchema,
  /** The first name `showName` adds, or null when none is known. */
  name: z.string().nullable(),
  /** False until all activities were imported once: totals are still short. */
  imported: z.boolean(),
  /** ActivityMap cannot read the activities on Strava: nothing can be shared
   * or compared before the athlete connects again. */
  reconnect: z.boolean(),
  /** The account these totals belong to. Creation names it, so a preview
   * never confirms another account's stats. */
  accountId: z.string().min(1),
});

export type CreateRecapLinkRequest = z.input<
  typeof createRecapLinkRequestSchema
>;
export type RecapLinkPreviewDTO = z.infer<typeof recapLinkPreviewDTOSchema>;
export type CreateShareLinkRequest = z.input<
  typeof createShareLinkRequestSchema
>;
export type ShareLinkSummaryDTO = z.infer<typeof shareLinkSummaryDTOSchema>;
