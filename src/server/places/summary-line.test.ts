import assert from 'node:assert/strict';
import test from 'node:test';

import polyline from '@mapbox/polyline';

import { SERVER_MATCHER_POLICY } from './matching-version';
import { prepareSummaryLine } from './summary-line';

const prepare = (points: [number, number][]) =>
  prepareSummaryLine(polyline.encode(points), SERVER_MATCHER_POLICY)!;

void test('points are added so that no piece is longer than the matcher trusts', () => {
  const track = prepare([
    [47, 8],
    [47.01, 8],
    [47.01, 8.0001],
  ]);
  assert.equal(track.partial, false);
  assert.equal(track.sections.length, 1);
  const { samples } = track.sections[0]!;
  assert(samples.length > 11);
  for (const [index, sample] of samples.entries())
    assert(
      sample.sectionDistanceM - (samples[index - 1]?.sectionDistanceM ?? 0) <=
        SERVER_MATCHER_POLICY.maxInterpolationDistanceM,
    );
  assert.deepEqual(samples[0]!.point, { latitude: 47, longitude: 8 });
  assert.deepEqual(samples.at(-1)!.point, {
    latitude: 47.01,
    longitude: 8.0001,
  });
});

void test('a long straight piece is a gap, not a route', () => {
  const track = prepare([
    [47, 8],
    [47.001, 8],
    [47.1, 8],
    [47.101, 8],
  ]);
  assert.equal(track.sections.length, 2);
  assert.equal(track.partial, false);
});

void test('a line that cannot be read is no track', () => {
  assert.equal(prepareSummaryLine('???', SERVER_MATCHER_POLICY), null);
});
