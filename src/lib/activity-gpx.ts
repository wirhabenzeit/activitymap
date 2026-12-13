import polyline from '@mapbox/polyline';

import type { StreamMetadata } from '~/contracts/v1/activity-streams';

import type { Activity } from './activity';
import {
  COMPACT_SUMMARY_CODEC,
  decodeStreamSummary,
} from './streams/compact-summary';
import {
  type CachedStreamSummary,
  canReuseCachedStreamSummary,
} from './streams/summary-cache-record';

const isValidCoordinate = (lat: number, lon: number) =>
  Number.isFinite(lat) &&
  Number.isFinite(lon) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lon) <= 180;

function decodeValidPolyline(
  encoded: string | null | undefined,
): [number, number][] | null {
  if (!encoded) return null;
  try {
    const coordinates = polyline.decode(encoded);
    if (
      coordinates.length &&
      coordinates.every(([lat, lon]) => isValidCoordinate(lat, lon))
    )
      return coordinates.map(([lat, lon]) => [lon, lat]);
  } catch {
    /* Try the other cached representation. */
  }
  return null;
}

/** Prefer the detailed cache, falling back when it is absent or unusable. */
export function activityGPXCoordinates(
  activity: Pick<Activity, 'map_polyline' | 'map_summary_polyline'>,
): [number, number][] {
  return (
    decodeValidPolyline(activity.map_polyline) ??
    decodeValidPolyline(activity.map_summary_polyline) ??
    []
  );
}

export type SingleActivityGPXSource =
  'sampled_elevation' | 'detailed' | 'summary' | 'none';

export type SingleActivityGPXResolution = {
  points: GPXPoint[];
  source: SingleActivityGPXSource;
  hasElevation: boolean;
};

/**
 * Decode paired GPS/altitude points from a current locally cached stream
 * summary. Returns null unless both series are present, non-empty, equal
 * length, finite, and within valid geographic bounds.
 */
export function sampledGPXPoints(
  record: CachedStreamSummary | null | undefined,
  activityId: string | number,
  observedMetadata?: StreamMetadata,
): GPXPoint[] | null {
  if (!record) return null;
  if (record.data.activity_id !== String(activityId)) return null;
  if (!canReuseCachedStreamSummary(record, observedMetadata)) return null;
  const compact = record.data.summary;
  if (
    compact?.codec !== COMPACT_SUMMARY_CODEC ||
    compact.algorithm_version !== 1 ||
    compact.basis === null ||
    compact.count <= 0 ||
    compact.latlng === undefined ||
    compact.altitude === undefined
  )
    return null;
  try {
    const summary = decodeStreamSummary(compact);
    const coordinates = summary.latlng;
    const altitude = summary.altitude;
    if (
      !coordinates?.length ||
      altitude?.length !== coordinates.length ||
      !altitude.every(Number.isFinite) ||
      !coordinates.every(([lat, lon]) => isValidCoordinate(lat, lon))
    )
      return null;
    return coordinates.map(([lat, lon], index) => [
      lon,
      lat,
      round(altitude[index]!, 1),
    ]);
  } catch {
    return null;
  }
}

/**
 * Resolve a single-activity GPX track using the cross-platform precedence:
 * 1. Current locally cached sampled track with paired GPS + elevation
 * 2. Detailed polyline (route only)
 * 3. Summary polyline (route only)
 * 4. Unavailable
 */
export function resolveSingleActivityGPX(
  activity: Pick<Activity, 'id' | 'map_polyline' | 'map_summary_polyline'> & {
    streamsMetadata?: StreamMetadata;
  },
  cachedSummary: CachedStreamSummary | null | undefined,
  observedMetadata: StreamMetadata | undefined = activity.streamsMetadata,
): SingleActivityGPXResolution {
  const sampled = sampledGPXPoints(
    cachedSummary,
    activity.id,
    observedMetadata,
  );
  if (sampled) {
    return {
      points: sampled,
      source: 'sampled_elevation',
      hasElevation: true,
    };
  }
  const detailed = decodeValidPolyline(activity.map_polyline);
  if (detailed) {
    return {
      points: detailed.map(([lon, lat]) => [lon, lat]),
      source: 'detailed',
      hasElevation: false,
    };
  }
  const summary = decodeValidPolyline(activity.map_summary_polyline);
  if (summary) {
    return {
      points: summary.map(([lon, lat]) => [lon, lat]),
      source: 'summary',
      hasElevation: false,
    };
  }
  return { points: [], source: 'none', hasElevation: false };
}

export type GPXPoint = [lon: number, lat: number, elevation?: number];

type ElevationSummary = {
  distance?: number[];
  altitude?: number[];
  latlng?: [number, number][];
};

const EARTH_RADIUS_M = 6_371_000;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

