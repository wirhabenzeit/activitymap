import { create } from 'zustand';

export type BrowserSyncStatus = {
  phase: 'idle' | 'syncing' | 'ready' | 'offline' | 'error';
  lastSuccess: string | null;
  error: string | null;
  retryAt: number | null;
};
export const emptyBrowserStatus: BrowserSyncStatus = {
  phase: 'idle',
  lastSuccess: null,
  error: null,
  retryAt: null,
};
export const useBrowserSyncStatus = create<{
  byUser: Record<string, BrowserSyncStatus>;
}>(() => ({ byUser: {} }));
export function updateBrowserSyncStatus(
  userId: string,
  update: Partial<BrowserSyncStatus>,
) {
  useBrowserSyncStatus.setState(({ byUser }) => ({
    byUser: {
      ...byUser,
      [userId]: { ...(byUser[userId] ?? emptyBrowserStatus), ...update },
    },
  }));
}
export function clearBrowserSyncStatus(userId: string) {
  useBrowserSyncStatus.setState(({ byUser }) => ({
    byUser: Object.fromEntries(
      Object.entries(byUser).filter(([id]) => id !== userId),
    ),
  }));
}
/** Offline with a complete saved library to browse. Without one, the views
 * themselves explain that nothing can be loaded. */
export const isBrowsingOffline = (
  online: boolean,
  phase: BrowserSyncStatus['phase'] | undefined,
  completeness: 'unloaded' | 'partial' | 'complete' | undefined,
) => completeness === 'complete' && (!online || phase === 'offline');
export const requestBrowserSync = () =>
  window.dispatchEvent(new Event('activitymap:retry-browser-sync'));
