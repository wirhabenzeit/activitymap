// Check which map credits people can actually see: per base map and overlay,
// after switching, in 3D, and next to the results panel.
// Tile servers are faked here, so provider credits are samples of their real
// TileJSON; no provider is contacted.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import {
  cleanupBrowserFixture,
  prepareBrowserFixture,
} from './quality/browser-fixtures.mjs';
import {
  launchBrowser,
  recordBrowserEvidence,
  waitForFixtureRoute,
} from './quality/browser-support.mjs';

const base = new URL(process.argv[2] || 'http://127.0.0.1:3000');
assert(
  ['localhost', '127.0.0.1'].includes(base.hostname),
  'Use a local dev server',
);
const output = resolve(process.argv[3] || '/tmp/activitymap-map-credits');
const fixtureRoot = resolve(import.meta.dirname, '..');
const { activities } = JSON.parse(
  await readFile(
    join(
      fixtureRoot,
      'ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json',
    ),
    'utf8',
  ),
);

const OSM = 'https://www.openstreetmap.org/copyright';
const tileJSON = (attribution) => ({
  tilejson: '3.0.0',
  tiles: ['https://tiles.fixture.invalid/{z}/{x}/{y}'],
  minzoom: 0,
  maxzoom: 14,
  attribution,
});
const openFreeMap = tileJSON(
  `<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank">&copy; OpenMapTiles</a> Data from <a href="${OSM}" target="_blank">OpenStreetMap</a>`,
);
const mapTiler = tileJSON(
  `<a href="https://www.maptiler.com/copyright/" target="_blank">&copy; MapTiler</a> <a href="${OSM}" target="_blank">&copy; OpenStreetMap contributors</a>`,
);

async function openMap(browser, name, { viewport, selected = false }) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    locale: 'en-US',
  });
  const evidence = await recordBrowserEvidence(context, {
    base,
    output: join(output, name),
  });
  await context.route('https://tiles.openfreemap.org/planet', (route) =>
    route.fulfill({ json: openFreeMap }),
  );
  await context.route(
    'https://api.maptiler.com/tiles/**/tiles.json*',
    (route) => route.fulfill({ json: mapTiler }),
  );
  await context.route('https://api.maptiler.com/resources/logo.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="67" height="20"/>',
    }),
  );
  await context.addInitScript(
    ({ activities, selectedIDs }) => {
      window.__ACTIVITYMAP_GALLERY__ = {
        activities,
        selectedIDs,
        offlineMap: false,
      };
      localStorage.setItem('theme', 'light');
      localStorage.removeItem('activitymap-ui-state');
    },
    { activities, selectedIDs: selected ? [Number(activities[0].id)] : [] },
  );
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(new URL('/map-credits-test', base).href);
  await page.waitForFunction(() => window.__MAP_CREDITS_TEST__);
  await page.locator('.maplibregl-ctrl-attrib').waitFor();
  return { page, evidence };
}

/** Waits for the credits to satisfy the predicate and returns text and links. */
async function credits(page, { has = [], not = [] }) {
  const read = () =>
    page.locator('.maplibregl-ctrl-attrib-inner').evaluate((element) => ({
      text: element.textContent,
      links: [...element.querySelectorAll('a')].map((link) => link.href),
    }));
  const deadline = Date.now() + 15000;
  while (true) {
    const found = await read();
    if (
      has.every((text) => found.text.includes(text)) &&
      not.every((text) => !found.text.includes(text))
    )
      return found;
    assert(
      Date.now() < deadline,
      `Expected credits with ${JSON.stringify(has)} without ${JSON.stringify(not)}, found "${found.text}"`,
    );
    await page.waitForTimeout(100);
  }
}

const show = (page, state) =>
  page.evaluate((next) => window.__MAP_CREDITS_TEST__.show(next), state);

/** The panel, a control or the logo must not cover any corner of the credits. */
const assertUncovered = (page, label) =>
  page
    .waitForFunction(
      () => {
        const credit = document.querySelector('.maplibregl-ctrl-attrib');
        const box = credit.getBoundingClientRect();
        return [
          [box.left + 6, box.top + 6],
          [box.right - 6, box.top + 6],
          [box.left + 6, box.bottom - 6],
          [box.right - 6, box.bottom - 6],
        ].every(([x, y]) => credit.contains(document.elementFromPoint(x, y)));
      },
      null,
      { timeout: 10000 },
    )
    .catch(() => assert.fail(`${label}: something covers the map credits`));

