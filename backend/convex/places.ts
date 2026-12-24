import { v } from 'convex/values';

import { LIVE_CATALOGUE } from '../../src/server/places/catalogue-rows';
import {
  type QueryCtx,
  internalMutation,
  internalQuery,
} from './_generated/server';

/**
 * The catalogue a library that starts here is matched against: the live
 * catalogue (`LIVE_CATALOGUE`, convex/livePlaces.ts), or null before its
 * first completed publication.
 */
export const latest = internalQuery({
  args: {},
  handler: async (ctx: QueryCtx) => {
    const state = await ctx.db.query('placeCatalogueState').unique();
    return (state?.revision ?? 0) >= 1 ? { ...LIVE_CATALOGUE } : null;
  },
});

/** Upload URLs for a catalogue's stored files (its manifest and coverage). */
export const uploadUrls = internalMutation({
  args: { count: v.number() },
  handler: async (ctx, { count }) => {
    if (!Number.isSafeInteger(count) || count < 1 || count > 64)
      throw new Error('Upload URL batches hold 1-64 items');
    return Promise.all(
      Array.from({ length: count }, () => ctx.storage.generateUploadUrl()),
    );
  },
});
