// Composed library ownership proof: real hooks/provider/list + Chromium IndexedDB.
// Run against an isolated loopback Next server, never migration-bearing pnpm dev.
import assert from 'node:assert/strict';
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';

const root = resolve(import.meta.dirname, '..');
const base = new URL(process.argv[2] || 'http://127.0.0.1:3000');
assert(
  ['localhost', '127.0.0.1'].includes(base.hostname),
  'Use an isolated local fixture server',
);
const output = resolve(
  process.argv[3] || '/tmp/activitymap-library-owner-browser',
);
const route = join(root, 'src/app/library-owner-test');
const fixtures = JSON.parse(
  await readFile(join(root, 'shared/sync-integrity-fixtures.v1.json'), 'utf8'),
);
const activity = (id, name, athlete = '42', extra = {}) => ({
  ...fixtures.activity,
  id,
  athlete,
  name,
  ...extra,
});
const photo = (id, activityId, caption, athleteId = '42') => ({
  ...fixtures.photo,
  unique_id: id,
  activity_id: activityId,
  athlete_id: athleteId,
  caption,
});
const upsertActivity = (
  id,
  name,
  sequence = '1',
  athlete = '42',
  extra = {},
) => ({
  sequence,
  entityType: 'activity',
  operation: 'upsert',
  id,
  activity: activity(id, name, athlete, extra),
});
const upsertPhoto = (
  id,
  activityId,
  caption,
  sequence = '2',
  athleteId = '42',
) => ({
  sequence,
  entityType: 'photo',
  operation: 'upsert',
  id,
  photo: photo(id, activityId, caption, athleteId),
});
const remove = (entityType, id, sequence) => ({
  sequence,
  entityType,
  operation: 'delete',
  id,
});
const metadata = {
  retention: {
    retentionDays: 30,
    cursorValidUntil: '2027-01-01T00:00:00.000Z',
  },
  freshness: { lastSummaryReconciledAt: null },
};
const changes = (cursor, items = [], gate = false, extra = {}) => ({
  kind: 'changes',
  cursor,
  body: { ...metadata, items, nextCursor: cursor, ...extra },
  gate,
});
const bootstrap = (resource, items, cursor, gate = false, extra = {}) => ({
  kind: 'bootstrap',
  resource,
  cursor: null,
  body: {
    ...metadata,
    resource,
    items,
    nextCursor: null,
    snapshotCursor: cursor,
    ...extra,
  },
  gate,
});
const syncError = (
  kind,
  cursor,
  status,
  code,
  message,
  details,
  gate = false,
) => ({
  kind,
  cursor,
  status,
  errorBody: {
    error: {
      code,
      message,
      retryable: status === 503,
      requestId: `req-${code}`,
      ...(details !== undefined ? { details } : {}),
    },
  },
  gate,
});
const meResponse = (user, status = 200, gate = false) => ({
  kind: 'me',
  status,
  body:
    status === 200
      ? {
          id: user.id,
          name: user.id,
          email: null,
          image: null,
          athleteId: String(user.athleteId),
          stravaConnected: true,
          stravaPermissions: { activities: 'all', edit: true },
          authentication: {
            method: 'cookie',
            sessionExpiresAt: '2027-01-01T00:00:00.000Z',
          },
        }
      : null,
  errorBody:
    status >= 400
      ? {
          error: {
            code: status === 401 ? 'not_authenticated' : 'internal_error',
            message: 'Session check response',
            retryable: status >= 500,
            requestId: `req-me-${status}`,
          },
        }
      : undefined,
  gate,
});
const results = [];
const workCounts = {};
const contexts = [];
let browser;
let timeout;

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function scenario(name, { isolateDevReloads = false } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  const record = {
    name,
    context,
    requests: [],
    errors: [],
    console: [],
    failedRequests: [],
    unexpected: [],
    plan: [],
    pages: [],
    reloads: [],
    devSockets: 0,
    droppedDevMessages: [],
    pending: new Set(),
    browserFailure: deferred(),
  };
  contexts.push(record);
  if (isolateDevReloads) {
    // Closing one of several pages can make the dev server rebuild, and its
    // HMR socket then reloads the other pages mid-scenario (seen on CI). A
    // reload releases a tab's writer lease, which a multi-tab proof must not
    // mistake for app behavior. Pass the socket through, but after each
    // socket's first sync drop every rebuild, update and reload message.
    // Next 16 serves it at /_next/hmr; older webpack dev at /_next/webpack-hmr.
    const rebuildActions = new Set([
      'building',
      'built',
      'sync',
      'reloadPage',
      'serverComponentChanges',
      'clientChanges',
      'serverOnlyChanges',
      'middlewareChanges',
      'addedPage',
      'removedPage',
    ]);
    await context.routeWebSocket(/\/_next\/(webpack-)?hmr\b/, (socket) => {
      record.devSockets++;
      let synced = false;
      const server = socket.connectToServer();
      server.onMessage((message) => {
        let action;
        try {
          // Next 16 names the message `type`; older releases `action`.
          const parsed = JSON.parse(String(message));
          action = parsed.type ?? parsed.action;
        } catch {
          /* Not a JSON message (binary payloads); forward it. */
        }
        if (action === 'sync' && !synced) {
          synced = true;
        } else if (rebuildActions.has(action)) {
          record.droppedDevMessages.push(action);
          return;
        }
        socket.send(message);
      });
    });
  }
  await context.tracing.start({
    screenshots: true,
    snapshots: true,
    sources: true,
  });
  context.on('page', (page) => {
    page.on('pageerror', (error) => {
      record.errors.push(error.message);
      record.browserFailure.resolve(error);
    });
    page.on('console', (message) =>
      record.console.push({ level: message.type(), text: message.text() }),
    );
    page.on('requestfailed', (request) => {
      const error = request.failure()?.errorText ?? 'Unknown failure';
      record.failedRequests.push({
        url: request.url(),
        error,
        expectedCancellation: /ERR_ABORTED|ERR_INTERNET_DISCONNECTED/.test(
          error,
        ),
      });
    });
  });
  record.enqueue = (...steps) => {
    for (const step of steps) {
      step.reached = deferred();
      step.settled = deferred();
      step.release = deferred();
      if (!step.gate) step.release.resolve();
      record.plan.push(step);
    }
    return steps;
  };
  await context.route('**/*', async (request) => {
    const req = request.request();
    const url = new URL(req.url());
    if (
      url.origin !== base.origin ||
      req.method() !== 'GET' ||
      req.headers()['next-action']
    ) {
      record.unexpected.push({
        url: url.href,
        method: req.method(),
        action: Boolean(req.headers()['next-action']),
      });
      await request.abort();
      return;
    }
    if (!url.pathname.startsWith('/api/')) return request.continue();
    const step = record.plan.shift();
    let page = -1;
    try {
      page = record.pages.indexOf(req.frame().page());
    } catch {
      /* Requests without a frame are attributed to no page. */
    }
    record.requests.push({
      page,
      path: url.pathname,
      cursor: url.searchParams.get('cursor'),
      resource: url.searchParams.get('resource'),
    });
    try {
      assert(step, `Unexpected API request: ${url.pathname}`);
      const expectedPath =
        step.kind === 'me'
          ? '/api/v1/me'
          : step.kind === 'summaries'
            ? '/api/v1/stream-summaries/compact'
            : `/api/v1/sync/${step.kind}`;
      assert.equal(url.pathname, expectedPath);
      if (step.kind === 'bootstrap' || step.kind === 'changes') {
        assert.equal(url.searchParams.get('cursor'), step.cursor);
        if (step.resource)
          assert.equal(url.searchParams.get('resource'), step.resource);
      }
      record.pending.add(step);
      step.reached.resolve();
      await step.release.promise;
      if (step.status && step.status >= 400) {
        await request
          .fulfill({
            status: step.status,
            json: step.errorBody,
          })
          .catch(() => undefined);
      } else {
        const expectedUser = req.headers()['x-activitymap-expected-user'];
        const data =
          (step.kind === 'bootstrap' || step.kind === 'changes') &&
          !step.omitOwner &&
          step.body.owner === undefined &&
          expectedUser
            ? {
                ...step.body,
                owner: {
                  userId: expectedUser,
                  athleteId: step.athleteId ?? '42',
                },
              }
            : step.body;
        await request
          .fulfill({
            status: step.status ?? 200,
            json: {
              schemaVersion: '1',
              serverTime: '2026-10-19T00:00:00.000Z',
              data,
            },
          })
          .catch(() => undefined); // Deliberately released after scope cancellation in fence cases.
      }
    } catch (error) {
      record.unexpected.push({ url: url.href, error: error.message });
      step?.reached.resolve();
      await request.abort().catch(() => undefined);
    } finally {
      record.pending.delete(step);
      step?.settled.resolve();
    }
  });
  record.open = async () => {
    const page = await context.newPage();
    record.pages.push(page);
    page.setDefaultTimeout(15000);
    await page.goto(new URL('/library-owner-test', base).href, {
      timeout: 120000,
    });
    await page.waitForFunction(() => Boolean(window.libraryProof));
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) record.reloads.push(frame.url());
    });
    return page;
  };
  record.close = async () => {
    await context.tracing.stop({
      path: join(output, `trace-${contexts.indexOf(record)}.zip`),
    });
    await context.close();
  };
  record.finish = () => {
    assert.deepEqual(record.errors, [], `${name}: browser exceptions`);
    if (isolateDevReloads) {
      assert(
        record.devSockets >= record.pages.length,
        `${name}: every page's dev-server reload socket must be filtered`,
      );
      assert.deepEqual(
        record.reloads,
        [],
        `${name}: a page reloaded; leases and requests would be misattributed`,
      );
    }
    assert.deepEqual(
      record.failedRequests.filter((request) => !request.expectedCancellation),
      [],
      `${name}: unexpected failed requests`,
    );
    assert.deepEqual(
      record.console.filter(
        (message) =>
          message.level === 'error' &&
          !/Failed to load resource: (net::ERR_(ABORTED|INTERNET_DISCONNECTED)|the server responded with a status of (401|409|500|503))/.test(
            message.text,
          ),
      ),
      [],
      `${name}: unexpected browser console errors`,
    );
    assert.deepEqual(
      record.unexpected,
      [],
      `${name}: no library Server Actions or unmocked requests`,
    );
    assert.equal(
      record.plan.length,
      0,
      `${name}: all expected sync requests consumed`,
    );
    assert.equal(
      record.pending.size,
      0,
      `${name}: no unresolved fixture response`,
    );
    results.push({ name, requests: record.requests.length });
    console.log(`PASS ${name}: ${record.requests.length} sync requests`);
  };
  return record;
}

