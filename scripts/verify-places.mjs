// The Places view in the real header, sidebar and List, with synthetic
// activities and no server: `pnpm test:places-ui`.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { chromium } from 'playwright-core';

const root = resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const { build } = require(
  require.resolve('esbuild', {
    paths: [dirname(require.resolve('tsx/package.json'))],
  }),
);
const temp = await mkdtemp(join(tmpdir(), 'places-view-'));
const output = join(root, 'output/quality/browser/places');
await mkdir(output, { recursive: true });

const stubs = {
  'next/navigation': `
import {useMemo,useSyncExternalStore} from 'react';
const listeners=new Set();const fire=()=>{for(const fn of listeners)fn();};
for(const name of ['pushState','replaceState']){const native=history[name].bind(history);history[name]=(...args)=>{native(...args);queueMicrotask(fire);};}
addEventListener('popstate',fire);
const subscribe=fn=>{listeners.add(fn);return()=>listeners.delete(fn);};
export const usePathname=()=>useSyncExternalStore(subscribe,()=>location.pathname);
export const useSearchParams=()=>{const search=useSyncExternalStore(subscribe,()=>location.search);return useMemo(()=>new URLSearchParams(search),[search]);};
const router={push(url){throw Error('Server navigation to '+url);},replace(){},refresh(){},prefetch(){}};
export const useRouter=()=>router;`,
  'next/link': `export default function Link({prefetch,...props}){return <a {...props}/>;}`,
  'next/image': `export default function Image({fill,priority,unoptimized,...props}){return <img {...props}/>;}`,
  'next/dynamic': `
import {Suspense,lazy} from 'react';
export default function dynamic(load){const View=lazy(async()=>{const value=await load();return 'default' in value?value:{default:value};});return props=><Suspense><View {...props}/></Suspense>;}`,
  '~/server/strava/actions': `export function updateActivity(){throw Error('Unexpected external write');} export function deleteActivities(){throw Error('Unexpected external write');}`,
  snapshot: `import {useMemo} from 'react';import {useShallowStore} from '~/store';const refetch=async()=>{};export function useLibrarySnapshot(){const userId=useShallowStore(s=>s.user?.id);return useMemo(()=>({scope:'auth:'+userId,snapshot:{activities:window.fixtureDTOs,photos:[],loaded:true,completeness:'complete',syncState:{placeMatchingVersion:'a'.repeat(64)}},refetch}),[userId]);}`,
};
await build({
  absWorkingDir: root,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  outfile: join(temp, 'fixture.js'),
  alias: { '~': join(root, 'src') },
  define: {
    'process.env': '{}',
    'process.env.NODE_ENV': '"development"',
    'process.env.NEXT_PUBLIC_ENV': '"development"',
  },
  plugins: [
    {
      name: 'fixture-boundaries',
      setup(builder) {
        const stub = (path) => ({ path, namespace: 'fixture' });
        builder.onResolve(
          {
            filter:
              /^(next\/(navigation|link|image|dynamic)|~\/server\/strava\/actions)$/,
          },
          ({ path }) => stub(path),
        );
        builder.onResolve({ filter: /use-library-snapshot$/ }, () =>
          stub('snapshot'),
        );
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
          resolveDir: root,
          loader: 'jsx',
          contents: stubs[path],
        }));
      },
    },
  ],
  stdin: {
    resolveDir: root,
    loader: 'tsx',
    contents: `
import React,{Activity} from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {usePathname} from 'next/navigation';
import {AppHeader} from '~/components/layout/app-header';import {AppSidebar} from '~/components/layout/app-sidebar';import {AppViewPage} from '~/components/layout/app-view-page';
import {appViewForPath} from '~/components/layout/nav-view';import {SidebarProvider} from '~/components/ui/sidebar';
import LibraryList from '~/components/list/library-list';import PlacesView from '~/components/places/places-view';
import {BrowsingProvider} from '~/hooks/use-browsing-library';import {activityDTOSchema} from '~/contracts/v1/activity';import {store} from '~/store';
import base from './shared/sync-integrity-fixtures.v1.json';import library from './shared/place-library-fixtures.v1.json';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const place=(n,name,kinds,elevationM,regions)=>({id:id(n),name,kinds,latitude:47.2,longitude:9.3,elevationM,regions,visits:[{distanceM:100},{distanceM:200}]});
const P={saentis:place(1,'Säntis',['peak'],2502,['CH-AI','CH-AR','CH-SG']),tierwis:place(2,'Berghaus Tierwis',['hut'],null),toedi:place(3,'Tödi',['peak'],3613,['CH-GL','CH-GR']),klausen:place(4,'Klausenpass',['pass'],1948,['CH-UR']),pragel:place(5,'Pragelpass',['pass'],1548,['CH-GL','CH-SZ']),uetli:place(6,'Uetliberg',['peak'],870,['CH-ZH'])};
const rows=[
['Säntis from Schwägalp','Hike','2026-08-22',['saentis','tierwis']],['Säntis ski tour','BackcountrySki','2026-03-14',['saentis']],['Säntis from Schwägalp','Hike','2024-07-13',['saentis','tierwis']],
['Säntis ski tour','BackcountrySki','2023-02-25',['saentis']],['Säntis from Schwägalp','Hike','2021-09-04',['saentis','tierwis']],['Säntis ski tour','BackcountrySki','2021-03-06',['saentis']],
['Tödi','BackcountrySki','2025-05-03',['toedi']],['Klausen and Pragel','Ride','2026-08-08',['klausen','pragel']],['Klausenpass','Ride','2020-08-29',['klausen']],
['Uetliberg lunch run','Run','2026-11-18',['uetli']],['Uetliberg lunch run','Run','2026-09-02',['uetli']],['Indoor ride','VirtualRide','2026-01-02',null],['New ride','Ride','2026-12-24',undefined]];
const match=library.activities[0].placeMatches;
const dto=(key,[name,sport_type,day,places])=>activityDTOSchema.parse({...base.activity,...library.activities[0],id:String(key),name,sport_type,distance:12345,total_elevation_gain:987,start_date_local:day+'T10:00:00.000Z',
placeMatches:places===undefined?null:{...match,activityId:String(key),status:places?'complete':'missing_streams',places:(places??[]).map(p=>P[p])}});
window.fixtureDTOs=rows.map((row,index)=>dto(index+1,row));
if(location.hash==='#unmatched')window.fixtureDTOs=window.fixtureDTOs.map(row=>({...row,placeMatches:null}));
if(location.hash==='#large')window.fixtureDTOs=Array.from({length:3000},(_,i)=>{const row=dto(i+1,rows[0]);row.placeMatches.places=[{...P.saentis,id:id(i%1500+1),name:'Peak '+String(i%1500).padStart(4,'0'),elevationM:i%1500}];return row;});
window.fixtureState=store;store.getState().initializeAuth({currentUser:{id:'alice',name:'Alice',stravaConnected:true}});
function Views(){const view=appViewForPath(usePathname());const [seen]=React.useState(new Set());if(view)seen.add(view);return <>
{seen.has('list')&&<Activity mode={view==='list'?'visible':'hidden'}><LibraryList/></Activity>}{seen.has('places')&&<Activity mode={view==='places'?'visible':'hidden'}><PlacesView/></Activity>}{view==='map'&&<p>Map view</p>}</>;}
createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><BrowsingProvider><SidebarProvider className="flex h-dvh flex-col"><AppHeader/><div className="flex min-h-0 flex-1 overflow-hidden"><AppSidebar/><main className="flex min-w-0 flex-1 flex-col overflow-hidden"><div className="h-14 w-full shrink-0"/><div className="relative min-h-0 w-full flex-1 overflow-hidden"><Views/><AppViewPage/></div></main></div></SidebarProvider></BrowsingProvider></QueryClientProvider>);`,
  },
});
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const cssFile = join(root, 'src/styles/globals.css');
const { css } = await postcss([tailwind()]).process(
  await readFile(cssFile, 'utf8'),
  { from: cssFile },
);
const server = createServer(async (req, res) => {
  if (req.url === '/fixture.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(await readFile(join(temp, 'fixture.js')));
  } else if (/^\/(places|list|map)?(\?|$)/.test(req.url)) {
    res.setHeader('Content-Type', 'text/html');
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`,
    );
  } else {
    res.statusCode = 404;
    res.end();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : undefined),
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  locale: 'en-GB',
  reducedMotion: 'reduce',
});
const page = await context.newPage();
page.setDefaultTimeout(10_000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const names = () =>
  page
    .locator('[data-place-id]')
    .evaluateAll((rows) => rows.map((row) => row.cells[0].textContent));
const expectNames = async (expected, reason) => {
  await page
    .waitForFunction(
      (text) =>
        [...document.querySelectorAll('[data-place-id]')]
          .map((row) => row.cells[0].textContent)
          .join() === text,
      expected.join(),
      { timeout: 5000 },
    )
    .catch(() => undefined);
  assert.deepEqual(await names(), expected, reason);
};
const row = (name) => page.locator('[data-place-id]', { hasText: name });
const button = (name) => page.getByRole('button', { name, exact: true });
const sortBy = (title) => button(`Sort by ${title}`).click();
const table = page.locator('[data-testid="places-view"] #table-main');
const headers = () =>
  table
    .locator('thead tr')
    .first()
    .locator('th')
    .evaluateAll((cells) => cells.map((cell) => cell.textContent));
/** Choose an entry of the shared table's View menu, then close it. */
const view = async (submenu, role, name) => {
  await page
    .getByTestId('places-view')
    .getByRole('button', { name: 'View', exact: true })
    .click();
  await page.getByRole('menuitem', { name: submenu }).press('ArrowRight');
  await page.getByRole(role, { name, exact: true }).click();
  while (await page.getByRole('menu').count())
    await page.keyboard.press('Escape');
};
const footer = () => page.getByTestId('places-footer').textContent();
const nav = (name) =>
  page.getByRole('navigation').getByRole('link', { name, exact: true });
const search = () => new URL(page.url()).search;
const shot = (name) =>
  page.screenshot({
    path: join(output, `${name}.png`),
    animations: 'disabled',
  });
const all = [
  'Uetliberg',
  'Berghaus Tierwis',
  'Säntis',
  'Klausenpass',
  'Pragelpass',
  'Tödi',
];
try {
  await page.goto(`${origin}/map`);
  assert.deepEqual(
    await page.getByRole('navigation').getByRole('link').allTextContents(),
    ['Map', 'Activities', 'Places', 'Stats'],
  );
  await nav('Places').click();
  await expectNames(all, 'latest visit first');
  assert.equal(await nav('Places').getAttribute('aria-current'), 'page');
  assert.equal(
    await page.getByTestId('places-footer').textContent(),
    '6 places· 1 activity not checked yet',
  );
  assert.deepEqual(
    await row('Säntis').locator('td').allTextContents(),
    [
      'Säntis',
      '',
      '2502 m',
      '6',
      '22/08/2026',
      'Appenzell Innerrhoden, Appenzell Ausserrhoden, St. Gallen',
      'Switzerland',
      '06/03/2021',
    ],
    'one visit per activity, however often the route passed',
  );

  // Sorting and kinds.
  await sortBy('Elevation');
  const byElevation = [
    'Tödi',
    'Säntis',
    'Klausenpass',
    'Pragelpass',
    'Uetliberg',
    'Berghaus Tierwis',
  ];
  await expectNames(byElevation);
  await sortBy('Elevation');
  await expectNames(
    [...byElevation.slice(0, 5).reverse(), 'Berghaus Tierwis'],
    'unknown elevation stays last',
  );
  await sortBy('Visits');
  await expectNames([
    'Säntis',
    'Berghaus Tierwis',
    'Klausenpass',
    'Uetliberg',
    'Pragelpass',
    'Tödi',
  ]);
  await sortBy('Region');
  await expectNames(
    [
      'Säntis',
      'Tödi',
      'Pragelpass',
      'Klausenpass',
      'Uetliberg',
      'Berghaus Tierwis',
    ],
    'an unknown region stays last',
  );
  await sortBy('Last visit');

  // Column filters, beside each header, restrict only this list.
  const badge = page.getByTestId('filter-count-badge');
  // Filters must not push anything around.
  const layout = () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '[data-category-state], [data-testid="places-view"] thead, [data-testid="places-footer"]',
        ),
      ].map((element) => element.getBoundingClientRect().top),
    );
  const unfiltered = await layout();
  await button('Filter by kind').click();
  await page.getByRole('checkbox', { name: 'Passes' }).click();
  await expectNames(['Klausenpass', 'Pragelpass']);
  assert.match(await footer(), /^2 of 6 places/);
  await page.getByRole('checkbox', { name: 'Huts' }).click();
  await expectNames(['Berghaus Tierwis', 'Klausenpass', 'Pragelpass']);
  await shot('filter-kind');
  await page.getByRole('checkbox', { name: 'Passes' }).click();
  await page.getByRole('checkbox', { name: 'Huts' }).click();
  await expectNames(all, 'no kind ticked shows all');
  await button('Sort by kind').click();
  assert.equal((await names())[0], 'Berghaus Tierwis');
  await page.keyboard.press('Escape');
  await sortBy('Last visit');
  await button('Filter by elevation').click();
  await page.getByLabel('Elevation at least').fill('1948');
  await expectNames(['Säntis', 'Klausenpass', 'Tödi'], 'unknown never matches');
  await page.keyboard.press('Escape');
  await button('Filter by visits').click();
  await page.getByLabel('Visits at least').fill('2');
  await expectNames(['Säntis', 'Klausenpass'], 'filters combine');
  await page.keyboard.press('Escape');
  await button('Clear table filters').first().click();
  await button('Filter by region').click();
  await page.getByRole('checkbox', { name: /^Glarus/ }).click();
  await expectNames(['Pragelpass', 'Tödi'], 'a border place is on both sides');
  await shot('filter-region');
  await page.getByRole('checkbox', { name: /^Glarus/ }).click();
  await page.keyboard.press('Escape');
  await button('Filter by elevation').click();
  await page.getByLabel('Elevation at least').fill('1948');
  await page.keyboard.press('Escape');
  await button('Filter by visits').click();
  await page.getByLabel('Visits at least').fill('2');
  await page.keyboard.press('Escape');
  await expectNames(['Säntis', 'Klausenpass']);
  assert.equal(await badge.count(), 0, 'the badge counts activity filters');
  assert.match(
    await page.locator('[data-filter-summary]').textContent(),
    /13 of 13 activities/,
  );
  assert.deepEqual(await layout(), unfiltered, 'filtering moves nothing');
  await nav('Activities').click();
  await nav('Places').click();
  await expectNames(['Säntis', 'Klausenpass'], 'filters survive a view change');
  await button('Filter by visits (on)').click();
  await page.getByLabel('Visits at least').fill('99');
  await page.getByText('No matching places').waitFor();
  await page.keyboard.press('Escape');
  await button('Clear table filters').first().click();
  await expectNames(all);

  // The Activities table's options: columns, width, density and summary.
  assert.deepEqual(await headers(), [
    'Name',
    '',
    'Elevation',
    'Visits',
    'Last visit',
    'Region',
    'Country',
    'First visit',
  ]);
  await view('Metrics', 'menuitemcheckbox', 'Kind');
  await view('Metrics', 'menuitemcheckbox', 'First visit');
  await view('Metrics', 'menuitemcheckbox', 'Region');
  await view('Metrics', 'menuitemcheckbox', 'Country');
  assert.deepEqual(await headers(), [
    'Name',
    'Elevation',
    'Visits',
    'Last visit',
  ]);
  await view('Summary row', 'menuitemradio', 'Filtered places');
  assert.deepEqual(
    await table.locator('thead tr').nth(1).locator('th').allTextContents(),
    ['Filtered places · 6', '≤3613 m', '15', ''],
  );
  const height = async () => (await row('Tödi').boundingBox()).height;
  const compact = await height();
  await view('Table density', 'menuitemradio', 'Spacious');
  assert.ok((await height()) > compact, 'density changes the row height');
  await shot('list-options');
  await view('Table density', 'menuitemradio', 'Compact');
  await view('Summary row', 'menuitemradio', 'Off');
  await view('Metrics', 'menuitemcheckbox', 'Kind');
  await view('Metrics', 'menuitemcheckbox', 'First visit');
  await view('Metrics', 'menuitemcheckbox', 'Region');
  await view('Metrics', 'menuitemcheckbox', 'Country');
  await shot('list-desktop');

  // A place: keyboard and mouse, stepping, focus and history.
  await row('Säntis').focus();
  await page.keyboard.press('Enter');
  const detail = page.getByTestId('place-page');
  await detail.waitFor();
  assert.match(await detail.textContent(), /Visits, all time6/);
  assert.match(
    await page.getByTestId('place-years').getAttribute('aria-label'),
    /2021: 1 .*Ski, 1 .*Hike; 2023/,
  );
  assert.equal(await page.getByTestId('place-months').count(), 1);
  assert.equal(await page.getByTestId('place-filter-match').count(), 0);
  await shot('place-desktop');
  await page.keyboard.press('ArrowDown');
  await detail.getByRole('heading', { name: 'Klausenpass' }).waitFor();
  assert.equal(
    await page.getByTestId('place-months').count(),
    0,
    'no season chart for a few visits',
  );
  await page.keyboard.press('Escape');
  await detail.waitFor({ state: 'detached' });
  assert.equal(search(), '');
  assert.equal(
    await page.evaluate(() => document.activeElement.cells[0].textContent),
    'Klausenpass',
    'focus returns to the place shown last',
  );

  // An activity opened from the place returns to the same spot.
  await row('Säntis').click();
  const visit = page.locator('[data-visit-id="6"]');
  await visit.click();
  await button('Back to Säntis').waitFor();
  assert.ok(
    await button('Back to Säntis').evaluate(
      (element) => element === document.activeElement,
    ),
  );
  await shot('activity-from-place');
  await button('Back to Säntis').click();
  await visit.waitFor();
  await page.waitForFunction(
    () => document.activeElement?.dataset.visitId === '6',
  );
  await visit.click();
  await button('Back to Säntis').waitFor();
  await row('Tödi').click();
  await detail.getByRole('heading', { name: 'Tödi' }).waitFor();
  await button('Close place details').click();
  await detail.waitFor({ state: 'detached' });
  assert.equal(search(), '', 'Close leaves both levels');
  await page.goForward();
  await detail.getByRole('heading', { name: 'Säntis' }).waitFor();
  await page.goBack();
  await detail.waitFor({ state: 'detached' });

  // The shared filters recount the list; the place stays all-time.
  await row('Säntis').click();
  await page.evaluate(() => {
    const { setSportGroup } = window.fixtureState.getState();
    setSportGroup((groups) =>
      Object.fromEntries(
        Object.keys(groups).map((key) => [key, key === 'bcXcSki']),
      ),
    );
  });
  await expectNames(['Säntis', 'Tödi']);
  assert.equal(await row('Säntis').locator('td').nth(3).textContent(), '3');
  assert.match(
    await page.locator('[data-filter-summary]').textContent(),
    /4 of 13 activities/,
  );
  assert.deepEqual(await layout(), unfiltered, 'filtering moves nothing');
  assert.equal(
    await page.getByTestId('place-filter-match').textContent(),
    '3 of 6 visits match your filters',
  );
  assert.match(await detail.textContent(), /Visits, all time6/);
  await shot('filtered');
  await page
    .locator('[data-filter-summary]')
    .getByRole('button', { name: 'Clear filters' })
    .click();
  await expectNames(all);

  // The shared country or region filter keeps the activities that went there.
  const regionFilter = button('Country or region filter');
  const swissRegions = page.getByRole('menuitem', { name: 'Switzerland (11)' });
  const glarus = page.getByRole('menuitemradio', { name: 'Glarus (2)' });
  const anywhere = page.getByRole('menuitemradio', { name: 'Anywhere' });
  await regionFilter.press('Enter');
  await swissRegions.waitFor();
  assert.equal(await glarus.isVisible(), false, 'regions start hidden');
  assert.match(await swissRegions.textContent(), /🇨🇭/);
  await shot('region-options');
  await swissRegions.focus();
  await page.keyboard.press('ArrowRight');
  await glarus.waitFor();
  await page.keyboard.press('ArrowLeft');
  await glarus.waitFor({ state: 'hidden' });
  assert.ok(
    await swissRegions.evaluate((row) => row === document.activeElement),
  );
  await page.keyboard.press('ArrowRight');
  await glarus.press('Enter');
  await expectNames(['Klausenpass', 'Pragelpass', 'Tödi']);
  assert.match(
    await page.locator('[data-filter-summary]').textContent(),
    /2 of 13 activities/,
  );
  await shot('region-filtered');
  await regionFilter.click();
  await swissRegions.click();
  await glarus.waitFor();
  assert.equal(await glarus.getAttribute('aria-checked'), 'true');
  await page
    .getByRole('menuitemradio', { name: 'Entire country (11)' })
    .click();
  await expectNames(all);
  assert.match(
    await page.locator('[data-filter-summary]').textContent(),
    /11 of 13 activities/,
  );
  await regionFilter.click();
  await anywhere.click();
  await expectNames(all);

  const touchContext = await browser.newContext({
    viewport: { width: 375, height: 760 },
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  try {
    const phone = await touchContext.newPage();
    await phone.goto(`${origin}/places`);
    const phoneRegion = phone.getByRole('button', {
      name: 'Country or region filter',
    });
    const phoneCountry = phone.getByRole('menuitem', {
      name: 'Switzerland (11)',
    });
    await phoneRegion.tap();
    await phoneCountry.tap();
    await phone.getByRole('menuitemradio', { name: 'Glarus (2)' }).tap();
    await phone.waitForFunction(
      () => window.fixtureState.getState().region === 'CH-GL',
    );
    await phone.locator('[data-sidebar="trigger"]').tap();
    await phoneRegion.tap();
    await phoneCountry.tap();
    await phone
      .getByRole('menuitemradio', { name: 'Entire country (11)' })
      .tap();
    await phone.waitForFunction(
      () => window.fixtureState.getState().region === 'CH',
    );
    await phoneRegion.tap();
    await phone.getByRole('menuitemradio', { name: 'Anywhere' }).tap();
    await phone.waitForFunction(
      () => window.fixtureState.getState().region === undefined,
    );
  } finally {
    await touchContext.close();
  }

  // Show activities filters every view to the place, and Places to its routes.
  await button('Show activities').click();
  await page.waitForFunction(() => location.pathname === '/list');
  await page.locator('[data-activity-id="1"]').waitFor();
  assert.ok(
    await page.evaluate(() => {
      const top = (element) => element.getBoundingClientRect().top;
      const chip = [...document.querySelectorAll('[data-sidebar="menu"] *')]
        .filter((element) => element.textContent === 'Säntis')
        .at(-1);
      return (
        top(chip) >
        top(document.querySelector('[aria-label="Only selected activities"]'))
      );
    }),
    'the place chip sits below every other filter',
  );
  assert.equal(await page.locator('[data-activity-id]:visible').count(), 6);
  // On Activities, search still narrows activities.
  await page.getByTestId('header-search-button').click();
  await page.getByLabel('Find activities or places', { exact: true }).waitFor();
  await nav('Places')
    .click({ timeout: 500 })
    .catch(async () => {
      await page.keyboard.press('Escape');
      await nav('Places').click();
    });
  await expectNames(['Berghaus Tierwis', 'Säntis']);
  await row('Säntis').click();
  await button('Show on map').click();
  await page.getByText('Map view').waitFor();
  assert.deepEqual(
    (
      await page.evaluate(
        () => window.fixtureState.getState().routeFitRequest.activityIDs,
      )
    ).sort(),
    [1, 2, 3, 4, 5, 6],
  );
  await page.evaluate(() => window.fixtureState.getState().resetFilters());

  // Header search narrows by place name, ignoring accents; Enter opens.
  await nav('Places').click();
  await expectNames(all);
  await page.keyboard.press('/');
  const find = page.getByLabel('Find a place', { exact: true });
  await find.fill('sant');
  await expectNames(['Säntis']);
  await find.fill('nowhere');
  await page.getByText('No matching places').waitFor();
  // Enter in the same task as the edit: the deferred rows still show no match.
  await find.evaluate(async (input) => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    ).set.call(input, 'todi');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    for (let i = 0; i < 5; i++) await Promise.resolve();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
  });
  await detail.getByRole('heading', { name: 'Tödi' }).waitFor();
  await page.getByTestId('header-search-button').waitFor();
  assert.equal(
    await page.evaluate(() => window.fixtureState.getState().search),
    '',
    'never sets the text filter',
  );
  await expectNames(all);

  // Direct links: a place, an unknown place, and a foreign activity.
  const PLACE = '00000000-0000-4000-8000-000000000001';
  await page.goto(`${origin}/places?place=${PLACE}`);
  await detail.getByRole('heading', { name: 'Säntis' }).waitFor();
  await button('Close place details').click();
  await detail.waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).pathname, '/places');
  await page.goto(`${origin}/places?place=${PLACE.replace(/1$/, '9')}`);
  await page.waitForFunction(() => !location.search);
  await page.goto(`${origin}/places?place=${PLACE}&activity=7`);
  await detail.getByRole('heading', { name: 'Säntis' }).waitFor();
  assert.equal(search(), `?place=${PLACE}`);

  // Narrow and dark layouts.
  await page.setViewportSize({ width: 375, height: 760 });
  await button('Back to places').waitFor();
  await shot('place-phone');
  await button('Back to places').click();
  await detail.waitFor({ state: 'detached' });
  const fit = await table.evaluate(({ parentElement: scroller }) => ({
    table: scroller.scrollWidth,
    width: scroller.clientWidth,
  }));
  const overflow = await page.evaluate(() => ({
    header: [...document.querySelectorAll('header a, header button')].every(
      (element) => {
        const { left, right } = element.getBoundingClientRect();
        return left >= 0 && right <= innerWidth;
      },
    ),
  }));
  await shot('list-phone');
  // The Kind header holds every filter where the others have no room.
  assert.equal(await button('Filter by elevation').isVisible(), false);
  await button('Filter places').click();
  await page.getByLabel('Visits at least').fill('2');
  await page.getByRole('checkbox', { name: 'Peaks' }).click();
  await expectNames(['Uetliberg', 'Säntis']);
  await shot('filter-phone');
  await page.keyboard.press('Escape');
  await shot('filtered-phone');
  await button('Clear table filters').click();
  await expectNames(all);
  assert.ok(
    (await page.getByTestId('places-footer').boundingBox()).height <= 26,
    'the footer text stays on one line',
  );
  assert.ok(overflow.header, 'header controls fit a phone');
  assert.ok(
    await row('Pragelpass')
      .locator('td div.truncate')
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
    'an ordinary name fits beside the filter rail',
  );
  assert.equal(fit.table, fit.width, 'no sideways scrolling');
  assert.deepEqual(
    await headers(),
    ['Name', '', 'Elevation', 'Visits', 'Last visit'],
    'a phone keeps every sorting column',
  );
  await page.setViewportSize({ width: 360, height: 740 });
  const settings = await page.locator('[data-account-button]').boundingBox();
  assert.ok(settings.x + settings.width <= 360, 'header fits 360 px');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await row('Säntis').click();
  await detail.waitFor();
  await shot('place-dark');

  // A library whose matching has not run does not claim "never visited".
  await page.goto('about:blank');
  await page.goto(`${origin}/places#unmatched`);
  await page.getByText('have not been checked yet').waitFor();

  // A large library is paged, and a place on a later page is reachable.
  await page.goto('about:blank');
  await page.goto(`${origin}/places#large`);
  await row('Peak 0000').waitFor();
  assert.equal((await names()).length, 200);
  await page.getByText('1/8', { exact: true }).waitFor();
  // A phone's footer keeps its height beside the pager, filtered or not.
  await page.setViewportSize({ width: 375, height: 760 });
  const bar = async () =>
    (
      await page
        .getByTestId('places-footer')
        .locator('xpath=ancestor::*[contains(@class,"border-t")][1]')
        .boundingBox()
    ).height;
  const paged = await bar();
  assert.ok(paged <= 56, `footer is one row, not ${paged} px`);
  await button('Filter places').click();
  await page.getByLabel('Elevation at least').fill('900');
  await page.getByText(/^600 of 1500 places/).waitFor();
  assert.equal(await bar(), paged, 'filtering keeps the footer height');
  await page.keyboard.press('Escape');
  await shot('large-phone');
  await button('Clear table filters').click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await button('Go to next page').click();
  await page.getByText('2/8', { exact: true }).waitFor();
  await nav('Activities').click();
  await nav('Places').click();
  await page.getByText('2/8', { exact: true }).waitFor();
  await view(/per page/, 'menuitemradio', '50');
  await page.getByText(/^\d+\/30$/).waitFor();
  assert.equal((await names()).length, 50);
  await page.keyboard.press('/');
  await find.fill('Peak 1234');
  await expectNames(['Peak 1234']);
  await find.press('Enter');
  await detail.getByRole('heading', { name: 'Peak 1234' }).waitFor();
  // Ending the search widens the list again; until then there is no next place.
  await page.waitForFunction(
    () => document.querySelectorAll('[data-place-id]').length === 50,
  );
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => !location.search.endsWith('000000001235'));
  await detail
    .getByRole('heading', { name: 'Peak 1234' })
    .waitFor({ state: 'detached' });
  await page.keyboard.press('ArrowUp');
  await detail.getByRole('heading', { name: 'Peak 1234' }).waitFor();
  // The open place is scrolled into view, also across pages.
  await page.waitForFunction(() => {
    const open = [...document.querySelectorAll('[data-place-id]')].find(
      (element) => element.cells[0].textContent === 'Peak 1234',
    );
    if (!open) return false;
    const scroller = open.closest('#table-main').parentElement;
    const bounds = scroller.getBoundingClientRect();
    const { top, bottom } = open.getBoundingClientRect();
    return top >= bounds.top && bottom <= bounds.bottom + 1;
  });
  assert.deepEqual(errors, []);
  await writeFile(
    join(output, 'summary.json'),
    JSON.stringify({ passed: true }, null, 2),
  );
  console.log(`Places view checks passed. Screenshots: ${output}`);
} catch (error) {
  await shot('failure').catch(() => undefined);
  console.error('Page errors:', errors, 'URL:', page.url());
  throw error;
} finally {
  await browser.close();
  server.close();
  await rm(temp, { recursive: true, force: true });
}
