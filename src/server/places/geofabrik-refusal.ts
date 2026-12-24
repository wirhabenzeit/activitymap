/**
 * Geofabrik refuses every connection (`ECONNREFUSED`) from some addresses,
 * for as long as tried, about half of GitHub's runners among them. The same
 * request works at once from another machine, so the refresh workflow tries
 * again on a fresh runner, for this failure only: the scripts exit with
 * `GEOFABRIK_REFUSED_EXIT`, and every other failure keeps exit code 1.
 */
export class GeofabrikRefused extends Error {
  override name = 'GeofabrikRefused';
}

/** `EX_TEMPFAIL`. `.github/workflows/places-*.yml` compare against it. */
export const GEOFABRIK_REFUSED_EXIT = 75;

/** Whether a failed `fetch` was refused. Its cause is an AggregateError when
 * several addresses were tried, where a runner without IPv6 mixes
 * `ENETUNREACH` with the refusals. */
export function isConnectionRefused(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ('code' in error && error.code === 'ECONNREFUSED') return true;
  return (
    (error instanceof AggregateError &&
      error.errors.some(isConnectionRefused)) ||
    isConnectionRefused(error.cause)
  );
}
