'use client';

import type { LineString } from 'geojson';
import React, { useEffect, useMemo, useState } from 'react';
import { Layer, Source, useMap } from 'react-map-gl/maplibre';

import { useActivityGeoJsonFromActivities } from '~/hooks/use-activities';
import type { Activity } from '~/lib/activity';
import {
  type HeatmapRoute,
  TILE_SIZE,
  firstLabelLayer,
  orderByCategory,
  projectRoutes,
} from '~/lib/route-heatmap';
import {
  type RouteHeatmapTiles,
  createRouteHeatmapTiles,
} from '~/lib/route-heatmap-tiles';
import { colorMap } from '~/settings/category';

const ROUTES = 'routeLayerBG';

/**
 * Experimental: the filtered routes as a heatmap, drawn in the browser as
 * raster tiles. Render it after the route layer, which it sits below. It also
 * stays below the base map's labels, unless overlays already cover those.
 */
export const RouteHeatmapLayer = React.memo(function RouteHeatmapLayer({
  activities,
  visibleIDs,
  hasOverlays,
}: {
  activities: Activity[];
  visibleIDs: ReadonlySet<number>;
  hasOverlays: boolean;
}) {
  const geoJson = useActivityGeoJsonFromActivities(activities);
  const routes = useMemo(() => {
    const visible: HeatmapRoute[] = [];
    for (const { geometry, properties } of geoJson.features) {
      if (!visibleIDs.has(properties?.id as number)) continue;
      const color =
        colorMap[properties?.sport_type as Activity['sport_type']] ?? '#000000';
      visible.push({
        color,
        coordinates: (geometry as LineString).coordinates,
      });
    }
    return projectRoutes(orderByCategory(visible));
  }, [geoJson, visibleIDs]);

  const [heatmap, setHeatmap] = useState<RouteHeatmapTiles | null>(null);
  useEffect(() => {
    const created = createRouteHeatmapTiles();
    setHeatmap(created);
    return () => created.dispose();
  }, []);

  const [tiles, setTiles] = useState<string[] | null>(null);
  useEffect(() => {
    if (heatmap) setTiles([heatmap.setRoutes(routes)]);
  }, [heatmap, routes]);

  const { current: map } = useMap();
  const [labels, setLabels] = useState<string>();
  useEffect(() => {
    if (!map) return;
    const update = () => {
      const layers = map
        .getMap()
        .getLayersOrder()
        .flatMap((id) => map.getLayer(id) ?? []);
      setLabels(firstLabelLayer(layers, ROUTES));
    };
    update();
    map.on('styledata', update);
    return () => {
      map.off('styledata', update);
    };
  }, [map]);

  if (!tiles) return null;
  return (
    <Source
      id="routeHeatmapSource"
      type="raster"
      tiles={tiles}
      tileSize={TILE_SIZE}
      maxzoom={18}
    >
      <Layer
        id="routeHeatmapLayer"
        type="raster"
        beforeId={hasOverlays ? ROUTES : (labels ?? ROUTES)}
        paint={{ 'raster-fade-duration': 0 }}
      />
    </Source>
  );
});
