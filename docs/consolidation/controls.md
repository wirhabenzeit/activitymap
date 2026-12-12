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

| Surface                            | Verified implementation and visual reading                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Preserve and next check                                                                                                                                                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map                                | Web composes Layers, 3D, MapLibre navigation/location/fullscreen, persistent selection results, Fit selection/route and panel metrics in [interactive-map.tsx](../../src/components/map/interactive-map.tsx#L894). Native [MapScreen](../../ios/ActivityMap/ActivityMap/Map/MapScreen.swift#L513) keeps Layers, 3D and Locate me in one 44–48 pt control stack. The [capture](map-rotation.png) verifies a phone bottom sheet and tablet trailing panel with reachable Fit and result rows.                                                                            | Preserve the adaptive sheet/panel, native map chrome and separate Fit command. Compare web Fit disabled states, detail Back and layer empty explanations visually.                                                                     |
| List                               | Web [pagination](../../src/components/list/data-table-pagination.tsx#L31) keeps Combine, count, restricted group actions, Clear, View and page controls. Native [ListScreen](../../ios/ActivityMap/ActivityMap/List/ListScreen.swift#L129) keeps Combine, count, Share, Clear and view options beside a continuous list. The [phone and tablet captures](list-selection.png) show selected checkmarks, the compact footer and a separate date column on the tablet.                                                                                                    | Preserve native continuous traversal and review the web-only admin Merge and ZIP permissions under A02.                                                                                                                                |
| Activity actions and context menus | Web Map/List/Stats reuse [ActivityDetailActions](../../src/components/list/activity-detail-actions.tsx#L49) for Edit, Share, Download GPX and Strava, with Refresh and Show on map owned by the surrounding detail. Native [row context actions](../../ios/ActivityMap/ActivityMap/List/ActivityRowContextMenu.swift#L27) expose Edit, Export GPX and contextual Show on map through long press and accessibility actions. Native [detail actions](../../ios/ActivityMap/ActivityMap/List/ActivityDetailActions.swift#L27) additionally own Refresh, Share and Strava. | Preserve native context menus, accessibility actions and the system GPX share sheet. Do not require a web right-click duplicate or native bulk actions. Capture open menus and unavailable-route states before claiming visual parity. |
| Stats                              | Web [StatsChoices](../../src/components/stats/tiles/choices.tsx#L6) supplies named pressed states, roving keyboard focus and coarse-pointer targets. Native [StatsRangePicker](../../ios/ActivityMap/ActivityMap/Stats/StatsComponents.swift#L165) adapts cramped or accessibility sizes to a native menu. The [capture](stats.png) verifies stacked phone tiles, paired tablet tiles, compact unit switches and corner expansion.                                                                                                                                     | Preserve responsive grid differences, native menus and native previous/next period steps. Verify identical metric meaning, accessible labels, focus return and retained choices with matched web captures.                             |

## Remaining visual checks

1. Compare Map Layers, Fit and detail Back on a matching phone and tablet library. Include a long title, hidden selections and empty layers.
2. Capture the native row context menu beside the web detail actions. Verify VoiceOver names, denied editing and offline export. Preserve platform-specific placement.
3. Compare Stats metric switches, expanded charts and nested activity return with the same date, units and activities. Repeat in dark appearance and enlarged text.

Run `pnpm test:browser sharing accessibility list presentation` for the related web fixtures. Physical device acceptance remains with [#590](https://github.com/wirhabenzeit/activitymap/issues/590).
