import type { ChangesSnapshot } from '~/app/api/v1/sync/changes/handler';
import { toActivityDTO } from '~/contracts/v1/activity';
import { toPhotoDTO } from '~/contracts/v1/photo';
import type { SyncChangeItemDTO } from '~/contracts/v1/sync';
import type { Actor } from '~/server/auth/actor';
import type { Activity, Photo } from '~/server/records';
import type { PlaceMatchingRepository } from '~/server/repositories/place-matching';
import { SyncRebootstrapRequiredError } from '~/server/sync/errors';

/** One entry of a test library's change feed. */
export type FakeChange = {
  sequence: number;
  athleteId: number;
  entityType: 'activity' | 'photo';
  entityId: string;
  operation: 'upsert' | 'delete';
};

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
  places?: Pick<PlaceMatchingRepository, 'sync'>;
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
