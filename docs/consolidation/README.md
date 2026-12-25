# Consolidation audit

First pass on 12 December 2026 at [81093643](https://github.com/wirhabenzeit/activitymap/tree/81093643). Scope covers engineering, interface consistency and web/iOS behavior. This is a snapshot of the main branch. Production rollout and physical-device behavior remain unverified.

See [the runtime review and paired screenshots](runtime-review.md) for the later simulator recovery, browser rerun and A08. Track implementation in [#636](https://github.com/wirhabenzeit/activitymap/issues/636).

See the [controls review](controls.md) for A03 and A04, including the action tiles, narrow selection footer and remaining device checks.

See the [Phase 4.3 web accessibility journeys](phase4-accessibility.md) for keyboard, emulated touch, enlarged text and RTL row-menu evidence on Map and List, including the fixed viewport overflow and the remaining physical-device and assistive-technology gaps.

See the [device session checklist](phase4-device-session.md) for the one sitting that covers the remaining physical-device, assistive-technology and measured-performance checks, and the [performance evidence](phase4-performance.md) for the synthetic measurements and the production check of 24 December.

See the [codebase audit](codebase-audit.md) for ranked data-ownership, Map/List and presentation findings C01–C16 at fc8d9912 ([#643](https://github.com/wirhabenzeit/activitymap/issues/643)).

See the [matched web, iPhone and iPad comparison](matched.md) for seven scenes using the same 20 activities, including the remaining Map and detail checks.

See the [Phase 4 matched journeys](phase4-journeys.md) for multi-route Map inspection, List stepping, populated Stats drilldown and return, filters, search, sharing and display settings at 64d0f067. Photos and app-level offline states are recorded as explicit gaps.

## How to record work

Keep dated findings, evidence and the proposed sequence here. Use stable IDs in issues and pull requests. A finding records what was observed, who is affected, what remains uncertain and a repeatable acceptance check. Append a new dated checkpoint when evidence changes.

Use GitHub issues for assignment, priority and completion. Reuse the open issues below. Create a new issue only for independently actionable work without an owner. Link the finding and acceptance check, then link the implementing PR and test evidence from the issue. Keep live status in GitHub. The umbrella issue links the individual owners.

Keep accepted user behavior in the existing [navigation](../navigation-contract.md), [Map/List](../map-list-parity-contract.md), [Stats](../stats-parity-contract.md) and [presentation](../../shared/presentation/README.md) contracts. Use an architecture decision record (ADR) when a durable technical choice has alternatives and consequences, for example a change in which layer owns sync conflict resolution. Record context, options, choice, consequences and any superseded decision. See [ADR 0001: Sync owner identity](../adr/0001-sync-owner-identity.md) for the [#646](https://github.com/wirhabenzeit/activitymap/issues/646) sync ownership contract decision. See [ADR 0002: Cross-tab library writer](../adr/0002-cross-tab-library-writer.md) for the [#647](https://github.com/wirhabenzeit/activitymap/issues/647) decision that one tab per library runs the network sync.

## Findings and proposed implementation order

### A06 · Investigate keyboard focus restoration before changing controls

**Observed browser failure.** At 1440 × 1000, the [accessibility fixture](../../scripts/verify-accessibility.mjs#L219) opened Edit by keyboard, cycled focus and pressed Escape. The first run failed because the recorded activity did not contain focus immediately after the dialog became hidden. The failure screenshot still showed a dimmed backdrop. The check currently accepts any descendant of the activity, although its message promises the original action.

**Acceptance** — repeat `pnpm test:browser accessibility` with default and reduced motion. Capture the active element at dismissal and after [close autofocus](../../src/components/app-dialog.tsx#L103). Distinguish a transient assertion from persistent focus loss. Verify the exact originating Edit button with a bounded wait and no arbitrary sleep, including enlarged text and RTL. File evidence with [#387](https://github.com/wirhabenzeit/activitymap/issues/387).

### A01 · Verify export lifetime across account changes first

**Risk inferred from code.** A web download could finish after the initiating library is replaced. No account crossover was observed. In [single export](../../src/components/list/card.tsx#L159) a detail lookup can await and fall back to captured coordinates. [Bulk export](../../src/components/activity-selection-controls.tsx#L156) passes a new signal to the archive builder without retaining the controller. Neither caller rechecks the active library before starting the download. The [native controller](../../ios/ActivityMap/ActivityMap/List/ActivityGPXExportController.swift#L147) checks cancellation, operation identity and current source after writing.

**First change** — add a deterministic delayed-loader regression for single and bulk downloads. Switch accounts or sign out before resolving success and failure. Assert no stale file, toast or busy state reaches the new library. Include a successful same-account control and a later export. If reproducible, guard publication and cancel obsolete work. Coordinate with [#227](https://github.com/wirhabenzeit/activitymap/issues/227) on lifecycle coverage.

### A02 · Clarify export and merge eligibility

**Confirmed in source.** The [product overview](../../README.md#details-editing-and-sharing) mentions iOS GPX only. Web [activity details](../../src/components/list/card.tsx#L136) enable a single download from route coordinates. Native [row actions](../../ios/ActivityMap/ActivityMap/List/ActivityRowContextMenu.swift#L59) use export availability and the system share sheet. The [web shell](<../../src/app/(app)/layout.tsx#L60>) grants two separate admin capabilities.

| Action       | Web                                                                               | Native evidence           |
| ------------ | --------------------------------------------------------------------------------- | ------------------------- |
| Single GPX   | Route coordinates required                                                        | Exportable route required |
| Bulk GPX ZIP | Admin flag, stored library, Combine and matching selection                        | No equivalent located     |
| Merge        | Admin flag, edit permission, Combine, valid count and complete matching selection | No equivalent located     |

**Acceptance** — document single export separately from restricted tools. Verify guest, regular and admin views with and without geometry and write permission. Record intended exceptions under [#196](https://github.com/wirhabenzeit/activitymap/issues/196). Do not infer a requirement to add restricted tools to iOS. Preserve the accepted native Combine alternative to web rectangle selection.

### A03 · Make the web GPX hint describe the actual action

**Confirmed copy mismatch.** [Web detail actions](../../src/components/list/activity-detail-actions.tsx#L98) pair “Download GPX” with “Share the saved route as a GPX file” from the [catalog](../../shared/presentation/catalog.v1.json#L2231). A separate Share action creates an expiring link. This makes the two outcomes harder to distinguish.

**Acceptance** — use a download-specific web hint and retain native share-sheet wording. Verify visible and accessible copy in narrow and wide details, including unavailable routes. Cover both outcomes in presentation fixtures. Track with [#383](https://github.com/wirhabenzeit/activitymap/issues/383).

### A04 · Remove the duplicated selection action group

**Maintenance risk.** [List](../../src/components/list/activity-list.tsx#L149) and [Map](../../src/components/activity-selection-controls.tsx#L226) separately compose Merge, Download and Share in the same order. Map's [detail condition](../../src/components/map/interactive-map.tsx#L1012) uses a prop called `showShare` to hide all three. No user-visible ordering defect established.

**Acceptance** — characterize current behavior before extracting the three controls. Leave Clear, Back and layout with their containers. Verify order, focus and visibility on both surfaces for Combine on/off, filtered-out selections, inspection and role changes. Preserve the stricter completeness check for [merge](../../src/components/merge/merge-activities-dialog.tsx#L698). Review under [#383](https://github.com/wirhabenzeit/activitymap/issues/383).

### A05 · Align test documentation and coverage ([#638](https://github.com/wirhabenzeit/activitymap/issues/638))

**Confirmed tooling drift.** The [browser harness](../../scripts/quality/browser-harness.mjs#L22) includes accessibility, omitted from the [quick reference](../quality-checks.md#browser-runtime). The standalone merge regression runs outside the default browser harness and [CI workflow](../../.github/workflows/ci.yml). Its mocked permissions and upload cover cleanup when source rows disappear, not server authorization.

**Acceptance** — correct the suite list, verify the merge script on the CI runner and add it to the appropriate job or document the reason for standalone execution. Keep manual accessibility review under [#387](https://github.com/wirhabenzeit/activitymap/issues/387) and release device evidence under [#590](https://github.com/wirhabenzeit/activitymap/issues/590).

**13 December follow-up** — [Quality checks](../quality-checks.md) and [CI](../../.github/workflows/ci.yml) now align with `scripts/quality/`, enforce `pnpm test:merge-ui` in the isolated `browser-runtime` job without live Strava writes, and verify suite, PR-selector and doc alignment in `scripts/quality/harness.test.mjs`. [Matched captures](matched.md#repeatable-clean-rerun--13-december-2026-638) now rerun cleanly on web and iOS through the canonical `LibraryOwner` bridge.

### A07 · Establish a loaded List detail baseline before visual comparison

**Observed fixture gap.** In the 402 × 874 and 1440 × 1000 captures from `pnpm test:browser list`, Lunch Ride shows “No fixture response configured” and Try again above the metrics. The event log records a blocked compact stream summary request. The [fixture guard](../../scripts/quality/browser-support.mjs#L67) correctly returns a synthetic 503. This is evidence about the test data, not a production outage.

**Acceptance** — supply a local compact stream fixture for this activity and assert loaded content before capturing the normal case. Retain a separate unavailable/retry case. Keep external calls blocked. Match the native sample before comparing density. Preserve the verified narrow Back and wide Close behaviors. Coordinate with [#227](https://github.com/wirhabenzeit/activitymap/issues/227).

**12 December follow-up** — [Loaded elevation and no-route comparisons](matched.md#list-detail) now cover web, iPhone and iPad with a shared synthetic profile, a separate activity without GPS and a browser retry check.

## Remaining audit

1. Use one synthetic library and record role, viewport, theme, units and build. Compare desktop and narrow web, iPhone and iPad. Capture Map → select → filter → List → detail → Back, then Stats → day → detail. Compare retained selection, visible counts, focus, labels, density and disabled states.
2. Repeat empty, offline, interrupted sync, retry and account replacement. Check editing, photos, places, search, settings and sharing separately. Record evidence per surface, including deliberate native adaptations. Check keyboard, VoiceOver, Dynamic Type and dark appearance.
3. Trace ownership of map effects, filter predicates, stats calculations and sync invalidation. Require concrete duplicated behavior, a failing example or measured cost before splitting large files. Review current contract exceptions with [#195](https://github.com/wirhabenzeit/activitymap/issues/195) and #196.

## Initial verification before simulator recovery

The initial overview ran `pnpm check` (1,338 passing cases across five suites, plus static and generated checks) and all 129 backend tests. This pass also ran `pnpm test:merge-ui` successfully and `pnpm map-styles:check` verified seven prototype styles.

`IOS_TEST_PROFILE=pr pnpm test:ios` built the app and test targets. Both iPhone 17 Pro simulator boot attempts on iOS 27.2 failed before test execution (launchd_sim session binding, error 60). A reset also returned 149. Rerun on a working simulator before drawing native runtime conclusions.

The default browser run stopped at A06. Running `pnpm test:browser reconciliation list stats account presentation accessibility` passed the first five suites and reproduced the same focus assertion at the fifth viewport (1440 × 1000). Both runs stopped before enlarged text and RTL in that loop. The List suite separately passed its keyboard return journeys. Keep the failure scoped to the editor fixture until the timing is understood.
