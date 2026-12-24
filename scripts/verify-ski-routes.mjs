// Opt-in live smoke test. The map uses an empty style and no activity data.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { chromium } from 'playwright-core';

import config from '../shared/ski-routes.json' with { type: 'json' };
import { maplibreFixtureWorker } from './lib/maplibre-fixture-worker.mjs';

const require = createRequire(import.meta.url);
const { build } = require(
  require.resolve('esbuild', {
    paths: [dirname(require.resolve('tsx/package.json'))],
  }),
);
const root = join(import.meta.dirname, '..');
const temp = await mkdtemp(join(tmpdir(), 'ski-overlay-'));
const script = join(temp, 'fixture.js');
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : undefined),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  await build({
    bundle: true,
    format: 'iife',
    inject: [await maplibreFixtureWorker(temp)],
    platform: 'browser',
    jsx: 'automatic',
    outfile: script,
    alias: { '~': join(root, 'src') },
    define: { 'process.env.NODE_ENV': '"production"' },
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import Map, { Source, Layer } from 'react-map-gl/maplibre';
      import Overlay from '~/components/map/skitourenguru-overlay';

      const style = { version:8, sources:{}, layers:[{id:'base',type:'background'}] };
      const empty = {type:'FeatureCollection', features:[]};
      function App() {
        const [enabled, toggle] = useState(false);
        const [base, update] = useState(style);
        window.swap = () => update({...style, layers:[{id:'replacement', type:'background'}]});
        window.toggle = toggle;
        return <Map style={{width:390,height:844}} mapStyle={base}
          initialViewState={{longitude:9.84,latitude:46.8,zoom:8}}
          onError={e=>console.error(e.error.message)} onLoad={e=>window.map=e.target}>
          {enabled && <Overlay/>}
          <Source id="routeSource" type="geojson" data={empty}>
            <Layer id="routeLayerBG" type="line"/>
          </Source>
        </Map>;
      }
      createRoot(document.getElementById('app')).render(<App/>);
    `,
    },
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const requests = [],
    errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('request', (request) => {
    if (request.url().startsWith(config.origin)) requests.push(request.url());
  });
  await page.setContent('<div id="app"></div>');
  await page.addScriptTag({ path: script });
  await page.waitForFunction(() => window.map?.loaded());
  assert.equal(requests.length, 0);
  await page.evaluate(() => window.toggle(true));
  await page.waitForFunction(
    (count) =>
      Object.values(window.map.getStyle().sources).filter(
        (source) => source.type === 'vector',
      ).length === count && window.map.loaded(),
    config.regions.length,
  );
  assert.ok(!requests.some((url) => url.endsWith('.mvt')));
  for (const center of [
    [9.84, 46.8],
    [11.4, 47.26],
    [6.87, 45.92],
    [-0.004, 42.87],
  ]) {
    await page.evaluate((center) => {
      window.map.jumpTo({ center, zoom: 11 });
    }, center);
    await page.waitForFunction(
      (layer) =>
        window.map.loaded() &&
        window.map.queryRenderedFeatures().some((f) => f.sourceLayer === layer),
      config.layer,
    );
  }
  // At a close zoom the client must reuse level 14 instead of requesting
  // nonexistent tiles. Far outside all four bounds it should issue no reads.
  await page.evaluate(async () => {
    window.map.jumpTo({ zoom: 16 });
    await window.map.once('idle');
  });
  const zooms = requests
    .filter((url) => url.endsWith('.mvt'))
    .map((url) => Number(new URL(url).pathname.split('/')[2]));
  assert.equal(Math.max(...zooms), config.maxZoom);
  const count = requests.length;
  await page.evaluate(async () => {
    window.map.jumpTo({ center: [-74, 40.7], zoom: 11 });
    await window.map.once('idle');
  });
  assert.equal(requests.length, count);
  await page.evaluate(() => {
    window.map.jumpTo({ center: [9.84, 46.8], zoom: 11 });
    window.swap();
  });
  await page.waitForFunction(
    (layer) =>
      window.map.getLayer('replacement') &&
      window.map.loaded() &&
      window.map.queryRenderedFeatures().some((f) => f.sourceLayer === layer),
    config.layer,
  );
  const order = await page.evaluate(async () => {
    const map = window.map;
    map.addSource('slope', {
      type: 'raster',
      tiles: [
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      ],
      tileSize: 256,
    });
    map.addLayer({ id: 'swisstopoSlope', type: 'raster', source: 'slope' });
    await map.once('idle');
    return map.getLayersOrder();
  });
  assert.equal(order.at(-1), 'routeLayerBG');
  assert.equal(order[1], 'swisstopoSlope');
  await page.evaluate(() => window.toggle(false));
  await page.waitForFunction(
    () =>
      !Object.values(window.map.getStyle().sources).some(
        (s) => s.type === 'vector',
      ),
  );
  assert.deepEqual(errors, []);
  console.log(
    'Verified live ski tiles, layer order, style reload and removal.',
  );
} finally {
  await browser.close();
  await rm(temp, { recursive: true, force: true });
}
