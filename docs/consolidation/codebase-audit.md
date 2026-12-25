# Codebase audit: shared behavior and data ownership

Audit for [#643](https://github.com/wirhabenzeit/activitymap/issues/643), part of [#636](https://github.com/wirhabenzeit/activitymap/issues/636). **Revision reviewed: [fc8d9912](https://github.com/wirhabenzeit/activitymap/tree/fc8d9912) (13 December 2026).** Open PR [#641](https://github.com/wirhabenzeit/activitymap/pull/641) was read from its diff, so findings don't duplicate its row menus or its `map-results-table.tsx` extraction. October's [#409](https://github.com/wirhabenzeit/activitymap/issues/409) packages (#410–#421) were treated as delivered and were not re-reported.

This is a source review. No app, simulator or test was run for it. Each finding says whether the defect was **confirmed** in source or is a **risk inferred** from it, and gives a regression check to write before changing code. IDs use the prefix `C` to stay distinct from the runtime findings A01–A08 in [README.md](README.md).

## Summary and proposed order

| ID  | Finding                                                                    | Impact      | Kind           | Tracking                                                       |
| --- | -------------------------------------------------------------------------- | ----------- | -------------- | -------------------------------------------------------------- |
| C01 | Web sync can write another account's library into the open tab's scope     | High        | Path confirmed | [#646](https://github.com/wirhabenzeit/activitymap/issues/646) |
| C02 | Web never purges disconnected, expired or orphaned library scopes          | Medium–high | Confirmed      | [#488](https://github.com/wirhabenzeit/activitymap/issues/488) |
| C03 | Map Prev/Next steps in a different order from the visible rows             | Medium      | Confirmed      | [#648](https://github.com/wirhabenzeit/activitymap/issues/648) |
| C04 | Two web tabs are two unsynchronized writers on one IndexedDB scope         | Medium      | Confirmed      | [#647](https://github.com/wirhabenzeit/activitymap/issues/647) |
| C05 | REST replacement after live sync can discard cached summaries              | Medium      | Confirmed      | [#651](https://github.com/wirhabenzeit/activitymap/issues/651) |
| C06 | Web applies stale sync upserts over newer rows; iOS skips them             | Medium–low  | Confirmed      | [#650](https://github.com/wirhabenzeit/activitymap/issues/650) |
| C07 | Shared sync vectors run on neither platform in CI                          | Medium–low  | Confirmed      | [#649](https://github.com/wirhabenzeit/activitymap/issues/649) |
| C08 | Uncatalogued UI text, with no guard against new literals                   | Medium      | Confirmed      | [#383](https://github.com/wirhabenzeit/activitymap/issues/383) |
| C09 | Label text decides behavior and accessibility identifiers                  | Medium      | Confirmed      | [#383](https://github.com/wirhabenzeit/activitymap/issues/383) |
| C10 | Web counts hidden selections twice, from different inputs                  | Low–medium  | Confirmed      | [#383](https://github.com/wirhabenzeit/activitymap/issues/383) |
| C11 | "Has route" uses four predicates and two thresholds                        | Low–medium  | Confirmed      | [#642](https://github.com/wirhabenzeit/activitymap/issues/642) |
| C12 | Disabled legacy guest sharing still reads cached data and keeps dead fetch | Low–medium  | Confirmed      | [#652](https://github.com/wirhabenzeit/activitymap/issues/652) |
| C13 | `AppShell.swift` mixes session/sync lifecycle with view composition        | Medium      | Churn evidence | [#653](https://github.com/wirhabenzeit/activitymap/issues/653) |
| C14 | iOS summary 401 clears the scope outside the sync controller               | Low         | Path confirmed | [#227](https://github.com/wirhabenzeit/activitymap/issues/227) |
| C15 | iOS map tile cache is not tied to an account                               | Low         | Confirmed      | [#636](https://github.com/wirhabenzeit/activitymap/issues/636) |
| C16 | Small cleanups                                                             | Low         | Confirmed      | Opportunistic                                                  |

Recommended sequence:

1. **C01** first. Verify account isolation under #646. Track retention separately under #488 and same-owner writer coordination under #647. Owner checks alone cannot serialize writers.
2. **C03** is a small, independent bug fix. It can land at any time.
3. **C07 then C06.** Get the existing vectors into CI first, then add the stale-upsert vector both platforms must pass.
4. **C05**, after C07, so the change is measured against vectors in CI.
5. **C08–C11** in the presentation and controls work already owned by #383 and #642.
6. **C12** after checking #641 for changes to legacy link handling. **C13** can proceed independently on iOS.

## Data ownership and sessions

### C01 · Web sync can write another account's library into the open tab's scope

**Path confirmed, triggering inferred.** The web auth state is set once from the server render ([auth.tsx](../../src/components/providers/auth.tsx#L25)) and never rechecked. Both sync transports authenticate with whatever cookie the browser holds now, not with the user the tab believes is signed in: REST uses `credentials: 'include'` ([v1-client.ts](../../src/lib/sync/v1-client.ts#L98)) and Convex uses `authClient.token()` ([live-session.ts](../../src/lib/sync/live-session.ts#L154)). Both write into `auth:${userId}` for the tab's stale user ([offline-sync.tsx](../../src/components/providers/offline-sync.tsx#L307)).

Failing sequence (REST):

1. Tab 1 is signed in as A.
2. In tab 2, A signs out and B signs in.
3. Tab 1's next poll sends A's cursor with B's cookie, and the server returns `409 sync_rebootstrap_required` for a different athlete ([handler.ts](../../src/app/api/v1/sync/changes/handler.ts#L138)).
4. `runV1Sync` treats that as a normal rebootstrap ([v1-sync.ts](../../src/lib/sync/v1-sync.ts#L235)) and replaces scope `auth:A` with B's library.

The Convex transport is worse. Its library `version` has no owner in it ([library.ts](../../backend/convex/library.ts#L89)), so B's changes can be merged into A's cache without a reload. iOS is not exposed: its native dataset version includes owner, user and athlete ([nativeSync.ts](../../backend/convex/nativeSync.ts#L32)), and it uses a per-device bearer token.

**Impact** — one person's activities can appear in another person's tab. This affects shared browsers. #639 fenced exports against in-tab account changes, but this path bypasses the tab's own session entirely.

**Existing tests** — [library-sync.test.ts](../../src/lib/sync/library-sync.test.ts) and [live-store.test.ts](../../src/lib/sync/live-store.test.ts) cover fencing inside one tab only.

**Proposed change** — put the owner or athlete id on bootstrap and changes pages and on the Convex `library:changes` result, and include it in the Convex `libraryVersion`. Have the client reject any page whose owner doesn't match its scope, and re-check the session instead of rebootstrapping when the mismatch is about the account rather than the cursor.

**Regression check** — in `v1-sync.test.ts`, a 409 for a different athlete followed by a bootstrap for another owner must leave scope `auth:A` unchanged. In `live-store.test.ts`, a changes page for another owner must be rejected.

### C02 · Web never purges disconnected, expired or orphaned library scopes

**Confirmed.** [The data policy](../strava-data-policy.md#L51) says sign-out, expiry, Strava disconnection and account change clear the client cache. Web clears only when `userId` changes within one tab ([offline-sync.tsx](../../src/components/providers/offline-sync.tsx#L300)). `activeUserId` ignores `stravaConnected`, and stored library data is shown even when disconnected ([use-activities.ts](../../src/hooks/use-activities.ts#L213)), contrary to `hasStoredLibraryAccess`. A user who comes back after their session expired renders with `currentUser: null`, the previous-user ref is unset, and the old `auth:<id>` scope stays in IndexedDB. No code sweeps orphaned scopes.

iOS already does this. `clearExcept(scope: active?.scope)` runs on every session change ([SyncController.swift](../../ios/ActivityMap/ActivityMap/Sync/SyncController.swift#L192)), and `active` is nil when the account is disconnected or expired.

**Existing tests** — iOS `SyncControllerTests.oldOfflineDataStaysAndDisconnectedAccountsArePurged`. Web has only the pure predicate test `stored-library-access.test.ts`.

**Regression check** — a web test that loads with `stravaConnected: false`, or with no user, and asserts every `auth:*` scope except the active one is removed.

### C04 · Two web tabs are two unsynchronized writers on one IndexedDB scope

**Confirmed. This predates #411, which didn't address it.** The writer registry is per `QueryClient`, so per tab ([library-sync.ts](../../src/lib/sync/library-sync.ts#L22)). BroadcastChannel carries only invalidations ([v1-store.ts](../../src/lib/sync/v1-store.ts#L90)). There's no Web Lock or cross-tab lease.

Inferred failure: tab 1 is part-way through a first download. Tab 2 starts its own and calls `clearV1Scope` ([v1-sync.ts](../../src/lib/sync/v1-sync.ts#L151)), then closes. Tab 1 finishes and marks the scope complete without the pages tab 2 erased. Its cursor stays valid, so it never re-downloads them.

**Proposed change** — run the writer under `navigator.locks.request('library:' + scope)`. Tabs that don't hold the lock read and listen for invalidations.

**Regression check** — in `scripts/verify-library-owner.mjs`, open two same-origin pages in one Playwright browser context so both share IndexedDB. Pause the first bootstrap between pages, start the second tab, then close it and let the first finish. Reopen the library and verify every expected record and the matching checkpoint. Separate browser contexts would isolate the databases.

### C05 · REST replacement after live sync can discard cached summaries

**Confirmed in source.** A live failure can start REST sync ([offline-sync.tsx](../../src/components/providers/offline-sync.tsx#L461)). Before any live write, even a first-page timeout can leave an existing REST checkpoint intact. If bootstrap is complete and the cursor remains valid, [runV1Sync](../../src/lib/sync/v1-sync.ts#L220) resumes incremental changes.

A committed [live page](../../src/lib/sync/live-session.ts#L46) stores a null REST cursor. A subsequent REST pass must bootstrap. For an already completed library with a prior sync time, [bootstrap](../../src/lib/sync/v1-sync.ts#L126) stages the replacement before committing it. Failure during staging preserves the old data. A successful [replacement](../../src/lib/sync/v1-store.ts#L448) clears cached summaries, even for unchanged activities. Native [replacement](../../ios/ActivityMap/ActivityMap/Persistence/LocalStore+Summaries.swift#L145) keeps reusable summaries.

**Existing tests** — [convex-live.test.ts](../../src/lib/sync/convex-live.test.ts) checks that the fallback is signalled, not what it costs.

**Proposed change** — retry live with backoff and fall back only on capability errors, as iOS does. Independently, keep summaries whose activity revision is unchanged when a replacement runs.

**Regression check** — verify incremental REST recovery before the first live write, bootstrap after a live commit, and persisted state after failed and successful replacement. Check that unchanged summaries survive and changed or deleted activities retain no stale summaries.

### C06 · Web applies stale sync upserts over newer rows; iOS skips them

**Confirmed.** iOS ignores feed and replacement upserts older than the stored row ([LocalStore.swift](../../ios/ActivityMap/ActivityMap/Persistence/LocalStore.swift#L100), [LocalStore+Replacement.swift](../../ios/ActivityMap/ActivityMap/Persistence/LocalStore+Replacement.swift#L35)). Web `applyV1SyncPage` always writes ([v1-store.ts](../../src/lib/sync/v1-store.ts#L479)). Only `commitActivityResponse` checks `last_updated` ([v1-store.ts](../../src/lib/sync/v1-store.ts#L615)).

**Inferred impact** — in live mode, a web edit saved through Postgres can briefly revert when a lagging Convex card arrives, until the mirror catches up.

**Regression check** — add a "stale upsert after a newer edit is ignored" vector to `shared/sync-integrity-fixtures.v1.json`, run by both consumers (see C07).

### C07 · Shared sync vectors run on neither platform in CI

**Confirmed.** `shared/sync-integrity-fixtures.v1.json` is consumed by `pnpm test:sync-integrity` ([package.json](../../package.json#L46)) and iOS `SharedSyncIntegrityTests`. The web runner isn't in [CI](../../.github/workflows/ci.yml) or the browser harness. `SharedSyncIntegrityTests`, `SyncEngineTests`, `LocalStoreTests` and `SyncAPITests` are missing from `nativeSuites` in [native-harness.mjs](../../scripts/quality/native-harness.mjs). [quality-checks.md](../quality-checks.md) records sync-integrity as outside the selected boundary. The vectors cover only the REST protocol: none cover account switches, transport switches or stale upserts.

**Regression check** — both runners pass in CI, and a deliberately broken vector fails the job. Track with [#649](https://github.com/wirhabenzeit/activitymap/issues/649), which owns CI coverage.

### C14 · iOS summary 401 clears the scope outside the sync controller

**Path confirmed, effect inferred.** On a 401, [StreamSummarySync.swift](../../ios/ActivityMap/ActivityMap/Sync/StreamSummarySync.swift#L144) calls `storage.clear(scope:)` directly, outside `SyncController`'s generation-serialized work. A `SyncEngine` pass already in flight could write later pages and a complete checkpoint onto the cleared scope. It's transient, because invalidation leads to `setSession` and then `clearExcept`.

**Regression check** — a `SyncControllerTests` case with a summary 401 during an active native pass, asserting no checkpoint survives.

### C15 · iOS map tile cache is not tied to an account

**Confirmed, probably intentional.** [MapTileCache.swift](../../ios/ActivityMap/ActivityMap/Map/MapTileCache.swift#L14) raises MapLibre's ambient cache to 500 MB, and nothing clears it on sign-out or account deletion. It holds only public base-map tiles, but it shows which areas were viewed, and the [data policy](../strava-data-policy.md#L81) says offline clients store "only the authenticated athlete's scoped data".

**Decision needed** — either record the tile cache as account-agnostic in the data policy, or clear the ambient cache when the account is deleted. Clearing it on every sign-out would undo the offline-maps benefit from c8f47562.

## Map and List behavior

### C03 · Map Prev/Next steps in a different order from the visible rows

**Confirmed.** Map detail stepping sorts `resultIds` with `sortActivities(rows, compactList.sorting)` and no speed-display argument ([interactive-map.tsx](../../src/components/map/interactive-map.tsx#L757)). The table it controls sorts with `sortActivities(data, sorting, speedDisplay)` ([data-table.tsx](../../src/components/list/data-table.tsx#L191)). For runs and swims, the pace display turns speed sort keys into pace seconds, which reverses the order ([activity-presentation.ts](../../src/lib/activity-presentation.ts#L52)). Average speed can be chosen as a Map panel column.

**Expected failure from source** — sort three runs with distinct paces by average speed. The first visible row can have Next disabled and Previous enabled. The last row can show the opposite error. From the middle row, the controls can open the wrong neighbors.

**Existing tests** — [verify-list-inspection.mjs](../../scripts/verify-list-inspection.mjs) covers List stepping, which uses the table's own order. Nothing covers Map stepping.

**Proposed change** — derive the stepping order from the table's sorted rows rather than sorting a second time. #641 leaves `resultIds` in `interactive-map.tsx`, so this doesn't conflict with it. iOS has no such gap: both surfaces step through `ActivityDetailSequence` over the IDs they render.

**Regression check** — exercise both sort directions for runs and swims. Assert the disabled control at both ends and the adjacent activity IDs from the middle row. Exercise the production Map stepping controls in `interactive-map.tsx`. The #641 sharing fixture renders the table alone and cannot verify the parent navigation logic.

### C10 · Web counts hidden selections twice, from different inputs

**Confirmed, effects inferred.** Map counts `selected.filter(id => !filterIDs.includes(id))` ([activity-selection-controls.tsx](../../src/components/activity-selection-controls.tsx#L38)). That also counts selected IDs that aren't in the library. List derives `hiddenSelected` from TanStack's selected rows ([data-table-pagination.tsx](../../src/components/list/data-table-pagination.tsx#L38)). Those rows cover only loaded activities, and List's filter includes header-search narrowing ([activity-list.tsx](../../src/components/list/activity-list.tsx#L50)). So while pages stream in, the counts can disagree between surfaces. During a header search, selections narrowed out show as "hidden by filters" next to a Clear filters link that doesn't end the search. iOS uses one `store.hiddenSelectedCount` on both surfaces.

**Regression check** — select three activities in List, search for one of them, and assert the footer copy and the Clear action. Then compare Map and List counts with a selected ID that hasn't streamed in yet.

### C11 · "Has route" uses four predicates and two thresholds

**Predicates confirmed, user-visible divergence inferred.** On web:

- Show on map and Fit use `routeCoordinates` and `canFrameRoute` ([route-framing.ts](../../src/lib/route-framing.ts#L17)), which prefer the summary polyline and need one valid point.
- Download GPX uses `activityGPXCoordinates` ([activity-gpx.ts](../../src/lib/activity-gpx.ts#L6)), which prefers the detailed polyline and requires every point to be valid.
- Map drawing decodes on its own without validation ([activity-utils.ts](../../src/lib/activity-utils.ts#L12)).

On iOS, `routableActivityIDs` needs two valid vertices ([ActivityStore.swift](../../ios/ActivityMap/ActivityMap/Models/ActivityStore.swift#L121)). The Map result row labels "No GPS route" from `coordinates.isEmpty` ([RoutePickerSheet.swift](../../ios/ActivityMap/ActivityMap/Map/RoutePickerSheet.swift#L167)), while the List row uses `canShowOnMap`.

The one-point versus two-point threshold isn't documented. The [parity contract](../map-list-parity-contract.md) only says "GPS-less". Degenerate or malformed geometry can enable Show on map while disabling Download, or count as routable on web but not on iOS.

**Proposed change** — export eligibility and content belong to [#642](https://github.com/wirhabenzeit/activitymap/issues/642). Separately, decide the Show-on-map threshold and record it in the parity contract. If #641 lands, its third copy of the `hasRoute` memo is the place to extract one shared hook.

**Regression check** — add one-point, invalid-summary-with-valid-detail and invalid-point cases to `shared/parity/activity-fixtures.v1.json`, asserting Show-on-map and export availability on both platforms.

## Presentation and structure

### C08 · Uncatalogued UI text, with no guard against new literals

**Confirmed, sampled counts.** These counts are heuristic grep counts over non-generated, non-test `.tsx` and `.swift` files.

|                    | iOS                                                 | Web `src/components`                                                   |
| ------------------ | --------------------------------------------------- | ---------------------------------------------------------------------- |
| Catalog references | 451 in 35 files                                     | 220 in 29 files                                                        |
| Literal text       | ~248 (`Text`/`Label`/`Button`/`accessibilityLabel`) | ~190 (`aria-label`, `title`, JSX text)                                 |
| Literal glyphs     | 65 SF Symbol names                                  | 93 Lucide imports in 38 files; 9 files use `lib/presentation/icons.ts` |

- **iOS literals can't be translated.** The only String Catalog is `Resources/Presentation.xcstrings`. `SWIFT_EMIT_LOC_STRINGS` is on, but there's no `Localizable.xcstrings`.
- **Untracked iOS browsing surfaces.** The heaviest iOS files are `Sidebar/FilterPanel.swift` (19 literals, several duplicating `metric.commute`, `metric.private` and `activity.details.title`), `Stats/StatsExplorers.swift` (16) and `List/ListControls.swift` (15). FilterPanel and ListControls are browsing surfaces the presentation README's remaining inventory doesn't list.
- **Web merge dialog.** `merge/merge-activities-dialog.tsx` uses no catalog messages and repeats metric names.
- **Web GPX ZIP toast.** The toast builds an English plural and joins fragments with `;` ([activity-selection-controls.tsx](../../src/components/activity-selection-controls.tsx#L184)), which the [presentation README](../../shared/presentation/README.md) rules out.
- **Web share dialogs.** Their toast titles are hardcoded next to a catalog message in the same file.
- **Catalog drift.** Sixteen catalog messages are referenced on neither platform. Examples: `metric.notRecorded` duplicates `value.notRecorded`, and `action.clearFilters` is unused while `use-show-on-map.ts` hardcodes "Clear filters and try again."
- **Unused fallbacks.** `ActivityMetricRow.swift` passes English titles and symbols as fallbacks for 17 metric IDs that all exist in the generated catalog.

Admin views are internal and should stay as they are.

**Existing checks** — `pnpm presentation:check` guards generated drift, arguments, plurals and metric coverage. Nothing guards new literals or unused keys, and `scripts/verify-presentation.mjs` isn't wired into `package.json` or CI.

**Proposed change** — a ratchet: commit per-file literal counts and fail only when a count rises. Add an unused-key report to the presentation test, with an allowlist for keys built dynamically (`mutation.*.title`). Migrate feature-sized surfaces under #383. Don't do a blanket sweep.

### C09 · Label text decides behavior and accessibility identifiers

**Confirmed.**

- **Stats weekday copy.** Stats hardcodes `weekdayNames = ['Mon', …]` and branches on `weekday === 'Mon'` to choose its comparison copy ([tiles.tsx](../../src/components/stats/tiles/tiles.tsx#L928)). The same array is repeated in `calendar.tsx`.
- **iOS tab identifiers.** iOS builds accessibility identifiers from the localized tab title, `browse-destination-\(tab.title.lowercased())` ([AppShell.swift](../../ios/ActivityMap/ActivityMap/App/AppShell.swift#L477), [line 592](../../ios/ActivityMap/ActivityMap/App/AppShell.swift#L592)). `ActivityContinuationUITests` depends on them, so UI tests would break in any other locale.

**Regression check** — derive identifiers from the enum case and weekday logic from indices. Run one UI journey under a pseudolocale.

### C12 · Disabled legacy guest sharing still reads cached data and keeps a dead fetch path

**Confirmed.** `LEGACY_SHARING_ENABLED = false` since #147 ([legacy-sharing.ts](../../src/lib/legacy-sharing.ts#L35)). The guest network query requires the flag ([use-activities.ts](../../src/hooks/use-activities.ts#L99)), and the server actions always throw ([legacy-actions.ts](../../src/server/sharing/legacy-actions.ts#L11)). The IndexedDB read isn't gated: the cache query is enabled for any scope ([use-activities.ts](../../src/hooks/use-activities.ts#L182)), and `data` falls back to it. Only Map shows the disabled notice ([interactive-map.tsx](../../src/components/map/interactive-map.tsx#L890)). So `/list?user=…` and `/stats?user=…` can still show guest data cached before September. Nothing ever clears `guest:*` scopes.

**Consumer evidence** — old `/map?user=` and `/map?activities=` links still exist and need the notice. Keep the URL parsing and the notice. Remove only the gated guest query, the throwing actions and the guest cache, and purge `guest:*` scopes. The stale "blocked on #125" comment goes too. Land after #641, which touches `legacy-sharing-disabled-notice.tsx` and `share-button.tsx`.

**Regression check** — with the flag off, `/list?user=x` shows the notice, reads no guest scope and calls neither action, and existing `guest:*` scopes are deleted.

### C13 · `AppShell.swift` mixes session/sync lifecycle with view composition

**Churn evidence.** At 653 lines, `AppShell.swift` has the highest churn of any large file: 45 of its 53 commits came since 1 October, and 24 of those messages say fix, keep, restore or prevent. It combines:

- `SyncController` construction, the 60-second polling loop and `refreshSession` inside view modifiers ([AppShell.swift](../../ios/ActivityMap/ActivityMap/App/AppShell.swift#L97)).
- The first-summary alert state machine.
- Sheet routing, sidebar layout, header search, Stats focus and toolbars.

The lifecycle part can only be exercised through UI tests.

**Proposed change** — move the lifecycle into a testable model that `AppShell` observes, and leave view composition in place. Fix C09's identifiers in the same change.

**Regression check** — unit tests for poll start and stop on scene phase, refresh after foregrounding and alert sequencing. The existing `ActivityContinuationUITests` must pass unchanged.

### C16 · Small cleanups

Low impact. Do these when the surrounding code is touched anyway.

- **Empty slice.** `ActivitySlice` is empty but still combined into the root store ([activity.ts](../../src/store/activity.ts)).
- **`sportGroup`.** It is persisted but recomputed and ignored on load ([store/index.ts](../../src/store/index.ts#L181)).
- **Refresh availability.** `card.tsx` rebuilds refresh availability inline instead of using `activityMutationAvailability` ([card.tsx](../../src/components/list/card.tsx#L266)).
- **iOS group share.** The Map's group-share predicate (`RoutePicker.activitiesToShare`) narrows to a stale `detailID` that the header never shows. List uses `SelectionShareButton`.
- **Row-menu Share.** #641 adds Share to web row menus. Native row menus have no Share. One sentence in `controls.md` should say whether that's intentional.
- **Legacy changes branch.** Removed after [#668](https://github.com/wirhabenzeit/activitymap/issues/668). `/api/v1/sync/changes` had a legacy-repository branch that only tests reached; `changesPage` is now a required dependency of [handler.ts](../../src/app/api/v1/sync/changes/handler.ts). No deployment could reach the branch, because the route and handler ship in one build and the Convex adapter's `changesPage` returns a page or throws. `/api/v1/sync/bootstrap` still has the same kind of branch for a missing `bootstrapPage` ([handler.ts](../../src/app/api/v1/sync/bootstrap/handler.ts)); see the retirement status in [offline-implementation-plan.md](../offline-implementation-plan.md).
- **Writer bypasses at the reviewed revision.** `setV1SyncState`, `deleteActivityDTOsByIds` and `deletePhotoDTOsByActivityIds` are production exports that only `v1-sync.test.ts` uses, and they bypass the writer. Recheck #644 before removing them because its gallery uses `setV1SyncState`.
- **Stale doc.** [offline-implementation-plan.md](../offline-implementation-plan.md) describes a removed web design (`src/lib/offline/db.ts`). Mark it superseded.

## Keep as is

- **Web: one writer per scope within a tab.** `library-sync.ts` serializes REST passes, live batches, photos and edit responses, and fences A→B→A switches. `LibraryOwner` is the only read model. Edits and GPX export are session-fenced (#639). C01 and C04 extend this model across tabs and transports. They don't replace it.
- **iOS sync.** Generation plus cancellation fencing, old work awaited before `clearExcept`, a deployment-scoped `StoreScope`, and one transport writer at a time.
- **Replacing downloads.** On both platforms they are staged and swapped in one step, with place-match owner checks.
- **Shared web group actions.** One `SelectionActionGroup` serves Map and List (#640). The iOS row menu and detail share `ActivityGPXExportAvailability`, and `canShowOnMap` is the single source on iOS.
- **Large but cohesive files.** Don't split these without new evidence: `backend/convex/ingestion.ts` (one state machine), `src/lib/sync/v1-store.ts`, `src/contracts/v1/openapi.ts`, vendored `src/components/ui/sidebar.tsx`, and `merge-activities-dialog.tsx` (3 commits). `stats/tiles/tiles.tsx` is a registry of tiles. Splitting it would be tidying only; C09 is the real fix there.
- **`interactive-map.tsx`.** At 1,079 lines it is still the largest web component. After #641 the justified next extraction is the results-panel controller that owns stepping order and Fit targets (evidence: C03). Moving the camera effects into a hook is optional, because no defect points there.
- **Compatibility paths with consumers.** Keep these: `deleteLegacyOfflineDatabase` (old browsers, account deletion), legacy columns in `account-tokens.ts` (needs a database count first), legacy date parsing in `filter.ts`, iOS `StoredActivityPlaces` (removing it needs a SwiftData migration), the rejecting Strava webhook route, and `crossed_pass` place types.

## Intentional platform differences

All of these are already documented.

- GPX is a download on web and a share sheet on iOS (A03).
- Row menus open by right-click or keyboard on web and by long press on iOS (#641).
- Paged "Select this page" on web versus continuous "All filtered" on iOS (parity contract).
- Native Combine instead of web rectangle selection (#207).
- iOS keeps one account per device. Web keeps one scope per user, which is fine once C02 adds a sweep.
- Web separates deployments by origin; iOS includes the deployment in `StoreScope`.

Export pipelines, camera and fit, and Map versus List containers should stay platform-specific. Share fixtures and policy numbers, not code.

## No ADR

This audit makes no durable architectural decision. If C01's fix moves owner identity into the sync protocol, record that as an ADR together with the C04 cross-tab writer lease, because it changes how both clients and the API decide data ownership.
