import assert from 'node:assert/strict';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import {
  browserFixtures,
  cleanupBrowserFixture,
  createBrowserFixture,
  prepareBrowserFixture,
} from './browser-fixtures.mjs';
import {
  browserSuites,
  fixtureEnvironment,
  prepareFixtureWorkspace,
  runBrowserHarness,
  waitForOwnedServer,
} from './browser-harness.mjs';
import { waitForFixtureRoute } from './browser-support.mjs';
import {
  nativePRUISelectors,
  nativeSuiteEligibility,
  nativeSuites,
  nativeTestProfile,
  retriedNativeTests,
  runNativeHarness,
  selectNativeSimulator,
  validateNativeSuites,
  validateNativeSummary,
} from './native-harness.mjs';
import { runCommand, startCommand } from './process.mjs';

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), 'activitymap-quality-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('native runtime eligibility reports iOS 27 sheet and content Back coverage while retaining iOS 26 calendar regressions', () => {
  const older = nativeSuiteEligibility('26.2');
  assert.deepEqual(older.ineligibleSuites, [
    {
      suite: 'ActivityMapUITests/MapRotationUITests',
      requires: 'iOS 27+',
      actual: '26.2',
      reason: 'Retained native-sheet rotation contract',
    },
    {
      suite: 'ActivityMapUITests/ActivityContinuationUITests',
      requires: 'iOS 27+',
      actual: '26.2',
      reason: 'Retained native-sheet continuation fixture',
    },
    {
      suite: 'ActivityMapTests/DetailBackGestureTests',
      requires: 'iOS 27+',
      actual: '26.2',
      reason: 'Native content-pop recognizer delegate contract',
    },
    {
      suite: 'ActivityMapUITests/StatsUITests',
      requires: 'iOS 27+',
      actual: '26.2',
      reason: 'Stats calendar pan and native content Back contract',
    },
  ]);
  assert.equal(older.suites.length, nativeSuites.length - 4);
  assert(older.suites.includes('ActivityMapTests/StatsCalendarLayoutTests'));
  assert(
    older.suites.includes('ActivityMapTests/StatsCalendarScrollRenderingTests'),
  );
  assert(!older.suites.includes('ActivityMapTests/DetailBackGestureTests'));
  assert(!older.suites.includes('ActivityMapUITests/StatsUITests'));
  assert(older.suites.includes('ActivityMapUITests/MapPhotoUITests'));
  assert(!older.suites.includes('ActivityMapUITests/MapRotationUITests'));
  assert(
    !older.suites.includes('ActivityMapUITests/ActivityContinuationUITests'),
  );
  assert(older.suites.includes('ActivityMapTests/ActivityContinuationTests'));
  assert.deepEqual(nativeSuiteEligibility('27.0.1'), {
    suites: nativeSuites,
    ineligibleSuites: [],
  });
  assert.throws(() => nativeSuiteEligibility('25.0'), /iOS 26/);
  assert.throws(() => nativeSuiteEligibility('unknown'), /iOS 26/);
});

test('native profiles retain all unit suites and select exactly the intended PR UI journeys', () => {
  const pr = nativeTestProfile('pr');
  const full = nativeTestProfile();
  const unitSuites = nativeSuites.filter((suite) =>
    suite.startsWith('ActivityMapTests/'),
  );
  const expectedUI = [
    'ActivityMapUITests/FilterPanelUITests/testListSearchNarrowsRowsAndBecomesAFilterChip',
    'ActivityMapUITests/ActivityPlacesUITests/testOfflineMapProfileStyleAndSelection',
    'ActivityMapUITests/ActivityActionUITests/testGPXSharePresentsNativelyAndCleansUpRepeatedCancellationAndDeparture',
    'ActivityMapUITests/ActivityContinuationUITests/testListTopPullOpensPrevious',
  ];
  assert.equal(unitSuites.length, 46);
  assert.deepEqual(nativePRUISelectors, expectedUI);
  assert.deepEqual(pr.suites, [...unitSuites, ...expectedUI]);
  assert.equal(new Set(pr.suites).size, 50);
  assert.equal(pr.name, 'pr');
  assert.equal(pr.runtimeTimeoutMs, 12 * 60 * 1000);
  assert.deepEqual(full.suites, nativeSuites);
  assert.equal(full.suites.length, 56);
  assert.equal(full.name, 'full');
  assert.equal(full.runtimeTimeoutMs, 45 * 60 * 1000);
  assert.deepEqual(nativeTestProfile('full'), full);
  for (const name of ['smoke', '', 'FULL', 'unknown'])
    assert.throws(() => nativeTestProfile(name), /Unknown IOS_TEST_PROFILE/);
  assert.throws(
    () => nativeSuiteEligibility('27.0', 'unknown'),
    /Unknown IOS_TEST_PROFILE/,
  );
});

test('native PR eligibility names excluded methods precisely and retains ordinary iOS 26 regressions', () => {
  const result = nativeSuiteEligibility('26.2', 'pr');
  const excluded = [
    ...nativePRUISelectors.filter((selector) =>
      selector.includes('/ActivityContinuationUITests/'),
    ),
    'ActivityMapTests/DetailBackGestureTests',
    ...nativePRUISelectors.filter((selector) =>
      selector.includes('/StatsUITests/'),
    ),
  ];
  assert.deepEqual(
    result.ineligibleSuites.map((item) => item.suite),
    excluded,
  );
  assert(
    result.ineligibleSuites.every(
      (item) => item.actual === '26.2' && item.requires === 'iOS 27+',
    ),
  );
  assert.equal(result.suites.length, 48);
  assert(
    result.suites.includes(
      'ActivityMapTests/StatsCalendarScrollRenderingTests',
    ),
  );
  assert(result.suites.includes('ActivityMapTests/StatsCalendarLayoutTests'));
  assert.deepEqual(
    result.suites.filter((suite) => suite.startsWith('ActivityMapUITests/')),
    nativePRUISelectors.filter(
      (selector) =>
        selector.includes('/ActivityPlacesUITests/') ||
        selector.includes('/FilterPanelUITests/') ||
        selector.includes('/ActivityActionUITests/') ||
        selector.includes('/ListSelectionUITests/'),
    ),
  );
  assert.deepEqual(nativeSuiteEligibility('27.0', 'pr'), {
    suites: nativeTestProfile('pr').suites,
    ineligibleSuites: [],
  });
});

