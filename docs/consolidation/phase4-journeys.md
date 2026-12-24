# Phase 4 matched journeys

14 December 2026 · [64d0f067](https://github.com/wirhabenzeit/activitymap/tree/64d0f067) · [#636](https://github.com/wirhabenzeit/activitymap/issues/636) · [#196](https://github.com/wirhabenzeit/activitymap/issues/196) · [#351](https://github.com/wirhabenzeit/activitymap/issues/351) · [#356](https://github.com/wirhabenzeit/activitymap/issues/356)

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

The combined gallery index and run metadata are at `/Volumes/Samsung T7/DevMac/t3-worktrees/activitymap/phase4-gallery/phase4-main-64d0f067/index.html`. The screenshots below are the durable, self-contained evidence.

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

- **Position label.** Web shows `2/20` with “Back to activities”. iPhone shows only the previous/next arrows; no position label is visible. This is a small cross-platform navigation difference under [#351](https://github.com/wirhabenzeit/activitymap/issues/351).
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

## Photos and offline states

These are explicit gaps, not silent passes.

- **Photos.** The curated library reports `photos_state: refresh_required` and has no image bytes. The web gallery bridge does not seed photos and native has no synthetic image server. The production photo viewer is covered by [`verify-photo-viewer.mjs`](../../scripts/verify-photo-viewer.mjs) on web and by native viewer tests, but there is no matched gallery comparison. This remains open for [#196](https://github.com/wirhabenzeit/activitymap/issues/196).
- **Offline.** Both gallery runs use the offline basemap and a local synced fixture, which establishes the visual map fallback but not the app's offline/reconnect/retry presentation. Offline lifecycle remains with [#227](https://github.com/wirhabenzeit/activitymap/issues/227); this pass does not claim it.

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

The reusable wrapper [`phase4-gallery.sh`](../../scripts/phase4-gallery.sh) runs the same scene set; set `PHASE4_IPHONE` and `PHASE4_IPAD` to local simulator names. It is a convenience wrapper, not a simulator lifecycle manager.

`pnpm test:quality-harness` passed with the new scene IDs and day assertions in [`gallery.test.mjs`](../../scripts/gallery.test.mjs). The capture run itself verified the fixture hash, revision, reporting day, panel row count, elevation samples and the return-to-focus assertions before writing each image.

## Limits

- Simulator and headless-browser evidence only. No physical device, production account, live Strava data, live basemap or live sync.
- Light appearance, default text and metric units only. Dark appearance, enlarged text, landscape, keyboard order, VoiceOver and touch-target acceptance remain with [#387](https://github.com/wirhabenzeit/activitymap/issues/387) and [#590](https://github.com/wirhabenzeit/activitymap/issues/590).
- The native gallery drives production state transitions but not arbitrary taps. The web journey drives real controls. Differences caused by the fixture, such as the Stats return scroll position, are called out above.
- The white band in the 820 px web Map capture came from software compositing in the capture browser, not from the product. The gallery runner now avoids it; the composite above was not recaptured because the native half needs the simulators.