await prepareBrowserFixture(fixtureRoot, 'credits');
await mkdir(output, { recursive: true });
const report = { passed: [] };
const pass = (text) => {
  report.passed.push(text);
  console.log(`PASS ${text}`);
};
let browser;
try {
  await waitForFixtureRoute(new URL('/map-credits-test', base), 300000);
  browser = await launchBrowser();

  const switching = await openMap(browser, 'switching', {
    viewport: { width: 1200, height: 760 },
  });
  try {
    const { page } = switching;
    const logo = page.getByRole('link', { name: 'MapTiler logo' });
    const street = await credits(page, { has: ['OpenFreeMap'] });
    assert(street.links.includes(OSM));
    assert.equal(await logo.count(), 0);

    await show(page, { overlayMaps: ['veloland', 'swisstopoSlope'] });
    const overlays = await credits(page, {
      has: ['FEDRO + cantons', '© swisstopo', 'OpenStreetMap'],
    });
    assert(overlays.links.includes('https://www.astra.admin.ch/'));
    await show(page, { overlayMaps: ['swisstopoSlope', 'swisstopoSki'] });
    const swiss = await credits(page, {
      has: ['© swisstopo'],
      not: ['FEDRO'],
    });
    assert.equal(swiss.text.split('© swisstopo').length, 2);
    pass('overlay credits come and go with their overlay, once per owner');

    await show(page, { baseMap: 'mapboxOutdoors', overlayMaps: [] });
    await credits(page, {
      has: ['© MapTiler'],
      not: ['OpenFreeMap', 'swisstopo'],
    });
    await logo.waitFor();
    await assertUncovered(page, 'MapTiler');
    await show(page, { baseMap: 'norgeskart' });
    const norway = await credits(page, {
      has: ['© Kartverket', 'CC BY 4.0'],
      not: ['MapTiler'],
    });
    assert(norway.links.includes('https://www.kartverket.no/'));
    await logo.waitFor({ state: 'detached' });
    pass('a new base map replaces the old credits and the MapTiler logo');

    await show(page, { baseMap: 'mapboxTopolight', threeDim: true });
    const topo = await credits(page, { has: ['Mapterhorn', 'OpenFreeMap'] });
    assert.equal(topo.text.split('Mapterhorn').length, 2);
    await show(page, { baseMap: 'mapboxStreet', threeDim: false });
    await credits(page, { has: ['OpenFreeMap'], not: ['Mapterhorn'] });
    await show(page, { threeDim: true });
    await credits(page, { has: ['Mapterhorn'] });
    await show(page, { baseMap: 'mapboxDark' });
    await credits(page, { has: ['Mapterhorn', 'OpenFreeMap'] });
    pass('terrain is credited once, only while a map uses it');
    await switching.evidence.finish();
  } catch (error) {
    await switching.evidence.finish(error);
    throw error;
  }

  for (const [name, viewport] of [
    ['desktop', { width: 1200, height: 760 }],
    ['phone', { width: 390, height: 700 }],
    ['phone-landscape', { width: 844, height: 340 }],
  ]) {
    const { page, evidence } = await openMap(browser, name, {
      viewport,
      selected: true,
    });
    try {
      await show(page, { baseMap: 'mapboxOutdoors' });
      await credits(page, { has: ['© MapTiler', 'Copernicus'] });
      await page.locator('#map-route-panel').waitFor();
      await assertUncovered(page, name);
      await page.screenshot({ path: join(output, `${name}.png`) });
      if (name === 'phone') {
        const toggle = page.locator('.maplibregl-ctrl-attrib-button');
        const text = page.locator('.maplibregl-ctrl-attrib-inner');
        await toggle.focus();
        await page.keyboard.press('Enter');
        await text.waitFor({ state: 'hidden' });
        await page.keyboard.press('Enter');
        await text.waitFor();
        pass('phone credits collapse and reopen from the keyboard');
      }
      await page.evaluate(() => window.__MAP_CREDITS_TEST__.clear());
      await page.locator('#map-route-panel').waitFor({ state: 'detached' });
      await page.waitForFunction(() => {
        const area = document.querySelector('.map-credits-clear');
        const credit = document.querySelector('.maplibregl-ctrl-attrib');
        const outer = area.getBoundingClientRect();
        const box = credit.getBoundingClientRect();
        return outer.right - box.right < 20 && outer.bottom - box.bottom < 20;
      });
      pass(`${name}: credits stay clear of the panel and return to the corner`);
      await evidence.finish();
    } catch (error) {
      await evidence.finish(error);
      throw error;
    }
  }
} finally {
  await browser?.close();
  await cleanupBrowserFixture(fixtureRoot, 'credits');
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
}