test('fixture startup drops inherited service credentials', () => {
  const environment = fixtureEnvironment(
    {
      PATH: '/tools',
      HOME: '/user',
      NODE_OPTIONS: '--import=/unsafe',
      ACTIVITYMAP_CONVEX_SITE: 'https://real.convex.site',
      ACTIVITYMAP_CONVEX_SIGNING_KEY: 'real',
      ACTIVITYMAP_EXTERNAL_EFFECTS: 'enabled',
      VERCEL_ENV: 'production',
      AUTH_STRAVA_SECRET: 'secret',
      NEXT_PUBLIC_MAPTILER_KEY: 'real',
    },
    'http://127.0.0.1:4321',
  );
  assert.equal(environment.PATH, '/tools');
  assert.equal(environment.VERCEL_ENV, undefined);
  assert.equal(environment.AUTH_STRAVA_SECRET, undefined);
  assert.equal(environment.NODE_OPTIONS, undefined);
  assert.equal(environment.ACTIVITYMAP_EXTERNAL_EFFECTS, '');
  assert.equal(environment.ACTIVITYMAP_CONVEX_SITE, undefined);
  assert.equal(environment.ACTIVITYMAP_CONVEX_SIGNING_KEY, undefined);
  assert.equal(environment.NEXT_PUBLIC_MAPTILER_KEY, undefined);
  assert.equal(environment.PUBLIC_URL, 'http://127.0.0.1:4321');
});

test('temporary workspace excludes local secrets and preserves preexisting source fixtures', async (t) => {
  const parent = await temporary(t);
  const root = join(parent, 'source'),
    destination = join(parent, 'copy');
  for (const directory of [
    'src/app/list-inspection-test',
    'shared',
    'public',
    'node_modules',
    'scripts/quality',
    'scripts/fixtures',
    'ios/ActivityMap/ActivityMapTests/Gallery',
  ])
    await mkdir(join(root, directory), { recursive: true });
  await mkdir(destination);
  for (const file of [
    'package.json',
    'pnpm-lock.yaml',
    'tsconfig.json',
    'next.config.js',
    'postcss.config.js',
    ...Object.values(browserSuites).map((script) => `scripts/${script}`),
    'scripts/fixtures/react-ui-reconciliation.tsx',
    'scripts/quality/browser-support.mjs',
    'scripts/quality/browser-fixtures.mjs',
    'ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json',
  ])
    await writeFile(join(root, file), '{}');
  await writeFile(join(root, '.env.local'), 'AUTH_SECRET=production');
  await writeFile(
    join(root, 'src/app/list-inspection-test/page.tsx'),
    'owned by developer',
  );
  await prepareFixtureWorkspace(root, destination);
  await assert.rejects(access(join(destination, '.env.local')));
  assert.equal(
    await readFile(
      join(destination, 'scripts/fixtures/react-ui-reconciliation.tsx'),
      'utf8',
    ),
    '{}',
  );
  assert.equal(
    await readFile(join(destination, 'next.config.fixture-base.mjs'), 'utf8'),
    '{}',
  );
  assert.match(
    await readFile(join(destination, 'next.config.js'), 'utf8'),
    /outputFileTracingRoot: import\.meta\.dirname/,
  );
  await assert.rejects(
    mkdir(join(destination, 'src/app/list-inspection-test')),
    { code: 'EEXIST' },
  );
  await rm(destination, { recursive: true, force: true });
  assert.equal(
    await readFile(join(root, 'src/app/list-inspection-test/page.tsx'), 'utf8'),
    'owned by developer',
  );
});

