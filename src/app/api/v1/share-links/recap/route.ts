import { withAuthenticatedApiV1 } from '~/server/api/authenticated-boundary';
import {
  createRecapLinkForActor,
  ownRecapForActor,
} from '~/server/application/share-recaps';

import { shareLinkDependencies } from '../dependencies';
import { createRecapLinksHandler } from './handler';

const dependencies = {
  preview: ownRecapForActor,
  create: createRecapLinkForActor,
  onError: shareLinkDependencies.onError,
};

export const GET = withAuthenticatedApiV1(
  async (request, context) =>
    createRecapLinksHandler(
      { ...dependencies, resolveActor: context.actor },
      'preview',
    )(request),
  { route: 'GET /api/v1/share-links/recap', cache: 'private-no-store' },
);
export const POST = withAuthenticatedApiV1(
  async (request, context) =>
    createRecapLinksHandler(
      { ...dependencies, resolveActor: context.actor },
      'create',
    )(request),
  { route: 'POST /api/v1/share-links/recap', cache: 'private-no-store' },
);
