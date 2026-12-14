// Retired guest links (`?user=`, `?activities=`) on Map, List and Stats:
// real auth/offline providers, app views and Chromium IndexedDB, with
// synthetic cached guest data from before guest sharing was disabled (#652).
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
const output = resolve(process.argv[3] || '/tmp/activitymap-retired-links');
const fixtureRoot = resolve(import.meta.dirname, '..');

const views = { map: '/map', list: '/list', stats: '/stats/tiles' };
const links = {
  user: {
    query: '?user=legacy-athlete',
    text: 'previously shared an athlete’s entire activity history',
  },
  activities: {
    query: '?activities=101,102',
    text: 'previously shared a selected set of activities',
  },
};
const scenarios = [
  { link: 'user', signedIn: true, order: ['list', 'map', 'stats'] },
  { link: 'user', signedIn: false, order: ['stats', 'list', 'map'] },
  { link: 'activities', signedIn: true, order: ['map', 'stats', 'list'] },
  { link: 'activities', signedIn: false, order: ['list', 'stats', 'map'] },
];

await prepareBrowserFixture(fixtureRoot, 'retiredLinks');
await mkdir(output, { recursive: true });
let browser;
let failure;

async function open(name, config) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    locale: 'en-US',
    timezoneId: 'Europe/Zurich',
  });
  const evidence = await recordBrowserEvidence(context, {
    base,
    output: join(output, name),
  });
  await context.addInitScript((config) => {
    window.__RETIRED_LINK__ = config;
    // Record which library scopes the app reads rows from.
    window.__scopeReads = [];
    const getAll = IDBIndex.prototype.getAll;
    IDBIndex.prototype.getAll = function (query, ...rest) {
      if (typeof query === 'string') window.__scopeReads.push(query);
      return getAll.call(this, query, ...rest);
    };
  }, config);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Legacy guest reads were Server Actions (POST); everything else that needs
  // an account goes through /api/.
  const accountRequests = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (request.method() !== 'GET' || url.pathname.startsWith('/api/'))
      accountRequests.push(`${request.method()} ${url.pathname}`);
  });
  await page.goto(new URL('/retired-link-test', base).href);
  await page
    .locator('[data-retired-link-ready]')
    .waitFor({ state: 'attached' });
  return { context, page, evidence, errors, accountRequests };
}

const proof = (page) =>
  page.evaluate(() => window.__retiredLinkProof.snapshot());
// What the main navigation does between shell views.
const visit = (page, path) =>
  page.evaluate((path) => window.history.pushState(null, '', path), path);
const notice = (page) =>
  page.getByRole('heading', { name: 'This shared link no longer works' });

try {
  await waitForFixtureRoute(new URL('/retired-link-test', base), 300000);
  browser = await launchBrowser();

  for (const scenario of scenarios) {
    const { link, signedIn, order } = scenario;
    const name = `${link}-${signedIn ? 'signed-in' : 'signed-out'}`;
    const { context, page, evidence, errors, accountRequests } = await open(
      name,
      { signedIn, path: views[order[0]] + links[link].query },
    );
    try {
      for (const view of order) {
        await visit(page, views[view] + links[link].query);
        await notice(page).waitFor();
        await page.getByText(links[link].text).waitFor();
        const body = await page.locator('body').innerText();
        assert(
          !/Cached guest|Retained ride/.test(body),
          `${name}: ${view} rendered cached activities`,
        );
        assert.equal(await page.locator('[data-map-view]').count(), 0);
        assert.equal(await page.getByRole('dialog').count(), 0);
      }
      // Cleanup is asynchronous; only the retired scopes may disappear.
      await page.waitForFunction(async () => {
        const { scopes } = await window.__retiredLinkProof.snapshot();
        return !scopes.some((scope) => scope.startsWith('guest:'));
      });
      const reads = await page.evaluate(() => [...window.__scopeReads]);
      assert.deepEqual(reads, [], `${name}: a retired link read a library`);
      const after = await proof(page);
      assert.deepEqual(after.scopes, ['auth:alice']);
      assert.deepEqual(after.alice, after.seeded);
      // Leaving the link loads a new document, which starts the normal way.
      await page.route(
        (url) => url.pathname === views.list && !url.search,
        (route) =>
          route.request().resourceType() === 'document'
            ? route.fulfill({ contentType: 'text/html', body: '<h1>New</h1>' })
            : route.fallback(),
      );
      await visit(page, views.list);
      await page.getByRole('heading', { name: 'New' }).waitFor();
      assert.deepEqual(accountRequests, [], `${name}: account requests`);
      assert.deepEqual(errors, []);
      await evidence.finish();
    } catch (error) {
      await evidence.finish(error);
      throw error;
    } finally {
      await context.close();
    }
  }

  // Control: without a retired parameter the same shell reads and shows the
  // signed-in library, and still drops the retired scopes.
  const { context, page, evidence, errors } = await open('control', {
    signedIn: true,
    path: views.list,
  });
  try {
    await page.getByText('Retained ride').first().waitFor();
    await page.waitForFunction(async () => {
      const { scopes } = await window.__retiredLinkProof.snapshot();
      return !scopes.some((scope) => scope.startsWith('guest:'));
    });
    assert(
      (await page.evaluate(() => window.__scopeReads)).includes('auth:alice'),
    );
    assert.equal(await notice(page).count(), 0);
    // A retired link reached in this tab, as through Back or Forward, shows the
    // notice without touching the signed-in library.
    const library = page.getByText('Retained ride').first();
    await visit(page, views.list + links.user.query);
    await notice(page).waitFor();
    await page.goBack();
    await library.waitFor();
    assert.equal(await notice(page).count(), 0);
    await page.goForward();
    await notice(page).waitFor();
    await page.goBack();
    await library.waitFor();
    const after = await proof(page);
    assert(after.scopes.includes('auth:alice'));
    assert.deepEqual(after.alice, after.seeded);
    assert.deepEqual(errors, []);
    await evidence.finish();
  } catch (error) {
    await evidence.finish(error);
    throw error;
  } finally {
    await context.close();
  }
  console.log(
    'PASS: retired user/activities links show the notice on Map, List and Stats, signed in and out; no account requests or library reads; guest:* deleted, auth:* unchanged; leaving reloads; Back/Forward follow the URL.',
  );
} catch (error) {
  failure = error;
} finally {
  await browser?.close();
  await cleanupBrowserFixture(fixtureRoot, 'retiredLinks');
}
if (failure) throw failure;
