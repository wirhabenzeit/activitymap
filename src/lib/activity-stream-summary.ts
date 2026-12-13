import type { QueryClient } from '@tanstack/react-query';

import {
  type ActivityCompactStreamSummaryDTO,
  type ActivityStreamSummaryDTO,
  type StreamMetadata,
  activityCompactStreamSummariesDTOSchema,
  activityCompactStreamSummaryDTOSchema,
} from '~/contracts/v1/activity-streams';
import { responseEnvelope } from '~/contracts/v1/envelope';
import { errorEnvelopeSchema } from '~/contracts/v1/error';
import { EXPECTED_OWNER_HEADER } from '~/contracts/v1/sync-owner';
import {
  type CompactStreamSummary,
  decodeStreamSummary,
  hasCompactElevationProfile,
} from '~/lib/streams/compact-summary';
import { sameStreamMetadata as sameMetadata } from '~/lib/streams/summary-cache-record';
import { SyncOwnerMismatchError, assertSyncOwner } from '~/lib/sync/owner';
import {
  clearCachedStreamSummaries,
  deleteCachedStreamSummary,
} from '~/lib/sync/v1-store';

export type ElevationProfile = {
  altitude: number[];
  distance: number[];
  latlng?: [number, number][];
};

export type StreamSummaryResult = {
  summary: CompactStreamSummary | null;
  metadata: StreamMetadata | null;
  requestedAgainst: StreamMetadata | null;
  status: 'ready' | 'pending' | 'paused' | 'unavailable' | 'failed';
  message: string | null;
  retryAt: number | null;
  pollStartedAt: number;
  pollAttempts: number;
};

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export const STREAM_SUMMARY_QUERY_ROOT = [
  'activity-stream-summary',
  'polyline-v1',
] as const;
export const STREAM_SUMMARY_PREFETCH_BATCH = 100;
export const STREAM_SUMMARY_PREFETCH_CONCURRENCY = 2;
export const STREAM_SUMMARY_MAX_POLL_ATTEMPTS = 20;
export const STREAM_SUMMARY_MAX_POLL_MS = 10 * 60_000;

const DEFAULT_PENDING_RETRY_MS = 3_000;
const DEFAULT_ERROR_RETRY_MS = 60_000;

export const streamSummaryQueryKey = (userId: string, activityId: string) => [
  ...STREAM_SUMMARY_QUERY_ROOT,
  userId,
  activityId,
];

export function streamSummaryRefetchInterval(
  result: StreamSummaryResult | undefined,
  now = Date.now(),
): number | false {
  return result?.status === 'pending' && result.retryAt !== null
    ? Math.max(1, result.retryAt - now)
    : false;
}

export function canManuallyRetryStreamSummary(
  result: StreamSummaryResult | undefined,
  now = Date.now(),
): boolean {
  return (
    result?.status !== 'paused' ||
    result.retryAt === null ||
    now >= result.retryAt
  );
}

export function toElevationProfile({
  metadata,
  summary: stored,
}: Pick<
  ActivityStreamSummaryDTO | ActivityCompactStreamSummaryDTO,
  'metadata' | 'summary'
>): ElevationProfile | null {
  let summary;
  try {
    summary =
      stored && 'codec' in stored ? decodeStreamSummary(stored) : stored;
  } catch {
    return null;
  }
  const distance = summary?.distance;
  const altitude = summary?.altitude;
  if (
    metadata.state !== 'current' ||
    !distance?.length ||
    distance.length !== altitude?.length
  )
    return null;
  const forward =
    distance.length > 1 &&
    distance[distance.length - 1]! > distance[0]! &&
    distance.every(
      (value, index) => index === 0 || value >= distance[index - 1]!,
    );
  const latlng = summary?.latlng;
  const alignedLocations =
    latlng?.length === distance.length &&
    latlng.every(
      ([lat, lng]) =>
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lng) <= 180,
    );
  return forward
    ? { altitude, distance, ...(alignedLocations ? { latlng } : {}) }
    : null;
}

