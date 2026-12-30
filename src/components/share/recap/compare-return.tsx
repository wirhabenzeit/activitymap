'use client';

import { useEffect, useState } from 'react';

import { message } from '~/lib/presentation/messages';
import { takeCompare } from '~/lib/sharing/compare-return';

import { RecapPage, recapLink } from './parts';

/** Goes on to the comparison this tab came from. */
export function CompareReturn() {
  const [lost, setLost] = useState(false);
  useEffect(() => {
    let pathname: string | null = null;
    try {
      pathname = takeCompare(window.sessionStorage);
    } catch {
      // No storage: explained below.
    }
    if (pathname) {
      // Keeps the `error` that a refusal at Strava adds.
      window.location.replace(`${pathname}${window.location.search}`);
      return;
    }
    // A development double run finds the entry already taken.
    const timer = window.setTimeout(() => setLost(true), 500);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <RecapPage>
      {lost && (
        <div className="space-y-4">
          <p className="text-lg">{message('sharing.recap.return.signedIn')}</p>
          {/* A full load, so the app starts with the new session. */}
          <a href="/map" className={recapLink}>
            {message('sharing.recap.return.openApp')}
          </a>
        </div>
      )}
    </RecapPage>
  );
}
