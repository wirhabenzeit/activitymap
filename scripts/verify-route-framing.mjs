// Exercise production Map route fitting, including highlighted targets,
// animated fits, interruption, superseded requests and reduced motion.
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
const output = resolve(process.argv[3] || '/tmp/activitymap-route-framing');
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
const selectedIDs = [20279947341, 20253423469, 20141348300];
const highlightedID = selectedIDs[0];
const activities = gallery.activities.filter((activity) =>
  selectedIDs.includes(Number(activity.id)),
);
assert.equal(activities.length, selectedIDs.length);

await prepareBrowserFixture(fixtureRoot, 'routeFraming');
await mkdir(output, { recursive: true });
const report = {
  browser: null,
  routeFraming: [],
  browserErrors: [],
};
let browser;
let failure;
const evidences = [];
try {
  await waitForFixtureRoute(new URL('/route-framing-test', base), 300000);
  browser = await launchBrowser();
  report.browser = browser.version();

  const openContext = async (reducedMotion, name) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      reducedMotion,
      serviceWorkers: 'block',
      locale: 'en-US',
      timezoneId: 'Europe/Zurich',
    });
    await context.addInitScript(
      ({ activities, selectedIDs }) => {
        window.__ACTIVITYMAP_GALLERY__ = {
          activities,
          selectedIDs,
          offlineMap: true,
        };
        localStorage.setItem('theme', 'light');
        localStorage.removeItem('activitymap-ui-state');
      },
      { activities, selectedIDs },
    );
    evidences.push(
      await recordBrowserEvidence(context, {
        base,
        output: join(output, name),
      }),
    );
    return context;
  };

  const openPage = async (context) => {
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const response = await page.goto(
      new URL('/route-framing-test', base).href,
      { timeout: 120000 },
    );
    assert(response?.ok(), `Navigation failed: ${response?.status()}`);
    await page.waitForFunction(
      (expected) =>
        Boolean(window.__ROUTE_FRAMING_TEST__) &&
        window.__ACTIVITYMAP_GALLERY_MAP__?.isStyleLoaded() &&
        !window.__ACTIVITYMAP_GALLERY_MAP__.isMoving() &&
        window.__ROUTE_FRAMING_TEST__.snapshot().selected.length === expected &&
        document.querySelector('[data-route-fit="idle"]') &&
        document.querySelectorAll('#map-route-panel tbody tr[data-activity-id]')
          .length === expected,
      selectedIDs.length,
    );
    await page.addStyleTag({
      content: 'nextjs-portal { display: none !important; }',
    });
    return { page, errors };
  };

  const snapshot = (page) =>
    page.evaluate(() => window.__ROUTE_FRAMING_TEST__.snapshot());
  const camera = (page) =>
    page.evaluate(() => {
      const map = window.__ACTIVITYMAP_GALLERY_MAP__;
      const center = map.getCenter();
      return {
        longitude: center.lng,
        latitude: center.lat,
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
        moving: map.isMoving(),
      };
    });
  const waitIdle = (page, timeout = 5000) =>
    page.waitForFunction(
      () =>
        document.querySelector('[data-route-fit="idle"]') &&
        window.__ROUTE_FRAMING_TEST__.snapshot().routeFitRequest === null,
      undefined,
      { timeout },
    );
  const waitStopped = (page) =>
    page.waitForFunction(() => !window.__ACTIVITYMAP_GALLERY_MAP__.isMoving());
  const waitFrames = (page, count = 2) =>
    page.evaluate(
      (count) =>
        new Promise((resolve) => {
          let left = count;
          const tick = () =>
            --left <= 0 ? resolve() : requestAnimationFrame(tick);
          requestAnimationFrame(tick);
        }),
      count,
    );
  const near = (a, b, tolerance = 0.002) =>
    Math.abs(a.longitude - b.longitude) < tolerance &&
    Math.abs(a.latitude - b.latitude) < tolerance &&
    Math.abs(a.zoom - b.zoom) < tolerance;
  const startTracking = (page) =>
    page.evaluate(() => {
      const map = window.__ACTIVITYMAP_GALLERY_MAP__;
      const track = { samples: [], stopped: false };
      window.__FRAMING_FRAME_TRACK__ = track;
      const sample = () => {
        if (track.stopped) return;
        const center = map.getCenter();
        track.samples.push({
          longitude: center.lng,
          latitude: center.lat,
          zoom: map.getZoom(),
          t: performance.now(),
        });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
  const stopTracking = async (page) => {
    await waitFrames(page, 2);
    return page.evaluate(() => {
      const track = window.__FRAMING_FRAME_TRACK__;
      track.stopped = true;
      return track.samples;
    });
  };
  const reportCase = (id, details) => {
    report.routeFraming.push({ id, ...details });
  };

  const animated = await openContext('no-preference', 'animated');
  {
    const { page, errors } = await openPage(animated);
    try {
      await page
        .getByRole('button', { name: 'Fit selection', exact: true })
        .click();
      await waitIdle(page, 5000);
      const allFit = await camera(page);

      const row = page.locator(
        `#map-route-panel tbody tr[data-activity-id="${highlightedID}"]`,
      );
      await row.getByRole('button', { name: /^Make active:/ }).click();
      await page.waitForFunction(
        (id) => window.__ROUTE_FRAMING_TEST__.snapshot().highlighted === id,
        highlightedID,
      );
      assert.equal(
        await page
          .getByRole('button', { name: 'Fit route', exact: true })
          .count(),
        1,
      );
      assert.equal(
        await page
          .getByRole('button', { name: 'Fit selection', exact: true })
          .count(),
        0,
      );
      await page
        .getByRole('button', { name: 'Fit route', exact: true })
        .click();
      await waitIdle(page, 5000);
      const routeFit = await camera(page);
      const state = await snapshot(page);
      assert.ok(
        routeFit.zoom > allFit.zoom + 0.2,
        `Fit route should frame the highlighted route closer than the group: ${JSON.stringify({ allFit, routeFit })}`,
      );
      assert.notEqual(
        Math.round(routeFit.latitude * 100),
        Math.round(allFit.latitude * 100),
      );
      assert(near(routeFit, state.position));
      assert.deepEqual(errors, []);
      reportCase('highlighted-target', {
        allFit,
        routeFit,
        label: 'Fit route',
      });
      console.log(
        'PASS highlighted-target: Fit route frames only the active route in Results',
      );
    } finally {
      await page.close();
    }
  }

  {
    const { page, errors } = await openPage(animated);
    try {
      const before = await camera(page);
      await startTracking(page);
      await page
        .getByRole('button', { name: 'Fit selection', exact: true })
        .click();
      await waitIdle(page, 5000);
      const samples = await stopTracking(page);
      const after = await camera(page);
      const state = await snapshot(page);
      const changed = samples.filter((sample) => !near(sample, before, 1e-4));
      const intermediate = changed.filter(
        (sample) => !near(sample, after, 1e-3),
      );
      assert.ok(
        Math.abs(after.zoom - before.zoom) > 0.2 ||
          Math.abs(after.latitude - before.latitude) > 0.01,
        'Fit should change the camera',
      );
      assert.ok(
        intermediate.length >= 2,
        `Animated fit should emit intermediate camera frames: ${JSON.stringify({ before, after, samples: samples.length })}`,
      );
      const span = changed.at(-1).t - changed[0].t;
      assert.ok(
        span >= 100,
        `Animated fit should move over time rather than jump at once: ${span}ms`,
      );
      assert(near(after, state.position));
      assert.deepEqual(errors, []);
      reportCase('animated-fit', {
        samples: samples.length,
        intermediateFrames: intermediate.length,
        durationMs: Math.round(span),
        before,
        after,
      });
      console.log(
        `PASS animated-fit: ${intermediate.length} intermediate frames over ${Math.round(span)}ms`,
      );
    } finally {
      await page.close();
    }
  }

  {
    const { page, errors } = await openPage(animated);
    try {
      await page
        .getByRole('button', { name: 'Fit selection', exact: true })
        .click();
      await waitIdle(page, 5000);
      const target = await camera(page);
      await page.evaluate(() =>
        window.__ACTIVITYMAP_GALLERY_MAP__.jumpTo({
          center: [8, 47],
          zoom: 5,
          bearing: 0,
          pitch: 0,
        }),
      );
      await waitStopped(page);
      await page
        .getByRole('button', { name: 'Fit selection', exact: true })
        .click();
      await page.waitForFunction(
        () => window.__ACTIVITYMAP_GALLERY_MAP__.isMoving(),
        undefined,
        { timeout: 3000 },
      );
      const bounds = await page.evaluate(() => {
        const rect = window.__ACTIVITYMAP_GALLERY_MAP__
          .getCanvas()
          .getBoundingClientRect();
        return rect.toJSON();
      });
      const startX = bounds.x + 120;
      const startY = bounds.y + Math.min(260, bounds.height * 0.25);
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX + 80, startY + 50, { steps: 6 });
      await page.mouse.up();
      await waitIdle(page, 1500);
      await waitStopped(page);
      const interrupted = await camera(page);
      await page.waitForTimeout(650);
      const settled = await camera(page);
      assert(near(interrupted, settled, 0.01));
      assert.ok(
        settled.zoom < target.zoom - 0.1,
        `Gesture interruption must keep the interrupted camera: ${JSON.stringify({ target, settled })}`,
      );
      assert.deepEqual(errors, []);
      reportCase('interrupted-gesture', { target, settled });
      console.log(
        'PASS interrupted-gesture: drag stops the fit and clears it promptly',
      );
    } finally {
      await page.close();
    }
  }

  {
    const { page, errors } = await openPage(animated);
    try {
      await page.evaluate(() =>
        window.__ACTIVITYMAP_GALLERY_MAP__.jumpTo({
          center: [8, 47],
          zoom: 5,
          bearing: 0,
          pitch: 0,
        }),
      );
      await waitStopped(page);
      await page
        .getByRole('button', { name: 'Fit selection', exact: true })
        .click();
      await page.waitForFunction(
        () => window.__ACTIVITYMAP_GALLERY_MAP__.isMoving(),
        undefined,
        { timeout: 3000 },
      );
      const started = Date.now();
      await page.evaluate(() => window.__ACTIVITYMAP_GALLERY_MAP__.stop());
      await waitIdle(page, 1500);
      const elapsed = Date.now() - started;
      const stopped = await camera(page);
      await page.waitForTimeout(400);
      const later = await camera(page);
      assert(near(stopped, later, 0.01));
      assert.deepEqual(errors, []);
      reportCase('external-stop', { elapsedMs: elapsed, stopped });
      console.log(
        `PASS external-stop: interrupted camera fit cleared in ${elapsed}ms`,
      );
    } finally {
      await page.close();
    }
  }

  {
    // A tablet keeps most of the map beside the results, through rotation.
    const { page, errors } = await openPage(animated);
    try {
      const panel = page.locator('#map-route-panel');
      const widths = {};
      for (const [name, width, height, share] of [
        ['portrait', 820, 1100, 0.5],
        ['landscape', 1180, 740, 0.46],
      ]) {
        const before = await camera(page);
        await page.setViewportSize({ width, height });
        await page.waitForFunction(
          (limit) =>
            document.querySelector('#map-route-panel').offsetWidth <= limit,
          width * share,
        );
        await page.waitForTimeout(400);
        const after = await camera(page);
        assert(
          near(before, after, 0.01),
          `${name}: resizing moved the camera: ${JSON.stringify({ before, after })}`,
        );
        const box = await panel.boundingBox();
        assert(box.width >= 380, `${name}: panel too narrow: ${box.width}`);
        if (name === 'landscape') {
          // The list waits, shifted aside, behind the detail opened below.
          await panel.getByText('2 of 3').first().waitFor();
          await page
            .getByRole('button', { name: 'Back to selected activities' })
            .click();
          await page.waitForTimeout(600);
        }
        const cut = await panel.evaluate((element) => {
          const outer = element.getBoundingClientRect();
          return [...element.querySelectorAll('button, th, td')]
            .map((cell) => [cell, cell.getBoundingClientRect()])
            .filter(
              ([, inner]) =>
                inner.width > 0 &&
                (inner.left < outer.left - 1 || inner.right > outer.right + 1),
            )
            .map(([cell, inner]) => ({
              cell: cell.ariaLabel ?? cell.textContent?.slice(0, 40),
              left: inner.left - outer.left,
              right: inner.right - outer.right,
            }));
        });
        assert.deepEqual(cut, [], `${name}: controls or metrics are cut off`);
        if (name === 'portrait') {
          await panel.locator('tbody tr[data-activity-id]').nth(1).click();
          await panel.getByText('2 of 3').first().waitFor();
        }
        widths[name] = box.width;
      }
      assert.deepEqual(
        (await snapshot(page)).selected.toSorted(),
        selectedIDs.toSorted(),
      );
      assert.deepEqual(errors, []);
      reportCase('tablet-panel', widths);
      console.log(
        `PASS tablet-panel: narrow panel, camera and detail survive rotation ${JSON.stringify(widths)}`,
      );
    } finally {
      await page.close();
    }
  }

  {
    const { page, errors } = await openPage(animated);
    try {
      const firstID = selectedIDs[0];
      const secondID = selectedIDs[2];
      await page.evaluate(
        (id) => window.__ROUTE_FRAMING_TEST__.requestFit([id]),
        secondID,
      );
      await waitIdle(page, 5000);
      const expectedSecond = (await snapshot(page)).position;
      await page.evaluate(() =>
        window.__ACTIVITYMAP_GALLERY_MAP__.jumpTo({
          center: [8, 47],
          zoom: 5,
          bearing: 0,
          pitch: 0,
        }),
      );
      await waitStopped(page);
      await page.evaluate(
        (id) => window.__ROUTE_FRAMING_TEST__.requestFit([id]),
        firstID,
      );
      await page.waitForFunction(
        () => window.__ACTIVITYMAP_GALLERY_MAP__.isMoving(),
        undefined,
        { timeout: 3000 },
      );
      await page.evaluate(
        (id) => window.__ROUTE_FRAMING_TEST__.requestFit([id]),
        secondID,
      );
      assert.deepEqual((await snapshot(page)).routeFitRequest?.activityIDs, [
        secondID,
      ]);
      const started = Date.now();
      await waitIdle(page, 3000);
      const elapsed = Date.now() - started;
      const final = await camera(page);
      assert(
        near(final, expectedSecond, 0.005),
        `Rapid request should finish on the latest target: ${JSON.stringify({ final, expectedSecond })}`,
      );
      assert.deepEqual(errors, []);
      reportCase('rapid-requests', { elapsedMs: elapsed, final });
      console.log(`PASS rapid-requests: latest fit completed in ${elapsed}ms`);
    } finally {
      await page.close();
    }
  }

  const reduced = await openContext('reduce', 'reduced');
  {
    const { page, errors } = await openPage(reduced);
    try {
      const before = await camera(page);
      await startTracking(page);
      await page
        .getByRole('button', { name: 'Fit selection', exact: true })
        .click();
      await waitIdle(page, 2000);
      const samples = await stopTracking(page);
      const after = await camera(page);
      const state = await snapshot(page);
      const intermediate = samples.filter(
        (sample) => !near(sample, before, 1e-3) && !near(sample, after, 1e-3),
      );
      assert.equal(
        intermediate.length,
        0,
        `Reduced motion should apply the fit directly without intermediate frames: ${JSON.stringify({ before, after, intermediate: intermediate.slice(0, 3) })}`,
      );
      assert(near(after, state.position));
      assert.deepEqual(errors, []);
      reportCase('reduced-motion', {
        samples: samples.length,
        before,
        after,
      });
      console.log(
        'PASS reduced-motion: fit applies directly without animation',
      );
    } finally {
      await page.close();
    }
  }

  await animated.close();
  await reduced.close();
  await writeFile(
    join(output, 'verification.json'),
    JSON.stringify(report, null, 2),
  );
  console.log(`Evidence: ${output}`);
} catch (error) {
  failure = error;
  throw error;
} finally {
  await Promise.allSettled(
    evidences.map((evidence) => evidence.finish(failure)),
  );
  await browser?.close();
  await cleanupBrowserFixture(fixtureRoot, 'routeFraming');
}
