import type { LineLayerSpecification } from 'maplibre-gl';

import catalog from '../../shared/map-catalog.json';
import skiRoutesConfig from '../../shared/ski-routes.json';

/** Shared Skitourenguru release configuration, consumed by the web native overlay. */
export const skiRoutes = skiRoutesConfig;

type SkiRouteKind = 'ski' | 'foot' | 'caution';

export const SKI_ROUTE_COLOR = '#7c3aed';
export const SKI_ROUTE_CASING_COLOR = '#f8fafc';
export const SKI_ROUTE_DEFAULT_OVERLAY_ID = 'skitourenguru';

export const ACTIVITY_ROUTE_LAYER_IDS: readonly string[] = [
  'routeLayerBG',
  'routeLayerBGsel',
  'routeLayerMIDsel',
  'routeLayerHigh',
  'routeLayerHighHalo',
  'routeLayerHighFG',
];

const ACTIVITY_ROUTE_LAYER_ID_SET: ReadonlySet<string> = new Set(
  ACTIVITY_ROUTE_LAYER_IDS,
);

const SKI_ROUTE_KINDS: readonly {
  kind: SkiRouteKind;
  dasharray?: readonly number[];
  cap: 'round' | 'butt';
}[] = [
  { kind: 'ski', cap: 'round' },
  { kind: 'foot', dasharray: [0, 2], cap: 'round' },
  { kind: 'caution', dasharray: [2, 2], cap: 'butt' },
];

export const skiRouteSourceId = (overlayId: string, region: string): string =>
  `${overlayId}-${region}-source`;

export const skiRouteSourceUrl = (region: string): string =>
  `${skiRoutes.origin}/ski-${region}-${skiRoutes.release}.json`;

export const skiRouteLayerId = (
  overlayId: string,
  region: string,
  kind: SkiRouteKind,
  casing = false,
): string => `${overlayId}-${region}-${kind}${casing ? '-casing' : ''}`;

export const skiRouteLayerDefinitions = (
  overlayId = SKI_ROUTE_DEFAULT_OVERLAY_ID,
  regions: readonly string[] = skiRoutes.regions,
) =>
  regions.flatMap((region) =>
    [true, false].flatMap((casing) =>
      SKI_ROUTE_KINDS.map(
        ({ kind, cap, dasharray }) =>
          ({
            id: skiRouteLayerId(overlayId, region, kind, casing),
            source: skiRouteSourceId(overlayId, region),
            'source-layer': skiRoutes.layer,
            type: 'line',
            filter: ['==', ['get', 'kind'], kind],
            minzoom: skiRoutes.minZoom,
            layout: { 'line-join': 'round', 'line-cap': cap },
            paint: {
              'line-color': casing ? SKI_ROUTE_CASING_COLOR : SKI_ROUTE_COLOR,
              'line-opacity': casing ? 0.8 : 1,
              'line-width': [
                'interpolate',
                ['linear'],
                ['zoom'],
                skiRoutes.minZoom,
                casing ? 2.5 : 1.5,
                skiRoutes.maxZoom,
                casing ? 4.2 : 3,
              ],
              // Dash lengths scale with line width, so a dashed casing would drift
              // out of step with its line. Keep the casing solid, as on iOS.
              ...(dasharray && !casing
                ? { 'line-dasharray': [...dasharray] }
                : {}),
            },
          }) satisfies LineLayerSpecification,
      ),
    ),
  );

export const skiRouteRegionDefinitions = (
  overlayId = SKI_ROUTE_DEFAULT_OVERLAY_ID,
) =>
  skiRoutes.regions.map((region) => ({
    region,
    sourceId: skiRouteSourceId(overlayId, region),
    url: skiRouteSourceUrl(region),
    layers: skiRouteLayerDefinitions(overlayId, [region]),
  }));

// Reading the order avoids serializing the activity GeoJSON on every style change.
// Move only the app's overlays. A basemap may have its own raster layers.
export function syncSkiRouteOverlayOrder(
  map: {
    getLayersOrder(): string[];
    moveLayer(id: string, beforeId?: string): unknown;
  },
  layerIds: readonly string[],
) {
  const order = map.getLayersOrder();
  const present = new Set(order);
  if (!layerIds.every((id) => present.has(id))) return;
  const anchor = order.find((id) => ACTIVITY_ROUTE_LAYER_ID_SET.has(id));
  const end = anchor ? order.indexOf(anchor) : order.length;
  const lateRasters = order
    .slice(end)
    .filter((id) => Object.hasOwn(catalog.rasterOverlays, id));
  if (
    lateRasters.length === 0 &&
    layerIds.every((id, i) => order[end - layerIds.length + i] === id)
  )
    return;
  for (const id of lateRasters) map.moveLayer(id, anchor);
  for (const id of layerIds) map.moveLayer(id, anchor);
}
