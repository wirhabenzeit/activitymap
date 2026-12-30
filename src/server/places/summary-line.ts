import { decodeStrictPolyline } from '~/lib/polyline';

import type { MatcherPolicy } from './policy';
import {
  type PreparedTrack,
  prepareTrack,
  surfaceDistanceM,
} from './track-sections';

/** Longer straight pieces are taken for a gap in the recording. */
const MAX_PIECE_M = 2_000;

/**
 * Prepare a route known only by the provider's encoded summary line for
 * matching. That line keeps few points, and the matcher trusts only closely
 * spaced ones, so points are added along each straight piece. It has no
 * altitudes: peaks are judged by horizontal distance alone. Null when the
 * line cannot be read.
 */
export function prepareSummaryLine(
  line: string,
  policy: Readonly<MatcherPolicy>,
): PreparedTrack | null {
  const points = decodeStrictPolyline(line)?.map(([longitude, latitude]) => ({
    longitude,
    latitude,
  }));
  if (!points) return null;
  /** Latitude first, as in a recording. */
  const data: [number, number][] = [];
  for (const [index, point] of points.entries()) {
    const previous = points[index - 1];
    const length = previous ? surfaceDistanceM(previous, point) : 0;
    const steps =
      length <= MAX_PIECE_M
        ? Math.ceil(length / policy.maxInterpolationDistanceM)
        : 1;
    for (let step = 1; step < steps; step++)
      data.push([
        previous!.latitude +
          ((point.latitude - previous!.latitude) * step) / steps,
        previous!.longitude +
          ((point.longitude - previous!.longitude) * step) / steps,
      ]);
    data.push([point.latitude, point.longitude]);
  }
  return prepareTrack(
    {
      latlng: {
        type: 'latlng',
        data,
        resolution: 'high',
        original_size: data.length,
        series_type: 'distance',
      },
    },
    policy,
  );
}
