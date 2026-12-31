import { gunzipSync } from 'node:zlib';

import type { ActivityDTO } from '~/contracts/v1/activity';

import regions from '../../shared/regions.json';
import regionTiles from '../../src/server/places/region-tiles.fixture.json';

/** A generated provider fixture has only a name and recordings. */
export function previewFixtureActivity(
  id: string,
  athlete: string,
  name: string,
  now: number,
): ActivityDTO {
  const instant = new Date(now).toISOString();
  return {
    id,
    athlete,
    name,
    description: null,
    distance: null,
    moving_time: null,
    elapsed_time: null,
    total_elevation_gain: null,
    sport_type: 'Ride',
    start_date: instant,
    start_date_local: instant,
    timezone: 'UTC',
    start_latlng: null,
    end_latlng: null,
    achievement_count: null,
    kudos_count: null,
    comment_count: null,
    athlete_count: null,
    photo_count: 0,
    total_photo_count: 0,
    map_id: null,
    map_polyline: null,
    map_summary_polyline: null,
    map_bbox: null,
    trainer: null,
    commute: null,
    manual: null,
    private: true,
    flagged: null,
    workout_type: null,
    upload_id: null,
    average_speed: null,
    max_speed: null,
    calories: null,
    has_heartrate: null,
    average_heartrate: null,
    max_heartrate: null,
    heartrate_opt_out: null,
    display_hide_heartrate_option: null,
    elev_high: null,
    elev_low: null,
    pr_count: null,
    has_kudoed: null,
    hide_from_home: null,
    gear_id: null,
    device_watts: null,
    average_watts: null,
    max_watts: null,
    weighted_average_watts: null,
    kilojoules: null,
    last_updated: instant,
    geometry_state: 'detailed',
    photos_state: 'current',
    last_summary_seen_at: null,
    last_detailed_fetched_at: instant,
  };
}

/** A detailed activity as Strava returns it. */
export function stravaDetail(id: number, name: string, overrides: object = {}) {
  return {
    id,
    resource_state: 3,
    athlete: { id: 42 },
    name,
    description: null,
    distance: 1000,
    moving_time: 600,
    elapsed_time: 660,
    total_elevation_gain: 10,
    elev_high: null,
    elev_low: null,
    sport_type: 'Ride',
    start_date: '2026-11-01T08:00:00Z',
    start_date_local: '2026-11-01T09:00:00Z',
    timezone: '(GMT+01:00) Europe/Zurich',
    start_latlng: null,
    end_latlng: null,
    achievement_count: 0,
    kudos_count: 0,
    comment_count: 0,
    athlete_count: 1,
    photo_count: 0,
    total_photo_count: 0,
    map: { id: `a${id}`, polyline: null, summary_polyline: null },
    trainer: false,
    commute: false,
    manual: false,
    private: false,
    flagged: false,
    workout_type: null,
    upload_id: null,
    average_speed: 1.6,
    max_speed: 3,
    has_kudoed: false,
    hide_from_home: false,
    gear_id: null,
    kilojoules: null,
    average_watts: null,
    device_watts: null,
    max_watts: null,
    weighted_average_watts: null,
    calories: null,
    device_name: null,
    pr_count: 0,
    ...overrides,
  };
}

/** A photo as Strava returns it. */
export function stravaPhoto(uniqueId: string, activityId: number) {
  return {
    unique_id: uniqueId,
    activity_id: activityId,
    activity_name: null,
    resource_state: 2,
    caption: null,
    type: 1,
    source: 1,
    post_id: null,
    uploaded_at: null,
    created_at: null,
    urls: { '256': 'https://cdn.test/s.jpg', '5000': 'https://cdn.test/l.jpg' },
    sizes: { '256': [256, 192], '5000': [2048, 1536] },
    default_photo: false,
    location: null,
  };
}

/** The region tile service as the worker reads it: a few real tiles around
 * Liechtenstein and Zermatt, and no region anywhere else. Null for another
 * address. */
export function regionTile(url: string | URL): Response | null {
  const { origin, pathname } = new URL(url);
  if (origin !== regions.origin) return null;
  const tile = (regionTiles as Record<string, string>)[
    /(\d+\/\d+)\.mvt$/.exec(pathname)![1]!
  ];
  return tile
    ? new Response(new Uint8Array(gunzipSync(Buffer.from(tile, 'base64'))))
    : new Response(null, { status: 204 });
}
