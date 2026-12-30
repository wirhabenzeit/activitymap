import { v } from 'convex/values';

import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type MutationCtx,
  type QueryCtx,
  internalMutation,
  internalQuery,
} from './_generated/server';
import { activityMetadataValidator } from './activityValidators';
import { activityFor, applySourceRecord } from './activityWrites';
import { matchMissing } from './catalogue';
import {
  LEASE_MS,
  incomplete,
  ingests,
  isBackfill,
  requestIngestion,
  retryDelayMs,
} from './ingestion';
import { scopeFields } from './ownerScope';
import { idKey, ownerFor } from './owners';

/**
 * Reconciliation for an owner Convex writes for: the backstop for provider
 * events that never arrive (backend/README.md, "Reconciliation").
 *
 * Each owner has one sweep row. A sweep is due when Convex becomes the
 * owner's writer and then every `SWEEP_INTERVAL_MS` after the last one
 * finished. It never writes an activity itself; it only asks the activity's
 * ingestion job (convex/ingestion.ts), which reads the activity in full.
 *
 * - **Scanning.** The worker (`ingestionWorker.sweep`) reads the provider's
 *   list of the owner's activities page by page, newest first. An entry
 *   that has never been seen here is added as a summary activity
 *   (`addSummaries`), so a new account's history appears within the scan. For every summary,
 *   `applyPage` records a fingerprint on the activity's job and asks for the
 *   activity when it is unknown here, when its fingerprint differs from the
 *   one recorded by the previous sweep, or when its job is blocked or
 *   failed. The first time a known activity is seen there is no fingerprint
 *   to compare with, so the summary is compared with the stored activity.
 *   An empty page ends the scan and starts the walk that finds the places
 *   along activities that have no match yet (`catalogue.matchMissing`), from
 *   their summary line while they have no recording.
 * - **Confirming.** An activity that the list did not contain is not
 *   thereby deleted. `confirm` walks the library and asks for each activity
 *   the scan did not see; the job's detail read decides whether it is gone.
 *   The same walk asks for activities that are in the list but incomplete
 *   here (never read in full, photos out of date, or no recording), which is
 *   how a library copied from Postgres mid-backfill is finished. At most
 *   `CONFIRM_LIMIT` are asked for per hour and owner, less those still
 *   waiting. They read as backfills (`ingestion.isBackfill`), for which all
 *   owners share one part of the request budget, so neither a wrong list, a
 *   large backlog nor many new accounts can use up the rest.
 *   Incomplete activities are left out while the owner is away
 *   (`recentlyActive`), and the walk starts over when they return.
 *
 * Leases, claims and the writer check work as they do for jobs.
 */

export const SWEEP_INTERVAL_MS = 6 * 24 * 60 * 60_000;
export const CONFIRM_LIMIT = 20;
export const CONFIRM_INTERVAL_MS = 60 * 60_000;
const CONFIRM_PAGE = 200;
/** How long after an owner last used the app their history is completed.
 * At `CONFIRM_LIMIT` an hour, someone who signs in once gets at most 960
 * activities. Sessions are renewed about once a day, so a window of one day
 * would also pause people who use the app daily. */
export const ACTIVE_FOR_MS = 2 * 24 * 60 * 60_000;
/** Rejected credentials: look again once a day. */
const BLOCKED_RETRY_MS = 24 * 60 * 60_000;
export const SWEEP_PAGE_SIZE = 100;

/** The summary fields a sweep compares with a stored activity. */
const summaryFields = {
  name: v.string(),
  sport_type: v.string(),
  distance: v.union(v.number(), v.null()),
  moving_time: v.union(v.number(), v.null()),
  elapsed_time: v.union(v.number(), v.null()),
  total_elevation_gain: v.union(v.number(), v.null()),
  start_date: v.string(),
  private: v.union(v.boolean(), v.null()),
  map_summary_polyline: v.union(v.string(), v.null()),
  photo_count: v.union(v.number(), v.null()),
  total_photo_count: v.union(v.number(), v.null()),
};

export function sweepFor(ctx: QueryCtx, owner: Id<'owners'>) {
  return ctx.db
    .query('ingestionSweeps')
    .withIndex('by_owner', (q) => q.eq('owner', owner))
    .unique();
}

