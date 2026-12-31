'use node';

import { ConvexError, v } from 'convex/values';

import type { MatchedPlace } from '../../src/contracts/activity-places';
import {
  placeQueryWindows,
  uniqueQueryWindows,
} from '../../src/server/places/query-windows';
import {
  REGION_RELEASE,
  fetchRegionTile,
  placeRegions,
} from '../../src/server/places/region-tiles';
import type { CandidatePlace } from '../../src/server/places/run-types';
import {
  type PreparedSample,
  type PreparedTrack,
  relativeVectorM,
  surfaceDistanceM,
} from '../../src/server/places/track-sections';
import { prepareActivity } from '../matching/activity-match';
import { readMatchingTiles } from '../matching/tiles';
import { internal } from './_generated/api';
import { action, internalAction } from './_generated/server';

const NEARBY_RADIUS_M = 1_500;
const SNAP_RADIUS_M = 1_000;
const MAX_NEARBY_RESULTS = 20;

type PlaceKind = MatchedPlace['kinds'][number];

function isPlaceKind(value: string): value is PlaceKind {
  return value === 'peak' || value === 'pass' || value === 'hut';
}

export type NearbyCandidate = {
  id: string;
  name: string;
  kinds: PlaceKind[];
  longitude: number;
  latitude: number;
  elevationM: number | null;
  distanceFromTrackM: number;
  visitDistanceM: number | null;
};

function interpolateProviderDistance(
  first: PreparedSample,
  last: PreparedSample,
  fraction: number,
): number | null {
  const before = first.providerDistanceM;
  const after = last.providerDistanceM;
  if (fraction === 0) return before ?? null;
  if (fraction === 1) return after ?? null;
  if (before === undefined || after === undefined) return null;
  return before + (after - before) * fraction;
}

/** Find the closest horizontal approach of `track` to `target`, along with the
 * interpolated provider distance (for plotting on the elevation profile). */
export function closestTrackApproach(
  track: PreparedTrack,
  target: { longitude: number; latitude: number },
): { distanceFromTrackM: number; visitDistanceM: number | null } | null {
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestVisitDistanceM: number | null = null;

  for (const section of track.sections) {
    const { samples } = section;
    if (samples.length === 0) continue;
    if (samples.length === 1) {
      const sample = samples[0]!;
      const distance = surfaceDistanceM(sample.point, target);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestVisitDistanceM = sample.providerDistanceM ?? null;
      }
      continue;
    }
    for (let index = 0; index < samples.length - 1; index++) {
      const first = samples[index]!;
      const last = samples[index + 1]!;
      const a = relativeVectorM(first.point, target);
      const b = relativeVectorM(last.point, target);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lengthSquared = dx * dx + dy * dy;
      const fraction =
        lengthSquared === 0
          ? 0
          : Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lengthSquared));
      const distance = Math.hypot(a.x + dx * fraction, a.y + dy * fraction);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestVisitDistanceM = interpolateProviderDistance(first, last, fraction);
      }
    }
  }

  return Number.isFinite(bestDistance)
    ? { distanceFromTrackM: bestDistance, visitDistanceM: bestVisitDistanceM }
    : null;
}

function trackBounds(track: PreparedTrack, padDeg: number) {
  let minLon = Number.POSITIVE_INFINITY;
  let maxLon = Number.NEGATIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  for (const section of track.sections) {
    for (const sample of section.samples) {
      const { longitude, latitude } = sample.point;
      if (longitude < minLon) minLon = longitude;
      if (longitude > maxLon) maxLon = longitude;
      if (latitude < minLat) minLat = latitude;
      if (latitude > maxLat) maxLat = latitude;
    }
  }
  return {
    minLon: minLon - padDeg,
    maxLon: maxLon + padDeg,
    minLat: minLat - padDeg,
    maxLat: maxLat + padDeg,
  };
}