const start = (page, user, athleteId = 42, stravaConnected = true) =>
  page.evaluate(
    ({ id, athleteId, stravaConnected }) =>
      window.libraryProof.start(id, athleteId, stravaConnected),
    {
      id: user,
      athleteId,
      stravaConnected,
    },
  );
const state = (page, value) =>
  page.locator(`[data-library-state="${value}"]`).waitFor();
const row = (page, id) =>
  page.locator(`#table-main tbody tr[data-activity-id="${id}"]`);
async function view(page, names, captions) {
  await page.waitForFunction(
    ({ names, captions }) => {
      const rows = [
        ...document.querySelectorAll('#table-main tbody tr[data-activity-id]'),
      ];
      const photos = [...document.querySelectorAll('[data-library-photo]')].map(
        (node) => node.textContent,
      );
      return (
        rows.length === names.length &&
        names.every((name) =>
          rows.some((node) => node.textContent.includes(name)),
        ) &&
        JSON.stringify(photos.sort()) === JSON.stringify([...captions].sort())
      );
    },
    { names, captions },
  );
}
async function ready(page) {
  await page.locator('[data-sync-phase="ready"]').waitFor();
}
async function consume(record, step) {
  await Promise.race([step.reached.promise, record.browserFailure.promise]);
  assert.deepEqual(record.errors, [], `${record.name}: browser exceptions`);
  assert.deepEqual(record.unexpected, []);
}