function schedule(ctx: MutationCtx, owner: Id<'owners'>, at: number) {
  return ctx.scheduler.runAt(at, internal.ingestionWorker.sweep, { owner });
}

export function jobFor(ctx: QueryCtx, owner: Id<'owners'>, activity: string) {
  return ctx.db
    .query('ingestionJobs')
    .withIndex('by_owner_activity', (q) =>
      q.eq('owner', owner).eq('activity', activity),
    )
    .unique();
}

/**
 * Whether the owner used the app (website or iOS) in the last days. A sign-in
 * creates a session, and Better Auth renews it when it is used more than a
 * day after the last renewal (`updateAge` in src/lib/auth.ts), so this is
 * exact to a day. Provider events do not touch sessions.
 */
async function recentlyActive(ctx: QueryCtx, userId: string, now: number) {
  const sessions = await ctx.db
    .query('authRecords')
    .withIndex('by_model_userId', (q) =>
      q.eq('model', 'session').eq('userId', userId),
    )
    .order('desc')
    .take(100);
  return sessions.some(({ doc }) => {
    const { updatedAt } = doc as { updatedAt?: string | number };
    return (
      updatedAt !== undefined &&
      now - new Date(updatedAt).getTime() < ACTIVE_FOR_MS
    );
  });
}

/** The owner signed in or their session was renewed (convex/authStore.ts):
 * go on completing the history if that was paused. */
export async function ownerReturned(ctx: MutationCtx, userId: string) {
  const owner = await ownerFor(ctx, userId);
  const sweep = owner && (await sweepFor(ctx, owner._id));
  if (!owner || !sweep?.detailsPaused) return;
  const resumed = { detailsPaused: undefined, after: '' };
  // An unfinished sweep gets there by itself, at its own time.
  if (sweep.phase !== 'idle')
    return ctx.db.patch('ingestionSweeps', sweep._id, resumed);
  // The list was read; only the walk is repeated.
  const now = Date.now();
  await ctx.db.patch('ingestionSweeps', sweep._id, {
    ...resumed,
    phase: 'confirming',
    dueAt: now,
  });
  await schedule(ctx, owner._id, now);
}

/** Strava refuses to list the owner's activities: access was withdrawn, or
 * the owner did not grant it. Nothing stored can be confirmed meanwhile. */
export const accessDenied = (sweep: Doc<'ingestionSweeps'> | null) =>
  sweep?.error === 'credentials_rejected' || sweep?.error === 'forbidden';

/** Whether the owner's list, read to its end, did not hold an activity and
 * it was not asked for yet (`confirm` does so at a bounded rate). It may
 * have been deleted or made private. */
export const missingFromList = (
  sweep: Doc<'ingestionSweeps'> | null,
  job: Doc<'ingestionJobs'> | null,
  startDate: string,
) =>
  sweep?.phase === 'confirming' &&
  job?.seen !== sweep.number &&
  new Date(startDate).getTime() < sweep.scanBefore * 1000;

/** The sweep and its owner if `claim` still holds the lease. */
async function held(ctx: QueryCtx, owner: Id<'owners'>, claim: number) {
  const sweep = await sweepFor(ctx, owner);
  if (sweep?.lease?.claim !== claim) return null;
  return { sweep, owner: await ctx.db.get('owners', owner) };
}

async function release(
  ctx: MutationCtx,
  sweep: Doc<'ingestionSweeps'>,
  dueAt: number,
  fields: Partial<Doc<'ingestionSweeps'>> = {},
) {
  await ctx.db.patch('ingestionSweeps', sweep._id, {
    lease: undefined,
    error: undefined,
    attempt: 0,
    ...fields,
    dueAt,
  });
  await schedule(ctx, sweep.owner, dueAt);
}

async function extend(
  ctx: MutationCtx,
  sweep: Doc<'ingestionSweeps'>,
  claim: number,
  fields: Partial<Doc<'ingestionSweeps'>>,
) {
  const lease = { claim, expiresAt: Date.now() + LEASE_MS };
  await ctx.db.patch('ingestionSweeps', sweep._id, {
    ...fields,
    lease,
    attempt: 0,
    error: undefined,
  });
  await ctx.scheduler.runAt(lease.expiresAt, internal.ingestionSweep.recover, {
    owner: sweep.owner,
    claim,
  });
}