function haversine(
  [lon1, lat1]: [number, number],
  [lon2, lat2]: [number, number],
) {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

const round = (value: number, digits: number) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * Attaches elevation to a route. The stored stream summary has only a few
 * hundred samples, so its altitude is laid over the full-resolution route by
 * relative distance travelled instead of replacing the route with it. A route
 * the summary cannot be aligned to is returned without elevation.
 */
export function routeWithElevation(
  coordinates: [number, number][],
  summary: ElevationSummary | null | undefined,
): GPXPoint[] {
  const distance = summary?.distance;
  const altitude = summary?.altitude;
  const usable =
    !!distance &&
    !!altitude &&
    distance.length === altitude.length &&
    altitude.every(Number.isFinite) &&
    distance.length >= 2 &&
    distance.every(
      (value, index) => index === 0 || value >= distance[index - 1]!,
    ) &&
    distance[distance.length - 1]! > distance[0]!;

  if (!coordinates.length) {
    // No stored route (e.g. a trimmed card): fall back to the summary's own track.
    const track = summary?.latlng;
    return track && altitude?.length === track.length
      ? track.map(([lat, lon], index) => [lon, lat, round(altitude[index]!, 1)])
      : [];
  }
  if (!usable) return coordinates.map(([lon, lat]) => [lon, lat]);

  const cumulative = [0];
  for (let index = 1; index < coordinates.length; index++)
    cumulative.push(
      cumulative[index - 1]! +
        haversine(coordinates[index - 1]!, coordinates[index]!),
    );
  const total = cumulative[cumulative.length - 1]!;
  if (!(total > 0)) return coordinates.map(([lon, lat]) => [lon, lat]);

  const start = distance[0]!;
  const span = distance[distance.length - 1]! - start;
  let segment = 0;
  return coordinates.map(([lon, lat], index) => {
    const target = start + (cumulative[index]! / total) * span;
    while (segment < distance.length - 2 && distance[segment + 1]! < target)
      segment++;
    const from = distance[segment]!;
    const width = distance[segment + 1]! - from;
    const ratio =
      width > 0 ? Math.min(1, Math.max(0, (target - from) / width)) : 0;
    const elevation =
      altitude[segment]! +
      ratio * (altitude[segment + 1]! - altitude[segment]!);
    return [lon, lat, round(elevation, 1)];
  });
}

const escapeXml = (value: string) =>
  // XML 1.0 forbids most control characters even when entity-escaped.
  [...value]
    .filter((char) => {
      const code = char.codePointAt(0)!;
      return (
        code === 0x09 ||
        code === 0x0a ||
        code === 0x0d ||
        (code >= 0x20 && code <= 0xd7ff) ||
        (code >= 0xe000 && code <= 0xfffd) ||
        (code >= 0x10000 && code <= 0x10ffff)
      );
    })
    .join('')
    .replace(/[<>&"']/g, (char) => {
      switch (char) {
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '&':
          return '&amp;';
        case '"':
          return '&quot;';
        default:
          return '&apos;';
      }
    });

/** A GPX 1.1 document with one track segment; `<ele>` is written when known. */
export function activityGPXDocument(options: {
  name: string;
  time: Date;
  description?: string | null;
  points: readonly GPXPoint[];
}): string {
  const name = escapeXml(options.name);
  const description = options.description
    ? `<desc>${escapeXml(options.description)}</desc>`
    : '';
  const points = options.points
    .map(([lon, lat, elevation]) => {
      const normalizedLon = round(lon, 6) === 180 ? -180 : round(lon, 6);
      const position = `lat="${round(lat, 6)}" lon="${normalizedLon}"`;
      return elevation === undefined
        ? `<trkpt ${position}/>`
        : `<trkpt ${position}><ele>${round(elevation, 1)}</ele></trkpt>`;
    })
    .join('\n      ');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="ActivityMap" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${name}</name>
    ${description}
    <time>${options.time.toISOString()}</time>
  </metadata>
  <trk>
    <name>${name}</name>
    <trkseg>
      ${points}
    </trkseg>
  </trk>
</gpx>
`;
}

/** Filesystem-safe `.gpx` name for single-activity downloads. */
export function singleActivityGPXFileName(name: string): string {
  const label = String(name)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
    .trim();
  return `${label || 'Activity'}.gpx`;
}

/** Unique, filesystem-safe `.gpx` names that sort by date inside the archive. */
export function activityGPXFileNames(
  activities: readonly { name: string; start_date_local: Date }[],
): string[] {
  const used = new Set<string>();
  return activities.map((activity) => {
    const date = activity.start_date_local.toISOString().slice(0, 10);
    const label = String(activity.name)
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100)
      .trim();
    const base = `${date} ${label || 'Activity'}`;
    let candidate = `${base}.gpx`;
    for (let copy = 2; used.has(candidate.toLowerCase()); copy++)
      candidate = `${base} (${copy}).gpx`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}
