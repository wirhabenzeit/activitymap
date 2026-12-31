// The yearly recap over synthetic years: story controls, URL/history, the
// round trip to an activity, Reduce Motion and layouts.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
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
const output = resolve(process.argv[3] || '/tmp/activitymap-stats-recap');
const fixtureRoot = resolve(import.meta.dirname, '..');
const path = '/stats-recap-test';
const gallery = JSON.parse(
  await readFile(
    join(
      fixtureRoot,
      'ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json',
    ),
    'utf8',
  ),
);
const libraryActivities = [0, 1, 2].map((index) => ({
  ...gallery.activities[0],
  id: String(index + 1),
  sport_type: 'Run',
  start_date: `2026-0${index + 4}-10T08:00:00.000Z`,
  start_date_local: `2026-0${index + 4}-10T10:00:00.000Z`,
}));
const cardIDs = [
  'opening',
  'totals',
  'rhythm',
  'sports',
  'peak',
  'standouts',
  'places',
  'countries',
  'summary',
];

const search = (page) => new URL(page.url()).searchParams;
const card = (page, id) => page.locator(`[data-recap-card="${id}"]`).last();
const settled = (page) =>
  page.waitForFunction(
    () => document.querySelectorAll('[data-recap-card]').length === 1,
  );
async function goTo(page, id) {
  for (const next of cardIDs.slice(1, cardIDs.indexOf(id) + 1)) {
    await page.keyboard.press('ArrowRight');
    await card(page, next).waitFor();
  }
  await settled(page);
}

