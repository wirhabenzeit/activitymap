import assert from 'node:assert/strict';
import test from 'node:test';

import mapCatalog from '../../shared/map-catalog.json';
import topoLight from '../../shared/map-styles/generated/mapboxTopolight.json';
import { mapCreditInsets } from './map-credits';

const box = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});

void test('credits move beside the results panel, or above it without room', () => {
  const none = { right: 0, bottom: 0 };
  assert.deepEqual(mapCreditInsets(box(0, 0, 1200, 760), null), none);
  assert.deepEqual(mapCreditInsets(box(0, 0, 390, 700), box(0, 0, 0, 0)), none);
  // Desktop: the panel leaves 412 px free on its left.
  assert.deepEqual(
    mapCreditInsets(box(0, 100, 1200, 860), box(412, 400, 1180, 840)),
    { right: 788, bottom: 0 },
  );
  // Phone: the panel spans the map.
  assert.deepEqual(
    mapCreditInsets(box(0, 100, 390, 800), box(8, 500, 382, 792)),
    { right: 0, bottom: 300 },
  );
});

void test('raster sources name their data owners', () => {
  const { baseMaps, rasterOverlays } = mapCatalog;
  for (const [id, source] of [
    ...Object.entries(baseMaps).filter(([, { type }]) => type === 'raster'),
    ...Object.entries(rasterOverlays),
  ])
    assert('attribution' in source && source.attribution, `${id} has a credit`);
  // swisstopo only serves these; its layer metadata credits FEDRO + cantons.
  for (const id of ['veloland', 'wanderland'] as const)
    assert.match(rasterOverlays[id].attribution, /FEDRO \+ cantons/);
  assert.match(baseMaps.norgeskart.attribution, /kartverket\.no.*CC BY 4\.0/);
});

void test('Topo Light in 3D credits Mapterhorn once', async () => {
  // MapLibre drops a credit only when another one contains the same text.
  const { MAPTERHORN_CREDIT } = await import('./map-credits');
  assert.equal(
    topoLight.sources['activitymap-dem'].attribution,
    MAPTERHORN_CREDIT,
  );
});
