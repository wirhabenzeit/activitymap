# Phase 4 matched journeys

14 December 2026 · [64d0f067](https://github.com/wirhabenzeit/activitymap/tree/64d0f067) · [#636](https://github.com/wirhabenzeit/activitymap/issues/636) · [#196](https://github.com/wirhabenzeit/activitymap/issues/196) · [#351](https://github.com/wirhabenzeit/activitymap/issues/351) · [#356](https://github.com/wirhabenzeit/activitymap/issues/356)

**Updated 25 December 2026** at [19db31e6](https://github.com/wirhabenzeit/activitymap/tree/19db31e6): matched [photo](#photos) and [offline](#offline) scenes, and the List position on iOS. The earlier sections are the 14 December pass and were not recaptured, except the List stepping image.

This pass extends the [seven matched scenes](matched.md) with the journeys Phase 4 prioritises: multi-route Map inspection, List stepping, populated Stats drilldown and return, header search and filters, single-activity sharing and display settings. The same 20 synthetic activities were captured at 402 × 874 and 820 × 1180 on web, iPhone and iPad.

The gallery now records the journey transition, not only the seeded end state. Web uses the production controls; native uses the production model transitions because the gallery host cannot synthesise taps in the shell's transient header search. The differences below are therefore observations about presentation and state, not claims that a control is missing.

## Evidence

| Field            | Value                                                                                                                                                                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capture revision | `64d0f067` (`64d0f0676e0ee81e0e5e926e55b345345794dc54`), clean tree (`dirty: false` in the combined run)                                                                                                                          |
| Synthetic data   | [curated library](../../ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json) `4e111e55d17cc53769e5a38fb08c3d50e9d9109be8c208a60c7c4f0e26d0b396`, 20 activities; [shared scenes](../../shared/gallery-scenarios.json) |
| Capture time     | 14 December 2026, Europe/Zurich, `de_CH`, metric units, light appearance, default text                                                                                                                                            |
| Viewports        | Phone 402 × 874 (`2x`), tablet 820 × 1180 (`2x`)                                                                                                                                                                                  |
| iOS              | Xcode 27.2 (`27B52`), iOS 27.2 simulators created only for this run: `Phase4 iPhone 1797247346`, `Phase4 iPad 1797247346`; offline basemap                                                                                        |
| Web              | Playwright-pinned headless Chromium `160.0.8195.19`, isolated owned Next dev server, `/api/` and writes blocked, offline basemap                                                                                                  |
| Verification     | [`combine-gallery.mjs`](../../scripts/combine-gallery.mjs) verified all 58 captures (14 web scenes × 2 viewports, 15 native scenes × 2 variants) with matching revision, fixture and reporting day                                |

The photo, offline and List stepping captures come from a second run:

| Field            | Value                                                                                                                                                                                                                                                                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capture revision | `19db31e6` (`19db31e6ec8c23eb091cf578f5266a3595cb16e4`), clean tree (`dirty: false` in the combined run)                                                                                                                                                                                                                                       |
| Synthetic data   | The same curated library `4e111e55…`; three [generated photos](../../shared/gallery-photos) drawn by [`generate-gallery-photos.mjs`](../../scripts/generate-gallery-photos.mjs), and the `complete-with-no-gps-and-empty-streams` [import status](../../shared/ingestion-status-fixtures.v1.json) as the last status seen before going offline |
| Capture time     | 25 December 2026; otherwise as above                                                                                                                                                                                                                                                                                                           |
| iOS              | Xcode 27.3 (`27C47`), iOS 27.3 simulators: `Gaps iPhone` (iPhone 17 Pro, created for this run and deleted afterwards) and the existing `iPad Pro 11-inch (M5)`; iOS 27.2 is no longer installed                                                                                                                                                |
| Web              | Playwright-pinned headless Chromium `160.0.8195.19`, as above; `/api/` and writes stay blocked, and the browser context is set offline for the offline scenes                                                                                                                                                                                  |
| Verification     | `combine-gallery.mjs` verified all 20 captures (5 scenes × 2 web viewports and 2 native variants)                                                                                                                                                                                                                                              |

The combined gallery index and run metadata are at `/Volumes/Samsung T7/DevMac/t3-worktrees/activitymap/phase4-gallery/phase4-main-64d0f067/index.html`. The second run's index is at `/Volumes/Samsung T7/DevMac/t3-worktrees/activitymap/phase4-gallery/gaps-work/final/index.html`. The screenshots below are the durable, self-contained evidence.

## Map · multi-route selection and stepping

![Second of four selected routes on web, iPhone, web tablet and iPad](phase4-map-second.jpg)

All four surfaces keep four selected routes and open **Evening Ride**, the second route, with the same 25.7 km, 52 min moving and 410 m gained. The ten synthetic elevation samples produce the same early dip, the two ridges and the final 520 m sample.

- **Position in the header.** Fixed on 24 December 2026: web now reads “2 of 4” while a detail is open, like iOS, counted in the visible sorted and filtered order that Previous and Next step through. From 640 px the group count stays underneath (“4 selected”); narrower headers keep it in the tooltip and for assistive technology, and all six controls share one row at 402 px. The capture above predates the change and still shows “4 selected”. `pnpm test:browser mapPace` checks the label at every step, including a filtered selection.
- **Panel placement.** Web uses a bottom results panel at both widths. iPad uses a trailing side panel; the iPhone sheet occupies about half the screen.
- **White band in the web capture.** Resolved on 24 December 2026 as a capture artefact. Headless Chromium composites in software by default; on that path the opaque sticky detail heading cuts a hole in the WebGL map canvas at the wrong offset, and the page background shows through. It appeared at 402 px too, partly behind the panel. Chromium 160 with GPU compositing and Google Chrome 159 draw the same page without it, so the product is unchanged. The web gallery now launches Chromium with GPU compositing over SwiftShader. The capture above predates the fix. A browser with GPU compositing disabled was not tested outside the harness.
- The gallery verifies Back retains the four-route selection and that reopening the second route still exposes both stepping directions. It does not measure a physical touch target or VoiceOver order.

## List · inspection and stepping

![List after Next from Lunch Ride to Evening Ride](phase4-list-step.jpg)

The journey opens Lunch Ride, presses Next and lands on Evening Ride with the same metrics and elevation profile everywhere.

- **Position label.** Web shows `2/20` beside “Back to activities”. iOS now shows “2 of 20”: beside the arrows in the iPhone navigation bar, and under them in the iPad inspector, where a label beside them squeezed the date onto a third line. Both count over the sorted, filtered list that the arrows step through. iOS uses the catalogue message `activity.position`; web keeps its own `2/20` in the List. The wording differs, the number does not.
- **Web tablet is a push.** At 820 px the web table is replaced by the detail and the filters remain. iPad keeps the list beside the inspector. This is the accepted adaptive model, but it makes 820 px web and iPad feel different rather than “the same app with more room”.
- **iPad inspector rows are not compact.** With the inspector open, iPad rows retain name, date and all three default metrics. The compact inspector-open row layout requested by [#356](https://github.com/wirhabenzeit/activitymap/issues/356) was not observed. The inspected row is clearly blue and remains visible.
- Native stepping uses the same `ActivityDetailSequence` and `inspect` path as the Next action, but the gallery does not synthesise the button tap. Close and reopen are asserted at model level; keyboard focus return remains covered by the browser List regression, not this gallery.

## Stats · populated drilldown and return

![Lunch Ride opened from the populated Training volume week](phase4-stats-drilldown.jpg)

Pinning the reporting day to 23 September 2026 makes the fixture populated: **58 km this week**, **155 km this month**, **187 km over 12 weeks** and **238 km year to date**. All four surfaces agree.

The drilldown opens Lunch Ride from the week of 21 September (58 km, 3 activities) and shows the same detail values.

- **iPad keeps the focus view beside the inspector.** The Training volume chart and activity rows stay visible on the left. Web tablet replaces the focus area with the activity detail and keeps the filters sidebar. Web phone and iPhone push a full-page detail.
- **Back label.** Web shows “Back to Training volume”. iOS shows only the back arrow and the activity title.
- **Return state differs.** Web returns to the focus view with the originating Lunch Ride row outlined and scrolled into view. The native gallery returns to the top of the same focus view without a row outline. Native inspection was set programmatically, so scroll position and keyboard focus were not exercised; [#356](https://github.com/wirhabenzeit/activitymap/issues/356) and [#351](https://github.com/wirhabenzeit/activitymap/issues/351) still own that check.
- Expanded tile state is retained in both clients. No activity was selected by inspection, so the Map selection and List selection stay independent.

## Search and filters

![Search for “ride” converted to a filter](phase4-filters.jpg)

Web runs the real header search: type “ride”, see the List narrow, press Return to make it the text filter, then open Filters. Native seeds the same text filter in the gallery. Both show **5 of 20 activities**, one active filter and the same five matching rows in the same order.

- **Phone placement.** The web Filters drawer covers most of the table. The iPhone sheet keeps the matching rows visible above it.
- **Tablet controls differ.** Web uses a filter sidebar with checkbox groups and numeric inputs. iPad uses sport cards, local-date range and measurement sliders. The accepted adaptive presentation is preserved; this pass does not propose changing it.
- **Native header search is not captured.** The shell owns transient search state, so the gallery cannot open it without adding a product seam. The filter/search result state is matched, but the native search field and result panel remain unverified here.

## Sharing

![Single-activity link configuration](phase4-share.jpg)

Both clients show one activity, a seven-day expiry, “Show start and finish” off, the same included fields and the same excluded heart rate, power, calories, social information, descriptions and photos. No link was created.

- Web presents a content-width modal over the activity detail; native presents a full-screen form. Tablet web keeps the form compact and centred, while iPad uses the full sheet.
- Native uses a fixture sharing service so the form is shown signed in while all network writes remain blocked. Link creation, expiry, revocation and hidden selection are not exercised; those remain under [#196](https://github.com/wirhabenzeit/activitymap/issues/196).

## Settings

![Display preferences](phase4-settings-display.jpg)

Display values agree: Light, Metric, System date format. Web opens the signed-in Settings dialog on its Display tab. The native gallery opens the signed-out Settings sheet, scrolled to Display and About.

- The native signed-out sheet keeps the Connect Strava and account sections above Display. A signed-in native Settings capture is not available in the gallery fixture, so account and sync sections are not matched here.
- Both captures verified their display controls before the screenshot. Changing a preference and observing propagation was not part of this pass.

## Photos

![Lunch Ride with its three photos](phase4-photos-detail.jpg)

Lunch Ride has three synthetic photos: a lake, a ridge and an upright trail. They are flat-colour drawings written by a script, not photographs. Both clients receive the same three photo rows from the shared manifest and the same PNG bytes from the repository.

- **Seeding.** Web commits the rows through the same sync page the library uses, and the capture script answers the three `gallery-photos.invalid` URLs with the files. Native decodes the rows through the sync DTO, hands them to the store, and gives the production image cache a byte source that knows only those URLs. Both render with the production detail section; no product code changed for this.
- **Section title and count.** Web titles the section “Activity photos” with a count of 3. iOS titles it “Photos” and shows no count.
- **Placement.** On web the photos follow the summary and elevation and come before the statistics groups on phone, as on iOS. Thumbnails are square on both; the upright trail is cropped to a square on both.
- **The Social group still reads “Photos 0”** on both clients. That number is the activity's own `total_photo_count` from the curated library, which this pass did not change.
- **Web tablet replaces the table with the detail**, as in the List scenes; iPad keeps the list beside the inspector.

![Photo viewer on the second of three photos](phase4-photo-viewer.jpg)

The viewer is open on the second photo, with the caption “Ridge above the valley, just before the descent” and “2 of 3” on all four surfaces. Web opened the first thumbnail and pressed “Next photo”. Native opened the production viewer directly on the second photo, because the gallery host cannot tap.

- **Controls.** Web puts previous, the count and next in a footer row and the caption under them. iOS puts previous and next at the left and right edges of the photo, and the caption above the count in one rounded panel at the bottom.
- **Title.** Web shows the activity name as plain text at the top left. iOS shows it in a pill.
- **Backdrop.** Web letterboxes on black and keeps a margin beside the photo; iOS letterboxes on a dark grey and runs the photo to both edges.
- **Scope.** Web presents the viewer as a full-window dialog over the detail. Native presents it as a full-screen cover; the capture hosts the viewer alone, so the transition from the detail and the return to the tapped thumbnail are not shown.
- Zoom, swipe between photos, swipe to dismiss, a failed image and the third (uncaptioned) photo were not captured. The caption-less layout is the subject of the native test that fails on `main` and is fixed in [#700](https://github.com/wirhabenzeit/activitymap/pull/700).

## Offline

![Settings while offline with a saved library](phase4-offline-status.jpg)

Both clients are offline with the 20 saved activities and a saved import status. Neither needed a product seam.

- **How each reaches the state.** Web loads Settings online so that it holds a last-known import status, then the browser context goes offline; the dialog reads `navigator.onLine`. Native starts with a saved sign-in whose session check fails with the transport error `APIClient` raises without a connection, and a sync source that is unreachable; `SyncController` then reports `offline` over its saved library. Web is therefore “went offline while open” and native is “launched offline”.
- **Shared wording.** Both show “Offline. Sync will resume when you’re back online.” and “Offline. Last known status · …” under the import status. On web the second line is below the fold of the dialog at both widths, so the capture does not show it; the run waits for the text before the screenshot.
- **Actions.** Web disables “Sync now” and “Check Strava for missing activities” while offline. iOS draws both as enabled; “Sync now” is enabled in the model (`canRefresh`), the import check was judged from the capture only.
- **Session.** iOS adds a “Couldn’t verify your session” block with “ActivityMap couldn’t be reached. Check your connection and try again.” and a Retry button. Web shows nothing about the session in the Sync tab.
- **Labels and dates.** Web says “Last web sync” and formats the time as `22.09.2026, 14:00`. iOS says “Last device sync” and `22 Sep 2026 at 14:00`: the native sheet formats with the simulator's locale, not the gallery's `de_CH`.
- **`status.browsing.offlineBrowsingSavedActivities` is not shown by either client.** On iOS `BrowsingPresentation` produces “Offline. Browsing saved activities.” for exactly this state, and the capture run asserts that, but the only view that renders it (`BrowsingSyncDetails`) is built in tests only. Web never references the message. The same holds for `status.browsing.offlineLastKnown` outside Settings. Map, List and Stats carry no offline indicator on either platform, so Settings is the only place a person can see that the app is offline.

![Lunch Ride opened offline with its saved elevation profile](phase4-offline-detail.jpg)

Lunch Ride is opened from the List while offline. All four surfaces draw the saved ten-sample profile and the same metrics, and none shows an error or an offline note. The capture is visually the same as the online detail; that is the observation.

- Web goes offline before the row is opened, and the run fails on any alert in the detail. Native asserts that the summary loader is offline and that the profile came from the device's store.
- **Not captured:** an activity opened offline without a saved profile, reconnecting, the retry after a failed sync, a first launch offline with no saved library, and the web sync provider's own offline handling (gallery mode does not start live sync). Offline lifecycle remains with [#227](https://github.com/wirhabenzeit/activitymap/issues/227).

## Commands

The exact pass used a clean checkout at `64d0f067` and one simulator at a time:

```sh
export ACTIVITYMAP_GALLERY_ROOT="/Volumes/Samsung T7/DevMac/t3-worktrees/activitymap/phase4-gallery"
SCENES="map-results,map-second,list,list-step,list-detail,list-no-route,filters,stats,stats-expanded,stats-populated,stats-drilldown,stats-return,settings,settings-display,share"

bash scripts/ios-gallery.sh phase4-main-64d0f067-web --web-only --scene "$SCENES" --variant phone,tablet

bash scripts/ios-gallery.sh phase4-main-64d0f067-phone \
  --simulator "Phase4 iPhone 1797247346" --scene "$SCENES" --variant phone
# Shut down the phone before booting the iPad.
bash scripts/ios-gallery.sh phase4-main-64d0f067-tablet \
  --simulator "Phase4 iPad 1797247346" --scene "$SCENES" --variant tablet

node scripts/combine-gallery.mjs "$ACTIVITYMAP_GALLERY_ROOT/phase4-main-64d0f067" \
  "$ACTIVITYMAP_GALLERY_ROOT/phase4-main-64d0f067-web" \
  "$ACTIVITYMAP_GALLERY_ROOT/phase4-main-64d0f067-phone" \
  "$ACTIVITYMAP_GALLERY_ROOT/phase4-main-64d0f067-tablet"
```

The two simulators were created for this run and deleted afterwards:

```sh
xcrun simctl create "Phase4 iPhone 1797247346" \
  com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro com.apple.CoreSimulator.SimRuntime.iOS-27-2
xcrun simctl create "Phase4 iPad 1797247346" \
  com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M5-12GB com.apple.CoreSimulator.SimRuntime.iOS-27-2
```

The photo, offline and List stepping scenes were captured the same way at `19db31e6`, with `SCENES="photos-detail,photo-viewer,offline-status,offline-detail,list-step"`, the run prefix `final`, `--simulator "Gaps iPhone"` and `--simulator "iPad Pro 11-inch (M5)"`. `node scripts/generate-gallery-photos.mjs` rewrites the three photos and `--check` compares the committed files with what it draws.

The reusable wrapper [`phase4-gallery.sh`](../../scripts/phase4-gallery.sh) runs the full scene set, including the four new scenes; set `PHASE4_IPHONE` and `PHASE4_IPAD` to local simulator names. It is a convenience wrapper, not a simulator lifecycle manager.

`pnpm test:quality-harness` passed with the new scene IDs and day assertions in [`gallery.test.mjs`](../../scripts/gallery.test.mjs). The capture run itself verified the fixture hash, revision, reporting day, panel row count, elevation samples and the return-to-focus assertions before writing each image.

## Limits

- Simulator and headless-browser evidence only. No physical device, production account, live Strava data, live basemap or live sync.
- Light appearance, default text and metric units only. Dark appearance, enlarged text, landscape, keyboard order, VoiceOver and touch-target acceptance remain with [#387](https://github.com/wirhabenzeit/activitymap/issues/387) and [#590](https://github.com/wirhabenzeit/activitymap/issues/590).
- The native gallery drives production state transitions but not arbitrary taps. The web journey drives real controls. Differences caused by the fixture, such as the Stats return scroll position, are called out above.
- The List position on iOS is checked by a rendered test (the label is read from the snapshot, on phone and tablet) and by the List continuation UI test (the element VoiceOver reads). It was not listened to with VoiceOver.
- The white band in the 820 px web Map capture came from software compositing in the capture browser, not from the product. The gallery runner now avoids it; the composite above was not recaptured because the native half needs the simulators.
