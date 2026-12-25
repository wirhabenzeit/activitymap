import UIKit
import XCTest

/// Accessibility assertions migrated from hosted SwiftUI traversal. Each test
/// owns a real automation session; missing controls are failures, never skips.
@MainActor
extension StatsUITests {
    func testCompactMetricChoicesKeepTouchTargetsAndAccessibleSelection() {
        let app = axLaunch("metric-picker")
        defer { app.terminate() }
        let distance = app.buttons["Distance"], time = app.buttons["Moving time"]
        XCTAssertTrue(distance.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertTrue(distance.isSelected)
        XCTAssertFalse(time.isSelected)
        for label in ["Distance", "Moving time", "Elevation"] {
            let choice = app.buttons[label]
            XCTAssertTrue(choice.isHittable)
            XCTAssertGreaterThanOrEqual(choice.frame.width, 44)
            XCTAssertGreaterThanOrEqual(choice.frame.height, 44)
        }
        time.tap()
        XCTAssertTrue(time.isSelected)
        XCTAssertFalse(distance.isSelected)
    }

    func testMonthExplorerListsZeroAndMissingValueActivities() {
        let app = axLaunch("month-rhythm")
        defer { app.terminate() }
        // Zero and unmeasured elevation draw no bar; the selected day still names the activity.
        let row = app.buttons["stats-month-activity-2"]
        axReveal(row, app: app)
        XCTAssertTrue(row.exists, app.debugDescription)
        XCTAssertTrue(app.buttons["stats-month-comparison"].exists || app.descendants(matching: .any)["stats-month-comparison"].exists)
    }

    func testLargeTextMonthExplorerKeepsActivitiesAndControlsReachable() {
        let app = axLaunch("month-rhythm-large-text")
        defer { app.terminate() }
        let row = app.buttons["stats-month-activity-2"]
        axReveal(row, app: app)
        XCTAssertTrue(row.exists, app.debugDescription)
        let next = app.buttons["Previous period"]
        axReveal(next, app: app)
        XCTAssertGreaterThanOrEqual(next.frame.width, 44)
        XCTAssertGreaterThanOrEqual(next.frame.height, 44)
    }

    func testYearExplorerReadsSelectedMonthAndFollowsMetric() {
        let app = axLaunch("year-rhythm")
        defer { app.terminate() }
        let heading = app.staticTexts["Oct 2026 · 20 km · 1 activity"]
        XCTAssertTrue(heading.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.descendants(matching: .any)["stats-year-comparison"].exists)
        app.buttons["Moving time"].tap()
        XCTAssertTrue(app.staticTexts["Oct 2026 · 3.0 h · 1 activity"].waitForExistence(timeout: 10), app.debugDescription)
    }

    func testPhoneHeadersKeepFiltersAndRestoreSettings() throws { try axHeaders("standard") }
    func testLandscapeHeadersKeepFiltersAndRestoreSettings() throws { try axHeaders("landscape") }
    func testLargeTextHeadersKeepFiltersAndRestoreSettings() throws { try axHeaders("large-text") }

    func testFocusedEmptyHistoryIsCompletedRatherThanCalculating() {
        let app = axLaunch("empty-history")
        defer { app.terminate() }
        let detail = app.scrollViews["stats-detail-weeklyVolume"]
        XCTAssertTrue(detail.waitForExistence(timeout: 15), app.debugDescription)
        app.buttons["Remove fixture history"].tap()
        XCTAssertTrue(detail.staticTexts["No activity history"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertFalse(detail.staticTexts["Calculating…"].exists)
    }

    func testActivityInspectionExposesRealBackAndCloseControls() { axInspection("standard") }
    func testLargeTextActivityInspectionExposesRealBackAndCloseControls() { axInspection("large-text") }

    private func axInspection(_ scenario: String) {
        let app = axLaunch(scenario)
        defer { app.terminate() }
        for (title, tileID, activityPrefix) in [
            ("Records", "records", "stats-record-currentYear-distance-"),
            ("This month", "monthVsLastMonth", "stats-month-activity-"),
        ] {
            let expand = app.buttons["stats-expand-\(tileID)"]
            XCTAssertTrue(app.scrollViews["stats-dashboard"].waitForExistence(timeout: 15))
            axReveal(expand, in: app.scrollViews["stats-dashboard"], app: app)
            expand.tap()
            let detail = app.scrollViews["stats-detail-\(tileID)"]
            XCTAssertTrue(detail.waitForExistence(timeout: 10), app.debugDescription)
            let record = detail.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", activityPrefix)).firstMatch
            axReveal(record, in: detail, app: app)
            record.tap()
            let back = app.buttons["stats-activity-back"]
            let close = app.buttons["Close activity details"]
            if UIDevice.current.userInterfaceIdiom == .pad && scenario != "large-text" {
                XCTAssertTrue(close.waitForExistence(timeout: 10), app.debugDescription)
                XCTAssertEqual(close.label, "Close activity details")
                XCTAssertGreaterThanOrEqual(close.frame.width, 44)
                XCTAssertGreaterThanOrEqual(close.frame.height, 44)
                close.tap()
                XCTAssertTrue(close.waitForNonExistence(timeout: 10))
            } else {
                XCTAssertTrue(back.waitForExistence(timeout: 10), app.debugDescription)
                XCTAssertEqual(back.label, "Back to \(title)")
                XCTAssertTrue(back.isHittable)
                back.tap()
                XCTAssertTrue(back.waitForNonExistence(timeout: 10))
            }
            XCTAssertTrue(detail.isHittable)
            app.buttons["stats-detail-back"].tap()
            XCTAssertTrue(detail.waitForNonExistence(timeout: 10))
            XCTAssertTrue(app.scrollViews["stats-dashboard"].isHittable)
        }
    }

    func testCompactCalendarCellsAreSquareAndControlsAreShared() throws { try axCompactCalendar("standard") }
    func testDarkCompactCalendarCellsAreSquareAndControlsAreShared() throws { try axCompactCalendar("dark") }
    func testLargeTextCompactCalendarCellsAreSquareAndControlsAreShared() throws { try axCompactCalendar("large-text") }

    private func axCompactCalendar(_ scenario: String) throws {
        let app = axLaunch(scenario)
        defer { app.terminate() }
        let dashboard = app.scrollViews["stats-dashboard"]
        XCTAssertTrue(dashboard.waitForExistence(timeout: 15))
        axReveal(app.buttons["stats-expand-activityCalendar"], in: dashboard, app: app)
        let tile = dashboard.otherElements.matching(identifier: "stats-tile-activityCalendar").firstMatch
        let snapshot = try tile.snapshot()
        var cells: [any XCUIElementSnapshot] = []
        func visit(_ node: any XCUIElementSnapshot) {
            // iOS 27 can forward the grid's ancestor identifier to its day
            // buttons; the real semantic date/value label is retained.
            if node.elementType == .button && (node.identifier.hasPrefix("stats-calendar-day-")
                || (node.identifier == "stats-calendar-summary-grid" && node.label.contains(": "))) { cells.append(node) }
            node.children.forEach(visit)
        }
        visit(snapshot)
        XCTAssertFalse(cells.isEmpty, tile.debugDescription)
        for day in cells where !day.frame.isEmpty { XCTAssertEqual(day.frame.width, day.frame.height, accuracy: 0.5) }
        XCTAssertFalse(tile.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Last 12 months")).firstMatch.exists)
        XCTAssertFalse(tile.descendants(matching: .any)["Calendar period"].exists)
    }

    private func axHeaders(_ scenario: String) throws {
        let app = axLaunch(scenario)
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        let dashboard = app.scrollViews["stats-dashboard"]
        XCTAssertTrue(dashboard.waitForExistence(timeout: 15), app.debugDescription)
        let settings = try XCTUnwrap(app.buttons.matching(identifier: "open-settings").allElementsBoundByIndex.first(where: \.isHittable), app.debugDescription)
        let initial = settings.frame
        let expand = app.buttons["stats-expand-weeklyVolume"]
        axReveal(expand, in: app.scrollViews["stats-dashboard"], app: app)
        expand.tap()
        let detail = app.scrollViews["stats-detail-weeklyVolume"]
        XCTAssertTrue(detail.waitForExistence(timeout: 10), app.debugDescription)
        let filters = app.buttons["browse-filters"].firstMatch
        XCTAssertTrue(filters.isHittable)
        if UIDevice.current.userInterfaceIdiom == .phone { XCTAssertFalse(settings.isHittable) }
        filters.tap()
        // On Stats the sheet holds the sport scope alone (0b29ef76): one
        // switch for each sport group, with no Deselect all.
        let groups = app.switches.matching(NSPredicate(format: "identifier BEGINSWITH %@", "stats-sport-group-"))
        XCTAssertTrue(groups.firstMatch.waitForExistence(timeout: 5), app.debugDescription)
        let noSports = app.navigationBars.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "0 of ")).firstMatch
        for _ in 0..<12 where !noSports.exists {
            let selected = groups.matching(NSPredicate(format: "value == %@", "1")).firstMatch
            if selected.exists { selected.switches.firstMatch.tap() }
            else { app.collectionViews.containing(.switch, identifier: nil).firstMatch.swipeUp() }
        }
        XCTAssertTrue(noSports.exists, app.debugDescription)
        axCloseFilters(app, filters: filters, scenario: scenario)
        XCTAssertTrue(detail.staticTexts["No matching activities"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertFalse(detail.staticTexts["Calculating…"].exists)
        filters.tap()
        let reset = app.buttons["Reset Stats sport scope"]
        XCTAssertTrue(reset.waitForExistence(timeout: 5), app.debugDescription)
        reset.tap()
        axCloseFilters(app, filters: filters, scenario: scenario)
        XCTAssertTrue(detail.staticTexts["No matching activities"].waitForNonExistence(timeout: 10))
        let back = app.buttons["stats-detail-back"]
        XCTAssertTrue(back.isHittable)
        back.tap()
        XCTAssertTrue(detail.waitForNonExistence(timeout: 10))
        // The shell and the Stats root each render the header, and after Back
        // XCUITest can report both identical copies as not hittable although
        // the button takes taps: check its place and tap that point.
        func settingsInPlace() -> Bool {
            app.buttons.matching(identifier: "open-settings").allElementsBoundByIndex.contains {
                abs($0.frame.midX - initial.midX) < 1 && abs($0.frame.midY - initial.midY) < 1
            }
        }
        XCTAssertTrue(settingsInPlace(), app.debugDescription)
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: initial.midX, dy: initial.midY)).tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10))
        app.buttons["Done"].tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForNonExistence(timeout: 10))
        XCTAssertTrue(settingsInPlace(), app.debugDescription)
    }

    private func axCloseFilters(_ app: XCUIApplication, filters: XCUIElement, scenario: String) {
        if UIDevice.current.userInterfaceIdiom == .pad && scenario != "large-text" { filters.tap() }
        else { app.buttons["filters-done"].tap() }
    }

    private func axLaunch(_ scenario: String) -> XCUIApplication {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = ["--stats-ui-testing", "--stats-ui-scenario=\(scenario)",
                               "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        if scenario == "landscape" { XCUIDevice.shared.orientation = .landscapeLeft }
        return app
    }

    private func axReveal(_ element: XCUIElement, in requestedScroll: XCUIElement? = nil, app: XCUIApplication) {
        let scroll = requestedScroll ?? app.scrollViews.allElementsBoundByIndex.first(where: \.isHittable) ?? app.scrollViews.firstMatch
        var viewport = scroll.frame.intersection(app.frame)
        let bars = app.navigationBars.allElementsBoundByIndex
            + app.otherElements.matching(identifier: "browse-header").allElementsBoundByIndex
            + app.otherElements.matching(identifier: "app-toolbar").allElementsBoundByIndex
        for bar in bars where bar.isHittable && bar.frame.intersects(viewport) && bar.frame.midY < viewport.midY {
            let top = max(viewport.minY, bar.frame.maxY)
            viewport = CGRect(x: viewport.minX, y: top, width: viewport.width, height: max(0, viewport.maxY - top))
        }
        for _ in 0..<18 {
            var delta = -viewport.height * 0.6
            if element.exists {
                let frame = element.frame
                if !frame.isEmpty && viewport.insetBy(dx: -1, dy: -1).contains(frame) && element.isHittable { return }
                if !frame.isEmpty {
                    if frame.minY < viewport.minY { delta = min(viewport.height * 0.6, viewport.minY - frame.minY + 12) }
                    else { delta = -min(viewport.height * 0.6, max(24, frame.maxY - viewport.maxY + 12)) }
                }
            }
            // Tall viewports need ordinary paging to reach distant sections
            // with accessibility text. Keep precision dragging for short windows.
            if viewport.height >= 480 {
                if delta > 0 { scroll.swipeDown() } else { scroll.swipeUp() }
                continue
            }
            // A full fling can leap over a 44pt target in short landscape
            // viewports and oscillate forever. Drag only the measured gap and
            // hold at the endpoint so inertia cannot undo the reveal.
            let startY = delta < 0 ? viewport.maxY - viewport.height * 0.15 : viewport.minY + viewport.height * 0.15
            let start = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: viewport.midX, dy: startY))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: delta)),
                        withVelocity: .slow, thenHoldForDuration: 0.2)
        }
        XCTFail("Control was not reachable in \(viewport): frame=\(element.frame), hittable=\(element.isHittable), scroll=\(scroll.frame)\n\(app.debugDescription)")
    }
}
