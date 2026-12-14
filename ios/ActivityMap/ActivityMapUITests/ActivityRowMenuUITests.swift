import UIKit
import XCTest

/// The iOS 27 app host exposes no SwiftUI accessibility nodes, so the row menu
/// runs through the real automation runner instead: physical long presses open
/// the production context menu, Edit opens the actual form and Export GPX
/// presents the native share sheet. Fixture telemetry reads the real export
/// file and store state while UIKit hides background accessibility in modals.
@MainActor
final class ActivityRowMenuUITests: XCTestCase {
    private var diagnosticsURL: URL?

    func testMapRowMenuEditsAndSharesWithoutChangingFocus() async throws {
        try await journey(surface: "map", combining: false)
        try await journey(surface: "map", combining: true)
    }

    func testListRowMenuEditsAndSharesWithoutChangingFocus() async throws {
        try await journey(surface: "list", combining: false)
        try await journey(surface: "list", combining: true)
    }

    private func journey(surface: String, combining: Bool) async throws {
        continueAfterFailure = false
        let overMap = surface == "map"
        let app = launch(surface: surface, combining: combining)
        defer { app.terminate() }
        let row = overMap ? app.buttons["map-result-open-1"] : listRow(1, in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 20), app.debugDescription)
        // The row for activity 1 is outside the active route. Both surfaces must
        // keep activity 2 active and the [1, 2] selection while its menu is used.
        let initial = try await state(in: app, what: "initial \(surface) combine \(combining)") {
            $0.selection == [1, 2] && $0.activeID == 2 && $0.inspectedID == -1 && $0.detailID == -1
                && !$0.pendingMapRequest && $0.selectedTab == (overMap ? "map" : "list")
                && (!overMap || ($0.resultsPresented && $0.detent == 1))
        }
        assertFocusedActivity(2, not: 1, overMap: overMap, in: app)

        // Long press opens the production menu. Show on map belongs to List
        // only; Details is never a row-menu command.
        try await openMenu(for: row, in: app, overMap: overMap)
        let edit = menuItem("Edit", in: app)
        XCTAssertTrue(edit.isEnabled)
        let export = menuItem("Export GPX", in: app)
        XCTAssertTrue(export.exists && export.isEnabled, app.debugDescription)
        XCTAssertEqual(menuItem("Show on map", in: app).exists, !overMap)
        XCTAssertFalse(menuItem("Details", in: app).exists)
        capture(app, "\(surface.capitalized) row menu, Combine \(combining ? "on" : "off")")
        dismissMenu(app, above: row)
        XCTAssertTrue(edit.waitForNonExistence(timeout: 5), app.debugDescription)
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertTrue(row.isHittable, app.debugDescription)
        try await assertUnchanged(initial, in: app, what: "menu dismissal \(surface) combine \(combining)")
        assertFocusedActivity(2, not: 1, overMap: overMap, in: app)

