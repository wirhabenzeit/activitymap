'use client';

import { useEffect, useMemo } from 'react';
import { Layer, Source, useMap } from 'react-map-gl/maplibre';

import {
  SKI_ROUTE_DEFAULT_OVERLAY_ID,
  skiRouteRegionDefinitions,
  syncSkiRouteOverlayOrder,
} from '~/lib/ski-routes-overlay';

export type SkitourenguruOverlayProps = {
  id?: string;
};

/**
 * Passive vector tile overlay for the configured Skitourenguru regions.
 * TileJSON supplies bounds, attribution and zooms; the layers intentionally
 * stay out of interactive layer IDs and click handlers so activity selection
 * remains exclusive to the user's own routes.
 */
export function SkitourenguruOverlay({
  id = SKI_ROUTE_DEFAULT_OVERLAY_ID,
}: SkitourenguruOverlayProps) {
  const { current: map } = useMap();
  const regions = useMemo(() => skiRouteRegionDefinitions(id), [id]);
  const layerIds = useMemo(
    () => regions.flatMap((region) => region.layers.map((layer) => layer.id)),
    [regions],
  );

  useEffect(() => {
    if (!map) return;
    const raw = map.getMap();
    const sync = () => syncSkiRouteOverlayOrder(raw, layerIds);
    sync();
    raw.on('styledata', sync);
    raw.on('style.load', sync);
    raw.on('idle', sync);
    return () => {
      raw.off('styledata', sync);
      raw.off('style.load', sync);
      raw.off('idle', sync);
    };
  }, [map, layerIds]);

  return (
    <>
      {regions.map(({ sourceId, url, layers }) => (
        <Source key={sourceId} id={sourceId} type="vector" url={url}>
          {layers.map((layer) => (
            <Layer key={layer.id} {...layer} />
          ))}
        </Source>
      ))}
    </>
  );
}

export default SkitourenguruOverlay;
