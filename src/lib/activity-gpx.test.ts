import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import polyline from '@mapbox/polyline';

import {
  activityGPXCoordinates,
  activityGPXDocument,
  activityGPXFileNames,
  resolveSingleActivityGPX,
  routeWithElevation,
  singleActivityGPXFileName,
} from './activity-gpx';
import { canFrameRoute, routeCoordinates } from './route-framing';
import type { CompactStreamSummary } from './streams/compact-summary';
import type { CachedStreamSummary } from './streams/summary-cache-record';

type GPXParityFixture = {
  version: number;
  cases: Array<{
    id: string;
    description: string;
    activity: {
      id: string;
      name: string;
      description: string | null;
      geometry_state: string;
      map_polyline: string | null;
      map_summary_polyline: string | null;
    };
    cached_summary: {
      activity_id: string;
      state: 'current' | 'stale' | 'not_fetched';
      is_current: boolean;
      codec: string;
      algorithm_version: number;
      summary: CompactStreamSummary;
    } | null;
    expected: {
      can_export: boolean;
      can_show_on_map: boolean;
      has_elevation: boolean;
      source: 'sampled_elevation' | 'detailed' | 'summary' | 'none';
      points: Array<[number, number, number | null]>;
    };
  }>;
};

function parseGPXTrackPoints(
  xml: string,
): Array<[number, number, number | null]> {
  const points: Array<[number, number, number | null]> = [];
  const pattern =
    /<trkpt\s+lat="([^"]+)"\s+lon="([^"]+)"(?:\/>|><ele>([^<]+)<\/ele><\/trkpt>)/g;
  for (const match of xml.matchAll(pattern)) {
    points.push([
      Number(match[1]),
      Number(match[2]),
      match[3] !== undefined ? Number(match[3]) : null,
    ]);
  }
  return points;
}

void test('shared GPX export and route-predicate parity fixtures (#642, #196 C11)', () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL('../../shared/parity/gpx-export.v1.json', import.meta.url),
      'utf8',
    ),
  ) as GPXParityFixture;
  assert.ok(fixture.cases.length >= 10);

  for (const entry of fixture.cases) {
    const activity = {
      id: Number(entry.activity.id),
      map_polyline: entry.activity.map_polyline,
      map_summary_polyline: entry.activity.map_summary_polyline,
    };
    const cached: CachedStreamSummary | null = entry.cached_summary
      ? {
          data: {
            activity_id: entry.cached_summary.activity_id,
            metadata: {
              generation: 'gen-1',
              revision: '1',
              state: entry.cached_summary.is_current
                ? entry.cached_summary.state
                : 'stale',
              fetch_status: 'succeeded',
              available_types: ['distance', 'altitude', 'latlng'],
              fetched_at: '2026-12-13T00:00:00.000Z',
              expires_at: null,
            },
            summary: entry.cached_summary.summary,
            last_error: null,
            next_retry_at: null,
          },
          requestedAgainst: null,
        }
      : null;

    const canShowOnMap = canFrameRoute(routeCoordinates(activity));
    assert.equal(
      canShowOnMap,
      entry.expected.can_show_on_map,
      `${entry.id}: can_show_on_map`,
    );

    const resolved = resolveSingleActivityGPX(activity, cached);
    assert.equal(
      resolved.points.length > 0,
      entry.expected.can_export,
      `${entry.id}: can_export`,
    );
    assert.equal(
      resolved.hasElevation,
      entry.expected.has_elevation,
      `${entry.id}: has_elevation`,
    );
    assert.equal(resolved.source, entry.expected.source, `${entry.id}: source`);

    if (!entry.expected.can_export) {
      assert.deepEqual(resolved.points, [], `${entry.id}: empty points`);
      continue;
    }

    const xml = activityGPXDocument({
      name: entry.activity.name,
      time: new Date('2026-12-13T08:00:00.000Z'),
      description: entry.activity.description,
      points: resolved.points,
    });
    const parsed = parseGPXTrackPoints(xml);
    assert.equal(
      parsed.length,
      entry.expected.points.length,
      `${entry.id}: track point count`,
    );
    for (let i = 0; i < entry.expected.points.length; i++) {
      const [expLat, expLon, expEle] = entry.expected.points[i]!;
      const [gotLat, gotLon, gotEle] = parsed[i]!;
      assert.ok(
        Math.abs(gotLat - expLat) < 1e-5,
        `${entry.id}[${i}] lat: ${gotLat} vs ${expLat}`,
      );
      assert.ok(
        Math.abs(gotLon - expLon) < 1e-5,
        `${entry.id}[${i}] lon: ${gotLon} vs ${expLon}`,
      );
      if (expEle === null) {
        assert.equal(gotEle, null, `${entry.id}[${i}] expected no elevation`);
      } else {
        assert.ok(
          gotEle !== null && Math.abs(gotEle - expEle) < 1e-1,
          `${entry.id}[${i}] ele: ${gotEle} vs ${expEle}`,
        );
      }
    }
  }
});

