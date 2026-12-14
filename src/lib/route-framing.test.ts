import assert from 'node:assert/strict';
import test from 'node:test';

import polyline from '@mapbox/polyline';

import {
  canFrameRoute,
  routeBounds,
  routeCoordinates,
  routeFitPadding,
  routeFitTarget,
} from './route-framing';

void test('date-line routes use the short arc regardless of coordinate order', () => {
  const points = [
    [179.8, -17],
    [-179.7, -16.8],
    [179.9, -16.9],
  ];
  const bounds = routeBounds(points)!;
  assert.ok(bounds[1][0] - bounds[0][0] < 0.501);
  assert.deepEqual(routeBounds([...points].reverse()), bounds);
  assert.ok(bounds[0][1] < -17 && bounds[1][1] > -16.8);
});

void test('empty/invalid geometry has no fit, while points have a finite extent', () => {
  assert.equal(routeBounds([]), null);
  assert.equal(
    routeBounds([
      [NaN, 5],
      [8, 91],
      [181, 0],
    ]),
    null,
  );
  const point = routeBounds([[8, 46]])!;
  assert.ok(point.flat().every(Number.isFinite));
  assert.ok(point[0][0] < 8 && point[1][0] > 8);
  assert.ok(point[0][1] < 46 && point[1][1] > 46);
});

void test('framing prefers summary geometry and falls back to valid detailed geometry', () => {
  assert.deepEqual(
    routeCoordinates({
      map_summary_polyline: polyline.encode([
        [46, 8],
        [47, 9],
      ]),
      map_polyline: polyline.encode([[1, 2]]),
    }),
    [
      [8, 46],
      [9, 47],
    ],
  );
  assert.deepEqual(
    routeCoordinates({
      map_summary_polyline: polyline.encode([[91, 8]]),
      map_polyline: polyline.encode([
        [46, 8],
        [47, 9],
      ]),
    }),
    [
      [8, 46],
      [9, 47],
    ],
  );
  assert.deepEqual(
    routeCoordinates({
      map_summary_polyline: polyline.encode([[46, 8]]),
      map_polyline: polyline.encode([
        [46, 8],
        [47, 9],
      ]),
    }),
    [
      [8, 46],
      [9, 47],
    ],
  );
  assert.deepEqual(
    routeCoordinates({
      map_summary_polyline: '???',
      map_polyline: polyline.encode([
        [46, 8],
        [47, 9],
      ]),
    }),
    [
      [8, 46],
      [9, 47],
    ],
  );
  assert.deepEqual(
    routeCoordinates({ map_summary_polyline: '???', map_polyline: null }),
    [],
  );
  assert.deepEqual(
    routeCoordinates({ map_summary_polyline: null, map_polyline: null }),
    [],
  );
});

void test('measured phone panel and text scaling reserve the visible area', () => {
  const map = { left: 72, top: 84, right: 375, bottom: 667 };
  const panel = { left: 84, top: 316, right: 363, bottom: 655 };
  const padding = routeFitPadding(map, panel)!;
  assert.ok(map.bottom - padding.bottom < panel.top);
  assert.ok(map.bottom - map.top - padding.top - padding.bottom >= 80);
});

void test('a tall side panel leaves a usable rectangle to its left', () => {
  const map = { left: 320, top: 56, right: 1500, bottom: 900 };
  const panel = { left: 1100, top: 80, right: 1480, bottom: 880 };
  const padding = routeFitPadding(map, panel)!;
  assert.ok(map.right - padding.right < panel.left);
  assert.equal(
    routeFitPadding({ left: 0, top: 0, right: 100, bottom: 100 }),
    null,
  );
  assert.equal(routeFitPadding(map, { ...map }), null);
});

void test('a larger but unusably narrow strip does not hide a valid fit', () => {
  const map = { left: 0, top: 0, right: 400, bottom: 1200 };
  const panel = { left: 120, top: 150, right: 400, bottom: 1200 };
  const padding = routeFitPadding(map, panel)!;
  assert.ok(padding);
  assert.equal(padding.bottom, 1074);
  assert.equal(padding.right, 64);
});

void test('a short landscape recipient map fits above its scrollable card', () => {
  const map = { left: 0, top: 0, right: 844, bottom: 390 };
  const card = { left: 38, top: 156, right: 806, bottom: 370 };
  const padding = routeFitPadding(map, card)!;
  assert.ok(padding);
  assert.ok(map.bottom - padding.bottom < card.top);
  assert.ok(map.bottom - padding.top - padding.bottom >= 80);
});

void test('fit targets the active highlighted route before the whole selection', () => {
  assert.deepEqual(routeFitTarget([1, 2, 3]), {
    activityIDs: [1, 2, 3],
    label: 'Fit selection',
  });
  assert.deepEqual(routeFitTarget([1, 2, 3], { activeID: 2 }), {
    activityIDs: [2],
    label: 'Fit route',
  });
  assert.deepEqual(routeFitTarget([1, 2, 3], { detailID: 3, activeID: 2 }), {
    activityIDs: [3],
    label: 'Fit route',
  });
  // Hidden or stale IDs do not remove the fallback to the visible selection.
  assert.deepEqual(routeFitTarget([1, 2, 3], { detailID: 9, activeID: 8 }), {
    activityIDs: [1, 2, 3],
    label: 'Fit selection',
  });
  // An invalid detail falls through to the still-valid active route.
  assert.deepEqual(routeFitTarget([1, 2, 3], { detailID: 9, activeID: 2 }), {
    activityIDs: [2],
    label: 'Fit route',
  });
});

void test('route availability requires at least two valid vertices (#196 C11)', () => {
  assert.equal(canFrameRoute([]), false);
  assert.equal(
    canFrameRoute([
      [NaN, 5],
      [8, 91],
      [181, 0],
    ]),
    false,
  );
  assert.equal(canFrameRoute([[8, 46]]), false);
  assert.equal(
    canFrameRoute([
      [8, 91],
      [8, 46],
    ]),
    false,
  );
  assert.equal(
    canFrameRoute([
      [8, 46],
      [9, 47],
    ]),
    true,
  );
});