async function verify() {
  // Empty partial bootstrap must never be mistaken for a successfully empty library.
  const empty = await scenario('partial versus completed empty');
  const [first, photos, caughtUp] = empty.enqueue(
    bootstrap('activities', [], 'empty0', true),
    bootstrap('photos', [], null, true),
    changes('empty0', [], true),
  );
  const emptyPage = await empty.open();
  await start(emptyPage, 'empty');
  await consume(empty, first);
  await state(emptyPage, 'unloaded');
  await emptyPage.evaluate(() => window.libraryProof.select([123, 456]));
  assert.equal(
    await emptyPage.locator('[data-has-next]').getAttribute('data-has-next'),
    'true',
  );
  first.release.resolve();
  await consume(empty, photos);
  await state(emptyPage, 'partial');
  assert.deepEqual(
    await emptyPage.evaluate(() => window.libraryProof.selection()),
    [123, 456],
    'Partial empty pages retain unknown selected IDs',
  );
  photos.release.resolve();
  await consume(empty, caughtUp);
  await state(emptyPage, 'partial');
  caughtUp.release.resolve();
  await ready(emptyPage);
  await state(emptyPage, 'complete');
  await view(emptyPage, [], []);
  assert.deepEqual(
    await emptyPage.evaluate(() => window.libraryProof.selection()),
    [],
    'A complete committed empty library prunes missing IDs',
  );
  assert.equal(
    await emptyPage.locator('[data-has-next]').getAttribute('data-has-next'),
    'false',
  );
  empty.finish();
  await empty.close();

  // Representative large library: displayed rows must add no query observers.
  const large = await scenario(
    'large-library browsing commands and observed geometry',
  );
  large.enqueue(
    bootstrap(
      'activities',
      Array.from({ length: 10000 }, (_, index) =>
        activity(
          String(index + 1),
          `Large activity ${String(index + 1).padStart(5, '0')}`,
        ),
      ),
      'large0',
    ),
    bootstrap('photos', [], null),
    changes('large0'),
  );
  const largePage = await large.open();
  await start(largePage, 'large');
  await ready(largePage);
  await state(largePage, 'complete');
  await largePage.waitForFunction(
    () => document.querySelectorAll('tr[data-activity-id]').length === 200,
  );
  const manyObservers = await largePage.evaluate(() =>
    window.libraryProof.observers(),
  );
  assert(
    manyObservers <= 4,
    `200 displayed rows must not add full-library observers: ${manyObservers}`,
  );
  const beforeSelectionRenders = await largePage.evaluate(() =>
    window.libraryProof.renderCount(),
  );
  await largePage.evaluate(async () => {
    window.libraryProof.select([1, 10000]);
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
  assert.equal(
    await largePage.evaluate(() => window.libraryProof.renderCount()),
    beforeSelectionRenders,
    'Selection changes do not fan out through the library provider',
  );
  await largePage.evaluate(() =>
    window.libraryProof.search('Large activity 10000'),
  );
  await largePage.waitForFunction(
    () => document.querySelectorAll('tr[data-activity-id]').length === 1,
  );
  assert.equal(
    await largePage.evaluate(() => window.libraryProof.observers()),
    manyObservers,
    'Query subscriptions stay constant with 1 versus 200 rows',
  );
  assert.deepEqual(
    await largePage.evaluate(() => window.libraryProof.selection()),
    [1, 10000],
    'Ordinary filtering retains hidden selected members',
  );
  await largePage.evaluate(() => window.libraryProof.resize());
  await largePage
    .locator('[data-resize-probe][data-observed-width="240"]')
    .waitFor();
  workCounts.largeLibrary = {
    activities: 10000,
    displayedRows: [200, 1],
    queryObservers: manyObservers,
    selectionLibraryRerenders: 0,
    legacyRowObservers: 400,
    observedContainerWidth: 240,
  };
  large.finish();
  await large.close();

  // Publish each committed page into both mounted hook consumers, without a full fetch.
  const live = await scenario('ordered changes and durable offline reopening');
  const [activityPage, photoPage, initialDone] = live.enqueue(
    bootstrap('activities', [activity('1', 'Initial activity')], 'live0'),
    bootstrap('photos', [photo('photo:1', '1', 'Initial photo')], null, true),
    changes('live0', [], true),
  );
  let page = await live.open();
  await start(page, 'live');
  await consume(live, activityPage);
  await consume(live, photoPage);
  await state(page, 'partial');
  await view(page, ['Initial activity'], []);
  photoPage.release.resolve();
  await consume(live, initialDone);
  await view(page, ['Initial activity'], ['Initial photo']);
  initialDone.release.resolve();
  await ready(page);
  await state(page, 'complete');

  const update = changes('live0', [
    upsertActivity('1', 'Updated activity'),
    upsertPhoto('photo:1', '1', 'Updated photo'),
  ]);
  update.body.nextCursor = 'live1';
  const deletion = changes(
    'live1',
    [
      remove('activity', '1', '3'),
      remove('photo', 'photo:1', '4'),
      upsertActivity('2', 'Discarded duplicate', '5'),
      remove('activity', '2', '6'),
      upsertActivity('2', 'Final activity', '7'),
      upsertPhoto('photo:2', '2', 'Final photo', '8'),
    ],
    true,
  );
  deletion.body.nextCursor = 'live2';
  live.enqueue(update, deletion, changes('live2'));
  const sync = page.evaluate(() => window.libraryProof.sync());
  await consume(live, deletion);
  await view(page, ['Updated activity'], ['Updated photo']);
  deletion.release.resolve();
  await sync;
  await ready(page);
  await view(page, ['Final activity'], ['Final photo']);
  assert.equal(await row(page, '1').count(), 0);
  const persisted = await page.evaluate(() =>
    window.libraryProof.inspect('live'),
  );
  assert.deepEqual(persisted.activities, [{ id: '2', name: 'Final activity' }]);
  assert.deepEqual(persisted.photos, [
    { id: 'photo:2', activityId: '2', caption: 'Final photo' },
  ]);
  assert.equal(persisted.state.changesCursor, 'live2');

  const beforeReopen = live.requests.length;
  await page.close(); // Close the real IDB connection; do not retain React Query memory.
  page = await live.open();
  await live.context.setOffline(true);
  await start(page, 'live');
  await state(page, 'complete');
  await view(page, ['Final activity'], ['Final photo']);
  await page.locator('[data-sync-phase="offline"]').waitFor();
  assert.equal(
    live.requests.length,
    beforeReopen,
    'Offline reopen must read IndexedDB without refetching the library',
  );
  const retry = changes('live2', [
    upsertActivity('2', 'Retried activity'),
    upsertPhoto('photo:2', '2', 'Retried photo'),
  ]);
  retry.body.nextCursor = 'live3';
  live.enqueue(retry, changes('live3'));
  await live.context.setOffline(false);
  await ready(page);
  await view(page, ['Retried activity'], ['Retried photo']);
  const aborted = await page.evaluate(() => window.libraryProof.abortCommit());
  assert.equal(aborted.result.failed, true);
  assert.equal(aborted.result.aborts, 1);
  assert.equal(
    aborted.result.notifications,
    0,
    'Aborted IDB writes must not notify the library owner',
  );
  assert.deepEqual(aborted.result.after, aborted.result.before);
  assert.equal(
    aborted.revisionAfter,
    aborted.revisionBefore,
    'Aborted writes must not publish a new owner revision',
  );
  await view(page, ['Retried activity'], ['Retried photo']);
  // A producer without mounted owners must still invalidate another tab.
  const producer = await live.open();
  await producer.evaluate(() => window.libraryProof.mount(false));
  await producer
    .locator('[data-library-mounted="false"]')
    .waitFor({ state: 'attached' });
  await producer.evaluate(() => window.libraryProof.clearCache('live'));
  await state(page, 'unloaded');
  await view(page, [], []);
  await producer.evaluate(() =>
    window.libraryProof.seed('live', 'cross-tab0', '4', 'Cross-tab activity'),
  );
  await state(page, 'complete');
  await view(page, ['Cross-tab activity'], ['Cross-tab activity photo']);

  // After every consumer/provider releases its lease, reopening the same
  // QueryClient must re-read commits missed while detached from IndexedDB.
  await page.evaluate(() => window.libraryProof.mount(false));
  await page
    .locator('[data-library-mounted="false"]')
    .waitFor({ state: 'attached' });
  await producer.evaluate(() =>
    window.libraryProof.seed('live', 'remount0', '5', 'Remounted activity'),
  );
  const beforeRemount = live.requests.length;
  await live.context.setOffline(true);
  await page.evaluate(() => window.libraryProof.mount(true));
  await state(page, 'complete');
  await view(page, ['Remounted activity'], ['Remounted activity photo']);
  assert.equal(live.requests.length, beforeRemount);
  live.finish();
  await live.close();

  // A response that was already in flight must not repopulate a different scope.
  const fences = await scenario('late scope and deletion responses');
  const lateA = changes(
    'a0',
    [
      upsertActivity('99', 'Old account ghost'),
      upsertPhoto('photo:99', '99', 'Old account ghost photo'),
    ],
    true,
  );
  lateA.body.nextCursor = 'a1';
  const lateB = changes(
    'b0',
    [upsertActivity('88', 'Other account ghost')],
    true,
  );
  lateB.body.nextCursor = 'b1';
  const returnedA = changes('a-return0');
  fences.enqueue(lateA, lateB, returnedA);
  const fencePage = await fences.open();
  await fencePage.evaluate(() =>
    window.libraryProof.seed('account-A', 'a0', '1', 'Account A'),
  );
  await start(fencePage, 'account-A');
  await consume(fences, lateA);
  await view(fencePage, ['Account A'], ['Account A photo']);
  await fencePage.evaluate(() =>
    window.libraryProof.seed('account-B', 'b0', '2', 'Account B'),
  );
  await start(fencePage, 'account-B');
  await consume(fences, lateB);
  await view(fencePage, ['Account B'], ['Account B photo']);
  // Return to the same account identity with a new owner generation before
  // either old request finishes. The old A response must not match new A.
  await fencePage.evaluate(() =>
    window.libraryProof.seed(
      'account-A',
      'a-return0',
      '3',
      'Returned account A',
    ),
  );
  await start(fencePage, 'account-A');
  await consume(fences, returnedA);
  await ready(fencePage);
  await view(fencePage, ['Returned account A'], ['Returned account A photo']);
  // The mounted view can look right while a late write poisons the next offline open.
  const persistedAccounts = () =>
    fencePage.evaluate(async () =>
      Promise.all(
        ['account-A', 'account-B'].map(async (id) => {
          const { activities, photos, state } =
            await window.libraryProof.inspect(id);
          return { activities, photos, cursor: state?.changesCursor };
        }),
      ),
    );
  // Retirement clears the departing account asynchronously.
  await fencePage.waitForFunction(async () => {
    const { state } = await window.libraryProof.inspect('account-B');
    return state === null;
  });
  await fencePage.evaluate(() => window.libraryProof.idle());
  const beforeLateResponses = await persistedAccounts();
  assert.equal(beforeLateResponses[0].cursor, 'a-return0');
  assert.deepEqual(beforeLateResponses[1].activities, []);
  assert.deepEqual(beforeLateResponses[1].photos, []);
  lateA.release.resolve();
  lateB.release.resolve();
  await Promise.all([lateA.settled.promise, lateB.settled.promise]);
  await fencePage.evaluate(() => window.libraryProof.idle());
  await view(fencePage, ['Returned account A'], ['Returned account A photo']);
  assert.equal(await row(fencePage, '99').count(), 0);
  assert.equal(await row(fencePage, '88').count(), 0);
  assert.deepEqual(await persistedAccounts(), beforeLateResponses);

  const lateDeletion = changes(
    'a-return0',
    [upsertActivity('98', 'Deleted account ghost')],
    true,
  );
  lateDeletion.body.nextCursor = 'a-return1';
  fences.enqueue(lateDeletion);
  const pending = fencePage.evaluate(() =>
    window.libraryProof.sync().catch((error) => error.name),
  );
  await consume(fences, lateDeletion);
  const cleared = fencePage.evaluate(() => window.libraryProof.clear());
  await fencePage.locator('[data-library-user="none"]').waitFor();
  lateDeletion.release.resolve();
  await Promise.all([pending, cleared, lateDeletion.settled.promise]);
  await view(fencePage, [], []);
  const deleted = await fencePage.evaluate(() =>
    window.libraryProof.inspect('account-A'),
  );
  assert.deepEqual(deleted.activities, []);
  assert.deepEqual(deleted.photos, []);
  assert.equal(deleted.state, null);
  fences.finish();
  await fences.close();

  // #646: Verify owner enforcement across mismatches, indeterminate offline controls,
  // same-owner recovery, confirmed session replacement, summaries, and reopening.
  const isolation = await scenario(
    'session owner isolation, recovery, replacement and reopening (#646)',
  );
  const isolationPage = await isolation.open();
  await isolationPage.evaluate(() =>
    window.libraryProof.seed(
      'account-A',
      'a0',
      '1',
      'Account A Ride',
      '42',
      true,
    ),
  );

  // 1. Mismatch while /api/v1/me is 500 (indeterminate): reject B's response and
  // preserve A's rendered library, persisted rows, summaries, and checkpoint.
  isolation.enqueue(
    syncError(
      'changes',
      'a0',
      409,
      'session_owner_mismatch',
      'The active session belongs to a different account.',
    ),
    meResponse(null, 500),
  );
  await start(isolationPage, 'account-A', 42);
  await isolationPage.locator('[data-sync-phase="error"]').waitFor();
  await view(isolationPage, ['Account A Ride'], ['Account A Ride photo']);
  const preservedAfter409 = await isolationPage.evaluate(() =>
    window.libraryProof.inspect('account-A'),
  );
  assert.deepEqual(preservedAfter409.activities, [
    { id: '1', name: 'Account A Ride' },
  ]);
  assert.deepEqual(preservedAfter409.summaries, [
    { activityId: '1', revision: '1' },
  ]);
  assert.equal(preservedAfter409.state.changesCursor, 'a0');

  // 2. Foreign 200 payload for account-B (even with B's activity) while /api/v1/me is 503:
  // rejected before persisting/publishing; reopen offline still shows strictly account-A.
  const foreignDelta = changes(
    'a0',
    [upsertActivity('200', 'Account B Intruder', '2', '99')],
    false,
    { owner: { userId: 'account-B', athleteId: '99' } },
  );
  foreignDelta.body.nextCursor = 'b99';
  isolation.enqueue(foreignDelta, meResponse(null, 503));
  await isolationPage.evaluate(() =>
    window.libraryProof.sync().catch(() => undefined),
  );
  await isolationPage.evaluate(() => window.libraryProof.idle());
  await view(isolationPage, ['Account A Ride'], ['Account A Ride photo']);
  assert.equal(await row(isolationPage, '200').count(), 0);
  const preservedAfterForeign = await isolationPage.evaluate(() =>
    window.libraryProof.inspect('account-A'),
  );
  assert.deepEqual(preservedAfterForeign.activities, [
    { id: '1', name: 'Account A Ride' },
  ]);
  assert.deepEqual(preservedAfterForeign.summaries, [
    { activityId: '1', revision: '1' },
  ]);
  assert.equal(preservedAfterForeign.state.changesCursor, 'a0');

  // Reopen offline control: account-A's library, summary, and checkpoint survive intact.
  await isolationPage.close();
  let reopened = await isolation.open();
  await isolation.context.setOffline(true);
  await start(reopened, 'account-A', 42);
  await state(reopened, 'complete');
  await view(reopened, ['Account A Ride'], ['Account A Ride photo']);
  await reopened.locator('[data-sync-phase="offline"]').waitFor();
  const offlineInspected = await reopened.evaluate(() =>
    window.libraryProof.inspect('account-A'),
  );
  assert.deepEqual(offlineInspected.summaries, [
    { activityId: '1', revision: '1' },
  ]);
  assert.equal(offlineInspected.state.changesCursor, 'a0');

  // 3. Same-owner recovery: server returns 409 owner_mismatch, /api/v1/me confirms account-A,
  // and automatic recovery applies account-A's update while keeping summaries intact.
  const recoveredUpdate = changes(
    'a0',
    [
      upsertActivity('1', 'Account A Recovered', '2', '42', {
        streams: {
          generation: 'gen-1',
          revision: '1',
          state: 'current',
          fetch_status: 'succeeded',
          available_types: ['distance', 'altitude'],
          fetched_at: '2026-10-18T00:00:00.000Z',
          expires_at: null,
        },
      }),
    ],
    false,
    { owner: { userId: 'account-A', athleteId: '42' } },
  );
  recoveredUpdate.body.nextCursor = 'a1';
  const recoveredQuiet = changes('a1', [], false, {
    owner: { userId: 'account-A', athleteId: '42' },
  });
  isolation.enqueue(
    syncError(
      'changes',
      'a0',
      409,
      'sync_rebootstrap_required',
      'The requested cursor belongs to a different athlete.',
      { reason: 'owner_mismatch' },
    ),
    meResponse({ id: 'account-A', athleteId: 42 }),
    recoveredUpdate,
    recoveredQuiet,
  );
  await isolation.context.setOffline(false);
  await ready(reopened);
  await view(reopened, ['Account A Recovered'], ['Account A Ride photo']);
  const afterRecovery = await reopened.evaluate(() =>
    window.libraryProof.inspect('account-A'),
  );
  assert.equal(afterRecovery.state.changesCursor, 'a1');
  assert.deepEqual(afterRecovery.summaries, [
    { activityId: '1', revision: '1' },
  ]);

  // 4. Confirmed session replacement (account-A -> account-B): account-A is retired
  // and cleared, account-B bootstraps into auth:account-B, and reopening remains isolated.
  const bActivities = bootstrap(
    'activities',
    [activity('200', 'Account B Ride', '99')],
    'b0',
    false,
    { owner: { userId: 'account-B', athleteId: '99' } },
  );
  const bPhotos = bootstrap(
    'photos',
    [photo('photo:200', '200', 'Account B Photo', '99')],
    null,
    false,
    { owner: { userId: 'account-B', athleteId: '99' } },
  );
  const bQuiet = changes('b0', [], false, {
    owner: { userId: 'account-B', athleteId: '99' },
  });
  isolation.enqueue(
    syncError(
      'changes',
      'a1',
      409,
      'session_owner_mismatch',
      'The active session belongs to a different account.',
    ),
    meResponse({ id: 'account-B', athleteId: 99 }),
    bActivities,
    bPhotos,
    bQuiet,
  );
  await reopened.evaluate(() =>
    window.libraryProof.sync().catch(() => undefined),
  );
  await reopened.locator('[data-library-user="account-B"]').waitFor();
  await ready(reopened);
  await state(reopened, 'complete');
  await view(reopened, ['Account B Ride'], ['Account B Photo']);
  await reopened.waitForFunction(async () => {
    const { state } = await window.libraryProof.inspect('account-A');
    return state === null;
  });
  await reopened.evaluate(() => window.libraryProof.idle());

  // Reopen offline as account-B and assert complete isolation across rows, summaries, and checkpoints.
  await reopened.close();
  reopened = await isolation.open();
  await isolation.context.setOffline(true);
  await start(reopened, 'account-B', 99);
  await state(reopened, 'complete');
  await view(reopened, ['Account B Ride'], ['Account B Photo']);
  const [finalA, finalB] = await reopened.evaluate(() =>
    Promise.all([
      window.libraryProof.inspect('account-A'),
      window.libraryProof.inspect('account-B'),
    ]),
  );
  assert.deepEqual(finalA.activities, []);
  assert.deepEqual(finalA.photos, []);
  assert.deepEqual(finalA.summaries, []);
  assert.equal(finalA.state, null);
  assert.deepEqual(finalB.activities, [{ id: '200', name: 'Account B Ride' }]);
  assert.deepEqual(finalB.photos, [
    { id: 'photo:200', activityId: '200', caption: 'Account B Photo' },
  ]);
  assert.deepEqual(finalB.summaries, []);
  assert.equal(finalB.state.changesCursor, 'b0');
  assert.equal(finalB.state.ownerAthleteId, '99');

  // #488: a confirmed owner sweep finds complete scopes and orphaned rows with
  // no checkpoint, while the active account's records and checkpoint survive.
  await reopened.evaluate(async () => {
    await window.libraryProof.seed(
      'account-A',
      'retired-a',
      '500',
      'Retired Account A',
      '42',
      true,
    );
    await window.libraryProof.seedOrphan(
      'orphan-without-checkpoint',
      '501',
      'Orphaned Row',
      '42',
    );
  });
  const retention = await reopened.evaluate(() =>
    window.libraryProof.retain('account-B'),
  );
  assert.deepEqual(retention.clearedUserIds, [
    'account-A',
    'orphan-without-checkpoint',
  ]);
  const [retiredA, orphaned, retainedB] = await reopened.evaluate(() =>
    Promise.all([
      window.libraryProof.inspect('account-A'),
      window.libraryProof.inspect('orphan-without-checkpoint'),
      window.libraryProof.inspect('account-B'),
    ]),
  );
  assert.deepEqual(retiredA.activities, []);
  assert.deepEqual(retiredA.photos, []);
  assert.deepEqual(retiredA.summaries, []);
  assert.equal(retiredA.state, null);
  assert.deepEqual(orphaned.activities, []);
  assert.equal(orphaned.state, null);
  assert.deepEqual(retainedB.activities, [
    { id: '200', name: 'Account B Ride' },
  ]);
  assert.equal(retainedB.state.changesCursor, 'b0');

  // A confirmed disconnection hides and clears the current scope through the
  // real provider, without needing a fresh previous-user ref or any network.
  await isolation.context.setOffline(true);
  await start(reopened, 'account-B', 99, false);
  await reopened.waitForFunction(async () => {
    const { state } = await window.libraryProof.inspect('account-B');
    return state === null;
  });
  await view(reopened, [], []);
  const disconnectedB = await reopened.evaluate(() =>
    window.libraryProof.inspect('account-B'),
  );
  assert.deepEqual(disconnectedB.activities, []);
  assert.deepEqual(disconnectedB.photos, []);
  assert.equal(disconnectedB.state, null);
  workCounts.retention = {
    sweptScopes: retention.clearedUserIds,
    retainedScope: retention.retainedUserId,
    disconnectedScopeCleared: disconnectedB.state === null,
  };
  isolation.finish();
  await isolation.close();

  await freshLoadRetention();
  await crossTabWriterLease();
}

async function freshLoadRetention() {
  // #488: a fresh signed-out SSR session is confirmed by /api/v1/me. The real
  // provider then retires all orphaned IndexedDB scopes and old shell URLs.
  const fresh = await scenario('fresh-load cache retention (#488)');
  const page = await fresh.open();
  await page.evaluate(async () => {
    window.libraryProof.mount(false);
    window.libraryProof.reset();
    await window.libraryProof.seed(
      'expired-account',
      'expired0',
      '600',
      'Expired Account Ride',
      '42',
      true,
    );
    await window.libraryProof.seed(
      'other-account',
      'other0',
      '601',
      'Other Account Ride',
      '99',
      true,
    );
    await window.libraryProof.seedOrphan(
      'row-without-checkpoint',
      '602',
      'Checkpoint-less Row',
      '42',
    );
    const shell = await caches.open('activitymap-shell-v3');
    await shell.put(
      '/list?activity=600',
      new Response('expired authenticated shell', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    const unrelated = await caches.open('unrelated');
    await unrelated.put('/keep', new Response('keep'));
    window.libraryProof.fresh(null);
  });
  const [signedOut] = fresh.enqueue(meResponse(null, 401));
  await page.evaluate(() => window.libraryProof.mount(true));
  await consume(fresh, signedOut);
  await signedOut.settled.promise;
  await page.waitForFunction(async () => {
    const scopes = await Promise.all([
      window.libraryProof.inspect('expired-account'),
      window.libraryProof.inspect('other-account'),
      window.libraryProof.inspect('row-without-checkpoint'),
    ]);
    return scopes.every(
      ({ activities, photos, summaries, state }) =>
        activities.length === 0 &&
        photos.length === 0 &&
        summaries.length === 0 &&
        state === null,
    );
  });
  await page.waitForFunction(async () => {
    const names = await caches.keys();
    return (
      names.includes('unrelated') &&
      !names.some((name) => name.startsWith('activitymap-'))
    );
  });
  const expired = await page.evaluate(() =>
    window.libraryProof.inspect('expired-account'),
  );
  assert.deepEqual(expired.activities, []);
  assert.deepEqual(expired.summaries, []);
  assert.equal(expired.state, null);
  workCounts.freshRetention = {
    confirmedStatus: 401,
    clearedScopes: [
      'expired-account',
      'other-account',
      'row-without-checkpoint',
    ],
    authenticatedShellCleared: true,
    unrelatedCachePreserved: true,
  };
  await page.close();

  // Cold offline reopening is allowed: neither the first initialized render nor
  // a later 503 may sweep the connected library, other scopes, or shell HTML.
  const offline = await fresh.open();
  await offline.evaluate(async () => {
    window.libraryProof.mount(false);
    window.libraryProof.start('offline-account', 42);
    await window.libraryProof.seed(
      'offline-account',
      'offline0',
      '700',
      'Offline Account',
      '42',
      false,
    );
    await window.libraryProof.seedOrphan(
      'indeterminate-orphan',
      '701',
      'Indeterminate Orphan',
      '42',
    );
    const shell = await caches.open('activitymap-shell-v3');
    await shell.put(
      '/list',
      new Response('authorized offline shell', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    window.libraryProof.fresh('offline-account', 42);
  });
  await fresh.context.setOffline(true);
  await offline.evaluate(() => window.libraryProof.mount(true));
  await offline.locator('[data-sync-phase="offline"]').waitFor();
  await view(offline, ['Offline Account'], ['Offline Account photo']);
  const beforeIndeterminate = await offline.evaluate(async () => ({
    orphan: await window.libraryProof.inspect('indeterminate-orphan'),
    caches: await caches.keys(),
  }));
  assert.deepEqual(beforeIndeterminate.orphan.activities, [
    { id: '701', name: 'Indeterminate Orphan' },
  ]);
  assert(beforeIndeterminate.caches.includes('activitymap-shell-v3'));

  const indeterminate = meResponse(null, 503);
  const quiet = changes('offline0', [], true, {
    owner: { userId: 'offline-account', athleteId: '42' },
  });
  fresh.enqueue(indeterminate, quiet);
  await fresh.context.setOffline(false);
  await consume(fresh, indeterminate);
  await consume(fresh, quiet);
  await offline.locator('[data-sync-phase="error"]').waitFor();
  quiet.release.resolve();
  await ready(offline);
  const afterIndeterminate = await offline.evaluate(async () => ({
    account: await window.libraryProof.inspect('offline-account'),
    orphan: await window.libraryProof.inspect('indeterminate-orphan'),
    caches: await caches.keys(),
  }));
  assert.deepEqual(afterIndeterminate.account.activities, [
    { id: '700', name: 'Offline Account' },
  ]);
  assert.equal(afterIndeterminate.account.state.changesCursor, 'offline0');
  assert.deepEqual(afterIndeterminate.orphan.activities, [
    { id: '701', name: 'Indeterminate Orphan' },
  ]);
  assert(afterIndeterminate.caches.includes('activitymap-shell-v3'));
  workCounts.freshRetention.offlineAndIndeterminatePreserved = true;
  fresh.finish();
  await fresh.close();
}

async function crossTabWriterLease() {
  // #647: pages of one browser context share IndexedDB. One tab leads the
  // library's network sync; the others read, refresh on commits and forward
  // sync requests. Closing either tab mid-sync keeps every record.
  const tabs = await scenario(
    'cross-tab writer lease, handoff and reopening (#647)',
    { isolateDevReloads: true },
  );
  const sentBy = (index) =>
    tabs.requests.filter((request) => request.page === index).length;
  const names = (count) =>
    Array.from({ length: count }, (_, index) => `Tab activity ${index + 1}`);
  const [, pausedPage] = tabs.enqueue(
    bootstrap('activities', [activity('1', 'Tab activity 1')], 'tabs0', false, {
      nextCursor: 'tabs-page2',
    }),
    {
      // Only the first bootstrap page carries the snapshot cursor.
      ...bootstrap('activities', [activity('2', 'Tab activity 2')], null, true),
      cursor: 'tabs-page2',
    },
  );
  const leader = await tabs.open(); // page 0
  await start(leader, 'tabs');
  await consume(tabs, pausedPage); // The leader is between bootstrap pages.
  const follower = await tabs.open(); // page 1
  await start(follower, 'tabs');
  await state(follower, 'partial');
  await view(follower, names(1), []);
  assert.equal(sentBy(1), 0, 'A follower sends no sync requests');

  // Close the leader mid-bootstrap. The follower takes the lease and starts
  // over from the partial scope instead of completing someone else's pages.
  tabs.enqueue(
    bootstrap('activities', [activity('1', 'Tab activity 1')], 'tabs1', false, {
      nextCursor: 'tabs-page2',
    }),
    {
      ...bootstrap('activities', [activity('2', 'Tab activity 2')], null),
      cursor: 'tabs-page2',
    },
    bootstrap('photos', [photo('photo:2', '2', 'Tab photo')], null),
    changes('tabs1'),
  );
  await leader.close();
  pausedPage.release.resolve(); // The closed tab never receives it.
  await ready(follower);
  await state(follower, 'complete');
  await view(follower, names(2), ['Tab photo']);
  assert.equal(sentBy(1), 4, 'The new leader ran the whole bootstrap');

  // A follower's sync request runs in the leader; commits reach both tabs.
  const reader = await tabs.open(); // page 2
  await start(reader, 'tabs');
  await state(reader, 'complete');
  await view(reader, names(2), ['Tab photo']);
  await reader.locator('[data-sync-phase="ready"]').waitFor();
  const third = changes('tabs1', [upsertActivity('3', 'Tab activity 3', '9')]);
  third.body.nextCursor = 'tabs2';
  tabs.enqueue(third, changes('tabs2'));
  await reader.evaluate(() => window.libraryProof.sync());
  await view(reader, names(3), ['Tab photo']);
  await view(follower, names(3), ['Tab photo']);
  assert.equal(sentBy(2), 0, 'Sync requests are forwarded to the leader');

  // A hidden leader no longer polls on its own. A follower that becomes
  // visible still reaches it, so the visible tab stays current.
  await follower.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const hiddenLeaderPoll = changes('tabs2');
  tabs.enqueue(hiddenLeaderPoll);
  await reader.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
  await consume(tabs, hiddenLeaderPoll);
  await hiddenLeaderPoll.settled.promise;
  assert.equal(
    tabs.requests.at(-1).page,
    1,
    "The hidden leader runs the visible follower's poll",
  );
  assert.equal(sentBy(2), 0);

  // Close the requesting follower while the leader's incremental pass is in
  // flight: the leader still commits the page and its checkpoint.
  const closing = await tabs.open(); // page 3
  await start(closing, 'tabs');
  await state(closing, 'complete');
  const fourth = changes(
    'tabs2',
    [upsertActivity('4', 'Tab activity 4', '10')],
    true,
  );
  fourth.body.nextCursor = 'tabs3';
  tabs.enqueue(fourth, changes('tabs3'));
  void closing
    .evaluate(() => window.libraryProof.sync())
    .catch(() => undefined);
  await consume(tabs, fourth);
  await closing.close();
  fourth.release.resolve();
  await view(follower, names(4), ['Tab photo']);
  await view(reader, names(4), ['Tab photo']);
  await follower.evaluate(() => window.libraryProof.idle());

  // Reopen offline from IndexedDB alone: every record and the checkpoint.
  await reader.close();
  await follower.close();
  const beforeTabsReopen = tabs.requests.length;
  const reopenedTab = await tabs.open();
  await tabs.context.setOffline(true);
  await start(reopenedTab, 'tabs');
  await state(reopenedTab, 'complete');
  await view(reopenedTab, names(4), ['Tab photo']);
  const persistedTabs = await reopenedTab.evaluate(() =>
    window.libraryProof.inspect('tabs'),
  );
  assert.deepEqual(persistedTabs.activities.map(({ id }) => id).sort(), [
    '1',
    '2',
    '3',
    '4',
  ]);
  assert.deepEqual(persistedTabs.photos, [
    { id: 'photo:2', activityId: '2', caption: 'Tab photo' },
  ]);
  assert.equal(persistedTabs.state.bootstrapComplete, true);
  assert.equal(persistedTabs.state.changesCursor, 'tabs3');
  assert.equal(typeof persistedTabs.state.revision, 'string');
  assert.equal(tabs.requests.length, beforeTabsReopen);
  workCounts.crossTab = {
    pages: tabs.pages.length,
    requestsByPage: tabs.pages.map((_, index) => sentBy(index)),
    droppedDevMessages: tabs.droppedDevMessages,
  };
  tabs.finish();
  await tabs.close();
}

const fixtureSource = `
'use client';
import { Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ActivityListView } from '~/components/list/activity-list';
import { OfflineSyncProvider } from '~/components/providers/offline-sync';
import { BrowsingProvider, useBrowsingLibrary } from '~/hooks/use-browsing-library';
import { usePhotos } from '~/hooks/use-photos';
import { observeMapResize } from '~/lib/map-resize';
import { getLibraryOwner } from '~/lib/sync/library-owner';
import { requestLibrarySync, waitForLibrarySyncIdle } from '~/lib/sync/library-sync';
import { useBrowserSyncStatus } from '~/lib/sync/browser-status';
import { clearDeletedAccountData } from '~/lib/account-deletion';
import { retainConfirmedAccount } from '~/lib/sync/account-retention';
import { seedLibrary, seedOrphanedLibraryActivity, inspectLibrary, clearLibrary, abortLibraryCommit } from '~/lib/sync/library-owner-vectors.browser';
import { useShallowStore } from '~/store';
import type { InitialAuth } from '~/store/auth';
function OwnerState({ scope }: { scope: string }) {
  const client = useQueryClient();
  const owner = getLibraryOwner(client, scope);
  const snapshot = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getServerSnapshot);
  return <output data-library-state={snapshot.completeness}>{snapshot.completeness}</output>;
}
function Controls({ setMounted, setFreshAuth }: { setMounted: (value: boolean) => void; setFreshAuth: (value: InitialAuth | undefined) => void }) {
  const client = useQueryClient();
  useEffect(() => {
    (window as any).libraryProof = {
      start: (id: string, athleteId = 42, stravaConnected = true) => useShallowStore.getState().initializeAuth({ currentUser: { id, name: id, email: null, image: null, athleteId, stravaConnected, stravaPermissions: null } }),
      reset: () => useShallowStore.getState().initializeAuth({ currentUser: null }),
      fresh: (id: string | null, athleteId = 42, stravaConnected = true) => setFreshAuth({ currentUser: id ? { id, name: id, email: null, image: null, athleteId, stravaConnected, stravaPermissions: null } : null }),
      seed: seedLibrary,
      seedOrphan: seedOrphanedLibraryActivity,
      retain: (id: string | null) => retainConfirmedAccount(id ? { id, stravaConnected: true } : null, { clearAccount: clearLibrary, clearAuthenticatedShell: async () => undefined }),
      renderCount: () => (window as any).libraryRenders ?? 0,
      observers: () => client.getQueryCache().getAll().reduce((count, query) => count + query.getObserversCount(), 0),
      selection: () => useShallowStore.getState().selected,
      select: (ids: number[]) => useShallowStore.getState().setSelected(ids),
      search: (value: string) => useShallowStore.getState().setSearch(value),
      resize: () => { const element = document.querySelector<HTMLElement>('[data-resize-probe]')!; element.style.width = '240px'; },
      clearCache: clearLibrary,
      mount: setMounted,
      inspect: inspectLibrary,
      idle: () => waitForLibrarySyncIdle(client),
      sync: () => requestLibrarySync(client, 'auth:' + useShallowStore.getState().user!.id),
      clear: () => clearDeletedAccountData(useShallowStore.getState().user!.id),
      abortCommit: async () => {
        const user = useShallowStore.getState().user!.id;
        const owner = getLibraryOwner(client, 'auth:' + user);
        const revisionBefore = owner.getSnapshot().revision;
        const result = await abortLibraryCommit(user);
        return { result, revisionBefore, revisionAfter: owner.getSnapshot().revision };
      },
    };
    return () => { delete (window as any).libraryProof; };
  }, [client, setMounted, setFreshAuth]);
  return <div data-resize-probe style={{ width: 100, height: 1 }} ref={element => { if (!element) return; return observeMapResize({ getContainer: () => element, resize: () => { element.dataset.observedWidth = String(element.getBoundingClientRect().width); } }); }} />;
}
function Library({ initialAuth }: { initialAuth?: InitialAuth }) {
  if (typeof window !== 'undefined') (window as any).libraryRenders = ((window as any).libraryRenders ?? 0) + 1;
  const userId = useShallowStore(state => state.user?.id);
  const { query: activities, filterIDs } = useBrowsingLibrary();
  const photos = usePhotos();
  const phase = useBrowserSyncStatus(state => userId ? state.byUser[userId]?.phase : 'idle');
  return <div className="flex h-dvh flex-col" data-library-user={userId ?? 'none'}>
    <OfflineSyncProvider initialAuth={initialAuth} />
    <div><output data-sync-phase={phase}>{phase}</output><output data-has-next={String(activities.hasNextPage)}>{String(activities.hasNextPage)}</output>{userId && <OwnerState scope={'auth:' + userId} />}</div>
    <ul aria-label="Library photos">{(photos.data ?? []).map(photo => <li key={photo.unique_id} data-library-photo={photo.unique_id}>{photo.caption}</li>)}</ul>
    <div className="min-h-0 flex-1"><ActivityListView activities={activities.data} photos={photos.data} filterIDs={filterIDs} hasNextPage={activities.hasNextPage} isFetching={activities.isFetching} /></div>
  </div>;
}
export default function Review() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  const [mounted, setMounted] = useState(true);
  const [freshAuth, setFreshAuth] = useState<InitialAuth | undefined>(undefined);
  return <Suspense><QueryClientProvider client={client}><Controls setMounted={setMounted} setFreshAuth={setFreshAuth} /><div data-library-mounted={String(mounted)}>{mounted && <BrowsingProvider><Library initialAuth={freshAuth} /></BrowsingProvider>}</div></QueryClientProvider></Suspense>;
}
`;

export async function prepareLibraryFixture(directory = root) {
  const fixtureRoute = join(directory, 'src/app/library-owner-test');
  await mkdir(fixtureRoute); // Never replace another invocation's fixture.
  try {
    await writeFile(join(fixtureRoute, 'page.tsx'), fixtureSource, {
      flag: 'wx',
    });
  } catch (error) {
    await rm(fixtureRoute, { recursive: true, force: true });
    throw error;
  }
}

async function main() {
  const abort = new AbortController();
  const interrupted = new Promise((_, reject) =>
    abort.signal.addEventListener(
      'abort',
      () => reject(new Error('Library proof interrupted')),
      { once: true },
    ),
  );
  void interrupted.catch(() => undefined); // The compile phase may observe abort before the assertion race.
  const interrupt = () => {
    process.exitCode = 130;
    abort.abort();
  };
  const terminate = () => {
    process.exitCode = 143;
    abort.abort();
  };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  await mkdir(output, { recursive: true });
  if (process.env.LIBRARY_OWNER_PREPARED !== '1') await prepareLibraryFixture();
  try {
    const deadline = AbortSignal.any([
      abort.signal,
      AbortSignal.timeout(120000),
    ]);
    while (true) {
      const response = await fetch(new URL('/library-owner-test', base), {
        signal: deadline,
      });
      await response.arrayBuffer();
      if (response.ok) break;
      assert.equal(
        response.status,
        404,
        `Fixture compilation failed: ${response.status}`,
      );
      await delay(200, undefined, { signal: deadline });
    }
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROME_PATH
        ? { executablePath: process.env.CHROME_PATH }
        : {}),
    });
    await Promise.race([
      verify(),
      interrupted,
      new Promise((_, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              new Error('Library owner browser proof exceeded 180 seconds'),
            ),
          180000,
        );
      }),
    ]);
    await writeFile(
      join(output, 'result.json'),
      JSON.stringify(
        {
          passed: true,
          runId: process.env.LIBRARY_OWNER_RUN_ID ?? null,
          results,
          workCounts,
        },
        null,
        2,
      ),
    );
    console.log(
      JSON.stringify(
        {
          passed: true,
          runId: process.env.LIBRARY_OWNER_RUN_ID ?? null,
          results,
          workCounts,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    await writeFile(join(output, 'failure.txt'), error.stack ?? String(error));
    for (const [index, record] of contexts.entries()) {
      await Promise.allSettled(
        record.context.pages().map(async (page, pageIndex) => {
          await page.screenshot({
            path: join(output, `failure-${index}-${pageIndex}.png`),
            timeout: 5000,
          });
          await writeFile(
            join(output, `failure-${index}-${pageIndex}.html`),
            await page.content(),
          );
        }),
      );
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
    for (const [index, record] of contexts.entries()) {
      for (const step of record.pending) step.release.resolve();
      await writeFile(
        join(output, `requests-${index}.json`),
        JSON.stringify(
          {
            name: record.name,
            requests: record.requests,
            unexpected: record.unexpected,
            errors: record.errors,
            console: record.console,
            failedRequests: record.failedRequests,
          },
          null,
          2,
        ),
      );
      await record.context.tracing
        .stop({ path: join(output, `trace-${index}.zip`) })
        .catch(() => undefined);
    }
    await browser?.close();
    await rm(route, { recursive: true, force: true });
    await rm(join(root, '.next/dev/types/app/library-owner-test'), {
      recursive: true,
      force: true,
    });
  }
}

if (
  process.argv[1] &&
  (await realpath(process.argv[1])) === fileURLToPath(import.meta.url)
)
  await main();
