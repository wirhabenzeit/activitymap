import UIKit
import XCTest

/// Hosted SwiftUI tests can expose an empty accessibility tree. Exercise the
/// production List and its controls through the real automation runner.
@MainActor
final class ListSelectionUITests: XCTestCase {
    func testShellControlsFollowVisibleListAcrossInspectionAndRotation() throws {
        try journey(standalone: false)
    }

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

    private func journey(standalone: Bool) throws {
        continueAfterFailure = false
        let tablet = UIDevice.current.userInterfaceIdiom == .pad
        XCUIDevice.shared.orientation = tablet ? .landscapeLeft : .portrait
        let app = XCUIApplication()
        app.launchArguments = ["--list-selection-ui-testing", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
            + (standalone ? ["--list-standalone"] : [])
        app.launch()
        defer {
            app.terminate()
            XCUIDevice.shared.orientation = .portrait
        }
        assertListControls(in: app)
        let activity = app.buttons["Details for Activity 2"]
        XCTAssertTrue(activity.waitForExistence(timeout: 10), app.debugDescription)
        activity.tap()
        let exit = app.buttons[tablet ? "Close activity details" : "Back to activities"]
        XCTAssertTrue(exit.waitForExistence(timeout: 10), app.debugDescription)
        assertControls(in: app, visible: tablet)
        if !tablet {
            // The List footer belongs to the outgoing page, including when
            // an interactive Back is cancelled and then completed.
            let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
                .withOffset(CGVector(dx: 2, dy: 0))
            edge.press(forDuration: 0.05,
                       thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)),
                       withVelocity: .slow, thenHoldForDuration: 0.4)
            XCTAssertTrue(exit.exists && exit.isHittable, "A cancelled Back must keep the detail open")
            assertControls(in: app, visible: false)
            edge.press(forDuration: 0.05,
                       thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)),
                       withVelocity: .slow, thenHoldForDuration: 0.2)
            XCTAssertTrue(exit.waitForNonExistence(timeout: 10), app.debugDescription)
            assertListControls(in: app)
            activity.tap()
            XCTAssertTrue(exit.waitForExistence(timeout: 10), app.debugDescription)
            assertControls(in: app, visible: false)
        }
        if !tablet && !standalone {
            XCUIDevice.shared.orientation = .landscapeLeft
            XCTAssertTrue(exit.waitForExistence(timeout: 10), app.debugDescription)
            assertControls(in: app, visible: false)
        }
        let detailCapture = XCTAttachment(screenshot: app.screenshot())
        detailCapture.name = standalone ? "Standalone List detail" : "List detail"
        detailCapture.lifetime = .keepAlways
        add(detailCapture)
        exit.tap()
        XCTAssertTrue(exit.waitForNonExistence(timeout: 10), app.debugDescription)
        assertListControls(in: app)
        if !tablet && !standalone {
            XCUIDevice.shared.orientation = .portrait
            assertListControls(in: app)
        }
    }

    private func assertListControls(in app: XCUIApplication,
                                    file: StaticString = #filePath, line: UInt = #line) {
        assertControls(in: app, visible: true, file: file, line: line)
        let combineValue = listControl(in: app, label: "Combine selections", identifier: "combine-selection").value as? String ?? ""
        XCTAssertTrue(combineValue == "On" || combineValue.hasPrefix("On, "),
                      "Combine mode must remain On: \(combineValue)", file: file, line: line)
        let count = app.staticTexts.matching(NSPredicate(format: "label == %@ AND identifier != %@",
                                                        "2 selected", "map-results-panel")).firstMatch
        XCTAssertTrue(count.waitForExistence(timeout: 10), app.debugDescription,
                      file: file, line: line)
        for id in [2, 4] {
            XCTAssertTrue(app.buttons["Deselect Activity \(id)"].exists,
                          "Returning from inspection preserves selected activity \(id)", file: file, line: line)
        }
    }

    private func assertControls(in app: XCUIApplication, visible: Bool,
                                file: StaticString = #filePath, line: UInt = #line) {
        for (label, identifier) in [("Combine selections", "combine-selection"),
                                    ("Share selected activities", "share-selection"),
                                    ("More selection actions", "selection-actions"),
                                    ("Clear selection", "clear-selection")] {
            let control = listControl(in: app, label: label, identifier: identifier)
            if visible {
                XCTAssertTrue(control.waitForExistence(timeout: 10), app.debugDescription, file: file, line: line)
                XCTAssertTrue(control.isHittable, "List control must remain reachable: \(label)\n\(app.debugDescription)", file: file, line: line)
            } else {
                XCTAssertTrue(control.waitForNonExistence(timeout: 10),
                              "Full-page details must not show global selection controls: \(label)\n\(app.debugDescription)",
                              file: file, line: line)
            }
        }
    }
    private func listControl(in app: XCUIApplication, label: String, identifier: String) -> XCUIElement {
        // Map remains mounted across tabs and can expose similarly labelled
        // controls. The footer also propagates its container ID to children.
        app.buttons.matching(NSPredicate(format: "label == %@ AND (identifier == %@ OR identifier == %@)",
                                         label, identifier, "list-status-bar")).firstMatch
    }

}
