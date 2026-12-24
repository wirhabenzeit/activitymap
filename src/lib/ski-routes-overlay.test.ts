import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ACTIVITY_ROUTE_LAYER_IDS,
  SKI_ROUTE_CASING_COLOR,
  SKI_ROUTE_COLOR,
  SKI_ROUTE_DEFAULT_OVERLAY_ID,
  skiRouteLayerDefinitions,
  skiRouteLayerId,
  skiRouteRegionDefinitions,
  skiRoutes,
  syncSkiRouteOverlayOrder,
} from './ski-routes-overlay';

void test('each configured region uses the versioned TileJSON URL', () => {
  const regions = skiRouteRegionDefinitions();
  assert.deepEqual(
    regions.map((region) => region.region),
    skiRoutes.regions,
  );
  assert.deepEqual(
    regions.map((region) => region.url),
    skiRoutes.regions.map(
      (region) => `${skiRoutes.origin}/ski-${region}-${skiRoutes.release}.json`,
    ),
  );
  assert.deepEqual(
    regions.map((region) => region.sourceId),
    skiRoutes.regions.map(
      (region) => `${SKI_ROUTE_DEFAULT_OVERLAY_ID}-${region}-source`,
    ),
  );
});

void test('ski route layers style each kind, casing and zoom range', () => {
  const layers = skiRouteLayerDefinitions();
  assert.equal(layers.length, skiRoutes.regions.length * 6);
  const region = skiRoutes.regions[0]!;
  const ski = layers.find(
    (layer) =>
      layer.id === skiRouteLayerId(SKI_ROUTE_DEFAULT_OVERLAY_ID, region, 'ski'),
  )!;
  const skiCasing = layers.find(
    (layer) =>
      layer.id ===
      skiRouteLayerId(SKI_ROUTE_DEFAULT_OVERLAY_ID, region, 'ski', true),
  )!;
  const foot = layers.find(
    (layer) =>
      layer.id ===
      skiRouteLayerId(SKI_ROUTE_DEFAULT_OVERLAY_ID, region, 'foot'),
  )!;
  const caution = layers.find(
    (layer) =>
      layer.id ===
      skiRouteLayerId(SKI_ROUTE_DEFAULT_OVERLAY_ID, region, 'caution'),
  )!;

  for (const layer of [ski, skiCasing, foot, caution]) {
    assert.equal(layer['source-layer'], skiRoutes.layer);
    assert.equal(layer.minzoom, skiRoutes.minZoom);
    assert.equal(layer.type, 'line');
  }
  assert.equal(ski.paint['line-color'], SKI_ROUTE_COLOR);
  assert.equal(ski.paint['line-dasharray'], undefined);
  assert.deepEqual(ski.paint['line-width'], [
    'interpolate',
    ['linear'],
    ['zoom'],
    skiRoutes.minZoom,
    1.5,
    skiRoutes.maxZoom,
    3,
  ]);
  assert.deepEqual(ski.filter, ['==', ['get', 'kind'], 'ski']);

  assert.equal(foot.paint['line-color'], SKI_ROUTE_COLOR);
  assert.deepEqual(foot.paint['line-dasharray'], [0, 2]);
  assert.equal(foot.layout['line-cap'], 'round');
  assert.deepEqual(foot.filter, ['==', ['get', 'kind'], 'foot']);

  assert.equal(caution.paint['line-color'], SKI_ROUTE_COLOR);
  assert.deepEqual(caution.paint['line-dasharray'], [2, 2]);
  assert.deepEqual(caution.filter, ['==', ['get', 'kind'], 'caution']);

  for (const kind of ['ski', 'foot', 'caution'] as const) {
    const casing = layers.find(
      (layer) =>
        layer.id ===
        skiRouteLayerId(SKI_ROUTE_DEFAULT_OVERLAY_ID, region, kind, true),
    )!;
    assert.equal(casing.paint['line-dasharray'], undefined, kind);
  }
  assert.equal(skiCasing.paint['line-color'], SKI_ROUTE_CASING_COLOR);
  assert.equal(skiCasing.paint['line-opacity'], 0.8);
  assert.deepEqual(skiCasing.paint['line-width'], [
    'interpolate',
    ['linear'],
    ['zoom'],
    skiRoutes.minZoom,
    2.5,
    skiRoutes.maxZoom,
    4.2,
  ]);
});

type FakeLayer = { id: string; type: string };

const createFakeMap = (initialLayers: FakeLayer[]) => {
  const layers = initialLayers.map((layer) => ({ ...layer }));
  const moves: Array<[string, string | undefined]> = [];
  const map = {
    getLayersOrder: () => layers.map((layer) => layer.id),
    moveLayer: (id: string, beforeId?: string) => {
      moves.push([id, beforeId]);
      const index = layers.findIndex((layer) => layer.id === id);
      if (index < 0) throw new Error(`Missing layer ${id}`);
      const [layer] = layers.splice(index, 1);
      if (beforeId === undefined) {
        layers.push(layer!);
      } else {
        const beforeIndex = layers.findIndex((item) => item.id === beforeId);
        if (beforeIndex < 0) throw new Error(`Missing beforeId ${beforeId}`);
        layers.splice(beforeIndex, 0, layer!);
      }
      return map;
    },
  };
  return {
    map,
    moves,
    layerIds: () => layers.map((layer) => layer.id),
  };
};

void test('ski routes stay above rasters and below activity routes after toggles', () => {
  const layerIds = skiRouteLayerDefinitions().map((layer) => layer.id);
  const {
    map,
    moves,
    layerIds: current,
  } = createFakeMap([
    { id: 'baseMap', type: 'raster' },
    { id: 'routeLayerBG', type: 'line' },
    { id: 'swisstopoSlope', type: 'raster' },
    { id: 'routeLayerHigh', type: 'line' },
    ...layerIds.map((id) => ({ id, type: 'line' })),
    { id: 'matched-places-points', type: 'symbol' },
  ]);

  syncSkiRouteOverlayOrder(map, layerIds);
  assert.deepEqual(current(), [
    'baseMap',
    'swisstopoSlope',
    ...layerIds,
    ...ACTIVITY_ROUTE_LAYER_IDS.filter((id) =>
      ['routeLayerBG', 'routeLayerHigh'].includes(id),
    ),
    'matched-places-points',
  ]);
  assert(
    moves.length > 0 && moves.every(([, beforeId]) => beforeId !== undefined),
  );

  const moved = moves.length;
  syncSkiRouteOverlayOrder(map, layerIds);
  assert.equal(moves.length, moved, 'already ordered layers do not move again');
});

void test('ski routes append safely when activity route layers are unavailable', () => {
  const layerIds = skiRouteLayerDefinitions().map((layer) => layer.id);
  const {
    map,
    moves,
    layerIds: current,
  } = createFakeMap([
    { id: 'baseMap', type: 'raster' },
    { id: 'swisstopoSlope', type: 'raster' },
    ...layerIds
      .slice()
      .reverse()
      .map((id) => ({ id, type: 'line' })),
  ]);

  syncSkiRouteOverlayOrder(map, layerIds);
  assert.deepEqual(current(), ['baseMap', 'swisstopoSlope', ...layerIds]);
  assert(moves.every(([, beforeId]) => beforeId === undefined));
});
