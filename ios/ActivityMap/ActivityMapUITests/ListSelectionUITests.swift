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
}