/** Parses both delta-seconds and HTTP-date Retry-After forms. */
export function parseRetryAfterMs(
  value: string | null,
  now = Date.now(),
): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return null;
  return Math.max(0, date - now);
}

const revision = (metadata: StreamMetadata): bigint =>
  BigInt(metadata.revision);

/**
 * A direct response is authoritative over the metadata the request observed.
 * Later same-generation metadata can only move revisions forward. Opaque
 * generation changes are conservatively treated as invalidations.
 */
export function isStreamSummaryCurrent(
  result: StreamSummaryResult | undefined,
  observed: StreamMetadata | undefined,
): boolean {
  if (
    result?.status !== 'ready' ||
    !result.summary ||
    result.metadata?.state !== 'current'
  )
    return false;
  if (!observed) return true;
  if (sameMetadata(observed, result.metadata)) return true;

  if (sameMetadata(observed, result.requestedAgainst)) {
    // The response was fetched after this exact metadata was observed.
    return true;
  }

  if (
    observed.generation !== null &&
    observed.generation === result.metadata.generation
  ) {
    return (
      observed.state === 'current' &&
      revision(result.metadata) >= revision(observed)
    );
  }
  return false;
}

export function isStreamSummaryResultReusable(
  result: StreamSummaryResult | undefined,
  observed: StreamMetadata | undefined,
): boolean {
  if (!result) return false;
  if (result.status === 'ready')
    return isStreamSummaryCurrent(result, observed);
  if (!observed) return true;
  return (
    sameMetadata(observed, result.metadata) ||
    sameMetadata(observed, result.requestedAgainst)
  );
}

/** A stored-only batch must not roll back a demand response received meanwhile. */
export function mergeStoredStreamSummaryResult(
  current: StreamSummaryResult | undefined,
  incoming: StreamSummaryResult,
): StreamSummaryResult {
  if (
    !current?.summary ||
    current.metadata?.state !== 'current' ||
    !incoming.metadata
  )
    return incoming;
  if (current.metadata.generation === incoming.metadata.generation) {
    return revision(current.metadata) >= revision(incoming.metadata)
      ? current
      : incoming;
  }
  // A demand response can replace the generation it originally observed while
  // a stored-only request still holds that older generation's snapshot.
  return sameMetadata(current.requestedAgainst, incoming.metadata)
    ? current
    : incoming;
}

const scopeFence = new Map<string, number>();
const activityFence = new Map<string, number>();
const observedMetadata = new Map<string, StreamMetadata | undefined>();
const fenceKey = (userId: string, activityId: string) =>
  `${userId}\u0000${activityId}`;

export const rememberInitialMetadata = (
  userId: string,
  activityId: string,
  metadata: StreamMetadata | undefined,
) => {
  const key = fenceKey(userId, activityId);
  if (!observedMetadata.has(key)) observedMetadata.set(key, metadata);
};

export type StreamSummaryFence = {
  userId: string;
  activityId: string;
  scope: number;
  activity: number;
};

export function captureStreamSummaryFence(
  userId: string,
  activityId: string,
): StreamSummaryFence {
  return {
    userId,
    activityId,
    scope: scopeFence.get(userId) ?? 0,
    activity: activityFence.get(fenceKey(userId, activityId)) ?? 0,
  };
}

export function isStreamSummaryFenceCurrent(fence: StreamSummaryFence) {
  return (
    (scopeFence.get(fence.userId) ?? 0) === fence.scope &&
    (activityFence.get(fenceKey(fence.userId, fence.activityId)) ?? 0) ===
      fence.activity
  );
}

export function fenceStreamSummaryActivity(userId: string, activityId: string) {
  const key = fenceKey(userId, activityId);
  activityFence.set(key, (activityFence.get(key) ?? 0) + 1);
}

export function fenceStreamSummaryScope(userId: string) {
  scopeFence.set(userId, (scopeFence.get(userId) ?? 0) + 1);
}

export class StreamSummarySupersededError extends Error {
  constructor() {
    super('The stream summary request was superseded.');
    this.name = 'AbortError';
  }
}

