'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useEffect } from 'react';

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
  const { initializeAuth, isInitialized } = useShallowStore((state) => ({
    initializeAuth: state.initializeAuth,
    isInitialized: state.isInitialized,
  }));

  useEffect(() => {
    if (!isInitialized) {
      if (process.env.NODE_ENV === 'development' && prepareGallery(queryClient))
        return;
      // Retired `?user=` and `?activities=` share links only get a notice (#132).
      const retiredLink = searchParams.get('user')
        ? 'user'
        : searchParams.get('activities')
          ? 'activities'
          : null;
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
  }, [searchParams, queryClient, initialAuth, isInitialized, initializeAuth]);

  return <>{children}</>;
}
