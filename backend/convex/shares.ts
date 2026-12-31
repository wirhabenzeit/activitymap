import { v } from 'convex/values';

import { toSharedActivityDTO } from '../../src/contracts/share/activity';
import {
  type RecapStatsRow,
  type SharedRecapStats,
  recapYearSchema,
  sharedRecapCountries,
  sharedRecapStats,
} from '../../src/contracts/share/recap';
import { knownRegions } from '../../src/lib/place-library';
import type { StoredStreamSummary } from '../../src/lib/streams/compact-summary';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
  internalMutation,
  internalQuery,
} from './_generated/server';
import { activityFor } from './activityWrites';
import { sourceConfirmed } from './ingestion';
import {
  accessDenied,
  jobFor,
  missingFromList,
  sweepFor,
} from './ingestionSweep';
import { boundary } from './library';
import { currentRecording, project } from './liveProjection';
import { actorFields, scopeFields } from './ownerScope';
import { idKey, ownerFor, requireWritableOwner } from './owners';

/**
 * Private share links for an account Convex writes for. A link is a hashed
 * capability token, an expiry, the athlete's one option (whether routes keep
 * their true ends) and an explicit set of the owner's activities. The app
 * creates the token and keeps the plaintext out of every store; this file
 * sees only its SHA-256.
 *
 * What a recipient gets is assembled here by the shared allow-list (`src/contracts/share/activity.ts`): route, name,
 * sport, date and the basic summary, never health, power or social fields.
 *
 * A link with `recap` shares a year's totals only (`src/contracts/share/recap.ts`).
 * They are added up when the link is opened, so nothing derived is stored
 * and deleted activities drop out by themselves. So does every activity that
 * Strava did not confirm as visible to others: totals never fall back on what
 * was true before a read that failed or is still owed.
 */

const MAX_ACTIVITIES = 200;
const MAX_LINKS_LISTED = 200;
const hash = v.string();
const fields = v.object({ showRouteEnds: v.boolean() });
/** Rows carry routes, so a page stays well inside the read limit. */
const RECAP_PAGE = 100;

const summaryOf = (link: {
  _id: string;
  createdAt: number;
  expiresAt: number;
  revokedAt?: number;
  fields: { showRouteEnds: boolean };
  activities: string[];
  recap?: { year: number; showName: boolean };
}) => ({
  id: link._id,
  createdAt: link.createdAt,
  expiresAt: link.expiresAt,
  revokedAt: link.revokedAt ?? null,
  fields: link.fields,
  activityIds: link.activities.map((key) => key.replace(/^0+/, '')),
  recap: link.recap ?? null,
});

/** SHA-256, base64url (src/server/sharing/tokens.ts), and a future expiry. */
function assertLink({
  tokenHash,
  expiresAt,
}: {
  tokenHash: string;
  expiresAt: number;
}) {
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(tokenHash) ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Date.now()
  )
    throw new Error('Invalid share link');
}

async function insertLink(
  ctx: MutationCtx,
  link: Pick<
    Doc<'shareLinks'>,
    'owner' | 'tokenHash' | 'expiresAt' | 'fields' | 'activities' | 'recap'
  >,
) {
  const taken = await ctx.db
    .query('shareLinks')
    .withIndex('by_token', (q) => q.eq('tokenHash', link.tokenHash))
    .unique();
  if (taken) throw new Error('Invalid share link');
  const id = await ctx.db.insert('shareLinks', {
    ...link,
    createdAt: Date.now(),
  });
  return summaryOf((await ctx.db.get('shareLinks', id))!);
}

/** The link behind a token and its owner while both still stand. */
async function openLink(ctx: QueryCtx, tokenHash: string) {
  const link = await ctx.db
    .query('shareLinks')
    .withIndex('by_token', (q) => q.eq('tokenHash', tokenHash))
    .unique();
  if (!link || link.revokedAt !== undefined || link.expiresAt <= Date.now())
    return null;
  const owner = await ctx.db.get('owners', link.owner);
  return owner && !owner.revoked ? { link, owner } : null;
}

/** Create a link for activities that are all in the owner's library; null
 * when one of them is not, so nothing is ever shared short. */