test('readiness rejects an unrelated server even when it returns HTTP 200', async (t) => {
  const server = createServer((_, response) => response.end('some other app'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await assert.rejects(
    waitForOwnedServer(
      { child: { exitCode: null, signalCode: null } },
      `http://127.0.0.1:${server.address().port}`,
      'unique-proof',
      new AbortController().signal,
      50,
    ),
    /did not become ready/,
  );
});

test('subprocess failures retain exit status and write actionable logs', async (t) => {
  const directory = await temporary(t);
  const log = join(directory, 'child.log');
  await assert.rejects(
    runCommand(
      process.execPath,
      ['-e', 'console.error("fixture failed");process.exit(7)'],
      { log, echo: false },
    ),
    { exitCode: 7 },
  );
  assert.match(await readFile(log, 'utf8'), /fixture failed/);
});

test('timeouts stop the owned child and retain a distinct failure status', async () => {
  const command = startCommand(
    process.execPath,
    ['-e', 'setInterval(()=>{},1000)'],
    { timeoutMs: 50, echo: false },
  );
  const result = await command.done;
  assert.equal(result.exitCode, 124);
  assert.equal(result.timedOut, true);
  assert.equal(result.signal, 'SIGTERM');
});

test(
  'a timeout whose process group cannot be signalled still stops the child without throwing',
  { skip: process.platform === 'win32' },
  async (t) => {
    const original = process.kill;
    // macOS reports EPERM for groups it cannot fully signal; the group kill
    // used to throw from a timer and crash the harness past its cleanup.
    t.mock.method(process, 'kill', (pid, signal) => {
      if (pid < 0 && signal !== 0)
        throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
      return original(pid, signal);
    });
    const result = await startCommand(
      process.execPath,
      ['-e', 'setInterval(()=>{},1000)'],
      { timeoutMs: 50, echo: false },
    ).done;
    assert.equal(result.exitCode, 124);
    assert.equal(result.timedOut, true);
  },
);

test(
  'a descendant holding the output pipes open does not delay or time out a finished command',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = await temporary(t);
    const pidFile = join(root, 'holder.pid');
    const holder = `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));setInterval(() => {}, 1000);`;
    const parent = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(holder)}], {stdio:'inherit'}).unref();console.log('parent done')`;
    t.after(async () => {
      try {
        process.kill(Number(await readFile(pidFile, 'utf8')), 'SIGKILL');
      } catch {
        /* Already gone. */
      }
    });
    const started = Date.now();
    const result = await startCommand(process.execPath, ['-e', parent], {
      // A deadline that fires after the process exits must not matter.
      timeoutMs: 4000,
      echo: false,
    }).done;
    assert.equal(result.exitCode, 0);
    assert.equal(result.timedOut, false);
    assert.match(result.output, /parent done/);
    assert(Date.now() - started < 3500, 'waited for the lingering pipe holder');
  },
);

test('missing executables reject without cleanup trying to kill an absent PID', async () => {
  const command = startCommand(
    '/activitymap-quality-command-does-not-exist',
    [],
    { timeoutMs: 50, echo: false },
  );
  await assert.rejects(command.done, { code: 'ENOENT' });
  assert.doesNotThrow(() => command.stop());
});

test('native results reject zero executed, skipped, or failed tests', () => {
  const summary = {
    passedTests: 18,
    failedTests: 0,
    skippedTests: 0,
    result: 'Passed',
  };
  validateNativeSummary(summary);
  assert.throws(
    () => validateNativeSummary({ ...summary, passedTests: 0 }),
    /no passing tests/,
  );
  assert.throws(
    () => validateNativeSummary({ ...summary, skippedTests: 1 }),
    /skip/,
  );
  assert.throws(
    () => validateNativeSummary({ ...summary, failedTests: 1 }),
    /failures/,
  );
});

for (const failure of [
  undefined,
  'build-for-testing',
  'test-without-building',
]) {
  test(`native cache readiness and evidence survive ${failure ?? 'a passing run'}`, async (t) => {
    const root = await temporary(t);
    const output = join(root, 'evidence');
    const buildStatusPath = join(root, 'step-output');
    const calls = [];
    const runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-27-0';
    const phone = { name: 'iPhone 17 Pro', identifier: 'phone17' };
    const suites = nativeTestProfile('pr').suites;
    const run = async (command, args) => {
      calls.push({ command, args });
      if (command === 'xcodebuild') {
        if (args[0] === '-version') return 'Xcode 27.1\nBuild version 27A9275';
        if (args[0] === failure)
          throw Object.assign(new Error('Xcode failed'), { exitCode: 65 });
        return '';
      }
      if (args[0] === 'xcresulttool') {
        if (args.includes('summary'))
          return JSON.stringify({
            passedTests: suites.length,
            failedTests: failure ? 1 : 0,
            skippedTests: 0,
            result: failure ? 'Failed' : 'Passed',
            testFailures: failure
              ? [
                  {
                    testIdentifierString: 'PhotoGalleryTests/example',
                    failureText: 'Photo missing',
                  },
                ]
              : [],
          });
        return JSON.stringify({
          testNodes: suites.map((selector) => {
            const [target, name, method = 'example'] = selector.split('/');
            return {
              nodeType: 'Test Suite',
              nodeIdentifier: `${target}/${name}`,
              children: [
                {
                  nodeType: 'Test Case',
                  nodeIdentifier: `${name}/${method}()`,
                  result: 'Passed',
                },
              ],
            };
          }),
        });
      }
      if (args[1] === 'create') return 'owned-phone\n';
      if (args[2] === 'runtimes')
        return JSON.stringify({
          runtimes: [
            {
              identifier: runtime,
              version: '27.0',
              isAvailable: true,
              supportedDeviceTypes: [phone],
            },
          ],
        });
      if (args[2] === 'devicetypes')
        return JSON.stringify({ devicetypes: [phone] });
      if (args[2] === 'devices')
        return JSON.stringify({
          devices: {
            [runtime]: [
              { udid: 'owned-phone', isAvailable: true, state: 'Shutdown' },
            ],
          },
        });
      return '';
    };
    const result = runNativeHarness({
      root,
      output,
      profile: 'pr',
      run,
      platform: 'darwin',
      buildStatusPath,
    });
    if (failure) await assert.rejects(result, { exitCode: 65 });
    else await result;
    const summary = JSON.parse(
      await readFile(join(output, 'summary.json'), 'utf8'),
    );
    assert.equal(summary.passed, !failure);
    assert.equal(summary.phases.build.passed, failure !== 'build-for-testing');
    assert.equal(
      summary.phases.test?.passed,
      failure === 'build-for-testing' ? undefined : !failure,
    );
    for (const phase of Object.values(summary.phases))
      assert(phase.durationMs >= 0);
    if (failure === 'build-for-testing')
      await assert.rejects(access(buildStatusPath));
    else
      assert.equal(
        await readFile(buildStatusPath, 'utf8'),
        'build_succeeded=true\n',
      );
    assert.deepEqual(
      calls
        .filter(({ args }) => ['shutdown', 'delete'].includes(args[1]))
        .map(({ args }) => args),
      [
        ['simctl', 'shutdown', 'owned-phone'],
        ['simctl', 'delete', 'owned-phone'],
      ],
    );
    const build = calls.find(
      ({ args }) => args[0] === 'build-for-testing',
    ).args;
    for (const flag of [
      '-onlyUsePackageVersionsFromResolvedFile',
      '-skipPackageUpdates',
      'ONLY_ACTIVE_ARCH=YES',
      'COMPILER_INDEX_STORE_ENABLE=NO',
    ])
      assert(build.includes(flag));
    assert.deepEqual(
      build.filter((arg) => arg.startsWith('-only-testing:')),
      suites.map((suite) => `-only-testing:${suite}`),
    );
    const test = calls.find(({ args }) => args[0] === 'test-without-building');
    if (failure === 'build-for-testing') assert.equal(test, undefined);
    else {
      const flags = test.args;
      assert(flags.includes('-retry-tests-on-failure'));
      assert.equal(flags[flags.indexOf('-test-iterations') + 1], '2');
    }
  });
}

// Boot runs beside the build, so these fixtures make the stubbed build wait for
// the boot to finish (or for a later boot attempt to begin) before it returns.
function bootHarness({
  bootstatusFailures,
  lastBootstatus,
  buildFails = false,
}) {
  const calls = [];
  const events = [];
  let bootstatus = 0;
  let finishBoot;
  const bootFinished = new Promise((resolve) => (finishBoot = resolve));
  const runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-27-0';
  const phone = { name: 'iPhone 17 Pro', identifier: 'phone17' };
  const run = async (command, args, options) => {
    calls.push({ command, args });
    if (command === 'xcodebuild') {
      if (args[0] === '-version') return 'Xcode 27.1\nBuild version 27A9275';
      if (args[0] === 'build-for-testing') {
        events.push('build started');
        if (buildFails) {
          await new Promise((resolve) => setImmediate(resolve));
          throw Object.assign(new Error('Xcode failed'), { exitCode: 65 });
        }
        await bootFinished;
        events.push('build finished');
        return '';
      }
      events.push('tests started');
      throw Object.assign(new Error('Xcode failed'), { exitCode: 65 });
    }
    if (args[1] === 'bootstatus') {
      events.push('bootstatus');
      if (buildFails)
        // Hold the boot open until the harness aborts it, like a real boot.
        return new Promise((resolve, reject) =>
          options?.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { exitCode: 143 })),
          ),
        );
      const failing = ++bootstatus <= bootstatusFailures;
      // The boot sequence is over after this call: release the stubbed build.
      if (bootstatus === lastBootstatus) setImmediate(finishBoot);
      if (failing)
        throw Object.assign(new Error('xcrun failed (timeout)'), {
          exitCode: 124,
        });
      return '';
    }
    if (args[1] === 'create') return 'owned-phone\n';
    if (args[2] === 'runtimes')
      return JSON.stringify({
        runtimes: [
          {
            identifier: runtime,
            version: '27.0',
            isAvailable: true,
            supportedDeviceTypes: [phone],
          },
        ],
      });
    if (args[2] === 'devicetypes')
      return JSON.stringify({ devicetypes: [phone] });
    if (args[2] === 'devices')
      return JSON.stringify({
        devices: {
          [runtime]: [
            { udid: 'owned-phone', isAvailable: true, state: 'Shutdown' },
          ],
        },
      });
    return '';
  };
  return { calls, events, run };
}

for (const [bootstatusFailures, bootPasses] of [
  [1, true],
  [2, false],
]) {
  test(`native boot ${bootPasses ? 'recovers from one wedged boot' : 'gives up after two wedged boots'} by resetting only the owned simulator`, async (t) => {
    const root = await temporary(t);
    const output = join(root, 'evidence');
    const { calls, events, run } = bootHarness({
      bootstatusFailures,
      lastBootstatus: 2,
    });
    await assert.rejects(
      runNativeHarness({
        root,
        output,
        profile: 'pr',
        run,
        platform: 'darwin',
        buildStatusPath: join(root, 'step-output'),
      }),
      // A recovered boot proceeds to the stubbed failing tests; otherwise the
      // build finishes and then the boot failure is reported.
      bootPasses ? { exitCode: 65 } : { exitCode: 124 },
    );
    const summary = JSON.parse(
      await readFile(join(output, 'summary.json'), 'utf8'),
    );
    assert.equal(summary.phases.boot.passed, bootPasses);
    assert.equal(summary.phases.build.passed, true);
    // The build still completes after a boot failure so its cache is saved.
    assert.equal(
      await readFile(join(root, 'step-output'), 'utf8'),
      'build_succeeded=true\n',
    );
    assert.equal(events.includes('tests started'), bootPasses);
    const sequence = calls
      .filter(({ args }) =>
        ['boot', 'bootstatus', 'shutdown', 'erase', 'delete'].includes(args[1]),
      )
      .map(({ args }) => args[1]);
    assert.deepEqual(sequence, [
      'boot',
      'bootstatus',
      'shutdown',
      'erase',
      'boot',
      'bootstatus',
      'shutdown',
      'delete',
    ]);
    for (const { args } of calls.filter(({ args }) => args[1] === 'erase'))
      assert.equal(args[2], 'owned-phone');
  });
}

test('native boot starts before the build finishes and tests wait for it', async (t) => {
  const root = await temporary(t);
  const { events, run } = bootHarness({
    bootstatusFailures: 0,
    lastBootstatus: 1,
  });
  await assert.rejects(
    runNativeHarness({
      root,
      output: join(root, 'evidence'),
      profile: 'pr',
      run,
      platform: 'darwin',
      buildStatusPath: join(root, 'step-output'),
    }),
    { exitCode: 65 },
  );
  assert.deepEqual(events.slice(0, 4), [
    'build started',
    'bootstatus',
    'build finished',
    'tests started',
  ]);
});

test('native build failure stops the boot before deleting the owned simulator', async (t) => {
  const root = await temporary(t);
  const { calls, run } = bootHarness({
    bootstatusFailures: 0,
    buildFails: true,
  });
  await assert.rejects(
    runNativeHarness({
      root,
      output: join(root, 'evidence'),
      profile: 'pr',
      run,
      platform: 'darwin',
      buildStatusPath: join(root, 'step-output'),
    }),
    { exitCode: 65 },
  );
  const order = calls
    .filter(({ args }) =>
      ['bootstatus', 'shutdown', 'delete'].includes(args[1]),
    )
    .map(({ args }) => args[1]);
  // The aborted boot is not retried, and cleanup runs afterwards.
  assert.deepEqual(order, ['bootstatus', 'shutdown', 'delete']);
});

test('native boot never resets a simulator supplied by the caller', async (t) => {
  const root = await temporary(t);
  const { calls, run } = bootHarness({
    bootstatusFailures: 1,
    lastBootstatus: 1,
  });
  const runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-27-0';
  const wrapped = async (command, args, options) =>
    args?.[2] === 'devices'
      ? JSON.stringify({
          devices: {
            [runtime]: [
              { udid: 'caller-phone', isAvailable: true, state: 'Booted' },
            ],
          },
        })
      : run(command, args, options);
  await assert.rejects(
    runNativeHarness({
      root,
      output: join(root, 'evidence'),
      simulator: 'caller-phone',
      profile: 'pr',
      run: wrapped,
      platform: 'darwin',
      buildStatusPath: join(root, 'step-output'),
    }),
    { exitCode: 124 },
  );
  assert.deepEqual(
    calls.filter(({ args }) =>
      ['shutdown', 'erase', 'delete', 'create'].includes(args[1]),
    ),
    [],
  );
});

test('native retried tests are reported only when a failed repetition later passed', () => {
  const testCase = (name, repetitions) => ({
    nodeType: 'Test Case',
    name,
    result: repetitions.at(-1),
    children: repetitions.map((result, index) => ({
      nodeType: 'Repetition',
      name: index ? `Retry ${index}` : 'First Run',
      result,
    })),
  });
  const tree = {
    testNodes: [
      {
        nodeType: 'Unit test bundle',
        name: 'UITests',
        children: [
          {
            nodeType: 'Test Suite',
            name: 'FilterPanelUITests',
            children: [
              testCase('testFlaky()', ['Failed', 'Passed']),
              testCase('testSteady()', ['Passed']),
              testCase('testBroken()', ['Failed', 'Failed']),
            ],
          },
        ],
      },
    ],
  };
  assert.deepEqual(retriedNativeTests(tree), [
    'FilterPanelUITests/testFlaky()',
  ]);
  assert.deepEqual(retriedNativeTests({}), []);
});

// Exercise the real ownership/finally boundary before a browser or server exists.
test('early startup failure cleans its workspace and still writes evidence', async (t) => {
  const root = await temporary(t);
  const output = join(root, 'evidence');
  await assert.rejects(
    runBrowserHarness({ root, output, suites: ['account'] }),
    { code: 'ENOENT' },
  );
  const summary = JSON.parse(
    await readFile(join(output, 'summary.json'), 'utf8'),
  );
  assert.equal(summary.passed, false);
  assert.match(summary.error, /ENOENT/);
  assert(summary.finishedAt);
  assert.equal(
    await access(summary.workspace).then(
      () => true,
      () => false,
    ),
    false,
    'The owned temporary workspace is removed after failure',
  );
});

test('native suite validation rejects a selected suite with zero runtime cases', () => {
  const tree = {
    testNodes: [
      {
        nodeType: 'Test Suite',
        name: 'ExampleTests',
        children: [
          { nodeType: 'Test Case', name: 'example()', result: 'Passed' },
        ],
      },
    ],
  };
  assert.deepEqual(validateNativeSuites(tree, ['Target/ExampleTests']), {
    'Target/ExampleTests': 1,
  });
  assert.throws(
    () => validateNativeSuites(tree, ['Target/OtherTests']),
    /Missing executed/,
  );
  tree.testNodes[0].children[0].result = 'Skipped';
  assert.throws(
    () => validateNativeSuites(tree, ['Target/ExampleTests']),
    /Non-passing/,
  );
});

test('native exact method validation cannot count a passing sibling or another target', () => {
  const tree = {
    testNodes: [
      {
        nodeType: 'Test Suite',
        name: 'ExampleUITests',
        nodeIdentifierURL: 'test://com.apple.xcode/App/UITests/ExampleUITests',
        children: [
          {
            nodeType: 'Test Case',
            name: 'testSibling()',
            nodeIdentifier: 'ExampleUITests/testSibling()',
            result: 'Passed',
          },
        ],
      },
    ],
  };
  const selector = 'UITests/ExampleUITests/testRequired';
  assert.throws(
    () => validateNativeSuites(tree, [selector]),
    /Missing executed/,
  );
  tree.testNodes[0].children.push({
    nodeType: 'Test Case',
    name: 'testRequired()',
    nodeIdentifier: 'ExampleUITests/testRequired()',
    result: 'Passed',
  });
  assert.deepEqual(validateNativeSuites(tree, [selector]), { [selector]: 1 });
  assert.deepEqual(validateNativeSuites(tree, [`${selector}()`]), {
    [`${selector}()`]: 1,
  });
  assert.deepEqual(validateNativeSuites(tree, ['UITests/ExampleUITests']), {
    'UITests/ExampleUITests': 2,
  });
  for (const result of ['Failed', 'Skipped', 'Expected Failure']) {
    tree.testNodes[0].children[1].result = result;
    assert.throws(() => validateNativeSuites(tree, [selector]), /Non-passing/);
  }
  tree.testNodes[0].children[1].result = 'Passed';
  tree.testNodes[0].nodeIdentifierURL =
    'test://com.apple.xcode/App/OtherTarget/ExampleUITests';
  assert.throws(
    () => validateNativeSuites(tree, [selector]),
    /Missing executed/,
  );
  delete tree.testNodes[0].nodeIdentifierURL;
  tree.testNodes[0].nodeIdentifier = 'OtherTarget/ExampleUITests';
  assert.throws(
    () => validateNativeSuites(tree, [selector]),
    /Missing executed/,
  );
  tree.testNodes[0].nodeIdentifier = 'UITests/ExampleUITests';
  assert.deepEqual(validateNativeSuites(tree, [selector]), { [selector]: 1 });
  tree.testNodes[0].nodeIdentifier = 'ExampleUITests';
  assert.deepEqual(validateNativeSuites(tree, [selector]), { [selector]: 1 });
});

test('native exact method validation supports test names when xcresult omits identifiers', () => {
  const tree = {
    testNodes: [
      {
        nodeType: 'Test Suite',
        name: 'ExampleUITests',
        children: [
          { nodeType: 'Test Case', name: 'testRequired()', result: 'Passed' },
          {
            nodeType: 'Test Case',
            name: 'testRequiredElsewhere()',
            result: 'Passed',
          },
        ],
      },
    ],
  };
  const selector = 'UITests/ExampleUITests/testRequired';
  assert.deepEqual(validateNativeSuites(tree, [selector]), { [selector]: 1 });
  assert.throws(
    () => validateNativeSuites(tree, ['UITests/ExampleUITests/testMissing']),
    /Missing executed/,
  );
});

test('fixture readiness waits for discovery but does not hide compilation failures', async (t) => {
  let status = 404;
  const server = createServer((_, response) => {
    response.writeHead(status);
    response.end('fixture');
    status = 200;
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/fixture`;
  await waitForFixtureRoute(url, 1000);
  status = 500;
  await assert.rejects(
    waitForFixtureRoute(url, 1000),
    /Fixture route failed \(500\)/,
  );
});

