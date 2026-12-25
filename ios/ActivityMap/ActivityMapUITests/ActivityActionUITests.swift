import UIKit
import XCTest

/// The native share sheet needs the real automation runner.
@MainActor
final class ActivityActionUITests: XCTestCase {
    private var diagnosticsURL: URL?

    func testGPXSharePresentsNativelyAndCleansUpRepeatedCancellationAndDeparture() async throws {
        continueAfterFailure = false
        let app = launch()
        defer { app.terminate() }
        _ = try await state { $0.ready && $0.exports == 0 }
        let scroll = app.scrollViews["activity-actions-detail-scroll"]
        let export = app.buttons["activity-export-gpx"]
        reveal(export, in: scroll, app: app)
        for pass in 0..<2 {
            XCTAssertTrue(export.isEnabled && export.isHittable)
            export.tap()
            let presented = try await state { $0.sharePresented && $0.exports == 1 && $0.hasFile }
            if UIDevice.current.userInterfaceIdiom == .pad {
                XCTAssertTrue(presented.popoverAnchoredToRow, "The iPad native popover must use the export row as its source")
            }
            capture(app, "Native GPX share \(pass)")
            dismissShare(app)
            _ = try await state { !$0.sharePresented && $0.exports == 0 }
            XCTAssertTrue(export.isEnabled)
        }
        app.buttons["activity-actions-arm-departure"].tap()
        export.tap()
        _ = try await state { !$0.detailVisible && !$0.sharePresented && $0.exports == 0 }
        XCTAssertFalse(export.exists, "Leaving detail removes the native share and its file")
    }

    private func launch() -> XCUIApplication {
        let url = URL(fileURLWithPath: "/tmp/activitymap-actions-ui-\(UUID().uuidString).json")
        diagnosticsURL = url
        let app = XCUIApplication()
        app.launchArguments = ["--activity-actions-ui-testing",
                               "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launchEnvironment["ACTIVITYMAP_ACTION_DIAGNOSTICS_PATH"] = url.path
        app.launch()
        return app
    }

    private func reveal(_ element: XCUIElement, in scroll: XCUIElement, app: XCUIApplication) {
        for _ in 0..<12 {
            if element.exists && scroll.frame.intersection(app.frame).insetBy(dx: -1, dy: -1).contains(element.frame) { return }
            scroll.swipeUp()
        }
        XCTFail("The final action did not fit in the scrolling viewport: \(app.debugDescription)")
    }

    private func dismissShare(_ app: XCUIApplication) {
        let close = app.buttons.matching(NSPredicate(format: "label IN %@", ["Close", "Cancel"])).firstMatch
        if close.waitForExistence(timeout: 3) { close.tap() }
        else if UIDevice.current.userInterfaceIdiom == .pad {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.12)).tap()
        } else { app.swipeDown() }
    }

    private struct Diagnostics: Decodable {
        let ready: Bool
        let exports: Int
        let hasFile: Bool
        let sharePresented: Bool
        let popoverAnchoredToRow: Bool
        let networkCalls: Int
        let detailVisible: Bool
    }

    /// Fixture telemetry reads the actual export bytes/native presenter. It
    /// remains available while UIKit correctly hides background AX in a modal.
    private func state(timeout: TimeInterval = 10, matching condition: (Diagnostics) -> Bool) async throws -> Diagnostics {
        let deadline = Date().addingTimeInterval(timeout)
        var latest = "Fixture diagnostic not available"
        repeat {
            if let diagnosticsURL, let data = try? Data(contentsOf: diagnosticsURL) {
                latest = String(decoding: data, as: UTF8.self)
                let decoded = try JSONDecoder().decode(Diagnostics.self, from: data)
                if condition(decoded) { return decoded }
            }
            try await Task.sleep(for: .milliseconds(100))
        } while Date() < deadline
        XCTFail("Activity action state did not settle: \(latest)")
        throw NSError(domain: "ActivityActionUITests", code: 1)
    }

    private func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
