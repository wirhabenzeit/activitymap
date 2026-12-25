import { randomUUID } from 'node:crypto';

import type { ActivityDTO } from '~/contracts/v1/activity';
import { makeEnvelope, responseEnvelope } from '~/contracts/v1/envelope';
import { errorEnvelope } from '~/contracts/v1/error';
import type { PhotoDTO } from '~/contracts/v1/photo';
import {
  syncBootstrapPageDTOSchema,
  syncBootstrapQuerySchema,
} from '~/contracts/v1/sync';
import {
  rejectUnexpectedOwner,
  syncOwnerFor,
} from '~/server/api/expected-owner';
import type { Actor } from '~/server/auth/actor';
import { requestIdFor } from '~/server/http/request-id';
import { DEFAULT_RETENTION_DAYS } from '~/server/repositories/changes';
import {
  decodeScopedBootstrapCursor,
  encodeScopedBootstrapCursor,
} from '~/server/sync/bootstrap-cursor';
import { encodeSyncCursor } from '~/server/sync/cursor';

export type BootstrapSnapshot = {
  sequence: number;
  lastSummaryReconciledAt: Date | null;
  matchingVersion: string;
  more: boolean;
  page:
    | { resource: 'activities'; items: ActivityDTO[] }
    | { resource: 'photos'; items: PhotoDTO[] };
};

export interface SyncBootstrapHandlerDependencies {
  createRequestId?: () => string;
  now?: () => Date;
  onError?: (error: unknown, requestId: string) => void;
  /** Resolves the authenticated Actor for a request, or `null` if unauthenticated. Wired in `route.ts` via `~/server/auth/actor.ts`'s `resolveActor`. */
  resolveActor: (request: Request) => Promise<Actor | null>;
  cursorBackend?: string;
  /** One page with the feed's head, read together so they are consistent. */
  bootstrapPage: (
    actor: Actor,
    args: {
      resource: 'activities' | 'photos';
      afterKey?: string;
      limit: number;
    },
  ) => Promise<BootstrapSnapshot>;
  defaultPageSize?: number;
  /** Overridable only for tests; production always uses `DEFAULT_RETENTION_DAYS`. */
  retentionDays?: number;
}

/**
 * Build the `GET /api/v1/sync/bootstrap` Route Handler (issue #123): a
 * stable keyset-paginated snapshot of the caller's activities or photos,
 * for a native client populating a fresh local SQLite store.
 *
 * Call shape: the client pages through `resource=activities` (the default)
 * until `nextCursor` is `null`, then repeats with `resource=photos`. The
 * very first request of a bootstrap run - `resource=activities` with no
 * `cursor` - captures and returns `snapshotCursor`, the change-feed
 * high-water mark at the moment bootstrap begins (never recomputed on later
 * pages, so it cannot silently drift forward and miss a concurrent
 * mutation). Once every page of both resources has been applied to local
 * storage, the client calls `/api/v1/sync/changes?cursor=<snapshotCursor>`
 * to pick up anything that changed while bootstrap was running - see
 * docs/swiftui-backend-preparation-plan.md, "Synchronization protocol".
 */
