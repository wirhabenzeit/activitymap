# Quality checks

Use Node 22+ and the repository's pinned pnpm version. Install dependencies with
`pnpm install --frozen-lockfile`. The commands below need no database or backend
deployment. The Convex backend has its own checks and tests
(`backend/README.md`).

| Command                                | Boundary                                                                                                                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`                           | TypeScript, ESLint, generated catalogs/DTOs, TypeScript unit suites, browsing/stats/settings UI unit suites, harness safety tests                                                                                   |
| `pnpm typecheck` / `pnpm lint`         | Static checks only                                                                                                                                                                                                  |
| `pnpm check:generated`                 | Map, stats and presentation catalogs, plus Swift DTO drift                                                                                                                                                          |
| `pnpm test:browser:install`            | Provision the lockfile-matched Playwright Chromium; append `--with-deps` on Linux                                                                                                                                   |
| `pnpm test:browser`                    | Start an owned Next server and run `accessibility`, `reconciliation`, `list`, `mapPace`, `routeFraming`, `credits`, `sharing`, `stats`, `recap`, `account`, `presentation` and `retiredLinks` scenarios in Chromium |
| `pnpm test:sync-integrity`             | Execute the shared REST sync vectors through the production web client and real Chromium IndexedDB; no Next server, credentials or external network                                                                 |
| `pnpm test:browser account`            | Run one named browser scenario (`accessibility`, `reconciliation`, `list`, `mapPace`, `routeFraming`, `credits`, `sharing`, `stats`, `recap`, `account`, `presentation`, `retiredLinks`)                            |
| `pnpm test:merge-ui`                   | Standalone Chromium check for simulated merge cleanup (mocked permissions and upload; no live Strava writes or server authorization proof)                                                                          |
| `pnpm test:activity-places-ui`         | Standalone Chromium check for selected-route place markers and elevation annotations with synthetic bundles                                                                                                         |
| `pnpm test:place-search-ui`            | Standalone Chromium check for local place autocomplete, filters and details                                                                                                                                         |
| `pnpm test:places-ui`                  | Standalone Chromium check for the Places view: sorting, table options, paging, filters, detail, history, search and layouts with synthetic activities                                                               |
| `pnpm test:library-owner`              | Isolated browser check (separate `library-owner-browser` CI job) for committed library updates, offline recovery and account cleanup                                                                                |
| `pnpm test:ios:fast`                   | Pull-request iOS checks without a simulator: unit tests on macOS, a compile check of the whole app, and the codec proofs                                                                                            |
| `IOS_TEST_PROFILE=pr pnpm test:ios`    | Build the real iOS app and run the selected unit/app-hosted suites on iOS 27                                                                                                                                        |
| `pnpm ci:local <PR>`                   | Run the native PR profile on the local Mac when GitHub assigned no runner; see [Local Mac fallback](#local-mac-fallback)                                                                                            |
| `pnpm test:ios`                        | Build the app and run the full native selection, including every selected UI suite, on iOS 27                                                                                                                       |
| `pnpm format:check`                    | Nonmutating Prettier check of changed tracked and untracked files                                                                                                                                                   |
| `pnpm format:check --base origin/main` | Check committed/local changes against their merge base; use the actual base branch for stacked PRs                                                                                                                  |
| `pnpm format:check src/path.ts`        | Check explicit files                                                                                                                                                                                                |

## Browser runtime

The wrapper copies an allowlist of app sources and shared fixtures into an owned
`activitymap-browser-*` directory in the OS temporary directory, links installed
dependencies, and invokes the Next CLI directly with webpack and an explicit
workspace root inside that copy. Keep the copy outside the checkout and out of
dot-directories: Next 16's development watcher does not compile the first route
from a workspace below `.quality`.
It never calls migration-bearing `pnpm dev` or `pnpm build`. Local `.env*` files
are excluded, inherited service credentials are removed, database URLs point to
unused loopback port 1, and external effects are disabled. Browser requests to remote hosts, unmocked APIs or non-read methods are
blocked; scenario-specific fixture routes provide needed API responses.

The server binds loopback on a fresh port. Readiness requires a per-run UUID
response from this server, so an occupied port or unrelated server cannot pass.
The wrapper creates all selected routes before starting Next. Their shared source
is also used by standalone scripts, which continue to create routes only if
absent. A per-run ownership token and exact source check permit reuse only inside
the harness. Prepared routes/types remain until wrapper cleanup, and all selected
fixture entries stay warm for the fifteen-minute server budget; removing one
scenario or evicting its dev entry must not Fast Refresh another tab mid-test.
Fixtures and generated Next files live in the owned copy; startup
failure, test failure, timeout and SIGINT/SIGTERM clean that copy. A preexisting
developer fixture remains untouched and causes the scenario to fail safely. The checkout's environment and source
files are never used as scratch storage.

On pull requests with web changes, the CI `browser-runtime` job runs the short
composed scenarios (`accessibility`, `reconciliation`, `credits`, `sharing`, `account`,
`presentation` and `retiredLinks`). The slow ones (`list`, `mapPace`,
`routeFraming`, `stats` and `recap`) take most of the time and run nightly on main
in [Full browser runtime](../.github/workflows/browser-full.yml), which runs all
twelve with `pnpm test:browser` and can be requested for any branch. The job then
runs five isolated standalone Chromium proofs: `pnpm test:sync-integrity`, `pnpm test:merge-ui`,
`pnpm test:activity-places-ui`, `pnpm test:place-search-ui` and `pnpm test:places-ui`. The separate
`library-owner-browser` CI job runs `pnpm test:library-owner` for committed
IndexedDB library updates, offline recovery and account cleanup.

The eleven composed harness scenarios cover editor accessibility,
shared dialog/control reconciliation (nested popup interaction, keyboard menus
and React Activity hide/reveal), list inspection at desktop/tablet/phone widths
(keyboard, history, selection and paging), production Map pace/speed stepping in both directions with filtered selections, route framing of highlighted/active routes with animated, interrupted, superseded and reduced-motion camera fits, selection controls and mocked share
links, stats focus/drilldown across widths with dark/reduced-motion cases,
the yearly recap's story controls, history, activity round trip and layouts,
mocked account deletion failure/success with cache and sync fencing, and
presentation/authentication states.
This reuses their assertions and result lists. Each script's assertions are
limited to four minutes, server identity readiness to two minutes, and each
fixture's cold compilation to three minutes before the assertion processes
start. Compilation timings/failures are recorded separately in the summary; 5xx
responses fail immediately. The server has a fifteen-minute overall budget and
the CI job eighteen minutes, including all compilation and scenarios. The first
Linux run compiled the list in 67 seconds; a later cold run exceeded the old
two-minute in-scenario allowance before executing assertions. A local
system Chromium can be selected explicitly with `CHROME_PATH`; CI installs the
pinned browser and does not rely on a machine-specific executable path.

`pnpm test:sync-integrity` runs all rounds in
`shared/sync-integrity-fixtures.v1.json` against the production REST client,
sync engine and IndexedDB store in Chromium, then reopens the database to verify
aborted transactions stay rolled back. The fixture's synthetic owner identity is
attached to every successful wire response and checked against the scoped
checkpoint, whose athlete identity and revision are asserted after every round.
The runner prints each executed vector round and requires 34 rounds, so an empty
fixture cannot pass. CI uses the lockfile-pinned Chromium; locally,
`CHROME_PATH` can select another browser executable. The vectors cover the REST
protocol and storage, including revision order (see
[summary sync](summary-sync.md#activity-revision-order)). A separate check in the
same runner drives the web live session into IndexedDB with a scripted Convex
client, for revision order. Another fails that session before and after its first
commit, runs the REST fallback and checks checkpoints, cached summaries and
request counts (see
[summary sync](summary-sync.md#web-live-failure-and-rest-fallback); set
`FALLBACK_LIBRARY_SIZE` to change the synthetic library's size). Account and other
transport lifecycle journeys and backend availability remain separate (#227 and
their follow-up issues).

`pnpm test:merge-ui` bundles `MergeActivitiesProvider` and
`SelectionMergeButton` with mocked permissions and mocked upload responses,
blocking all browser network requests. It verifies simulated post-merge cleanup
(disappearing original rows, toolbar unmount, explicit dismissal and the client
guest gate) with zero live Strava writes. It does not prove real Strava
upload permissions, OAuth scopes or server-side merge authorization; those
boundaries are tested separately in unit and backend suites.

Evidence is in `output/quality/browser/<timestamp>/`: top-level summary and
server log, then each scenario's result JSON, screenshots, console/request events,
Playwright trace and test log. Failures also write their error and available page
screenshots/HTML. A browser-launch failure still has a process log and failure
summary. Open a trace with `pnpm exec playwright-core show-trace <trace.zip>`.
`QUALITY_OUTPUT` chooses an explicit output directory; use a fresh directory.

These are isolated UI regressions, not proof of live OAuth, database erasure,
external service availability, production Next builds, performance budgets or
manual accessibility acceptance. The separate database tests prove persistent
writes. Broader acceptance remains tracked in #198, #227, #229 and #387.

## Native runtime

The `xcode-27` runner and local Xcode 27+ run
`node scripts/quality/native-harness.mjs` (`pnpm test:ios` is an alias). No web
dependency install is needed. `IOS_TEST_PROFILE` selects `pr` or `full`; the
local default is `full`, and any other value fails before a simulator is created.

Pull-request CI does not use this harness. When native-related files change (iOS
sources, shared fixtures and catalogs, the stream codec proofs, `ios-fast.sh` and
`ci.yml`), `ios-app` runs `scripts/quality/ios-fast.sh` (`pnpm test:ios:fast`),
which needs no simulator:

- `tests` runs the unit suites natively on macOS with `swift test`. `ios/Package.swift`
  lists the app sources that need no UIKit or MapLibre; every file in
  `ActivityMapTests` runs unless it is excluded there.
- `compile` checks the whole app and both test targets against the iOS simulator
  SDK, including initialisation and data-race errors, without generating code.
- `codecs` runs the stream DTO and compact codec proofs.

Building the app and booting a simulator took 7 to 17 minutes around 10 seconds of
tests. In exchange, a pull request no longer proves that the app links, launches or
finds its resources, and iOS-only runtime behaviour waits for the full workflow.
When a test needs another source file, add it to `ios/Package.swift`; keep logic in
files without UIKit or MapLibre so it can be tested there. The dependency pins in
`ios/Package.resolved` must match the Xcode project's, which the script checks.

Generated Swift is committed under `ios/`, and `quality` fails when it is stale, so
contract and generator changes reach the job through their output. An invalid
comparison runs the job. Pushes to main run no Mac job.
The [Full iOS runtime workflow](../.github/workflows/ios-full.yml) runs every
method in the selected UI suites and compiles the generated OpenAPI Swift client.
It runs weekly on the default branch and can be requested at any time with
**Actions → Full iOS runtime → Run workflow**, selecting the branch or tag to
test. Request it for changes to navigation, gestures or sheets, because nothing
else in CI covers them before the weekly run. Run either profile locally with:

```sh
IOS_TEST_PROFILE=pr pnpm test:ios
IOS_TEST_PROFILE=full pnpm test:ios
```

### Local Mac fallback

GitHub cancels `ios-app` after about 15 minutes if it cannot assign a runner. The
job then has no steps, only the annotation "The job was not acquired by Runner".
Run the app-hosted unit suites on the local Mac instead:

```sh
pnpm ci:local <PR>                 # only if ios-app got no runner
pnpm ci:local <PR> --force         # without that check
pnpm ci:local <PR> --suite=full    # the full profile, including UI journeys
```

It dispatches `mac-ci.yml` in the private `wirhabenzeit/local-map-ci` repository
for the pull request's current head, waits for the result and records it on that
commit as the status `ios-app (local Mac)`. A newer push has a new commit and needs
a new run. The local run tests the branch as pushed, not merged with main, so the
command refuses a branch that is behind main; update it first. The Mac must be
awake with its poller running, which starts a disposable VM for each queued job.
The VM is much slower than a hosted runner, so self-hosted runs get at least 30
minutes for `test-without-building`; `load.log` shows what kept it busy if that fails.
GitHub still shows the original `ios-app` job as cancelled.

The shared unit/app-hosted selection covers these `ActivityMapTests` suites:

- `PersistedLibraryJourneyTests`: full cross-launch lifecycle over one
  installation's SwiftData file, photo directory and browsing preferences
  (offline launch, delta reconnect, expired cursor rebootstrap and partial
  failure rollback, sign-out, account switch and confirmed account deletion).
- `SharedSyncIntegrityTests`: the shared REST sync vectors in
  `shared/sync-integrity-fixtures.v1.json` through the native production HTTP
  client (`SyncAPI`), `SyncEngine` and `LocalStore`.
- `SyncControllerTests`, `NativeSyncTests`, `LibraryLifecycleTests`:
  sync orchestration, native Convex wakeups/fallbacks, foreground refresh,
  polling, cancellation, offline/rate-limit handling and account transitions.
- `AuthRecoveryTests`: session restore, cancellation, 401 invalidation and
  late-response fencing.
- `ActivityEditingTests`, `ActivityMergeTests`, `ActivityMergesAPITests`,
  `ActivityGPXArchiveTests`: activity edits with disk reopen and rollback,
  shared merge validation rules and upload state machine, and GPX ZIP archive
  export.
- `ActivityPlacesTests`, `PlaceLibraryTests`, `PlaceOverridesTests`,
  `PlaceHistoryTests`: synced place visits, SQLite schema upgrade reopen,
  offline reuse, shared place library fixtures, manual place overrides and
  place history/filtering.
- `StreamSummarySyncTests`: background stream summary catch-up in bounded
  batches, offline reads, invalidation and cancellation.
- `StatsFixtureTests`, `StatsScopeTests`, `YearRecapTests`: cross-platform
  stats and yearly recap parity fixtures matching the web, plus stats scope
  caching and account transition fencing.
- `ActivityFilterTests`, `ActivityStoreSelectionTests`,
  `SelectionFixtureTests`: cross-platform filter and selection fixtures plus
  store selection reconciliation.
- `PhotoGalleryTests`: shared photo variant/ordering fixtures, offline byte
  cache reopen, eviction and account scope fencing.
- `MapContextTests`, `MapTapTests`, `RouteHeatmapRendererTests`, `RouteHeatmapTests`:
  saved map choices, tap gestures and heatmap drawing. The tap and map-rendering suites need MapLibre, so only the
  simulator runs them.

The full UI selection additionally exercises every method in these
`ActivityMapUITests` suites: `ActivityPlacesUITests`, `FilterPanelUITests`,
`ListSelectionUITests` and `ActivityActionUITests`. These 5 end-to-end
journeys cover what only a running app can prove: offline MapLibre map/profile
selection, header/list search and filter chips, list merge through cleanup, and
the native GPX share sheet. No UI journey runs on a pull request.

Add a UI test only for end-to-end app behavior like that; prefer fewer
end-to-end integration and contract tests over microscopic unit tests.

| Limit                                       | PR profile | Full profile |
| ------------------------------------------- | ---------- | ------------ |
| Cold `build-for-testing`                    | 28 minutes | 28 minutes   |
| `test-without-building`                     | 8 minutes  | 15 minutes   |
| CI job, including setup and artifact upload | not in CI  | 55 minutes   |

The simulator boots while the app builds. On ephemeral CI runners, the harness
reuses a pre-created matching simulator when available to avoid a multi-minute
cold first-boot migration; locally it creates and deletes an owned device
unless `IOS_SIMULATOR_UDID` is set. A boot that exceeds 330 seconds is retried
once from a freshly erased owned device, and a boot failure is reported after
the build so the build cache is still saved. A failing UI journey is rerun once
(`-retry-tests-on-failure`); a journey that passes only on retry is reported as
a workflow warning and listed under `retriedTests` in `summary.json`. A journey
that fails twice fails the job. Individual test timeouts and
zero-failure/zero-skip validation remain unchanged.

The full workflow caches Swift packages (`SourcePackages`, keyed on
`Package.resolved`) separately from compiled simulator products and module
caches (`DerivedData/Build` and module caches, keyed on the Xcode/SDK/OS
fingerprint, `Package.resolved` and `Config/*.xcconfig`). Xcode still builds
and checks changed sources; no test execution is cached. Completed builds save
both caches even when runtime tests fail; failed or cancelled builds cannot
populate the cache. Indexes, test results and logs are excluded. Cache
restore/save are optional and each has a two-minute deadline.

Builds use only the simulator's active architecture, disable indexing, and use
the committed `Package.resolved` without remote update checks. Superseded runs
for the same pull request are cancelled. `summary.json` records separate boot,
build and test durations, and failures print their test identifiers and messages
in the Actions log.

Both profiles retain a bounded simulator boot readiness check (330 seconds per
attempt), disabled parallel test execution, and enabled per-test timeouts
configured with a 90-second default and a 180-second maximum. XCTest rounds
execution allowances up to whole minutes; the maximum caps a test's preferred
allowance rather than granting extra time to every test. See
[Apple's allowance documentation](https://developer.apple.com/documentation/xctest/xctestcase/executiontimeallowance).
The wrapper requires a positive passing count, zero failures/skips, and positive
passing cases in every selected suite. An interrupted or failed full run is not
counted as passing coverage.

The wrapper selects an iPhone 17 Pro on the newest available iOS 26+ runtime.
Set `IOS_DEVICE_NAME` to another installed device type, or explicitly set
`IOS_SIMULATOR_UDID` to reuse an existing device; supplied or reused devices
are never shut down or deleted. Do not run multiple harnesses against the same
simulator or DerivedData directory. `IOS_DERIVED_DATA` can reuse a caller-owned
build cache; otherwise `.quality/ios-derived` is retained for later runs.

Build settings use inert API/Mapbox fixture values. UI journeys launch
DEBUG-only offline app fixtures; app-hosted suites supply isolated stores and
fixtures within their tests. The full workflow runs `ios-fast.sh` first, which also
saves the package cache that pull requests restore. The DTO check compiles the baseline separately only
when its generated source differs; the current proof already includes all
baseline assertions. Evidence in `output/quality/ios/<timestamp>/` records the
profile and selection, separate `xcodebuild-build.log` and
`xcodebuild-test.log`, toolchain, boot logs, summary, per-test tree and
`Results.xcresult`. Open the bundle in Xcode for attachments and failures. Both
workflows upload evidence even when a job fails.

## Formatting policy

`prettier.config.js` is the only Prettier configuration. Import sorting uses the
actual `~/` alias and preserves side-effect import ordering; the Tailwind plugin
runs last. `eslint.config.mjs` is the active flat ESLint config. Scoped format
checks never rewrite files, and unsupported formats are ignored. To format an
intentional edit, run `pnpm exec prettier --write <explicit-files>`. Existing
repository formatting debt is not swept into a change; CI checks files changed
against the PR's actual base, not the entire repository.
