import { z } from 'zod';

import {
  deleteAccountRequestSchema,
  deleteAccountResultSchema,
} from './account-deletion';
import { activityDTOSchema } from './activity';
import {
  mergeActivitiesRequestSchema,
  mergeFileRequestSchema,
  mergeUploadStateSchema,
  mergedActivityMetadataSchema,
} from './activity-merge';
import {
  activityRefreshResultSchema,
  activitySummaryFetchResultSchema,
  updateActivityRequestSchema,
} from './activity-mutations';
import {
  activityCompactStreamSummariesDTOSchema,
  activityCompactStreamSummaryDTOSchema,
  activityStreamSummariesDTOSchema,
  activityStreamSummaryDTOSchema,
  activityStreamsDTOSchema,
} from './activity-streams';
import { authenticationDTOSchema } from './auth';
import { responseEnvelope } from './envelope';
import { errorEnvelopeSchema } from './error';
import { ingestionStatusDTOSchema } from './ingestion-status';
import {
  mobileExchangeRequestSchema,
  mobileExchangeResponseDTOSchema,
  mobileSessionListDTOSchema,
  revokeSessionRequestSchema,
  stravaAppAttemptRequestSchema,
  stravaAppAttemptResponseDTOSchema,
  stravaAppCompleteRequestSchema,
} from './mobile-auth';
import { MAX_PAGE_SIZE, paginatedSchema } from './pagination';
import { photoDTOSchema } from './photo';
import { SCHEMA_VERSION } from './primitives';
import {
  createRecapLinkRequestSchema,
  createShareLinkRequestSchema,
  createdShareLinkDTOSchema,
  recapLinkPreviewDTOSchema,
  revokeShareLinkRequestSchema,
  revokeShareLinkResultSchema,
  shareLinkListDTOSchema,
} from './share-links';
import { stravaImportDTOSchema } from './strava-import';
import {
  nativeSyncConfigurationSchema,
  syncBootstrapPageDTOSchema,
  syncChangesPageDTOSchema,
  syncOwnerSchema,
} from './sync';
import { currentUserDTOSchema } from './user';

/**
 * Builds the v1 OpenAPI 3.1 document from the same Zod schemas the route
 * handlers validate against, so the checked-in document and the runtime
 * contract cannot drift silently (see issue #119).
 *
 * Every operation below has a matching Route Handler; the parity test beside
 * this file prevents either side from drifting independently.
 */
