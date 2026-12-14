import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { activityMutationAvailability } from './activity-mutation-availability';
import {
  selectedActivitiesForExport,
  selectionArchiveAvailability,
  selectionMergeAvailability,
  singleActivityGPXAvailability,
} from './export-actions';
import { hasStoredLibraryAccess } from './stored-library-access';
import type { StravaPermissions } from './strava-permissions';

type Principal = {
  is_guest: boolean;
  user_id: string | null;
  strava_connected: boolean;
  features: {
    activity_gpx_export: boolean;
    activity_merge: boolean;
  };
  permissions: StravaPermissions | null;
};

type ExportActionFixture = {
  version: number;
  principals: Record<string, Principal>;
  single_activity_cases: Array<{
    id: string;
    principal: string;
    has_polyline: boolean;
    has_sampled_summary: boolean;
    expected: {
      web_available: boolean;
      web_source: 'sampled' | 'polyline' | 'none';
      ios_available: boolean;
    };
  }>;
  archive_cases: Array<{
    id: string;
    principal: string;
    combine: boolean;
    selected_count: number;
    matched_count: number;
    expected: {
      available: boolean;
      reason: string;
      partial: boolean;
    };
  }>;
  merge_cases: Array<{
    id: string;
    principal: string;
    combine: boolean;
    selected_count: number;
    matched_count: number;
    expected: {
      available: boolean;
      reason: string;
      partial: boolean;
    };
  }>;
};

const fixture = JSON.parse(
  readFileSync(
    new URL('../../shared/parity/export-actions.v1.json', import.meta.url),
    'utf8',
  ),
) as ExportActionFixture;

function auth(principal: Principal) {
  return {
    isGuest: principal.is_guest,
    user: principal.user_id
      ? {
          stravaConnected: principal.strava_connected,
          stravaPermissions: principal.permissions,
        }
      : undefined,
  };
}

void test('shared export-action role and state matrix (A02, #196)', () => {
  assert.equal(fixture.version, 1);
  assert.ok(fixture.single_activity_cases.length >= 6);
  assert.ok(fixture.archive_cases.length >= 10);
  assert.ok(fixture.merge_cases.length >= 10);

  for (const entry of fixture.single_activity_cases) {
    const principal = fixture.principals[entry.principal];
    assert.ok(principal, `${entry.id}: known principal`);
    const availability = singleActivityGPXAvailability({
      authenticated: !principal.is_guest && !!principal.user_id,
      hasPolyline: entry.has_polyline,
      hasSampledSummary: entry.has_sampled_summary,
    });
    assert.equal(
      availability.available,
      entry.expected.web_available,
      `${entry.id}: web availability`,
    );
    assert.equal(
      availability.source,
      entry.expected.web_source,
      `${entry.id}: web source`,
    );
    // The native app has no guest session: its snapshot accepts a polyline or
    // a current paired sampled track. This row is source-inspected, not run.
    assert.equal(
      entry.has_polyline || entry.has_sampled_summary,
      entry.expected.ios_available,
      `${entry.id}: native availability invariant`,
    );
  }

  for (const entry of fixture.archive_cases) {
    const principal = fixture.principals[entry.principal];
    assert.ok(principal, `${entry.id}: known principal`);
    const availability = selectionArchiveAvailability({
      isGuest: principal.is_guest,
      featureEnabled: principal.features.activity_gpx_export,
      storedLibraryAccess: hasStoredLibraryAccess(auth(principal).user),
      userId: principal.user_id ?? undefined,
      combine: entry.combine,
      selectedCount: entry.selected_count,
      matchedCount: entry.matched_count,
    });
    assert.equal(
      availability.available,
      entry.expected.available,
      `${entry.id}: ZIP availability`,
    );
    assert.equal(
      availability.reason,
      entry.expected.reason,
      `${entry.id}: ZIP reason`,
    );
    assert.equal(
      availability.partial,
      entry.expected.partial,
      `${entry.id}: ZIP partial`,
    );
  }

  for (const entry of fixture.merge_cases) {
    const principal = fixture.principals[entry.principal];
    assert.ok(principal, `${entry.id}: known principal`);
    const availability = selectionMergeAvailability({
      isGuest: principal.is_guest,
      featureEnabled: principal.features.activity_merge,
      canEdit: activityMutationAvailability(auth(principal)).canEdit,
      combine: entry.combine,
      selectedCount: entry.selected_count,
      matchedCount: entry.matched_count,
    });
    assert.equal(
      availability.available,
      entry.expected.available,
      `${entry.id}: Merge availability`,
    );
    assert.equal(
      availability.reason,
      entry.expected.reason,
      `${entry.id}: Merge reason`,
    );
    assert.equal(
      availability.partial,
      entry.expected.partial,
      `${entry.id}: Merge partial`,
    );
  }
});

void test('selected export scope preserves library order and reports partial loads', () => {
  const activities = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(selectedActivitiesForExport(activities, [3, 1]), {
    scope: [{ id: 1 }, { id: 3 }],
    selectedCount: 2,
    matchedCount: 2,
    partial: false,
  });
  assert.deepEqual(selectedActivitiesForExport(activities, [1, 4]), {
    scope: [{ id: 1 }],
    selectedCount: 2,
    matchedCount: 1,
    partial: true,
  });
  assert.deepEqual(selectedActivitiesForExport(activities, []), {
    scope: [],
    selectedCount: 0,
    matchedCount: 0,
    partial: false,
  });
});
