import polyline from '@mapbox/polyline';

import { type SportType, isSportType } from '~/contracts/sport';
import { logger } from '~/server/logging/logger';
import type { Activity, Photo } from '~/server/records';

import type { StravaActivity, StravaPhoto } from './types';

/** The activity's sport. One that is not known here must not keep the
 * activity out of the library: the coarser `type` stands in for it. */
export function sportOf({ sport_type, type }: StravaActivity): SportType {
  if (isSportType(sport_type)) return sport_type;
  const fallback = isSportType(type) ? type : 'Workout';
  logger.warn('[Strava] Unknown sport type', { sport_type, type, fallback });
  return fallback;
}

export function transformStravaActivity(
  activity: StravaActivity,
  isComplete = false,
  options: { photosCurrent?: boolean; observedAt?: Date } = {},
): Omit<Activity, 'athlete'> {
  const observedAt = options.observedAt ?? new Date();
  const start_date = new Date(activity.start_date);
  // Strava supplies the activity's local wall-clock time directly. Parsing
  // that value avoids making persisted data depend on the server's own TZ.
  const local_date = new Date(activity.start_date_local);

  let bbox: [number, number, number, number] = [0, 0, 0, 0];
  if (activity.map?.summary_polyline) {
    const coordinates = polyline
      .decode(activity.map.summary_polyline)
      .map(([lat, lon]) => [lon, lat] as [number, number]);
    bbox = coordinates.reduce(
      (acc, coord) => [
        Math.min(acc[0], coord[0]),
        Math.min(acc[1], coord[1]),
        Math.max(acc[2], coord[0]),
        Math.max(acc[3], coord[1]),
      ],
      [Infinity, Infinity, -Infinity, -Infinity],
    );
  }

  // Generate a deterministic public_id based on the activity ID
  // Using FNV-1a hash function modified to produce a positive bigint
  const fnv1a = (str: string) => {
    const prime = BigInt(0x00000100000001b3);
    let hash = BigInt(0xcbf29ce484222325);
    const uint64_max = BigInt('9223372036854775807'); // max safe bigint in postgres

    for (let i = 0; i < str.length; i++) {
      hash = hash ^ BigInt(str.charCodeAt(i));
      hash = (hash * prime) % uint64_max;
    }

    return Number(hash);
  };

  const public_id = fnv1a(`strava_${activity.id}_${activity.athlete.id}`);

  // Strava omits fields that do not apply. Normalize them before DTO
  // validation so commands and background ingestion see the same records.
  return {
    id: activity.id,
    public_id,
    name: activity.name,
    description: activity.description ?? null,
    distance: activity.distance ?? null,
    moving_time: activity.moving_time ?? null,
    elapsed_time: activity.elapsed_time ?? null,
    total_elevation_gain: activity.total_elevation_gain ?? null,
    sport_type: sportOf(activity),
    start_date,
    start_date_local: local_date,
    timezone: activity.timezone,
    start_latlng: activity.start_latlng ?? null,
    end_latlng: activity.end_latlng ?? null,
    achievement_count: activity.achievement_count ?? null,
    kudos_count: activity.kudos_count ?? null,
    comment_count: activity.comment_count ?? null,
    athlete_count: activity.athlete_count ?? null,
    photo_count: activity.photo_count ?? null,
    total_photo_count: activity.total_photo_count ?? null,
    map_id: activity.map.id ?? null,
    map_polyline: activity.map.polyline ?? null,
    map_summary_polyline: activity.map.summary_polyline ?? null,
    map_bbox: bbox,
    trainer: activity.trainer ?? null,
    commute: activity.commute ?? null,
    manual: activity.manual ?? null,
    private: activity.private ?? null,
    flagged: activity.flagged ?? null,
    workout_type: activity.workout_type ?? null,
    upload_id: activity.upload_id ?? null,
    average_speed: activity.average_speed ?? null,
    max_speed: activity.max_speed ?? null,
    has_kudoed: activity.has_kudoed ?? null,
    hide_from_home: activity.hide_from_home ?? null,
    gear_id: activity.gear_id ?? null,
    device_watts: activity.device_watts ?? null,
    average_watts: activity.average_watts ?? null,
    max_watts: activity.max_watts ?? null,
    weighted_average_watts: activity.weighted_average_watts ?? null,
    kilojoules: activity.kilojoules ?? null,
    elev_high: activity.elev_high ?? null,
    elev_low: activity.elev_low ?? null,
    has_heartrate: activity.has_heartrate ?? null,
    average_heartrate: activity.average_heartrate ?? null,
    max_heartrate: activity.max_heartrate ?? null,
    heartrate_opt_out: activity.heartrate_opt_out ?? null,
    display_hide_heartrate_option:
      activity.display_hide_heartrate_option ?? null,
    calories: activity.calories ?? null,
    pr_count: activity.pr_count ?? null,
    last_updated: observedAt,
    geometryState: isComplete ? 'detailed' : 'summary',
    photosState:
      options.photosCurrent ||
      (activity.total_photo_count === 0 && activity.photo_count === 0)
        ? 'current'
        : 'refresh_required',
    lastSummarySeenAt: observedAt,
    lastDetailedFetchedAt: isComplete ? observedAt : null,
    is_complete: isComplete,
  };
}

