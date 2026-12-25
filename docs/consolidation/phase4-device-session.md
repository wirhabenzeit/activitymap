# Phase 4 device session · checklist and recording template

Prepared 24 December 2026 for [#636](https://github.com/wirhabenzeit/activitymap/issues/636). Nothing below has been run yet.

Four open issues need the same setup: a named iPhone and iPad, a Release build and a large account. This checklist covers them in one sitting, so the setup is done once. Each part names the issue that receives its results.

| Part | Covers                                                   | Results go to                                                        | Time   |
| ---- | -------------------------------------------------------- | -------------------------------------------------------------------- | ------ |
| A    | Device acceptance: location, map, account, offline       | [#590](https://github.com/wirhabenzeit/activitymap/issues/590)       | 30 min |
| B    | Accessibility: VoiceOver, text size, motion, contrast    | [#387](https://github.com/wirhabenzeit/activitymap/issues/387)       | 45 min |
| C    | Performance: launch, sync, scrolling, memory and storage | [#229](https://github.com/wirhabenzeit/activitymap/issues/229), #230 | 45 min |
| D    | One real edit, save and Strava round trip                | [#227](https://github.com/wirhabenzeit/activitymap/issues/227)       | 5 min  |

Parts A and D run on one device. Parts B and C need both the iPhone and the iPad for the steps marked **both**.

## Before starting

Record these once. Every result below refers to them.

| Field                                    | iPhone | iPad |
| ---------------------------------------- | ------ | ---- |
| Model and iOS version                    |        |      |
| App version and build, and its commit    |        |      |
| Build configuration (must be Release)    |        |      |
| Account library size (activities/photos) |        |      |
| Offline map regions downloaded           |        |      |

- Use the TestFlight build, or a Release build installed from Xcode. A Debug build invalidates Part C.
- Use the account with the largest library. Part C is written for about 5,000 activities; record the real number.
- For Part C, connect the device to the Mac and open Instruments before launching the app.
- Part A step 7 deletes an account. Use a second Strava account for it, not the main one.

## Recording a result

One line per step: **pass**, **fail** or **not run**, and for a failure what was expected and what happened. A screen recording is enough evidence for Parts A, B and D; Part C needs the numbers.

## Part A · Device acceptance (#590)

1. **Location prompt, allow.** Fresh install, open Map, tap Locate me, allow. The map centres on the current position.
2. **Location prompt, deny.** Reinstall, deny. The app explains how to enable location and offers Settings; returning from Settings with access granted works without restarting.
3. **Follow and heading (#681).** With location allowed, enable follow, walk a few metres and turn. The position and heading update; panning the map ends follow.
4. **Compass.** Rotate the map. A compact compass appears; tapping it resets the bearing (#392).
5. **3D.** Enable the 3D map in a mountainous area. Terrain loads (#393) and the route stays on the surface.
6. **Sign out and in.** Sign out, then sign in with Strava. The library returns and no data from the previous session shows in between.
7. **Delete account and data.** On the second account, use **Delete account and data**. Afterwards the app is signed out, and reopening it offline shows no cached library or map tiles from that account.
8. **Offline launch, cached.** Airplane mode, force-quit, reopen. The cached library opens; Map, List and Stats work; anything that needs the network says so.
9. **Offline launch, empty.** Fresh install in airplane mode. Trying to sign in gives a clear error with a way to retry; there is no blank screen or endless spinner.
10. **Revoked access.** Revoke the app's access on strava.com, then foreground the app. It asks to reconnect and does not loop or crash.

## Part B · Accessibility (#387)

Turn on VoiceOver for steps 1–6.

1. **Map, both.** Swipe through the Map tab. Every control has a name; selecting a route announces the activity and the selected count.
2. **List, both.** Swipe through rows. Each row announces name, date and metrics once; selected and inspected rows say so; the row's actions (Edit, Share, Show on map) are reachable through the Actions rotor.
3. **Combine and selection actions.** Turn Combine on, select three activities, open the selection menu. Export and Merge are announced, and a disabled Merge announces why.
4. **Filters.** Open Filters, change a sport and a date range, close. On/off states are announced; focus returns to the Filters button.
5. **Stats, both.** Open a tile, switch metric, open an activity from a period, go back twice. Focus returns to where it left each time; charts expose values without relying on colour.
6. **Yearly recap and photos.** Step through the recap and open a photo. The current page or photo and its count are announced; closing returns focus.
7. **Largest text size, both.** Turn VoiceOver off. Set the largest accessibility text size. In Map, List, Stats, Filters and Settings no label is cut off so that it cannot be read, and every action stays reachable.
8. **Reduce Motion.** Enable it. Stats focus and return, Map results and photo zoom do not animate with large movement.
9. **Contrast and dark appearance.** With Increase Contrast on, and separately in dark appearance, selected and inspected rows, route colours and disabled actions remain distinguishable.
10. **Touch targets.** Row menus, the route toggle in Map results, and the stepping arrows are comfortable to hit with a thumb. The web row-menu items are 32 px high; note whether that is a problem on the iPad in Safari.
11. **Web with VoiceOver on the Mac (optional).** In Safari, repeat steps 2 and 4 on the web app. The web row menu opens with VO-Shift-M.

## Part C · Performance (#229, #230)

Record the numbers; do not judge by feel. Run each timed step three times and record the median.

No budget has been accepted yet. The **Proposed budget** column is a starting point to accept, change or reject after this first run. The first two rows come from the [parity contract](../map-list-parity-contract.md); the hitch figure is Apple's threshold for a good scrolling experience; the storage figure is twice the [measured payload](phase4-performance.md) for 5,000 activities. The remaining rows have no basis yet and are left open.

| #   | Measurement                                                         | How                                                  | Proposed budget          | iPhone | iPad |
| --- | ------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------ | ------ | ---- |
| 1   | Tap to feedback for selection and filter controls (p95)             | Instruments, SwiftUI or Time Profiler                | under 100 ms             |        |      |
| 2   | Cached activity detail and elevation profile visible                | Screen recording, count frames                       | under 250 ms             |        |      |
| 3   | List scrolling, top to bottom of the full library                   | Instruments, Animation Hitches                       | under 5 ms/s hitch ratio |        |      |
| 4   | Cold launch to a usable List, cached library, online                | Screen recording, or Instruments App Launch          | open                     |        |      |
| 5   | Cold launch to a usable List, airplane mode                         | As 4                                                 | open                     |        |      |
| 6   | First sync after a fresh install: activities usable; summaries done | Stopwatch from sign-in; Settings shows import status | open                     |        |      |
| 7   | Catch-up after a week offline                                       | Foreground the app online, stopwatch                 | open                     |        |      |
| 8   | Map: select a route in a dense area; Fit selection                  | Instruments, Time Profiler                           | as 1                     |        |      |
| 9   | Stats: open a tile, and return                                      | Instruments, Animation Hitches                       | as 3                     |        |      |
| 10  | Peak and settled memory after browsing 50 details and 50 photos     | Instruments, Allocations, or Xcode memory gauge      | open                     |        |      |
| 11  | App storage after the full library and summaries are synced         | Settings › General › iPhone Storage › ActivityMap    | under 30 MB of documents |        |      |
| 12  | Storage growth after a second full sync and after 50 photos         | As 11, difference                                    | no growth from the sync  |        |      |

For #230, also record during step 6, with the device's traffic proxied or from the Xcode network gauge: total bytes received for the first sync, split into activities and summaries if the tool allows it.

## Part D · Real round trip (#227)

1. Open one of your own activities, tap Edit, change the name, save.
2. The new name shows in the app at once, and on strava.com within a minute.
3. Change it back on strava.com. After the next refresh the app shows the original name.

## After the session

- Paste each part's results into its issue, with the table from **Before starting**.
- File a separate issue for each failure; link it from #636.
- For Part C, accept or change the proposed budgets in #229. A measurement without an accepted budget is a baseline, not a pass.
