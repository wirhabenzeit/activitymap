'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';

import { Button } from '~/components/ui/button';
import { authClient, signIn } from '~/lib/auth-client';
import type { ConnectFailure } from '~/lib/auth-return';
import { message } from '~/lib/presentation/messages';
import {
  COMPARE_RETURN_PATH,
  rememberCompare,
} from '~/lib/sharing/compare-return';
import { STRAVA_FORCE_CONSENT } from '~/lib/strava-permissions';

import { RecapPage } from './parts';
import { BackToStats } from './recap-comparison';

/** A comparison that needs Strava first: connect, or connect again to grant
 * access to the activities, and come straight back. */
export function CompareSignIn({
  year,
  sharedHref,
  previewSignIn,
  returnedFailure,
  reconnect = false,
}: {
  year: number;
  sharedHref: string;
  /** A Preview deployment, which signs into seeded data without Strava. */
  previewSignIn: boolean;
  returnedFailure: ConnectFailure | null;
  /** Signed in, but Strava does not let ActivityMap read the activities. */
  reconnect?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(returnedFailure);

  // The Back button can restore this page with the attempt still running.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(false);
    };
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);

  async function connect() {
    setPending(true);
    setFailure(null);
    try {
      if (previewSignIn) {
        const result = await authClient.$fetch('/preview/sign-in', {
          method: 'POST',
          body: {},
        });
        if (result.error) throw new Error('Sign-in failed');
        window.location.reload();
        return;
      }
      try {
        rememberCompare(window.sessionStorage, window.location.pathname);
      } catch {
        // Without storage the return page asks to open the link again.
      }
      const result = await signIn.social({
        provider: 'strava',
        callbackURL: COMPARE_RETURN_PATH,
        errorCallbackURL: COMPARE_RETURN_PATH,
        // Strava would otherwise skip the screen that grants access.
        ...(reconnect ? { additionalParams: STRAVA_FORCE_CONSENT } : {}),
      });
      // Success navigates away to Strava; only a failure returns here.
      if (result.error) throw new Error('Sign-in failed');
    } catch {
      setPending(false);
      setFailure('failed');
    }
  }

  return (
    <RecapPage>
      <h1 className="text-4xl font-bold tracking-tight">
        {message('sharing.recap.compare.title', { year: String(year) })}
      </h1>
      <div className="space-y-5">
        <p className="text-lg">
          {reconnect
            ? message('sharing.recap.compare.reconnect')
            : message('sharing.recap.compare.signIn', { year: String(year) })}
        </p>
        <p className="text-white/80">
          {message('sharing.recap.compare.private')}
        </p>
        {previewSignIn ? (
          <Button onClick={() => void connect()} disabled={pending}>
            Open my library
          </Button>
        ) : (
          <button
            type="button"
            onClick={() => void connect()}
            disabled={pending}
            aria-busy={pending}
            className="block max-w-full rounded-md focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-hidden disabled:cursor-wait"
          >
            <Image
              src="/btn_strava.svg"
              className="h-auto max-w-full"
              alt={message('connect.button')}
              width={193}
              height={48}
              priority
              unoptimized
            />
          </button>
        )}
        {failure && (
          <p role={failure === 'failed' ? 'alert' : 'status'}>
            {message(`connect.${failure}`)}
          </p>
        )}
        <p className="text-sm text-white/65">
          {message('connect.permissions')}
        </p>
      </div>
      <BackToStats href={sharedHref} />
    </RecapPage>
  );
}
