import { findUserInternal } from '~/server/auth/users';
import { logger } from '~/server/logging/logger';
import { providerGatewayConfig } from '~/server/provider-gateway/config';
import {
  gatewayFailureFor,
  readFromStrava,
} from '~/server/provider-gateway/strava';
import { stravaBackfillBudget } from '~/server/repositories/strava-budget';

import { createProviderGatewayHandler } from './handler';

export const maxDuration = 60;
export const POST = createProviderGatewayHandler({
  // Off unless keys are configured and automated external effects are
  // enabled for this deployment.
  config: providerGatewayConfig,
  // Exactly the accounts whose library Convex writes.
  serves: async (userId) =>
    (await findUserInternal(userId))?.writer === 'convex',
  athleteFor: async (userId) =>
    (await findUserInternal(userId))?.athlete_id ?? null,
  read: (owner, operation, { backfill }) =>
    readFromStrava(owner, operation, {
      requestBudget: backfill ? stravaBackfillBudget : undefined,
    }),
  failureFor: gatewayFailureFor,
  onFailure: (failure, operation) =>
    logger.info('Provider gateway read failed', {
      kind: operation.kind,
      failure: failure.kind,
    }),
  onError: (error) =>
    logger.error('Provider gateway request failed', { error }),
});
