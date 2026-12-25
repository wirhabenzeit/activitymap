// Exercise the production Map result headers and detail Previous/Next controls.
// The fixture owns only its temporary route and uses an offline map style.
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
const output = resolve(process.argv[3] || '/tmp/activitymap-map-pace-order');
const fixtureRoot = resolve(import.meta.dirname, '..');
const gallery = JSON.parse(
  await readFile(
    join(
      fixtureRoot,
      'ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json',
    ),
    'utf8',
  ),
);
const scenarios = [
  {
    id: 'runs',
    sortLabel: 'Average pace',
    rows: [
      { id: 101, sport: 'Run', speed: 2.5, name: 'Keep slow run' },
      { id: 102, sport: 'Run', speed: 10 / 3, name: 'Keep middle run' },
      { id: 103, sport: 'Run', speed: 5, name: 'Keep fast run' },
    ],
    ascending: [103, 102, 101],
  },
  {
    id: 'swims',
    sortLabel: 'Average pace',
    rows: [
      { id: 201, sport: 'Swim', speed: 1, name: 'Keep slow swim' },
      { id: 202, sport: 'Swim', speed: 1.25, name: 'Keep middle swim' },
      { id: 203, sport: 'Swim', speed: 2, name: 'Keep fast swim' },
    ],
    ascending: [203, 202, 201],
  },
  {
    id: 'mixed-speed-control',
    sortLabel: 'Average speed',
    rows: [
      { id: 301, sport: 'Ride', speed: 4, name: 'Keep ride' },
      { id: 302, sport: 'Run', speed: 2.5, name: 'Keep run' },
      { id: 303, sport: 'Swim', speed: 1.25, name: 'Keep swim' },
    ],
    ascending: [303, 302, 301],
  },
  {
    id: 'filtered-runs',
    sortLabel: 'Average pace',
    search: 'Keep',
    rows: [
      { id: 401, sport: 'Run', speed: 2.5, name: 'Keep slow run' },
      { id: 402, sport: 'Run', speed: 10 / 3, name: 'Keep middle run' },
      { id: 403, sport: 'Run', speed: 5, name: 'Keep fast run' },
      { id: 404, sport: 'Run', speed: 10, name: 'Filtered out fast run' },
    ],
    ascending: [403, 402, 401],
  },
];

