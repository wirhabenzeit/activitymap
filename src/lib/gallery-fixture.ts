// Development-only capture bridge. Populates the local gallery scope in
// IndexedDB and refreshes the canonical LibraryOwner without network writes.
import type { QueryClient } from '@tanstack/react-query';
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';

import { activityDTOSchema } from '~/contracts/v1/activity';
import type { StreamMetadata } from '~/contracts/v1/activity-streams';
import { photoDTOSchema } from '~/contracts/v1/photo';
import {
  type StreamSummaryResult,
  streamSummaryQueryKey,
} from '~/lib/activity-stream-summary';
import { encodeStreamSummary } from '~/lib/streams/compact-summary';
import type { CachedStreamSummary } from '~/lib/streams/summary-cache-record';
import { updateBrowserSyncStatus } from '~/lib/sync/browser-status';
import {
  authenticatedLibraryScope,
  getLibraryOwner,
} from '~/lib/sync/library-owner';
import { applyV1SyncPage, putCachedStreamSummaries } from '~/lib/sync/v1-store';
import type { CurrentUserDTO } from '~/server/auth/current-user';
import { store } from '~/store';

export type GalleryElevation = {
  distance: number[];
  altitude: number[];
};

export type GalleryFixtureConfig = {
  activities: Record<string, unknown>[];
  selectedIDs: number[];
  detailID?: number | null;
  search?: string;
  elevation?: GalleryElevation | null;
  elevationById?: Record<string, GalleryElevation | null>;
  /** Synthetic photo metadata; the runner serves the image bytes. */
  photos?: Record<string, unknown>[];
  offlineMap?: boolean;
};

declare global {
  interface Window {
    __ACTIVITYMAP_GALLERY__?: GalleryFixtureConfig;
    __ACTIVITYMAP_GALLERY_READY__?: boolean;
    __ACTIVITYMAP_GALLERY_ERROR__?: string;
    __ACTIVITYMAP_GALLERY_MAP__?: MapLibreMap;
  }
}

export const GALLERY_USER_ID = 'gallery-fixture';
const GALLERY_SYNCED_AT = '2026-09-22T12:00:00.000Z';

const GALLERY_USER: CurrentUserDTO = {
  id: GALLERY_USER_ID,
  name: 'Gallery fixture',
  email: null,
  image: null,
  athleteId: 42,
  stravaConnected: true,
  stravaPermissions: null,
};

/** Offline plain style matching iOS ScreenshotGalleryTests when live maps are off. */
export const GALLERY_OFFLINE_MAP_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': '#e5e8df' },
    },
  ],
};

export function isGalleryFixtureActive(): boolean {
  return (
    process.env.NODE_ENV === 'development' &&
    typeof window !== 'undefined' &&
    Boolean(window.__ACTIVITYMAP_GALLERY__)
  );
}

const pendingSeeding = new WeakMap<QueryClient, Promise<void>>();

