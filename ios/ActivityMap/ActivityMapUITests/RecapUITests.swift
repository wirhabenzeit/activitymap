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
        let opening = card("opening", app), totals = card("totals", app), rhythm = card("rhythm", app), sports = card("sports", app)
        XCTAssertTrue(opening.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertFalse(app.buttons["recap-previous"].isEnabled)

        // A right-hand tap goes on, a left-hand tap goes back.
        point(app, 0.8, 0.5).tap()
        XCTAssertTrue(totals.waitForExistence(timeout: 3), "A tap on the right shows the next card")
        // Inside the story on iPad too, where it is centred.
        point(app, 0.3, 0.5).tap()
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
        XCTAssertTrue(sports.waitForExistence(timeout: 16), "Stepping from a paused card plays the next one")
        for id in Self.cards.drop(while: { $0 != "sports" }).dropFirst() {
            app.buttons["recap-next"].tap()
            XCTAssertTrue(card(id, app).waitForExistence(timeout: 3), id)
        }
        XCTAssertFalse(app.buttons["recap-next"].isEnabled, "The last card is the end")
        app.buttons["recap-replay"].tap()
        XCTAssertTrue(opening.waitForExistence(timeout: 3), "Replay starts over")

        drag(app, from: (0.5, 0.35), to: (0.5, 0.85))
        XCTAssertTrue(opening.waitForNonExistence(timeout: 5), "Pulling down closes the recap")
        XCTAssertTrue(app.scrollViews["stats-dashboard"].isHittable, "Closing returns to the dashboard")
    }

    func testStandoutOpensItsActivityAndReturns() throws {
        continueAfterFailure = false
        let app = openRecap()
        defer { app.terminate() }
        XCTAssertTrue(card("opening", app).waitForExistence(timeout: 15), app.debugDescription)
        step(app, to: "standouts")
        let standouts = card("standouts", app), row = app.buttons.matching(identifier: "recap-standout").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 1)

        row.press(forDuration: 1)
        XCTAssertTrue(standouts.exists, "Holding on an activity only pauses")
        XCTAssertFalse(app.buttons["recap-activity-close"].exists)

        row.tap()
        let close = app.buttons["recap-activity-close"]
        XCTAssertTrue(close.waitForExistence(timeout: 5), app.debugDescription)
        // Longer than the card plays: the story waits underneath.
        Thread.sleep(forTimeInterval: 10)
        capture("Recap activity")
        close.tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: 5))
        XCTAssertTrue(standouts.exists, "Closing the activity returns to its card")
    }

    func testStandoutShowsOnTheMapWithoutTheRecap() throws {
        continueAfterFailure = false
        let app = openRecap()
        defer { app.terminate() }
        XCTAssertTrue(card("opening", app).waitForExistence(timeout: 15), app.debugDescription)
        step(app, to: "standouts")
        let row = app.buttons.matching(identifier: "recap-standout").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 1)
        row.tap()
        let map = app.buttons["activity-show-on-map"]
        XCTAssertTrue(map.waitForExistence(timeout: 5), app.debugDescription)
        for _ in 0..<4 where !map.isHittable { app.swipeUp() }
        map.tap()
        XCTAssertTrue(card("standouts", app).waitForNonExistence(timeout: 8), "The map is not covered by the recap")
        XCTAssertFalse(app.buttons["recap-activity-close"].exists)
        // Stats stays loaded behind the map.
        let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isHittable == false"), object: app.scrollViews["stats-dashboard"])
        XCTAssertEqual(XCTWaiter.wait(for: [hidden], timeout: 8), .completed, "The Map tab is shown")
        capture("Recap to map")
    }

    func testScrolledCardIsNotPulledClosed() throws {
        continueAfterFailure = false
        let app = openRecap(textSize: "UICTContentSizeCategoryAccessibilityXL")
        defer { app.terminate() }
        XCTAssertTrue(card("opening", app).waitForExistence(timeout: 15), app.debugDescription)
        step(app, to: "sports")
        let sports = card("sports", app)
        app.buttons["recap-pause"].tap()
        drag(app, from: (0.5, 0.75), to: (0.5, 0.35))
        Thread.sleep(forTimeInterval: 1.5)
        capture("Recap scrolled")
        drag(app, from: (0.5, 0.35), to: (0.5, 0.85))
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertTrue(sports.exists, "Pulling down scrolls back to the top first")
        drag(app, from: (0.5, 0.35), to: (0.5, 0.85))
        XCTAssertTrue(sports.waitForNonExistence(timeout: 5), "Pulling down at the top closes the recap")
    }

    func testRecapOpensWhenTheFilterMatchesNothing() throws {
        continueAfterFailure = false
        let app = openRecap("recap-empty-filter")
        defer { app.terminate() }
        XCTAssertTrue(card("opening", app).waitForExistence(timeout: 15), app.debugDescription)
        app.buttons["recap-next"].tap()
        XCTAssertTrue(card("totals", app).waitForExistence(timeout: 3))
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

    func testCardsKeepTheirControlsInLandscape() throws { try checkCards("recap-card", .landscapeLeft) }
    func testCardsKeepTheirControlsInLargeText() throws { try checkCards("recap-card-large-text", .portrait) }

    private func checkCards(_ scenario: String, _ orientation: UIDeviceOrientation) throws {
        continueAfterFailure = false
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = XCUIApplication()
        app.launchArguments = ["--stats-ui-testing", "--stats-ui-scenario=\(scenario)"]
        XCUIDevice.shared.orientation = orientation
        app.launch()
        defer { app.terminate() }
        XCTAssertTrue(card("opening", app).waitForExistence(timeout: 15), app.debugDescription)
        for id in Self.cards {
            if id != "opening" { app.buttons["recap-next"].tap() }
            XCTAssertTrue(card(id, app).waitForExistence(timeout: 3), id)
            // Long enough for the last thing on each card to appear.
            Thread.sleep(forTimeInterval: ["rhythm": 6, "standouts": 4, "peak": 4][id] ?? 3)
            // The checks below must not race the story to the next card.
            if id != Self.cards.last { app.buttons["recap-pause"].tap() }
            XCTAssertTrue(card(id, app).exists, id)
            capture("\(scenario) \(id)")
            for control in ["recap-previous", "recap-next", "recap-close", "recap-year"] {
                XCTAssertTrue(app.frame.contains(app.buttons[control].frame), "\(control) stays on screen: \(scenario) \(id)")
            }
        }
    }

    private static let cards = ["opening", "totals", "rhythm", "sports", "peak", "standouts", "places", "summary"]
    private func step(_ app: XCUIApplication, to target: String) {
        for id in Self.cards.dropFirst() {
            app.buttons["recap-next"].tap()
            XCTAssertTrue(card(id, app).waitForExistence(timeout: 3), id)
            if id == target { return }
        }
    }
    private func openRecap(_ scenario: String = "recap", textSize: String? = nil) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--stats-ui-testing", "--stats-ui-scenario=\(scenario)"]
        // The recap is presented on its own, so it takes the system's size, not the fixture's.
        if let textSize { app.launchArguments += ["-UIPreferredContentSizeCategoryName", textSize] }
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
