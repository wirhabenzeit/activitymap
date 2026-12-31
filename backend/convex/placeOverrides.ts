import { ConvexError, type Infer, v } from 'convex/values';

import {
  type ActivityPlacesResponse,
  type MatchedPlace,
  activityPlacesResponseSchema,
} from '../../src/contracts/activity-places';
import { MATCHER_VERSION } from '../../src/server/places/matcher-version';
import { REGION_RELEASE } from '../../src/server/places/region-tiles';
import type { Doc, Id } from './_generated/dataModel';
import {
  type MutationCtx,
  type QueryCtx,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from './_generated/server';
import { PROJECTION_VERSION, boundedProjection } from './activityProjection';
import { activityFor, publishChange } from './activityWrites';
import { idKey, ownerFor, requireHead } from './owners';
import { requireViewer } from './viewer';

const MAX_PLACES = 250;
const MAX_SEARCH_RESULTS = 25;

type PlaceKind = MatchedPlace['kinds'][number];

function isPlaceKind(value: string): value is PlaceKind {
  return value === 'peak' || value === 'pass' || value === 'hut';
}

export function livePlaceToMatched(
  row: Doc<'livePlaces'>,
  visitDistanceM: number | null | undefined,
  regions?: string[],
): MatchedPlace {
  const kinds = row.place.kinds.filter(isPlaceKind);
  return {
    id: row.key,
    name: row.place.displayName,
    kinds: kinds.length > 0 ? kinds : ['peak'],
    longitude: row.place.location.longitude,
    latitude: row.place.location.latitude,
    elevationM: row.place.elevationM ?? null,
    visits: [{ distanceM: visitDistanceM ?? null }],
    source: 'manual',
    ...(regions && { regions }),
  };
}

/** Raw automatic matches for a stored match entry, preserving backwards
 * compatibility with rows written before `auto` was stored separately. */
export function rawAutoPlaces(
  match: NonNullable<Doc<'activities'>['projection']>['match'],
): MatchedPlace[] {
  if (!match) return [];
  if (match.auto !== undefined) return match.auto;
  return match.value.places.filter((place) => place.source !== 'manual');
}

type Addition = Doc<'activityPlaceOverrides'>;

/** Whether an added place's regions were looked up where it now lies. */
const taggedHere = (
  { regions, regionsAt }: Addition,
  { place: { location } }: Doc<'livePlaces'>,
) =>
  regions !== undefined &&
  regionsAt?.longitude === location.longitude &&
  regionsAt.latitude === location.latitude;

/** Whether an added place still has to be looked up in the deployed
 * boundaries. */
const additionOwed = (addition: Addition, live: Doc<'livePlaces'>) =>
  addition.boundaries !== REGION_RELEASE || !taggedHere(addition, live);

/** Combine raw automatic places with user overrides for one activity.
 * Manual additions whose place no longer exists in `livePlaces` are dropped.
 * `regionsOwed` tells that the regions of a listed addition are not known: the
 * match must then not name its boundaries, so that it is asked for again. */
export async function applyPlaceOverrides(
  ctx: QueryCtx,
  ownerId: Id<'owners'>,
  activityKey: string,
  autoPlaces: readonly MatchedPlace[],
): Promise<{
  places: MatchedPlace[];
  removedIds: Set<string>;
  overrides: Doc<'activityPlaceOverrides'>[];
  regionsOwed: boolean;
}> {
  const overrides = await ctx.db
    .query('activityPlaceOverrides')
    .withIndex('by_owner_activity', (q) =>
      q.eq('owner', ownerId).eq('activity', activityKey),
    )
    .collect();
  if (overrides.length === 0) {
    return {
      places: autoPlaces.map((place) => ({
        ...place,
        source: place.source ?? 'auto',
      })),
      removedIds: new Set(),
      overrides,
      regionsOwed: false,
    };
  }
  const removedIds = new Set<string>();
  const added: Doc<'activityPlaceOverrides'>[] = [];
  for (const override of overrides) {
    if (override.action === 'remove') removedIds.add(override.placeId);
    else added.push(override);
  }
  const places: MatchedPlace[] = [];
  const seen = new Set<string>();
  for (const place of autoPlaces) {
    if (removedIds.has(place.id) || seen.has(place.id)) continue;
    seen.add(place.id);
    places.push({ ...place, source: 'auto' });
  }
  added.sort(
    (a, b) =>
      a.updatedAt - b.updatedAt ||
      (a.placeId < b.placeId ? -1 : a.placeId > b.placeId ? 1 : 0),
  );
  const liveRows = await Promise.all(
    added.map((override) =>
      ctx.db
        .query('livePlaces')
        .withIndex('by_key', (q) => q.eq('key', override.placeId))
        .unique(),
    ),
  );
  let regionsOwed = false;
  for (const [index, override] of added.entries()) {
    if (places.length >= MAX_PLACES) break;
    const live = liveRows[index];
    if (!live || seen.has(live.key)) continue;
    seen.add(live.key);
    places.push(
      livePlaceToMatched(
        live,
        override.visitDistanceM,
        taggedHere(override, live) ? override.regions : undefined,
      ),
    );
    regionsOwed ||= additionOwed(override, live);
  }
  return { places, removedIds, overrides, regionsOwed };
}

/** Added places of one activity whose regions are not from the deployed
 * boundaries, or from where the place was before the catalogue moved it, with
 * where they lie. */
export async function addedPlacesWithoutRegions(
  ctx: QueryCtx,
  ownerId: Id<'owners'>,
  activityKey: string,
) {
  const overrides = await ctx.db
    .query('activityPlaceOverrides')
    .withIndex('by_owner_activity', (q) =>
      q.eq('owner', ownerId).eq('activity', activityKey),
    )
    .collect();
  const places = await Promise.all(
    overrides
      .filter(({ action }) => action === 'add')
      .map(async (addition) => {
        const live = await ctx.db
          .query('livePlaces')
          .withIndex('by_key', (q) => q.eq('key', addition.placeId))
          .unique();
        return live && additionOwed(addition, live)
          ? [{ id: addition._id, location: live.place.location }]
          : [];
      }),
  );
  return places.flat();
}

/** Regions found for added places, and where they were looked up. */
export const taggedAdditions = v.array(
  v.object({
    id: v.id('activityPlaceOverrides'),
    regions: v.array(v.string()),
    location: v.object({ longitude: v.number(), latitude: v.number() }),
  }),
);

export async function tagAdditions(
  ctx: MutationCtx,
  ownerId: Id<'owners'>,
  boundaries: string | undefined,
  added: Infer<typeof taggedAdditions>,
) {
  for (const { id, regions, location } of added) {
    const override = await ctx.db.get('activityPlaceOverrides', id);
    if (override?.owner === ownerId && override.action === 'add')
      await ctx.db.patch('activityPlaceOverrides', id, {
        regions,
        boundaries,
        regionsAt: location,
      });
  }
}

/** For `placeOverridesActions.tag`: what `matched` does with the additions of
 * an activity that has a route. */
export const untagged = internalQuery({
  args: { owner: v.id('owners'), activity: v.string() },
  handler: (ctx, { owner, activity }) =>
    addedPlacesWithoutRegions(ctx, owner, activity),
});
export const applyTags = internalMutation({
  args: {
    owner: v.id('owners'),
    activity: v.string(),
    boundaries: v.string(),
    added: taggedAdditions,
  },
  handler: async (ctx, { owner: ownerId, activity, boundaries, added }) => {
    const owner = await ctx.db.get('owners', ownerId);
    if (!owner || owner.revoked || owner.backend !== 'convex') return;
    await tagAdditions(ctx, ownerId, boundaries, added);
    const row = await activityFor(ctx, ownerId, activity);
    if (row) await materializeActivityPlaces(ctx, owner, row);
  },
});

/** Delete every place override for one activity (e.g. on activity deletion). */
export async function removeActivityPlaceOverrides(
  ctx: MutationCtx,
  ownerId: Id<'owners'>,
  activityKey: string,
) {
  const rows = await ctx.db
    .query('activityPlaceOverrides')
    .withIndex('by_owner_activity', (q) =>
      q.eq('owner', ownerId).eq('activity', activityKey),
    )
    .collect();
  for (const row of rows) {
    await ctx.db.delete('activityPlaceOverrides', row._id);
  }
}

/** Build a placeholder match holding only manual additions when no real
 * automatic match exists for the owner's current catalogue/recording. */
export async function manualPlaceholderMatch(
  ctx: QueryCtx,
  owner: Doc<'owners'>,
  activityKey: string,
  activityId: string,
  projection: Pick<NonNullable<Doc<'activities'>['projection']>, 'streams'>,
) {
  const { places, regionsOwed } = await applyPlaceOverrides(
    ctx,
    owner._id,
    activityKey,
    [],
  );
  if (places.length === 0) return undefined;
  const head = await requireHead(ctx, owner._id);
  const value = activityPlacesResponseSchema.parse({
    userId: owner.userId,
    activityId,
    status:
      projection.streams?.state === 'current' ? 'partial' : 'missing_streams',
    streamGeneration: projection.streams?.generation ?? null,
    streamRevision: projection.streams?.revision ?? '0',
    catalogueSnapshotId: null,
    matcherVersion: MATCHER_VERSION,
    resultRevision: String(head.sequence + 1),
    places,
  });
  return {
    catalogue: owner.catalogue,
    revision: 0,
    auto: [] as MatchedPlace[],
    placeholder: true as const,
    ...(!regionsOwed && { boundaries: REGION_RELEASE }),
    value,
  };
}

/** Re-materialize `activities.projection.match.value` from raw auto places and
 * current `activityPlaceOverrides`, then publish a library change. */
export async function materializeActivityPlaces(
  ctx: MutationCtx,
  owner: Doc<'owners'>,
  row: Doc<'activities'>,
  options?: { dropAutoIds?: ReadonlySet<string> },
) {
  if (!row.dto || row.deleted || row.generation !== owner.generation) return;
  const projection = row.projection ?? {
    version: PROJECTION_VERSION,
    generation: owner.generation,
    sourceVersion: String(row.sourceRevision),
  };
  const currentMatch =
    projection.match?.catalogue === owner.catalogue
      ? projection.match
      : undefined;
  const isPlaceholder = !currentMatch || currentMatch.placeholder === true;
  let auto = isPlaceholder ? [] : rawAutoPlaces(currentMatch);
  if (options?.dropAutoIds && options.dropAutoIds.size > 0) {
    auto = auto.filter((place) => !options.dropAutoIds!.has(place.id));
  }
  const { places, regionsOwed } = await applyPlaceOverrides(
    ctx,
    owner._id,
    row.key,
    auto,
  );
  // A placeholder holds additions only, so their regions are all it owes.
  const boundaries = regionsOwed
    ? undefined
    : isPlaceholder
      ? REGION_RELEASE
      : currentMatch.boundaries;
  if (isPlaceholder && places.length === 0) {
    if (!currentMatch) return;
    await ctx.db.patch('activities', row._id, {
      projection: boundedProjection(row.dto, {
        ...projection,
        version: PROJECTION_VERSION,
        generation: owner.generation,
        match: undefined,
      }),
    });
    await publishChange(ctx, owner, row.dto.id, 'upsert');
    return;
  }
  const head = await requireHead(ctx, owner._id);
  const resultRevision = String(head.sequence + 1);
  const nextValue: ActivityPlacesResponse = !isPlaceholder
    ? activityPlacesResponseSchema.parse({
        ...currentMatch.value,
        resultRevision,
        places,
      })
    : activityPlacesResponseSchema.parse({
        userId: owner.userId,
        activityId: row.dto.id,
        status:
          projection.streams?.state === 'current'
            ? 'partial'
            : 'missing_streams',
        streamGeneration: projection.streams?.generation ?? null,
        streamRevision: projection.streams?.revision ?? '0',
        catalogueSnapshotId: null,
        matcherVersion: MATCHER_VERSION,
        resultRevision,
        places,
      });
  await ctx.db.patch('activities', row._id, {
    projection: boundedProjection(row.dto, {
      ...projection,
      version: PROJECTION_VERSION,
      generation: owner.generation,
      match: {
        catalogue: owner.catalogue,
        revision: isPlaceholder ? 0 : (currentMatch.revision ?? 0),
        auto,
        ...(isPlaceholder && { placeholder: true }),
        ...(boundaries && { boundaries }),
        value: nextValue,
      },
    }),
  });
  await publishChange(ctx, owner, row.dto.id, 'upsert');
}

/** Drop overrides referencing places deleted from `livePlaces` and
 * re-materialize their activities so deleted places vanish cleanly. */
export async function dropOverridesForDeletedPlaces(
  ctx: MutationCtx,
  deletedPlaceIds: readonly string[],
) {
  if (deletedPlaceIds.length === 0) return;
  const deletedSet = new Set(deletedPlaceIds);
  const affected = new Map<string, { owner: Id<'owners'>; activity: string }>();
  for (const placeId of deletedPlaceIds) {
    const rows = await ctx.db
      .query('activityPlaceOverrides')
      .withIndex('by_place', (q) => q.eq('placeId', placeId))
      .collect();
    for (const row of rows) {
      await ctx.db.delete('activityPlaceOverrides', row._id);
      affected.set(`${row.owner}/${row.activity}`, {
        owner: row.owner,
        activity: row.activity,
      });
    }
  }
  const ownerCache = new Map<Id<'owners'>, Doc<'owners'> | null>();
  for (const { owner: ownerId, activity: activityKey } of affected.values()) {
    if (!ownerCache.has(ownerId)) {
      ownerCache.set(ownerId, await ctx.db.get('owners', ownerId));
    }
    const owner = ownerCache.get(ownerId);
    if (!owner || owner.revoked) continue;
    const row = await activityFor(ctx, owner._id, activityKey);
    if (row)
      await materializeActivityPlaces(ctx, owner, row, {
        dropAutoIds: deletedSet,
      });
  }
}

async function requireLiveActivity(
  ctx: QueryCtx,
  owner: Doc<'owners'>,
  activityId: string,
) {
  const key = idKey(activityId);
  const row = await activityFor(ctx, owner._id, key);
  if (!row?.dto || row.deleted || row.generation !== owner.generation) {
    throw new ConvexError('activity_not_found');
  }
  return { key, row };
}

function haversineM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Editor state for one activity: current effective places, removed automatic
 * matches, and whether nearby-track candidate discovery is available. */
export const editorState = query({
  args: { activityId: v.string() },
  handler: async (ctx, { activityId }) => {
    const owner = await requireViewer(ctx);
    const key = idKey(activityId);
    const row = await activityFor(ctx, owner._id, key);
    if (!row?.dto || row.deleted || row.generation !== owner.generation) {
      return null;
    }
    const match =
      row.projection?.match?.catalogue === owner.catalogue
        ? row.projection.match
        : undefined;
    const auto = rawAutoPlaces(match);
    const { places, removedIds, overrides } = await applyPlaceOverrides(
      ctx,
      owner._id,
      key,
      auto,
    );
    const removedAuto = auto.filter((place) => removedIds.has(place.id));
    return {
      visited: places,
      removedAuto,
      hasOverrides: overrides.length > 0,
      canDiscoverNearby: Boolean(
        row.recording && row.projection?.streams?.state === 'current',
      ),
      status: match?.value.status ?? null,
    };
  },
});

/** Search `livePlaces` by name, excluding places already visited on this
 * activity. Results are annotated with approximate distance from the activity
 * start when available. */
export const search = query({
  args: { activityId: v.string(), query: v.string() },
  handler: async (ctx, { activityId, query: rawQuery }) => {
    const owner = await requireViewer(ctx);
    const trimmed = rawQuery.trim();
    if (trimmed.length < 2) return [];
    const { key, row } = await requireLiveActivity(ctx, owner, activityId);
    const match =
      row.projection?.match?.catalogue === owner.catalogue
        ? row.projection.match
        : undefined;
    const { places: visited } = await applyPlaceOverrides(
      ctx,
      owner._id,
      key,
      rawAutoPlaces(match),
    );
    const visitedIds = new Set(visited.map((p) => p.id));
    // While `livePlaces.by_display_name` is staged for background backfill in
    // production (~485k rows), search within the activity's matched tiles.
    // Once backfilled, remove `staged: true` in schema.ts and switch back to
    // `.withSearchIndex('by_display_name', ...)`.
    const tiles = await ctx.db
      .query('activityPlaceTiles')
      .withIndex('by_owner_activity', (q) =>
        q.eq('owner', owner._id).eq('activity', key),
      )
      .take(16);
    const needle = trimmed
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase();
    const hits: Doc<'livePlaces'>[] = [];
    const seenKeys = new Set<string>();
    for (const { tile } of tiles) {
      if (hits.length >= MAX_SEARCH_RESULTS) break;
      const rows = await ctx.db
        .query('livePlaces')
        .withIndex('by_tile_key', (q) => q.eq('tile', tile))
        .take(512);
      for (const hit of rows) {
        if (visitedIds.has(hit.key) || seenKeys.has(hit.key)) continue;
        const normalized = hit.place.displayName
          .normalize('NFD')
          .replace(/\p{M}/gu, '')
          .toLowerCase();
        if (!normalized.includes(needle)) continue;
        seenKeys.add(hit.key);
        hits.push(hit);
        if (hits.length >= MAX_SEARCH_RESULTS) break;
      }
    }
    const start = row.dto?.start_latlng;
    const hasStart = Array.isArray(start) && start.length === 2;
    return hits.map((hit) => {
      const kinds = hit.place.kinds.filter(isPlaceKind);
      const distanceFromStartM = hasStart
        ? Math.round(
            haversineM(
              start[0]!,
              start[1]!,
              hit.place.location.latitude,
              hit.place.location.longitude,
            ),
          )
        : null;
      return {
        id: hit.key,
        name: hit.place.displayName,
        kinds: kinds.length > 0 ? kinds : (['peak'] as PlaceKind[]),
        longitude: hit.place.location.longitude,
        latitude: hit.place.location.latitude,
        elevationM: hit.place.elevationM ?? null,
        distanceFromStartM,
      };
    });
  },
});

/** Remove a visited place from an activity: deletes a manual add override, or
 * records a `remove` override for an automatic match. */
export const remove = mutation({
  args: { activityId: v.string(), placeId: v.string() },
  handler: async (ctx, { activityId, placeId }) => {
    const owner = await requireViewer(ctx);
    const { key, row } = await requireLiveActivity(ctx, owner, activityId);
    const existing = await ctx.db
      .query('activityPlaceOverrides')
      .withIndex('by_owner_activity_place', (q) =>
        q.eq('owner', owner._id).eq('activity', key).eq('placeId', placeId),
      )
      .unique();
    const match =
      row.projection?.match?.catalogue === owner.catalogue &&
      !row.projection.match.placeholder
        ? row.projection.match
        : undefined;
    const isAuto = rawAutoPlaces(match).some((place) => place.id === placeId);
    if (existing?.action === 'add') {
      if (isAuto) {
        await ctx.db.patch('activityPlaceOverrides', existing._id, {
          action: 'remove',
          visitDistanceM: undefined,
          updatedAt: Date.now(),
        });
      } else {
        await ctx.db.delete('activityPlaceOverrides', existing._id);
      }
    } else if (!existing && isAuto) {
      await ctx.db.insert('activityPlaceOverrides', {
        owner: owner._id,
        activity: key,
        placeId,
        action: 'remove',
        updatedAt: Date.now(),
      });
    }
    await materializeActivityPlaces(ctx, owner, row);
  },
});

/** Restore a previously removed automatic match. */
export const restore = mutation({
  args: { activityId: v.string(), placeId: v.string() },
  handler: async (ctx, { activityId, placeId }) => {
    const owner = await requireViewer(ctx);
    const { key, row } = await requireLiveActivity(ctx, owner, activityId);
    const existing = await ctx.db
      .query('activityPlaceOverrides')
      .withIndex('by_owner_activity_place', (q) =>
        q.eq('owner', owner._id).eq('activity', key).eq('placeId', placeId),
      )
      .unique();
    if (existing?.action === 'remove') {
      await ctx.db.delete('activityPlaceOverrides', existing._id);
      await materializeActivityPlaces(ctx, owner, row);
    }
  },
});

/** Reset an activity's places back to the automatic match result. */
export const reset = mutation({
  args: { activityId: v.string() },
  handler: async (ctx, { activityId }) => {
    const owner = await requireViewer(ctx);
    const { key, row } = await requireLiveActivity(ctx, owner, activityId);
    await removeActivityPlaceOverrides(ctx, owner._id, key);
    await materializeActivityPlaces(ctx, owner, row);
  },
});

/** Internal query for Node actions (`placeOverridesActions.ts`): loads the
 * activity's recording, visited IDs, and optionally a target `livePlaces` row. */
export const activityActionContext = internalQuery({
  args: {
    userId: v.string(),
    activityId: v.string(),
    placeId: v.optional(v.string()),
  },
  handler: async (ctx, { userId, activityId, placeId }) => {
    const owner = await ownerFor(ctx, userId);
    if (!owner || owner.revoked || owner.backend !== 'convex') return null;
    const key = idKey(activityId);
    const row = await activityFor(ctx, owner._id, key);
    if (!row?.dto || row.deleted || row.generation !== owner.generation) {
      return null;
    }
    const match =
      row.projection?.match?.catalogue === owner.catalogue
        ? row.projection.match
        : undefined;
    const { places: visited } = await applyPlaceOverrides(
      ctx,
      owner._id,
      key,
      rawAutoPlaces(match),
    );
    const recording =
      row.recording && row.projection?.streams?.state === 'current'
        ? await ctx.db.get('recordings', row.recording)
        : null;
    const targetPlace = placeId
      ? await ctx.db
          .query('livePlaces')
          .withIndex('by_key', (q) => q.eq('key', placeId))
          .unique()
      : null;
    return {
      activityId: row.dto.id,
      key,
      visitedIds: visited.map((p) => p.id),
      recording: recording
        ? {
            id: recording._id,
            file: recording.file,
            manifest: recording.manifest,
            generation: recording.generation,
            revision: recording.revision,
          }
        : null,
      targetPlace: targetPlace
        ? {
            key: targetPlace.key,
            longitude: targetPlace.place.location.longitude,
            latitude: targetPlace.place.location.latitude,
          }
        : null,
    };
  },
});

/** Internal mutation called by `placeOverridesActions:add` after optional track
 * snapping. */
export const applyAdd = internalMutation({
  args: {
    userId: v.string(),
    activityId: v.string(),
    placeId: v.string(),
    visitDistanceM: v.union(v.number(), v.null()),
    /** The place's regions, their boundary release and where it was looked
     * up, when known. */
    regions: v.optional(v.array(v.string())),
    boundaries: v.optional(v.string()),
    regionsAt: v.optional(
      v.object({ longitude: v.number(), latitude: v.number() }),
    ),
  },
  handler: async (
    ctx,
    {
      userId,
      activityId,
      placeId,
      visitDistanceM,
      regions,
      boundaries,
      regionsAt,
    },
  ) => {
    const owner = await ownerFor(ctx, userId);
    if (!owner || owner.revoked || owner.backend !== 'convex') {
      throw new ConvexError('not_authorized');
    }
    const { key, row } = await requireLiveActivity(ctx, owner, activityId);
    const live = await ctx.db
      .query('livePlaces')
      .withIndex('by_key', (q) => q.eq('key', placeId))
      .unique();
    if (!live) {
      throw new ConvexError('place_not_found');
    }
    const existing = await ctx.db
      .query('activityPlaceOverrides')
      .withIndex('by_owner_activity_place', (q) =>
        q.eq('owner', owner._id).eq('activity', key).eq('placeId', placeId),
      )
      .unique();
    const match =
      row.projection?.match?.catalogue === owner.catalogue &&
      !row.projection.match.placeholder
        ? row.projection.match
        : undefined;
    const isAuto = rawAutoPlaces(match).some((place) => place.id === placeId);
    if (existing?.action === 'remove') {
      if (isAuto) {
        await ctx.db.delete('activityPlaceOverrides', existing._id);
      } else {
        await ctx.db.patch('activityPlaceOverrides', existing._id, {
          action: 'add',
          visitDistanceM,
          regions,
          boundaries,
          regionsAt,
          updatedAt: Date.now(),
        });
      }
    } else if (existing?.action === 'add') {
      await ctx.db.patch('activityPlaceOverrides', existing._id, {
        visitDistanceM,
        regions,
        boundaries,
        regionsAt,
        updatedAt: Date.now(),
      });
    } else if (!isAuto) {
      await ctx.db.insert('activityPlaceOverrides', {
        owner: owner._id,
        activity: key,
        placeId,
        action: 'add',
        visitDistanceM,
        regions,
        boundaries,
        regionsAt,
        updatedAt: Date.now(),
      });
    }
    await materializeActivityPlaces(ctx, owner, row);
  },
});
