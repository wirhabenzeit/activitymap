import { randomUUID } from 'node:crypto';

import { makeEnvelope, responseEnvelope } from '~/contracts/v1/envelope';
import { errorEnvelope } from '~/contracts/v1/error';
import {
  type SyncChangeItemDTO,
  syncChangesPageDTOSchema,
  syncChangesQuerySchema,
} from '~/contracts/v1/sync';
import {
  rejectUnexpectedOwner,
  syncOwnerFor,
} from '~/server/api/expected-owner';
import type { Actor } from '~/server/auth/actor';
import { requestIdFor } from '~/server/http/request-id';
import { DEFAULT_RETENTION_DAYS } from '~/server/repositories/changes';
import { encodeSyncCursor, tryDecodeSyncCursor } from '~/server/sync/cursor';
import { SyncRebootstrapRequiredError } from '~/server/sync/errors';

export type ChangesSnapshot = {
  items: SyncChangeItemDTO[];
  lastSequence: number;
  freshness: {
    lastSummaryReconciledAt: string | null;
    placeMatchingVersion?: string;
  };
};

export interface SyncChangesHandlerDependencies {
  createRequestId?: () => string;
  now?: () => Date;
  onError?: (error: unknown, requestId: string) => void;
  /** Resolves the authenticated Actor for a request, or `null` if unauthenticated. Wired in `route.ts` via `~/server/auth/actor.ts`'s `resolveActor`. */
  resolveActor: (request: Request) => Promise<Actor | null>;
  /** Binds a cursor to one backend, owner and epoch; see `~/server/library/convex.ts`. */
  cursorBackend?: string;
  /**
   * The page after a cursor, read with the feed's head in one backend
   * snapshot (`changesPage` in `backend/convex/sync.ts`). The backend owns
   * the retention floor, the high-water mark, the page's byte budget and the
   * resolution of each change to the owner's current row; it refuses a cursor
   * it cannot serve with `SyncRebootstrapRequiredError`.
   */
  changesPage: (
    actor: Actor,
    args: { after: number; limit: number },
  ) => Promise<ChangesSnapshot>;
  /** Overridable only for tests; production always uses `DEFAULT_RETENTION_DAYS`. */
  retentionDays?: number;
}

/**
 * Build the `GET /api/v1/sync/changes` Route Handler (issue #123): a
 * bounded, `sync_change.sequence`-ordered page of upserts and deletions
 * after the caller's cursor, for a native client to apply into local SQLite
 * in one transaction before advancing its own stored cursor.
 *
 * Never driven by `changed_at` (two changes can share a timestamp - see
 * `~/server/sync/cursor.ts`'s doc comment on exactly that bug in the legacy
 * offline sync this replaces) - always by `sequence`, via `changesPage`.
 *
 * A cursor that is malformed, from an unsupported version, belongs to a
 * different athlete, is older than the retention window, or points beyond
 * this athlete's current high-water mark always gets
 * `409 sync_rebootstrap_required`, never a partial or best-effort result.
 */
export function createSyncChangesHandler({
  createRequestId = randomUUID,
  now = () => new Date(),
  onError = () => undefined,
  resolveActor,
  cursorBackend,
  changesPage,
  retentionDays = DEFAULT_RETENTION_DAYS,
}: SyncChangesHandlerDependencies) {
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
      const parsedQuery = syncChangesQuerySchema.safeParse({
        cursor: url.searchParams.get('cursor') ?? undefined,
        limit: url.searchParams.get('limit') ?? undefined,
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

      const { cursor, limit } = parsedQuery.data;
      const decoded = tryDecodeSyncCursor(cursor);
      if (decoded === null) {
        return rebootstrapRequired(
          requestId,
          'The `cursor` parameter is invalid.',
        );
      }

      if (decoded.backend !== cursorBackend) {
        return rebootstrapRequired(
          requestId,
          'The requested cursor belongs to a different sync backend.',
        );
      }

      if (decoded.athleteId !== actor.athleteId) {
        return rebootstrapRequired(
          requestId,
          'The requested cursor belongs to a different athlete.',
          { reason: 'owner_mismatch' },
        );
      }

      const nowValue = now();
      const cursorValidUntil = new Date(
        Date.parse(decoded.issuedAt) + retentionDays * 24 * 60 * 60 * 1000,
      );
      if (nowValue.getTime() >= cursorValidUntil.getTime()) {
        return rebootstrapRequired(
          requestId,
          'The requested cursor is older than the retained change history.',
        );
      }

      const { items, freshness, lastSequence } = await changesPage(actor, {
        after: decoded.sequence,
        limit,
      });
      const nextCursor =
        lastSequence === decoded.sequence
          ? cursor
          : encodeSyncCursor({
              sequence: lastSequence,
              athleteId: actor.athleteId,
              issuedAt: nowValue,
              backend: cursorBackend,
            });
      const nextCursorValidUntil =
        lastSequence === decoded.sequence
          ? cursorValidUntil
          : new Date(nowValue.getTime() + retentionDays * 24 * 60 * 60 * 1000);
      const body = responseEnvelope(syncChangesPageDTOSchema).parse(
        makeEnvelope(
          {
            owner: syncOwnerFor(actor),
            items,
            nextCursor,
            retention: {
              retentionDays,
              cursorValidUntil: nextCursorValidUntil.toISOString(),
            },
            freshness,
          },
          nowValue,
        ),
      );
      return Response.json(body);
    } catch (error) {
      if (error instanceof SyncRebootstrapRequiredError)
        return rebootstrapRequired(requestId, error.message);
      onError(error, requestId);
      return Response.json(
        errorEnvelope('internal_error', 'The request could not be completed.', {
          requestId,
          retryable: true,
        }),
        { status: 500 },
      );
    }

    function rebootstrapRequired(
      id: string,
      message: string,
      details?: unknown,
    ): Response {
      return Response.json(
        errorEnvelope('sync_rebootstrap_required', message, {
          requestId: id,
          retryable: false,
          ...(details !== undefined ? { details } : {}),
        }),
        { status: 409 },
      );
    }
  };
}