test(
  'timeout cleanup waits for TERM-ignoring descendants after their parent exits',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = await temporary(t);
    const pidFile = join(root, 'worker.pid');
    const worker = `process.on('SIGTERM', () => {});require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));setInterval(() => {}, 1000);`;
    const parent = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(worker)}], {stdio:'ignore'});setInterval(() => {}, 1000);`;
    const command = startCommand(process.execPath, ['-e', parent], {
      timeoutMs: 1000,
      echo: false,
    });
    const result = await command.done;
    const pid = Number(await readFile(pidFile, 'utf8'));
    const alive = () => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
        return false;
      }
    };
    t.after(() => {
      if (alive()) process.kill(pid, 'SIGKILL');
    });
    for (let attempt = 0; alive() && attempt < 20; attempt++) await delay(100);
    assert.equal(result.exitCode, 124);
    assert.equal(
      alive(),
      false,
      'owned descendant survived bounded process-group cleanup',
    );
  },
);

test('precreated routes require this run owner and unchanged shared source', async (t) => {
  const root = await temporary(t);
  await mkdir(join(root, 'src/app'), { recursive: true });
  const route = await createBrowserFixture(root, 'list', 'owned-run');
  assert.equal(
    await readFile(join(route, 'page.tsx'), 'utf8'),
    browserFixtures.list.source,
  );
  await assert.rejects(createBrowserFixture(root, 'list', 'another-run'), {
    code: 'EEXIST',
  });
  const previous = process.env.QUALITY_FIXTURE_OWNER;
  t.after(() => {
    if (previous === undefined) delete process.env.QUALITY_FIXTURE_OWNER;
    else process.env.QUALITY_FIXTURE_OWNER = previous;
  });
  process.env.QUALITY_FIXTURE_OWNER = 'owned-run';
  assert.equal(await prepareBrowserFixture(root, 'list'), route);
  await cleanupBrowserFixture(root, 'list');
  await access(join(route, 'page.tsx')); // Harness retains routes through all scenarios.
  process.env.QUALITY_FIXTURE_OWNER = 'different-run';
  await assert.rejects(
    prepareBrowserFixture(root, 'list'),
    /not created by this harness/,
  );
  process.env.QUALITY_FIXTURE_OWNER = 'owned-run';
  await writeFile(join(route, 'page.tsx'), 'developer edit');
  await assert.rejects(
    prepareBrowserFixture(root, 'list'),
    /modified prepared fixture/,
  );
  assert.equal(
    await readFile(join(route, 'page.tsx'), 'utf8'),
    'developer edit',
  );
  delete process.env.QUALITY_FIXTURE_OWNER;
  await cleanupBrowserFixture(root, 'list');
  await assert.rejects(access(route));
});

test('cold fixture readiness is cancelled by its harness owner', async (t) => {
  const controller = new AbortController();
  const server = createServer(() =>
    controller.abort(new Error('harness cancelled')),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  await assert.rejects(
    waitForFixtureRoute(
      `http://127.0.0.1:${server.address().port}/fixture`,
      1000,
      controller.signal,
    ),
    /harness cancelled/,
  );
});

