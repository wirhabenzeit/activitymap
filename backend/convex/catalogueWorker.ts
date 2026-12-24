'use node';

import {
  catalogueIdentity,
  matchingVersion,
} from '../../src/server/places/matching-version';
import { internal } from './_generated/api';
import { internalAction } from './_generated/server';

/**
 * Match every library again under the matching recipe in the deployed code.
 * Run `convex run catalogueWorker:adopt` after a deployment that changes the
 * recipe; a publication of the live catalogue needs no adoption.
 *
 * The matching version is computed here, from the recipe in the deployed
 * code, so it is the one the ingestion worker looks for when it matches.
 */
export const adopt = internalAction({
  args: {},
  handler: async (
    ctx,
  ): Promise<{ snapshotId: string; revision: string; libraries: number }> => {
    const latest: { snapshotId: string; revision: string } | null =
      await ctx.runQuery(internal.places.latest, {});
    if (!latest) throw new Error('No place catalogue has been published');
    const { snapshotId, revision } = latest;
    const version = matchingVersion(latest);
    const libraries: number = await ctx.runMutation(internal.catalogue.adopt, {
      catalogue: catalogueIdentity(version),
      matchingVersion: version,
    });
    // `libraries`: how many of the first page of owners were moved.
    return { snapshotId, revision, libraries };
  },
});
