# Shared map/list parity fixtures

The behavior reference is [`docs/map-list-parity-contract.md`](../../docs/map-list-parity-contract.md). These versioned JSON files are synthetic, portable test inputs for TypeScript and Swift. They contain no user data and are not complete API DTO payloads.

`activity-fixtures.v1.json` contains:

- `activities`: compact projection records with canonical string IDs, ISO-shaped activity-local wall time, nullable flags/metrics, partial detail content and repeated DST wall times. An absent metric key is equivalent to `null` (unknown), never a measured zero; this applies to filters, sorting and aggregation.
- `filterCases`: input restriction objects and `expected_ids` in source order. An omitted filter dimension is unrestricted. `sport_types: []` means no selected sports; omitted means all. Binary modes are `any`, `yes`, `no`. `date_range` endpoints are inclusive calendar-day keys. Numeric thresholds are metres/seconds, not display units.
- `sortCases`: selected fixture IDs, primary key/direction, and expected order. Missing values sort last in both directions; ties use numeric ID descending.
- `summaryCases`: scope IDs and expected aggregate/known-value counts. Compare unrounded means within `1e-9`; locale formatting is a separate UI concern.
- `photoCases`: latitude/longitude eligibility examples, including valid zeros and missing/invalid locations. `location` is `[latitude, longitude]`, not GeoJSON's `[longitude, latitude]` order.

[`state-fixtures.v2.json`](state-fixtures.v2.json) implements the [approved #384 selection update](../../docs/activity-selection-design.md). TypeScript's production reducer and Zustand slice, and Swift's production `SelectionState`, consume its **72 transitions**. `visible_ids` always means ordinary filter eligibility; `displayed_ids` is its live intersection with selected IDs when `only_selected` is on. `combine` and `only_selected` are local session flags, initially false, and are not API or persisted preference fields.

New intent events are `pick`, `toggle_member`, `set_combine`, `set_only_selected` and `reset_scope`. Picking replaces by default and unions in Combine; empty Combine picks preserve detail/focus. Show on map replaces by default and unions in Combine after validation. Clear/last removal disables restriction before validating independent inspection, while preserving Combine; account scope reset ends both flags. Primitive `add_selection`, `toggle_selection` and bulk events retain their foundation semantics for explicit adapters; UI membership and bulk affordances are gated separately by Combine. The unchanged baseline scenarios are carried into v2, along with restricted picking, hidden members, deletion, GPS failure and nonmember Show on map. `known_ids` supplies the web fixture's committed library boundary.

Version 1 remains available for the unchanged profile/cache consumers and historical behavior. Its selection vectors are superseded by v2; do not run v1's default additive Show on map against the new selection owner.

`state-fixtures.v1.json` describes independent selection/inspection transitions and cache/profile presentation scenarios. Event names are a portable vocabulary, not a requirement to share reducers or native UI code. Decode IDs as strings at the fixture boundary; adapt only after checking the consuming platform's supported range.

- `selected_ids`, `visible_ids`, and scope membership arrays (`filtered_ids`, `page_ids`, and the `summaryScopeCase.expected` memberships) are compared as **sets**. Their written order is for readability; duplicates are not meaningful. In contrast, `filterCases.expected_ids` and `sortCases.expected_ids` are **ordered lists**.
- Selection events follow the reference's per-event table: additions preserve active focus, removals can activate a sole remaining visible selection, and visibility/filter changes never auto-activate. No-op additions/removals do not change focus. `clear_scope` empties visibility as well as selection/detail state.
- `profileCases.expected.relative_distance` is in metres even when `distance_unit` is `km`. The unit is for display only: span < 1,000 m uses `m`; span ≥ 1,000 m uses `km`. The first distance sample is subtracted before choosing that unit. Altitude/extrema are metres.
- `cachePresentationCases.expected` uses the outcome vocabulary defined in the reference's **Streams, photos and freshness** section. These are observable presentation/lifecycle requirements, not prescribed UI labels.

Consumers should adapt projections into their actual model and call the production implementation. Do not copy the fixture's expected-results computation into another test-only predicate. Run date vectors with different process timezones (for example UTC, Europe/Zurich and America/Los_Angeles); choose the same semantic date keys in every run. Future Swift filter/state issues should load these files directly or copy them as test resources with a drift check.

The fixture version describes this test contract, not API or stream codec versions. Add named edge cases without silently changing existing expected behavior; document intentional behavior changes in the reference and bump the version for incompatible shape/semantic changes.

`photo-viewer.v1.json` supplies shared image-variant and stable-gallery-order cases for [the photo viewer contract](../../docs/photo-viewer.md). Both `src/lib/photo-gallery.test.ts` and native `PhotoGalleryTests` consume these cases through production resolvers. Metadata with missing URLs remains an ordered photo; only map markers require valid coordinates.

`gpx-export.v1.json` supplies shared single-activity GPX track/elevation and route-predicate cases for issues #642 and #196 (C11). Both `src/lib/activity-gpx.test.ts` and native `ActivityActionTests` consume these cases through production resolvers and compare parsed GPX 1.1 `<trkpt>` coordinates and `<ele>` values alongside `can_export` and `can_show_on_map` availability.

`export-actions.v1.json` supplies the A02 role/state matrix for single-activity GPX, the admin-only selected-activities GPX ZIP and the admin-only Merge command. `src/lib/export-actions.test.ts` executes the web rows through the production gates; the iOS availability rows record the current source-inspected boundary because native has no ZIP or Merge capability. The fixture distinguishes a guest view, a regular athlete and an admin, and covers missing geometry, denied write permission, hidden-but-loaded selections and partially loaded selections.
