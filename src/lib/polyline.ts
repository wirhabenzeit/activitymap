/** Geographic bounds check matching CoreLocation's CLLocationCoordinate2DIsValid. */
export function isValidCoordinate(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  );
}

/**
 * Strict Google encoded polyline (precision 5) decoder returning GeoJSON
 * `[lon, lat]` pairs. Mirrors native `Polyline.decode` by rejecting non-ASCII
 * or out-of-range characters, unterminated varints, truncated coordinate pairs
 * (e.g. `"???"`), empty strings, and out-of-bounds coordinates.
 */
export function decodeStrictPolyline(
  encoded: string | null | undefined,
): [number, number][] | null {
  if (!encoded) return null;
  let index = 0;

  const nextComponent = (): number | null => {
    let unsigned = 0;
    let multiplier = 1;
    // At most 6 5-bit groups for a coordinate delta within +/-360 degrees.
    for (let group = 0; group < 6; group++) {
      if (index >= encoded.length) return null;
      const code = encoded.charCodeAt(index++);
      if (code < 63 || code > 126) return null;
      const value = code - 63;
      unsigned += (value & 31) * multiplier;
      if (value < 32) {
        return unsigned % 2 === 0 ? unsigned / 2 : -(unsigned + 1) / 2;
      }
      multiplier *= 32;
    }
    return null;
  };

  let lat = 0;
  let lon = 0;
  const coordinates: [number, number][] = [];
  while (index < encoded.length) {
    const dLat = nextComponent();
    if (dLat === null) return null;
    const dLon = nextComponent();
    if (dLon === null) return null;
    lat += dLat;
    lon += dLon;
    const latitude = lat / 1e5;
    const longitude = lon / 1e5;
    if (!isValidCoordinate(latitude, longitude)) return null;
    coordinates.push([longitude, latitude]);
  }
  return coordinates.length > 0 ? coordinates : null;
}
