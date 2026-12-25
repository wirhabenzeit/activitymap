import UIKit
import XCTest

/// Exercise the real native scroll and presentation hierarchy. Pure policy
/// tests cover reversal and event ordering; these journeys prove that physical
/// touches reach the shared interaction in Map and List.
@MainActor
final class ActivityContinuationUITests: XCTestCase {
    func testMapPushAndInteractiveBackRetainResultsAndSelection() async throws {
        let app = launch()
        defer { app.terminate() }
        let initial = try await state(in: app) { $0.ready }
        try await open(3, app: app)
        let detail = try await state(in: app) { $0.ready && $0.detailID == 3 }
        XCTAssertEqual(detail.navigationDepth, 2)
        XCTAssertEqual(detail.controllerID, initial.controllerID)
        XCTAssertEqual(detail.scrollID, initial.scrollID)
        let frame = rect(detail.detailFrame)
        let sheet = rect(detail.sheetFrame)
        // A floating native card's outer edge belongs to sheet gestures. Its
        // native content Back gesture starts inside the content; edge-to-edge
        // phone navigation also supports the standard screen-edge gesture.
        let inset: CGFloat = sheet.minX > app.frame.minX + 1 && sheet.width < app.frame.width - 2 ? 30 : 2
        let backStart = coordinate(app, x: frame.minX + inset, y: frame.midY)
        backStart.press(forDuration: 0.05,
                   thenDragTo: coordinate(app, x: frame.minX + frame.width * 0.2, y: frame.midY),
                   withVelocity: .slow, thenHoldForDuration: 0.4)
        let cancelled = try await state(in: app) { $0.ready }
        XCTAssertEqual(cancelled.detailID, 3, "An incomplete native Back keeps the current detail")
        XCTAssertEqual(cancelled.selection, initial.selection)
        backStart.press(forDuration: 0.05,
                   thenDragTo: coordinate(app, x: frame.minX + frame.width * 0.9, y: frame.midY),
                   withVelocity: .slow, thenHoldForDuration: 0.2)
        let returned = try await state(in: app) { $0.ready && $0.detailID == -1 }
        XCTAssertEqual(returned.navigationDepth, 1)
        XCTAssertEqual(returned.controllerID, initial.controllerID)
        XCTAssertEqual(returned.scrollID, initial.scrollID)
        XCTAssertTrue(returned.scrollAttached)
        XCTAssertEqual(returned.offset[1], initial.offset[1], accuracy: 2)
        XCTAssertEqual(returned.selection, initial.selection)
        capture(app, name: "Map native Back retains results")
    }

    func testMapBottomPullAdvancesOnceAndReturnsToTop() async throws {
        try await continuationJourney(list: false)
    }

    func testListTopPullOpensPrevious() async throws {
        // Starting on the elevation chart also proves that scrubbing and the
        // pull do not steal each other's touches.
        try await previousJourney(list: true, profile: true)
    }

