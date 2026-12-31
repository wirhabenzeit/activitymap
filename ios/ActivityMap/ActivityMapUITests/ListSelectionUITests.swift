import UIKit
import XCTest

/// Exercise the production List selection and merge workflow through the real automation runner.
@MainActor
final class ListSelectionUITests: XCTestCase {
    func testMergeFromListFollowsTheOriginalsUntilTheyAreDeleted() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--list-selection-ui-testing", "--merge-ui-testing", "-AppleLanguages", "(en)", "-AppleLocale", "en_CH"]
        app.launch()
        defer { app.terminate() }
        func capture(_ name: String) {
            let attachment = XCTAttachment(screenshot: app.screenshot())
            attachment.name = "Merge list \(name)"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        let menu = app.buttons.matching(NSPredicate(format: "label == %@", "More selection actions"))
        XCTAssertTrue(menu.firstMatch.waitForExistence(timeout: 15), app.debugDescription)
        capture("selection")
        try XCTUnwrap(menu.allElementsBoundByIndex.first { $0.isHittable }).tap()
        XCTAssertTrue(app.buttons["Export 2 activities as GPX (zip)"].waitForExistence(timeout: 5), app.debugDescription)
        capture("menu")
        app.buttons["Merge 2 activities…"].tap()
        let submit = app.buttons["merge-submit"]
        XCTAssertTrue(submit.waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertTrue(submit.isEnabled, app.debugDescription)
        capture("review")
        submit.tap()
        XCTAssertTrue(app.staticTexts["Merged activity created"].waitForExistence(timeout: 10), app.debugDescription)
        capture("created")
        app.swipeUp()
        XCTAssertTrue(app.staticTexts["All originals are deleted."].waitForExistence(timeout: 15), app.debugDescription)
        capture("cleaned up")
        let done = app.buttons["merge-done"]
        XCTAssertTrue(done.isHittable, app.debugDescription)
        done.tap()
        XCTAssertTrue(done.waitForNonExistence(timeout: 5), app.debugDescription)
        capture("closed")
        XCTAssertFalse(menu.firstMatch.exists, "The selection went with the originals")
    }

    /// Up and Down step in the List's own order and keep the inspected row on
    /// screen beside the activity, without changing the selection.
    func testKeyboardStepsThroughTheListBesideTheActivity() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "The List and the activity share only a wide window")
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--list-selection-ui-testing", "--list-stepping-ui-testing", "-AppleLanguages", "(en)", "-AppleLocale", "en_CH"]
        defer { XCUIDevice.shared.orientation = .portrait; app.terminate() }
        for orientation in [UIDeviceOrientation.portrait, .landscapeLeft] {
            XCUIDevice.shared.orientation = orientation
            app.launch()
            func capture(_ name: String) {
                let attachment = XCTAttachment(screenshot: app.screenshot())
                attachment.name = "List stepping \(orientation == .portrait ? "portrait" : "landscape") \(name)"
                attachment.lifetime = .keepAlways
                add(attachment)
            }
            func row(_ id: Int) -> XCUIElement { app.buttons["Details for Activity \(id)"].firstMatch }
            func waitForInspected(_ id: Int, _ step: String) {
                let title = app.staticTexts.matching(NSPredicate(format: "identifier == 'activity-detail-name' AND label == %@", "Activity \(id)")).firstMatch
                XCTAssertTrue(title.waitForExistence(timeout: 5), "\(step): \(app.debugDescription)")
            }
            XCTAssertTrue(row(24).waitForExistence(timeout: 15), app.debugDescription)
            capture("closed")
            let fullHeight = row(24).frame.height
            row(24).tap()
            waitForInspected(24, "open")
            capture("open")
            XCTAssertLessThanOrEqual(row(24).frame.height, fullHeight)
            for id in stride(from: 23, through: 4, by: -1) {
                app.typeKey(.downArrow, modifierFlags: [])
                waitForInspected(id, "down")
                XCTAssertTrue(row(id).isHittable, "Activity \(id) left the screen")
                XCTAssertTrue((row(id).value as? String ?? "").contains(". Inspected"), "\(row(id).value ?? "")")
            }
            capture("after 20 steps")
            app.typeKey(.upArrow, modifierFlags: [])
            waitForInspected(5, "up")
            XCTAssertTrue(app.staticTexts["2 selected"].exists, "Stepping changed the selection")
            let close = app.buttons["Close activity details"].firstMatch
            close.tap()
            XCTAssertTrue(close.waitForNonExistence(timeout: 5))
            XCTAssertTrue(row(5).waitForExistence(timeout: 5) && row(5).isHittable, "Closing lost the last row")
            capture("closed again")
            app.terminate()
        }
    }

    /// An activity opened from a Stats list steps through that list, and Stats
    /// itself stays where it was.
    func testKeyboardStepsThroughAStatsList() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Stats and the activity share only a wide window")
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--list-selection-ui-testing", "--list-stepping-ui-testing", "-AppleLanguages", "(en)", "-AppleLocale", "en_CH"]
        app.launch()
        defer { app.terminate() }
        func capture(_ name: String) {
            let attachment = XCTAttachment(screenshot: app.screenshot())
            attachment.name = "Stats stepping \(name)"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        XCTAssertTrue(app.buttons["Stats"].firstMatch.waitForExistence(timeout: 15), app.debugDescription)
        app.buttons["Stats"].firstMatch.tap()
        let tile = app.buttons["stats-expand-records"].firstMatch
        for _ in 0..<8 where !(tile.exists && tile.isHittable) { app.swipeUp() }
        capture("dashboard")
        XCTAssertTrue(tile.isHittable, app.debugDescription)
        tile.tap()
        let rows = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'stats-record-allTime-distance-'"))
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10), app.debugDescription)
        let ids = rows.allElementsBoundByIndex.compactMap { $0.identifier.split(separator: "-").last.map(String.init) }
        XCTAssertGreaterThan(ids.count, 1)
        rows.firstMatch.tap()
        func waitForInspected(_ id: String) {
            let title = app.staticTexts.matching(NSPredicate(format: "identifier == 'activity-detail-name' AND label == %@", "Activity \(id)")).firstMatch
            XCTAssertTrue(title.waitForExistence(timeout: 5), app.debugDescription)
        }
        waitForInspected(ids[0])
        let frame = rows.firstMatch.frame
        capture("open")
        for id in ids.dropFirst() {
            app.typeKey(.downArrow, modifierFlags: [])
            waitForInspected(id)
        }
        capture("last")
        XCTAssertEqual(rows.firstMatch.frame.minY, frame.minY, accuracy: 1, "Stepping moved Stats")
        app.typeKey(.upArrow, modifierFlags: [])
        waitForInspected(ids[ids.count - 2])
    }

    /// The wide Map panel rests at three heights and reaches each by dragging.
    func testMapResultsPanelRestsAtThreeHeights() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Phones keep their own sheet")
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--list-selection-ui-testing", "--list-stepping-ui-testing", "-AppleLanguages", "(en)", "-AppleLocale", "en_CH"]
        defer { XCUIDevice.shared.orientation = .portrait; app.terminate() }
        for orientation in [UIDeviceOrientation.portrait, .landscapeLeft] {
            XCUIDevice.shared.orientation = orientation
            app.launch()
            XCTAssertTrue(app.buttons["browse-destination-map"].waitForExistence(timeout: 15), app.debugDescription)
            app.buttons["browse-destination-map"].tap()
            let clear = app.buttons.matching(NSPredicate(format: "label == 'Fit selection'")).firstMatch
            XCTAssertTrue(clear.waitForExistence(timeout: 10), app.debugDescription)
            let height = app.windows.firstMatch.frame.height
            /// The header's distance from the bottom, once it stops moving.
            func resting(_ name: String) -> CGFloat {
                var last = CGFloat.nan
                for _ in 0..<20 {
                    let next = height - clear.frame.midY
                    if next == last { break }
                    last = next
                    usleep(250_000)
                }
                let attachment = XCTAttachment(screenshot: app.screenshot())
                attachment.name = "Map panel \(orientation == .portrait ? "portrait" : "landscape") \(name)"
                attachment.lifetime = .keepAlways
                add(attachment)
                return last
            }
            func drag(_ distance: CGFloat) {
                // The header beside its buttons.
                let start = clear.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: -60, dy: -8))
                start.press(forDuration: 0.1, thenDragTo: start.withOffset(CGVector(dx: 0, dy: distance)),
                            withVelocity: .slow, thenHoldForDuration: 0.3)
            }
            let medium = resting("medium")
            XCTAssertTrue((height * 0.35...height * 0.62).contains(medium), "Opened at \(medium) of \(height)")
            drag(-height * 0.4)
            let expanded = resting("expanded")
            XCTAssertGreaterThan(expanded, medium + 100)
            drag(expanded - medium)
            XCTAssertEqual(resting("medium again"), medium, accuracy: 4)
            drag(medium)
            let compact = resting("compact")
            XCTAssertLessThan(compact, 120)
            drag(compact - medium)
            XCTAssertEqual(resting("medium from compact"), medium, accuracy: 4)
            app.terminate()
        }
    }
}