function stepFor(
  owner: Doc<'owners'>,
  claim: number,
  sweep: Pick<Doc<'ingestionSweeps'>, 'phase' | 'page' | 'scanBefore'>,
) {
  return {
    claim,
    owner: owner._id,
    userId: owner.userId,
    athleteId: owner.athleteId,
    phase: sweep.phase as 'scanning' | 'confirming',
    page: sweep.page,
    before: sweep.scanBefore,
  };
}
export type SweepStep = ReturnType<typeof stepFor>;

/** Make sure the owner has a sweep and that it is scheduled. Runs when
 * Convex becomes the owner's writer (owners.setWriter): the first sweep is
 * due at once, to find what the handoff may have missed. */
export const start = internalMutation({
  args: { owner: v.id('owners') },
  handler: async (ctx, { owner }) => {
    if (!ingests(await ctx.db.get('owners', owner))) return;
    const now = Date.now();
    const sweep = await sweepFor(ctx, owner);
    if (sweep) {
      if (!sweep.lease || sweep.lease.expiresAt <= now)
        await schedule(ctx, owner, Math.max(now, sweep.dueAt));
      return;
    }
    await ctx.db.insert('ingestionSweeps', {
      owner,
      number: 0,
      phase: 'idle',
      dueAt: now,
      scanBefore: 0,
      page: 1,
      after: '',
      attempt: 0,
      claims: 0,
    });
    await schedule(ctx, owner, now);
  },
});

/** Take a due sweep, starting a new one when the last has finished. */
export const claim = internalMutation({
  args: { owner: v.id('owners') },
  handler: async (ctx, args): Promise<SweepStep | null> => {
    const now = Date.now();
    const sweep = await sweepFor(ctx, args.owner);
    if (!sweep || sweep.dueAt > now || (sweep.lease?.expiresAt ?? 0) > now)
      return null;
    const owner = await ctx.db.get('owners', args.owner);
    if (!ingests(owner)) return null;
    const number = sweep.claims + 1;
    const next =
      sweep.phase === 'idle'
        ? {
            number: sweep.number + 1,
            phase: 'scanning' as const,
            page: 1,
            scanBefore: Math.floor(now / 1000),
            after: '',
            detailsPaused: undefined,
          }
        : {};
    const lease = { claim: number, expiresAt: now + LEASE_MS };
    await ctx.db.patch('ingestionSweeps', sweep._id, {
      ...next,
      claims: number,
      lease,
    });
    await ctx.scheduler.runAt(
      lease.expiresAt,
      internal.ingestionSweep.recover,
      { owner: args.owner, claim: number },
    );
    return stepFor(owner, number, { ...sweep, ...next });
  },
});

/** Record one page of the provider's list and ask for what differs. An
 * empty page ends the scan. Returns the next step, or null when the claim
 * no longer holds the sweep. */
export const applyPage = internalMutation({
  args: {
    owner: v.id('owners'),
    claim: v.number(),
    page: v.number(),
    items: v.array(
      v.object({
        id: v.string(),
        fingerprint: v.string(),
        fields: v.object(summaryFields),
      }),
    ),
  },
  handler: async (ctx, args): Promise<SweepStep | null> => {
    const holder = await held(ctx, args.owner, args.claim);
    if (!holder || holder.sweep.phase !== 'scanning') return null;
    const { sweep, owner } = holder;
    // Checked here as well as in the job: a handed-off owner's fingerprints
    // must not move while nothing can act on them.
    if (!ingests(owner)) throw new Error('Activity owner unavailable');
    if (args.page !== sweep.page || args.items.length > SWEEP_PAGE_SIZE)
      throw new Error('Unexpected sweep page');
    for (const { id, fingerprint, fields } of args.items) {
      const activity = idKey(id);
      const [job, row] = await Promise.all([
        jobFor(ctx, owner._id, activity),
        activityFor(ctx, owner._id, activity),
      ]);
      const dto =
        row && !row.deleted && row.generation === owner.generation
          ? row.dto
          : undefined;
      let wanted: boolean;
      // A match that failed needs no read; `matchMissing` asks for it again.
      if (
        job?.status === 'blocked' ||
        (job?.status === 'failed' && job.phase !== 'match')
      )
        wanted = true;
      else if (job?.summary !== undefined) wanted = job.summary !== fingerprint;
      else
        wanted =
          !dto ||
          Object.entries(fields).some(
            ([field, value]) =>
              JSON.stringify(dto[field as keyof typeof fields]) !==
              JSON.stringify(value),
          );
      const mark = { summary: fingerprint, seen: sweep.number };
      if (wanted)
        await ctx.db.patch(
          'ingestionJobs',
          await requestIngestion(ctx, owner._id, activity),
          mark,
        );
      else if (job) await ctx.db.patch('ingestionJobs', job._id, mark);
      else
        await ctx.db.insert('ingestionJobs', {
          owner: owner._id,
          activity,
          status: 'idle',
          phase: 'source',
          requested: 0,
          attempt: 0,
          revision: 0,
          claims: 0,
          ...mark,
        });
    }
    const next =
      args.items.length === 0
        ? {
            phase: 'confirming' as const,
            after: '',
            listReadAt: Date.now(),
          }
        : { page: sweep.page + 1 };
    if (args.items.length === 0) await matchMissing(ctx, owner);
    await extend(ctx, sweep, args.claim, next);
    return stepFor(owner, args.claim, { ...sweep, ...next });
  },
});