await prepareBrowserFixture(fixtureRoot, 'mapPace');
await mkdir(output, { recursive: true });
const report = { browser: null, scenarios: [], browserErrors: [] };
let browser;
let failure;
try {
  await waitForFixtureRoute(new URL('/map-pace-order-test', base), 300000);
  browser = await launchBrowser();
  report.browser = browser.version();
  for (const scenario of scenarios) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
      locale: 'en-US',
      timezoneId: 'Europe/Zurich',
    });
    const selectedIDs = scenario.rows.map((row) => row.id);
    const activities = scenario.rows.map((row) => ({
      ...gallery.activities[0],
      id: String(row.id),
      name: row.name,
      sport_type: row.sport,
      average_speed: row.speed,
    }));
    const evidence = await recordBrowserEvidence(context, {
      base,
      output: join(output, scenario.id),
    });
    await context.addInitScript(
      ({ activities, selectedIDs, search }) => {
        window.__ACTIVITYMAP_GALLERY__ = {
          activities,
          selectedIDs,
          search,
          offlineMap: true,
        };
        localStorage.setItem('theme', 'light');
        localStorage.removeItem('activitymap-ui-state');
      },
      { activities, selectedIDs, search: scenario.search ?? '' },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const panel = page.locator('#map-route-panel');
    const previous = panel.getByRole('button', {
      name: 'Previous activity',
      exact: true,
    });
    const next = panel.getByRole('button', {
      name: 'Next activity',
      exact: true,
    });
    const snapshot = () =>
      page.evaluate(() => window.__MAP_PACE_ORDER_TEST__.snapshot());
    const visibleIDs = () =>
      panel
        .locator('tbody tr[data-activity-id]')
        .evaluateAll((rows) =>
          rows.map((row) => Number(row.getAttribute('data-activity-id'))),
        );
    const waitForOrder = async (expected) => {
      await page.waitForFunction(
        (expected) =>
          JSON.stringify(
            [
              ...document.querySelectorAll(
                '#map-route-panel tbody tr[data-activity-id]',
              ),
            ].map((row) => Number(row.getAttribute('data-activity-id'))),
          ) === JSON.stringify(expected),
        expected,
      );
      assert.deepEqual(await visibleIDs(), expected);
    };
    const waitForActive = async (id) => {
      await page.waitForFunction(
        (id) =>
          window.__MAP_PACE_ORDER_TEST__.snapshot().highlighted === id &&
          document.querySelector('[data-detail-presentation]'),
        id,
      );
      assert.deepEqual((await snapshot()).selected, selectedIDs);
    };
    // The header counts the open activity in the order the rows are shown,
    // and keeps the group count for assistive technology and pointers.
    let shownOrder = [];
    const groupCount = scenario.search
      ? `${scenario.ascending.length} of ${selectedIDs.length} selected`
      : `${selectedIDs.length} selected`;
    const header = panel.locator('[data-selection-bar]');
    const positionLabel = header.locator('[data-selection-position]');
    const assertPosition = async (id) => {
      const expected = `${shownOrder.indexOf(id) + 1} of ${shownOrder.length}`;
      await page.waitForFunction(
        (expected) =>
          document.querySelector('#map-route-panel [data-selection-position]')
            ?.textContent === expected,
        expected,
      );
      assert.equal(
        await panel
          .getByRole('group', { name: 'Browse selected activities' })
          .evaluate(
            (group) =>
              document.getElementById(group.getAttribute('aria-describedby'))
                ?.textContent,
          ),
        expected,
        'The stepping controls are described by the position',
      );
      assert.equal(
        await header.locator('[data-selection-group-count]').textContent(),
        groupCount,
      );
      assert.equal(
        await positionLabel.evaluate((label) =>
          label.closest('[aria-live]')?.getAttribute('title'),
        ),
        groupCount,
      );
      assert.equal(
        await positionLabel.evaluate((label) =>
          label.closest('[aria-live]')?.getAttribute('aria-live'),
        ),
        'polite',
      );
    };
    const openRow = async (id) => {
      await panel.locator(`tbody tr[data-activity-id="${id}"]`).click();
      await waitForActive(id);
      await assertPosition(id);
    };
    const step = async (button, id) => {
      await button.click();
      await waitForActive(id);
      await assertPosition(id);
    };
    const backToResults = async () => {
      await panel
        .getByRole('button', {
          name: 'Back to selected activities',
          exact: true,
        })
        .click();
      await page
        .locator('[data-detail-presentation]')
        .waitFor({ state: 'hidden' });
      assert.equal(await positionLabel.count(), 0);
      assert.match((await header.textContent()) ?? '', new RegExp(groupCount));
    };

    try {
      const response = await page.goto(
        new URL('/map-pace-order-test', base).href,
        { timeout: 120000 },
      );
      assert(response?.ok(), `Navigation failed: ${response?.status()}`);
      await page.waitForFunction(() =>
        window.__ACTIVITYMAP_GALLERY_MAP__?.loaded(),
      );
      await waitForOrder(
        scenario.id === 'filtered-runs'
          ? [403, 402, 401]
          : [...selectedIDs].reverse(),
      );

      await panel
        .getByRole('button', { name: 'Choose columns', exact: true })
        .click();
      await page
        .getByRole('menuitemcheckbox', {
          name: 'Average speed',
          exact: true,
        })
        .click();
      await page.keyboard.press('Escape');
      assert.match(
        (await panel.locator('thead').first().textContent()) ?? '',
        new RegExp(scenario.sortLabel),
      );
      const sort = panel.getByRole('button', {
        name: 'Sort by Average speed / pace',
        exact: true,
      });
      await sort.waitFor({ state: 'visible' });

      for (const desc of [false, true]) {
        const expected = desc
          ? [...scenario.ascending].reverse()
          : scenario.ascending;
        for (let attempt = 0; attempt < 4; attempt++) {
          const current = (await snapshot()).sorting[0];
          if (current?.id === 'average_speed' && current.desc === desc) break;
          const before = JSON.stringify(current);
          await sort.click();
          await page.waitForFunction(
            (before) =>
              JSON.stringify(
                window.__MAP_PACE_ORDER_TEST__.snapshot().sorting[0],
              ) !== before,
            before,
          );
          assert(attempt < 3, 'Average speed/pace sort direction is reachable');
        }
        assert.deepEqual((await snapshot()).sorting, [
          { id: 'average_speed', desc },
        ]);
        await waitForOrder(expected);
        shownOrder = expected;

        const [first, middle, last] = expected;
        await openRow(first);
        assert(
          await previous.isDisabled(),
          'Previous is disabled at first row',
        );
        assert(await next.isEnabled(), 'Next is enabled at first row');
        await step(next, middle);
        assert(await previous.isEnabled(), 'Previous is enabled at middle row');
        assert(await next.isEnabled(), 'Next is enabled at middle row');
        await step(next, last);
        assert(await previous.isEnabled(), 'Previous is enabled at last row');
        assert(await next.isDisabled(), 'Next is disabled at last row');
        await step(previous, middle);
        assert(await previous.isEnabled());
        assert(await next.isEnabled());
        await step(previous, first);
        assert(await previous.isDisabled());
        assert(await next.isEnabled());
        await backToResults();
        await waitForOrder(expected);
        assert.deepEqual((await snapshot()).selected, selectedIDs);
      }

      if (scenario.search) {
        // The fixture has no 48 px filter rail, so 354 px is the Map's width
        // in the 402 px app. Every header control must share one row there,
        // with the position unclipped.
        await page.setViewportSize({ width: 354, height: 874 });
        await openRow(shownOrder[1]);
        const narrow = await header.evaluate((bar) => {
          const label = bar.querySelector('[data-selection-position]');
          return {
            // The 44 px controls; "Clear filters" sits in the caption line.
            tops: [...bar.querySelectorAll('button')]
              .map((button) => button.getBoundingClientRect())
              .filter((bounds) => bounds.height >= 44)
              .map((bounds) => bounds.top),
            height: bar.getBoundingClientRect().height,
            clipped: label.scrollWidth > label.clientWidth,
            overflow: bar.scrollWidth > bar.clientWidth,
          };
        });
        assert.equal(narrow.tops.length, 6, 'Back, Combine, steps, Fit, Clear');
        assert.equal(new Set(narrow.tops).size, 1, JSON.stringify(narrow));
        assert(narrow.height <= 49, JSON.stringify(narrow));
        assert(!narrow.clipped && !narrow.overflow, JSON.stringify(narrow));
        await page.screenshot({ path: join(output, 'narrow-detail.png') });
        await backToResults();
        await page.setViewportSize({ width: 1440, height: 1000 });

        assert.equal((await snapshot()).search, scenario.search);
        await page.evaluate(() => window.__MAP_PACE_ORDER_TEST__.setSearch(''));
        await page.waitForFunction(
          () =>
            document.querySelectorAll(
              '#map-route-panel tbody tr[data-activity-id]',
            ).length === 4,
        );
        assert.deepEqual((await snapshot()).selected, selectedIDs);
        assert((await visibleIDs()).includes(404));
      }
      assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`);
      report.scenarios.push({
        id: scenario.id,
        selectedIDs,
        filteredIDs: scenario.search ? scenario.ascending : selectedIDs,
        ascending: scenario.ascending,
        descending: [...scenario.ascending].reverse(),
        endpointsAndMiddleNeighbors: true,
        positionFollowsVisibleOrder: true,
        selectionPreserved: true,
      });
      console.log(
        `PASS ${scenario.id}: visible ascending/descending order, both endpoints, middle neighbors, position labels and preserved selection`,
      );
    } catch (error) {
      failure = error;
      report.browserErrors.push(...errors);
      throw error;
    } finally {
      await evidence?.finish(failure);
      await context.close();
    }
  }
  await writeFile(
    join(output, 'verification.json'),
    JSON.stringify(report, null, 2),
  );
  console.log(`Evidence: ${output}`);
} catch (error) {
  failure = error;
  throw error;
} finally {
  await browser?.close();
  await cleanupBrowserFixture(fixtureRoot, 'mapPace');
}