    private func continuationJourney(list: Bool, expanded: Bool = true) async throws {
        let app = launch(list: list, expanded: expanded)
        defer { app.terminate() }
        let initial = try await state(in: app) { $0.ready }
        if !list { XCTAssertEqual(initial.detent, expanded ? 2 : 1) }
        let ids = list ? initial.listedIDs : initial.candidates
        let first = try XCTUnwrap(ids.first)
        let next = try XCTUnwrap(ids.dropFirst().first)
        try await open(first, app: app, list: list)
        _ = try await state(in: app) { $0.ready && $0.currentID(list: list) == first && $0.detailMaximumOffset > 100 }
        // A fast fling can bounce at the end. Its inertial overscroll must not
        // count as the deliberate pull used by the following gesture.
        detailScroll(in: app).swipeUp(velocity: .fast)
        let flung = try await state(in: app) { $0.ready }
        XCTAssertEqual(flung.currentID(list: list), first, "Momentum must never select another activity")
        let bottom = try await scrollToBottom(app, expectedID: first, list: list)
        assertNoIdleCues(in: app)
        if !list { XCTAssertEqual(bottom.detent, initial.detent, "Scrolling must keep the chosen sheet height") }
        capture(app, name: "\(list ? "List" : (expanded ? "Expanded Map" : "Medium Map")) idle bottom without cue")
        pull(app, frame: rect(bottom.detailContentFrame), distance: 45)
        let short = try await state(in: app) { $0.ready }
        XCTAssertEqual(short.currentID(list: list), first, "A small rubber-band bounce must cancel")
        assertNoIdleCues(in: app)
        pull(app, frame: rect(short.detailContentFrame), distance: 280)
        let advanced = try await state(in: app) { $0.ready && $0.currentID(list: list) == next }
        XCTAssertEqual(advanced.selection, initial.selection)
        XCTAssertEqual(advanced.detailOffset, advanced.detailTopOffset, accuracy: 2,
                       "The next activity must begin at its top")
        if !list {
            XCTAssertEqual(advanced.navigationDepth, 2, "Switching activities must replace one detail, not deepen the stack")
            XCTAssertEqual(advanced.controllerID, initial.controllerID, "Pull-to-next must keep the native Map sheet")
            XCTAssertEqual(advanced.detent, initial.detent, "Continuing must not expand the medium sheet")
            XCTAssertEqual(advanced.nativeDetent, initial.nativeDetent)
            XCTAssertEqual(rect(advanced.sheetFrame).height, rect(bottom.sheetFrame).height, accuracy: 2,
                           "Compare detail to detail: results and details may have different medium heights")
        }
        assertNoIdleCues(in: app)
        capture(app, name: "\(list ? "List" : "Map") next activity at top without cue")
        // Settling the new page must not fire another continuation.
        try await Task.sleep(for: .milliseconds(500))
        let settled = try await state(in: app) { $0.ready }
        XCTAssertEqual(settled.currentID(list: list), next)
        if list {
            // Continuing changes the inspected activity; it must not add a
            // destination for each activity to the native navigation history.
            let back = app.buttons["list-detail-back"]
            let exit = back.exists ? back : app.buttons["Close activity details"]
            XCTAssertTrue(exit.isHittable, app.debugDescription)
            exit.tap()
            let returned = try await state(in: app) { $0.ready && $0.inspectedID == -1 }
            XCTAssertEqual(returned.selection, initial.selection)
            XCTAssertTrue(app.buttons["activity-list-row-\(first)"].isHittable,
                          "One Back must return directly to the original List")
            let footerControls = app.buttons.matching(NSPredicate(format: "label == %@ AND identifier IN %@",
                "Clear selection", ["clear-selection", "list-status-bar"])).allElementsBoundByIndex
            XCTAssertTrue(footerControls.contains(where: \.isHittable), "The List selection footer must return")
            capture(app, name: "List single Back after continuation")
        }
    }