void test('single-activity GPX filenames and XML escaping strip illegal control chars', () => {
  assert.equal(singleActivityGPXFileName('a/b:c?*'), 'a-b-c--.gpx');
  assert.equal(singleActivityGPXFileName('   '), 'Activity.gpx');
  const gpx = activityGPXDocument({
    name: 'A\u0000B\u0001C',
    time: new Date('2026-11-01T08:00:00Z'),
    points: [[180, 46.5]],
  });
  assert.match(gpx, /<name>ABC<\/name>/);
  assert.match(gpx, /<trkpt lat="46.5" lon="-180"\/>/);
});

void test('export uses detailed geometry and falls back from absent or invalid detail', () => {
  const detail: [number, number][] = [
    [46, 8],
    [47, 9],
  ];
  const summary = polyline.encode([[45, 7]]);
  assert.deepEqual(
    activityGPXCoordinates({
      map_polyline: polyline.encode(detail),
      map_summary_polyline: summary,
    }),
    [
      [8, 46],
      [9, 47],
    ],
  );
  for (const map_polyline of [null, '', polyline.encode([[120, 8]])]) {
    assert.deepEqual(
      activityGPXCoordinates({ map_polyline, map_summary_polyline: summary }),
      [[7, 45]],
    );
  }
  assert.deepEqual(
    activityGPXCoordinates({ map_polyline: null, map_summary_polyline: null }),
    [],
  );
  assert.deepEqual(
    activityGPXCoordinates({
      map_polyline: polyline.encode([[120, 8]]),
      map_summary_polyline: null,
    }),
    [],
  );
});

void test('elevation is laid over the full route by distance travelled', () => {
  // Three points ~111 m apart along a meridian.
  const route: [number, number][] = [
    [8, 46],
    [8, 46.001],
    [8, 46.002],
  ];
  const points = routeWithElevation(route, {
    distance: [0, 100, 200, 300],
    altitude: [100, 110, 130, 100],
  });
  assert.deepEqual(
    points.map((point) => point[2]),
    [100, 120, 100],
  );
  assert.deepEqual(
    routeWithElevation(route, { distance: [0], altitude: [1] }),
    [
      [8, 46],
      [8, 46.001],
      [8, 46.002],
    ],
  );
  assert.deepEqual(routeWithElevation(route, null)[0], [8, 46]);
});

void test('the summary track is used when the activity has no route', () => {
  assert.deepEqual(
    routeWithElevation([], {
      latlng: [
        [46, 8],
        [47, 9],
      ],
      altitude: [500.04, 600],
    }),
    [
      [8, 46, 500],
      [9, 47, 600],
    ],
  );
  assert.deepEqual(routeWithElevation([], { altitude: [1] }), []);
});

void test('GPX documents escape text and include elevation', () => {
  const gpx = activityGPXDocument({
    name: 'Tom & "Jerry" <ride>',
    time: new Date('2026-11-01T08:00:00Z'),
    description: null,
    points: [
      [8, 46, 412.5],
      [8.5, 46.5],
    ],
  });
  assert.match(gpx, /<name>Tom &amp; &quot;Jerry&quot; &lt;ride&gt;<\/name>/);
  assert.match(gpx, /<trkpt lat="46" lon="8"><ele>412.5<\/ele><\/trkpt>/);
  assert.match(gpx, /<trkpt lat="46.5" lon="8.5"\/>/);
  assert.match(gpx, /<time>2026-11-01T08:00:00.000Z<\/time>/);
  assert.doesNotMatch(gpx, /<desc>/);
});

void test('archive file names are safe, dated and unique', () => {
  const day = new Date('2026-11-01T08:00:00Z');
  assert.deepEqual(
    activityGPXFileNames([
      { name: 'Morning Ride', start_date_local: day },
      { name: 'morning ride', start_date_local: day },
      { name: 'a/b:c', start_date_local: day },
      { name: '   ', start_date_local: day },
    ]),
    [
      '2026-11-01 Morning Ride.gpx',
      '2026-11-01 morning ride (2).gpx',
      '2026-11-01 a-b-c.gpx',
      '2026-11-01 Activity.gpx',
    ],
  );
});
