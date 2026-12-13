# Matched web, iPhone and iPad review

12 December 2026 · [b7bcfe25](https://github.com/wirhabenzeit/activitymap/tree/b7bcfe25) · [Controls review](controls.md)

**Prioritize activity identification on web.** The same 20 activities produce matching selection counts, search results and headline training totals. The clearest difference is how easily a person can tell two activities apart before opening one.

Each row pairs Chromium and iPhone at 402 × 874, then Chromium and iPad at 820 × 1180. Open a sheet to zoom. Images are scaled to equal height. Widths are logical viewport units.

## List and search

![Two selected activities in the four List views](matched-list.jpg)

All four footers report two selected out of 20. The first and third web names both read “Lunc…” on the phone. The sport icons and distances distinguish them, but the names alone cannot. At 820 the expanded web sidebar and extra metrics still leave little room for names. iPhone puts the date below the name. iPad gives it a separate column.

**Acceptance check** — With default columns, distinguish Lunch Ride from Lunch Run by text at both widths. Try moving the date under the name and making secondary metrics optional. Preserve sorting, selection and saved column choices. Check long names and enlarged text before changing defaults.

**Follow-up on 12 December 2026** — Fit width now reserves space for the sport icon, name and map action before fitting optional metrics. The date keeps its own column when it fits. This preserves sorting and saved column choices. Longer names can still truncate.

![First rows before and after at 402 and 820 pixels, including enlarged text](list-readability.jpg)

The top row comes from the original comparison with two selections. The next two use the same activities with no selection in the List browser fixture. At 402 px the default view shows distance and elapsed time. At 150% it keeps distance. At 820 px the enlarged view keeps both. Run `pnpm test:browser list` to verify full Lunch Ride and Lunch Run names, reachable selection and map controls, and horizontal fit at both sizes.

![Search for ride with filters open at each size](matched-filters.jpg)

“ride” yields five of 20 with one active filter everywhere. The iPhone sheet keeps the matching rows visible above it. The narrow web drawer covers most of the table. Both tablet views show filters beside the results. Retain the count and removable query while editing. Check that clearing the query returns all 20 without resetting an existing selection in a separate interaction test.

## Map

![Four selected activities after fitting the selection](matched-map-results.jpg)

The four rows agree in order, from Lunch Ride through Afternoon Ride. The web panel stays below the map at both widths. iPad uses a trailing panel. The iPhone sheet occupies about half the screen. Some traces continue behind it.

**Framing recheck on 12 December 2026** — Fit selection kept all four selected routes visible. Removing the 16 unselected activities removed the traces near the sheet without changing the fitted zoom (8.859), selected geometry (1,207 points) or sheet position. The original comparison included unrelated routes. Keep the current camera behavior.

![The full library and only the selected activities at the same fitted zoom](map-fit-selection.jpg)

The [native gallery](../../ios/ActivityMap/ActivityMapTests/Gallery/ScreenshotGalleryTests.swift) now collapses and restores the portrait results sheet, waits for each frame to settle and checks the final camera against the fitted camera. It requires at least 16 points between the lowest selected point and the restored sheet. The measured gap was 98.8 points at 402 × 874 in both light and dark appearance and 42.4 points at 375 × 667 with accessibility extra-large text. Landscape and iPad use the side-panel containment check. These simulator checks cover the compact and medium positions. A fully expanded sheet can intentionally cover the map.

To repeat the phone checks, substitute a local simulator name and a fresh run name.

```sh
bash scripts/ios-gallery.sh map-review --simulator 'ActivityMap Local' \
  --scene map-results,map-detail --variant phone,phone-dark,small-large-text,phone-landscape
```

The right-hand image is a separate diagnostic run using a temporary copy of the curated library filtered to the four IDs in the map-results scenario. The command above uses the full curated library.

![Lunch Ride after Show on map, with Back, Fit and Clear](matched-map-detail.jpg)

Show on map highlights Lunch Ride. Back sits on the left, separate from Fit and Clear on the right. iOS shows “1 of 1” and web shows “1 selected”. A single item cannot distinguish position from group size. Repeat with the second of four activities and one hidden result.

![Web Layers open on phone and tablet](matched-layers.jpg)

Web only. Photos and Places precede the base maps and overlays. The Places control uses a pin. Native open menus and empty layer states still need direct review.

## List detail

### Loaded elevation · A07 follow-up

![Lunch Ride with the same ten elevation samples on all four surfaces](list-detail-comparison.jpg)

The [original capture](matched-list-detail.jpg) showed an authentication error in the temporary web fixture. The updated comparison uses the [List browser test](../../scripts/verify-list-inspection.mjs) and [native gallery](../../ios/ActivityMap/ActivityMapTests/Gallery/ScreenshotGalleryTests.swift). Both encode the same ten [synthetic distance and altitude samples](../../shared/gallery-scenarios.json). The web test requires the loaded slider before capture and separately exercises Try again after a simulated server error. Native decodes the in-memory summary and checks every sample before presenting the activity.

All four charts show the same early dip, the peak at 14.9 km and the descent to 426 m at 24.9 km. The sampled peak of 805 m is separate from the activity's recorded maximum of 819 m. The samples test rendering and do not establish the accuracy of recorded totals. Lunch Ride shows 24.9 km, 1 h 6 min moving and 506 m gained everywhere.

At 820 px web replaces the table with detail and retains filters. iPad keeps the inspected row beside the detail panel. The wider web chart makes the slope appear shallower. Preserve the native layout and use the axis values for comparisons. Web also shows Places pending. Place matching remains outside this test.

### No route

![Lunch Swim with unavailable elevation and retained activity metrics](list-no-route-comparison.jpg)

Lunch Swim has no GPS geometry. The earlier native capture omitted the summary loader, which left an initial placeholder on screen. The corrected native fixture loads a current record with no samples through the real cache. The browser fixture returns a missing summary. Both now omit the empty chart after confirmation. Web keeps space for loading and retry, and checks that Show on map is disabled. An unavailable elevation profile alone does not establish that a GPS route is absent.

All four layouts retain 1.2 km, 31 minutes moving and a pace of 2:42 per 100 m. On web the pace reserves its measured text width and moves to a separate row when all three metrics cannot fit. The browser test checks that the value and its unit fit on one line at 402 and 820 px.

To repeat these comparisons with local simulator names and fresh run names, use the dedicated browser test and the curated native gallery.

```sh
pnpm test:browser list
bash scripts/ios-gallery.sh details-phone --simulator 'ActivityMap Local' --scene list-detail,list-no-route --variant phone,small-large-text
bash scripts/ios-gallery.sh details-tablet --simulator 'iPad Pro 11-inch (M5)' --scene list-detail,list-no-route --variant tablet
```

## Stats

![Dashboard for the week starting 7 December](matched-stats.jpg)

All four show zero distance this week and this month. Phones stack the two tiles and tablets pair them. Both tablet views show 238 km year to date. The wider web filter panel leaves room for one annual tile per row while iPad pairs the annual tiles.

![Training volume expanded by week with distance selected](matched-stats-expanded.jpg)

The 12 weeks from 21 September through 12 December 2026 total **58 km** everywhere. The selected week of 7 December has zero activities. Preserve the native period arrows and the web text labels. Repeat with a populated week, switch metrics and open an activity to test return state. These captures establish the displayed distance and dates only.

## Evidence and limits

- Used the [curated library](../../ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json) and [scenario IDs](../../shared/gallery-scenarios.json) in light appearance with default text and metric units. Library SHA-256 was `4e111e55d17cc53769e5a38fb08c3d50e9d9109be8c208a60c7c4f0e26d0b396`.
- Ran [the native gallery](../../scripts/ios-gallery.sh) on iPhone 17 Pro and iPad Pro 11-inch (M5) simulators on iOS 27.2. Used the phone variant from the iPhone run and tablet variant from the iPad run. These are hosted SwiftUI views with an offline basemap.
- The original Chromium comparison used fresh touch contexts in Europe/Zurich, a local test account, no live sync and a plain map. A temporary development fixture wrote the normalized DTOs and completed bootstrap state to IndexedDB before initializing selection. It used the app shell and real controls. Removed the fixture after capture. The visual comparison does not exercise authentication, live tiles, sync or physical devices.
- For repeatable browser captures, the [gallery bridge](../../src/lib/gallery-fixture.ts) now seeds the canonical `LibraryOwner` scope in IndexedDB with completed bootstrap state and shared compact elevation summaries, skips live sync in [OfflineSyncProvider](../../src/components/providers/offline-sync.tsx), and renders the same offline plain basemap as native when `ACTIVITYMAP_GALLERY_LIVE_MAPS` is unset. [The web runner](../../scripts/web-gallery.mjs) launches an isolated owned Next dev server by default (`--isolated`, no `.env*` files, `/api/` and write requests blocked), targets “Fit selection”, covers `/stats/tiles` and `list-no-route`, and asserts loaded data before every screenshot. Failure and retry fixtures remain separate in [the List browser regression](../../scripts/verify-list-inspection.mjs) (`pnpm test:browser list`).

## Repeatable clean rerun · 13 December 2026 ([#638](https://github.com/wirhabenzeit/activitymap/issues/638))

The seven matched scenes (`list`, `filters`, `map-results`, `map-detail`, `list-detail`, `stats`, `stats-expanded`, plus `list-no-route`) now run cleanly on web, iPhone and iPad from the stock repository without temporary source edits, production data or external writes.

### Commands

Use local simulator names and fresh run names:

```sh
SCENES="list,filters,map-results,map-detail,list-detail,list-no-route,stats,stats-expanded"

# Web (phone 402x874 and tablet 820x1180) against an isolated owned Next dev server
bash scripts/ios-gallery.sh matched-web --web-only --scene "$SCENES" --variant phone,tablet

# iOS phone (402x874) and tablet (820x1180) on local iOS 27 simulators
bash scripts/ios-gallery.sh matched-ios-phone --simulator 'ActivityMap Local' --scene "$SCENES" --variant phone
bash scripts/ios-gallery.sh matched-ios-tablet --simulator 'iPad Pro 11-inch (M5)' --scene "$SCENES" --variant tablet

# Assemble and verify the combined web + iOS gallery index
mkdir -p /tmp/activitymap-gallery/matched-combined
cp /tmp/activitymap-gallery/matched-web/web-* /tmp/activitymap-gallery/matched-combined/
cp /tmp/activitymap-gallery/matched-ios-phone/*--phone.* /tmp/activitymap-gallery/matched-combined/
cp /tmp/activitymap-gallery/matched-ios-tablet/*--tablet.* /tmp/activitymap-gallery/matched-combined/
cp /tmp/activitymap-gallery/matched-web/run.json /tmp/activitymap-gallery/matched-combined/run.json
node scripts/verify-gallery.mjs /tmp/activitymap-gallery/matched-combined ios,web
node scripts/build-gallery-index.mjs /tmp/activitymap-gallery/matched-combined
```

### Verified environment and metadata

| Field          | Value                                                                                                                                                                                                             |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | 13 December 2026                                                                                                                                                                                                  |
| Revision       | Verified on the clean PR head commit (see issue #638 for the recorded commit SHA and `dirty: false` run metadata)                                                                                                 |
| Synthetic data | `ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json` (`4e111e55d17cc53769e5a38fb08c3d50e9d9109be8c208a60c7c4f0e26d0b396`, 20 activities) and `shared/gallery-scenarios.json` (10 elevation samples) |
| Timezone       | `Europe/Zurich`                                                                                                                                                                                                   |
| Locale & units | `de-CH` / `de_CH`, metric units (`km`, `m`)                                                                                                                                                                       |
| Appearance     | Light appearance, default text size                                                                                                                                                                               |
| Viewports      | Phone `402 × 874` (`2x`), tablet `820 × 1180` (`2x`)                                                                                                                                                              |
| iOS simulators | iPhone 17 Pro (`ActivityMap Local`, iOS 27.2) and iPad Pro 11-inch (M5) (iOS 27.2), Xcode 27.2 (`27B52`), offline map                                                                                             |
| Web runtime    | Playwright-pinned headless Chromium (`156.0.8078.4`), isolated owned Next dev server, offline map, `/api/` and writes blocked                                                                                     |
| Verification   | `verify-gallery.mjs` passed all 32 captures (8 scenes × 2 viewports × 2 platforms); zero page errors or blocked API/write calls                                                                                   |
