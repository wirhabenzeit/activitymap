'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useEffect } from 'react';

import { retiredShareLink } from '~/components/map/legacy-sharing-disabled-notice';
import { wasAccountDeleted } from '~/lib/account-deletion';
import { prepareGallery } from '~/lib/gallery-fixture';
import { useShallowStore } from '~/store';
import type { InitialAuth } from '~/store/auth';

export function AuthProvider({
  initialAuth,
  children,
}: {
  initialAuth: InitialAuth;
  children: React.ReactNode;
}) {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { initializeAuth, isInitialized, guestType } = useShallowStore(
    (state) => ({
      initializeAuth: state.initializeAuth,
      isInitialized: state.isInitialized,
      guestType: state.guestMode.type,
    }),
  );
  // Retired `?user=` and `?activities=` share links only get a notice (#132).
  const retiredLink = retiredShareLink(searchParams);

  useEffect(() => {
    if (!isInitialized) {
      if (process.env.NODE_ENV === 'development' && prepareGallery(queryClient))
        return;
      if (retiredLink) {
        initializeAuth({ ...initialAuth, guestMode: { type: retiredLink } });
        return;
      }

      // Initialize the auth state
      initializeAuth(
        initialAuth.currentUser && wasAccountDeleted(initialAuth.currentUser.id)
          ? { currentUser: null }
          : initialAuth,
      );
    }
  }, [retiredLink, queryClient, initialAuth, isInitialized, initializeAuth]);

  // A tab opened on a retired link never starts the library lifecycle. Leaving
  // the link reloads so that it starts normally: switching in place would look
  // like an account change to offline sync.
  useEffect(() => {
    if (guestType && !retiredLink) window.location.reload();
  }, [guestType, retiredLink]);

  return <>{children}</>;
}
