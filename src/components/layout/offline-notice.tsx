'use client';

import { WifiOff } from 'lucide-react';

import { useLibrarySnapshot } from '~/hooks/use-library-snapshot';
import { useOnline } from '~/hooks/use-online';
import { message } from '~/lib/presentation/messages';
import { isBrowsingOffline } from '~/lib/sync/browser-status';

/** Says below every view that saved activities may be out of date (#713).
 * The live region stays mounted so that the change is announced. */
export function OfflineNotice() {
  const online = useOnline();
  const { snapshot, sync } = useLibrarySnapshot();
  return (
    <div role="status" className="shrink-0">
      {isBrowsingOffline(online, sync?.phase, snapshot?.completeness) && (
        <p
          data-testid="offline-notice"
          className="flex items-center justify-center gap-2 border-t bg-muted px-4 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] text-xs text-muted-foreground"
        >
          <WifiOff aria-hidden="true" className="size-3.5 shrink-0" />
          {message('status.browsing.offlineBrowsingSavedActivities')}
        </p>
      )}
    </div>
  );
}
