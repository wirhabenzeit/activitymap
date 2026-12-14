// Run against this checkout's local Next dev server. Uses the real list, detail,
// sidebar and URL hook with fixture DTOs; creates/removes only its own test route.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { tsImport } from 'tsx/esm/api';

import {
  cleanupBrowserFixture,
  prepareBrowserFixture,
} from './quality/browser-fixtures.mjs';
import {
  launchBrowser,
  recordBrowserEvidence,
  selectVisibleText,
  waitForFixtureRoute,
} from './quality/browser-support.mjs';

const base = new URL(process.argv[2] || 'http://127.0.0.1:3000');
assert(
  ['localhost', '127.0.0.1'].includes(base.hostname),
  'Use a local dev server',
);
const output = resolve(process.argv[3] || '/tmp/activitymap-list-inspection');
const fixtureRoot = resolve(import.meta.dirname, '..');
await prepareBrowserFixture(fixtureRoot, 'list');
await mkdir(output, { recursive: true });
let browser;
let evidence;
let failure;
try {
  await waitForFixtureRoute(new URL('/list-inspection-test', base));
  browser = await launchBrowser();
  const errors = [];
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    locale: 'en-US',
    timezoneId: 'Europe/Zurich',
    hasTouch: true,
  });
  evidence = await recordBrowserEvidence(context, { base, output });
  await context.addInitScript(() => {
    localStorage.setItem('theme', 'light');
    localStorage.removeItem('activitymap-ui-state');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', (error) => errors.push(error.message));
  const path = '/list-inspection-test';
  const detail = page.locator('[data-detail-presentation]');
  const row = (id) => page.locator(`#table-main [data-activity-id="${id}"]`);
  const id = () => new URL(page.url()).searchParams.get('activity');
  const loaded = async (query = '') => {
    const response = await page.goto(new URL(path + query, base).href, {
      timeout: 120000,
    });
    assert(response?.ok(), `Navigation failed: ${response?.status()}`);
    await page.waitForFunction(
      () =>
        document.querySelector('[data-list-inspection-ready="true"]') &&
        document.querySelectorAll('#table-main tbody tr[data-activity-id]')
          .length > 0,
    );
    await page.addStyleTag({
      content:
        'nextjs-portal, .tsqd-parent-container { display:none !important; }',
    });
  };
  const waitID = async (wanted) => {
    await page.waitForFunction(
      (wanted) =>
        new URL(location.href).searchParams.get('activity') === wanted,
      wanted,
    );
  };
  const assertMode = async (mode) => {
    await page.waitForFunction(
      (mode) =>
        document
          .querySelector('[data-detail-presentation]')
          ?.getAttribute('data-detail-presentation') === mode,
      mode,
    );
  };
  const enterSubmenu = async (triggerName, choice) => {
    const trigger = page.getByRole('menuitem', {
      name: triggerName,
      exact: true,
    });
    const menu = page.getByRole('menu').filter({ has: choice });
    const triggerBounds = await trigger.boundingBox();
    const menuBounds = await menu.boundingBox();
    assert(triggerBounds && menuBounds);
    // Enter across the shared row before moving to a different submenu row.
    // A single diagonal mouse jump can leave Radix's pointer grace corridor.
    await page.mouse.move(
      (await menu.getAttribute('data-side')) === 'left'
        ? menuBounds.x + menuBounds.width - 2
        : menuBounds.x + 2,
      Math.max(
        menuBounds.y + 2,
        Math.min(
          menuBounds.y + menuBounds.height - 2,
          triggerBounds.y + triggerBounds.height / 2,
        ),
      ),
      { steps: 8 },
    );
  };
  const { scenarios } = JSON.parse(
    await readFile(
      new URL('../shared/gallery-scenarios.json', import.meta.url),
      'utf8',
    ),
  );
  const { detailID, elevation } = scenarios.find(
    (scene) => scene.id === 'list-detail',
  );
  const firstID = String(detailID);
  const noRouteID = String(
    scenarios.find((scene) => scene.id === 'list-no-route').detailID,
  );
  const { encodeStreamSummary } = await tsImport(
    '../src/lib/streams/compact-summary.ts',
    import.meta.url,
  );
  const { makeEnvelope } = await tsImport(
    '../src/contracts/v1/envelope.ts',
    import.meta.url,
  );
  const profile = detail.getByRole('slider', { name: /^Elevation profile,/ });
  const response = makeEnvelope({
    activity_id: firstID,
    metadata: {
      generation: 'list-fixture',
      revision: '1',
      state: 'current',
      fetch_status: 'succeeded',
      available_types: ['distance', 'altitude'],
      fetched_at: '2026-09-22T12:00:00.000Z',
      expires_at: null,
    },
    summary: encodeStreamSummary({
      version: 1,
      basis: 'distance',
      ...elevation,
    }),
    last_error: null,
    next_retry_at: null,
  });
  // Exercise manual recovery once. Keep every other endpoint behind the fixture guard.
  let failNextProfile = true;
  await page.route(
    new URL('/api/v1/activities/' + firstID + '/streams/summary/compact', base)
      .href,
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (failNextProfile) {
        failNextProfile = false;
        return route.fulfill({ status: 500, json: {} });
      }
      return route.fulfill({ json: response });
    },
  );
  await page.route(
    new URL(
      '/api/v1/activities/' + noRouteID + '/streams/summary/compact',
      base,
    ).href,
    (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ status: 404, json: {} })
        : route.fallback(),
  );
  for (const [width, height, mode] of [
    [1440, 1000, 'panel'],
    [1024, 768, 'panel'],
    [820, 1180, 'push'],
    [760, 768, 'push'],
    [402, 874, 'push'],
  ]) {
    await page.setViewportSize({ width, height });
    await loaded();
    await row(firstID).focus();
    const history = await page.evaluate(
      () => window.navigation.currentEntry.index,
    );
    await page.keyboard.press('Enter');
    await waitID(firstID);
    await assertMode(mode);
    assert.equal(
      await page.evaluate(() => window.navigation.currentEntry.index),
      history + 1,
    );
    assert(
      await page.evaluate(
        () => !!window.history.state.activityListDetail?.returnTo,
      ),
    );
    assert.equal(
      await page
        .locator('#table-main')
        .evaluate((table) => !!table.closest('[inert]')),
      mode === 'push',
    );
    if (mode === 'panel') {
      assert.equal(await row(firstID).getAttribute('data-state'), 'false');
      assert.equal(await row(firstID).getAttribute('aria-current'), 'true');
      assert.notEqual(
        await row(firstID).evaluate(
          (row) => getComputedStyle(row.cells[0]).boxShadow,
        ),
        'none',
        'Inspection has a leading marker distinct from selection',
      );
      const geometry = await page.evaluate(() => {
        const panel = document
          .querySelector('[data-detail-presentation]')
          .getBoundingClientRect();
        const table = document
          .querySelector('#table-main')
          .getBoundingClientRect();
        return {
          panel: panel.toJSON(),
          table: table.toJSON(),
          columns:
            document.querySelector('#table-main').style.gridTemplateColumns,
        };
      });
      assert(geometry.panel.width >= 420 && geometry.panel.width <= 520);
      assert(geometry.table.right <= geometry.panel.left + 1);
      // Date stays visible despite its lower position in the column catalogue.
      assert(
        (await page
          .locator('#table-main thead')
          .getByRole('button', { name: 'Date' })
          .count()) ||
          (await page.locator('#table-main thead svg.lucide-calendar').count()),
      );
    }
    if (width === 1440) {
      const elevation = detail.getByRole('region', {
        name: 'Elevation profile',
      });
      await elevation
        .getByText('Could not load elevation data.', { exact: true })
        .waitFor();
      await elevation
        .getByRole('button', { name: 'Try again', exact: true })
        .click();
    }
    await profile.waitFor();
    assert.equal(await profile.getAttribute('aria-valuemax'), '9');
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await page.screenshot({
      path: join(output, `web-list-detail--${width}x${height}.png`),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await waitID(null);
    await page.waitForFunction(
      () => !document.querySelector('[data-detail-presentation]'),
    );
    assert.equal(
      await page.evaluate(() =>
        document.activeElement?.getAttribute('data-activity-id'),
      ),
      firstID,
    );
    console.log(
      `PASS ${width}x${height}: ${mode}, URL history, keyboard open/close, focus return`,
    );
  }

  for (const [width, height] of [
    [402, 874],
    [820, 1180],
  ]) {
    await page.setViewportSize({ width, height });
    await loaded();
    await row(noRouteID).click();
    await waitID(noRouteID);
    await detail.getByText('Average pace', { exact: true }).first().waitFor();
    await detail
      .getByRole('region', { name: 'Elevation profile' })
      .waitFor({ state: 'hidden' });
    const pace = detail.locator('dl').first().locator('dd').last();
    assert.match(await pace.innerText(), /2:42/);
    assert(
      await pace.evaluate(
        (element) =>
          element.offsetHeight <=
          parseFloat(getComputedStyle(element).lineHeight) + 1,
      ),
      'Swim pace fits one line',
    );
    assert.equal(await profile.count(), 0);
    assert(
      await detail.getByRole('button', { name: /^Show on map:/ }).isDisabled(),
    );
    await page.screenshot({
      path: join(output, `web-list-no-route--${width}x${height}.png`),
      animations: 'disabled',
    });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '150%';
    });
    assert(
      await pace.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return (
          element.scrollWidth <= element.clientWidth + 1 &&
          bounds.left >= 0 &&
          bounds.right <= window.innerWidth
        );
      }),
      'Enlarged swim pace stays inside the detail viewport',
    );
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '';
    });
    await page.keyboard.press('Escape');
    await waitID(null);
    await detail.waitFor({ state: 'hidden' });
    const combine = page.getByRole('button', {
      name: 'Combine selections',
      exact: true,
    });
    await combine.click();
    const pick = row(firstID).getByRole('button', {
      name: 'Select Lunch Ride',
      exact: true,
    });
    await pick.dblclick();
    await pick.waitFor();
    assert.equal(
      await page.getByRole('dialog').count(),
      0,
      'Double-clicking selection must not open Edit',
    );
    for (const scale of [100, 150]) {
      await page.evaluate(async (scale) => {
        document.documentElement.style.fontSize = scale + '%';
        await document.fonts.ready;
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      }, scale);
      const label = `${width}px at ${scale}% text`;
      assert(
        await page.locator('#table-main').evaluate((table) => {
          const scroller = table.parentElement;
          return (
            scroller.scrollWidth <= scroller.clientWidth + 1 &&
            document.documentElement.scrollWidth <= window.innerWidth
          );
        }),
        `Fit width has no horizontal overflow at ${label}`,
      );
      for (const [activityID, name] of [
        [firstID, 'Lunch Ride'],
        ['20265394210', 'Lunch Run'],
      ]) {
        const activity = row(activityID);
        assert(
          await activity
            .getByText(name, { exact: true })
            .evaluate(
              (element) =>
                element.clientWidth > 0 &&
                element.scrollWidth <= element.clientWidth + 1,
            ),
          `${name} is fully readable at ${label}`,
        );
        for (const action of [`Select ${name}`, `Show on map: ${name}`]) {
          await activity
            .getByRole('button', { name: action, exact: true })
            .click({ trial: true });
        }
      }
    }
    await combine.click();
    console.log(
      `PASS ${width}x${height}: Fit width names and row actions at default and enlarged text`,
    );
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  await loaded('?dense=1');
  const widthLabels = ['Fit width', 'Pinned columns', 'Free scrolling'];
  const widthButton = (label) =>
    page.locator('#table-main thead').getByRole('button', {
      name: new RegExp(`^${label}\\. Switch to:`),
    });
  const assertWidthBehavior = async (label) => {
    await widthButton(label).waitFor();
    const geometry = await page.locator('#table-main').evaluate((table) => {
      const scroller = table.parentElement;
      const name = table
        .querySelector('[aria-label="Sort by Name"]')
        .closest('th');
      scroller.scrollLeft = 0;
      const before = name.getBoundingClientRect().left;
      scroller.scrollLeft = 120;
      const moved = before - name.getBoundingClientRect().left;
      const result = {
        overflowX: getComputedStyle(scroller).overflowX,
        scrollLeft: scroller.scrollLeft,
        namePosition: getComputedStyle(name).position,
        moved,
      };
      scroller.scrollLeft = 0;
      return result;
    });
    if (label === 'Fit width') {
      assert.equal(geometry.overflowX, 'hidden');
      await page
        .locator('#table-main')
        .getByRole('button', {
          name: 'Sort by Date',
          exact: true,
        })
        .waitFor();
    } else {
      assert.notEqual(geometry.overflowX, 'hidden');
      assert(
        geometry.scrollLeft > 0,
        'Scrolling modes expose overflowing columns',
      );
      if (label === 'Pinned columns') {
        assert.equal(geometry.namePosition, 'sticky');
        assert(
          Math.abs(geometry.moved) < 1,
          'Pin keeps Name fixed while scrolling',
        );
        await assertPinnedCoverage();
      } else {
        assert.notEqual(geometry.namePosition, 'sticky');
        assert(geometry.moved > 0, 'Scroll lets Name move with the table');
      }
    }
  };
  const assertPinnedCoverage = async () => {
    const coverage = await page.locator('#table-main').evaluate((table) => {
      const scroller = table.parentElement;
      scroller.scrollLeft = 140;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      const cells = [
        table.querySelector('thead th'),
        table.querySelector('tbody tr[aria-current="true"] td'),
        table.querySelector('tbody tr[data-activity-id="204"] td'),
      ];
      const inspected = table.querySelector('tbody tr[aria-current="true"]');
      if (
        getComputedStyle(inspected.cells[0]).backgroundColor !==
        getComputedStyle(inspected.cells[1]).backgroundColor
      ) {
        throw new Error(
          'Pinned Name retains the same inspection tint as the other cells',
        );
      }
      const result = cells.map((cell) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = getComputedStyle(cell).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        const bounds = cell.getBoundingClientRect();
        return {
          alpha: context.getImageData(0, 0, 1, 1).data[3],
          coversScrollingCells:
            document
              .elementFromPoint(
                bounds.right - 12,
                bounds.top + bounds.height / 2,
              )
              ?.closest('td, th') === cell,
        };
      });
      scroller.scrollLeft = 0;
      return result;
    });
    for (const cell of coverage) {
      assert.equal(
        cell.alpha,
        255,
        'Pinned cells fully cover content underneath',
      );
      assert(
        cell.coversScrollingCells,
        'Pinned cells paint above scrolling cells',
      );
    }
  };
  for (const [index, label] of widthLabels.entries()) {
    await widthButton(label).waitFor();
    await row(205).click();
    await waitID('205');
    await assertMode('panel');
    await assertWidthBehavior(label);
    await page.setViewportSize({ width: 760, height: 768 });
    await assertMode('push');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await assertMode('panel');
    await assertWidthBehavior(label);
    await widthButton(label).click();
    const next = widthLabels[(index + 1) % widthLabels.length];
    await assertWidthBehavior(next);
    await page
      .getByRole('button', {
        name: 'Close activity details',
        exact: true,
      })
      .click();
    await waitID(null);
    await widthButton(next).waitFor();
  }
  // The menu reflects the same mode and can change it with detail open too.
  await row(205).click();
  await waitID('205');
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Scrolling', exact: true }).hover();
  assert.equal(
    await page
      .getByRole('menuitemradio', {
        name: 'Fit width',
        exact: true,
      })
      .getAttribute('aria-checked'),
    'true',
  );
  const scrollFreelyOption = page.getByRole('menuitemradio', {
    name: 'Free scrolling',
    exact: true,
  });
  await enterSubmenu('Scrolling', scrollFreelyOption);
  await scrollFreelyOption.click();
  await page.waitForFunction(() => !document.querySelector('[role="menu"]'));
  assert.equal(id(), '205', 'Changing the width mode leaves detail open');
  await assertWidthBehavior('Free scrolling');
  await page
    .getByRole('button', {
      name: 'Close activity details',
      exact: true,
    })
    .click();
  await waitID(null);
  await widthButton('Free scrolling').click(); // Restore Fit for the remaining checks.
  await widthButton('Fit width').waitFor();
  console.log(
    'PASS Fit/Pin/Scroll survive opening, resize and closing; header and menu changes take effect',
  );

  await widthButton('Fit width').click();
  await page
    .getByRole('button', { name: 'Combine selections', exact: true })
    .click();
  await row(205).click();
  await waitID('205');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }, theme);
    for (const selected of [false, true]) {
      if (selected) {
        await row(205)
          .getByRole('button', { name: /^(Select|Deselect) Activity 205$/ })
          .click();
        await page.waitForFunction(
          () =>
            document
              .querySelector('#table-main [data-activity-id="205"]')
              ?.getAttribute('data-state') === 'selected',
        );
      }
      await assertPinnedCoverage();
      await page.locator('#table-main').evaluate((table) => {
        table.parentElement.scrollLeft = 140;
      });
      await page.screenshot({
        path: join(
          output,
          `web-list-pinned--${theme}${selected ? '-selected' : ''}.png`,
        ),
      });
    }
    await row(205)
      .getByRole('button', { name: /^(Select|Deselect) Activity 205$/ })
      .click();
  }
  await page.evaluate(() => {
    document.documentElement.classList.remove('dark');
    document.querySelector('#table-main').parentElement.scrollLeft = 0;
  });
  await page
    .getByRole('button', { name: 'Close activity details', exact: true })
    .click();
  await waitID(null);
  await widthButton('Pinned columns').click();
  await widthButton('Free scrolling').click();
  await widthButton('Fit width').waitFor();
  console.log(
    'PASS pinned header, inspected and selected cells cover scrolled content in light/dark themes',
  );

  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Metrics', exact: true }).hover();
  const dateOption = page.getByRole('menuitemcheckbox', {
    name: 'Date',
    exact: true,
  });
  await enterSubmenu('Metrics', dateOption);
  await dateOption.click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  assert.equal(
    await page
      .locator('#table-main')
      .getByRole('button', { name: 'Sort by Date', exact: true })
      .count(),
    0,
  );
  await row(205).click();
  await waitID('205');
  assert.equal(
    await page
      .locator('#table-main')
      .getByRole('button', { name: 'Sort by Date', exact: true })
      .count(),
    1,
  );
  await page
    .getByRole('button', { name: 'Go to next page', exact: true })
    .click();
  await row(5).waitFor();
  assert.equal(await row(205).count(), 0);
  await page.keyboard.press('Escape');
  await waitID(null);
  await row(205).waitFor();
  assert.equal(
    await page.evaluate(() =>
      document.activeElement?.getAttribute('data-activity-id'),
    ),
    '205',
  );
  assert.equal(
    await page
      .locator('#table-main')
      .getByRole('button', { name: 'Sort by Date', exact: true })
      .count(),
    0,
  );
  await page
    .locator('#table-main')
    .getByRole('button', { name: 'Sort by Name', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('#table-main tbody tr')
        ?.getAttribute('data-activity-id') === '1',
  );
  await row(2).click();
  await waitID('2');
  await page.keyboard.press('ArrowDown');
  await waitID('3');
  await page.keyboard.press('Escape');
  await waitID(null);
  assert.equal(
    await page
      .locator('#table-main tbody tr')
      .first()
      .getAttribute('data-activity-id'),
    '1',
  );
  await row(100).focus();
  const inspectedRowIsVisible = () =>
    row(100).evaluate((element) => {
      const scroller = element.closest('table').parentElement;
      const bounds = scroller.getBoundingClientRect();
      const header = scroller.querySelector('thead').getBoundingClientRect();
      const item = element.getBoundingClientRect();
      return item.top >= header.bottom && item.bottom <= bounds.bottom;
    });
  assert(
    await inspectedRowIsVisible(),
    'Focused row is visible before inspection',
  );
  await page.keyboard.press('Enter');
  await waitID('100');
  await page.waitForFunction(
    () =>
      document
        .querySelector('#table-main [data-activity-id="100"]')
        ?.getAttribute('aria-current') === 'true',
  );
  // Opening reserves the saved-hidden Date column and styles the inspected row.
  // These layout changes can anchor scroll differently across platforms. Closing
  // must retain the settled open offset exactly and return focus to that row.
  const scrollBeforeClose = await row(100).evaluate(async (element) => {
    await document.fonts.ready;
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    return element.closest('table').parentElement.scrollTop;
  });
  assert(await inspectedRowIsVisible(), 'Inspected row stays visible');
  await page.keyboard.press('Escape');
  await waitID(null);
  await detail.waitFor({ state: 'detached' });
  assert.equal(
    await page.evaluate(() =>
      document.activeElement?.getAttribute('data-activity-id'),
    ),
    '100',
    'Closing returns keyboard focus to the inspected row',
  );
  assert(await inspectedRowIsVisible(), 'Returned row stays visible');
  assert.equal(
    await page
      .locator('#table-main')
      .evaluate((table) => table.parentElement.scrollTop),
    scrollBeforeClose,
    'Closing retains the exact settled inspection scroll offset',
  );
  console.log(
    'PASS saved columns, sorted stepping order, retained scroll and focus after paging away',
  );
  await loaded('?dense=1&other=keep#anchor');
  const history = await page.evaluate(
    () => window.navigation.currentEntry.index,
  );
  await row(6).focus(); // Last row of page 1 (descending ID, 200 per page).
  await page.keyboard.press('Enter');
  await waitID('6');
  await page.keyboard.press('ArrowDown');
  await waitID('5');
  await row(5).waitFor();
  assert.equal(await row(6).count(), 0);
  assert.equal(await row(5).getAttribute('aria-current'), 'true');
  await page.keyboard.press('ArrowUp');
  await waitID('6');
  await row(6).waitFor();
  const inView = await row(6).evaluate((row) => {
    const scroller = document.querySelector('#table-main').parentElement;
    const bounds = scroller.getBoundingClientRect(),
      item = row.getBoundingClientRect();
    return item.bottom <= bounds.bottom + 1 && item.top >= bounds.top;
  });
  assert(inView, 'Stepping scrolls inspected row into view');
  await page
    .getByRole('button', { name: 'Previous activity', exact: true })
    .click();
  await waitID('7');
  await row(205).click();
  await waitID('205');
  assert.equal(await detail.count(), 1, 'Inspectors never stack');
  assert.equal(
    await page.evaluate(() => window.navigation.currentEntry.index),
    history + 1,
  );
  assert.equal(new URL(page.url()).searchParams.get('other'), 'keep');
  assert.equal(new URL(page.url()).hash, '#anchor');
  await page.reload();
  await assertMode('panel');
  assert.equal(id(), '205');
  await page.setViewportSize({ width: 760, height: 768 });
  await assertMode('push');
  assert.equal(id(), '205');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await assertMode('panel');
  assert.equal(id(), '205', 'Resizing retains the inspected activity');
  assert.equal(
    await page.evaluate(() => window.navigation.currentEntry.index),
    history + 1,
  );
  assert.equal(
    await page
      .locator('#table-main')
      .evaluate((table) => !!table.closest('[inert]')),
    false,
    'Widening restores the interactive list',
  );
  await row(204).click();
  await waitID('204');
  await row(205).click();
  await waitID('205');
  await page.keyboard.press('Escape');
  await waitID(null);
  await row(205).focus();
  await page.keyboard.press('Enter');
  await assertMode('panel');
  const actions = detail.getByRole('region', { name: 'Activity actions' });
  const shareAction = actions.getByRole('button', { name: /^Share activity / });
  await shareAction.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').waitFor();
  // Focus a plain button: ArrowDown on the expiry picker opens its own popup,
  // whose first Escape correctly closes that popup before the dialog.
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Create link', exact: true })
    .focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(id(), '205');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(id(), '205', 'Escape in Share only dismisses the dialog');
  assert.equal(
    await shareAction.evaluate((element) => element === document.activeElement),
    true,
    'Share restores its visible action button',
  );
  const editAction = actions.getByRole('button', { name: /^Edit / });
  await editAction.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('ArrowDown');
  assert.equal(id(), '205');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(id(), '205', 'Escape in Edit only dismisses the dialog');
  assert.equal(
    await editAction.evaluate((element) => element === document.activeElement),
    true,
    'Edit restores its visible action button',
  );
  assert(
    await detail
      .getByRole('button', { name: 'Show on map: Activity 205', exact: true })
      .isEnabled(),
  );
  console.log(
    'PASS Share and Edit keep their own keyboard handling and restore focus',
  );
  console.log(
    'PASS stepping across pages, one inspector, reload, query preservation and list restoration on widening',
  );

  // Selection survives an inspection round trip; sorting and filtering define
  // stepping order, including when a saved hidden Date column is overridden.
  await page.keyboard.press('Escape');
  await waitID(null);
  const combineControl = page.getByRole('button', {
    name: 'Combine selections',
    exact: true,
  });
  if ((await combineControl.getAttribute('aria-pressed')) !== 'true')
    await combineControl.click();
  await row(205)
    .getByRole('button', { name: /^(Select|Deselect) Activity 205$/ })
    .click();
  const selectedBefore = await row(205).getAttribute('data-state');
  // Header search narrows the rows as you type, like a text filter, and
  // stays open while a detail is inspected.
  await page.getByTestId('header-search-button').click();
  const search = page.getByLabel('Find activities or places', {
    exact: true,
  });
  await search.fill('Activity 00');
  await row(9).waitFor();
  await row(9).click();
  await waitID('9');
  await page
    .getByRole('button', { name: 'Next activity', exact: true })
    .click();
  await waitID('8');
  await search.focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(id(), '8', 'Editing filters must not step the inspector');
  await search.fill('Activity 205');
  await waitID(null);
  assert.equal(await row(205).getAttribute('data-state'), selectedBefore);
  console.log(
    'PASS selection independence, filter stepping order and filter dismissal',
  );

  // Row context menus act on one activity (#383). Right-click, Shift+F10 and
  // Escape must leave selection, Combine and inspection alone and return focus
  // to the originating row, including for a row outside the selected group.
  await search.fill('');
  await page.keyboard.press('Escape');
  await loaded();
  const rowMenu = page.getByTestId('activity-row-menu');
  const selectionOf = () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '#table-main tbody tr[data-state="selected"]',
        ),
      ].map((element) => element.getAttribute('data-activity-id')),
    );
  // Radix restores focus one task after the menu unmounts.
  const focusedRow = async (wanted) => {
    await page
      .waitForFunction(
        (wanted) =>
          document.activeElement?.getAttribute('data-activity-id') === wanted,
        wanted,
        { timeout: 2000 },
      )
      .catch(() => undefined);
    return page.evaluate(() =>
      document.activeElement?.getAttribute('data-activity-id'),
    );
  };
  const settleRowMenu = async () => {
    await rowMenu.waitFor();
    await page.waitForFunction(() => {
      const menu = document.querySelector('[data-testid="activity-row-menu"]');
      return (
        menu !== null &&
        menu
          .getAnimations({ subtree: true })
          .every(
            (animation) =>
              animation.playState === 'finished' ||
              animation.playState === 'idle',
          )
      );
    });
  };
  const assertExactRowFocus = async (wanted) => {
    await page.waitForFunction(
      (wanted) =>
        document.activeElement?.getAttribute('data-activity-id') === wanted,
      wanted,
      { timeout: 2000 },
    );
    assert.equal(
      await row(wanted).evaluate(
        (element) => element === document.activeElement,
      ),
      true,
      `Focus must be the live originating row ${wanted}`,
    );
  };
  const assertMenuFits = async (width, height, label) => {
    await settleRowMenu();
    const box = await rowMenu.boundingBox();
    assert(
      box &&
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= width + 1 &&
        box.y + box.height <= height + 1,
      `${label}: row menu exceeds ${width}x${height}: ${JSON.stringify(box)}`,
    );
    const items = await rowMenu.getByRole('menuitem').evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          label: node.textContent?.trim(),
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        };
      }),
    );
    assert(items.length >= 4, `${label}: expected all row actions`);
    for (const item of items)
      assert(
        item.x >= 0 &&
          item.x + item.width <= width + 1 &&
          item.y >= 0 &&
          item.y + item.height <= height + 1 &&
          item.width > 0 &&
          item.height > 0,
        `${label}: ${item.label} is clipped: ${JSON.stringify(item)}`,
      );
  };
  // A pointer or touch event must keep the native menu for browser-owned
  // targets inside a row: links, fields and selected text.
  const nativeContextMenuKept = async (locator, label) => {
    assert.equal(await rowMenu.count(), 0, `${label}: menu already open`);
    const prevented = await locator.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const event = new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: rect.left + 2,
        clientY: rect.top + 2,
      });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(prevented, false, `${label} must keep the browser menu`);
    assert.equal(
      await rowMenu.count(),
      0,
      `${label} must not open the row menu`,
    );
  };
  const combineToggle = page.getByRole('button', {
    name: 'Combine selections',
    exact: true,
  });
  const [menuA, menuB] = await page.evaluate(() =>
    [...document.querySelectorAll('#table-main tbody tr[data-activity-id]')]
      .slice(0, 2)
      .map((element) => element.getAttribute('data-activity-id')),
  );
  if ((await combineToggle.getAttribute('aria-pressed')) !== 'true')
    await combineToggle.click();
  await row(menuA)
    .getByRole('button', { name: /^(Select|Deselect) / })
    .click();
  await page.waitForFunction(
    (wanted) =>
      document
        .querySelector(`#table-main [data-activity-id="${wanted}"]`)
        ?.getAttribute('data-state') === 'selected',
    menuA,
  );
  for (const combine of ['true', 'false']) {
    if ((await combineToggle.getAttribute('aria-pressed')) !== combine)
      await combineToggle.click();
    const selection = await selectionOf();
    if (combine === 'true')
      assert(selection.includes(menuA), 'Row menu fixture must select a row');
    for (const target of [menuA, menuB]) {
      await row(target).getByRole('cell').nth(2).click({ button: 'right' });
      await rowMenu.waitFor();
      if (combine === 'true' && target === menuB) {
        await page.waitForFunction(
          () =>
            document
              .querySelector('[data-testid="activity-row-menu"]')
              ?.getAnimations().length === 0,
        );
        await page.screenshot({ path: join(output, 'web-list-row-menu.png') });
      }
      for (const name of [
        /^Show on map/,
        /^Edit/,
        /^Download GPX/,
        /^Share activity/,
      ])
        assert.equal(
          await rowMenu.getByRole('menuitem', { name }).count(),
          1,
          `Row menu item ${name}`,
        );
      await page.keyboard.press('Escape');
      await rowMenu.waitFor({ state: 'detached' });
      assert.equal(await focusedRow(target), target);
      await assertExactRowFocus(target);
      assert.equal(id(), null, 'A row menu must not inspect its row');
      assert.deepEqual(await selectionOf(), selection);
      assert.equal(await combineToggle.getAttribute('aria-pressed'), combine);
    }
  }
  // Keyboard invocation starts on the first item, like a native menu.
  for (const key of ['Shift+F10', 'ContextMenu']) {
    await row(menuB).focus();
    await page.keyboard.press(key);
    await rowMenu.waitFor();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('role') === 'menuitem',
    );
    assert.match(
      await page.evaluate(() => document.activeElement?.textContent ?? ''),
      /^Show on map/,
      `${key} focuses the first action`,
    );
    await page.keyboard.press('Escape');
    await rowMenu.waitFor({ state: 'detached' });
    assert.equal(await focusedRow(menuB), menuB);
    await assertExactRowFocus(menuB);
  }
  // An open inspector stays on its activity while another row's menu is used.
  await row(menuA).click();
  await waitID(menuA);
  await row(menuB).getByRole('cell').nth(2).click({ button: 'right' });
  await rowMenu.waitFor();
  await page.keyboard.press('Escape');
  await rowMenu.waitFor({ state: 'detached' });
  assert.equal(id(), menuA);
  await page.keyboard.press('Escape');
  await waitID(null);
  // Edit opens from the menu; closing it returns focus to the row.
  await row(menuB).getByRole('cell').nth(2).click({ button: 'right' });
  await rowMenu.getByRole('menuitem', { name: /^Edit/ }).click();
  const editor = page.getByRole('dialog');
  await editor.waitFor();
  await page.keyboard.press('Escape');
  await editor.waitFor({ state: 'detached' });
  await page.waitForFunction(
    (wanted) =>
      document.activeElement?.getAttribute('data-activity-id') === wanted,
    menuB,
  );
  // Sharing opens the existing single-activity link flow, not a download.
  await row(menuB).getByRole('cell').nth(2).click({ button: 'right' });
  await rowMenu.getByRole('menuitem', { name: /^Share activity/ }).click();
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await focusedRow(menuB), menuB);
  // Routeless activities cannot download a GPX file or frame a route.
  await row(noRouteID).scrollIntoViewIfNeeded();
  await row(noRouteID).getByRole('cell').nth(2).click({ button: 'right' });
  await rowMenu.waitFor();
  for (const name of [/^Show on map/, /^Download GPX/])
    assert.equal(
      await rowMenu
        .getByRole('menuitem', { name })
        .getAttribute('aria-disabled'),
      'true',
      `Routeless ${name}`,
    );
  await page.keyboard.press('Escape');
  await rowMenu.waitFor({ state: 'detached' });
  assert.equal(await focusedRow(noRouteID), noRouteID);
  // Touch emulation. A short tap keeps the existing row behaviour; a browser
  // that reports a long press as contextmenu opens the same menu. No custom
  // long-press timer may fire without that event.
  await row(menuB).scrollIntoViewIfNeeded();
  const touchBox = await row(menuB).getByRole('cell').nth(1).boundingBox();
  assert(touchBox);
  await page.touchscreen.tap(
    touchBox.x + touchBox.width / 2,
    touchBox.y + touchBox.height / 2,
  );
  await waitID(menuB);
  await page.keyboard.press('Escape');
  await waitID(null);
  const touchResult = await row(menuB).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const event = new PointerEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      buttons: 2,
      clientX: rect.left + 40,
      clientY: rect.top + 20,
      pointerType: 'touch',
    });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(touchResult, true, 'Touch contextmenu opens the row menu');
  await settleRowMenu();
  assert.equal(
    await page.evaluate(
      () => document.activeElement?.getAttribute('role') === 'menuitem',
    ),
    false,
    'A touch menu does not jump focus into the first item',
  );
  const touchHeights = await rowMenu
    .getByRole('menuitem')
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().height),
    );
  assert(
    touchHeights.every((height) => height >= 24),
    `Touch menu actions must meet the 24px minimum: ${JSON.stringify(touchHeights)}`,
  );
  assert.equal(id(), null, 'Touch menu must not inspect its row');
  await page.keyboard.press('Escape');
  await rowMenu.waitFor({ state: 'detached' });
  await assertExactRowFocus(menuB);
  await row(menuB).evaluate((element) => {
    element.dispatchEvent(new Event('touchstart', { bubbles: true }));
    element.dispatchEvent(new Event('touchend', { bubbles: true }));
  });
  await page.waitForTimeout(700);
  assert.equal(
    await rowMenu.count(),
    0,
    'No custom long-press timer opens a menu without contextmenu',
  );
  // Links, fields and selected text inside a row keep the browser menu.
  await row(menuB).evaluate((element) => {
    const cell = element.querySelector('td');
    if (!cell) throw new Error('Missing row cell');
    const link = document.createElement('a');
    link.href = '#native-context-link';
    link.textContent = 'Native link';
    link.dataset.contextProbe = 'link';
    const field = document.createElement('input');
    field.value = 'Editable field';
    field.setAttribute('aria-label', 'Native field');
    field.dataset.contextProbe = 'field';
    cell.append(link, field);
  });
  await nativeContextMenuKept(
    page.locator('[data-context-probe="link"]'),
    'A link inside a row',
  );
  await nativeContextMenuKept(
    page.locator('[data-context-probe="field"]'),
    'A field inside a row',
  );
  // A visible rect alone is not enough: a control or hidden copy can look
  // selectable. Put nonselectable candidates first and require the probe to
  // keep walking to real row text.
  await row(menuB).evaluate((element) => {
    const cell = element.querySelector('td');
    if (!cell) throw new Error('Missing row cell');
    const blocked = document.createElement('span');
    blocked.textContent = 'Nonselectable control text';
    blocked.style.userSelect = 'none';
    blocked.dataset.nonSelectableCandidate = 'user-select';
    const hidden = document.createElement('span');
    hidden.className = 'sr-only';
    hidden.textContent = 'Hidden candidate text';
    hidden.dataset.nonSelectableCandidate = 'hidden';
    cell.prepend(blocked, hidden);
  });
  const candidates = await row(menuB).evaluate((element) => {
    const blocked = element.querySelector(
      '[data-non-selectable-candidate="user-select"]',
    );
    const hidden = element.querySelector(
      '[data-non-selectable-candidate="hidden"]',
    );
    if (!blocked || !hidden) throw new Error('Missing regression candidates');
    const rect = blocked.getBoundingClientRect();
    return {
      userSelect: getComputedStyle(blocked).userSelect,
      width: rect.width,
      height: rect.height,
      hiddenClass: hidden.className,
    };
  });
  assert.equal(candidates.userSelect, 'none');
  assert(
    candidates.width > 2 && candidates.height > 2,
    `The nonselectable candidate must still have a visible rect: ${JSON.stringify(candidates)}`,
  );
  assert.match(candidates.hiddenClass, /(^| )sr-only( |$)/);
  const selection = await selectVisibleText(row(menuB));
  assert(
    selection.text.trim().length > 0,
    `Selected row text must be nonempty before dispatch: ${JSON.stringify(selection)}`,
  );
  assert.notEqual(
    selection.text.trim(),
    'Non',
    'The probe must skip a user-select:none candidate',
  );
  assert.notEqual(
    selection.text.trim(),
    'Hid',
    'The probe must skip hidden screen-reader text',
  );
  const selectedText = await row(menuB).evaluate((element, at) => {
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: at.clientX,
      clientY: at.clientY,
    });
    element.dispatchEvent(event);
    return {
      prevented: event.defaultPrevented,
      text: window.getSelection()?.toString() ?? '',
    };
  }, selection);
  assert.equal(
    selectedText.prevented,
    false,
    'Selected row text keeps the browser menu',
  );
  assert.equal(selectedText.text.trim(), selection.text.trim());
  assert.equal(
    await rowMenu.count(),
    0,
    'Selected text must not open the menu',
  );
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await row(menuB).evaluate((element) => {
    element
      .querySelectorAll('[data-context-probe], [data-non-selectable-candidate]')
      .forEach((probe) => probe.remove());
  });
  // The same menu at enlarged text and in RTL stays inside the viewport, keeps
  // every action reachable and returns exact focus to its originating row.
  for (const [width, height, scale, direction] of [
    [1024, 768, 2, 'ltr'],
    [390, 844, 2, 'ltr'],
    [844, 390, 1, 'rtl'],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      ({ scale, direction }) => {
        document.documentElement.style.fontSize = `${16 * scale}px`;
        document.documentElement.dir = direction;
      },
      { scale, direction },
    );
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await row(menuA).scrollIntoViewIfNeeded();
    await row(menuA).focus();
    await page.keyboard.press('Shift+F10');
    await assertMenuFits(
      width,
      height,
      `List row menu at ${width}x${height}, ${scale}x text, ${direction}`,
    );
    await page.screenshot({
      path: join(
        output,
        `web-list-row-menu-${width}x${height}-${scale}-${direction}.png`,
      ),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await rowMenu.waitFor({ state: 'detached' });
    await assertExactRowFocus(menuA);
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
    document.documentElement.dir = 'ltr';
  });
  console.log(
    'PASS row menus preserve selection, Combine and inspection; keyboard, touch, native link/field/text menus, enlarged text and RTL return exact focus',
  );

  // Browser Back on a push returns to the retained list even after stepping
  // and widening. Forward restores that activity in the current layout.
  await page.setViewportSize({ width: 402, height: 874 });
  await loaded('?dense=1');
  await row(205).focus();
  await page.keyboard.press('Enter');
  await waitID('205');
  await page
    .getByRole('button', { name: 'Next activity', exact: true })
    .click();
  await waitID('204');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await assertMode('panel');
  assert.equal(id(), '204');
  await page.goBack();
  await waitID(null);
  await page.goForward();
  await waitID('204');
  await assertMode('panel');
  await page
    .getByRole('button', { name: 'Close activity details', exact: true })
    .click();
  await waitID(null);
  console.log(
    'PASS narrow-open Back/Forward and panel Close after stepping and widening',
  );

  await page.setViewportSize({ width: 1440, height: 1000 });
  await loaded('?dense=1');
  await page
    .getByRole('button', { name: 'Go to next page', exact: true })
    .click();
  await row(5).waitFor();
  const togglePeer = () =>
    page.locator('#test-peer-destination').evaluate((button) => button.click());
  await togglePeer();
  await page.locator('#table-main').waitFor({ state: 'detached' });
  await togglePeer();
  await row(5).waitFor();
  assert.equal(
    await row(205).count(),
    0,
    'Page survives a peer destination round trip',
  );
  await page
    .getByRole('button', { name: 'Go to previous page', exact: true })
    .click();
  await row(205).waitFor();
  const savedScroll = await page.locator('#table-main').evaluate((table) => {
    table.parentElement.scrollTop = 600;
    return table.parentElement.scrollTop;
  });
  await page.waitForTimeout(100);
  await togglePeer();
  await page.locator('#table-main').waitFor({ state: 'detached' });
  await togglePeer();
  await row(205).waitFor();
  await page.waitForFunction(
    (top) =>
      Math.abs(
        document.querySelector('#table-main').parentElement.scrollTop - top,
      ) < 2,
    savedScroll,
  );
  await row(205).click();
  await waitID('205');
  await page.goBack();
  await waitID(null);
  await page.goForward();
  await waitID('205');
  await page.setViewportSize({ width: 402, height: 874 });
  await page.getByRole('button', { name: /^Filters(, \d+ active)?$/ }).click();
  await page.getByRole('dialog', { name: 'Filters', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page
    .getByRole('dialog', { name: 'Filters', exact: true })
    .waitFor({ state: 'hidden' });
  assert.equal(id(), '205', 'Filter Escape leaves inspection open');
  assert.equal(
    await page
      .getByRole('button', { name: /^Filters(, \d+ active)?$/ })
      .evaluate((button) => button === document.activeElement),
    true,
  );
  await page.keyboard.press('Escape');
  await waitID(null);
  console.log(
    'PASS panel Back/Forward, peer destination page/scroll retention, filter-first Escape and focus return',
  );

  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`);
  await writeFile(
    join(output, 'verification.json'),
    JSON.stringify(
      {
        screenshots: [1440, 1024, 820, 760, 402],
        browser: browser.version(),
        browserErrors: errors,
        verifiedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  console.log(`Evidence: ${output}`);
} catch (error) {
  failure = error;
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) {
    console.error(
      await page.evaluate(() => ({
        url: location.href,
        rows: [...document.querySelectorAll('#table-main tbody tr')].map(
          (row) => row.getAttribute('data-activity-id'),
        ),
        detail: document
          .querySelector('[data-detail-presentation]')
          ?.textContent?.slice(0, 200),
        focus: document.activeElement?.outerHTML?.slice(0, 200),
      })),
    );
    await page.screenshot({ path: join(output, 'failure.png') });
  }
  throw error;
} finally {
  await evidence?.finish(failure);
  await browser?.close();
  await cleanupBrowserFixture(fixtureRoot, 'list');
}