    private func previousJourney(list: Bool, profile: Bool = false) async throws {
        let app = launch(list: list, expanded: false, profile: profile)
        defer { app.terminate() }
        let initial = try await state(in: app) { $0.ready }
        let ids = list ? initial.listedIDs : initial.candidates
        let previous = try XCTUnwrap(ids.first)
        let middle = try XCTUnwrap(ids.dropFirst().first)
        try await open(middle, app: app, list: list)
        var opened = try await state(in: app) { $0.ready && $0.currentID(list: list) == middle }
        // The List detail names its place in the listed order beside the
        // step controls, as a VoiceOver element of its own (#351).
        if list { try assertListPosition(2, of: ids.count, in: app) }
        if profile {
            XCTAssertEqual(opened.profileReady, true, opened.profileSetupError ?? "Profile fixture not ready")
            let chart = try await elevationChart(in: app)
            XCTAssertEqual(chart.value as? String, "No sample selected")
            // XCTest's native held drag is synchronous. Keep a visible hold in
            // the runner recording for inspection of the active cursor, then
            // assert native release clears it without navigating or scrolling.
            scrubHorizontally(app, chart: chart)
            opened = try await state(in: app) { $0.ready && $0.currentID(list: list) == middle }
            XCTAssertEqual(opened.profileScrubbing, false, "Releasing a horizontal scrub must restore scrolling")
            XCTAssertEqual(opened.profileSelectedSampleID, -1, "Native chart selection must clear on release")
            XCTAssertEqual(chart.value as? String, "No sample selected")
            capture(app, name: "\(list ? "List" : "Medium Map") horizontal chart scrub released")
        }
        XCTAssertEqual(opened.detailOffset, opened.detailTopOffset, accuracy: 2)
        if !list { XCTAssertEqual(opened.detent, 1, "Exercise the normal Map opening height") }
        assertNoIdleCues(in: app)
        capture(app, name: "\(list ? "List" : "Medium Map") idle top\(profile ? " with real elevation chart" : "") without cue")

        let shortStart = profile ? try await elevationChart(in: app).frame.upperPlotPoint : nil
        pullDown(app, frame: rect(opened.detailContentFrame), distance: 45, startingAt: shortStart)
        let short = try await state(in: app) { $0.ready }
        XCTAssertEqual(short.currentID(list: list), middle, "A short top bounce must cancel")
        XCTAssertEqual(short.detailOffset, short.detailTopOffset, accuracy: 2)
        assertNoIdleCues(in: app)
        // Native XCTest's held drag is visible in the runner's recording. The
        // hold gives reviewable evidence of the transient ring before release.
        let longStart = profile ? try await elevationChart(in: app).frame.upperPlotPoint : nil
        pullDown(app, frame: rect(short.detailContentFrame), distance: 280, startingAt: longStart)
        let advanced = try await state(in: app) { $0.ready && $0.currentID(list: list) == previous }
        if list { try assertListPosition(1, of: ids.count, in: app) }
        XCTAssertEqual(advanced.detailOffset, advanced.detailTopOffset, accuracy: 2,
                       "The previous activity must begin at its top")
        XCTAssertEqual(advanced.selection, initial.selection)
        if profile {
            _ = try await elevationChart(in: app)
            XCTAssertEqual(advanced.profileScrubbing, false, "A vertical chart pull must not leave scrubbing active")
            XCTAssertEqual(advanced.profileSelectedSampleID, -1, "Navigation must clear the old chart selection")
        }
        if !list {
            XCTAssertEqual(advanced.controllerID, opened.controllerID)
            XCTAssertEqual(advanced.navigationDepth, 2, "Previous replaces the current detail in the native stack")
            XCTAssertEqual(advanced.detent, opened.detent)
            XCTAssertEqual(advanced.nativeDetent, opened.nativeDetent)
            XCTAssertEqual(rect(advanced.sheetFrame).height, rect(opened.sheetFrame).height, accuracy: 2)
        }
        assertNoIdleCues(in: app)
        capture(app, name: "\(list ? "List" : "Medium Map") previous activity at top without cue")
        try await Task.sleep(for: .milliseconds(500))
        let settled = try await state(in: app) { $0.ready }
        XCTAssertEqual(settled.currentID(list: list), previous, "One top pull must navigate only once")
        let boundaryStart = profile ? try await elevationChart(in: app).frame.upperPlotPoint : nil
        pullDown(app, frame: rect(settled.detailContentFrame), distance: 280, startingAt: boundaryStart)
        let boundary = try await state(in: app) { $0.ready }
        XCTAssertEqual(boundary.currentID(list: list), previous, "Top overscroll at the first activity must not wrap")
        XCTAssertEqual(boundary.selection, initial.selection)
        assertNoIdleCues(in: app)
        capture(app, name: "\(list ? "List" : "Medium Map") first activity remains first")
    }

    private func assertNoIdleCues(in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        for identifier in ["activity-continuation-cue", "activity-continuation-previous-cue"] {
            XCTAssertFalse(app.descendants(matching: .any).matching(identifier: identifier).firstMatch.exists,
                           "Continuation indicators must disappear when scrolling settles", file: file, line: line)
        }
    }