const assertFence = (fence: StreamSummaryFence) => {
  if (!isStreamSummaryFenceCurrent(fence))
    throw new StreamSummarySupersededError();
};

function pendingResult(options: {
  previous?: StreamSummaryResult;
  requestedAgainst?: StreamMetadata;
  metadata?: StreamMetadata | null;
  retryAfterMs: number;
  now: number;
  message: string;
}): StreamSummaryResult {
  const previous =
    options.previous?.status === 'pending' ? options.previous : undefined;
  const pollStartedAt = previous?.pollStartedAt ?? options.now;
  const pollAttempts = (previous?.pollAttempts ?? 0) + 1;
  const retryAt = options.now + options.retryAfterMs;
  const automaticPollingExhausted =
    pollAttempts >= STREAM_SUMMARY_MAX_POLL_ATTEMPTS ||
    retryAt - pollStartedAt > STREAM_SUMMARY_MAX_POLL_MS;
  return {
    summary: null,
    metadata: options.metadata ?? null,
    requestedAgainst: options.requestedAgainst ?? null,
    status: automaticPollingExhausted ? 'paused' : 'pending',
    message: automaticPollingExhausted
      ? `${options.message} Automatic retries are paused; try again after ${new Date(retryAt).toISOString()}.`
      : options.message,
    retryAt,
    pollStartedAt,
    pollAttempts,
  };
}

async function readJsonBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get('Content-Type')?.toLowerCase();
  if (
    !contentType?.includes('application/json') &&
    !contentType?.includes('+json')
  )
    return undefined;
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export async function fetchActivityStreamSummary(options: {
  activityId: string;
  userId: string;
  athleteId?: string | null;
  signal: AbortSignal;
  observedMetadata?: StreamMetadata;
  previous?: StreamSummaryResult;
  fetchImpl?: FetchLike;
  now?: () => number;
}): Promise<StreamSummaryResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  rememberInitialMetadata(
    options.userId,
    options.activityId,
    options.observedMetadata,
  );
  const fence = captureStreamSummaryFence(options.userId, options.activityId);
  const response = await fetchImpl(
    `/api/v1/activities/${options.activityId}/streams/summary/compact`,
    {
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        [EXPECTED_OWNER_HEADER]: options.userId,
      },
      signal: options.signal,
    },
  );
  const body = await readJsonBody(response);
  // Delta-seconds starts when the response is received. Reading the clock
  // after transport/body work is conservative and cannot shorten that delay.
  const now = options.now?.() ?? Date.now();
  assertFence(fence);

  if (!response.ok) {
    const parsed = errorEnvelopeSchema.safeParse(body);
    if (
      response.status === 409 &&
      parsed.success &&
      parsed.data.error.code === 'session_owner_mismatch'
    ) {
      throw new SyncOwnerMismatchError(parsed.data.error.message);
    }
    const retryableStatus = response.status === 429 || response.status === 503;
    if (retryableStatus && (!parsed.success || parsed.data.error.retryable)) {
      const retryAfterMs =
        parseRetryAfterMs(response.headers.get('Retry-After'), now) ??
        DEFAULT_ERROR_RETRY_MS;
      const message =
        response.status === 429
          ? 'Stream requests are rate limited.'
          : 'Elevation data is temporarily unavailable.';
      return pendingResult({
        previous: options.previous,
        requestedAgainst: options.observedMetadata,
        retryAfterMs,
        now,
        message,
      });
    }
    if (response.status === 404) {
      return {
        summary: null,
        metadata: null,
        requestedAgainst: options.observedMetadata ?? null,
        status: 'unavailable',
        message: 'Elevation data is unavailable for this activity.',
        retryAt: null,
        pollStartedAt: now,
        pollAttempts: 1,
      };
    }
    throw new Error(
      parsed.success
        ? parsed.data.error.message
        : 'Could not load elevation data.',
    );
  }

  const parsed = responseEnvelope(
    activityCompactStreamSummaryDTOSchema,
  ).safeParse(body);
  if (!parsed.success) throw new Error('Could not read elevation data.');
  const entry = parsed.data.data;
  if (entry.owner) {
    assertSyncOwner(
      { userId: options.userId, athleteId: options.athleteId },
      entry.owner,
    );
  }
  if (response.status === 202 || entry.metadata.state !== 'current') {
    const scheduledRetry = entry.next_retry_at
      ? Date.parse(entry.next_retry_at) - now
      : DEFAULT_PENDING_RETRY_MS;
    return pendingResult({
      previous: options.previous,
      requestedAgainst: options.observedMetadata,
      metadata: entry.metadata,
      retryAfterMs:
        parseRetryAfterMs(response.headers.get('Retry-After'), now) ??
        Math.max(DEFAULT_PENDING_RETRY_MS, scheduledRetry),
      now,
      message:
        entry.metadata.state === 'not_fetched'
          ? 'Elevation samples are waiting to be imported…'
          : 'Elevation data is still being prepared.',
    });
  }

  const hasProfile =
    entry.metadata.state === 'current' &&
    hasCompactElevationProfile(entry.summary);
  return {
    summary: entry.summary,
    metadata: entry.metadata,
    requestedAgainst: options.observedMetadata ?? null,
    status: hasProfile ? 'ready' : 'unavailable',
    message: null,
    retryAt: null,
    pollStartedAt: now,
    pollAttempts: 1,
  };
}