const scenarios = {
  async navigation(page) {
    await page.goto(new URL(path, base).href);
    const dialog = page.getByRole('dialog', { name: /recap/ });
    const entry = page.getByRole('button', { name: '2026 recap', exact: true });
    const closed = () => dialog.waitFor({ state: 'detached' });
    const focused = async (locator) =>
      page.waitForFunction(
        (element) => element === document.activeElement,
        await locator.elementHandle(),
        { timeout: 5000 },
      );

    await entry.click();
    await card(page, 'opening').waitFor();
    assert.equal(search(page).get('recap'), '2026');
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: 'Play recap' }).waitFor();
    await settled(page);
    // Stepping from a paused card plays the next one.
    await page.keyboard.press('ArrowRight');
    await card(page, 'totals').waitFor();
    await page.getByRole('button', { name: 'Pause recap' }).waitFor();
    await page.waitForFunction(
      () =>
        getComputedStyle(
          document.querySelector('[data-recap-card="totals"] .recap-rise'),
        ).opacity === '1',
    );
    await page.keyboard.press('ArrowLeft');
    await card(page, 'opening').waitFor();
    await settled(page);
    const box = await card(page, 'opening').boundingBox();
    await page.mouse.click(box.x + box.width * 0.8, box.y + 150);
    await card(page, 'totals').waitFor();
    await settled(page);
    await page.mouse.click(box.x + box.width * 0.1, box.y + 150);
    await card(page, 'opening').waitFor();

    // Another year replaces the entry, so one Back leaves the recap.
    await page.getByLabel('Recap year').selectOption('2025');
    await page.waitForFunction(() => location.search.includes('recap=2025'));
    await page.goBack();
    await closed();
    assert.equal(search(page).get('recap'), null);
    await page.goForward();
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await closed();

    // An activity opens in the recap's place and closes back to its card.
    await entry.click();
    await card(page, 'opening').waitFor();
    await goTo(page, 'standouts');
    await card(page, 'standouts').getByRole('button').first().click();
    await closed();
    assert.match(search(page).get('activity'), /^\d+$/);
    const back = page.getByRole('button', { name: 'Close activity details' });
    await focused(back);
    await back.click();
    await card(page, 'standouts').waitFor();
    assert.equal(search(page).get('activity'), null);
    await page.getByRole('button', { name: 'Close recap' }).click();
    await closed();
    await focused(entry);
    await entry.click();
    await card(page, 'opening').waitFor();
    await page.keyboard.press('Escape');
    await closed();

    // A direct link has no in-app origin and closes locally.
    await page.goto(new URL(`${path}?recap=1999`, base).href);
    await page.getByText('No activities in 1999').waitFor();
    await page.getByRole('button', { name: 'Close recap' }).click();
    await closed();
    assert.equal(new URL(page.url()).pathname, path);

    const hide = page.getByRole('button', {
      name: 'Hide the 2026 recap banner',
    });
    await hide.click();
    await page.reload();
    await entry.waitFor();
    assert.equal(await hide.count(), 0);
  },
  // The Countries tile filters to a country or region and opens the map.
  async regionShortcut(page) {
    // Only the way there: the map itself needs an account.
    await page.route(
      (url) => url.pathname === '/map',
      (route) =>
        route.fulfill({ contentType: 'text/html', body: '<h1>Map</h1>' }),
    );
    const filter = () =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('activitymap-ui-state')).state.region,
      );
    for (const [query, area, code] of [
      ['', 'Italy', 'IT'],
      ['?tile=countries', 'Graubünden', 'CH-GR'],
    ]) {
      await page.goto(new URL(path + query, base).href);
      const name = `Show activities in ${area} on the map`;
      await page.getByRole('button', { name }).click();
      await page.getByRole('heading', { name: 'Map' }).waitFor();
      assert.equal(new URL(page.url()).pathname, '/map');
      assert.equal(await filter(), code);
    }
  },
  async libraryUpdate(page) {
    await page.goto(new URL(`${path}?recap=2026`, base).href);
    await card(page, 'opening').waitFor();
    await goTo(page, 'totals');
    // Each total shows a number and gives the same one to screen readers.
    const totals = () =>
      card(page, 'totals').evaluate((element) =>
        [...element.querySelectorAll('.sr-only')].map((spoken) => [
          spoken.previousElementSibling.textContent,
          spoken.textContent,
        ]),
      );
    const finished = (rows) =>
      rows.length > 1 && rows.every(([shown, spoken]) => shown === spoken);
    const until = async (done) => {
      for (const end = Date.now() + 15000; ; await page.waitForTimeout(50)) {
        const rows = await totals();
        if (done(rows)) return rows;
        assert.ok(Date.now() < end, `unexpected totals: ${rows.join(' / ')}`);
      }
    };
    const before = await until(finished);
    // Stay on this card however slow the machine is.
    await page.keyboard.press('Space');
    await page.evaluate(() =>
      window.dispatchEvent(new Event('recap-preview:double')),
    );
    const after = await until((rows) => rows[0][1] !== before[0][1]);
    assert.ok(finished(after), `stale totals: ${after.join(' / ')}`);
  },
  // The Stats filter matches nothing, but the recap covers the whole library.
  async emptyFilter(page) {
    // Only the date: Playwright's clock also replaces performance.now(), which
    // then runs ahead of the browser's animations after a reload.
    await page.addInitScript((now) => {
      const RealDate = Date;
      window.Date = class extends RealDate {
        constructor(...args) {
          super(...(args.length ? args : [now]));
        }
        static now() {
          return now;
        }
      };
    }, Date.parse('2026-12-20T12:00:00Z'));
    await page.addInitScript((activities) => {
      window.__ACTIVITYMAP_GALLERY__ = { activities, selectedIDs: [] };
    }, libraryActivities);
    await page.goto(new URL(`${path}?library`, base).href);
    await page.locator('[data-browsing-empty="filtered-out"]').waitFor();
    await page.getByRole('button', { name: /Your 2026 so far/ }).waitFor();
    await page.getByRole('button', { name: '2026 recap', exact: true }).click();
    await card(page, 'opening').waitFor();
    await page.reload();
    await card(page, 'opening').waitFor();
    // Which cards come before it depends on the seeded activities.
    while ((await card(page, 'standouts').count()) === 0) {
      await page.keyboard.press('ArrowRight');
      await settled(page);
    }
    await card(page, 'standouts').getByRole('button').first().click();
    await page.getByRole('button', { name: 'Close activity details' }).click();
    await card(page, 'standouts').waitFor();
  },
  async playback(page) {
    await page.goto(new URL(`${path}?recap=2026`, base).href);
    await card(page, 'opening').waitFor();
    await page.waitForFunction(() => {
      const bar = document.querySelector('[data-recap-progress]');
      const part =
        bar.getBoundingClientRect().width /
        bar.parentElement.getBoundingClientRect().width;
      return part > 0.1 && part < 0.9;
    });
    await card(page, 'totals').waitFor();
    // Pausing holds the card past its duration (8 seconds).
    await page.keyboard.press('Space');
    await page.waitForTimeout(8500);
    assert.equal(await card(page, 'rhythm').count(), 0);
  },
  async swipe(page) {
    await page.goto(new URL(`${path}?recap=2026`, base).href);
    await card(page, 'opening').waitFor();
    await goTo(page, 'standouts');
    const row = card(page, 'standouts').getByRole('button').first();
    await row.click({ trial: true });
    const box = await row.boundingBox();
    await page.mouse.move(box.x + 250, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 30, { steps: 5 });
    await page.mouse.up();
    await card(page, 'places').waitFor();
    assert.equal(search(page).get('activity'), null);
  },
  async hold(page) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(new URL(`${path}?recap=2026`, base).href);
    await card(page, 'opening').waitFor();
    const client = await page.context().newCDPSession(page);
    const touch = (type, x, y) =>
      client.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      });
    const progress = () =>
      page.evaluate(
        () => document.querySelector('[data-recap-progress]').style.transform,
      );
    const close = page.getByRole('button', { name: 'Close recap' });
    const controlsOpacity = async (value) =>
      page.waitForFunction(
        ([element, wanted]) =>
          getComputedStyle(element.parentElement.parentElement).opacity ===
          wanted,
        [await close.elementHandle(), value],
        { timeout: 5000 },
      );
    // A resting finger drifts; that must not end the hold or turn the card.
    const hold = async (x, y, check) => {
      await touch('touchStart', x, y);
      await controlsOpacity('0');
      const before = await progress();
      for (let step = 1; step <= 12; step++) {
        await touch('touchMove', x + step * 5, y + step * 6);
        await page.waitForTimeout(50);
      }
      assert.equal(await progress(), before, 'a held card keeps playing');
      await check?.();
      await touch('touchEnd');
      await controlsOpacity('1');
      await page.waitForFunction(
        (held) =>
          document.querySelector('[data-recap-progress]').style.transform !==
          held,
        before,
        { timeout: 5000 },
      );
    };
    await hold(200, 300, async () => {
      const moving = await card(page, 'opening').evaluate((element) =>
        element
          .getAnimations({ subtree: true })
          .some(
            (animation) =>
              animation instanceof CSSAnimation &&
              animation.playState === 'running',
          ),
      );
      assert.equal(moving, false, 'a held card still has moving parts');
    });
    await card(page, 'opening').waitFor();

    await goTo(page, 'standouts');
    const row = card(page, 'standouts').getByRole('button').first();
    await row.click({ trial: true });
    const box = await row.boundingBox();
    await hold(box.x + 60, box.y + 20);
    await card(page, 'standouts').waitFor();
    assert.equal(search(page).get('activity'), null);
    // The same place still works as an ordinary tap.
    await touch('touchStart', box.x + 60, box.y + 20);
    await touch('touchEnd');
    await page.waitForFunction(() => location.search.includes('activity='));
  },
  async reducedMotion(page) {
    await page.goto(new URL(`${path}?recap=2026`, base).href);
    await card(page, 'opening').waitFor();
    assert.equal(
      await page.getByRole('button', { name: 'Pause recap' }).count(),
      0,
    );
    // The opening card would otherwise advance after 9 seconds.
    await page.waitForTimeout(9500);
    await settled(page);
    await card(page, 'opening').waitFor();
  },
};
const sharedStats = {
  year: 2026,
  complete: false,
  count: 3,
  distance: 30,
  elevation: 402,
  time: 5,
  active_days: 3,
  longest_streak: 1,
  countries: 2,
  sports: [{ sport: 'run', percent: 100 }],
  months: [2, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};
async function mockStatsLinks(page) {
  // `accountId` is who is signed in; a test changes it as another tab would.
  const session = { accountId: 'one', reconnect: false };
  const created = [];
  const envelope = (data) => ({
    schemaVersion: '1',
    serverTime: '2026-12-23T12:00:00.000Z',
    data,
  });
  await page.route('**/api/v1/share-links/recap**', async (route) => {
    const request = route.request();
    if (request.method() === 'GET')
      return route.fulfill({
        json: envelope({
          stats: {
            ...sharedStats,
            count: session.accountId === 'one' ? 3 : 8,
          },
          name: session.accountId === 'one' ? 'Sample' : 'Other',
          imported: !session.reconnect,
          reconnect: session.reconnect,
          accountId: session.accountId,
        }),
      });
    if (request.postDataJSON().accountId !== session.accountId)
      return route.fulfill({
        status: 409,
        json: {
          error: {
            code: 'account_changed',
            message: 'The signed-in account changed.',
            retryable: false,
            requestId: 'request',
          },
        },
      });
    created.push(request.postDataJSON());
    return route.fulfill({
      status: 201,
      json: envelope({
        id: 'link',
        token: 'A'.repeat(43),
        expiresAt: '2027-01-22T12:00:00.000Z',
      }),
    });
  });
  return { created, session };
}
const promise =
  'Anyone with the link sees only the stats below. Your activities, routes and map are not shared.';
Object.assign(scenarios, {
  // The dialog lies over the story, which waits and keeps its own keys.
  async shareStats(page, directory) {
    const { created } = await mockStatsLinks(page);
    await page.goto(new URL(`${path}?user&recap=2026`, base).href);
    await card(page, 'opening').waitFor();
    await page.getByRole('button', { name: 'Share stats' }).click();
    const dialog = page.getByRole('dialog', { name: 'Share your 2026 stats' });
    await dialog.getByText(promise).waitFor();
    await dialog.getByText('Run 100%').waitFor();
    await page.screenshot({ path: join(directory, 'dialog.png') });
    const progress = () =>
      page.evaluate(
        () => document.querySelector('[data-recap-progress]').style.transform,
      );
    const before = await progress();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(500);
    assert.equal(await progress(), before, 'the story plays behind the dialog');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await card(page, 'opening').waitFor();
    assert.equal(search(page).get('recap'), '2026');

    await page.getByRole('button', { name: 'Share stats' }).click();
    const named = dialog.getByRole('switch', { name: /Show my first name/ });
    assert.equal(await named.isChecked(), false);
    await dialog.getByRole('button', { name: 'Create link' }).click();
    const link = page.getByLabel('Share link');
    await link.waitFor();
    assert.equal(
      new URL(await link.inputValue()).pathname,
      `/share/recap/${'A'.repeat(43)}`,
    );
    assert.deepEqual(created, [
      {
        year: 2026,
        accountId: 'one',
        showName: false,
        expiresInMs: 2_592_000_000,
      },
    ]);
  },
  // Another account's stats need a review of their own before a link exists.
  async shareAccountChange(page, directory) {
    const { created, session } = await mockStatsLinks(page);
    await page.goto(new URL(`${path}?user&recap=2026`, base).href);
    await page.getByRole('button', { name: 'Share stats' }).click();
    const dialog = page.getByRole('dialog', { name: 'Share your 2026 stats' });
    await dialog.getByRole('switch', { name: /Sample/ }).click();
    session.accountId = 'two';
    await dialog.getByRole('button', { name: 'Create link' }).click();
    await dialog.getByText('You are now signed in with another').waitFor();
    const named = dialog.getByRole('switch', { name: /Other/ });
    await named.waitFor();
    assert.equal(await named.isChecked(), false);
    await dialog.getByText('8', { exact: true }).waitFor();
    assert.equal(created.length, 0);
    await page.screenshot({ path: join(directory, 'changed.png') });
    await dialog.getByRole('button', { name: 'Create link' }).click();
    await page.getByLabel('Share link').waitFor();
    assert.deepEqual(
      created.map(({ accountId, showName }) => [accountId, showName]),
      [['two', false]],
    );

    // Without access to activities there is nothing to confirm.
    await page.keyboard.press('Escape');
    session.reconnect = true;
    await page.getByRole('button', { name: 'Share stats' }).click();
    await dialog.getByText('can’t read your activities').waitFor();
    assert.ok(
      await dialog.getByRole('button', { name: 'Create link' }).isDisabled(),
    );
  },
  async statsLinkPages(page, directory) {
    const { created } = await mockStatsLinks(page);
    for (const [name, width, height] of [
      ['phone', 360, 740],
      ['desktop', 1280, 850],
    ]) {
      await page.setViewportSize({ width, height });
      for (const [mode, text] of [
        ['shared', 'Compare with mine'],
        ['compare', 'Share my stats back'],
        ['signin', 'Connect Strava to add up your own 2026.'],
        ['reconnect', 'Connect again and allow access'],
      ]) {
        await page.goto(new URL(`${path}?${mode}`, base).href);
        await page.getByText(text).waitFor();
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        assert.ok(overflow <= 0, `${mode} is ${overflow}px too wide`);
        await page.screenshot({
          path: join(directory, `${mode}-${name}.png`),
          fullPage: true,
        });
      }
    }
    // Sharing back works without the app around the page.
    await page.goto(new URL(`${path}?compare`, base).href);
    await page.getByRole('rowheader', { name: 'Countries' }).waitFor();
    await page.getByRole('button', { name: 'Share my stats back' }).click();
    await page.getByText(promise).waitFor();
    await page.getByRole('switch', { name: /Show my first name/ }).click();
    await page.getByRole('button', { name: 'Create link' }).click();
    await page.getByLabel('Share link').waitFor();
    assert.equal(created[0].showName, true);
  },
  // Strava skips its consent screen unless asked to show it again.
  async compareReconnect(page) {
    const requests = [];
    await page.route('**/api/auth/sign-in/**', (route) => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({ status: 500, json: {} });
    });
    for (const mode of ['reconnect', 'signin']) {
      await page.goto(new URL(`${path}?${mode}`, base).href);
      await page.getByRole('button', { name: 'Connect with Strava' }).click();
      await page.getByRole('alert').first().waitFor();
    }
    assert.deepEqual(
      requests.map(({ callbackURL, additionalParams }) => [
        callbackURL,
        additionalParams,
      ]),
      [
        ['/share/return', { approval_prompt: 'force' }],
        ['/share/return', undefined],
      ],
    );
  },
  // Signing in must not hand the link's token to the server, and comes back.
  async compareReturn(page) {
    const pathname = `/share/recap/${'A'.repeat(43)}/compare`;
    await page.goto(new URL(`${path}?signin`, base).href);
    await page.getByText('Strava connection was cancelled').waitFor();
    await page.evaluate(
      (value) => sessionStorage.setItem('activitymap.compare-return', value),
      pathname,
    );
    await page.route(`**${pathname}*`, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Compared</h1>' }),
    );
    await page.goto(new URL('/share/return?error=access_denied', base).href);
    await page.getByRole('heading', { name: 'Compared' }).waitFor();
    assert.equal(
      page.url(),
      new URL(`${pathname}?error=access_denied`, base).href,
    );
    await page.goto(new URL('/share/return', base).href);
    await page.getByText('Open the shared link again').waitFor();
  },
});
// Every card fits these viewports without scrolling.
for (const [name, width, height] of [
  ['phone', 390, 844],
  ['landscape', 844, 390],
  ['desktop', 1280, 850],
])
  scenarios[`layout-${name}`] = async (page, directory) => {
    await page.setViewportSize({ width, height });
    await page.goto(new URL(`${path}?recap=2026`, base).href);
    for (const [index, id] of cardIDs.entries()) {
      if (index) await page.keyboard.press('ArrowRight');
      await card(page, id).waitFor();
      await settled(page);
      // Reduce Motion shows late content (streaks, best 30 days) at once.
      const text = card(page, id).locator('div, p, span, dt, dd, li');
      const hidden = await text.evaluateAll(
        (elements) =>
          elements.filter(
            (element) =>
              !element.closest('[aria-hidden="true"]') &&
              getComputedStyle(element).opacity !== '1',
          ).length,
      );
      assert.equal(hidden, 0, `${id} still has hidden content`);
      const overflow = await card(page, id).evaluate((element) => [
        element.scrollWidth - element.clientWidth,
        element.scrollHeight - element.clientHeight,
      ]);
      assert.ok(
        overflow.every((value) => value <= 0),
        `${id} overflows at ${width}×${height}: ${overflow.join(', ')}`,
      );
      await page.screenshot({ path: join(directory, `${id}.png`) });
    }
  };

