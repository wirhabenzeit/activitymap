/**
 * Pure eligibility decisions for the three export/sharing actions that differ
 * by role: single-activity GPX, the admin-only selected-activities GPX ZIP and
 * the admin-only Merge command. The components own presentation; keeping the
 * gates here lets the shared parity fixture exercise the same rules without a
 * browser or a store.
 */

export type ExportActionReason =
  | 'available'
  | 'guest'
  | 'feature_disabled'
  | 'library_unavailable'
  | 'no_user'
  | 'combine_off'
  | 'empty_selection'
  | 'no_matching_activities'
  | 'incomplete_selection'
  | 'selection_too_small'
  | 'selection_too_large'
  | 'edit_unavailable';

export type ExportActionAvailability = {
  available: boolean;
  reason: ExportActionReason;
  selectedCount: number;
  matchedCount: number;
  /** Selected identities absent from the loaded library projection. */
  partial: boolean;
};

/** Single-activity GPX is geometry-based on both platforms. Sampled tracks
 * need an authenticated cache scope; a guest can still export a cached
 * polyline that is already in the activity projection. */
export function singleActivityGPXAvailability(options: {
  authenticated: boolean;
  hasPolyline: boolean;
  hasSampledSummary: boolean;
}) {
  const { authenticated, hasPolyline, hasSampledSummary } = options;
  const sampled = authenticated && hasSampledSummary;
  return {
    available: hasPolyline || sampled,
    source: sampled ? 'sampled' : hasPolyline ? 'polyline' : 'none',
  } as const;
}

/** The loaded activities matching the selected IDs, preserving library order. */
export function selectedActivitiesForExport<T extends { id: number }>(
  activities: readonly T[],
  selected: readonly number[],
) {
  const selectedIDs = new Set(selected);
  const scope = activities.filter((activity) => selectedIDs.has(activity.id));
  return {
    scope,
    selectedCount: selected.length,
    matchedCount: scope.length,
    partial: scope.length !== selected.length,
  };
}

/** The selection bar's ZIP action. Admin feature gate, stored library, a user
 * scope and Combine are required. A partially loaded selection is deliberately
 * still available: the archive exports the identities that are loaded. */
export function selectionArchiveAvailability(options: {
  isGuest: boolean;
  featureEnabled: boolean;
  storedLibraryAccess: boolean;
  userId: string | undefined;
  combine: boolean;
  selectedCount: number;
  matchedCount: number;
}): ExportActionAvailability {
  const {
    isGuest,
    featureEnabled,
    storedLibraryAccess,
    userId,
    combine,
    selectedCount,
    matchedCount,
  } = options;
  const partial = matchedCount !== selectedCount;
  const reason: ExportActionReason = isGuest
    ? 'guest'
    : !featureEnabled
      ? 'feature_disabled'
      : !storedLibraryAccess
        ? 'library_unavailable'
        : !userId
          ? 'no_user'
          : !combine
            ? 'combine_off'
            : selectedCount === 0
              ? 'empty_selection'
              : matchedCount === 0
                ? 'no_matching_activities'
                : 'available';
  return {
    available: reason === 'available',
    reason,
    selectedCount,
    matchedCount,
    partial,
  };
}

/** The selection bar's Merge action. It additionally requires Strava write
 * permission, Combine and a complete 2–5 activity selection. Merge eligibility
 * of the activities themselves is rechecked by `planMerge` in the dialog. */
export function selectionMergeAvailability(options: {
  isGuest: boolean;
  featureEnabled: boolean;
  canEdit: boolean;
  combine: boolean;
  selectedCount: number;
  matchedCount: number;
}): ExportActionAvailability {
  const {
    isGuest,
    featureEnabled,
    canEdit,
    combine,
    selectedCount,
    matchedCount,
  } = options;
  const partial = matchedCount !== selectedCount;
  const reason: ExportActionReason = isGuest
    ? 'guest'
    : !featureEnabled
      ? 'feature_disabled'
      : !canEdit
        ? 'edit_unavailable'
        : !combine
          ? 'combine_off'
          : selectedCount < 2
            ? 'selection_too_small'
            : selectedCount > 5
              ? 'selection_too_large'
              : partial
                ? 'incomplete_selection'
                : 'available';
  return {
    available: reason === 'available',
    reason,
    selectedCount,
    matchedCount,
    partial,
  };
}
