import { type Feature, type Geometry } from 'geojson';

import type { Activity } from '~/lib/activity';
import { routeCoordinates } from '~/lib/route-framing';

export const createFeature = (act: Activity): Feature<Geometry> => ({
  type: 'Feature',
  id: act.id,
  geometry: {
    type: 'LineString',
    coordinates: routeCoordinates(act),
  },
  properties: {
    id: act.id,
    sport_type: act.sport_type,
  },
  bbox:
    act.map_bbox?.length === 4
      ? (act.map_bbox as [number, number, number, number])
      : undefined,
});