/** Lazily discover unmatched places near an activity's recorded GPS track. */
export const nearbyCandidates = action({
  args: { activityId: v.string() },
  handler: async (ctx, { activityId }): Promise<NearbyCandidate[]> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError('not_authorized');
    const info = await ctx.runQuery(
      internal.placeOverrides.activityActionContext,
      { userId: identity.subject, activityId },
    );
    if (!info?.recording) return [];
    const prepared = await prepareActivity(ctx, {
      key: info.key,
      id: info.activityId,
      recording: info.recording,
    });
    if (!prepared.track || prepared.track.sections.length === 0) return [];
    const windows = uniqueQueryWindows(
      placeQueryWindows(prepared.track.geometry, NEARBY_RADIUS_M),
    );
    if (windows.length === 0) return [];
    const read = await readMatchingTiles(
      windows,
      (tile, cursor) =>
        ctx.runQuery(internal.livePlaces.tilePage, {
          tile,
          paginationOpts: { numItems: 256, cursor },
        }),
      1,
    );
    const visitedIds = new Set(info.visitedIds);
    // ~0.03 deg latitude is ~3.3 km; generous pre-filter before segment math.
    const box = trackBounds(prepared.track, 0.04);
    const candidates: NearbyCandidate[] = [];
    for (const place of read.places as CandidatePlace[]) {
      if (visitedIds.has(place.id)) continue;
      const { longitude, latitude } = place.location;
      if (
        longitude < box.minLon ||
        longitude > box.maxLon ||
        latitude < box.minLat ||
        latitude > box.maxLat
      )
        continue;
      const approach = closestTrackApproach(prepared.track, place.location);
      if (!approach || approach.distanceFromTrackM > NEARBY_RADIUS_M) continue;
      const kinds = place.kinds.filter(isPlaceKind);
      candidates.push({
        id: place.id,
        name: place.displayName,
        kinds: kinds.length > 0 ? kinds : ['peak'],
        longitude,
        latitude,
        elevationM: place.elevationM ?? null,
        distanceFromTrackM: Math.round(approach.distanceFromTrackM),
        visitDistanceM:
          approach.distanceFromTrackM <= SNAP_RADIUS_M
            ? approach.visitDistanceM
            : null,
      });
    }
    candidates.sort(
      (a, b) =>
        a.distanceFromTrackM - b.distanceFromTrackM ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id.localeCompare(b.id)),
    );
    return candidates.slice(0, MAX_NEARBY_RESULTS);
  },
});

/** Manually add a visited place to an activity, snapping its elevation-profile
 * position to the closest point on the track when within `SNAP_RADIUS_M`. */
export const add = action({
  args: {
    activityId: v.string(),
    placeId: v.string(),
    visitDistanceM: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, { activityId, placeId, visitDistanceM }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError('not_authorized');
    let resolvedVisitDistanceM: number | null =
      visitDistanceM === undefined ? null : visitDistanceM;
    const info = await ctx.runQuery(
      internal.placeOverrides.activityActionContext,
      { userId: identity.subject, activityId, placeId },
    );
    let regions: string[] | undefined;
    if (info?.targetPlace) {
      try {
        [regions] = await placeRegions([info.targetPlace], fetchRegionTile);
      } catch (error) {
        // Not worth failing the edit; the owner's next sweep adds them.
        console.warn('Place added without regions', error);
      }
    }
    if (visitDistanceM === undefined) {
      if (info?.recording && info.targetPlace) {
        try {
          const prepared = await prepareActivity(ctx, {
            key: info.key,
            id: info.activityId,
            recording: info.recording,
          });
          if (prepared.track) {
            const approach = closestTrackApproach(
              prepared.track,
              info.targetPlace,
            );
            if (approach && approach.distanceFromTrackM <= SNAP_RADIUS_M) {
              resolvedVisitDistanceM = approach.visitDistanceM;
            }
          }
        } catch {
          // If the recording cannot be decoded, still allow adding the place
          // without an elevation-profile distance.
          resolvedVisitDistanceM = null;
        }
      }
    }
    await ctx.runMutation(internal.placeOverrides.applyAdd, {
      userId: identity.subject,
      activityId,
      placeId,
      visitDistanceM: resolvedVisitDistanceM,
      ...(regions && {
        regions,
        boundaries: REGION_RELEASE,
        regionsAt: {
          longitude: info!.targetPlace!.longitude,
          latitude: info!.targetPlace!.latitude,
        },
      }),
    });
  },
});

/** Look up the regions of the places added to an activity without a route,
 * which has no match that would do it (`catalogue.next`). */
export const tag = internalAction({
  args: { owner: v.id('owners'), activity: v.string() },
  handler: async (ctx, target): Promise<void> => {
    const added = await ctx.runQuery(internal.placeOverrides.untagged, target);
    if (added.length === 0) return;
    let found: string[][];
    try {
      found = await placeRegions(
        added.map(({ location }) => location),
        fetchRegionTile,
      );
    } catch (error) {
      // Still owed: the next sweep asks again.
      console.warn('Added places left without regions', error);
      return;
    }
    await ctx.runMutation(internal.placeOverrides.applyTags, {
      ...target,
      boundaries: REGION_RELEASE,
      added: added.map(({ id, location: { longitude, latitude } }, index) => ({
        id,
        regions: found[index]!,
        location: { longitude, latitude },
      })),
    });
  },
});
