import UIKit
import XCTest

/// Real production-shell regressions for compact/focused Stats presentation
/// and competing native Back versus calendar scroll gestures.
@MainActor
final class StatsUITests: XCTestCase {
    func testCalendarRetainsIntentionalContentAndNativeEdgeBack() throws {
        continueAfterFailure = false
        let app = launch()
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for edge in [false, true] {
            let detail = openCalendar(app)
            let history = calendarHistory(app)
            reveal(history, in: detail, app: app)
            let viewport = detail.frame.intersection(app.frame)
            // Content Back begins in the date/summary area above the timeline;
            // edge Back deliberately begins at the navigation column's edge,
            // including iPad's persistent filter rail beside that column.
            let y = edge ? history.frame.midY : max(viewport.minY + 80, history.frame.minY - 18)
            let startX = edge ? viewport.minX + 2 : viewport.minX + viewport.width * 0.24
            let start = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: startX, dy: y))
            let end = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: viewport.maxX - 20, dy: y))
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.3)
            XCTAssertTrue(detail.waitForNonExistence(timeout: 10),
                          "Intentional \(edge ? "edge" : "content") Back must return to the dashboard\n\(app.debugDescription)")
            XCTAssertTrue(app.scrollViews["stats-dashboard"].isHittable)
        }
        capture("Stats dashboard after intentional Back")
    }

    private func launch() -> XCUIApplication {
        XCUIDevice.shared.orientation = UIDevice.current.userInterfaceIdiom == .pad ? .landscapeLeft : .portrait
        let app = XCUIApplication()
        app.launchArguments = ["--stats-ui-testing", "--stats-ui-scenario=standard",
                               "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        return app
    }

    private func openCalendar(_ app: XCUIApplication) -> XCUIElement {
        let dashboard = app.scrollViews["stats-dashboard"]
        XCTAssertTrue(dashboard.waitForExistence(timeout: 15), app.debugDescription)
        let expand = app.buttons["Expand Activity calendar"]
        reveal(expand, in: dashboard, app: app)
        expand.tap()
        let detail = app.scrollViews["stats-detail-activityCalendar"]
        XCTAssertTrue(detail.waitForExistence(timeout: 10), app.debugDescription)
        return detail
    }

    private func calendarHistory(_ app: XCUIApplication) -> XCUIElement {
        // SwiftUI forwards the tile's ancestor identifier to nested scrollers
        // on iOS 27. The actual calendar's semantic name remains stable.
        app.scrollViews.matching(NSPredicate(format: "label == %@", "Activity calendar history")).firstMatch
    }

    private func reveal(_ element: XCUIElement, in scroll: XCUIElement, app: XCUIApplication, fixedControl: Bool = false) {
        let viewport = scrollViewport(in: scroll, app: app).insetBy(dx: -1, dy: -1)
        for _ in 0..<18 {
            if element.exists {
                let frame = element.frame
                // Offscreen lazy cells can throw when queried for hittability.
                // Establish a real visible frame before asking for a hit point.
                if !frame.isEmpty, (viewport.contains(frame) || fixedControl),
                   element.isHittable { return }
                if !frame.isEmpty, frame.minY < viewport.minY { scroll.swipeDown(); continue }
            }
            scroll.swipeUp()
        }
        XCTFail("Stats content was not reachable in visible viewport \(viewport): \(app.debugDescription)")
    }

    private func scrollViewport(in scroll: XCUIElement, app: XCUIApplication) -> CGRect {
        var viewport = scroll.frame.intersection(app.frame)
        // SwiftUI's scroll AX frame includes the area behind stationary chrome.
        // A control hidden there needs a downward swipe, even if its y is positive.
        let topBars = app.navigationBars.allElementsBoundByIndex
            + app.otherElements.matching(NSPredicate(format: "identifier IN %@", ["app-toolbar", "browse-header"])).allElementsBoundByIndex
        for bar in topBars where bar.isHittable {
            let frame = bar.frame
            if frame.intersects(viewport), frame.midY < viewport.midY {
                let top = max(viewport.minY, frame.maxY)
                viewport = CGRect(x: viewport.minX, y: top, width: viewport.width,
                                  height: max(0, viewport.maxY - top))
            }
        }
        for bar in app.tabBars.allElementsBoundByIndex where bar.isHittable {
            let frame = bar.frame
            if frame.intersects(viewport), frame.midY > viewport.midY {
                viewport.size.height = max(0, min(viewport.maxY, frame.minY) - viewport.minY)
            }
        }
        // Only explicitly identified fixed controls may bypass these bounds;
        // a scrolled content button underneath the header is still occluded.
        return viewport
    }

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
