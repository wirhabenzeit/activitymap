/**
 * How long a change stays in the feed. A cursor older than this is refused,
 * and the client starts again from a bootstrap.
 */
export { SYNC_RETENTION_DAYS as DEFAULT_RETENTION_DAYS } from '~/contracts/v1/sync-policy';
