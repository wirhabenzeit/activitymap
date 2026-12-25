/** An account's change feed, as the bootstrap route reads its head. */
export interface ChangesRepository {
  /** The feed's high-water mark for `athleteId`, or `0` if it has none yet. */
  latestSequence(athleteId: number): Promise<number>;
}

/**
 * How long a change stays in the feed. A cursor older than this is refused,
 * and the client starts again from a bootstrap.
 */
export { SYNC_RETENTION_DAYS as DEFAULT_RETENTION_DAYS } from '~/contracts/v1/sync-policy';