export const SUMMARIES_PER_CALL = 32;
/** Sorts after every activity key (20 digits). */
const NEWEST = '~';

/** Which of these list entries have never been seen here: no activity and
 * no record of a deleted one. */
export const unknown = internalQuery({
  args: { owner: v.id('owners'), ids: v.array(v.string()) },
  handler: async (ctx, { owner, ids }): Promise<string[]> => {
    if (ids.length > SWEEP_PAGE_SIZE) throw new Error('Too many list entries');
    const rows = await Promise.all(
      ids.map((id) => activityFor(ctx, owner, idKey(id))),
    );
    return ids.filter((_, index) => !rows[index]);
  },
});

/**
 * Add list entries that have never been seen here as summary activities, so
 * a library shows up at once (a new account's whole history, or an activity
 * whose event was missed) without a provider read per activity. They are
 * incomplete, and `confirm` asks for them at its bounded rate. An activity
 * that exists, or was deleted here, is left to its job.
 */
export const addSummaries = internalMutation({
  args: {
    owner: v.id('owners'),
    claim: v.number(),
    items: v.array(
      v.object({ id: v.string(), dto: activityMetadataValidator }),
    ),
  },
  handler: async (ctx, args): Promise<number> => {
    const holder = await held(ctx, args.owner, args.claim);
    if (!holder || holder.sweep.phase !== 'scanning') return 0;
    const { owner } = holder;
    if (!ingests(owner)) throw new Error('Activity owner unavailable');
    if (args.items.length > SUMMARIES_PER_CALL)
      throw new Error('Too many summaries');
    let added = 0;
    for (const { id, dto } of args.items) {
      if (await activityFor(ctx, owner._id, idKey(id))) continue;
      await applySourceRecord(ctx, {
        scope: {
          userId: owner.userId,
          athleteId: owner.athleteId,
          epoch: owner.epoch,
        },
        id,
        generation: owner.generation,
        // Nothing was ever written for this activity: any revision is new.
        sourceRevision: Date.now(),
        writer: 'convex',
        dto: { ...dto, geometry_state: 'summary' },
      });
      added++;
    }
    return added;
  },
});

/** Ask for activities the scan did not see, a bounded number at a time,
 * and finish the sweep when the whole library has been looked at. */