export function buildOpenApiDocument() {
  const registry = z.registry<{ id: string }>();
  registry.add(createShareLinkRequestSchema, { id: 'CreateShareLinkRequest' });
  registry.add(createRecapLinkRequestSchema, { id: 'CreateRecapLinkRequest' });
  registry.add(responseEnvelope(recapLinkPreviewDTOSchema), {
    id: 'RecapLinkPreviewResponse',
  });
  registry.add(responseEnvelope(createdShareLinkDTOSchema), {
    id: 'CreatedShareLinkResponse',
  });
  registry.add(responseEnvelope(shareLinkListDTOSchema), {
    id: 'ShareLinkListResponse',
  });
  registry.add(revokeShareLinkRequestSchema, { id: 'RevokeShareLinkRequest' });
  registry.add(responseEnvelope(revokeShareLinkResultSchema), {
    id: 'RevokeShareLinkResponse',
  });
  registry.add(authenticationDTOSchema, { id: 'Authentication' });
  registry.add(currentUserDTOSchema, { id: 'CurrentUser' });
  registry.add(activityDTOSchema, { id: 'Activity' });
  registry.add(updateActivityRequestSchema, { id: 'UpdateActivityRequest' });
  registry.add(mergeFileRequestSchema, { id: 'MergeFileRequest' });
  registry.add(mergeActivitiesRequestSchema, { id: 'MergeActivitiesRequest' });
  registry.add(mergedActivityMetadataSchema, { id: 'MergedActivityMetadata' });
  registry.add(responseEnvelope(mergeUploadStateSchema), {
    id: 'MergeUploadStateResponse',
  });
  registry.add(responseEnvelope(activityDTOSchema), { id: 'ActivityResponse' });
  registry.add(responseEnvelope(activityRefreshResultSchema), {
    id: 'RefreshActivityResponse',
  });
  registry.add(responseEnvelope(activitySummaryFetchResultSchema), {
    id: 'ActivitySummaryFetchResponse',
  });
  registry.add(responseEnvelope(activityStreamsDTOSchema), {
    id: 'ActivityStreamsResponse',
  });
  registry.add(responseEnvelope(activityStreamSummaryDTOSchema), {
    id: 'ActivityStreamSummaryResponse',
  });
  registry.add(responseEnvelope(activityStreamSummariesDTOSchema), {
    id: 'ActivityStreamSummariesResponse',
  });
  registry.add(responseEnvelope(activityCompactStreamSummaryDTOSchema), {
    id: 'ActivityCompactStreamSummaryResponse',
  });
  registry.add(responseEnvelope(activityCompactStreamSummariesDTOSchema), {
    id: 'ActivityCompactStreamSummariesResponse',
  });
  registry.add(photoDTOSchema, { id: 'Photo' });
  registry.add(syncOwnerSchema, { id: 'SyncOwner' });
  registry.add(responseEnvelope(nativeSyncConfigurationSchema.nullable()), {
    id: 'NativeSyncConfigurationResponse',
  });
  registry.add(responseEnvelope(syncBootstrapPageDTOSchema), {
    id: 'SyncBootstrapPageResponse',
  });
  registry.add(responseEnvelope(syncChangesPageDTOSchema), {
    id: 'SyncChangesPageResponse',
  });
  registry.add(responseEnvelope(ingestionStatusDTOSchema), {
    id: 'IngestionStatusResponse',
  });
  registry.add(errorEnvelopeSchema, { id: 'FailureResponse' });
  registry.add(responseEnvelope(stravaImportDTOSchema), {
    id: 'StravaImportResponse',
  });
  registry.add(responseEnvelope(currentUserDTOSchema), {
    id: 'CurrentUserResponse',
  });
  registry.add(responseEnvelope(paginatedSchema(activityDTOSchema)), {
    id: 'ActivityPageResponse',
  });
  registry.add(responseEnvelope(paginatedSchema(photoDTOSchema)), {
    id: 'PhotoPageResponse',
  });
  registry.add(mobileExchangeRequestSchema, { id: 'MobileExchangeRequest' });
  registry.add(responseEnvelope(mobileExchangeResponseDTOSchema), {
    id: 'MobileExchangeResponse',
  });
  registry.add(stravaAppAttemptRequestSchema, {
    id: 'StravaAppAttemptRequest',
  });
  registry.add(responseEnvelope(stravaAppAttemptResponseDTOSchema), {
    id: 'StravaAppAttemptResponse',
  });
  registry.add(stravaAppCompleteRequestSchema, {
    id: 'StravaAppCompleteRequest',
  });
  registry.add(responseEnvelope(mobileSessionListDTOSchema), {
    id: 'MobileSessionListResponse',
  });
  registry.add(revokeSessionRequestSchema, { id: 'RevokeSessionRequest' });
  registry.add(deleteAccountRequestSchema, { id: 'DeleteAccountRequest' });
  registry.add(responseEnvelope(deleteAccountResultSchema), {
    id: 'DeleteAccountResponse',
  });

  const { schemas: rawSchemas } = z.toJSONSchema(registry, {
    target: 'draft-2020-12',
    uri: (id) => `#/components/schemas/${id}`,
  });

  // OpenAPI's `components.schemas` entries are referenced by their map key,
  // not by a JSON Schema `$id`/`$schema` pair, so strip those before
  // embedding — keeping them risks confusing a resolver that treats `$id`
  // as declaring a new base URI.
  const schemas: Record<string, unknown> = {};
  for (const [name, schema] of Object.entries(rawSchemas)) {
    const { $id, $schema, ...rest } = schema as Record<string, unknown>;
    void $id;
    void $schema;
    schemas[name] = rest;
  }

  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

  const errorResponse = (description: string) => ({
    description,
    content: { 'application/json': { schema: ref('FailureResponse') } },
  });

  const security = [{ cookieAuth: [] }, { bearerAuth: [] }];

  return {
    openapi: '3.1.0',
    info: {
      title: 'ActivityMap API',
      version: `v${SCHEMA_VERSION}`,
    },
    components: {
      schemas,
      securitySchemes: {
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'better-auth.session_token',
          description: 'The existing web session cookie (see issue #117).',
        },
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description:
            'An ActivityMap-issued bearer credential, exchanged per issue #121. Never a Strava token.',
        },
      },
    },
    paths: {
      '/api/v1/share-links': {
        get: {
          operationId: 'listShareLinks',
          summary: 'List the caller’s links without capability tokens',
          security,
          responses: {
            '200': {
              description: 'Share links',
              content: {
                'application/json': { schema: ref('ShareLinkListResponse') },
              },
            },
            '401': errorResponse('Authentication required'),
            '429': errorResponse('Rate limited'),
            '500': errorResponse('Share request failed'),
          },
        },
        post: {
          operationId: 'createShareLink',
          summary: 'Create an explicitly confirmed, expiring activity share',
          security,
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('CreateShareLinkRequest') },
            },
          },
          responses: {
            '201': {
              description:
                'Capability token returned once; open /share/{token} on this deployment',
              content: {
                'application/json': { schema: ref('CreatedShareLinkResponse') },
              },
            },
            '400': errorResponse('Invalid activity subset or expiry'),
            '401': errorResponse('Authentication required'),
            '403': errorResponse('Activity ownership or origin denied'),
            '429': errorResponse('Rate limited'),
            '500': errorResponse('Share request failed'),
          },
        },
      },
      '/api/v1/share-links/recap': {
        get: {
          operationId: 'previewRecapLink',
          summary: 'The totals a yearly stats link would show the recipient',
          security,
          parameters: [
            {
              name: 'year',
              in: 'query',
              required: true,
              schema: { type: 'integer' },
            },
          ],
          responses: {
            '200': {
              description: 'Totals of the year, without private activities',
              content: {
                'application/json': {
                  schema: ref('RecapLinkPreviewResponse'),
                },
              },
            },
            '400': errorResponse('Invalid year'),
            '401': errorResponse('Authentication required'),
            '429': errorResponse('Rate limited'),
            '500': errorResponse('Share request failed'),
          },
        },
        post: {
          operationId: 'createRecapLink',
          summary:
            'Create an expiring link to one year’s totals, without activities',
          security,
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('CreateRecapLinkRequest') },
            },
          },
          responses: {
            '201': {
              description:
                'Capability token returned once; open /share/recap/{token} on this deployment',
              content: {
                'application/json': { schema: ref('CreatedShareLinkResponse') },
              },
            },
            '400': errorResponse('Invalid year or expiry'),
            '401': errorResponse('Authentication required'),
            '403': errorResponse('Origin denied'),
            '409': errorResponse(
              'The signed-in account is not the one whose totals were previewed',
            ),
            '429': errorResponse('Rate limited'),
            '500': errorResponse('Share request failed'),
          },
        },
      },
      '/api/v1/share-links/revoke': {
        post: {
          operationId: 'revokeShareLink',
          summary: 'Immediately revoke one of the caller’s links',
          security,
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('RevokeShareLinkRequest') },
            },
          },
          responses: {
            '200': {
              description: 'Revoked',
              content: {
                'application/json': { schema: ref('RevokeShareLinkResponse') },
              },
            },
            '400': errorResponse('Invalid link ID'),
            '401': errorResponse('Authentication required'),
            '403': errorResponse('Origin denied'),
            '404': errorResponse('Link not found'),
            '429': errorResponse('Rate limited'),
            '500': errorResponse('Share request failed'),
          },
        },
      },

      '/api/v1/activity-merges': {
        post: {
          operationId: 'mergeActivities',
          summary: 'Merge consecutive activities into one new Strava activity',
          description:
            'Rebuilds one recording from the activities’ streams, uploads it to Strava and applies the metadata once Strava created it. The originals are not deleted: Strava’s API cannot delete activities. Answers `processing` when Strava is slow; continue with /api/v1/activity-merges/uploads/{id}. 404 for athletes the feature is not rolled out to.',
          security,
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('MergeActivitiesRequest') },
            },
          },
          responses: {
            '200': {
              description: 'Upload state',
              content: {
                'application/json': { schema: ref('MergeUploadStateResponse') },
              },
            },
            '400': errorResponse('Invalid selection or metadata'),
            '401': errorResponse('Authentication required'),
            '403': errorResponse('Origin denied'),
            '404': errorResponse('An activity is unavailable'),
            '409': errorResponse('Strava not connected'),
            '422': errorResponse('The activities cannot be merged'),
            '429': errorResponse('Rate limited'),
            '503': errorResponse('Strava unavailable'),
          },
        },
      },
      '/api/v1/activity-merges/file': {
        post: {
          operationId: 'mergedActivityFile',
          summary: 'The merged FIT file, without uploading it',
          security,
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('MergeFileRequest') },
            },
          },
          responses: {
            '200': {
              description: 'FIT activity file',
              content: {
                'application/vnd.ant.fit': {
                  schema: { type: 'string', format: 'binary' },
                },
              },
            },
            '400': errorResponse('Invalid selection'),
            '401': errorResponse('Authentication required'),
            '403': errorResponse('Origin denied'),
            '404': errorResponse('An activity is unavailable'),
            '409': errorResponse('Strava not connected'),
            '422': errorResponse('The activities cannot be merged'),
            '429': errorResponse('Rate limited'),
            '503': errorResponse('Strava unavailable'),
          },
        },
      },
      '/api/v1/activity-merges/uploads/{id}': {
        post: {
          operationId: 'continueMergeUpload',
          summary:
            'Check a processing merge upload and apply its metadata once ready',
          security,
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', pattern: '^\\d{1,19}$' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('MergedActivityMetadata') },
            },
          },
          responses: {
            '200': {
              description: 'Upload state',
              content: {
                'application/json': { schema: ref('MergeUploadStateResponse') },
              },
            },
            '400': errorResponse('Invalid upload ID or metadata'),
            '401': errorResponse('Authentication required'),
            '403': errorResponse('Origin denied'),
            '404': errorResponse('Upload unknown'),
            '409': errorResponse('Strava not connected'),
            '429': errorResponse('Rate limited'),
            '503': errorResponse('Strava unavailable'),
          },
        },
      },
      '/api/v1/account/delete': {
        post: {
          operationId: 'deleteAccount',
          summary:
            'Permanently delete the authenticated ActivityMap account and its data',
          description:
            'Deletes immediately and revokes every session. Original Strava activities are unaffected. Cookie clients must send the deployment Origin; native clients use signed bearer authentication. No target user ID is accepted.',
          security,
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('DeleteAccountRequest') },
            },
          },
          responses: {
            '200': {
              description: 'Account and data deleted',
              content: {
                'application/json': { schema: ref('DeleteAccountResponse') },
              },
            },
            '400': errorResponse('Missing or invalid deletion confirmation'),
            '401': errorResponse('No valid session'),
            '403': errorResponse('Invalid or missing browser Origin'),
            '429': errorResponse('Rate limited'),
            '500': errorResponse(
              'Deletion failed; the transaction was rolled back',
            ),
          },
        },
      },
      '/api/v1/me': {
        get: {
          operationId: 'getCurrentUser',
          summary: 'Get the authenticated user',
          security,
          responses: {
            '200': {
              description: 'The current user',
              content: {
                'application/json': { schema: ref('CurrentUserResponse') },
              },
            },
            '401': errorResponse(
              'No valid session or bearer credential was presented',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
            '500': errorResponse(
              'The server could not serialize a valid contract response',
            ),
          },
        },
      },
      '/api/v1/strava-import': {
        get: {
          operationId: 'getStravaImport',
          summary: 'Read the caller’s manual Strava fetch status',
          security,
          description:
            'Read-only run status. Poll every three seconds while a run is active and Settings is visible. Expired leases report interruption.',
          responses: {
            '200': {
              description: 'Current run and cooldown',
              content: {
                'application/json': { schema: ref('StravaImportResponse') },
              },
            },
            '401': errorResponse('Authentication required'),
            '429': errorResponse('Too many requests; honor Retry-After'),
            '500': errorResponse('Status unavailable'),
          },
        },
        post: {
          operationId: 'startStravaImport',
          summary: 'Fetch more Strava data in the background',
          security,
          description:
            'Starts a bounded background fetch of recent summaries, pending details/photos and older history. Existing runs and five-minute cooldowns are shared across devices. Progress checkpoints survive later runs; shared Strava quotas still apply. This operation never fetches activity streams.',
          responses: {
            '202': {
              description: 'Background run accepted',
              content: {
                'application/json': { schema: ref('StravaImportResponse') },
              },
            },
            '200': {
              description:
                'An existing run or cooldown is returned without dispatching more work',
              content: {
                'application/json': { schema: ref('StravaImportResponse') },
              },
            },
            '401': errorResponse('Authentication required'),
            '403': errorResponse(
              'Origin rejected or external effects disabled',
            ),
            '409': errorResponse('Reconnect Strava'),
            '429': errorResponse('Too many requests; honor Retry-After'),
            '500': errorResponse('Could not start the run'),
          },
        },
      },
      '/api/v1/ingestion-status': {
        get: {
          operationId: 'getIngestionStatus',
          summary: "The caller's Strava import coverage and progress",
          description:
            "Read-only, account-scoped status of what ActivityMap has imported from Strava (history, details, photo metadata and streams) and whether automatic work will continue. It never reflects a client's own local sync state, never calls Strava, and is privately cacheable for `max-age`; clients should not poll faster. See docs/ingestion-status.md.",
          security,
          responses: {
            '200': {
              description: 'The ingestion status as observed now',
              content: {
                'application/json': { schema: ref('IngestionStatusResponse') },
              },
            },
            '401': errorResponse(
              'No valid session or bearer credential was presented',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
            '500': errorResponse('The status could not be read'),
          },
        },
      },
      '/api/v1/sync/bootstrap': {
        get: {
          operationId: 'syncBootstrap',
          summary: "Paginated snapshot of the caller's activities or photos",
          description:
            'Stable keyset pagination, never offset - see docs/swiftui-backend-preparation-plan.md, "Synchronization protocol". Page through `resource=activities` (the default) until `nextCursor` is null, then repeat with `resource=photos`. The first page of a bootstrap run (no `cursor`) returns `snapshotCursor`, the change-feed high-water mark at that moment; once every page has been applied locally, call `/api/v1/sync/changes?cursor=<snapshotCursor>` to catch anything that changed during bootstrap.',
          security,
          parameters: [
            {
              name: 'resource',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['activities', 'photos'] },
              description:
                'Which entity type to page through (default `activities`)',
            },
            {
              name: 'cursor',
              in: 'query',
              required: false,
              schema: { type: 'string' },
              description: 'Opaque pagination cursor from a previous response',
            },
            {
              name: 'limit',
              in: 'query',
              required: false,
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: MAX_PAGE_SIZE,
              },
              description: 'Maximum number of items to return',
            },
          ],
          responses: {
            '200': {
              description: 'A page of the bootstrap snapshot',
              content: {
                'application/json': {
                  schema: ref('SyncBootstrapPageResponse'),
                },
              },
            },
            '400': errorResponse(
              'The `resource`, `cursor`, or `limit` parameter is invalid',
            ),
            '401': errorResponse(
              'No valid session or bearer credential was presented',
            ),
            '409': errorResponse(
              'The cursor belongs to a different bootstrap scope (`sync_rebootstrap_required`) or the active session does not match `X-ActivityMap-Expected-User` (`session_owner_mismatch`)',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
          },
        },
      },
      '/api/v1/sync/native': {
        get: {
          operationId: 'nativeSyncConfiguration',
          summary: 'Discover the account’s native Convex library transport',
          description:
            'Returns a Convex deployment URL and protocol version, or null when unavailable. Authenticate /api/auth/token with the same bearer session to obtain a short-lived JWT. Clients fall back to HTTP sync if the native queries are unavailable.',
          responses: {
            '200': {
              description: 'Native sync configuration or null',
              content: {
                'application/json': {
                  schema: ref('NativeSyncConfigurationResponse'),
                },
              },
            },
            '401': errorResponse('Authentication is required'),
            '429': errorResponse('Too many requests; see Retry-After'),
          },
        },
      },
      '/api/v1/sync/changes': {
        get: {
          operationId: 'syncChanges',
          summary:
            'Ordered activity/photo upserts and deletions after a cursor',
          description:
            'Never driven by `changed_at` - always by `sync_change.sequence` - so no change can be skipped or duplicated at a page boundary. See docs/swiftui-backend-preparation-plan.md, "Delta synchronization". Safe to replay: applying the same page twice, or resuming after an interruption with the last cursor a client actually committed, produces the same end state.',
          security,
          parameters: [
            {
              name: 'cursor',
              in: 'query',
              required: true,
              schema: { type: 'string' },
              description:
                'Opaque cursor from a prior bootstrap `snapshotCursor` or a prior changes page `nextCursor`',
            },
            {
              name: 'limit',
              in: 'query',
              required: false,
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: MAX_PAGE_SIZE,
              },
              description: 'Maximum number of changes to return',
            },
          ],
          responses: {
            '200': {
              description: 'A page of changes after the given cursor',
              content: {
                'application/json': { schema: ref('SyncChangesPageResponse') },
              },
            },
            '400': errorResponse(
              'The `cursor` or `limit` parameter is invalid',
            ),
            '401': errorResponse(
              'No valid session or bearer credential was presented',
            ),
            '409': errorResponse(
              'The cursor is malformed, unsupported, or older than the retained change history (`sync_rebootstrap_required`), or the active session does not match `X-ActivityMap-Expected-User` (`session_owner_mismatch`)',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
          },
        },
      },
      '/api/v1/activities/{id}/streams': {
        get: {
          operationId: 'getActivityStreams',
          summary: 'Get raw streams for an owned activity',
          security,
          description:
            'By default, a cache miss or stale generation fetches synchronously with a 20-second upstream deadline. A concurrent fetch returns 202; poll after Retry-After. fetch=none only inspects local state. Missing/inaccessible activities and disconnected accounts return 404 without availability information. Successful empty or partial streams return 200; absent keys denote unavailable sensors only when metadata.state is current. Invalidated samples are withheld. Activity tombstones invalidate the entire local stream cache. Stored sets have no age limit; expires_at is always null and kept for compatibility.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', pattern: '^[1-9][0-9]*$' },
              description: 'Decimal activity ID, never a floating-point number',
            },
            {
              name: 'fetch',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['auto', 'none'],
                default: 'auto',
              },
            },
            {
              name: 'refresh',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['true', 'false'],
                default: 'false',
              },
              description:
                'Request a refresh; deduplicated and limited to once per minute per activity. Incompatible with fetch=none.',
            },
          ],
          responses: {
            '200': {
              description:
                'Stored streams and explicit availability/freshness; fetch=none may return not_fetched or failed state',
              content: {
                'application/json': { schema: ref('ActivityStreamsResponse') },
              },
            },
            '202': {
              description:
                'Fetch already in progress or invalidated during this request; see Retry-After',
              content: {
                'application/json': { schema: ref('ActivityStreamsResponse') },
              },
            },
            '400': errorResponse('Invalid activity ID or query parameters'),
            '401': errorResponse('Authentication is required'),
            '404': errorResponse('Activity or connected account unavailable'),
            '429': errorResponse(
              'Per-user/API or shared Strava budget exhausted; see Retry-After',
            ),
            '500': errorResponse('Unexpected database or internal failure'),
            '503': errorResponse(
              'Stream fetch failed; retryability is explicit. No empty success is synthesized from errors.',
            ),
          },
        },
      },
      '/api/v1/activities/{id}/streams/summary': {
        get: {
          operationId: 'getActivityStreamSummary',
          summary: 'Get downsampled streams for an owned activity',
          security,
          description:
            'Same fetch, freshness and error semantics as /api/v1/activities/{id}/streams, but returns up to 300 aligned points instead of the raw samples. Points come from equal-width distance/time buckets, omitting empty buckets and retaining actual irregular axis values; each present series has one value per point. Streams sampled differently from that axis are omitted. summary is null unless metadata.state is current.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', pattern: '^[1-9][0-9]*$' },
              description: 'Decimal activity ID, never a floating-point number',
            },
            {
              name: 'fetch',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['auto', 'none'],
                default: 'auto',
              },
            },
            {
              name: 'refresh',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['true', 'false'],
                default: 'false',
              },
              description:
                'Request a refresh; deduplicated and limited to once per minute per activity. Incompatible with fetch=none.',
            },
          ],
          responses: {
            '200': {
              description: 'Stored summary and explicit availability/freshness',
              content: {
                'application/json': {
                  schema: ref('ActivityStreamSummaryResponse'),
                },
              },
            },
            '202': {
              description:
                'Fetch already in progress or invalidated during this request; see Retry-After',
              content: {
                'application/json': {
                  schema: ref('ActivityStreamSummaryResponse'),
                },
              },
            },
            '400': errorResponse('Invalid activity ID or query parameters'),
            '401': errorResponse('Authentication is required'),
            '404': errorResponse('Activity or connected account unavailable'),
            '429': errorResponse(
              'Per-user/API or shared Strava budget exhausted; see Retry-After',
            ),
            '500': errorResponse('Unexpected database or internal failure'),
            '503': errorResponse(
              'Stream fetch failed; retryability is explicit.',
            ),
          },
        },
      },
      '/api/v1/stream-summaries': {
        get: {
          operationId: 'getStreamSummaries',
          summary:
            'Get stored downsampled streams for several owned activities',
          security,
          description:
            'Never contacts Strava. Returns one entry per owned activity among ids, in no particular order; IDs of other athletes are omitted. Activities without a current stored set have summary null; load them through /api/v1/activities/{id}/streams/summary.',
          parameters: [
            {
              name: 'ids',
              in: 'query',
              required: true,
              schema: {
                type: 'string',
                pattern: '^[1-9][0-9]*(,[1-9][0-9]*)*$',
              },
              description: 'Up to 100 comma-separated decimal activity IDs',
            },
          ],
          responses: {
            '200': {
              description: 'Summaries for the owned activities among ids',
              content: {
                'application/json': {
                  schema: ref('ActivityStreamSummariesResponse'),
                },
              },
            },
            '400': errorResponse('Missing, malformed or too many IDs'),
            '401': errorResponse('Authentication is required'),
            '404': errorResponse('Connected account unavailable'),
            '429': errorResponse('Too many requests; see `Retry-After`'),
            '500': errorResponse('Unexpected database or internal failure'),
          },
        },
      },
      '/api/v1/activities/{id}/streams/summary/compact': {
        get: {
          operationId: 'getActivityCompactStreamSummary',
          summary: 'Get downsampled streams for an owned activity',
          security,
          description:
            'Opt-in polyline-v1 encoding, preserving current rounded samples. Codec scales are fixed: time/HR/power 1, distance/altitude 10, GPS 100000. Decode only for display; codec and sampling version are separate. Same fetch, freshness and error semantics as /api/v1/activities/{id}/streams, but returns up to 300 aligned points instead of the raw samples. Points come from equal-width distance/time buckets, omitting empty buckets and retaining actual irregular axis values; each present series has one value per point. Streams sampled differently from that axis are omitted. summary is null unless metadata.state is current.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', pattern: '^[1-9][0-9]*$' },
              description: 'Decimal activity ID, never a floating-point number',
            },
            {
              name: 'fetch',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['auto', 'none'],
                default: 'auto',
              },
            },
            {
              name: 'refresh',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['true', 'false'],
                default: 'false',
              },
              description:
                'Request a refresh; deduplicated and limited to once per minute per activity. Incompatible with fetch=none.',
            },
          ],
          responses: {
            '200': {
              description: 'Stored summary and explicit availability/freshness',
              content: {
                'application/json': {
                  schema: ref('ActivityCompactStreamSummaryResponse'),
                },
              },
            },
            '202': {
              description:
                'Fetch already in progress or invalidated during this request; see Retry-After',
              content: {
                'application/json': {
                  schema: ref('ActivityCompactStreamSummaryResponse'),
                },
              },
            },
            '400': errorResponse('Invalid activity ID or query parameters'),
            '401': errorResponse('Authentication is required'),
            '404': errorResponse('Activity or connected account unavailable'),
            '429': errorResponse(
              'Per-user/API or shared Strava budget exhausted; see Retry-After',
            ),
            '500': errorResponse('Unexpected database or internal failure'),
            '503': errorResponse(
              'Stream fetch failed; retryability is explicit.',
            ),
          },
        },
      },
      '/api/v1/stream-summaries/compact': {
        get: {
          operationId: 'getCompactStreamSummaries',
          summary:
            'Get stored downsampled streams for several owned activities',
          security,
          description:
            'Opt-in polyline-v1 encoded summaries. Never contacts Strava. Returns one entry per owned activity among ids, in no particular order; IDs of other athletes are omitted. Activities without a current stored set have summary null; load them through /api/v1/activities/{id}/streams/summary.',
          parameters: [
            {
              name: 'ids',
              in: 'query',
              required: true,
              schema: {
                type: 'string',
                pattern: '^[1-9][0-9]*(,[1-9][0-9]*)*$',
              },
              description: 'Up to 100 comma-separated decimal activity IDs',
            },
          ],
          responses: {
            '200': {
              description: 'Summaries for the owned activities among ids',
              content: {
                'application/json': {
                  schema: ref('ActivityCompactStreamSummariesResponse'),
                },
              },
            },
            '400': errorResponse('Missing, malformed or too many IDs'),
            '401': errorResponse('Authentication is required'),
            '404': errorResponse('Connected account unavailable'),
            '429': errorResponse('Too many requests; see `Retry-After`'),
            '500': errorResponse('Unexpected database or internal failure'),
          },
        },
      },
      '/api/v1/activities': {
        post: {
          operationId: 'fetchInitialActivitySummaries',
          summary: 'Fetch and persist up to 200 recent Strava summaries',
          description:
            'One blocking first-page fetch through the existing Strava activity service. Returns the saved count; no request body.',
          security,
          responses: {
            '200': {
              description: 'Number of summaries fetched and persisted',
              content: {
                'application/json': {
                  schema: ref('ActivitySummaryFetchResponse'),
                },
              },
            },
            '401': errorResponse('Authentication required'),
            '403': errorResponse('Cross-origin request rejected'),
            '409': errorResponse('Strava account unavailable'),
            '429': errorResponse('Too many requests; see Retry-After'),
            '500': errorResponse('Persistence or internal failure'),
            '502': errorResponse('Upstream request failed'),
            '503': errorResponse(
              'External effects disabled or service unavailable',
            ),
          },
        },
        get: {
          operationId: 'listActivities',
          summary: "List the authenticated user's activities",
          security,
          parameters: [
            {
              name: 'cursor',
              in: 'query',
              required: false,
              schema: { type: 'string' },
              description: 'Opaque pagination cursor from a previous response',
            },
            {
              name: 'limit',
              in: 'query',
              required: false,
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: MAX_PAGE_SIZE,
              },
              description: 'Maximum number of items to return',
            },
          ],
          responses: {
            '200': {
              description: 'A page of activities',
              content: {
                'application/json': { schema: ref('ActivityPageResponse') },
              },
            },
            '400': errorResponse(
              'The `cursor` or `limit` parameter is invalid',
            ),
            '401': errorResponse(
              'No valid session or bearer credential was presented',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
            '500': errorResponse('The request could not be completed'),
          },
        },
      },
      '/api/v1/activities/{id}': {
        patch: {
          operationId: 'updateActivity',
          summary: 'Edit an owned activity in Strava and locally',
          security,
          description:
            'Updates an existing activity owned by the caller. Omitted fields remain unchanged; an empty description clears it. The response is reread after commit and includes current stream generation/revision/state metadata. A local_persistence_failed response means Strava accepted the edit but the local commit failed. A local_state_conflict response means Strava accepted the edit but a newer local write won the optimistic fence; clients must refresh before deciding whether to retry.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', pattern: '^[1-9][0-9]*$' },
              description: 'Canonical decimal activity ID',
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('UpdateActivityRequest') },
            },
          },
          responses: {
            '200': {
              description: 'The authoritative locally committed activity',
              content: {
                'application/json': { schema: ref('ActivityResponse') },
              },
            },
            '400': errorResponse('Invalid activity ID or request body'),
            '401': errorResponse('Authentication is required'),
            '404': errorResponse('Activity missing or not owned by the caller'),
            '409': errorResponse(
              'The connected Strava account is unavailable, or Strava accepted the edit but newer local state requires reconciliation',
            ),
            '429': errorResponse(
              'Per-user/API or shared Strava budget exhausted; see Retry-After',
            ),
            '500': errorResponse('Unexpected internal failure'),
            '502': errorResponse('Strava rejected the requested edit'),
            '503': errorResponse(
              'Strava is unavailable, external effects are disabled, or Strava succeeded but local persistence failed',
            ),
          },
        },
      },
      '/api/v1/activities/{id}/refresh': {
        post: {
          operationId: 'refreshActivity',
          summary: 'Refresh one owned activity and its photos from Strava',
          security,
          description:
            'Synchronously refreshes only the selected existing activity. The returned activity is reread after commit and includes current stream metadata. photos_status=complete means photos is the authoritative replacement set; partial means the photo request failed, the old local photo set was preserved, photos is intentionally empty/non-authoritative, and photos_error carries retry classification/guidance. All committed changes also appear through ordinary delta sync. No raw streams or sync cursor are returned.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', pattern: '^[1-9][0-9]*$' },
              description: 'Canonical decimal activity ID',
            },
          ],
          responses: {
            '200': {
              description:
                'Completed activity refresh with explicit photo completeness',
              content: {
                'application/json': { schema: ref('RefreshActivityResponse') },
              },
            },
            '400': errorResponse('Invalid activity ID'),
            '401': errorResponse('Authentication is required'),
            '404': errorResponse(
              'Activity missing, deleted upstream, or not owned by the caller',
            ),
            '409': errorResponse('The connected Strava account is unavailable'),
            '429': errorResponse(
              'Per-user/API or shared Strava budget exhausted; see Retry-After',
            ),
            '500': errorResponse('Unexpected internal failure'),
            '502': errorResponse('Strava rejected the refresh'),
            '503': errorResponse(
              'Strava is unavailable, external effects are disabled, or Strava succeeded but local persistence failed',
            ),
          },
        },
      },
      '/api/v1/photos': {
        get: {
          operationId: 'listPhotos',
          summary: "List the authenticated user's photos",
          security,
          parameters: [
            {
              name: 'cursor',
              in: 'query',
              required: false,
              schema: { type: 'string' },
              description: 'Opaque pagination cursor from a previous response',
            },
            {
              name: 'limit',
              in: 'query',
              required: false,
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: MAX_PAGE_SIZE,
              },
              description: 'Maximum number of items to return',
            },
          ],
          responses: {
            '200': {
              description: 'A page of photos',
              content: {
                'application/json': { schema: ref('PhotoPageResponse') },
              },
            },
            '400': errorResponse(
              'The `cursor` or `limit` parameter is invalid',
            ),
            '401': errorResponse(
              'No valid session or bearer credential was presented',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
            '500': errorResponse('The request could not be completed'),
          },
        },
      },
      '/api/v1/auth/mobile/start': {
        get: {
          operationId: 'startMobileAuth',
          summary: 'Start the mobile Strava sign-in flow',
          description:
            'Opened by `ASWebAuthenticationSession`. Starts the existing server-side Strava OAuth flow and, on completion, redirects to `redirect_uri` (which must be allow-listed) with a one-time code and the original `state` - never a session credential. See issue #121.',
          parameters: [
            {
              name: 'state',
              in: 'query',
              required: true,
              schema: { type: 'string' },
              description:
                'Client-generated CSRF state, echoed back on the final redirect',
            },
            {
              name: 'code_challenge',
              in: 'query',
              required: true,
              schema: { type: 'string' },
              description: 'RFC 7636 PKCE S256 challenge',
            },
            {
              name: 'redirect_uri',
              in: 'query',
              required: true,
              schema: { type: 'string' },
              description:
                'The allow-listed universal link to redirect to once sign-in completes',
            },
          ],
          responses: {
            '302': { description: 'Redirect to the Strava authorization URL' },
            '400': errorResponse(
              'A required parameter is missing, or `redirect_uri` is not allow-listed',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
            '500': errorResponse('Starting the Strava sign-in flow failed'),
          },
        },
      },
      '/api/v1/auth/mobile/callback': {
        get: {
          operationId: 'mobileAuthCallback',
          summary:
            "Strava's OAuth callback, redirected here for a mobile sign-in",
          description:
            'Not called directly by a client. Mints a one-time login code bound to the just-completed browser session and redirects to the mobile universal link with that code and the original `state`.',
          responses: {
            '302': {
              description:
                'Redirect to the mobile universal link with a one-time code',
            },
            '400': errorResponse(
              'A required parameter is missing, or `redirect_uri` is not allow-listed',
            ),
            '401': errorResponse(
              'The Strava sign-in did not produce a session',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
            '500': errorResponse('The request could not be completed'),
          },
        },
      },
      '/api/v1/auth/mobile/exchange': {
        post: {
          operationId: 'exchangeMobileLoginCode',
          summary:
            'Exchange a one-time mobile login code for a bearer session token',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('MobileExchangeRequest') },
            },
          },
          responses: {
            '200': {
              description: 'The ActivityMap bearer session token',
              content: {
                'application/json': { schema: ref('MobileExchangeResponse') },
              },
            },
            '400': errorResponse('The request body is invalid'),
            '401': errorResponse(
              'The code is invalid, expired, already used, or its state/PKCE verifier does not match',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
          },
        },
      },
      '/api/v1/auth/mobile/strava/attempt': {
        post: {
          operationId: 'startStravaAppSignIn',
          summary: 'Register a sign-in handed to the installed Strava app',
          description:
            'Called before opening the Strava app. Records the `state` and PKCE challenge server-side, because the installed-app route returns to the app without any browser cookie, and returns the `strava://oauth/mobile/authorize` URL to open. A failure (including 503 where the handoff is not configured) means the client should use the web sign-in instead. See issue #305.',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('StravaAppAttemptRequest') },
            },
          },
          responses: {
            '200': {
              description: 'The Strava app authorization URL to open',
              content: {
                'application/json': { schema: ref('StravaAppAttemptResponse') },
              },
            },
            '400': errorResponse('The request body is invalid'),
            '429': errorResponse('Too many requests; see `Retry-After`'),
            '500': errorResponse('The attempt could not be recorded'),
            '503': errorResponse(
              'Signing in through the Strava app is not available here',
            ),
          },
        },
      },
      '/api/v1/auth/mobile/strava/complete': {
        post: {
          operationId: 'completeStravaAppSignIn',
          summary:
            'Complete a Strava app sign-in and receive a bearer session token',
          description:
            'Presents what the Strava app returned (`code`, `scope`, `state`) with the PKCE verifier of the attempt. The attempt is consumed exactly once before Strava is contacted; the server then exchanges the code (the client secret never leaves the server) and returns the same session as the one-time-code exchange. See issue #305.',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('StravaAppCompleteRequest') },
            },
          },
          responses: {
            '200': {
              description: 'The ActivityMap bearer session token',
              content: {
                'application/json': { schema: ref('MobileExchangeResponse') },
              },
            },
            '400': errorResponse('The request body is invalid'),
            '401': errorResponse(
              'The attempt is unknown, expired or already used, the PKCE verifier does not match, or Strava rejected the code',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
            '502': errorResponse('Strava could not be reached; retry'),
          },
        },
      },
      '/api/v1/auth/logout': {
        post: {
          operationId: 'logout',
          summary: "Revoke the caller's current session",
          security,
          responses: {
            '200': { description: 'The session was revoked' },
            '401': errorResponse(
              'No valid session or bearer credential was presented',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
          },
        },
      },
      '/api/v1/auth/sessions': {
        get: {
          operationId: 'listSessions',
          summary: "List the caller's active sessions",
          security,
          responses: {
            '200': {
              description: 'The active sessions for the current user',
              content: {
                'application/json': {
                  schema: ref('MobileSessionListResponse'),
                },
              },
            },
            '401': errorResponse(
              'No valid session or bearer credential was presented',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
          },
        },
      },
      '/api/v1/auth/sessions/revoke': {
        post: {
          operationId: 'revokeSession',
          summary:
            "Revoke one of the caller's own sessions by token (per-device sign-out)",
          security,
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: ref('RevokeSessionRequest') },
            },
          },
          responses: {
            '200': { description: 'The session was revoked' },
            '400': errorResponse('The request body is invalid'),
            '401': errorResponse(
              'No valid session or bearer credential was presented',
            ),
            '429': errorResponse('Too many requests; see `Retry-After`'),
          },
        },
      },
    },
  } as const;
}