export class StreamSummaryBatchError extends Error {
  constructor(
    public readonly retryAt: number | null,
    public readonly status: number,
  ) {
    super('Could not download stored stream summaries.');
  }
}

export async function fetchStoredStreamSummaryBatch(options: {
  activityIds: string[];
  userId: string;
  athleteId?: string | null;
  signal: AbortSignal;
  observedMetadata?: ReadonlyMap<string, StreamMetadata | undefined>;
  fetchImpl?: FetchLike;
  now?: () => number;
}): Promise<Map<string, StreamSummaryResult>> {
  const ids = [...new Set(options.activityIds)].slice(
    0,
    STREAM_SUMMARY_PREFETCH_BATCH,
  );
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now?.() ?? Date.now();
  const fences = new Map(
    ids.map((id) => {
      rememberInitialMetadata(
        options.userId,
        id,
        options.observedMetadata?.get(id),
      );
      return [id, captureStreamSummaryFence(options.userId, id)];
    }),
  );
  const response = await fetchImpl(
    `/api/v1/stream-summaries/compact?ids=${ids.join(',')}`,
    {
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        [EXPECTED_OWNER_HEADER]: options.userId,
      },
      signal: options.signal,
    },
  );
  if (!response.ok) {
    if (response.status === 409) {
      const parsedError = errorEnvelopeSchema.safeParse(
        await readJsonBody(response),
      );
      if (
        parsedError.success &&
        parsedError.data.error.code === 'session_owner_mismatch'
      ) {
        throw new SyncOwnerMismatchError(parsedError.data.error.message);
      }
    }
    const delay = parseRetryAfterMs(
      response.headers.get('Retry-After'),
      options.now?.() ?? Date.now(),
    );
    throw new StreamSummaryBatchError(
      delay === null ? null : (options.now?.() ?? Date.now()) + delay,
      response.status,
    );
  }
  const parsed = responseEnvelope(
    activityCompactStreamSummariesDTOSchema,
  ).safeParse(await response.json());
  if (!parsed.success)
    throw new Error('Could not read stored stream summaries.');
  const expectedOwner = {
    userId: options.userId,
    athleteId: options.athleteId,
  };
  if (parsed.data.data.owner) {
    assertSyncOwner(expectedOwner, parsed.data.data.owner);
  }
  for (const entry of parsed.data.data.summaries) {
    if (entry.owner) assertSyncOwner(expectedOwner, entry.owner);
  }
  const entries = new Map(
    parsed.data.data.summaries.map((entry) => [entry.activity_id, entry]),
  );
  const results = new Map<string, StreamSummaryResult>();
  for (const id of ids) {
    const fence = fences.get(id)!;
    if (!isStreamSummaryFenceCurrent(fence)) continue;
    const entry = entries.get(id);
    const requestedAgainst = options.observedMetadata?.get(id) ?? null;
    // Omission can mean that the activity disappeared while this best-effort
    // request was running. Do not cache it: a still-visible chart must remain
    // eligible for its authoritative single-activity demand request.
    if (!entry) continue;
    if (entry.metadata.state !== 'current') continue;
    const hasProfile =
      entry.metadata.state === 'current' &&
      hasCompactElevationProfile(entry.summary);
    results.set(id, {
      summary: entry.summary,
      metadata: entry.metadata,
      requestedAgainst,
      status: hasProfile ? 'ready' : 'unavailable',
      message: null,
      retryAt: null,
      pollStartedAt: now,
      pollAttempts: 0,
    });
  }
  return results;
}

