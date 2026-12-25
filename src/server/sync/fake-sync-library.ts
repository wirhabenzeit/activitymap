import type { BootstrapSnapshot } from '~/app/api/v1/sync/bootstrap/handler';
import type { ChangesSnapshot } from '~/app/api/v1/sync/changes/handler';
import type { ActivityPlacesResponse } from '~/contracts/activity-places';
import { toActivityDTO } from '~/contracts/v1/activity';
import { toPhotoDTO } from '~/contracts/v1/photo';
import type { SyncChangeItemDTO } from '~/contracts/v1/sync';
import type { Actor } from '~/server/auth/actor';
import type { Activity, Photo } from '~/server/records';
import { SyncRebootstrapRequiredError } from '~/server/sync/errors';

/** One entry of a test library's change feed. */
export type FakeChange = {
  sequence: number;
  athleteId: number;
  entityType: 'activity' | 'photo';
  entityId: string;
  operation: 'upsert' | 'delete';
};

/** A test library's place matches: the current version and each result. */
export type FakePlaces = {
  sync(
    actor: Actor,
    ids: string[],
  ): Promise<{ version: string; results: Map<string, ActivityPlacesResponse> }>;
};

/** The matching version a test library reports when it has no `places`. */
export const FAKE_MATCHING_VERSION = 'f'.repeat(64);

/**
 * Test support: the `bootstrapPage` dependency of the bootstrap route over
 * an in-memory library. It follows the `bootstrap` operation in
 * `backend/convex/sync.ts`: the owner's rows in key order after the cursor,
 * read together with the feed's head, and a full page always announces a
 * further one, which may then be empty.
 */
export function fakeBootstrapPage(library: {
  activities?: () => Iterable<Activity>;
  photos?: () => Iterable<Photo>;
  /** The feed's head when the page is read. */
  latestSequence?: () => number;
  lastSummaryReconciledAt?: Date;
  places?: FakePlaces;
}) {
  return async (
    actor: Actor,
    {
      resource,
      afterKey,
      limit,
    }: { resource: 'activities' | 'photos'; afterKey?: string; limit: number },
  ): Promise<BootstrapSnapshot> => {
    const head = {
      sequence: library.latestSequence?.() ?? 0,
      lastSummaryReconciledAt: library.lastSummaryReconciledAt ?? null,
    };
    if (resource === 'photos') {
      const rows = [...(library.photos?.() ?? [])]
        .filter(
          (row) =>
            row.athlete_id === actor.athleteId &&
            row.unique_id > (afterKey ?? ''),
        )
        .sort((a, b) => (a.unique_id < b.unique_id ? -1 : 1))
        .slice(0, limit);
      return {
        ...head,
        matchingVersion:
          (await library.places?.sync(actor, []))?.version ??
          FAKE_MATCHING_VERSION,
        more: rows.length === limit,
        page: { resource, items: rows.map(toPhotoDTO) },
      };
    }
    const rows = [...(library.activities?.() ?? [])]
      .filter(
        (row) =>
          row.athlete === actor.athleteId && row.id > Number(afterKey ?? 0),
      )
      .sort((a, b) => a.id - b.id)
      .slice(0, limit);
    const items = rows.map(toActivityDTO);
    const matches = await library.places?.sync(
      actor,
      items.map((item) => item.id),
    );
    for (const item of items)
      if (matches) item.placeMatches = matches.results.get(item.id);
    return {
      ...head,
      matchingVersion: matches?.version ?? FAKE_MATCHING_VERSION,
      more: rows.length === limit,
      page: { resource, items },
    };
  };
}

/**
 * Test support: the `changesPage` dependency of the changes route over an
 * in-memory library. It follows `changesPage` in `backend/convex/sync.ts`,
 * which `backend/tests/sync.test.ts` covers: a cursor beyond the head is
 * refused, a deletion is a tombstone, an upsert carries the owner's current
 * row, and an upsert whose row is gone or is another athlete's is left out
 * while the page still advances past it.
 */
export function fakeChangesPage(library: {
  changes: () => FakeChange[];
  activities?: () => Iterable<Activity>;
  photos?: () => Iterable<Photo>;
  /** The feed's head; the highest recorded sequence when omitted. */
  latestSequence?: number;
  lastSummaryReconciledAt?: Date;
  places?: FakePlaces;
}) {
  return async (
    actor: Actor,
    { after, limit }: { after: number; limit: number },
  ): Promise<ChangesSnapshot> => {
    const feed = library
      .changes()
      .filter((change) => change.athleteId === actor.athleteId)
      .sort((a, b) => a.sequence - b.sequence);
    if (after > (library.latestSequence ?? feed.at(-1)?.sequence ?? 0))
      throw new SyncRebootstrapRequiredError();
    const rows = feed
      .filter((change) => change.sequence > after)
      .slice(0, limit);
    const activities = new Map(
      [...(library.activities?.() ?? [])].map((row) => [String(row.id), row]),
    );
    const photos = new Map(
      [...(library.photos?.() ?? [])].map((row) => [row.unique_id, row]),
    );
    const items: SyncChangeItemDTO[] = [];
    for (const change of rows) {
      const base = {
        sequence: String(change.sequence),
        id: change.entityId,
      };
      if (change.operation === 'delete') {
        items.push({
          ...base,
          entityType: change.entityType,
          operation: 'delete',
        });
      } else if (change.entityType === 'activity') {
        const row = activities.get(change.entityId);
        if (row?.athlete === actor.athleteId)
          items.push({
            ...base,
            entityType: 'activity',
            operation: 'upsert',
            activity: toActivityDTO(row),
          });
      } else {
        const row = photos.get(change.entityId);
        if (row?.athlete_id === actor.athleteId)
          items.push({
            ...base,
            entityType: 'photo',
            operation: 'upsert',
            photo: toPhotoDTO(row),
          });
      }
    }
    const matches = await library.places?.sync(
      actor,
      items.flatMap((item) => (item.activity ? [item.id] : [])),
    );
    for (const item of items)
      if (matches && item.activity)
        item.activity.placeMatches = matches.results.get(item.id);
    return {
      items,
      lastSequence: rows.at(-1)?.sequence ?? after,
      freshness: {
        lastSummaryReconciledAt:
          library.lastSummaryReconciledAt?.toISOString() ?? null,
        ...(matches ? { placeMatchingVersion: matches.version } : {}),
      },
    };
  };
}