    private func launch(list: Bool = false, expanded: Bool = true, profile: Bool = false) -> XCUIApplication {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = ["--map-rotation-ui-testing", "--activity-continuation-ui-testing",
                               "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
            + (expanded ? ["--map-rotation-expanded"] : [])
            + (list ? ["--activity-continuation-list"] : [])
            + (profile ? ["--activity-continuation-profile"] : [])
        app.launch()
        return app
    }

    private func open(_ id: Int, app: XCUIApplication, list: Bool = false) async throws {
        let row = app.buttons[list ? "activity-list-row-\(id)" : "map-result-open-\(id)"]
        XCTAssertTrue(row.waitForExistence(timeout: 10), app.debugDescription)
        row.tap()
        XCTAssertTrue(detailScroll(in: app).waitForExistence(timeout: 10), app.debugDescription)
    }

    private func scrollToBottom(_ app: XCUIApplication, expectedID: Int, list: Bool) async throws -> FixtureState {
        var current = try await state(in: app) { $0.ready }
        for _ in 0..<32 {
            XCTAssertEqual(current.currentID(list: list), expectedID, "Reaching the bottom should not switch activity")
            let remaining = current.detailMaximumOffset - current.detailOffset
            if remaining <= 2 { return current }
            // Native scroll views extend underneath navigation and the List
            // footer. Begin touches in the unobscured content viewport.
            let frame = rect(current.detailContentFrame)
            // A tiny final drag is swallowed by the native pan recognizer's
            // touch slop. A 40pt nudge reaches the boundary without arming the
            // continuation's 80pt *rubber-banded* overscroll threshold.
            pull(app, frame: frame, distance: min(max(40, CGFloat(remaining) + 12), frame.height * 0.5))
            current = try await state(in: app) { $0.ready }
        }
        capture(app, name: "Detail bottom unreachable")
        XCTFail("Could not reach the detail bottom: \(current.detailOffset) / \(current.detailMaximumOffset)")
        return current
    }

    private func pull(_ app: XCUIApplication, frame: CGRect, distance: CGFloat) {
        let viewport = frame.intersection(app.frame)
        // Start comfortably inside the visible scroll content, clear of the
        // sheet's rounded bottom and the home-indicator gesture region. A pan
        // keeps its native scroll ownership when the finger leaves the pane;
        // clamping travel to a medium sheet would prevent a full bottom pull.
        let startY = viewport.minY + viewport.height * 0.75
        let start = coordinate(app, x: viewport.midX, y: startY)
        let endY = max(app.frame.minY + 80, startY - distance)
        start.press(forDuration: 0.05,
                    thenDragTo: coordinate(app, x: viewport.midX, y: endY),
                    withVelocity: .slow, thenHoldForDuration: 0.6)
    }

    private func pullDown(_ app: XCUIApplication, frame: CGRect, distance: CGFloat, startingAt: CGPoint? = nil) {
        let viewport = frame.intersection(app.frame)
        // Start in scrolling content rather than the pinned title or grabber.
        // Preserve native pan ownership if the finger leaves a short pane.
        let start = startingAt ?? CGPoint(x: viewport.midX, y: viewport.minY + viewport.height * 0.1)
        let endY = min(app.frame.maxY - 40, start.y + distance)
        coordinate(app, x: start.x, y: start.y).press(forDuration: 0.05,
                    thenDragTo: coordinate(app, x: start.x, y: endY),
                    withVelocity: .slow, thenHoldForDuration: 0.6)
    }

    private func scrubHorizontally(_ app: XCUIApplication, chart: XCUIElement) {
        let frame = chart.frame.intersection(app.frame)
        let y = frame.minY + min(20, frame.height * 0.15)
        coordinate(app, x: frame.minX + frame.width * 0.25, y: y).press(forDuration: 0.05,
                    thenDragTo: coordinate(app, x: frame.minX + frame.width * 0.75, y: y),
                    withVelocity: .slow, thenHoldForDuration: 1)
    }

    private func elevationChart(in app: XCUIApplication) async throws -> XCUIElement {
        // This label is emitted by the actual Swift Charts plot only. The
        // unavailable/loading placeholder has a different accessibility label.
        let charts = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Elevation profile,"))
        let deadline = Date().addingTimeInterval(10)
        repeat {
            if let chart = charts.allElementsBoundByIndex.first(where: \.isHittable) { return chart }
            try await Task.sleep(for: .milliseconds(100))
        } while Date() < deadline
        XCTFail("A loaded elevation plot must be visible: \(app.debugDescription)")
        throw NSError(domain: "ActivityContinuationUITests", code: 2)
    }

    private func assertListPosition(_ position: Int, of count: Int, in app: XCUIApplication,
                                    file: StaticString = #filePath, line: UInt = #line) throws {
        let expected = NSPredicate(format: "identifier == %@ AND label == %@", "activity-position", "\(position) of \(count)")
        let label = app.staticTexts.matching(expected).firstMatch
        XCTAssertTrue(label.waitForExistence(timeout: 5), "Missing List position \(position) of \(count): \(app.debugDescription)",
                      file: file, line: line)
        XCTAssertTrue(label.isHittable, "The List position must be visible", file: file, line: line)
    }

    private func detailScroll(in app: XCUIApplication) -> XCUIElement {
        let marked = app.scrollViews["activity-detail-scroll"]
        if marked.exists { return marked }
        // SwiftUI may propagate the sheet/pane identifier to a contained scroll.
        return app.scrollViews.matching(NSPredicate(format: "identifier IN %@",
            ["map-results-panel", "list-activity-panel"])).allElementsBoundByIndex.first(where: \.isHittable)
            ?? marked
    }

    private func coordinate(_ app: XCUIApplication, x: CGFloat, y: CGFloat) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x - app.frame.minX, dy: y - app.frame.minY))
    }
    private func rect(_ numbers: [Double]) -> CGRect {
        CGRect(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3])
    }

    private struct FixtureState: Decodable {
        let ready: Bool
        let selectedTab: String
        let detent: Int
        let nativeDetent: String
        let profileReady: Bool?
        let profileSetupError: String?
        let detailStatusStyles: [Int]?
        let profileScrubbing: Bool?
        let profileSelectedSampleID: Int?
        let selection: [Int]
        let candidates: [Int]
        let listedIDs: [Int]
        let detailID: Int
        let inspectedID: Int
        let controllerID: String
        let scrollID: String
        let scrollAttached: Bool
        let offset: [Double]
        let sheetFrame: [Double]
        let detailFrame: [Double]
        let detailContentFrame: [Double]
        let detailInertiaTravel: Double?
        let detailInertiaSamples: Int?
        let detailOffset: Double
        let detailMaximumOffset: Double
        let detailTopOffset: Double
        let navigationDepth: Int
        func currentID(list: Bool) -> Int { list ? inspectedID : detailID }
    }

    private func state(in app: XCUIApplication, timeout: TimeInterval = 15,
                       matching condition: (FixtureState) -> Bool) async throws -> FixtureState {
        let deadline = Date().addingTimeInterval(timeout)
        let probe = app.staticTexts["map-rotation-fixture-state"]
        var latest = "Missing native fixture probe"
        repeat {
            if probe.exists, let value = probe.value as? String {
                latest = value
                let state = try JSONDecoder().decode(FixtureState.self, from: Data(value.utf8))
                if condition(state) { return state }
            }
            try await Task.sleep(for: .milliseconds(100))
        } while Date() < deadline
        XCTFail("Continuation did not reach the expected state: \(latest)\n\(app.debugDescription)")
        throw NSError(domain: "ActivityContinuationUITests", code: 1)
    }

    private func capture(_ app: XCUIApplication, name: String) {
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = name
        image.lifetime = .keepAlways
        add(image)
        let probe = app.staticTexts["map-rotation-fixture-state"]
        let diagnostic = XCTAttachment(string: probe.value as? String ?? "Missing state")
        diagnostic.name = "\(name) scroll state"
        diagnostic.lifetime = .keepAlways
        add(diagnostic)
    }
}

private extension CGRect {
    // Leave enough screen below the touch for a deliberate downward
    // pull while still hitting the actual plot, not its readout or padding.
    var upperPlotPoint: CGPoint { CGPoint(x: midX, y: minY + min(20, height * 0.15)) }
}