export const create = internalMutation({
  args: {
    scope: v.object(scopeFields),
    tokenHash: hash,
    expiresAt: v.number(),
    fields,
    activityIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const owner = await requireWritableOwner(ctx, args.scope, 'convex');
    assertLink(args);
    if (args.activityIds.length < 1 || args.activityIds.length > MAX_ACTIVITIES)
      throw new Error('Invalid share link');
    const keys = [...new Set(args.activityIds.map(idKey))];
    for (const key of keys) {
      const row = await activityFor(ctx, owner._id, key);
      if (!row || !project(row, owner)) return null;
    }
    return insertLink(ctx, {
      owner: owner._id,
      tokenHash: args.tokenHash,
      expiresAt: args.expiresAt,
      fields: args.fields,
      activities: keys,
    });
  },
});

/** Create a link to the totals of one year. */
export const createRecap = internalMutation({
  args: {
    scope: v.object(scopeFields),
    tokenHash: hash,
    expiresAt: v.number(),
    year: v.number(),
    showName: v.boolean(),
  },
  handler: async (ctx, args) => {
    const owner = await requireWritableOwner(ctx, args.scope, 'convex');
    assertLink(args);
    return insertLink(ctx, {
      owner: owner._id,
      tokenHash: args.tokenHash,
      expiresAt: args.expiresAt,
      fields: { showRouteEnds: false },
      activities: [],
      recap: {
        year: recapYearSchema.parse(args.year),
        showName: args.showName,
      },
    });
  },
});

/** The owner's links, newest first, whatever their status. */
export const list = internalQuery({
  args: { scope: v.object(scopeFields) },
  handler: async (ctx, { scope }) => {
    const owner = await requireWritableOwner(ctx, scope, 'convex');
    const links = await ctx.db
      .query('shareLinks')
      .withIndex('by_owner', (q) => q.eq('owner', owner._id))
      .order('desc')
      .take(MAX_LINKS_LISTED);
    return links.map(summaryOf);
  },
});

/** Revoke one of the owner's links. False for an unknown ID and for a link
 * of another owner alike. */
export const revoke = internalMutation({
  args: { scope: v.object(scopeFields), id: v.string() },
  handler: async (ctx, { scope, id }): Promise<boolean> => {
    const owner = await requireWritableOwner(ctx, scope, 'convex');
    const linkId = ctx.db.normalizeId('shareLinks', id);
    const link = linkId && (await ctx.db.get('shareLinks', linkId));
    if (!link || link.owner !== owner._id) return false;
    if (link.revokedAt === undefined)
      await ctx.db.patch('shareLinks', link._id, { revokedAt: Date.now() });
    return true;
  },
});

/** Revoke every active share link of an owner (for example when the athlete
 * deauthorizes Strava). Durable so re-signing in never revives old links;
 * idempotent and harmless for an owner with no Convex library yet. */
export const revokeAll = internalMutation({
  args: actorFields,
  handler: async (ctx, { userId, athleteId }): Promise<number> => {
    const owner = await ownerFor(ctx, userId);
    if (!owner) return 0;
    if (owner.athleteId !== athleteId)
      throw new Error('The owner belongs to another athlete');
    const now = Date.now();
    let revoked = 0;
    for (const link of await ctx.db
      .query('shareLinks')
      .withIndex('by_owner', (q) => q.eq('owner', owner._id))
      .collect()) {
      if (link.revokedAt === undefined) {
        await ctx.db.patch('shareLinks', link._id, { revokedAt: now });
        revoked++;
      }
    }
    return revoked;
  },
});

/**
 * What a token discloses, or null for every way it can fail (unknown,
 * revoked, expired, or its owner gone), which the caller must not tell
 * apart. An activity that was deleted or made private since is left out.
 * `athleteId` is for the caller's own check of the provider connection.
 */
export const view = internalQuery({
  args: { tokenHash: hash },
  handler: async (ctx, { tokenHash }) => {
    const open = await openLink(ctx, tokenHash);
    if (!open || open.link.recap) return null;
    const { link, owner } = open;
    const activities = [];
    for (const key of link.activities) {
      const row = await activityFor(ctx, owner._id, key);
      const item = row && project(row, owner);
      if (!row || !item || item.private) continue;
      const recording = await currentRecording(ctx, row, item);
      activities.push(
        toSharedActivityDTO(
          item,
          link.fields,
          (recording?.summary ?? null) as StoredStreamSummary | null,
        ),
      );
    }
    return {
      athleteId: owner.athleteId,
      createdAt: link.createdAt,
      expiresAt: link.expiresAt,
      fields: link.fields,
      activities,
    };
  },
});

