// Capture shared fixture scenarios using the production web screens in dev mode.
// No session, production data, or external writes. Pass an explicit local baseURL
// or omit it (or pass --isolated) to launch an owned isolated Next dev server.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  cp,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import polyline from '@mapbox/polyline';

import {
  fixtureEnvironment,
  unusedPort,
  waitForOwnedServer,
} from './quality/browser-harness.mjs';
import { launchBrowser } from './quality/browser-support.mjs';
import { startCommand } from './quality/process.mjs';

const args = process.argv.slice(2);
const isolatedFlag = args.includes('--isolated');
const positional = args.filter((arg) => arg !== '--isolated');
const [runDir, suppliedBaseURL] = positional;
assert(runDir, 'Pass the gallery run directory');

const useIsolatedServer = isolatedFlag || !suppliedBaseURL;
if (suppliedBaseURL) {
  const parsed = new URL(suppliedBaseURL);
  assert(
    ['localhost', '127.0.0.1'].includes(parsed.hostname),
    'Only a local dev server is permitted',
  );
}

const repo = resolve(import.meta.dirname, '..');
const manifest = JSON.parse(
  readFileSync(join(repo, 'shared/gallery-scenarios.json'), 'utf8'),
);
const statsCapabilities = JSON.parse(
  readFileSync(join(repo, 'shared/stats-capabilities.v1.json'), 'utf8'),
);
const visibleStatsTiles = statsCapabilities.tiles.filter(
  (tile) => tile.visibility === 'visible',
);
const libraryPath =
  process.env.ACTIVITYMAP_GALLERY_LIBRARY ||
  join(
    repo,
    'ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json',
  );
const bytes = readFileSync(libraryPath);
const { activities } = JSON.parse(bytes);
const fixtureHash = createHash('sha256').update(bytes).digest('hex');
const commit = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: repo,
  encoding: 'utf8',
}).trim();
const dirty = Boolean(
  execFileSync('git', ['status', '--porcelain'], {
    cwd: repo,
    encoding: 'utf8',
  }).trim(),
);
const liveMaps = process.env.ACTIVITYMAP_GALLERY_LIVE_MAPS === '1';
const locale = (process.env.ACTIVITYMAP_GALLERY_LOCALE || 'de-CH').replace(
  '_',
  '-',
);
const timezone = 'Europe/Zurich';
const pinnedDay = process.env.ACTIVITYMAP_GALLERY_DAY || '';

// Reuse shared synthetic elevation profiles across both List detail and Map detail.
const elevationById = Object.fromEntries(
  manifest.scenarios
    .filter((scenario) => scenario.detailID != null && scenario.elevation)
    .map((scenario) => [String(scenario.detailID), scenario.elevation]),
);

function selected(items, filter, key) {
  if (!filter) return items;
  const names = filter.split(',');
  for (const name of names)
    assert(
      items.some((item) => item[key] === name),
      `Unknown ${key}: ${name}`,
    );
  return items.filter((item) => names.includes(item[key]));
}
const scenes = selected(
  manifest.scenarios,
  process.env.ACTIVITYMAP_GALLERY_SCENES,
  'id',
).filter((s) => s.webPath);
const variants = selected(
  manifest.variants,
  process.env.ACTIVITYMAP_GALLERY_VARIANTS,
  'name',
);
for (const s of scenes)
  for (const id of [...s.selectedIDs, ...(s.detailID ? [s.detailID] : [])]) {
    assert(
      activities.some((a) => Number(a.id) === id),
      `Missing activity ${id} for ${s.id}`,
    );
  }
mkdirSync(runDir, { recursive: true });