        // Edit must open the pressed row, not the active route, and change
        // neither focus nor selection.
        try await openMenu(for: row, in: app, overMap: overMap)
        XCTAssertTrue(edit.exists, app.debugDescription)
        edit.tap()
        let name = app.textFields["activity-edit-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertEqual(name.value as? String, "Activity 1",
                       "Edit must open the pressed row, even when another route is active")
        try await assertUnchanged(initial, in: app, what: "edit open \(surface) combine \(combining)")
        capture(app, "\(surface.capitalized) row Edit, Combine \(combining ? "on" : "off")")
        let cancel = app.buttons["activity-edit-cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 5), app.debugDescription)
        cancel.tap()
        XCTAssertTrue(name.waitForNonExistence(timeout: 10), app.debugDescription)
        try await Task.sleep(for: .milliseconds(500))
        try await assertUnchanged(initial, in: app, what: "edit cancel \(surface) combine \(combining)")
        XCTAssertTrue(row.waitForExistence(timeout: 5) && row.isHittable, app.debugDescription)
        assertFocusedActivity(2, not: 1, overMap: overMap, in: app)

        // Export the pressed row through the real native share presenter and
        // verify the written GPX before dismissing it.
        try await openMenu(for: row, in: app, overMap: overMap)
        let share = menuItem("Export GPX", in: app)
        XCTAssertTrue(share.exists, app.debugDescription)
        share.tap()
        let presented = try await state(in: app, timeout: 20, what: "GPX share \(surface) combine \(combining)") {
            $0.sharePresented && $0.exports == 1 && $0.hasActivity1GPX
        }
        XCTAssertTrue(presented.hasActivity1GPX, "The shared file must be the pressed row's GPX")
        XCTAssertEqual(presented.exports, 1)
        capture(app, "\(surface.capitalized) native GPX share, Combine \(combining ? "on" : "off")")
        dismissShare(app)
        _ = try await state(in: app, timeout: 20, what: "GPX dismissal \(surface) combine \(combining)") {
            !$0.sharePresented && $0.exports == 0
        }
        try await assertUnchanged(initial, in: app, what: "GPX dismissal \(surface) combine \(combining)")
        assertFocusedActivity(2, not: 1, overMap: overMap, in: app)

        // A normal List row tap still inspects without changing map focus.
        if !overMap {
            let details = listRow(1, in: app)
            XCTAssertTrue(details.waitForExistence(timeout: 5), app.debugDescription)
            details.tap()
            _ = try await state(in: app, what: "List inspection") { $0.inspectedID == 1 }
            let inspected = try await state(in: app, what: "List inspection retained") {
                $0.inspectedID == 1 && $0.activeID == 2 && $0.selection == [1, 2]
            }
            XCTAssertEqual(inspected.selection, [1, 2])
            XCTAssertEqual(inspected.activeID, 2, "A normal List row tap must still inspect without changing map focus")
            let back = app.buttons["Back to activities"]
            XCTAssertTrue(back.waitForExistence(timeout: 10), app.debugDescription)
            back.tap()
            _ = try await state(in: app, what: "List inspection closed") { $0.inspectedID == -1 }
            try await assertUnchanged(initial, in: app, what: "List inspection return")
        }
    }

    private func assertFocusedActivity(_ active: Int, not other: Int, overMap: Bool,
                                       in app: XCUIApplication,
                                       file: StaticString = #filePath, line: UInt = #line) {
        if overMap {
            let toggle = app.buttons["map-result-activate-\(active)"]
            XCTAssertTrue(toggle.exists, app.debugDescription, file: file, line: line)
            XCTAssertTrue(toggle.isSelected, "Activity \(active) must stay the active route: \(toggle.debugDescription)",
                          file: file, line: line)
            XCTAssertTrue(toggle.label.hasPrefix("Deactivate: Activity \(active)"), toggle.label, file: file, line: line)
            XCTAssertFalse(app.buttons["map-result-activate-\(other)"].isSelected,
                           "The menu target must not become the active route", file: file, line: line)
        } else {
            let value = listRow(active, in: app).value as? String ?? ""
            XCTAssertTrue(value.contains("Active on map"),
                          "Activity \(active) must stay the active route: \(value)", file: file, line: line)
            let otherValue = listRow(other, in: app).value as? String ?? ""
            XCTAssertFalse(otherValue.contains("Active on map"),
                           "The menu target must not become the active route", file: file, line: line)
        }
    }

    /// A combined List row propagates its identifier to the selection button,
    /// so select the details target by its complete label.
    private func listRow(_ id: Int, in app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(identifier: "activity-list-row-\(id)")
            .matching(NSPredicate(format: "label == %@", "Details for Activity \(id)")).firstMatch
    }

    /// Every hosted assertion about untouched focus, selection and presentation
    /// is preserved here. The probe reads the production store and picker.
    private func assertUnchanged(_ expected: Diagnostics, in app: XCUIApplication,
                                 what: String) async throws {
        _ = try await state(in: app, what: what) {
            $0.selection == expected.selection && $0.activeID == expected.activeID
                && $0.inspectedID == expected.inspectedID && $0.detailID == expected.detailID
                && $0.detent == expected.detent && $0.selectedTab == expected.selectedTab
                && $0.resultsPresented == expected.resultsPresented
                && $0.pendingMapRequest == false
        }
    }

