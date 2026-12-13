import type { StreamMetadata } from '~/contracts/v1/activity-streams';
import type { Activity } from '~/lib/activity';
import {
  type SingleActivityGPXResolution,
  activityGPXCoordinates,
  resolveSingleActivityGPX,
  sampledGPXPoints,
} from '~/lib/activity-gpx';
import type { CachedStreamSummary } from '~/lib/streams/summary-cache-record';
import { authenticatedLibraryScope } from '~/lib/sync/library-owner';
import { loadLiveActivityDetail } from '~/lib/sync/live-detail';
import * as defaultStore from '~/lib/sync/v1-store';
import type { AuthState } from '~/store/auth';

type AuthSource = {
  getState: () => Pick<AuthState, 'authSession'>;
  subscribe: (listener: () => void) => () => void;
};

export type CachedStreamSummaryReader = Pick<
  typeof defaultStore,
  'getCachedStreamSummaries'
>;

/** Preserve offline and guest exports, but never publish into a later library. */
export async function runGPXExport<T>(
  source: AuthSource,
  session: number,
  prepare: (signal: AbortSignal) => Promise<T>,
  publish: (result: T) => void,
  onFailure?: (error: unknown) => void,
) {
  const current = () => source.getState().authSession === session;
  if (!current()) return;
  const controller = new AbortController();
  const unsubscribe = source.subscribe(() => {
    if (!current()) controller.abort();
  });
  try {
    const result = await prepare(controller.signal);
    // A live detail lookup may finish even when the fetch was cancelled.
    if (current()) publish(result);
  } catch (error) {
    if (!current()) return;
    if (!onFailure) throw error;
    onFailure(error);
  } finally {
    unsubscribe();
  }
}

/** Read only the locally cached stream summary without making any network fetch. */
export async function loadCachedGPXSummary(
  activityId: string | number,
  userId: string | undefined,
  summaryStore: CachedStreamSummaryReader = defaultStore,
): Promise<CachedStreamSummary | null> {
  if (!userId) return null;
  const id = String(activityId);
  try {
    const cached = await summaryStore.getCachedStreamSummaries(
      authenticatedLibraryScope(userId),
      [id],
    );
    return cached.get(id) ?? null;
  } catch {
    return null;
  }
}

/** Live library cards may have only summary geometry. Prefer full detail when available. */
export async function loadGPXCoordinates(
  activity: Pick<Activity, 'id' | 'map_polyline' | 'map_summary_polyline'>,
  userId: string | undefined,
) {
  const detail =
    activity.map_polyline || !userId
      ? null
      : await loadLiveActivityDetail(
          authenticatedLibraryScope(userId),
          String(activity.id),
        ).catch(() => null);
  const fromDetail = detail ? activityGPXCoordinates(detail) : [];
  return fromDetail.length > 0 ? fromDetail : activityGPXCoordinates(activity);
}

/**
 * Resolve a single-activity GPX track offline-first:
 * 1. Locally cached paired sampled track + elevation (no network request).
 * 2. Detailed polyline (upgraded via live detail when online and absent locally).
 * 3. Cached summary polyline fallback.
 */
export async function loadSingleActivityGPX(
  activity: Pick<
    Activity,
    'id' | 'map_polyline' | 'map_summary_polyline' | 'streamsMetadata'
  >,
  userId: string | undefined,
  options?: {
    summaryStore?: CachedStreamSummaryReader;
    signal?: AbortSignal;
  },
): Promise<SingleActivityGPXResolution> {
  const cachedSummary = await loadCachedGPXSummary(
    activity.id,
    userId,
    options?.summaryStore,
  );
  options?.signal?.throwIfAborted();
  const fromCache = resolveSingleActivityGPX(activity, cachedSummary);
  if (
    fromCache.source === 'sampled_elevation' ||
    fromCache.source === 'detailed'
  )
    return fromCache;
  if (!userId) return fromCache;
  const detail = await loadLiveActivityDetail(
    authenticatedLibraryScope(userId),
    String(activity.id),
  ).catch(() => null);
  options?.signal?.throwIfAborted();
  const resolved = resolveSingleActivityGPX(
    detail
      ? {
          id: activity.id,
          map_polyline: detail.map_polyline ?? activity.map_polyline,
          map_summary_polyline:
            detail.map_summary_polyline ?? activity.map_summary_polyline,
          streamsMetadata: activity.streamsMetadata,
        }
      : activity,
    cachedSummary,
  );
  return resolved.source === 'none' ? fromCache : resolved;
}

/**
 * Observe locally cached paired-sample GPX eligibility for an activity and
 * re-check whenever the scoped summary cache commits an update while the view
 * stays open. Fenced to `authSession` so account changes never leak state.
 */
export function observeSampledGPXAvailability(options: {
  activityId: string | number;
  userId: string;
  authSession: number;
  observedMetadata?: StreamMetadata;
  source: AuthSource;
  summaryStore?: CachedStreamSummaryReader;
  subscribe?: typeof defaultStore.subscribeCachedStreamSummaries;
  onChange: (available: boolean) => void;
}): () => void {
  const id = String(options.activityId);
  const expectedScope = authenticatedLibraryScope(options.userId);
  const subscribe =
    options.subscribe ?? defaultStore.subscribeCachedStreamSummaries;
  let active = true;
  let checkSequence = 0;

  const isCurrent = () =>
    active && options.source.getState().authSession === options.authSession;

  const refresh = () => {
    if (!isCurrent()) return;
    const sequence = ++checkSequence;
    void loadCachedGPXSummary(id, options.userId, options.summaryStore).then(
      (cached) => {
        if (!isCurrent() || sequence !== checkSequence) return;
        const points = sampledGPXPoints(cached, id, options.observedMetadata);
        options.onChange(Boolean(points?.length));
      },
    );
  };

  const unsubscribeAuth = options.source.subscribe(() => {
    if (options.source.getState().authSession !== options.authSession) {
      active = false;
    }
  });
  const unsubscribeSummaries = subscribe((event) => {
    if (event.scope !== expectedScope) return;
    if (event.activityIds && !event.activityIds.includes(id)) return;
    refresh();
  });

  refresh();
  return () => {
    active = false;
    unsubscribeAuth();
    unsubscribeSummaries();
  };
}