async function startIsolatedServer() {
  const workspace = await mkdtemp(
    join(tmpdir(), 'activitymap-gallery-server-'),
  );
  const abort = new AbortController();
  let server;
  try {
    // Allowlist only app sources and shared assets; never copy .env* or .git.
    for (const path of [
      'src',
      'shared',
      'public',
      'package.json',
      'pnpm-lock.yaml',
      'tsconfig.json',
      'postcss.config.js',
      '.gitignore',
    ]) {
      await cp(join(repo, path), join(workspace, path), {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
    }
    await cp(
      join(repo, 'next.config.js'),
      join(workspace, 'next.config.fixture-base.mjs'),
    );
    await writeFile(
      join(workspace, 'next.config.js'),
      "import config from './next.config.fixture-base.mjs';\nexport default { ...config, outputFileTracingRoot: import.meta.dirname, onDemandEntries: { ...config.onDemandEntries, maxInactiveAge: 15 * 60 * 1000, pagesBufferLength: 6 } };\n",
      { flag: 'wx' },
    );
    await symlink(
      await realpath(join(repo, 'node_modules')),
      join(workspace, 'node_modules'),
      'dir',
    );
    const port = await unusedPort();
    const base = `http://127.0.0.1:${port}`;
    const marker = randomUUID();
    await writeFile(
      join(workspace, `public/__quality-ready-${marker}.txt`),
      marker,
      { flag: 'wx' },
    );
    const require = createRequire(join(repo, 'package.json'));
    server = startCommand(
      process.execPath,
      [
        require.resolve('next/dist/bin/next'),
        'dev',
        '--webpack',
        '--hostname',
        '127.0.0.1',
        '--port',
        String(port),
      ],
      {
        cwd: workspace,
        env: {
          ...fixtureEnvironment(process.env, base),
          BETTER_AUTH_URL: base,
        },
        log: join(runDir, 'web-server.log'),
        timeoutMs: 15 * 60 * 1000,
        signal: abort.signal,
        echo: false,
      },
    );
    await Promise.race([
      waitForOwnedServer(server, base, marker, abort.signal),
      server.done.then((result) => {
        throw new Error(
          `Owned gallery Next server exited before readiness (${result.signal ?? result.code}); see web-server.log`,
        );
      }),
    ]);
    console.log(`Isolated web gallery server ready at ${base}.`);
    return {
      baseURL: base,
      async stop() {
        abort.abort();
        await server?.stop();
        await server?.done.catch(() => undefined);
        await rm(workspace, { recursive: true, force: true });
      },
    };
  } catch (error) {
    abort.abort();
    await server?.stop();
    await server?.done.catch(() => undefined);
    await rm(workspace, { recursive: true, force: true });
    throw error;
  }
}

let ownedServer;
let browser;
try {
  ownedServer = useIsolatedServer ? await startIsolatedServer() : null;
  const base = new URL(ownedServer ? ownedServer.baseURL : suppliedBaseURL);
  browser = await launchBrowser();
  const browserVersion = browser.version();

  for (const v of variants)
    for (const [order, s] of scenes.entries()) {
      const started = Date.now();
      const context = await browser.newContext({
        viewport: { width: v.width, height: v.height },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        locale,
        timezoneId: timezone,
        colorScheme: v.dark ? 'dark' : 'light',
        serviceWorkers: 'block',
      });
      const blockedRequests = [];
      try {
        await context.route('**/*', async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          const isApi =
            url.origin === base.origin && url.pathname.startsWith('/api/');
          const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(
            request.method(),
          );
          const isExternal = url.origin !== base.origin;
          if (isApi || isWrite || (!liveMaps && isExternal)) {
            blockedRequests.push({
              url: url.href,
              method: request.method(),
            });
            await route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({
                schemaVersion: '1',
                error: {
                  code: 'fixture_unavailable',
                  message: 'No fixture response configured',
                  retryable: false,
                  requestId: 'gallery-fixture',
                },
              }),
            });
            return;
          }
          await route.continue();
        });

        await context.addInitScript(
          ({ activities, scenario, dark, elevationById, offlineMap }) => {
            window.__ACTIVITYMAP_GALLERY__ = {
              activities,
              ...scenario,
              elevationById,
              offlineMap,
            };
            localStorage.setItem('theme', dark ? 'dark' : 'light');
            localStorage.setItem(
              'activitymap-ui-state',
              JSON.stringify({
                version: 1,
                state: {
                  position: {
                    longitude: 9.1,
                    latitude: 46.95,
                    zoom: 6.5,
                    bearing: 0,
                    pitch: 0,
                  },
                },
              }),
            );
          },
          {
            activities,
            scenario: s,
            dark: v.dark,
            elevationById,
            offlineMap: !liveMaps,
          },
        );

        const page = await context.newPage();
        page.setDefaultTimeout(30_000);
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        if (pinnedDay) {
          await page.clock.setFixedTime(
            new Date(`${pinnedDay}T12:00:00+01:00`),
          );
        }

        // Detail follows the real List → Show on map action, including navigation.
        const response = await page.goto(
          new URL(s.id === 'map-detail' ? '/list' : s.webPath, base).toString(),
          { waitUntil: 'domcontentloaded', timeout: 120_000 },
        );
        assert(
          response?.ok(),
          `Navigation failed for ${s.id}: ${response?.status()}`,
        );
        await page.waitForFunction(
          () =>
            window.__ACTIVITYMAP_GALLERY_READY__ === true ||
            Boolean(window.__ACTIVITYMAP_GALLERY_ERROR__),
          undefined,
          { timeout: 30_000 },
        );
        const bridgeError = await page.evaluate(
          () => window.__ACTIVITYMAP_GALLERY_ERROR__ ?? null,
        );
        assert.equal(
          bridgeError,
          null,
          `Gallery bridge failed for ${s.id}: ${bridgeError}`,
        );

        // Browser text scaling is an accessibility stress case, not an exact
        // equivalent of iOS Dynamic Type. Both are labelled in capture metadata.
        if (v.largeText)
          await page.addStyleTag({
            content: 'html { font-size: 24px !important; }',
          });
        await page.addStyleTag({
          content:
            'nextjs-portal, .tsqd-parent-container { display: none !important; }',
        });

        let framing;
        let elevationState = null;
        const loadedChecks = {};

        if (s.webPath === '/map') {
          if (s.id === 'map-detail') {
            await page.waitForFunction(
              () =>
                document.querySelector('[data-list-inspection-ready="true"]') &&
                document.querySelectorAll(
                  '#table-main tbody tr[data-activity-id]',
                ).length > 0,
            );
            const activity = activities.find(
              (a) => Number(a.id) === s.detailID,
            );
            await page
              .getByRole('button', {
                name: `Show on map: ${activity.name}`,
                exact: true,
              })
              .click();
          }
          await page.waitForFunction(
            () => !!window.__ACTIVITYMAP_GALLERY_MAP__,
            undefined,
            { timeout: 30_000 },
          );
          if (s.id === 'map-results') {
            const panel = page.locator('#map-route-panel');
            await panel.waitFor();
            await page.waitForFunction(
              (expected) =>
                document.querySelectorAll(
                  '#map-route-panel tbody tr[data-activity-id]',
                ).length === expected,
              s.selectedIDs.length,
            );
            loadedChecks.panelRowCount = s.selectedIDs.length;
            await panel
              .getByRole('button', { name: 'Fit selection', exact: true })
              .click();
          }
          if (s.id === 'map-detail') {
            const activity = activities.find(
              (a) => Number(a.id) === s.detailID,
            );
            const panel = page.locator('#map-route-panel');
            const detail = panel.getByRole('region', {
              name: 'Activity detail view',
            });
            await detail.getByText(activity.name, { exact: true }).waitFor();
            await panel
              .getByRole('button', {
                name: 'Back to selected activities',
                exact: true,
              })
              .waitFor();
            await panel
              .getByRole('button', { name: 'Fit route', exact: true })
              .waitFor();
            const expectedElevation =
              s.elevation ?? elevationById[String(s.detailID)];
            assert(
              expectedElevation?.distance?.length,
              `map-detail requires synthetic elevation samples for activity ${s.detailID}`,
            );
            await detail
              .getByRole('slider', { name: /^Elevation profile,/ })
              .waitFor();
            loadedChecks.elevationSlider = true;
            elevationState = 'loaded';
            loadedChecks.detailName = activity.name;
          }
          await page.waitForFunction(
            () => {
              const map = window.__ACTIVITYMAP_GALLERY_MAP__;
              return (
                map?.loaded() &&
                map.areTilesLoaded() &&
                !map.isMoving() &&
                !document.querySelector('[data-route-fit="pending"]')
              );
            },
            undefined,
            { timeout: 30_000 },
          );
          await page.evaluate(async () => {
            await document.fonts.ready;
            let previous = '',
              stableSince = performance.now();
            const started = performance.now();
            await new Promise((resolve, reject) => {
              function check() {
                const map = window.__ACTIVITYMAP_GALLERY_MAP__;
                const frame = JSON.stringify([
                  map.getCenter(),
                  map.getZoom(),
                  map.getPadding(),
                  map.getContainer().getBoundingClientRect(),
                  document
                    .querySelector('#map-route-panel')
                    ?.getBoundingClientRect(),
                ]);
                if (frame !== previous) {
                  previous = frame;
                  stableSince = performance.now();
                }
                if (performance.now() - stableSince >= 350) resolve();
                else if (performance.now() - started > 10000)
                  reject(new Error('Map/panel geometry did not settle'));
                else requestAnimationFrame(check);
              }
              check();
            });
          });
          const expectedRouted = activities.filter(
            (a) => a.map_summary_polyline || a.map_polyline,
          ).length;
          const renderedSourceCount = await page.evaluate(() => {
            const map = window.__ACTIVITYMAP_GALLERY_MAP__;
            const style = map?.getStyle();
            return Object.values(style?.sources ?? {})
              .filter((source) => source.type === 'geojson')
              .reduce(
                (max, source) =>
                  Math.max(max, source.data?.features?.length ?? 0),
                0,
              );
          });
          assert(
            renderedSourceCount >= expectedRouted,
            `Expected at least ${expectedRouted} routed features on map for ${s.id}, saw ${renderedSourceCount}`,
          );
          loadedChecks.routeFeatureCount = renderedSourceCount;

          if (s.selectedIDs.length) {
            const points = activities
              .filter((a) => s.selectedIDs.includes(Number(a.id)))
              .flatMap((a) =>
                polyline
                  .decode(a.map_summary_polyline || a.map_polyline || '')
                  .map(([lat, lng]) => [lng, lat]),
              );
            assert(points.length, `No route geometry for ${s.id}`);
            framing = await page.evaluate((coordinates) => {
              const map = window.__ACTIVITYMAP_GALLERY_MAP__;
              const rect = map.getContainer().getBoundingClientRect();
              const panel = document
                .querySelector('#map-route-panel')
                .getBoundingClientRect();
              const projected = coordinates.map((coordinate) =>
                map.project(coordinate),
              );
              const contained = projected.every(
                (p) =>
                  p.x >= 16 &&
                  p.x <= rect.width - 16 &&
                  p.y >= 16 &&
                  p.y <= rect.height - 16 &&
                  !(
                    p.x + rect.x > panel.left - 16 &&
                    p.x + rect.x < panel.right + 16 &&
                    p.y + rect.y > panel.top - 16 &&
                    p.y + rect.y < panel.bottom + 16
                  ),
              );
              const padding = map.getPadding();
              // The controlled map applies cameraForBounds without retaining map padding;
              // measure route coverage against the clear area beside/above the route panel.
              const isBottomPanel = panel.width >= rect.width * 0.6;
              const isSidePanel =
                !isBottomPanel && panel.left > rect.left + rect.width * 0.3;
              const clearWidth = isSidePanel
                ? Math.max(1, panel.left - rect.left)
                : rect.width - padding.left - padding.right;
              const clearHeight = isBottomPanel
                ? Math.max(1, panel.top - rect.top)
                : rect.height - padding.top - padding.bottom;
              const coverage = Math.max(
                (Math.max(...projected.map((p) => p.x)) -
                  Math.min(...projected.map((p) => p.x))) /
                  clearWidth,
                (Math.max(...projected.map((p) => p.y)) -
                  Math.min(...projected.map((p) => p.y))) /
                  clearHeight,
              );
              return {
                contained,
                coverage,
                zoom: map.getZoom(),
                padding,
                map: rect.toJSON(),
                panel: panel.toJSON(),
                pointCount: projected.length,
              };
            }, points);
            assert(
              framing.contained,
              `Route is clipped or covered in ${s.id}/${v.name}: ${JSON.stringify(framing)}`,
            );
            assert(
              framing.coverage > 0.6 || framing.zoom >= 15.99,
              `Route was not fitted in ${s.id}/${v.name}: ${JSON.stringify(framing)}`,
            );
          }
        } else if (s.webPath === '/list') {
          await page.waitForFunction(
            () =>
              document.querySelector('[data-list-inspection-ready="true"]') &&
              document.querySelectorAll(
                '#table-main tbody tr[data-activity-id]',
              ).length > 0,
          );
          const visibleRowCount = await page
            .locator('#table-main tbody tr[data-activity-id]')
            .count();
          loadedChecks.listRowCount = visibleRowCount;
          if (s.id === 'list') {
            assert.equal(
              visibleRowCount,
              activities.length,
              `Expected ${activities.length} rows in list/${v.name}, saw ${visibleRowCount}`,
            );
            if (s.selectedIDs.length) {
              await page
                .getByText(`${s.selectedIDs.length} selected`, { exact: true })
                .waitFor();
              loadedChecks.selectedCount = s.selectedIDs.length;
            }
          }
          if (s.id === 'list-detail' || s.id === 'list-no-route') {
            const activity = activities.find(
              (a) => Number(a.id) === s.detailID,
            );
            await page
              .locator(`#table-main [data-activity-id="${s.detailID}"]`)
              .getByText(activity.name, { exact: true })
              .first()
              .click();
            await page.waitForFunction(
              (wanted) =>
                location.pathname === '/list' &&
                new URL(location.href).searchParams.get('activity') === wanted,
              String(s.detailID),
            );
            const detail = page.locator('[data-detail-presentation]');
            await detail.waitFor();
            await detail.getByText(activity.name, { exact: true }).waitFor();
            loadedChecks.detailName = activity.name;
            if (s.id === 'list-detail') {
              assert(
                s.elevation?.distance?.length,
                'list-detail requires synthetic elevation samples in shared/gallery-scenarios.json',
              );
              await detail
                .getByRole('slider', { name: /^Elevation profile,/ })
                .waitFor();
              loadedChecks.elevationSlider = true;
              elevationState = 'loaded';
            } else {
              assert.equal(
                await detail
                  .getByRole('region', { name: 'Elevation profile' })
                  .count(),
                0,
                `Expected unavailable elevation profile to be omitted in list-no-route/${v.name}`,
              );
              const showOnMap = detail.getByRole('button', {
                name: /Show on map/i,
              });
              await showOnMap.waitFor();
              assert.equal(
                await showOnMap.isDisabled(),
                true,
                `Expected Show on map to be disabled in list-no-route/${v.name}`,
              );
              loadedChecks.elevationOmitted = true;
              loadedChecks.showOnMapDisabled = true;
              elevationState = 'unavailable';
            }
          }
          if (s.id === 'filters') {
            assert(
              visibleRowCount > 0 && visibleRowCount < activities.length,
              `Expected filtered row subset for "${s.search}" in filters/${v.name}, saw ${visibleRowCount} of ${activities.length}`,
            );
            // The text filter shows as a removable chip in Filters.
            const chip = page.getByRole('button', {
              name: `Remove text filter: ${s.search}`,
              exact: true,
            });
            if (!(await chip.isVisible()))
              await page
                .getByRole('button', { name: /^Filters(, \d+ active)?$/ })
                .first()
                .click();
            await chip.waitFor();
            loadedChecks.filterChip = s.search;
          }
        } else if (s.webPath === '/stats/tiles') {
          await page.locator('[data-tile-id]').first().waitFor();
          await page.waitForFunction(
            (expected) =>
              document.querySelectorAll('[data-tile-id]').length === expected,
            visibleStatsTiles.length,
          );
          assert.equal(
            await page
              .getByRole('alert')
              .filter({ hasText: /Could not load activity history/i })
              .count(),
            0,
            `Unexpected stats error alert in ${s.id}/${v.name}`,
          );
          loadedChecks.tileCount = visibleStatsTiles.length;
          const weeklyTile = page.locator('[data-tile-id="weeklyVolume"]');
          await weeklyTile.waitFor();
          if (s.id === 'stats') {
            const tileText = await weeklyTile.innerText();
            assert(
              /\bkm\b/i.test(tileText),
              `Expected loaded metric units in stats/${v.name}, saw: ${tileText}`,
            );
            loadedChecks.metricUnitsVisible = true;
          }
          if (s.id === 'stats-expanded') {
            const title = await weeklyTile.locator('h3').innerText();
            await weeklyTile
              .getByRole('button', { name: `Expand ${title}`, exact: true })
              .click();
            await page
              .getByRole('button', {
                name: 'Back to stats dashboard',
                exact: true,
              })
              .waitFor();
            const focus = page.locator('[data-stats-focus]:visible');
            await focus.waitFor();
            const chartBox = await focus.evaluate((element) => {
              let largest = null;
              for (const svg of element.querySelectorAll('svg')) {
                const rect = svg.getBoundingClientRect();
                if (
                  !largest ||
                  rect.width * rect.height > largest.width * largest.height
                ) {
                  largest = rect.toJSON();
                }
              }
              return largest;
            });
            assert(
              chartBox && chartBox.width > 100 && chartBox.height > 80,
              `Expanded stats chart did not render in ${s.id}/${v.name}: ${JSON.stringify(chartBox)}`,
            );
            loadedChecks.expandedTile = title;
            loadedChecks.chartRendered = true;
          }
        } else {
          throw new Error(`Unsupported gallery webPath: ${s.webPath}`);
        }

        // Verify loaded baseline state: no signed-out prompt or failure/retry UI.
        for (const forbidden of [
          'Connect with Strava',
          'No fixture response configured',
          'Could not load elevation data.',
          'Try again',
        ]) {
          assert.equal(
            await page.getByText(forbidden, { exact: false }).count(),
            0,
            `Unexpected "${forbidden}" in ${s.id}/${v.name}`,
          );
        }

        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        });
        assert.equal(
          errors.length,
          0,
          `Page errors in ${s.id}/${v.name}: ${errors.join('; ')}`,
        );
        const unexpectedBlocked = blockedRequests.filter(
          (entry) =>
            new URL(entry.url).hostname !== 'va.vercel-scripts.com' ||
            entry.method !== 'GET',
        );
        assert.deepEqual(
          unexpectedBlocked,
          [],
          `Unexpected blocked network requests in ${s.id}/${v.name}: ${JSON.stringify(unexpectedBlocked)}`,
        );

        const stem = `web-${s.id}--${v.name}`;
        await page.screenshot({
          path: join(runDir, `${stem}.jpg`),
          type: 'jpeg',
          quality: 85,
          animations: 'disabled',
        });
        writeFileSync(
          join(runDir, `${stem}.json`),
          JSON.stringify(
            {
              platform: 'web',
              scene: s.id,
              title: s.title,
              order,
              variant: v.name,
              width: v.width,
              height: v.height,
              dark: v.dark,
              appearance: v.dark ? 'dark' : 'light',
              timezone,
              locale,
              units: 'metric',
              library: libraryPath,
              fixtureHash,
              commit,
              dirty,
              browserVersion,
              isolatedServer: useIsolatedServer,
              selectedIDs: s.selectedIDs,
              detailID: s.detailID ?? null,
              elevationState,
              search: s.search ?? '',
              basemap: liveMaps ? 'maplibre' : 'offline',
              contentSize: v.largeText ? '150% browser text' : 'default',
              durationMs: Date.now() - started,
              framing,
              loadedChecks,
            },
            null,
            2,
          ),
        );
        console.log(`captured ${stem} (${Date.now() - started} ms)`);
      } finally {
        await context.close();
      }
    }
} finally {
  await browser?.close();
  await ownedServer?.stop();
}
