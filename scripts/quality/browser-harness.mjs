import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  cp,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { browserFixtures, createBrowserFixture } from './browser-fixtures.mjs';
import { waitForFixtureRoute } from './browser-support.mjs';
import { runCommand, startCommand } from './process.mjs';

export const browserSuites = {
  accessibility: 'verify-accessibility.mjs',
  reconciliation: 'verify-react-ui-reconciliation.mjs',
  list: 'verify-list-inspection.mjs',
  mapPace: 'verify-map-pace-order.mjs',
  routeFraming: 'verify-route-framing.mjs',
  credits: 'verify-map-credits.mjs',
  sharing: 'verify-sharing-selection.mjs',
  stats: 'verify-stats-focus.mjs',
  recap: 'verify-stats-recap.mjs',
  account: 'verify-account-deletion.mjs',
  presentation: 'verify-presentation.mjs',
  retiredLinks: 'verify-retired-share-links.mjs',
};

export function fixtureEnvironment(inherited, base) {
  const allowed = [
    'PATH',
    'HOME',
    'TMPDIR',
    'TMP',
    'TEMP',
    'SystemRoot',
    'COMSPEC',
    'PLAYWRIGHT_BROWSERS_PATH',
    'CHROME_PATH',
  ];
  return {
    ...Object.fromEntries(
      allowed
        .filter((key) => inherited[key])
        .map((key) => [key, inherited[key]]),
    ),
    CI: '1',
    NODE_ENV: 'development',
    NEXT_TELEMETRY_DISABLED: '1',
    AUTH_SECRET: 'browser-fixture-secret-at-least-32-characters',
    BETTER_AUTH_SECRET: 'browser-fixture-secret-at-least-32-characters',
    ACTIVITYMAP_EXTERNAL_EFFECTS: '',
    NEXT_PUBLIC_ENV: 'development',
    PUBLIC_URL: base,
    TZ: 'Europe/Zurich',
  };
}

export async function prepareFixtureWorkspace(root, directory) {
  // Copy an allowlist, never .env*, .git, Config/Local.xcconfig, or build outputs.
  for (const path of [
    'src',
    'shared',
    'scripts/fixtures',
    'public',
    'package.json',
    'pnpm-lock.yaml',
    'tsconfig.json',
    'postcss.config.js',
  ]) {
    await cp(join(root, path), join(directory, path), {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
  }
  // Keep Next's inferred workspace boundary inside the owned copy. A nested
  // checkout lockfile otherwise makes Next infer the parent checkout as its root.
  await cp(
    join(root, 'next.config.js'),
    join(directory, 'next.config.fixture-base.mjs'),
  );
  await writeFile(
    join(directory, 'next.config.js'),
    "import config from './next.config.fixture-base.mjs';\nexport default { ...config, outputFileTracingRoot: import.meta.dirname, onDemandEntries: { ...config.onDemandEntries, maxInactiveAge: 15 * 60 * 1000, pagesBufferLength: 3 } };\n",
    { flag: 'wx' },
  );
  const fixtures = 'ios/ActivityMap/ActivityMapTests/Gallery';
  await mkdir(join(directory, fixtures), { recursive: true });
  await cp(
    join(root, fixtures, 'gallery-activities.json'),
    join(directory, fixtures, 'gallery-activities.json'),
  );
  await mkdir(join(directory, 'scripts/quality'), { recursive: true });
  for (const script of Object.values(browserSuites))
    await cp(join(root, 'scripts', script), join(directory, 'scripts', script));
  await cp(
    join(root, 'scripts/quality/browser-support.mjs'),
    join(directory, 'scripts/quality/browser-support.mjs'),
  );
  await cp(
    join(root, 'scripts/quality/browser-fixtures.mjs'),
    join(directory, 'scripts/quality/browser-fixtures.mjs'),
  );
  await symlink(
    await realpath(join(root, 'node_modules')),
    join(directory, 'node_modules'),
    'dir',
  );
}

export async function unusedPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

export async function waitForOwnedServer(
  server,
  base,
  marker,
  signal,
  timeoutMs = 120000,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    assert(
      server.child.exitCode === null && server.child.signalCode === null,
      'The owned Next server exited before readiness; see server.log',
    );
    try {
      const response = await fetch(`${base}/__quality-ready-${marker}.txt`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
      });
      if (response.ok && (await response.text()) === marker) return;
    } catch (error) {
      if (signal.aborted) throw error;
    }
    await delay(200, undefined, { signal });
  }
  throw new Error(
    'Owned Next server did not become ready within 120 seconds; see server.log',
  );
}