test('fixture write failure removes only its newly created partial route', async (t) => {
  const root = await temporary(t);
  await mkdir(join(root, 'src/app'), { recursive: true });
  // A deterministic failed owner-file write after the page has been created.
  await assert.rejects(createBrowserFixture(root, 'list', {}), {
    code: 'ERR_INVALID_ARG_TYPE',
  });
  await assert.rejects(access(join(root, 'src/app/list-inspection-test')));
  const route = await createBrowserFixture(root, 'list', 'retry');
  await writeFile(join(route, 'page.tsx'), 'developer fixture');
  await assert.rejects(createBrowserFixture(root, 'list', 'another'), {
    code: 'EEXIST',
  });
  assert.equal(
    await readFile(join(route, 'page.tsx'), 'utf8'),
    'developer fixture',
  );
});

test('default simulator preserves the phone and selects its newest compatible runtime', () => {
  const oldPhone = {
    name: 'iPhone 17 Pro',
    identifier: 'phone17',
    productFamily: 'iPhone',
  };
  const newPhone = {
    name: 'iPhone Duo',
    identifier: 'phone-duo',
    productFamily: 'iPhone',
  };
  const older = {
    identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-0',
    version: '27.0',
    isAvailable: true,
    supportedDeviceTypes: [oldPhone],
  };
  const newest = {
    identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-1',
    version: '27.1',
    isAvailable: true,
    supportedDeviceTypes: [newPhone],
  };
  assert.deepEqual(
    selectNativeSimulator([older, newest], [oldPhone, newPhone]),
    { runtime: older, type: oldPhone },
  );
  assert.deepEqual(
    selectNativeSimulator([older, newest], [oldPhone, newPhone], newPhone.name),
    { runtime: newest, type: newPhone },
  );
  assert.deepEqual(
    selectNativeSimulator([older, newest], [oldPhone, newPhone], oldPhone.name),
    { runtime: older, type: oldPhone },
  );
  assert.deepEqual(selectNativeSimulator([older], [oldPhone, newPhone]), {
    runtime: older,
    type: oldPhone,
  });
});