export function createSyncBootstrapHandler({
  createRequestId = randomUUID,
  now = () => new Date(),
  onError = () => undefined,
  resolveActor,
  cursorBackend,
  bootstrapPage,
  defaultPageSize,
  retentionDays = DEFAULT_RETENTION_DAYS,
}: SyncBootstrapHandlerDependencies) {
  return async function GET(request: Request): Promise<Response> {
    const requestId = requestIdFor(request, createRequestId);

    try {
      const actor = await resolveActor(request);
      if (!actor) {
        return Response.json(
          errorEnvelope('not_authenticated', 'Authentication is required.', {
            requestId,
          }),
          { status: 401 },
        );
      }
      const mismatch = rejectUnexpectedOwner(request, actor, requestId);
      if (mismatch) return mismatch;

      const url = new URL(request.url);
      const parsedQuery = syncBootstrapQuerySchema.safeParse({
        resource: url.searchParams.get('resource') ?? undefined,
        cursor: url.searchParams.get('cursor') ?? undefined,
        limit: url.searchParams.get('limit') ?? defaultPageSize,
      });
      if (!parsedQuery.success) {
        return Response.json(
          errorEnvelope(
            'validation_failed',
            'The query parameters are invalid.',
            {
              requestId,
              details: parsedQuery.error.flatten(),
            },
          ),
          { status: 400 },
        );
      }

      const { resource, cursor, limit } = parsedQuery.data;
      // The client-documented start of a whole bootstrap run is
      // `resource=activities` with no `cursor` (see this handler's own doc
      // comment). Only that exact request captures `snapshotCursor` - a
      // `resource=photos` first page must NOT also mint one: if it did, it
      // would be a later (or, under concurrent writes, only ever
      // non-decreasing but still wrong) high-water mark than the one
      // captured when activities pagination began, and reusing it would
      // silently drop any change that landed on an activity in between.
      const isFirstPage = resource === 'activities' && cursor === undefined;

      const cursorScope = cursorBackend && `${cursorBackend}.${resource}`;
      let afterKey: string | undefined;
      if (cursor !== undefined) {
        const { key, foreign } = decodeScopedBootstrapCursor(
          cursor,
          cursorScope,
        );
        if (foreign) {
          return Response.json(
            errorEnvelope(
              'sync_rebootstrap_required',
              'The requested cursor belongs to a different bootstrap scope.',
              { requestId },
            ),
            { status: 409 },
          );
        }
        if (key === null) {
          return Response.json(
            errorEnvelope(
              'validation_failed',
              'The `cursor` parameter is invalid.',
              {
                requestId,
              },
            ),
            { status: 400 },
          );
        }
        afterKey = key;
      }

      if (
        resource === 'activities' &&
        afterKey !== undefined &&
        !Number.isInteger(Number(afterKey))
      ) {
        return Response.json(
          errorEnvelope(
            'validation_failed',
            'The `cursor` parameter is invalid.',
            {
              requestId,
            },
          ),
          { status: 400 },
        );
      }

      const nowValue = now();
      const snapshot = await bootstrapPage(actor, {
        resource,
        afterKey,
        limit,
      });
      if (snapshot.page.resource !== resource)
        throw new Error('Bootstrap resource mismatch');
      const last = snapshot.page.items.at(-1);
      const lastKey = last && ('id' in last ? last.id : last.unique_id);
      if (snapshot.more && !lastKey)
        throw new Error('Empty advancing bootstrap page');
      const payload = {
        ...snapshot.page,
        nextCursor:
          snapshot.more && lastKey
            ? encodeScopedBootstrapCursor(lastKey, cursorScope)
            : null,
        snapshotCursor: isFirstPage
          ? encodeSyncCursor({
              sequence: snapshot.sequence,
              athleteId: actor.athleteId,
              issuedAt: nowValue,
              backend: cursorBackend,
            })
          : null,
        retention: {
          retentionDays,
          cursorValidUntil: new Date(
            nowValue.getTime() + retentionDays * 24 * 60 * 60 * 1000,
          ).toISOString(),
        },
        freshness: {
          lastSummaryReconciledAt:
            snapshot.lastSummaryReconciledAt?.toISOString() ?? null,
          placeMatchingVersion: snapshot.matchingVersion,
        },
      };

      const body = responseEnvelope(syncBootstrapPageDTOSchema).parse(
        makeEnvelope({ ...payload, owner: syncOwnerFor(actor) }, nowValue),
      );
      return Response.json(body);
    } catch (error) {
      onError(error, requestId);
      return Response.json(
        errorEnvelope('internal_error', 'The request could not be completed.', {
          requestId,
          retryable: true,
        }),
        { status: 500 },
      );
    }
  };
}
