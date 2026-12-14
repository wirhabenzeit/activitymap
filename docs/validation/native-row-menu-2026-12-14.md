# Native row menu · hosted regression diagnosis · 14 December 2026

[#227](https://github.com/wirhabenzeit/activitymap/issues/227) tracked the
app-hosted `rowContextMenuEditsAndSharesWithoutChangingFocus` test failing on
iOS 27.2. This note records the reproduction, the actual cause, and the
replacement real-ui journeys that now own the same assertions. #387 retains the
physical VoiceOver acceptance.

## Environment

- Baseline source: `main` `38e63cdd` (the failing test method was unchanged when
  the reproduction ran).
- Xcode 27.2 (`27B52`), iOS 27.2 simulator runtime `com.apple.CoreSimulator.SimRuntime.iOS-27-2`
  (`24B8117`), iPhone 17 Pro, English (`en_US`).
- Isolated DerivedData: `/Volumes/Samsung T7/DevMac/activitymap-dd/rowmenu-4b67c901`.
- Temporary simulator `RowMenu-4b67c901` (`CFF9CCD1-4929-4559-B380-42D79B48F9FA`),
  created and deleted for this task only. No existing simulator was used.

## Reproduction

```
xcodebuild test -project ios/ActivityMap/ActivityMap.xcodeproj -scheme ActivityMap \
  -configuration Debug -destination 'platform=iOS Simulator,id=CFF9CCD1-4929-4559-B380-42D79B48F9FA' \
  -parallel-testing-enabled NO \
  -only-testing:'ActivityMapTests/RenderedRoutePickingTests/rowContextMenuEditsAndSharesWithoutChangingFocus(surface:combining:)' \
  CODE_SIGNING_ALLOWED=NO
```

All four parameter cases failed at the first lookup, before any editor or share
assertion ran: `RenderedActivityListTests.swift:37` waited for a row whose
`accessibilityCustomActions` contained `Edit`. The run reported 4 issues in 35.7
seconds. Local artifact: `output/quality/native-row-menu-2026-12-14/hosted-baseline.xcresult`
(log alongside it).

The Map-and-Combine case had a second, independent problem: it looked for the
label `Remove Activity 1 from selection`, which was replaced by
`Details for Activity 1` in `d66f9429` (#407). That case could not pass even
with a working accessibility tree.

## Cause: no accessibility client, so no labels or geometry

A temporary app-hosted diagnostic (removed before the pull request) built the
same `ListScreen` host and inspected the real window and views after layout:

| Observation                                                        | Value                        |
| ------------------------------------------------------------------ | ---------------------------- |
| Window key, visible, in the scene; host view in that window        | `true`                       |
| Views in the host                                                  | 50                           |
| Hosting view `accessibilityElementCount()`                         | 1                            |
| Views with `isAccessibilityElement == true`                        | 0                            |
| Views with a non-empty accessibility identifier                    | 0                            |
| Labels/values/custom actions on the hosting view's AX child        | none                         |
| `window.accessibilityElementCount()`                               | 0                            |
| `UIAccessibility.isVoiceOverRunning` / `isSwitchControlRunning`    | `false` / `false`            |
| Plain `UIButton` added to the host view: label, frame              | no label, `{{0, 0}, {0, 0}}` |
| After `UIAccessibility.post(.screenChanged, ...)`, any label/frame | still none                   |

A plain UIKit button lost its title-derived accessibility label and frame, so
this is not a SwiftUI-specific omission. In an app-hosted test process on iOS
27.2, UIKit/SwiftUI only synthesize accessibility labels and geometry while an
accessibility client (VoiceOver, Switch Control or XCTest's UI-automation
session) is attached. Programmatic `accessibilityElement(at:)` traversal
therefore sees only empty container views. Previous systems materialized enough
of the tree for these hosted checks; the same harness is used by the other
rendered suites, which is why they migrate interacting journeys to XCUITest.

The correct replacement is a real automation session, not a longer wait, a
private accessibility API or a skipped case. Logs and bundles:
`output/quality/native-row-menu-2026-12-14/ax-diagnostics.log` and
`ax-graph.log`.

## Replacement: `ActivityMapUITests/ActivityRowMenuUITests`

The suite launches a DEBUG-only production shell fixture with two selected
activities and activity 2 as the active route, then drives real long presses on
Map and List with Combine off and on. Its telemetry reads the actual store,
picker, export directory and native GPX share presenter while UIKit hides
background accessibility in modal presentation.

| Hosted assertion                                                              | Replacement                                                                                                                                                      |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Row exposes Edit, Export GPX and List-only Show on map; never Details         | Long press opens the menu and asserts the same command set on both surfaces and Combine modes                                                                    |
| Edit opens the pressed row while another route is active                      | Taps Edit, asserts `activity-edit-name` is `Activity 1`, then cancels                                                                                            |
| Active route, selection, inspection, tab and pending camera request unchanged | Fixture telemetry asserts `[1, 2]`, active `2`, no inspection/detail, same tab, no pending request after the menu, the editor and the share sheet                |
| Export writes the pressed row's GPX and presents a native share sheet         | Taps Export GPX, waits for the native presenter plus `Activity-1.gpx` containing `<name>Activity 1</name>`, then dismisses it and asserts temporary-file cleanup |
| Medium results detent retained on Map                                         | Asserts the detent/probe state across every step                                                                                                                 |
| List row tap still inspects without changing map focus                        | Taps the row, opens detail, goes Back, and reasserts active `2` and selection `[1, 2]`                                                                           |

The shared `ListHarness`, app code and existing lifecycle suites are unchanged;
the fixture is DEBUG-only test support, matching the existing action, photo and
selection fixtures.

### Result

Two consecutive complete runs passed on the isolated simulator, with two test
methods each covering Map/List in Combine off and on (four fresh app launches
and twelve menu invocations per run):

```
xcodebuild test -project ios/ActivityMap/ActivityMap.xcodeproj -scheme ActivityMap \
  -configuration Debug -destination 'platform=iOS Simulator,id=CFF9CCD1-4929-4559-B380-42D79B48F9FA' \
  -parallel-testing-enabled NO -only-testing:ActivityMapUITests/ActivityRowMenuUITests \
  CODE_SIGNING_ALLOWED=NO
```

| Run | List journey | Map journey | Result             |
| --- | ------------ | ----------- | ------------------ |
| 1   | 102.0 s      | 79.1 s      | 2 passed, 0 failed |
| 2   | 87.8 s       | 78.1 s      | 2 passed, 0 failed |

Each run executed the menu command check, the Edit/cancel journey with the
pressed row's name, the Export GPX journey with `Activity-1.gpx` containing
`<name>Activity 1</name>` and native share presentation, its cleanup, and the
List inspection return. Both runs recorded exactly three long presses per
journey, so the bounded retry for a missed long press was not needed.

Artifacts: `output/quality/native-row-menu-2026-12-14/row-menu-final2.xcresult`
and `row-menu-final3.xcresult` (logs alongside). The captures attached to each run
show the open menu, the prefilled edit form and the native share sheet.

## Limits

- iPhone 17 Pro simulator only; this is not a physical-device or VoiceOver
  pass. VoiceOver invoking each custom action remains #387.
- XCUITest cannot invoke an accessibility custom action directly. The long-press
  menu uses the same action closure as `.accessibilityActions`, so its labels
  and effects are covered, but not the assistive-technology gesture itself.
- The bounded PR CI profile keeps its four existing UI smoke journeys; the new
  suite is added to the full native inventory. CI was not run for this
  branch-only evidence.
