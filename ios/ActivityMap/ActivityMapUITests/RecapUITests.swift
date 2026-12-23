import UIKit
import XCTest

/// The recap's story controls in the production shell: real touches, because
/// tap, hold, swipe and the pull to close all share one finger.
@MainActor
final class RecapUITests: XCTestCase {
    func testStoryRespondsToTouch() throws {
        continueAfterFailure = false
        let app = openRecap()
        defer { app.terminate() }
        let opening = card("opening", app), totals = card("totals", app), rhythm = card("rhythm", app)
        XCTAssertTrue(opening.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertFalse(app.buttons["recap-previous"].isEnabled)

        // A right-hand tap goes on, a left-hand tap goes back.
        point(app, 0.8, 0.5).tap()
        XCTAssertTrue(totals.waitForExistence(timeout: 3), "A tap on the right shows the next card")
        point(app, 0.1, 0.5).tap()
        XCTAssertTrue(opening.waitForExistence(timeout: 3), "A tap on the left shows the previous card")

        // Longer than the opening card plays: only a held card is still there.
        point(app, 0.5, 0.5).press(forDuration: 10)
        XCTAssertTrue(opening.exists, "Holding pauses, and letting go does not step")

        drag(app, from: (0.8, 0.5), to: (0.2, 0.5))
        XCTAssertTrue(totals.waitForExistence(timeout: 3), "A swipe shows the next card")
        drag(app, from: (0.2, 0.5), to: (0.8, 0.5))
        XCTAssertTrue(opening.waitForExistence(timeout: 3), "A swipe back shows the previous card")

        app.buttons["recap-next"].tap()
        XCTAssertTrue(totals.waitForExistence(timeout: 3))
        app.buttons["recap-pause"].tap()
        capture("Recap totals")
        app.buttons["recap-next"].tap()
        XCTAssertTrue(rhythm.waitForExistence(timeout: 3))
        XCTAssertFalse(app.buttons["recap-next"].isEnabled, "The last card is the end")
        app.buttons["recap-replay"].tap()
        XCTAssertTrue(opening.waitForExistence(timeout: 3), "Replay starts over")

        drag(app, from: (0.5, 0.35), to: (0.5, 0.85))
        XCTAssertTrue(opening.waitForNonExistence(timeout: 5), "Pulling down closes the recap")
        XCTAssertTrue(app.scrollViews["stats-dashboard"].isHittable, "Closing returns to the dashboard")
    }

    func testStoryAdvancesByItselfAndCloses() throws {
        continueAfterFailure = false
        let app = openRecap()
        defer { app.terminate() }
        XCTAssertTrue(card("opening", app).waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(card("totals", app).waitForExistence(timeout: 14), "The opening card gives way to the totals")
        app.buttons["recap-close"].tap()
        XCTAssertTrue(card("totals", app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.scrollViews["stats-dashboard"].isHittable)
    }

    func testCardsKeepTheirControlsInLandscapeAndLargeText() throws {
        continueAfterFailure = false
        defer { XCUIDevice.shared.orientation = .portrait }
        for (scenario, orientation) in [("recap-card", UIDeviceOrientation.landscapeLeft), ("recap-card-large-text", .portrait)] {
            let app = XCUIApplication()
            app.launchArguments = ["--stats-ui-testing", "--stats-ui-scenario=\(scenario)"]
            XCUIDevice.shared.orientation = orientation
            app.launch()
            XCTAssertTrue(card("opening", app).waitForExistence(timeout: 15), app.debugDescription)
            for id in ["opening", "totals", "rhythm"] {
                if id != "opening" { app.buttons["recap-next"].tap() }
                XCTAssertTrue(card(id, app).waitForExistence(timeout: 3))
                // The streak is the last thing to appear.
                Thread.sleep(forTimeInterval: id == "rhythm" ? 6 : 3)
                capture("\(scenario) \(id)")
                for control in ["recap-previous", "recap-next", "recap-close", "recap-year"] {
                    XCTAssertTrue(app.frame.contains(app.buttons[control].frame), "\(control) stays on screen: \(scenario) \(id)")
                }
            }
            app.terminate()
        }
    }

    private func openRecap() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--stats-ui-testing", "--stats-ui-scenario=recap"]
        app.launch()
        let dashboard = app.scrollViews["stats-dashboard"], button = app.buttons["recap-button"]
        XCTAssertTrue(dashboard.waitForExistence(timeout: 15), app.debugDescription)
        for _ in 0..<12 where !(button.exists && button.isHittable) { dashboard.swipeUp() }
        button.tap()
        return app
    }
    private func card(_ id: String, _ app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: "recap-card-\(id)").firstMatch
    }
    private func point(_ app: XCUIApplication, _ x: Double, _ y: Double) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y))
    }
    private func drag(_ app: XCUIApplication, from: (Double, Double), to: (Double, Double)) {
        point(app, from.0, from.1).press(forDuration: 0.02, thenDragTo: point(app, to.0, to.1), withVelocity: .fast, thenHoldForDuration: 0)
    }
    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