test('simulator selection ignores unavailable and unsupported platforms and preserves explicit-device errors', () => {
  const phone = {
    name: 'iPhone 17 Pro',
    identifier: 'phone17',
    productFamily: 'iPhone',
  };
  const runtime = {
    identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-0',
    version: '27.0',
    isAvailable: true,
    supportedDeviceTypes: [phone],
  };
  const unavailable = { ...runtime, version: '27.2', isAvailable: false };
  const vision = {
    ...runtime,
    identifier: 'com.apple.CoreSimulator.SimRuntime.xrOS-27-1',
    version: '27.1',
  };
  assert.deepEqual(
    selectNativeSimulator([unavailable, vision, runtime], [phone]),
    { runtime, type: phone },
  );
  assert.throws(
    () => selectNativeSimulator([runtime], [phone], 'Missing phone'),
    /IOS_DEVICE_NAME is unavailable/,
  );
  assert.throws(
    () =>
      selectNativeSimulator(
        [{ ...runtime, supportedDeviceTypes: [] }],
        [phone],
        phone.name,
      ),
    /No available iOS 26\+ runtime supports/,
  );
});

test('simulator selection does not lower the runtime floor or guess compatibility when the inventory is incomplete', () => {
  const phone = {
    name: 'iPhone 17 Pro',
    identifier: 'phone17',
    productFamily: 'iPhone',
  };
  const runtime = {
    identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-25-0',
    version: '25.0',
    isAvailable: true,
    supportedDeviceTypes: [phone],
  };
  assert.throws(() => selectNativeSimulator([runtime], [phone]), /iOS 26\+/);
  assert.throws(
    () =>
      selectNativeSimulator(
        [{ ...runtime, version: '27.1', supportedDeviceTypes: undefined }],
        [phone],
      ),
    /No available iOS 26\+ runtime supports/,
  );
});