export async function runBrowserHarness({
  root,
  output,
  suites = Object.keys(browserSuites),
}) {
  assert(
    suites.length > 0 && suites.every((suite) => browserSuites[suite]),
    'Choose accessibility, reconciliation, list, mapPace, routeFraming, credits, sharing, stats, recap, account, presentation, and/or retiredLinks',
  );
  await mkdir(output, { recursive: true });
  // Keep the owned copy outside the checkout. Next 16's dev watcher ignores a
  // workspace below the dot-directory `.quality`, which leaves the first route
  // request waiting forever instead of compiling.
  const workspace = await mkdtemp(join(tmpdir(), 'activitymap-browser-'));
  const abort = new AbortController();
  const onSignal = (signal) => {
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    abort.abort(new Error(`Interrupted by ${signal}`));
  };
  const onInterrupt = () => onSignal('SIGINT');
  const onTerminate = () => onSignal('SIGTERM');
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onTerminate);
  const summary = {
    startedAt: new Date().toISOString(),
    suites: [],
    compilation: [],
    workspace,
    passed: false,
  };
  let server;
  try {
    await prepareFixtureWorkspace(root, workspace);
    const base = `http://127.0.0.1:${await unusedPort()}`;
    const marker = randomUUID();
    await writeFile(
      join(workspace, `public/__quality-ready-${marker}.txt`),
      marker,
      { flag: 'wx' },
    );
    // Create every selected route before Next's route watcher starts. Only this
    // run's token allows the scenario to reuse its already-written fixture.
    for (const suite of suites)
      await createBrowserFixture(workspace, suite, marker);
    const env = {
      ...fixtureEnvironment(process.env, base),
      QUALITY_FIXTURE_OWNER: marker,
      // Lists the MapTiler maps; scenarios never reach the provider.
      NEXT_PUBLIC_MAPTILER_KEY: 'fixture-key',
    };
    const require = createRequire(join(root, 'package.json'));
    server = startCommand(
      process.execPath,
      [
        require.resolve('next/dist/bin/next'),
        'dev',
        '--webpack',
        '--hostname',
        '127.0.0.1',
        '--port',
        new URL(base).port,
      ],
      {
        cwd: workspace,
        env,
        log: join(output, 'server.log'),
        timeoutMs: 15 * 60 * 1000,
        signal: abort.signal,
        echo: false,
      },
    );
    await Promise.race([
      waitForOwnedServer(server, base, marker, abort.signal),
      server.done.then((result) => {
        const error = new Error(
          `Owned Next server exited before readiness (${result.signal ?? result.code}); see server.log`,
        );
        error.exitCode = result.exitCode || 1;
        throw error;
      }),
    ]);
    console.log(
      `Owned fixture server ready at ${base}; no migrations or external effects.`,
    );
    // The static ownership marker proves server identity, not compiled app
    // readiness. Cold webpack work has its own bounded phase before assertions.
    for (const suite of suites) {
      const started = Date.now();
      const result = { name: suite, passed: false };
      summary.compilation.push(result);
      try {
        await waitForFixtureRoute(
          new URL('/' + browserFixtures[suite].route, base),
          180000,
          abort.signal,
        );
        result.passed = true;
        console.log(`Compiled ${suite} fixture in ${Date.now() - started}ms.`);
      } catch (error) {
        result.error = error.stack ?? String(error);
        throw error;
      } finally {
        result.durationMs = Date.now() - started;
      }
    }
    for (const suite of suites) {
      const directory = join(output, suite);
      await mkdir(directory, { recursive: true });
      const started = Date.now();
      const result = { name: suite, passed: false };
      summary.suites.push(result);
      try {
        await runCommand(
          process.execPath,
          [join(workspace, 'scripts', browserSuites[suite]), base, directory],
          {
            cwd: workspace,
            env,
            log: join(directory, 'test.log'),
            timeoutMs: 4 * 60 * 1000,
            signal: abort.signal,
          },
        );
        result.passed = true;
      } catch (error) {
        result.error = error.message;
        await writeFile(
          join(directory, 'process-failure.txt'),
          error.stack ?? String(error),
        );
        throw error;
      } finally {
        result.durationMs = Date.now() - started;
      }
    }
    summary.passed = true;
  } catch (error) {
    summary.error = error.stack ?? String(error);
    throw error;
  } finally {
    abort.abort();
    await server?.stop();
    await server?.done.catch((error) => {
      summary.serverError = error.message;
    });
    await rm(workspace, { recursive: true, force: true });
    summary.finishedAt = new Date().toISOString();
    await writeFile(
      join(output, 'summary.json'),
      JSON.stringify(summary, null, 2),
    );
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
    console.log(`Browser evidence: ${output}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(import.meta.dirname, '../..');
  const suites = process.argv.slice(2).filter((arg) => arg !== '--');
  runBrowserHarness({
    root,
    output: resolve(
      process.env.QUALITY_OUTPUT ||
        join(
          root,
          'output/quality/browser',
          new Date().toISOString().replaceAll(':', '-'),
        ),
    ),
    ...(suites.length ? { suites } : {}),
  }).catch((error) => {
    console.error(error);
    process.exitCode ||= error.exitCode ?? 1;
  });
}
