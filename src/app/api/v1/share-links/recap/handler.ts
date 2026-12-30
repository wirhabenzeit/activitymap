import { recapYearSchema } from '~/contracts/share/recap';
import { makeEnvelope } from '~/contracts/v1/envelope';
import {
  ACCOUNT_CHANGED,
  createRecapLinkRequestSchema,
  createdShareLinkDTOSchema,
  recapLinkPreviewDTOSchema,
} from '~/contracts/v1/share-links';
import {
  PRIVATE_API_HEADERS,
  apiFailure,
  mutationOriginAllowed,
} from '~/server/api/transport';
import {
  RecapAccountChangedError,
  type createRecapLinkForActor,
  type ownRecapForActor,
} from '~/server/application/share-recaps';
import type { Actor } from '~/server/auth/actor';
import { requestIdFor } from '~/server/http/request-id';
import { errorDiagnostic } from '~/server/logging/error-diagnostic';

type Dependencies = {
  resolveActor: (request: Request) => Promise<Actor | null>;
  preview: typeof ownRecapForActor;
  create: typeof createRecapLinkForActor;
  onError?: (error: object, requestId: string) => void;
};

const headers = { ...PRIVATE_API_HEADERS, 'Referrer-Policy': 'no-referrer' };

export function createRecapLinksHandler(
  deps: Dependencies,
  operation: 'preview' | 'create',
) {
  return async (request: Request): Promise<Response> => {
    const requestId = requestIdFor(request);
    const failure = (status: number, code: string, message: string) => {
      const response = apiFailure(requestId, status, code, message);
      response.headers.set('Referrer-Policy', 'no-referrer');
      return response;
    };
    try {
      const actor = await deps.resolveActor(request);
      if (!actor)
        return failure(401, 'not_authenticated', 'Authentication is required.');
      if (operation === 'preview') {
        const year = recapYearSchema.safeParse(
          Number(new URL(request.url).searchParams.get('year')),
        );
        if (!year.success)
          return failure(400, 'validation_failed', 'Choose a valid year.');
        const own = await deps.preview(actor, year.data);
        return Response.json(
          makeEnvelope(recapLinkPreviewDTOSchema.parse(own)),
          { headers },
        );
      }
      if (!mutationOriginAllowed(request, 'if-present'))
        return failure(403, 'forbidden', 'The request origin is not allowed.');
      const parsed = createRecapLinkRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success)
        return failure(
          400,
          'validation_failed',
          'Choose a year and an expiry between 1 hour and 30 days.',
        );
      const link = await deps.create(actor, parsed.data);
      return Response.json(
        makeEnvelope(
          createdShareLinkDTOSchema.parse({
            ...link,
            expiresAt: link.expiresAt.toISOString(),
          }),
        ),
        { status: 201, headers },
      );
    } catch (error) {
      if (error instanceof RecapAccountChangedError)
        return failure(
          409,
          ACCOUNT_CHANGED,
          'The signed-in account changed. Check the stats again.',
        );
      // Never log input, capability tokens, or errors that may contain them.
      deps.onError?.(errorDiagnostic(error), requestId);
      return failure(
        500,
        'internal_error',
        'The share request could not be completed.',
      );
    }
  };
}
