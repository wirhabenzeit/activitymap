import type { Photo } from '~/server/records';

/** Reads of an account's photos, as the sync routes need them. */
export interface PhotosRepository {
  /**
   * A stable keyset page of `athleteId`'s photos ordered by `unique_id`
   * ascending, strictly after `afterId` (default `''`, the beginning).
   */
  findPageByAthlete(
    athleteId: number,
    opts: { afterId?: string; limit: number },
  ): Promise<Photo[]>;
}
