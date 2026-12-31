import 'server-only';

import { z } from 'zod';

import { sharedActivityDTOSchema } from '~/contracts/share/activity';
import {
  type SharedRecapStats,
  sharedRecapStatsSchema,
} from '~/contracts/share/recap';
import type { Actor } from '~/server/auth/actor';

import { convexWriteBridge } from './convex-writer';

const fieldsSchema = z.object({ showRouteEnds: z.boolean() });
const linkSchema = z.object({
  id: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  revokedAt: z.number().nullable(),
  fields: fieldsSchema,
  activityIds: z.array(z.string()),
  /** Set on a link to a year's totals; such a link names no activities. */
  recap: z
    .object({ year: z.number(), showName: z.boolean() })
    .nullable()
    .default(null),
});
export type ConvexShareLink = z.infer<typeof linkSchema>;

const viewSchema = z
  .object({
    athleteId: z.string(),
    createdAt: z.number(),
    expiresAt: z.number(),
    fields: fieldsSchema,
    activities: z.array(sharedActivityDTOSchema),
  })
  .nullable();

/** The backend sends the number of countries beside the totals, and one
 * deployed before it does not send it. */
const recapTotals = {
  stats: sharedRecapStatsSchema,
  countries: sharedRecapStatsSchema.shape.countries,
};
function withCountries<
  T extends { stats: SharedRecapStats; countries?: number },
>({ countries, ...recap }: T) {
  return countries === undefined
    ? recap
    : { ...recap, stats: { ...recap.stats, countries } };
}
const ownRecapSchema = z
  .object({
    imported: z.boolean(),
    /** Strava refuses to list the owner's activities. */
    denied: z.boolean(),
    ...recapTotals,
  })
  .transform(withCountries);
const recapViewSchema = z
  .object({
    athleteId: z.string(),
    expiresAt: z.number(),
    showName: z.boolean(),
    ...recapTotals,
  })
  .transform(withCountries)
  .nullable();

/**
 * Share links of an account Convex writes for (backend/convex/shares.ts),
 * through the signed write bridge with the owner's current epoch.
 */
export function convexShareLinks(
  owner: Pick<Actor, 'userId' | 'athleteId'>,
  fetcher: typeof fetch = fetch,
) {
  const writer = convexWriteBridge(owner, fetcher);
  if (!writer) throw new Error('ACTIVITYMAP_CONVEX_SITE is not configured');
  let epoch: Promise<string> | undefined;
  const current = () =>
    (epoch ??= writer
      .write<{ epoch: string } | null>({ kind: 'state' })
      .then((state) => {
        if (!state) throw new Error('The owner is not provisioned in Convex');
        return state.epoch;
      }));
  return {
    /** Null when one of the activities is not in the owner's library. */
    async create(input: {
      tokenHash: string;
      expiresAt: number;
      fields: { showRouteEnds: boolean };
      activityIds: string[];
    }) {
      return linkSchema
        .nullable()
        .parse(
          await writer.write(
            { kind: 'createShare', ...input },
            await current(),
          ),
        );
    },
    async createRecap(input: {
      tokenHash: string;
      expiresAt: number;
      year: number;
      showName: boolean;
    }) {
      return linkSchema.parse(
        await writer.write(
          { kind: 'createRecapShare', ...input },
          await current(),
        ),
      );
    },
    /** The owner's own totals, exactly as a link to them would show them. */
    async recapStats(year: number) {
      return ownRecapSchema.parse(
        await writer.write({ kind: 'recapStats', year }, await current()),
      );
    },
    async list() {
      return z
        .array(linkSchema)
        .parse(await writer.write({ kind: 'listShares' }, await current()));
    },
    async revoke(id: string) {
      return writer.write<boolean>(
        { kind: 'revokeShare', id },
        await current(),
      );
    },
  };
}
export type ConvexShareLinks = ReturnType<typeof convexShareLinks>;

/**
 * What a share token discloses when the link lives in Convex, or null. The
 * token is the credential, so the request carries no owner; null as well
 * when no Convex site is configured.
 */
export async function convexShareView(
  tokenHash: string,
  fetcher: typeof fetch = fetch,
) {
  // The bridge signs for a caller; this operation ignores who it is.
  const writer = convexWriteBridge(
    { userId: 'share-view', athleteId: 0 },
    fetcher,
  );
  if (!writer) return null;
  return viewSchema.parse(await writer.write({ kind: 'shareView', tokenHash }));
}

/** The totals a yearly stats token discloses, or null. */
export async function convexRecapView(
  tokenHash: string,
  fetcher: typeof fetch = fetch,
) {
  const writer = convexWriteBridge(
    { userId: 'share-view', athleteId: 0 },
    fetcher,
  );
  if (!writer) return null;
  return recapViewSchema.parse(
    await writer.write({ kind: 'recapShareView', tokenHash }),
  );
}

/**
 * Durably revoke every active share link of an owner (for example when the
 * athlete withdraws Strava access). Unknown owners are harmless; local
 * development may have no configured site.
 */
export async function revokeAllSharesInConvex(
  owner: Pick<Actor, 'userId' | 'athleteId'>,
  fetcher: typeof fetch = fetch,
): Promise<number> {
  const writer = convexWriteBridge(owner, fetcher);
  if (!writer) return 0;
  return writer.write<number>({ kind: 'revokeAllShares' });
}
