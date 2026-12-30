/**
 * Signing in from a yearly stats link comes back to the comparison. The path
 * holds the link's token, which must not reach any store, and the OAuth
 * round trip saves its return address. So Strava returns to a fixed page and
 * the path itself waits in this tab's session storage.
 */
export const COMPARE_RETURN_PATH = '/share/return';
const KEY = 'activitymap.compare-return';
const COMPARE_PATH = /^\/share\/recap\/[A-Za-z0-9_-]{43}\/compare$/;

type TabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function rememberCompare(storage: TabStorage, pathname: string) {
  if (COMPARE_PATH.test(pathname)) storage.setItem(KEY, pathname);
}

/** The remembered comparison, once; null for anything that is not one. */
export function takeCompare(storage: TabStorage): string | null {
  const pathname = storage.getItem(KEY);
  storage.removeItem(KEY);
  return pathname && COMPARE_PATH.test(pathname) ? pathname : null;
}