export const confirm = internalMutation({
  args: { owner: v.id('owners'), claim: v.number() },
  handler: async (ctx, args) => {
    const holder = await held(ctx, args.owner, args.claim);
    if (!holder || holder.sweep.phase !== 'confirming') return;
    const { sweep, owner } = holder;
    if (!ingests(owner)) throw new Error('Activity owner unavailable');
    const now = Date.now();
    // Asking for more while the last ones wait for the request budget would
    // only pile them up. A full page is a library busy with other work.
    const queued = await ctx.db
      .query('ingestionJobs')
      .withIndex('by_owner_status', (q) =>
        q.eq('owner', owner._id).eq('status', 'queued'),
      )
      .take(CONFIRM_PAGE);
    const limit =
      queued.length === CONFIRM_PAGE
        ? 0
        : CONFIRM_LIMIT -
          // A match alone uses none of that budget.
          queued.filter((job) => isBackfill(job) && job.phase !== 'match')
            .length;
    if (limit <= 0) return release(ctx, sweep, now + CONFIRM_INTERVAL_MS);
    const rows = await ctx.db
      .query('activities')
      .withIndex('by_owner_live_key', (q) =>
        q
          .eq('owner', owner._id)
          .eq('generation', owner.generation)
          .eq('deleted', false)
          .lt('key', sweep.after || NEWEST),
      )
      // Newest first: what an account looks at most is completed first.
      .order('desc')
      .take(CONFIRM_PAGE);
    const active = await recentlyActive(ctx, owner.userId, now);
    let asked = 0;
    let after = sweep.after;
    let detailsPaused = sweep.detailsPaused;
    for (const row of rows) {
      if (asked >= limit) break;
      after = row.key;
      // The list ended at the sweep's start: anything newer was not in it.
      if (
        !row.dto ||
        new Date(row.dto.start_date).getTime() >= sweep.scanBefore * 1000
      )
        continue;
      const job = await jobFor(ctx, owner._id, row.key);
      // In the list and complete: nothing to ask for. A job that is already
      // waiting or running will get there by itself, unless it is only for
      // the match of the summary line.
      if (
        job?.seen === sweep.number &&
        (!incomplete(row) || (job.status === 'queued' && job.phase !== 'match'))
      )
        continue;
      // In the list, so nothing is in doubt; only its details are missing.
      if (!active && job?.seen === sweep.number) {
        detailsPaused = true;
        continue;
      }
      await ctx.db.patch(
        'ingestionJobs',
        await requestIngestion(ctx, owner._id, row.key, { backfill: true }),
        { seen: sweep.number, summary: undefined },
      );
      asked++;
    }
    if (asked >= limit)
      return release(ctx, sweep, now + CONFIRM_INTERVAL_MS, {
        after,
        detailsPaused,
      });
    if (rows.length === CONFIRM_PAGE)
      return release(ctx, sweep, now, { after, detailsPaused });
    await release(ctx, sweep, now + SWEEP_INTERVAL_MS, {
      phase: 'idle',
      after: '',
      completedAt: now,
      detailsPaused,
    });
  },
});

/** End a run that did not finish, or that has used its time (`yield`). */
export const fail = internalMutation({
  args: {
    owner: v.id('owners'),
    claim: v.number(),
    failure: v.union(
      v.object({ kind: v.literal('yield') }),
      v.object({
        kind: v.literal('rate_limited'),
        retryAfterSeconds: v.number(),
      }),
      v.object({ kind: v.literal('blocked'), reason: v.string() }),
      v.object({ kind: v.literal('retry'), reason: v.string() }),
    ),
  },
  handler: async (ctx, { failure, ...args }) => {
    const holder = await held(ctx, args.owner, args.claim);
    if (!holder) return;
    const { sweep, owner } = holder;
    const now = Date.now();
    if (!ingests(owner)) {
      // Handed off while under way; `start` schedules it again.
      await ctx.db.patch('ingestionSweeps', sweep._id, {
        lease: undefined,
        dueAt: now,
        error: 'fenced',
      });
      return;
    }
    switch (failure.kind) {
      case 'yield':
        return release(ctx, sweep, now);
      case 'rate_limited':
        return release(
          ctx,
          sweep,
          now + Math.max(1, Math.ceil(failure.retryAfterSeconds)) * 1000,
          { error: 'rate_limited' },
        );
      case 'blocked':
        return release(ctx, sweep, now + BLOCKED_RETRY_MS, {
          error: failure.reason.slice(0, 200),
        });
      case 'retry': {
        const attempt = sweep.attempt + 1;
        return release(ctx, sweep, now + retryDelayMs(attempt), {
          attempt,
          error: failure.reason.slice(0, 200),
        });
      }
    }
  },
});

/** Scheduled for the end of every lease: retry a run that was lost. */
export const recover = internalMutation({
  args: { owner: v.id('owners'), claim: v.number() },
  handler: async (ctx, args) => {
    const holder = await held(ctx, args.owner, args.claim);
    const now = Date.now();
    if (!holder || holder.sweep.lease!.expiresAt > now) return;
    const { sweep, owner } = holder;
    if (!ingests(owner)) {
      await ctx.db.patch('ingestionSweeps', sweep._id, {
        lease: undefined,
        dueAt: now,
        error: 'fenced',
      });
      return;
    }
    const attempt = sweep.attempt + 1;
    await release(ctx, sweep, now + retryDelayMs(attempt), {
      attempt,
      error: 'lease_expired',
    });
  },
});