async function seedGalleryLibrary(
  client: QueryClient,
  fixture: GalleryFixtureConfig,
): Promise<void> {
  const nullDefaults = Object.fromEntries(
    Object.keys(activityDTOSchema.shape)
      .filter((key) => key !== 'streams')
      .map((key) => [key, null]),
  );
  // Swift accepts absent nullable DTO fields. Normalize them before validating
  // with the same production DTO schema used by web sync.
  const activityDTOs = fixture.activities.map((raw) =>
    activityDTOSchema.parse({
      ...nullDefaults,
      ...raw,
    }),
  );

  // The shared manifest holds only what a photo scene needs; the rest of the
  // DTO is filled in so photos pass the same schema as synced ones.
  const photoDefaults = Object.fromEntries(
    Object.keys(photoDTOSchema.shape).map((key) => [key, null]),
  );
  const photoDTOs = (fixture.photos ?? []).map((raw) => {
    const activity = activityDTOs.find(({ id }) => id === raw.activity_id);
    if (!activity) throw new Error('Gallery photo without its activity');
    return photoDTOSchema.parse({
      ...photoDefaults,
      athlete_id: activity.athlete,
      activity_name: activity.name,
      type: 1,
      ...raw,
    });
  });

  const scope = authenticatedLibraryScope(GALLERY_USER_ID);
  // Seed through the same page/checkpoint commit the sync writer uses, so a
  // fixture never advances sync state outside the canonical transaction.
  await applyV1SyncPage(
    scope,
    [
      ...activityDTOs.map((activity, index) => ({
        sequence: String(index + 1),
        entityType: 'activity' as const,
        operation: 'upsert' as const,
        id: activity.id,
        activity,
      })),
      ...photoDTOs.map((photo, index) => ({
        sequence: String(activityDTOs.length + index + 1),
        entityType: 'photo' as const,
        operation: 'upsert' as const,
        id: photo.unique_id,
        photo,
      })),
    ],
    {
      scope,
      bootstrapCursor: 'gallery-fixture',
      bootstrapComplete: true,
      changesCursor: 'gallery-fixture',
      lastSyncAt: GALLERY_SYNCED_AT,
      updatedAt: GALLERY_SYNCED_AT,
    },
    { reset: true },
  );

  const elevationById = new Map<string, GalleryElevation | null>();
  for (const [id, samples] of Object.entries(fixture.elevationById ?? {})) {
    elevationById.set(id, samples);
  }
  if (fixture.detailID != null && fixture.elevation !== undefined) {
    elevationById.set(String(fixture.detailID), fixture.elevation);
  }
  for (const id of fixture.selectedIDs) {
    if (!elevationById.has(String(id))) elevationById.set(String(id), null);
  }
  if (
    fixture.detailID != null &&
    !elevationById.has(String(fixture.detailID))
  ) {
    elevationById.set(String(fixture.detailID), null);
  }

  const cachedSummaries: CachedStreamSummary[] = [];
  for (const [id, samples] of elevationById) {
    if (samples) {
      const metadata: StreamMetadata = {
        generation: 'gallery-fixture',
        revision: '1',
        state: 'current',
        fetch_status: 'succeeded',
        available_types: ['distance', 'altitude'],
        fetched_at: GALLERY_SYNCED_AT,
        expires_at: null,
      };
      const summary = encodeStreamSummary({
        version: 1,
        basis: 'distance',
        distance: samples.distance,
        altitude: samples.altitude,
      });
      cachedSummaries.push({
        data: {
          activity_id: id,
          metadata,
          summary,
          last_error: null,
          next_retry_at: null,
        },
        requestedAgainst: null,
      });
      client.setQueryData<StreamSummaryResult>(
        streamSummaryQueryKey(GALLERY_USER_ID, id),
        {
          summary,
          metadata,
          requestedAgainst: null,
          status: 'ready',
          message: null,
          retryAt: null,
          pollStartedAt: 0,
          pollAttempts: 0,
        },
      );
    } else {
      const metadata: StreamMetadata = {
        generation: 'gallery-fixture',
        revision: '1',
        state: 'current',
        fetch_status: 'succeeded',
        available_types: [],
        fetched_at: GALLERY_SYNCED_AT,
        expires_at: null,
      };
      client.setQueryData<StreamSummaryResult>(
        streamSummaryQueryKey(GALLERY_USER_ID, id),
        {
          summary: null,
          metadata,
          requestedAgainst: null,
          status: 'unavailable',
          message: null,
          retryAt: null,
          pollStartedAt: 0,
          pollAttempts: 0,
        },
      );
    }
  }
  if (cachedSummaries.length > 0) {
    await putCachedStreamSummaries(scope, cachedSummaries, () => true);
  }

  const owner = getLibraryOwner(client, scope);
  await owner.refresh();
  updateBrowserSyncStatus(GALLERY_USER_ID, {
    phase: 'ready',
    lastSuccess: GALLERY_SYNCED_AT,
    error: null,
    retryAt: null,
  });

  store.getState().initializeAuth({ currentUser: GALLERY_USER });
  store.getState().setSelected(fixture.selectedIDs);
  store.setState({ search: fixture.search ?? '' });
  window.__ACTIVITYMAP_GALLERY_READY__ = true;
}

export function prepareGalleryReady(client: QueryClient): Promise<boolean> {
  if (!isGalleryFixtureActive()) return Promise.resolve(false);
  const fixture = window.__ACTIVITYMAP_GALLERY__!;
  let task = pendingSeeding.get(client);
  if (!task) {
    window.__ACTIVITYMAP_GALLERY_READY__ = false;
    delete window.__ACTIVITYMAP_GALLERY_ERROR__;
    task = seedGalleryLibrary(client, fixture).catch((error: unknown) => {
      window.__ACTIVITYMAP_GALLERY_ERROR__ =
        error instanceof Error ? error.message : String(error);
      throw error;
    });
    pendingSeeding.set(client, task);
  }
  return task.then(() => true);
}

export function prepareGallery(client: QueryClient): boolean {
  if (!isGalleryFixtureActive()) return false;
  void prepareGalleryReady(client).catch(() => undefined);
  return true;
}