await prepareBrowserFixture(fixtureRoot, 'recap');
await mkdir(output, { recursive: true });
let browser;
try {
  await waitForFixtureRoute(new URL(path, base));
  // Compiled now: a first compile during the scenarios reloads their pages.
  await waitForFixtureRoute(new URL('/share/return', base));
  browser = await launchBrowser();
  const run = async ([name, scenario]) => {
    const directory = join(output, name);
    const context = await browser.newContext({
      viewport: { width: 1280, height: 850 },
      serviceWorkers: 'block',
      locale: 'en-US',
      hasTouch: name === 'hold',
      reducedMotion:
        name === 'reducedMotion' || name.startsWith('layout')
          ? 'reduce'
          : 'no-preference',
    });
    const evidence = await recordBrowserEvidence(context, {
      base,
      output: directory,
    });
    let failure;
    try {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.setDefaultTimeout(20000);
      await scenario(page, directory);
      assert.deepEqual(errors, []);
      console.log(`Recap ${name} passes`);
    } catch (error) {
      failure = error;
      throw new Error(`Recap ${name} failed`, { cause: error });
    } finally {
      await evidence.finish(failure);
      await context.close();
    }
  };
  // Separate contexts share nothing but the server.
  const results = await Promise.allSettled(Object.entries(scenarios).map(run));
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : [],
  );
  if (failures.length)
    throw new AggregateError(failures, 'Recap checks failed');
} finally {
  await browser?.close();
  await cleanupBrowserFixture(fixtureRoot, 'recap');
}
