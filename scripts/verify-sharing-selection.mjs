// Verifies real share dialogs, detail actions and List inspection against local
// fixture activities. Map hit results are supplied without a live map query.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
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
const root = resolve(import.meta.dirname, '..');
const output = resolve(process.argv[3] || '/tmp/activitymap-sharing-selection');
await mkdir(output, { recursive: true });
await prepareBrowserFixture(root, 'sharing');
let browser, evidence, failure;
try {
  await waitForFixtureRoute(new URL('/sharing-selection-test', base));
  browser = await launchBrowser();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
    hasTouch: true,
  });
  evidence = await recordBrowserEvidence(context, { base, output });
  const errors = [];
  const requests = [];
  let failNext = false;
  await context.route('**/api/v1/share-links', async (route) => {
    if (route.request().method() !== 'POST')
      return route.fulfill({
        json: {
          schemaVersion: '1',
          serverTime: new Date().toISOString(),
          data: { links: [] },
        },
      });
    requests.push(route.request().postDataJSON());
    if (failNext) {
      failNext = false;
      return route.fulfill({
        status: 503,
        json: {
          error: {
            code: 'fixture_failure',
            message: 'Try again',
            retryable: true,
            requestId: 'fixture',
          },
        },
      });
    }
    return route.fulfill({
      json: {
        schemaVersion: '1',
        serverTime: new Date().toISOString(),
        data: {
          id: 'jd7convexShareFixture',
          token: 'fixture-only-token',
          expiresAt: '2026-11-21T00:00:00.000Z',
        },
      },
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(new URL('/sharing-selection-test', base).href);
  await page.locator('[data-sharing-ready]').waitFor();
  await page.addStyleTag({
    content: 'nextjs-portal { display:none !important; }',
  });
  const header = page.locator('header');
  const dialog = page.getByRole('dialog');
  const close = () =>
    page
      .getByRole('button', { name: 'Close Share activities', exact: true })
      .click();
  const scopeList = () =>
    dialog.getByRole('list', { name: 'Activities to share' }).locator('li');
  const scope = async () => {
    await scopeList().first().waitFor();
    return scopeList().allTextContents();
  };
  const groupShare = () =>
    page.getByRole('button', { name: /^Share \d+ selected activit/ });
  const activityActions = () =>
    page.getByRole('region', { name: 'Activity actions' });
  const openActivityShare = () =>
    activityActions()
      .getByRole('button', { name: /^Share activity/ })
      .click();
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  const scopeNames = async () => {
    await scopeList().first().waitFor();
    return dialog
      .getByRole('list', { name: 'Activities to share' })
      .locator('li > span:first-child')
      .allTextContents();
  };
  const fixtureState = async () =>
    JSON.parse(await page.locator('[data-fixture-state]').textContent());
  const resultRow = (id) => page.locator(`main tr[data-activity-id="${id}"]`);
  const rowMenu = page.getByTestId('activity-row-menu');
  const menuItem = (name) => rowMenu.getByRole('menuitem', { name });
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
  const openRowMenu = async (id) => {
    await resultRow(id).getByRole('cell').nth(1).click({ button: 'right' });
    await settleRowMenu();
  };
  const assertExactRowFocus = async (id) => {
    await page.waitForFunction(
      (wanted) =>
        document.activeElement?.getAttribute('data-activity-id') === wanted,
      String(id),
      { timeout: 2000 },
    );
    assert.equal(
      await resultRow(id).evaluate(
        (element) => element === document.activeElement,
      ),
      true,
      `Focus must be the live originating Map row ${id}`,
    );
  };
  const closeRowMenu = async (id) => {
    await page.keyboard.press('Escape');
    await rowMenu.waitFor({ state: 'detached' });
    await page.waitForFunction(
      (id) => document.activeElement?.getAttribute('data-activity-id') === id,
      String(id),
      { timeout: 2000 },
    );
    await assertExactRowFocus(id);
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
    assert(items.length >= 3, `${label}: expected all Map row actions`);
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
  assert.equal(
    await header.getByRole('button', { name: /Share/ }).count(),
    0,
    'The global header must not contain Share',
  );
  assert.equal(
    await groupShare().count(),
    0,
    'Map hits alone do not expose sharing',
  );
  assert.equal(await activityActions().count(), 0);

  await click('Open map detail 2');
  assert.equal(await groupShare().count(), 0);
  await openActivityShare();
  assert.equal((await scope()).length, 1);
  assert.match((await scope())[0], /Activity 2/);
  // Selection changes while configuring must never widen or replace the draft.
  await page.locator('#change-selection').evaluate((button) => button.click());
  assert.match((await scope())[0], /Activity 2/);
  failNext = true;
  await dialog
    .getByRole('button', { name: 'Create link', exact: true })
    .click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[role="dialog"] button')].some(
      (b) => b.textContent === 'Create link' && !b.disabled,
    ),
  );
  assert.deepEqual(requests.at(-1).activityIds, ['2']);
  await dialog
    .getByRole('button', { name: 'Create link', exact: true })
    .click();
  await dialog.getByRole('heading', { name: 'Link created' }).waitFor();
  assert.deepEqual(requests.at(-1).activityIds, ['2']);
  assert.match(
    await dialog.getByLabel('Share link', { exact: true }).inputValue(),
    /\/share\/fixture-only-token$/,
  );
  await close();

  await click('Restore selection');
  await click('Close map detail');
  await click('Enable Combine');
  const bar = page.locator('[data-selection-bar]');
  const actions = bar.getByRole('button', {
    name: /^(Merge|Download|Share) [0-9]+ selected/,
  });
  assert.equal(await actions.count(), 1);
  await click('Enable admin tools');
  const checkActions = async () => {
    await bar
      .getByRole('button', { name: 'Merge 4 selected activities' })
      .waitFor();
    assert.deepEqual(
      await actions.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('aria-label').split(' ')[0]),
      ),
      ['Merge', 'Download', 'Share'],
    );
    await actions.first().focus();
    for (const button of [
      actions.nth(1),
      actions.nth(2),
      bar.getByRole('button', { name: 'Clear selection' }),
    ]) {
      await page.keyboard.press('Tab');
      assert(await button.evaluate((node) => document.activeElement === node));
    }
  };
  await checkActions();
  await page.setViewportSize({ width: 1440, height: 900 });
  const handle = page.getByTitle('Drag to resize');
  await handle.press('Home');
  await page.locator('[title="Drag to resize"][aria-valuenow="0"]').waitFor();
  const singleRow = await bar.evaluate((node) => node.offsetHeight);
  await page.setViewportSize({ width: 320, height: 900 });
  await page.waitForFunction(
    (initial) => {
      const header = document.querySelector('[data-selection-bar]');
      return (
        header.offsetHeight > initial &&
        header.getBoundingClientRect().bottom <=
          header.parentElement.getBoundingClientRect().bottom
      );
    },
    singleRow,
    { timeout: 5000 },
  );
  await handle.press('End');
  for (const width of [256, 320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await bar.evaluate(
        (node) =>
          node.scrollWidth <= node.clientWidth && node.offsetHeight <= 96,
      ),
      'Map selection controls fit at ' + width,
    );
  }
  await groupShare().click();
  assert.equal((await scope()).length, 4);
  await page.locator('#change-selection').evaluate((button) => button.click());
  assert.deepEqual(
    (await scope()).map((text) => text.match(/Activity \d/)[0]),
    ['Activity 1', 'Activity 2', 'Activity 3', 'Activity 4'],
  );
  await dialog.getByRole('button', { name: 'Your links', exact: true }).click();
  await dialog
    .getByRole('heading', { name: 'Your links', exact: true })
    .waitFor();
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await dialog
    .getByRole('button', { name: 'Create link', exact: true })
    .click();
  await dialog.getByRole('heading', { name: 'Link created' }).waitFor();
  assert.deepEqual(requests.at(-1).activityIds, ['1', '2', '3', '4']);
  await close();
  await click('Restore selection');

  // Filtering must not narrow group actions or silently drop hidden picks.
  await click('Hide selected activities');
  await bar.getByText('0 of 4 selected', { exact: true }).waitFor();
  await checkActions();
  await groupShare().click();
  assert.deepEqual(
    (await scope()).map((text) => text.match(/Activity \d/)[0]),
    ['Activity 1', 'Activity 2', 'Activity 3', 'Activity 4'],
  );
  await dialog
    .getByRole('button', { name: 'Create link', exact: true })
    .click();
  await dialog.getByRole('heading', { name: 'Link created' }).waitFor();
  assert.deepEqual(requests.at(-1).activityIds, ['1', '2', '3', '4']);
  await close();
  // The real Clear control clears hidden picks too, not just visible rows.
  await bar.getByRole('button', { name: 'Clear selection' }).click();
  await bar.waitFor({ state: 'hidden' });
  assert.equal(await actions.count(), 0);
  assert.equal(await groupShare().count(), 0);
  await click('Restore selection');
  await click('Show all activities');
  await bar.getByText('4 selected', { exact: true }).waitFor();

  await click('Open map detail 2');
  assert.equal(await actions.count(), 0);
  assert.equal(
    await groupShare().count(),
    0,
    'Map detail shares only its own activity',
  );
  await openActivityShare();
  assert.equal((await scope()).length, 1);
  await close();
  await click('Close map detail');
  await click('Disable Combine');
  assert.equal(await actions.count(), 0);
  assert.equal(
    await groupShare().count(),
    0,
    'Turning off selection mode removes group sharing',
  );
  await click('Enable Combine');
  await click('Clear group');
  assert.equal(
    await groupShare().count(),
    0,
    'An empty group has no share action',
  );
  await click('Restore selection');

  // Map row menus act on one result (#383). With activities 1 and 2 filtered
  // out, a menu on a result other than the active route must keep the
  // complete selection (hidden picks included) and the active route.
  await click('Hide activities 1 and 2');
  await bar.getByText('2 of 4 selected', { exact: true }).waitFor();
  assert.equal(await resultRow(1).count(), 0);
  await resultRow(4)
    .getByRole('button', { name: 'Make active: Activity 4', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      JSON.parse(document.querySelector('[data-fixture-state]').textContent)
        .highlighted === 4,
  );
  for (const combine of ['Enable Combine', 'Disable Combine']) {
    await click(combine);
    const before = await fixtureState();
    assert.deepEqual(before.selected, [1, 2, 3, 4]);
    await openRowMenu(3);
    assert.deepEqual(
      await rowMenu.getByRole('menuitem').allTextContents(),
      ['Edit', 'Download GPX', 'Share activity'],
      'Map rows omit Show on map',
    );
    await closeRowMenu(3);
    assert.deepEqual(await fixtureState(), before);
    // Sharing from the menu sends exactly the targeted activity, never the
    // group, its hidden picks or the active route.
    await openRowMenu(3);
    await menuItem(/^Share activity/).click();
    assert.deepEqual(await scopeNames(), ['Activity 3']);
    await dialog
      .getByRole('button', { name: 'Create link', exact: true })
      .click();
    await dialog.getByRole('heading', { name: 'Link created' }).waitFor();
    assert.deepEqual(
      requests.at(-1).activityIds,
      ['3'],
      'Share sends exactly the targeted activity',
    );
    assert.equal(requests.at(-1).activityIds.length, 1);
    await close();
    await dialog.waitFor({ state: 'detached' });
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('data-activity-id') === '3',
      null,
      { timeout: 2000 },
    );
    await assertExactRowFocus(3);
    assert.deepEqual(await fixtureState(), before);
  }
  // Keyboard invocation focuses the first action and Escape returns to the
  // exact originating Map row.
  for (const key of ['Shift+F10', 'ContextMenu']) {
    await resultRow(3).focus();
    await page.keyboard.press(key);
    await settleRowMenu();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('role') === 'menuitem',
    );
    assert.match(
      await page.evaluate(() => document.activeElement?.textContent ?? ''),
      /^Edit/,
      `${key} focuses the first Map action`,
    );
    await page.keyboard.press('Escape');
    await rowMenu.waitFor({ state: 'detached' });
    await assertExactRowFocus(3);
  }
  // Touch emulation: a short tap keeps the existing row behaviour, and the
  // contextmenu event a long press produces on Android Chrome opens the menu.
  // No custom timer may open it without that event.
  const tapBox = await resultRow(3).getByRole('cell').nth(1).boundingBox();
  assert(tapBox);
  await page.touchscreen.tap(
    tapBox.x + tapBox.width / 2,
    tapBox.y + tapBox.height / 2,
  );
  await page.getByRole('button', { name: 'Close map detail' }).waitFor();
  await click('Close map detail');
  await resultRow(3).waitFor();
  const touchPrevented = await resultRow(3).evaluate((element) => {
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
  assert.equal(touchPrevented, true, 'Touch contextmenu opens the Map menu');
  await assertMenuFits(1440, 1000, 'Touch Map row menu');
  assert.equal(
    await page.evaluate(
      () => document.activeElement?.getAttribute('role') === 'menuitem',
    ),
    false,
    'A touch Map menu does not jump focus into the first item',
  );
  const touchHeights = await rowMenu
    .getByRole('menuitem')
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().height),
    );
  assert(
    touchHeights.every((height) => height >= 24),
    `Touch Map menu actions must meet the 24px minimum: ${JSON.stringify(touchHeights)}`,
  );
  await closeRowMenu(3);
  await resultRow(3).evaluate((element) => {
    element.dispatchEvent(new Event('touchstart', { bubbles: true }));
    element.dispatchEvent(new Event('touchend', { bubbles: true }));
  });
  await page.waitForTimeout(700);
  assert.equal(
    await rowMenu.count(),
    0,
    'No custom long-press timer opens the Map menu without contextmenu',
  );
  // Links, fields and selected text inside a Map row keep the browser menu.
  await resultRow(3).evaluate((element) => {
    const cell = element.querySelector('td');
    if (!cell) throw new Error('Missing Map row cell');
    const link = document.createElement('a');
    link.href = '#native-map-context-link';
    link.textContent = 'Native link';
    link.dataset.contextProbe = 'link';
    const field = document.createElement('input');
    field.value = 'Editable field';
    field.setAttribute('aria-label', 'Native map field');
    field.dataset.contextProbe = 'field';
    cell.append(link, field);
  });
  await nativeContextMenuKept(
    page.locator('[data-context-probe="link"]'),
    'A link inside a Map row',
  );
  await nativeContextMenuKept(
    page.locator('[data-context-probe="field"]'),
    'A field inside a Map row',
  );
  const selectedMapText = await resultRow(3).evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode();
    if (!node) throw new Error('Missing selectable Map row text');
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, Math.min(3, node.textContent?.length ?? 0));
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const rect = element.getBoundingClientRect();
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: rect.left + 30,
      clientY: rect.top + 20,
    });
    element.dispatchEvent(event);
    return { prevented: event.defaultPrevented, text: selection?.toString() };
  });
  assert.equal(
    selectedMapText.prevented,
    false,
    'Selected Map row text keeps the browser menu',
  );
  assert(selectedMapText.text && selectedMapText.text.length > 0);
  assert.equal(await rowMenu.count(), 0);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await resultRow(3).evaluate((element) => {
    element
      .querySelectorAll('[data-context-probe]')
      .forEach((probe) => probe.remove());
  });
  // Enlarged text and RTL keep the Map menu inside the viewport and return
  // exact focus to the originating row.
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
    await resultRow(3).scrollIntoViewIfNeeded();
    await resultRow(3).focus();
    await page.keyboard.press('Shift+F10');
    await assertMenuFits(
      width,
      height,
      `Map row menu at ${width}x${height}, ${scale}x text, ${direction}`,
    );
    await page.screenshot({
      path: join(
        output,
        `map-row-menu-${width}x${height}-${scale}-${direction}.png`,
      ),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await rowMenu.waitFor({ state: 'detached' });
    await assertExactRowFocus(3);
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
    document.documentElement.dir = 'ltr';
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await click('Enable Combine');
  // A known denied write grant disables Edit with its reason; Share and
  // Download stay available.
  await click('Deny editing permission');
  await openRowMenu(3);
  assert.equal(await menuItem(/^Edit/).getAttribute('aria-disabled'), 'true');
  assert.match(
    await menuItem(/^Edit/).textContent(),
    /permission|reconnect/i,
    'Denied Edit explains itself',
  );
  for (const name of [/^Download GPX/, /^Share activity/])
    assert.equal(await menuItem(name).getAttribute('aria-disabled'), null);
  await closeRowMenu(3);
  await click('Restore unknown permissions');
  await openRowMenu(3);
  assert.equal(await menuItem(/^Edit/).getAttribute('aria-disabled'), null);
  await closeRowMenu(3);
  await resultRow(4)
    .getByRole('button', { name: 'Deactivate: Activity 4', exact: true })
    .click();
  await click('Show all activities');
  await bar.getByText('4 selected', { exact: true }).waitFor();

  await click('Switch surface');
  await page.locator('[data-list-inspection-ready="true"]').waitFor();
  await checkActions();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const footer = page.locator('[data-selection-footer]');
    await footer.scrollIntoViewIfNeeded();
    const geometry = await footer.evaluate((el) => ({
      overflow: el.scrollWidth > el.clientWidth,
      rows: new Set(
        [...el.querySelectorAll('button')]
          .filter((b) => b.getClientRects().length)
          .map((b) => b.getBoundingClientRect().top),
      ).size,
      clipped: [...el.querySelectorAll('[aria-live] .truncate')].some(
        (el) => el.scrollWidth > el.clientWidth,
      ),
      buttons: [...el.querySelectorAll('button')]
        .filter((b) => b.getClientRects().length)
        .map((b) => [b.offsetWidth, b.offsetHeight]),
    }));
    assert(
      geometry.rows <= 2 && !geometry.clipped,
      JSON.stringify({ width, geometry }),
    );
    assert(!geometry.overflow, 'Selection footer fits at ' + width);
    assert(
      geometry.buttons.every(([w, h]) => w >= 44 && h >= 44),
      JSON.stringify(geometry),
    );
    await footer.screenshot({ path: output + '/footer-' + width + '.png' });
    if (width === 320) {
      const view = footer.getByRole('button', { name: 'View', exact: true });
      await view.focus();
      await page.keyboard.press('Enter');
      const menu = page.getByRole('menu');
      await menu.waitFor();
      const box = await menu.boundingBox();
      assert(box && box.x >= 0 && box.x + box.width <= width, 'View menu fits');
      await page.screenshot({
        path: output + '/view-320.png',
        animations: 'disabled',
      });
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
      await page.waitForFunction(
        (button) => document.activeElement === button,
        await view.elementHandle(),
        { timeout: 2000 },
      );
    }
  }
  await click('Go to next page');
  await page.locator('#table-main [data-activity-id="5"]').click();
  await activityActions().waitFor();
  // In List, the selection footer remains a clearly separate group action.
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    const bounds = await groupShare().boundingBox();
    assert(
      bounds &&
        bounds.x >= 0 &&
        bounds.x + bounds.width <= width + 1 &&
        bounds.height >= 44,
      `Selection Share does not fit at ${width}`,
    );
    await groupShare().click();
    assert.equal((await scope()).length, 4);
    await close();
    await page.waitForFunction(
      () => !document.body.hasAttribute('data-scroll-locked'),
    );
    await activityActions().scrollIntoViewIfNeeded();
    for (const label of [
      'Edit',
      'Share activity',
      'Download GPX',
      'View on Strava',
    ]) {
      const control =
        label === 'View on Strava'
          ? activityActions().getByRole('link', { name: new RegExp(label) })
          : activityActions().getByRole('button', { name: new RegExp(label) });
      const box = await control.boundingBox();
      assert(
        box &&
          box.width > 44 &&
          box.height >= 44 &&
          box.x >= 0 &&
          box.x + box.width <= width + 1,
        `${label} does not fit at ${width}`,
      );
    }
    await activityActions().screenshot({
      path: output + '/actions-' + width + '.png',
      animations: 'disabled',
    });
  }
  await openActivityShare();
  assert.equal((await scope()).length, 1);
  assert.match((await scope())[0], /Activity 5/);
  await dialog
    .getByRole('button', { name: 'Create link', exact: true })
    .click();
  await dialog.getByRole('heading', { name: 'Link created' }).waitFor();
  assert.deepEqual(requests.at(-1).activityIds, ['5']);
  await close();
  // A List row menu shares only its row, even beside a group selection.
  // The panel inspector keeps rows visible beside the open detail.
  await page.setViewportSize({ width: 1440, height: 1000 });
  const groupBefore = await fixtureState();
  await openRowMenu(5);
  await menuItem(/^Share activity/).click();
  assert.deepEqual(await scopeNames(), ['Activity 5']);
  await dialog
    .getByRole('button', { name: 'Create link', exact: true })
    .click();
  await dialog.getByRole('heading', { name: 'Link created' }).waitFor();
  assert.deepEqual(requests.at(-1).activityIds, ['5']);
  await close();
  assert.deepEqual(await fixtureState(), groupBefore);
  // List inspection is independent of the group. Map detail closes on Clear.
  await page
    .getByRole('button', { name: 'Clear selection', exact: true })
    .click();
  await groupShare().waitFor({ state: 'hidden' });
  await openActivityShare();
  assert.match((await scope())[0], /Activity 5/);
  await close();
  await click('Restore selection');
  await groupShare().waitFor();
  await click('Disable Combine');
  assert.equal(await actions.count(), 0);
  assert.equal(await groupShare().count(), 0);
  assert.equal(
    await activityActions()
      .getByRole('button', { name: /^Share activity/ })
      .count(),
    1,
  );
  await click('Enable Combine');
  await click('Become guest');
  assert.equal(await actions.count(), 0);
  assert.equal(await header.getByRole('button', { name: /Share/ }).count(), 0);
  assert.equal(await groupShare().count(), 0);
  assert.equal(
    await activityActions()
      .getByRole('button', { name: /^Share activity/ })
      .count(),
    0,
  );
  // Guests get no Share and no Edit in row menus.
  await openRowMenu(5);
  assert.equal(await menuItem(/^Share activity/).count(), 0);
  assert.equal(await menuItem(/^Edit/).getAttribute('aria-disabled'), 'true');
  await closeRowMenu(5);
  assert.deepEqual(errors, []);
  console.log(
    'Passed: no global Share, contextual activity/group controls, frozen drafts and retries, hidden-selection sharing and clearing, single-activity row menus on Map and List (hidden picks, active route, Combine, share payload, denied edit, guest), inspected-detail preservation, API payloads, 320/390/1440px layouts, guest visibility.',
  );
} catch (error) {
  failure = error;
  throw error;
} finally {
  await evidence?.finish(failure);
  await browser?.close();
  await cleanupBrowserFixture(root, 'sharing');
}
