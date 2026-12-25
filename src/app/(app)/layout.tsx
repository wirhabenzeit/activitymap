import { headers } from 'next/headers';

import { FirstSummaryFetch } from '~/components/auth/first-summary-fetch';
import {
  SignedOutConnectPanel,
  StravaConnectProvider,
} from '~/components/auth/strava-connect';
import { AppHeader } from '~/components/layout/app-header';
import { AppSidebar } from '~/components/layout/app-sidebar';
import { AppViews } from '~/components/layout/app-views';
import { MergeActivitiesProvider } from '~/components/merge/merge-activities-dialog';
import { AuthProvider } from '~/components/providers/auth';
import { OfflineSyncProvider } from '~/components/providers/offline-sync';
import { ServiceWorkerProvider } from '~/components/providers/service-worker';
import { ToastManager } from '~/components/providers/toast';
import { SidebarProvider } from '~/components/ui/sidebar';
import { Toaster } from '~/components/ui/toaster';
import { BrowsingProvider } from '~/hooks/use-browsing-library';
import { auth } from '~/lib/auth';
import { QueryProvider } from '~/providers/query-provider';
import { toCurrentUserDTO } from '~/server/auth/current-user';
import {
  findStravaAccountInternal,
  getAccountInternal,
  getUserInternal,
} from '~/server/auth/users';
import { adminFeatures } from '~/server/config/admin';
import { externalEffectsEnabled } from '~/server/config/external-effects';
import { previewSignInAthleteId } from '~/server/config/preview-sign-in';
import { convexLiveUrlFor } from '~/server/library/live-configuration';
import type { InitialAuth } from '~/store/auth';

/**
 * The authenticated web app's shell (sidebar, header, its own Share button,
 * React Query, session lookup, offline sync, toasts). Everything under this
 * route group (`map`, `list`, `stats`, the `/` redirect) gets this shell;
 * `/share/[token]` deliberately lives outside this group so a share
 * recipient never sees the authenticated app's chrome around what must be a
 * standalone capability page (issue #132) - see `~/app/layout.tsx`'s doc
 * comment for the full rationale.
 */
export default async function AppShellLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  const previewSignIn = previewSignInAthleteId() !== null;
  const initialAuth: InitialAuth = {
    currentUser: null,
  };

  // If we have a session, resolve a safe, client-visible user summary.
  // Never pass the raw Account record (Strava tokens) or the Better Auth
  // session (which carries a reusable session token) to the client - see
  // issue #116.
  if (session?.user?.id) {
    const user = await getUserInternal(session.user.id);
    // Refreshing tokens calls Strava, so only look the account up where
    // Strava is unreachable.
    const account = user
      ? await (
          externalEffectsEnabled()
            ? getAccountInternal
            : findStravaAccountInternal
        )({ userId: user.id })
      : null;
    const liveUrl = user ? await convexLiveUrlFor(user) : null;
    const features = adminFeatures(user?.athlete_id);
    initialAuth.currentUser = user
      ? {
          ...toCurrentUserDTO(user, account),
          ...(liveUrl && { convexLive: { url: liveUrl } }),
          ...(features && { features }),
        }
      : null;
  }

  return (
    <div style={{ width: '100dvw', height: '100dvh', overflow: 'hidden' }}>
      <ServiceWorkerProvider />
      <QueryProvider>
        {/* Reads the React Query client, so it must sit inside QueryProvider. */}
        <OfflineSyncProvider initialAuth={initialAuth} />
        <AuthProvider initialAuth={initialAuth}>
          <BrowsingProvider>
            <MergeActivitiesProvider>
              <StravaConnectProvider previewSignIn={previewSignIn}>
                <SidebarProvider
                  className="flex h-dvh flex-col"
                  style={{ height: '100dvh' }}
                >
                  <AppHeader />
                  <div className="flex min-h-0 flex-1 overflow-hidden">
                    <AppSidebar />
                    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
                      <div className="h-14 w-full" />
                      <div className="relative min-h-0 w-full flex-1 overflow-hidden">
                        <AppViews />
                        {children}
                        <SignedOutConnectPanel />
                        <FirstSummaryFetch />
                      </div>
                    </main>
                  </div>
                </SidebarProvider>
              </StravaConnectProvider>
            </MergeActivitiesProvider>
          </BrowsingProvider>
          <Toaster />
          <ToastManager />
        </AuthProvider>
      </QueryProvider>
    </div>
  );
}