/**
 * Merge and process photos from different Strava API endpoints
 * This handles combining small and large photo data and filtering out placeholders
 */
export function mergeAndProcessStravaPhotos(
  smallPhotos: StravaPhoto[],
  largePhotos: StravaPhoto[],
): StravaPhoto[] {
  // Create maps for faster lookup
  const smallPhotoMap = new Map(smallPhotos.map((p) => [p.unique_id, p]));
  const largePhotoMap = new Map(largePhotos.map((p) => [p.unique_id, p]));

  // Get all unique photo IDs
  const allPhotoIds = Array.from(
    new Set([
      ...smallPhotos.map((p) => p.unique_id),
      ...largePhotos.map((p) => p.unique_id),
    ]),
  );

  // Merge photos based on ID rather than index
  const mergedPhotos: StravaPhoto[] = [];

  for (const photoId of allPhotoIds) {
    const smallPhoto = smallPhotoMap.get(photoId);
    const largePhoto = largePhotoMap.get(photoId);

    if (!smallPhoto && !largePhoto) {
      continue;
    }

    // Use large photo as base if available, otherwise use small
    const basePhoto = largePhoto ?? smallPhoto!;

    // Special case: Check if the photo is a special size (like 1800)
    const specialSize =
      basePhoto.urls &&
      basePhoto.urls['256'] === undefined &&
      basePhoto.urls['5000'] === undefined;

    if (specialSize) {
      // For special size photos, check if this appears to be a placeholder
      // Primary detection: Look for "placeholder" in the URL
      let isPlaceholder = false;

      if (basePhoto.urls) {
        // Check all URLs for the word "placeholder"
        for (const url of Object.values(basePhoto.urls)) {
          if (url.includes('placeholder')) {
            isPlaceholder = true;

            break;
          }
        }
      }

      // Fallback detection: Check for special size pattern
      const urlKeys = basePhoto.urls ? Object.keys(basePhoto.urls) : [];
      if (!isPlaceholder && urlKeys.length === 1 && urlKeys[0] === '1800') {
        isPlaceholder = true;
      }

      if (isPlaceholder) {
        // Skip placeholder images - don't include them in the results

        continue;
      }
    }

    // Normal case: Merge small and large photo data
    const merged = {
      ...basePhoto,
      urls: {
        ...(smallPhoto?.urls ?? {}),
        ...(largePhoto?.urls ?? {}),
      },
      sizes: {
        ...(smallPhoto?.sizes ?? {}),
        ...(largePhoto?.sizes ?? {}),
      },
    };

    if (mergedPhotos.length === 0) {
    }

    mergedPhotos.push(merged);
  }

  return mergedPhotos;
}

/**
 * Transform a Strava photo to our database schema format
 * Handles validation and filtering of placeholder images
 */
export function transformStravaPhoto(
  photo: StravaPhoto,
  athlete_id: number,
): Photo | null {
  // Log the input photo data for debugging

  // Check if this appears to be a placeholder by looking for "placeholder" in the URL
  let isPlaceholder = false;

  if (photo.urls) {
    // Check all URLs for the word "placeholder"
    for (const url of Object.values(photo.urls)) {
      if (url.includes('placeholder')) {
        isPlaceholder = true;

        break;
      }
    }
  }

  // Fallback check - if it only has size 1800 (for backward compatibility)
  const urlKeys = photo.urls ? Object.keys(photo.urls) : [];
  if (!isPlaceholder && urlKeys.length === 1 && urlKeys[0] === '1800') {
    isPlaceholder = true;
  }

  // Skip placeholder images completely
  if (isPlaceholder) {
    return null;
  }

  // Process coordinates if they exist
  let location: number[] | null = null;

  if (photo.location) {
    // Validate location data
    if (
      Array.isArray(photo.location) &&
      photo.location.length === 2 &&
      typeof photo.location[0] === 'number' &&
      typeof photo.location[1] === 'number'
    ) {
      // Strava uses [lat, lng] format - convert to array for db schema
      location = [photo.location[0], photo.location[1]];
    } else {
    }
  }

  // Handle created_at timestamp conversion safely
  let createdAt: Date | null = null;
  if (photo.created_at) {
    // Check if created_at is a number (unix timestamp) or a string (ISO date)
    if (typeof photo.created_at === 'number') {
      createdAt = new Date(photo.created_at * 1000);
    } else if (typeof photo.created_at === 'string') {
      createdAt = new Date(photo.created_at);
    }
  }

  // Create the transformed photo object matching the database schema
  const transformedPhoto: Photo = {
    unique_id: photo.unique_id,
    athlete_id,
    activity_id: photo.activity_id,
    activity_name: photo.activity_name ?? null,
    caption: photo.caption ?? null,
    type: photo.type,
    source: photo.source ?? null,
    urls: photo.urls ?? null,
    sizes: photo.sizes ?? null,
    default_photo: photo.default_photo ?? null,
    location,
    uploaded_at: photo.uploaded_at ? new Date(photo.uploaded_at) : null,
    created_at: createdAt,
    post_id: photo.post_id ?? null,
    status: null,
    resource_state: photo.resource_state ?? null,
  };

  return transformedPhoto;
}
