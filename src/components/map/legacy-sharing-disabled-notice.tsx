'use client';

/** The kind of retired share link a URL is, if it is one. */
export function retiredShareLink(params: Pick<URLSearchParams, 'get'>) {
  if (params.get('user')) return 'user';
  if (params.get('activities')) return 'activities';
  return null;
}

/**
 * Shown instead of Map, List and Stats when a visitor arrives via a retired
 * `?user=...`/`?activities=...` share link. Those links had no expiry and could
 * not be revoked (#132, docs/strava-data-policy.md §5). A stale link should say
 * plainly that access has been withdrawn, not render an empty map or a generic
 * error.
 */
export function LegacySharingDisabledNotice({
  guestModeType,
}: {
  guestModeType: 'user' | 'activities';
}) {
  const whatWasShared =
    guestModeType === 'user'
      ? 'This link previously shared an athlete’s entire activity history.'
      : 'This link previously shared a selected set of activities.';

  return (
    <div className="flex h-full w-full items-center justify-center bg-background p-6">
      <div className="max-w-md space-y-3 text-center">
        <h1 className="text-lg font-semibold">
          This shared link no longer works
        </h1>
        <p className="text-sm text-muted-foreground">
          {whatWasShared} It granted permanent access that could not be revoked,
          so it has been withdrawn.
        </p>
        <p className="text-sm text-muted-foreground">
          Ask the athlete for a new link. Share links now expire, and the
          athlete can revoke them at any time.
        </p>
      </div>
    </div>
  );
}