/** How long after a finished sweep a request for another is ignored. */
const REQUEST_COOLDOWN_MS = 5 * 60_000;
/** The same for a person asking from Settings ("Check Strava for missing
 * activities"): a whole list scan for one tap, so once an hour at most. */
export const EXPLICIT_REQUEST_COOLDOWN_MS = 60 * 60_000;

/** Start a sweep now instead of at its due time (the first fetch after
 * sign-up, or `explicit`ly from Settings). Active sweeps and recently
 * completed scans are left alone. A scan blocked
 * on missing gateway configuration can resume its existing page on retry, and
 * one that Strava refused does so once the owner has `reconnected`.
 * Returns whether work was scheduled. */
export const requestNow = internalMutation({
  args: {
    scope: v.object(scopeFields),
    explicit: v.optional(v.boolean()),
    reconnected: v.optional(v.boolean()),
  },
  handler: async (ctx, { scope, explicit, reconnected }): Promise<boolean> => {
    const owner = await ownerFor(ctx, scope.userId);
    if (
      !ingests(owner) ||
      owner.athleteId !== scope.athleteId ||
      owner.epoch !== scope.epoch
    )
      throw new Error('Activity owner unavailable');
    const sweep = await sweepFor(ctx, owner._id);
    const now = Date.now();
    if (reconnected) {
      // Every sign-in asks; only one that restores access needs a scan.
      const refused =
        accessDenied(sweep) ||
        (await ctx.db
          .query('ingestionJobs')
          .withIndex('by_owner_status', (q) =>
            q.eq('owner', owner._id).eq('status', 'blocked'),
          )
          .first()) !== null;
      if (!sweep || !refused || (sweep.lease?.expiresAt ?? 0) > now)
        return false;
      await ctx.db.patch('ingestionSweeps', sweep._id, {
        dueAt: now,
        error: undefined,
        attempt: 0,
      });
      await schedule(ctx, owner._id, now);
      return true;
    }
    // Once an operator restores the gateway, a user's explicit retry can
    // resume the failed page without waiting for the old configuration backoff.
    // Active leases and provider-imposed waits keep their ordinary guards.
    if (
      sweep?.error === 'The provider gateway is not configured' &&
      (!sweep.lease || sweep.lease.expiresAt <= now)
    ) {
      await ctx.db.patch('ingestionSweeps', sweep._id, {
        dueAt: now,
        error: undefined,
        attempt: 0,
      });
      await schedule(ctx, owner._id, now);
      return true;
    }
    if (
      !sweep ||
      sweep.phase !== 'idle' ||
      (sweep.lease && sweep.lease.expiresAt > now) ||
      sweep.dueAt <= now ||
      (sweep.completedAt !== undefined &&
        now - sweep.completedAt <
          (explicit ? EXPLICIT_REQUEST_COOLDOWN_MS : REQUEST_COOLDOWN_MS))
    )
      return false;
    await ctx.db.patch('ingestionSweeps', sweep._id, { dueAt: now });
    await schedule(ctx, owner._id, now);
    return true;
  },
});

/** The owner's sweep, for an operator:
 * `convex run ingestionSweep:status '{"userId":"<userId>"}'`. */
export const status = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    const owner = await ownerFor(ctx, userId);
    const sweep = owner && (await sweepFor(ctx, owner._id));
    if (!sweep) return null;
    return {
      number: sweep.number,
      phase: sweep.phase,
      page: sweep.page,
      scanStartedAt: sweep.phase === 'idle' ? null : sweep.scanBefore * 1000,
      dueAt: sweep.dueAt,
      running: !!sweep.lease && sweep.lease.expiresAt > Date.now(),
      attempt: sweep.attempt,
      error: sweep.error ?? null,
      completedAt: sweep.completedAt ?? null,
      /** When an explicit request will next be accepted, if not yet. */
      requestableAt:
        sweep.phase === 'idle' &&
        sweep.completedAt !== undefined &&
        sweep.completedAt + EXPLICIT_REQUEST_COOLDOWN_MS > Date.now()
          ? sweep.completedAt + EXPLICIT_REQUEST_COOLDOWN_MS
          : null,
    };
  },
});
