import assert from 'node:assert/strict';
import test from 'node:test';

import polyline from '@mapbox/polyline';

import type { Activity } from './activity';
import {
  buildActivitiesGPXArchive,
  gpxArchiveShortfalls,
} from './export-activities-gpx';

const base = {
  start_date: new Date('2026-12-14T08:00:00.000Z'),
  start_date_local: new Date('2026-12-14T08:00:00.000Z'),
  description: null,
  streamsMetadata: undefined,
};

function activity(
  id: number,
  name: string,
  geometry: Pick<Activity, 'map_polyline' | 'map_summary_polyline'>,
): Activity {
  return { id, name, ...base, ...geometry } as Activity;
}

void test('selected archive skips route-less activities and reports the counts', async () => {
  const archive = await buildActivitiesGPXArchive(
    [
      activity(1, 'Route', {
        map_polyline: polyline.encode([
          [46, 8],
          [46.1, 8.1],
        ]),
        map_summary_polyline: null,
      }),
      activity(2, 'Indoor trainer', {
        map_polyline: null,
        map_summary_polyline: null,
      }),
    ],
    'user-1',
    new AbortController().signal,
    new Date('2026-12-14T12:00:00.000Z'),
  );

  assert.equal(archive.exported, 1);
  assert.equal(archive.withElevation, 0);
  assert.equal(archive.skipped, 1);
  assert.equal(archive.fileName, 'activitymap-1-activities-2026-12-14.zip');
  assert.equal(archive.blob.type, 'application/zip');
});

void test('an archive with no routes is empty rather than an invented file', async () => {
  const archive = await buildActivitiesGPXArchive(
    [
      activity(3, 'No route A', {
        map_polyline: null,
        map_summary_polyline: null,
      }),
      activity(4, 'No route B', {
        map_polyline: null,
        map_summary_polyline: null,
      }),
    ],
    'user-1',
    new AbortController().signal,
  );

  assert.equal(archive.exported, 0);
  assert.equal(archive.skipped, 2);
});

void test('the archive result names selected activities that were not loaded', () => {
  const archive = { exported: 3, withElevation: 1, skipped: 1 };
  assert.deepEqual(
    gpxArchiveShortfalls(archive, { selectedCount: 6, matchedCount: 4 }),
    { notLoaded: 2, skipped: 1, missingElevation: 2 },
  );
  assert.equal(
    gpxArchiveShortfalls(archive, { selectedCount: 4, matchedCount: 4 })
      .notLoaded,
    0,
  );
});
