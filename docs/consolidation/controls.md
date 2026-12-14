# Controls and context-menu review

12 December 2026 · [#383](https://github.com/wirhabenzeit/activitymap/issues/383) · [#636](https://github.com/wirhabenzeit/activitymap/issues/636)

See the [matched web, iPhone and iPad comparison](matched.md) for seven scenes using the same 20 activities, including the remaining Map and detail checks.

## Activity actions

Share activity creates an expiring map link. Download GPX saves the route to a file. The [web action tiles](../../src/components/list/activity-detail-actions.tsx) now explain each outcome separately. Native Export GPX retains its [share-sheet hint](../../shared/presentation/catalog.v1.json). The browser fixture verifies exact accessible names, distinct glyphs, enabled actions and the disabled action for a route without geometry.

| Narrow detail at 320 px                            | Side panel at 1440 px                                |
| -------------------------------------------------- | ---------------------------------------------------- |
| ![One column of activity actions](actions-320.png) | ![Two columns of activity actions](actions-1440.png) |

## Map and List selection

[One group](../../src/components/activity-selection-controls.tsx) renders Merge, Download and Share in keyboard order. Merge and ZIP remain restricted to eligible accounts. Map detail hides the entire group. List keeps group actions separate from the inspected activity. Places in the web layer picker now uses the same pin as place filters.

The [approved selection amendment](../navigation-contract.md#approved-selection-update-for-issue-384) supersedes the earlier menu-only arrangement. Keep Clear directly available, with its full accessible name and a separate action from Back, Close and Fit. The X alone may still be ambiguous. Check first-use comprehension with hidden selections before changing its placement.

![Two-row List footer with all restricted tools enabled](footer-320.png)

The first narrow implementation took three rows at 320 px. The final layout fits the four-selected fixture into two, keeps View with pagination, and preserves 44 px targets. The [sharing scenario](../../scripts/verify-sharing-selection.mjs) checks the footer at 320, 390 and 1440 px, keyboard return after closing View and group visibility across roles. It uses real controls with synthetic Map results and mocked share responses. It does not exercise live map picking or Strava writes.

The earlier phone List image caught the app before rendering. The corrected [capture](list-selection.png) shows activities 2 and 4 selected on both devices. The web and native fixture libraries differ, so these images support layout comparisons only.

## Surface comparison

| Surface                            | Verified implementation and visual reading                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Preserve and next check                                                                                                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map                                | Web composes Layers, 3D, MapLibre navigation/location/fullscreen, persistent selection results, Fit selection/route and panel metrics in [interactive-map.tsx](../../src/components/map/interactive-map.tsx#L894). Native [MapScreen](../../ios/ActivityMap/ActivityMap/Map/MapScreen.swift#L513) keeps Layers, 3D and Locate me in one 44–48 pt control stack. The [capture](map-rotation.png) verifies a phone bottom sheet and tablet trailing panel with reachable Fit and result rows.                                                                            | Preserve the adaptive sheet/panel, native map chrome and separate Fit command. Compare web Fit disabled states, detail Back and layer empty explanations visually.                                         |
| List                               | Web [pagination](../../src/components/list/data-table-pagination.tsx#L31) keeps Combine, count, restricted group actions, Clear, View and page controls. Native [ListScreen](../../ios/ActivityMap/ActivityMap/List/ListScreen.swift#L129) keeps Combine, count, Share, Clear and view options beside a continuous list. The [phone and tablet captures](list-selection.png) show selected checkmarks, the compact footer and a separate date column on the tablet.                                                                                                    | Preserve native continuous traversal and review the web-only admin Merge and ZIP permissions under A02.                                                                                                    |
| Activity actions and context menus | Web Map/List/Stats reuse [ActivityDetailActions](../../src/components/list/activity-detail-actions.tsx#L49) for Edit, Share, Download GPX and Strava, with Refresh and Show on map owned by the surrounding detail. Native [row context actions](../../ios/ActivityMap/ActivityMap/List/ActivityRowContextMenu.swift#L27) expose Edit, Export GPX and contextual Show on map through long press and accessibility actions. Native [detail actions](../../ios/ActivityMap/ActivityMap/List/ActivityDetailActions.swift#L27) additionally own Refresh, Share and Strava. | Preserve native context menus, accessibility actions and the system GPX share sheet. Web rows now add a [single-activity menu](#web-row-menus--13-december-2026); do not add native bulk actions.          |
| Stats                              | Web [StatsChoices](../../src/components/stats/tiles/choices.tsx#L6) supplies named pressed states, roving keyboard focus and coarse-pointer targets. Native [StatsRangePicker](../../ios/ActivityMap/ActivityMap/Stats/StatsComponents.swift#L165) adapts cramped or accessibility sizes to a native menu. The [capture](stats.png) verifies stacked phone tiles, paired tablet tiles, compact unit switches and corner expansion.                                                                                                                                     | Preserve responsive grid differences, native menus and native previous/next period steps. Verify identical metric meaning, accessible labels, focus return and retained choices with matched web captures. |

## Selection and permission checks · 12 December 2026

With Combine enabled and all four picks filtered out, the web Map header reports “0 of 4 selected”. Share still includes all four IDs in the draft and request. Clear removes the entire group. In List, clearing a group while independently inspecting a fifth activity keeps its individual Share action available. Double-clicking the selection button no longer opens Edit.

![Denied editing on web and in the iPhone Map row menu and detail](edit-permission.jpg)

The comparison uses different activities with the same explicit denial of Strava write permission. Web disables Edit and explains how to reconnect. The native row menu disables Edit. The native detail shows the reason with a lock and exposes no editor action. Both keep Refresh available with valid read access. Missing permission metadata alone does not block editing. An offline user can still draft changes when write permission has not been denied.

The [simulator journey](../../ios/ActivityMap/ActivityMapUITests/ActivityContinuationUITests.swift) opens the real Map row menu, checks the disabled command, then opens detail and checks the explanation and Refresh. The [browser accessibility test](../../scripts/verify-accessibility.mjs) checks both permission states at 390 and 1024 px. These checks do not establish VoiceOver reading order on hardware.

**Test limitation** — On iOS 27.2 the older [hosted context menu test](../../ios/ActivityMap/ActivityMapTests/RenderedActivityListTests.swift#L37) timed out looking up the Edit accessibility action for both surfaces and both Combine modes. An unchanged build of `984e5479` reproduced all four failures. Keep this distinct from [the simulator test](../../ios/ActivityMap/ActivityMapUITests/ActivityContinuationUITests.swift) that long-presses real rows. The latter checks menu commands and retention of selection and inspection after dismissal. It cannot establish that VoiceOver invokes every custom action.

## Web row menus · 13 December 2026

Web List and Map result rows open an [activity row menu](../../src/components/list/activity-row-menu.tsx) on right-click, Shift+F10 or the Menu key. It names the activity and offers Edit, Download GPX and, in List only, Show on map. Share activity sits below a separator, so creating a link stays distinct from downloading a file. Edit, GPX and Show on map reuse the detail's permission and route checks: denied write access disables Edit with its reason, and a routeless activity disables Download GPX and Show on map with the same no-route hint. Share is omitted for guests. Map rows omit Show on map because their routes are already on the map.

The menu acts on one activity only. Opening and dismissing it leaves selection, Combine, the active route and the open inspector unchanged, including for a row outside the selected group. Group actions and Clear stay in the footer and results header. Escape returns focus to the originating row, and dialogs opened from the menu return focus there when they close. A keyboard invocation focuses the first item. Right-clicking a link, a field or selected text keeps the browser menu.

Touch keeps every visible action: the row's map button and detail actions are unchanged. No custom long-press timer is added. Browsers that report a long press as `contextmenu`, such as Android Chrome, open the same menu; this is not yet verified on a device. iOS Safari sends no such event, and a custom timer there would compete with scrolling and text selection.

`pnpm test:list-ui` covers both Combine modes, a row outside the selected group, inspection, keyboard invocation, focus return after Edit and Share, and routeless rows. The sharing suite renders the real Map results table ([MapResultsTable](../../src/components/map/map-results-table.tsx)). With two of four picks filtered out, it checks in both Combine modes that a menu on a result other than the active route keeps the complete selection and active route. It also checks that Share sends exactly that activity. In List, Share sends only the row's activity beside a four-activity group. The suite also asserts denied Edit with its reason and that guests get no Share or Edit.

**GPX follow-up** — [Web](../../src/lib/activity-gpx.ts) bases export eligibility on the activity's route polylines. [Native](../../ios/ActivityMap/ActivityMap/List/ActivityGPXExportController.swift) can also use a current sampled track. Compare an activity with only cached GPS samples and one with both sources before changing export policy. The controls pass leaves file content unchanged.

## Native Map and List sharing · 14 December 2026 · [#667](https://github.com/wirhabenzeit/activitymap/issues/667)

Native group sharing uses one predicate for both surfaces: the Map results header and the List footer send the complete selected set, including members hidden by filters. Map exposes group sharing only in Results while Combine is on. An open Map detail shares that one activity alone; an independently opened List detail does not narrow the group. Share remains signed-in and connected-session gated: when the session cannot create a link, the sheet explains why and disables **Create link**.

The Map header now follows the detail it actually presents. A stale detail identifier left by a filter or selection change is ignored instead of suppressing Share or narrowing the group to an activity the header no longer shows. With Combine off and no presented detail, there is no Map share action. [`ActivitySharingTests`](../../ios/ActivityMap/ActivityMapTests/ActivitySharingTests.swift) covers a stale detail, hidden selections, independent List inspection, single-activity narrowing and the Combine-off case. The hosted rendering suite does not add an accessibility assertion here because the iOS 27.2 harness exposes an empty tree; the existing simulator UI journeys continue to own real control discovery.

**Intentional row-menu difference** — Web List and Map row menus offer Share activity below a separator for non-guests (#641). Native long-press and accessibility menus keep Edit, Export GPX and, in List only, Show on map; they do not add Share. Native Share stays in the activity detail and the Map/List selection controls, where the dedicated expiry and scope sheet is presented. This is deliberate: the native row menu remains a short list of immediate row actions and does not become another link-creation entry point. Web Map also omits Show on map because its routes are already on the map; native follows that same surface rule.

## Remaining visual checks

1. Compare Map Layers, Fit and detail Back on a matching phone and tablet library. Include a long title, hidden selections and empty layers.
2. Verify VoiceOver names and order on hardware, including the read-only explanation and offline export. Preserve platform-specific placement.
3. Compare Stats metric switches, expanded charts and nested activity return with the same date, units and activities. Repeat in dark appearance and enlarged text.

Run `pnpm test:browser sharing accessibility list presentation` for the related web fixtures. Physical device acceptance remains with [#590](https://github.com/wirhabenzeit/activitymap/issues/590).