/** What a yearly stats token opens, without the totals, or null for every
 * way it can fail. An activity link is not one. While Strava refuses access
 * no activity's visibility can be confirmed, so the link shows nothing. */
export const recapLink = internalQuery({
  args: { tokenHash: hash },
  handler: async (ctx, { tokenHash }) => {
    const open = await openLink(ctx, tokenHash);
    if (!open?.link.recap) return null;
    const { link, owner } = open;
    if (accessDenied(await sweepFor(ctx, owner._id))) return null;
    return {
      owner: owner._id,
      athleteId: owner.athleteId,
      expiresAt: link.expiresAt,
      ...link.recap!,
    };
  },
});

/** The signed-in athlete's own library, and whether the provider's activity
 * list has been read to its end at least once. Totals before then are short.
 * With `denied` it is not being read: the athlete must reconnect. */
export const recapOwner = internalQuery({
  args: { scope: v.object(scopeFields) },
  handler: async (ctx, { scope }) => {
    const owner = await requireWritableOwner(ctx, scope, 'convex');
    const sweep = await sweepFor(ctx, owner._id);
    const imported = sweep
      ? sweep.listReadAt !== undefined || sweep.completedAt !== undefined
      : (await boundary(ctx, owner, 'desc')) !== null;
    return { owner: owner._id, imported, denied: accessDenied(sweep) };
  },
});

/** One page of the year's activities, reduced to what totals need. Only those
 * that Strava confirmed as not private are in it, for links and comparisons
 * alike: an unknown setting, or one that may have changed, counts as private. */
export const recapRows = internalQuery({
  args: {
    owner: v.id('owners'),
    year: v.number(),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { owner: id, year, cursor }) => {
    const owner = await ctx.db.get('owners', id);
    if (!owner || owner.revoked) throw new Error('Activity owner unavailable');
    // Wall-clock dates differ from UTC by less than a day.
    const page = await ctx.db
      .query('activities')
      .withIndex('by_owner_live_start', (q) =>
        q
          .eq('owner', owner._id)
          .eq('generation', owner.generation)
          .eq('deleted', false)
          .gte('dto.start_date', `${year - 1}-12-31`)
          .lt('dto.start_date', `${year + 1}-01-02`),
      )
      .paginate({ numItems: RECAP_PAGE, cursor });
    const sweep = await sweepFor(ctx, owner._id);
    const rows = await Promise.all(
      page.page.map(async (row): Promise<RecapStatsRow[]> => {
        const { dto, key } = row;
        if (dto?.private !== false) return [];
        const job = await jobFor(ctx, owner._id, key);
        if (
          !sourceConfirmed(job) ||
          missingFromList(sweep, job, dto.start_date)
        )
          return [];
        const activity = project(row, owner);
        const regions = activity ? knownRegions(activity) : undefined;
        return [
          {
            sport_type: dto.sport_type,
            start_date_local: dto.start_date_local,
            distance: dto.distance,
            moving_time: dto.moving_time,
            total_elevation_gain: dto.total_elevation_gain,
            ...(regions !== undefined && {
              countries: regions && [
                ...new Set(regions.map((code) => code.slice(0, 2))),
              ],
            }),
          },
        ];
      }),
    );
    return {
      rows: rows.flat(),
      cursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/** Add up an owner's year. Only the totals leave this function. The number of
 * countries stands beside `stats`, whose schema in an app deployed before it
 * refuses unknown fields. */
export async function recapStatsOf(
  ctx: Pick<ActionCtx, 'runQuery'>,
  owner: Id<'owners'>,
  year: number,
): Promise<{ stats: SharedRecapStats; countries?: number }> {
  recapYearSchema.parse(year);
  const rows: RecapStatsRow[] = [];
  let cursor: string | null = null;
  do {
    const page: { rows: RecapStatsRow[]; cursor: string | null } =
      await ctx.runQuery(internal.shares.recapRows, { owner, year, cursor });
    rows.push(...page.rows);
    cursor = page.cursor;
  } while (cursor !== null);
  const countries = sharedRecapCountries(rows, year);
  return {
    stats: sharedRecapStats(rows, year, Date.now()),
    ...(countries !== undefined && { countries }),
  };
}
