import { withAuthenticatedApiV1 } from '~/server/api/authenticated-boundary';
import { libraryFor, notAuthenticated } from '~/server/library';
import { logger } from '~/server/logging/logger';

import { createSyncChangesHandler } from './handler';

const ROUTE = 'GET /api/v1/sync/changes';

// Next and Vercel compress this. Next drops a route's own `Content-Encoding`,
// so a body compressed here would reach clients as unlabelled gzip.
export const GET = withAuthenticatedApiV1(
  async (request, context) => {
    const library = await libraryFor(await context.actor());
    if (!library) return notAuthenticated(context.requestId);
    return createSyncChangesHandler({
      resolveActor: context.actor,
      activitiesRepo: library.activitiesRepo,
      photosRepo: library.photosRepo,
      changesRepo: library.changesRepo,
      changesPage: library.changesPage,
      cursorBackend: library.cursorBackend,
      itemByteBudget: 2 * 1024 * 1024,
      freshnessRepo: library.freshnessRepo,
      placesRepo: library.placesRepo,
      onError: (error, requestId) => {
        logger.error('GET /api/v1/sync/changes failed', { error, requestId });
      },
    })(request);
  },
  { route: ROUTE, cache: 'private-no-store' },
);