export async function removeStreamSummaryActivity(
  queryClient: QueryClient,
  userId: string,
  activityId: string,
) {
  fenceStreamSummaryActivity(userId, activityId);
  observedMetadata.delete(fenceKey(userId, activityId));
  const queryKey = streamSummaryQueryKey(userId, activityId);
  await queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.removeQueries({ queryKey, exact: true });
  await deleteCachedStreamSummary(`auth:${userId}`, activityId);
}

export async function reloadStreamSummaryActivity(
  queryClient: QueryClient,
  userId: string,
  activityId: string,
) {
  fenceStreamSummaryActivity(userId, activityId);
  const queryKey = streamSummaryQueryKey(userId, activityId);
  await queryClient.cancelQueries({ queryKey, exact: true });
  await deleteCachedStreamSummary(`auth:${userId}`, activityId);
  // Reset drops invalid data immediately and refetches an active observer.
  // Inactive entries stay empty until a chart requests them again. Do not
  // make activity sync wait for an active chart's network request.
  void queryClient
    .resetQueries({ queryKey, exact: true })
    .catch(() => undefined);
}

export async function removeStreamSummaryScope(
  queryClient: QueryClient,
  userId: string,
) {
  fenceStreamSummaryScope(userId);
  for (const key of observedMetadata.keys()) {
    if (key.startsWith(`${userId}\u0000`)) observedMetadata.delete(key);
  }
  const queryKey = [...STREAM_SUMMARY_QUERY_ROOT, userId];
  await queryClient.cancelQueries({ queryKey });
  queryClient.removeQueries({ queryKey });
  await clearCachedStreamSummaries(`auth:${userId}`);
}

export async function reloadStreamSummaryScope(
  queryClient: QueryClient,
  userId: string,
) {
  fenceStreamSummaryScope(userId);
  for (const key of observedMetadata.keys()) {
    if (key.startsWith(`${userId}\u0000`)) observedMetadata.delete(key);
  }
  const queryKey = [...STREAM_SUMMARY_QUERY_ROOT, userId];
  await queryClient.cancelQueries({ queryKey });
  await clearCachedStreamSummaries(`auth:${userId}`);
  // Cache reset happens synchronously; its active-query refetch continues
  // independently so bootstrap can clear/apply the sync scope immediately.
  void queryClient.resetQueries({ queryKey }).catch(() => undefined);
}

export async function reconcileStreamSummaryMetadata(
  queryClient: QueryClient,
  userId: string,
  activityId: string,
  metadata: StreamMetadata | undefined,
) {
  const observedKey = fenceKey(userId, activityId);
  const hadObservation = observedMetadata.has(observedKey);
  const previousMetadata = observedMetadata.get(observedKey);
  observedMetadata.set(observedKey, metadata);
  const metadataChanged =
    hadObservation && !sameMetadata(previousMetadata, metadata);
  const queryKey = streamSummaryQueryKey(userId, activityId);
  const result = queryClient.getQueryData<StreamSummaryResult>(queryKey);
  if (result && !isStreamSummaryResultReusable(result, metadata)) {
    await reloadStreamSummaryActivity(queryClient, userId, activityId);
  } else if (!result && metadataChanged) {
    // A first request has no data cache entry while it is in flight. Fence
    // and reset it so its late response cannot cross this metadata change.
    await reloadStreamSummaryActivity(queryClient, userId, activityId);
  }
}