const repoRoot = join(import.meta.dirname, '../..');

test('browser harness, fixtures, CI workflow and quality docs stay aligned', async () => {
  assert.deepEqual(
    Object.keys(browserSuites).sort(),
    Object.keys(browserFixtures).sort(),
    'browserSuites and browserFixtures must register the exact same scenario names',
  );
  for (const script of Object.values(browserSuites)) {
    await access(join(repoRoot, 'scripts', script));
  }

  const pkg = JSON.parse(
    await readFile(join(repoRoot, 'package.json'), 'utf8'),
  );
  const ci = await readFile(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
  const docs = await readFile(join(repoRoot, 'docs/quality-checks.md'), 'utf8');

  const jobSection = (name) => {
    const match = ci.match(
      new RegExp(
        `^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][a-z0-9-]*:|$(?!\\n))`,
        'm',
      ),
    );
    assert(match, `Missing CI job: ${name}`);
    return match[1];
  };
  const browserRuntimeJob = jobSection('browser-runtime');
  const libraryOwnerJob = jobSection('library-owner-browser');

  const ciBrowserCommands = [
    ...browserRuntimeJob.matchAll(/run:\s*(pnpm\s+test:[a-z0-9:-]+)/g),
    ...libraryOwnerJob.matchAll(/run:\s*(pnpm\s+test:[a-z0-9:-]+)/g),
  ].map((match) => match[1]);
  assert(
    ciBrowserCommands.includes('pnpm test:browser'),
    'browser-runtime CI job must run pnpm test:browser',
  );
  assert(
    ciBrowserCommands.includes('pnpm test:merge-ui'),
    'browser-runtime CI job must exercise pnpm test:merge-ui',
  );
  assert(
    ciBrowserCommands.includes('pnpm test:sync-integrity'),
    'browser-runtime CI job must exercise pnpm test:sync-integrity',
  );
  for (const command of ciBrowserCommands) {
    const scriptName = command.replace(/^pnpm\s+/, '');
    assert(
      pkg.scripts[scriptName],
      `CI command ${command} is missing from package.json`,
    );
    assert(
      docs.includes(`\`${command}\``),
      `docs/quality-checks.md must document CI command ${command}`,
    );
  }

  const quickRef = docs.split('## Browser runtime')[0];
  const browserSection = docs
    .split('## Browser runtime')[1]
    .split('## Native runtime')[0];
  for (const suite of Object.keys(browserSuites)) {
    assert(
      quickRef.includes(`\`${suite}\``),
      `Quick reference in docs/quality-checks.md is missing browser suite: ${suite}`,
    );
    assert(
      browserSection.includes(`\`${suite}\``),
      `Browser runtime section in docs/quality-checks.md is missing browser suite: ${suite}`,
    );
  }
});

test('native suite lists, PR selectors, Swift sources and quality docs stay aligned', async () => {
  const unitSuites = nativeSuites.filter((suite) =>
    suite.startsWith('ActivityMapTests/'),
  );
  const uiSuites = nativeSuites.filter((suite) =>
    suite.startsWith('ActivityMapUITests/'),
  );
  assert.equal(
    unitSuites.length + uiSuites.length,
    nativeSuites.length,
    'All nativeSuites must target ActivityMapTests or ActivityMapUITests',
  );
  assert.equal(
    new Set(nativeSuites).size,
    nativeSuites.length,
    'nativeSuites must not contain duplicates',
  );
  assert.equal(
    new Set(nativePRUISelectors).size,
    nativePRUISelectors.length,
    'nativePRUISelectors must not contain duplicates',
  );

  const readSwiftSources = async (target) => {
    const dir = join(repoRoot, 'ios/ActivityMap', target);
    const files = (await readdir(dir)).filter((file) =>
      file.endsWith('.swift'),
    );
    return Promise.all(
      files.map(async (file) => readFile(join(dir, file), 'utf8')),
    );
  };
  const swiftByTarget = {
    ActivityMapTests: await readSwiftSources('ActivityMapTests'),
    ActivityMapUITests: await readSwiftSources('ActivityMapUITests'),
  };

  for (const selector of nativeSuites) {
    const [target, suiteName] = selector.split('/');
    const declaration = new RegExp(`\\b(?:struct|class)\\s+${suiteName}\\b`);
    assert(
      swiftByTarget[target].some((source) => declaration.test(source)),
      `Native suite ${selector} was not found in ios/ActivityMap/${target}`,
    );
  }
  for (const selector of nativePRUISelectors) {
    const [target, suiteName, methodName, ...extra] = selector.split('/');
    assert.equal(extra.length, 0, `Invalid PR UI selector: ${selector}`);
    assert(
      nativeSuites.includes(`${target}/${suiteName}`),
      `PR UI selector ${selector} must belong to a suite in nativeSuites`,
    );
    const suiteDecl = new RegExp(`\\b(?:struct|class)\\s+${suiteName}\\b`);
    const methodDecl = new RegExp(`\\bfunc\\s+${methodName}\\s*\\(`);
    assert(
      swiftByTarget[target].some(
        (source) => suiteDecl.test(source) && methodDecl.test(source),
      ),
      `PR UI selector ${selector} was not found in ios/ActivityMap/${target}`,
    );
  }

  const docs = await readFile(join(repoRoot, 'docs/quality-checks.md'), 'utf8');
  const pr = nativeTestProfile('pr');
  const full = nativeTestProfile('full');

  // Verify quick reference and native runtime counts match the harness profiles.
  assert(
    docs.includes(
      `all ${unitSuites.length} selected unit/app-hosted suites and ${nativePRUISelectors.length} focused real UI smoke methods (${pr.suites.length} selectors)`,
    ),
    'Quick reference PR native selector counts drifted from native-harness.mjs',
  );
  assert(
    docs.includes(
      `all ${unitSuites.length} unit/app-hosted suites and all ${uiSuites.length} selected UI suites (${full.suites.length} selectors)`,
    ),
    'Quick reference full native selector counts drifted from native-harness.mjs',
  );
  assert(
    docs.includes(`all ${unitSuites.length} selected app-hosted suites`),
    'Native runtime section unit suite count drifted from native-harness.mjs',
  );

  // Every PR UI method must be documented verbatim.
  for (const selector of nativePRUISelectors) {
    const shortSelector = selector.replace(/^ActivityMapUITests\//, '');
    assert(
      docs.includes(`\`${shortSelector}\``),
      `docs/quality-checks.md is missing PR UI selector: ${shortSelector}`,
    );
  }

  // The documented unit and UI suite lists must match nativeSuites without stale entries.
  const unitSection = docs
    .split(
      `The shared unit/app-hosted selection covers all ${unitSuites.length} \`ActivityMapTests\` suites:`,
    )[1]
    ?.split('The full UI selection additionally exercises')[0];
  assert(
    unitSection,
    'Missing unit suite list section in docs/quality-checks.md',
  );
  const documentedUnits = [
    ...unitSection.matchAll(/`([A-Za-z0-9]+Tests)`/g),
  ].map((match) => match[1]);
  assert.deepEqual(
    documentedUnits.sort(),
    unitSuites.map((suite) => suite.split('/')[1]).sort(),
    'Documented unit suites in docs/quality-checks.md drifted from nativeSuites',
  );

  const uiSection = docs
    .split(
      `The full UI selection additionally exercises every method across all ${uiSuites.length}\n\`ActivityMapUITests\` suites:`,
    )[1]
    ?.split('\n\n')[0];
  assert(
    uiSection,
    'Missing full UI suite list section in docs/quality-checks.md',
  );
  const documentedUIs = [...uiSection.matchAll(/`([A-Za-z0-9]+UITests)`/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(
    documentedUIs.sort(),
    uiSuites.map((suite) => suite.split('/')[1]).sort(),
    'Documented UI suites in docs/quality-checks.md drifted from nativeSuites',
  );
});