    private func launch(surface: String, combining: Bool) -> XCUIApplication {
        let url = URL(fileURLWithPath: "/tmp/activitymap-row-menu-\(UUID().uuidString).json")
        diagnosticsURL = url
        let app = XCUIApplication()
        app.launchArguments = ["--row-menu-ui-testing", "--row-menu-surface=\(surface)",
                               "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
            + (combining ? ["--row-menu-combine"] : [])
        app.launchEnvironment["ACTIVITYMAP_ROW_MENU_DIAGNOSTICS_PATH"] = url.path
        app.launch()
        return app
    }

    private func menuItem(_ label: String, in app: XCUIApplication) -> XCUIElement {
        // Labels keep menu commands distinct from detail actions, whose labels
        // begin with the same words ("Edit activity", "Export GPX, Route only").
        app.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    /// XCUI occasionally delivers a fresh row's long press as its primary tap
    /// on this runtime. The menu is still required: close the resulting detail
    /// and retry a bounded number of times, then fail with the real tree.
    private func openMenu(for row: XCUIElement, in app: XCUIApplication, overMap: Bool) async throws {
        let edit = menuItem("Edit", in: app)
        for _ in 0..<3 {
            XCTAssertTrue(row.waitForExistence(timeout: 10), app.debugDescription)
            XCTAssertTrue(row.isHittable, app.debugDescription)
            row.press(forDuration: 1.2)
            if edit.waitForExistence(timeout: 4) { return }
            let back = app.buttons[overMap ? "Back to selected activities" : "Back to activities"].firstMatch
            if back.exists && back.isHittable {
                back.tap()
                _ = back.waitForNonExistence(timeout: 5)
                let recovered = try await state(in: app, what: "recovered stray detail") {
                    $0.detailID == -1 && $0.inspectedID == -1
                }
                if overMap, recovered.activeID != 2 {
                    // Opening a Map detail also activates its route. Restore the
                    // fixture's active route before retrying the menu.
                    let toggle = app.buttons["map-result-activate-2"]
                    XCTAssertTrue(toggle.waitForExistence(timeout: 5), app.debugDescription)
                    toggle.tap()
                    _ = try await state(in: app, what: "restore active route") { $0.activeID == 2 }
                }
            }
            try await Task.sleep(for: .milliseconds(600))
        }
        XCTFail("The \(overMap ? "Map" : "List") row context menu did not open: \(app.debugDescription)")
        throw NSError(domain: "ActivityRowMenuUITests", code: 2)
    }

    private func dismissMenu(_ app: XCUIApplication, above row: XCUIElement) {
        // Dismiss in the sheet/List header. A tap on the map would also reach
        // the production picker and open a detail after the menu closes.
        let y = max(app.frame.minY + 8, row.frame.minY - 30)
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 4, dy: y)).tap()
    }

    private func dismissShare(_ app: XCUIApplication) {
        let close = app.buttons.matching(NSPredicate(format: "label IN %@", ["Close", "Cancel"])).firstMatch
        if close.waitForExistence(timeout: 5) { close.tap() }
        else { app.swipeDown() }
    }

    private func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private struct Diagnostics: Decodable {
        let selection: [Int]
        let activeID: Int
        let inspectedID: Int
        let detailID: Int
        let detent: Int
        let selectedTab: String
        let resultsPresented: Bool
        let pendingMapRequest: Bool
        let exports: Int
        let hasActivity1GPX: Bool
        let sharePresented: Bool
    }

    private func state(in app: XCUIApplication, timeout: TimeInterval = 20, what: String,
                       matching condition: (Diagnostics) -> Bool) async throws -> Diagnostics {
        let deadline = Date().addingTimeInterval(timeout)
        var latest = "Fixture diagnostic not available"
        repeat {
            if let diagnosticsURL, let data = try? Data(contentsOf: diagnosticsURL),
               let decoded = try? JSONDecoder().decode(Diagnostics.self, from: data) {
                latest = String(decoding: data, as: UTF8.self)
                if condition(decoded) { return decoded }
            }
            try await Task.sleep(for: .milliseconds(100))
        } while Date() < deadline
        XCTFail("Row menu state did not settle for \(what): \(latest)")
        throw NSError(domain: "ActivityRowMenuUITests", code: 1)
    }
}
