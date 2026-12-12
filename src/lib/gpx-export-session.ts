import type { Activity } from '~/lib/activity';
import { activityGPXCoordinates } from '~/lib/activity-gpx';
import { authenticatedLibraryScope } from '~/lib/sync/library-owner';
import { loadLiveActivityDetail } from '~/lib/sync/live-detail';
import type { AuthState } from '~/store/auth';

type AuthSource = {
  getState: () => Pick<AuthState, 'authSession'>;
  subscribe: (listener: () => void) => () => void;
};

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
  return activityGPXCoordinates(detail ?? activity);
}
