import XCTest

@MainActor
final class FilterPanelUITests: XCTestCase {
    func testPhoneFilterSheetResizesAndDrillsIntoRegions() {
        let app = launchSheet(orientation: .portrait)
        defer { app.terminate() }
        let grabber = app.buttons["Sheet Grabber"]
        XCTAssertTrue(grabber.waitForExistence(timeout: 10), app.debugDescription)
        let compactY = grabber.frame.midY
        XCTAssertGreaterThan(compactY, app.frame.midY)
        let handle = grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        handle.press(forDuration: 0.1, thenDragTo: handle.withOffset(CGVector(dx: 0, dy: -app.frame.height * 0.45)))
        let expandedY = grabber.frame.midY
        XCTAssertLessThan(expandedY, app.frame.height * 0.25)

        let picker = app.buttons["region-filter"]
        for _ in 0..<3 where !picker.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(picker.isHittable, app.debugDescription)
        picker.tap()
        let switzerland = app.buttons["region-country-CH"]
        XCTAssertTrue(switzerland.waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertTrue(app.buttons["region-option-LI"].exists)
        let obwalden = app.buttons["region-option-CH-OW"]
        XCTAssertFalse(obwalden.exists, "Regions are hidden until a country is opened")
        switzerland.tap()
        XCTAssertTrue(obwalden.waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertEqual(grabber.frame.midY, expandedY, accuracy: 5)
        obwalden.tap()
        XCTAssertTrue(obwalden.isSelected)
        let entireCountry = app.buttons["region-option-CH"]
        entireCountry.tap()
        XCTAssertTrue(entireCountry.isSelected)
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["region-option-any"].tap()
        XCTAssertTrue(app.buttons["region-option-any"].isSelected)

        handle.press(forDuration: 0.1, thenDragTo: handle.withOffset(CGVector(dx: 0, dy: compactY - expandedY)))
        XCTAssertEqual(grabber.frame.midY, compactY, accuracy: 5)
    }

    func testListSearchNarrowsRowsAndBecomesAFilterChip() {
        let app = launchSheet(orientation: .portrait)
        defer { app.terminate() }
        let done = app.buttons["filters-done"]
        XCTAssertTrue(done.waitForExistence(timeout: 10), app.debugDescription)
        let count = app.filterResultCount
        XCTAssertEqual(count.label, "3 of 3 activities")
        XCTAssertFalse(app.otherElements["active-text-filters"].exists, "Filters has no search field")

        // Search closes the filter sheet and narrows the list as you type.
        app.openHeaderSearch()
        XCTAssertTrue(done.waitForNonExistence(timeout: 5), "Search closes the filter sheet")
        app.typeText("Morning")
        let searchField = app.textFields["header-search-field"]
        let narrowed = app.staticTexts["list-search-count"]
        XCTAssertTrue(narrowed.waitForExistence(timeout: 5), app.debugDescription)
        func assertSearch(_ query: String, count expectedCount: String, visibleRows: [Int], hiddenRows: [Int], countMessage: String? = nil) {
            let queryDelivered = expectation(for: NSPredicate(format: "value == %@", query), evaluatedWith: searchField)
            queryDelivered.expectationDescription = "Search field value is \(query)"
            wait(for: [queryDelivered], timeout: 5)
            let countUpdated = expectation(for: NSPredicate(format: "label == %@", expectedCount), evaluatedWith: narrowed)
            countUpdated.expectationDescription = "Search count is \(expectedCount)"
            wait(for: [countUpdated], timeout: 5)
            for id in visibleRows {
                XCTAssertTrue(app.buttons["activity-list-row-\(id)"].waitForExistence(timeout: 5), app.debugDescription)
            }
            for id in hiddenRows {
                XCTAssertTrue(app.buttons["activity-list-row-\(id)"].waitForNonExistence(timeout: 5), app.debugDescription)
            }
            let state = "query: \(searchField.value ?? "nil"); count: \(narrowed.label)"
            XCTAssertEqual(searchField.value as? String, query, state)
            XCTAssertEqual(narrowed.label, expectedCount, countMessage ?? state)
        }
        assertSearch("Morning", count: "1 of 3 match “Morning”", visibleRows: [1], hiddenRows: [2, 3])
        XCTAssertTrue(app.staticTexts["Morning ridge"].firstMatch.exists)
        let typing = XCTAttachment(screenshot: app.screenshot())
        typing.name = "List narrowed by header search"; typing.lifetime = .keepAlways; add(typing)

        // A visited place matches too: every fixture activity passed Pilátus.
        app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 7) + "pilatus")
        assertSearch("pilatus", count: "3 of 3 match “pilatus”", visibleRows: [1, 2, 3], hiddenRows: [], countMessage: "Places and accents match")

        app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 7) + "Morning")
        assertSearch("Morning", count: "1 of 3 match “Morning”", visibleRows: [1], hiddenRows: [2, 3])
        app.buttons["list-search-apply-filter"].tap()
        XCTAssertTrue(app.textFields["header-search-field"].waitForNonExistence(timeout: 5), "Filter closes search")
        XCTAssertFalse(app.staticTexts["Evening outing"].exists, "The narrowing is now a filter")

        app.buttons["browse-filters"].firstMatch.tap()
        XCTAssertTrue(done.waitForExistence(timeout: 5))
        XCTAssertEqual(count.label, "1 of 3 activities · 1 active")
        let chip = app.buttons["Remove text filter: Morning"]
        XCTAssertTrue(chip.waitForExistence(timeout: 5), app.debugDescription)
        chip.tap()
        XCTAssertEqual(count.label, "3 of 3 activities", "The chip removes the text filter")
    }

    private static let pilatus = "header-search-place-00000000-0000-4000-8000-000000000001"

    func testHeaderSearchSelectsAPlaceAndFiltersOnlyOnRequest() {
        let app = launchSheet(orientation: .portrait, header: true)
        defer { app.terminate() }
        let pin = app.otherElements["place-filter-pin"]
        app.openHeaderSearch()
        app.typeText("Pil")
        let place = app.buttons[Self.pilatus]
        XCTAssertTrue(place.waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertTrue(app.buttons["header-search-activity-1"].exists, "Activities that visited the place match")
        let panel = XCTAttachment(screenshot: app.screenshot())
        panel.name = "Header search results"; panel.lifetime = .keepAlways; add(panel)

        // Picking a place selects its activities and pins it; the filters stay.
        place.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
        XCTAssertTrue(pin.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertFalse(app.buttons["browse-filters"].firstMatch.label.contains("active"), "Picking does not filter")
        // The selected routes open the results sheet (its rows are not exposed
        // to UI tests in this fixture; the rendered tests cover them).
        XCTAssertTrue(app.buttons["Sheet Grabber"].waitForExistence(timeout: 10), "The place's routes are selected")
        let picked = XCTAttachment(screenshot: app.screenshot())
        picked.name = "Place picked from search"; picked.lifetime = .keepAlways; add(picked)

        // Long-press offers the place filter instead.
        filterToPilatus(app)
        app.buttons["browse-filters"].firstMatch.tap()
        let count = app.filterResultCount
        XCTAssertTrue(count.waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertEqual(count.label, "2 of 3 activities · 1 active")
        XCTAssertTrue(app.buttons["Place: Pilátus. View details"].exists)
    }

    // Keep selection/context-menu and filter editing in separate launches.
    // The former combined case reached XCTest's two-minute deadline during
    // teardown on slow hosted runners even when every assertion passed.

    private func filterToPilatus(_ app: XCUIApplication) {
        app.openHeaderSearch()
        app.typeText("Pil")
        let place = app.buttons[Self.pilatus]
        XCTAssertTrue(place.waitForExistence(timeout: 5), app.debugDescription)
        place.press(forDuration: 1.2)
        let filterToPlace = app.buttons["Filter to this place"]
        XCTAssertTrue(filterToPlace.waitForExistence(timeout: 5), app.debugDescription)
        filterToPlace.tap()
    }

    private func launchSheet(orientation: UIDeviceOrientation, header: Bool = false) -> XCUIApplication {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = orientation
        let app = XCUIApplication()
        app.launchArguments = ["--places-ui-testing", "--place-search-ui-testing", "--place-search-sheet-ui-testing", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
            + (header ? ["--place-search-header-ui-testing"] : [])
        app.launch()
        return app
    }
}

extension XCUIApplication {
    /// The filter sheet's subtitle: "N of M activities", plus active filters.
    var filterResultCount: XCUIElement {
        navigationBars.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", " activities")).firstMatch
    }

    /// Opens header search from the browsing header, focused.
    func openHeaderSearch(file: StaticString = #filePath, line: UInt = #line) {
        let deadline = Date().addingTimeInterval(10)
        var button: XCUIElement?
        while button == nil && Date() < deadline {
            button = buttons.matching(identifier: "browse-search").allElementsBoundByIndex.first { $0.exists && $0.frame.width > 0 }
            if button == nil { RunLoop.current.run(until: Date().addingTimeInterval(0.3)) }
        }
        guard let button else { return XCTFail("No search button: \(debugDescription)", file: file, line: line) }
        // Header controls report not hittable while their transitions settle.
        button.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(textFields["header-search-field"].waitForExistence(timeout: 5), debugDescription, file: file, line: line)
        XCTAssertTrue(keyboards.firstMatch.waitForExistence(timeout: 5), file: file, line: line)
    }

}
