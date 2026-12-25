import CoreLocation
import Foundation
import Testing
import Observation
import Synchronization
@testable import ActivityMap

/// Runs the shared parity vectors through the production reducer rather than
/// re-implementing the contract in the test.
struct SelectionFixtureTests {
    struct Event: Sendable {
        let type: String
        let id: Int?
        let ids: [Int]
        let enabled: Bool
        let geometryAvailable: Bool
    }

    struct Step: Sendable, CustomTestStringConvertible {
        let scenario: String
        let name: String
        let initial: SelectionState
        /// The scenario's events up to and including this step.
        let events: [Event]
        let expected: SelectionState
        let displayedIDs: Set<Int>

        var testDescription: String { "\(scenario) / \(name)" }
    }

    nonisolated static let fixtureURL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // ActivityMapTests
        .deletingLastPathComponent() // ActivityMap
        .deletingLastPathComponent() // ios
        .deletingLastPathComponent() // repository root
        .appending(path: "shared/parity/state-fixtures.v2.json")

    nonisolated static func loadFixture() -> [String: Any] {
        guard
            let data = try? Data(contentsOf: fixtureURL),
            let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return [:] }
        return root
    }

    nonisolated static let steps: [Step] = {
        let scenarios = loadFixture()["selectionScenarios"] as? [[String: Any]] ?? []
        return scenarios.flatMap { scenario -> [Step] in
            let name = scenario["name"] as? String ?? "?"
            let initial = state(scenario["initial"])
            let rawSteps = scenario["steps"] as? [[String: Any]] ?? []
            let events = rawSteps.map { event($0["event"]) }
            return rawSteps.indices.map { index in
                Step(
                    scenario: name,
                    name: rawSteps[index]["name"] as? String ?? "?",
                    initial: initial,
                    events: Array(events[...index]),
                    expected: state(rawSteps[index]["expected"]),
                    displayedIDs: ids((rawSteps[index]["expected"] as? [String: Any])?["displayed_ids"])
                )
            }
        }
    }()

    @Test func fixtureIsAvailable() {
        #expect(Self.steps.count == 72, "Missing shared fixture at \(Self.fixtureURL.path)")
    }

    @Test(arguments: steps)
    func sharedTransition(_ step: Step) throws {
        var state = step.initial
        for event in step.events { try apply(event, to: &state) }
        #expect(state.selectedIDs == step.expected.selectedIDs)
        #expect(state.activeID == step.expected.activeID)
        #expect(state.inspectedID == step.expected.inspectedID)
        #expect(state.visibleIDs == step.expected.visibleIDs)
        #expect(state.combine == step.expected.combine)
        #expect(state.onlySelected == step.expected.onlySelected)
        #expect(state.browsingIDs == step.displayedIDs)
    }

    @Test func summaryScopeCounts() throws {
        let scope = try #require(Self.loadFixture()["summaryScopeCase"] as? [String: Any])
        let expected = try #require(scope["expected"] as? [String: Any])
        let state = SelectionState(
            selectedIDs: Self.ids(scope["selected_ids"]),
            visibleIDs: Self.ids(scope["filtered_ids"])
        )
        #expect(state.selectedIDs.count == expected["selected_count"] as? Int)
        #expect(state.hiddenSelectedCount == expected["hidden_selected_count"] as? Int)
    }

    enum FixtureError: Error { case unknownEvent(String), missingID(String) }

    private func apply(_ event: Event, to state: inout SelectionState) throws {
        func requireID() throws -> Int {
            guard let id = event.id else { throw FixtureError.missingID(event.type) }
            return id
        }
        switch event.type {
        case "set_combine": state.setCombine(event.enabled)
        case "set_only_selected": state.setOnlySelected(event.enabled)
        case "reset_scope": state.setOnlySelected(false)
        case "pick": state.pick(event.ids)
        case "toggle_member": state.toggleMember(try requireID())
        case "replace_selection": state.replaceSelection(with: event.ids)
        case "add_selection": state.addToSelection(event.ids)
        case "remove_selection": state.removeFromSelection(event.ids)
        case "toggle_selection": state.toggleSelection(try requireID())
        case "select_all_filtered": state.selectAllVisible()
        case "deselect_all_filtered": state.deselectAllVisible()
        case "clear_selection": state.clearSelection()
        case "activate": state.activate(try requireID())
        case "inspect": state.inspect(try requireID())
        case "dismiss_inspection": state.dismissInspection()
        case "set_visible": state.setVisible(Set(event.ids))
        case "remove_activities": state.removeActivities(Set(event.ids))
        case "clear_scope": state.clearScope()
        case "show_on_map": state.showOnMap(try requireID(), hasGeometry: event.geometryAvailable)
        default: throw FixtureError.unknownEvent(event.type)
        }
    }

    nonisolated private static func event(_ value: Any?) -> Event {
        let fields = value as? [String: Any] ?? [:]
        return Event(
            type: fields["type"] as? String ?? "",
            id: id(fields["id"]),
            ids: idList(fields["ids"]),
            enabled: fields["enabled"] as? Bool ?? false,
            geometryAvailable: fields["geometry_available"] as? Bool ?? true
        )
    }

    nonisolated private static func state(_ value: Any?) -> SelectionState {
        let fields = value as? [String: Any] ?? [:]
        return SelectionState(
            selectedIDs: ids(fields["selected_ids"]),
            activeID: id(fields["active_id"]),
            inspectedID: id(fields["inspected_id"]),
            visibleIDs: ids(fields["visible_ids"]),
            combine: fields["combine"] as? Bool ?? false,
            onlySelected: fields["only_selected"] as? Bool ?? false
        )
    }

    /// Fixture IDs are canonical strings; these are well inside Int range.
    nonisolated private static func id(_ value: Any?) -> Int? { (value as? String).flatMap { Int($0) } }
    nonisolated private static func idList(_ value: Any?) -> [Int] { (value as? [String] ?? []).compactMap { Int($0) } }
    nonisolated private static func ids(_ value: Any?) -> Set<Int> { Set(idList(value)) }
}

@MainActor
struct ActivityStoreSelectionTests {
    @Test(arguments: [1, 2])
    func routeActivationTogglesWithoutChangingSelectionOrInspection(count: Int) {
        let store = ActivityStore(activities: (1...count).map { Self.activity($0) })
        store.replaceSelection(with: 1...count)
        store.inspect(count)
        let picker = RoutePicker()
        picker.reviewSelection(store: store)
        picker.showResults()
        store.activate(1)
        let selection = store.selectedActivityIDs

        store.toggleActive(1)
        picker.reconcile(with: store)
        #expect(store.activeActivityID == nil, "Even a sole selected route can be explicitly deactivated")
        #expect(store.selectedActivityIDs == selection && store.inspectedActivityID == count)
        #expect(picker.isPresented && picker.detailID == nil && picker.candidateIDs.count == count)
        #expect(store.mapContext.pendingRequest == nil)

        store.toggleActive(count)
        #expect(store.activeActivityID == count)
        store.toggleActive(1)
        #expect(store.activeActivityID == (count == 1 ? nil : 1))
        picker.showDetail(1, store: store)
        picker.showDetail(1, store: store)
        #expect(store.activeActivityID == 1 && picker.detailID == 1, "Opening details continues to activate idempotently")
        #expect(store.selectedActivityIDs == selection && store.inspectedActivityID == count)
    }

    static func activity(_ id: Int, sport: SportType = .run, route: Bool = true) -> Activity {
        Activity(
            id: id, name: "Activity \(id)", sportType: sport, startDate: Date(timeIntervalSince1970: 1_700_000_000),
            startDateLocal: Date(timeIntervalSince1970: 1_700_000_000), timezone: "UTC",
            distance: 1000, movingTime: 600, elapsedTime: 600, totalElevationGain: 10, averageSpeed: 2,
            commute: false,
            coordinates: route ? [CLLocationCoordinate2D(latitude: 46, longitude: 8),
                                  CLLocationCoordinate2D(latitude: 46.01, longitude: 8.01)] : []
        )
    }

    @Test func routeGeometryIsRebuiltOnlyWhenADrawnRouteChanges() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2, sport: .ride), Self.activity(3, route: false)])
        func update() { store.routeGeometry.update(activities: store.activities, revision: store.activitiesRevision) }
        update()
        let shape = store.routeGeometry.data
        #expect(store.routeGeometry.buildCount == 1)

        // Changes that draw nothing new keep the installed shape.
        store.activities[0].name = "Renamed by sync"
        store.activities[2].sportType = .hike
        update()
        #expect(store.routeGeometry.data === shape && store.routeGeometry.buildCount == 1)
        #expect(store.routeGeometry.revision == store.activitiesRevision)

        // A rebuilt but equal coordinate array is still the same route.
        store.activities[0].coordinates = Array(store.activities[0].coordinates.map { $0 })
        update()
        #expect(store.routeGeometry.data === shape && store.routeGeometry.buildCount == 1)

        store.activities[1].sportType = .run
        update()
        #expect(store.routeGeometry.data !== shape && store.routeGeometry.buildCount == 2, "Sport decides the route colour")
        store.activities[0].coordinates[1].latitude = 46.02
        update()
        #expect(store.routeGeometry.buildCount == 3)
        store.activities[2].coordinates = store.activities[0].coordinates
        update()
        #expect(store.routeGeometry.buildCount == 4, "A route that appears is drawn")
        store.activities.removeFirst()
        update()
        #expect(store.routeGeometry.buildCount == 5)
    }

    @Test func filteringKeepsHiddenSelectionButClearsHiddenFocusAndDetail() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2, sport: .ride)])
        store.replaceSelection(with: [1, 2])
        store.activate(2)
        store.inspect(2)
        store.activeSportTypes.remove(.ride)
        #expect(store.selectedActivityIDs == [1, 2])
        #expect(store.hiddenSelectedCount == 1)
        #expect(store.activeActivityID == nil)
        #expect(store.inspectedActivityID == nil)
        store.resetFilters()
        #expect(store.activeActivityID == nil, "restoring a filter must not reopen focus")
    }

    @Test func inspectionDoesNotInvalidateSelectionObservers() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2)])
        store.replaceSelection(with: [1])
        let selectionChanges = Mutex(0)
        let inspectionChanges = Mutex(0)
        withObservationTracking {
            _ = store.selectedActivityIDs
            _ = store.activeActivityID
            _ = store.hiddenSelectedCount
            _ = store.visibleActivityIDs
        } onChange: { selectionChanges.withLock { $0 += 1 } }
        withObservationTracking {
            _ = store.inspectedActivityID
        } onChange: { inspectionChanges.withLock { $0 += 1 } }
        store.inspect(2)
        store.dismissInspection()
        #expect(inspectionChanges.withLock { $0 } == 1)
        #expect(selectionChanges.withLock { $0 } == 0,
                "Opening/closing list details must not redraw selected rows or the retained map")
        store.addToSelection([2])
        #expect(selectionChanges.withLock { $0 } == 1,
                "Actual selection changes must still notify observers")
    }

    @Test func inspectionNeverChangesSelectionOrFocus() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2)])
        store.replaceSelection(with: [1])
        store.inspect(2)
        #expect(store.selectedActivityIDs == [1] && store.activeActivityID == 1)
        #expect(store.inspectedActivity?.id == 2)
        store.dismissInspection()
        #expect(store.selectedActivityIDs == [1] && store.activeActivityID == 1)
    }

    @Test func showOnMapSelectsActivatesAndSwitchesTab() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2), Self.activity(3, route: false)])
        store.selectedTab = .list
        store.addToSelection([1])
        #expect(store.showOnMap(3) == .noGeometry)
        #expect(store.selectedTab == .list && store.selectedActivityIDs == [1])
        #expect(store.showOnMap(2) == .shown)
        #expect(store.selectedTab == .map)
        #expect(store.selectedActivityIDs == [2] && store.activeActivityID == 2)
        store.setCombine(true)
        #expect(store.showOnMap(1) == .shown)
        #expect(store.selectedActivityIDs == [1, 2] && store.activeActivityID == 1)
        #expect(store.showOnMap(99) == .notFound)
    }

    @Test func showOnMapLeavesFilterHiddenActivitiesUnchanged() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2, sport: .ride)])
        store.activeSportTypes.remove(.ride)
        #expect(store.showOnMap(2) == .hiddenByFilters)
        #expect(store.selectedActivityIDs.isEmpty && store.selectedTab == .map)
    }

    @Test func unknownIDsAreNeverSelected() {
        let store = ActivityStore(activities: [Self.activity(1)])
        store.replaceSelection(with: [1, 99])
        store.toggleSelection(98)
        #expect(store.selectedActivityIDs == [1])
    }

    @Test func committedDeletionReconcilesSelection() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2), Self.activity(3)])
        store.replaceSelection(with: [1, 2])
        store.activate(2)
        store.inspect(2)
        store.activities = [Self.activity(1), Self.activity(3)]
        #expect(store.selectedActivityIDs == [1])
        #expect(store.activeActivityID == 1, "the sole remaining visible selection becomes active")
        #expect(store.inspectedActivityID == nil)
    }

    @Test func deletionUsesTheNewSnapshotsVisibilityToActivateASurvivor() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2), Self.activity(3)])
        store.activeSportTypes = [.run]
        store.replaceSelection(with: [1, 2, 3])
        store.activate(1)
        store.activities = [Self.activity(2, sport: .ride), Self.activity(3)]
        #expect(store.selectedActivityIDs == [2, 3])
        #expect(store.activeActivityID == 3)
    }

    @Test func deletionDoesNotActivateAnOldSoleVisibleSurvivor() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2), Self.activity(3, sport: .ride)])
        store.activeSportTypes = [.run]
        store.replaceSelection(with: [1, 2, 3])
        store.activate(1)
        store.activities = [Self.activity(2), Self.activity(3)]
        #expect(store.selectedActivityIDs == [2, 3])
        #expect(store.activeActivityID == nil, "both surviving selections now pass the filter")
    }

    @Test func updatedActivitiesWithoutDeletionNeverAutoActivate() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2)])
        store.activeSportTypes = [.run]
        store.replaceSelection(with: [1, 2])
        store.activate(1)
        store.inspect(1)
        store.activities = [Self.activity(1, sport: .ride), Self.activity(2)]
        #expect(store.selectedActivityIDs == [1, 2])
        #expect(store.activeActivityID == nil && store.inspectedActivityID == nil)
    }

    @Test func tabChangesKeepSelectionFocusAndInspection() {
        let store = ActivityStore(activities: [Self.activity(1), Self.activity(2)])
        store.replaceSelection(with: [1])
        store.inspect(2)
        store.selectedTab = .list
        store.selectedTab = .map
        #expect(store.selectedActivityIDs == [1] && store.activeActivityID == 1 && store.inspectedActivityID == 2)
    }

    @Test func clearScopeResetsEverything() {
        let store = ActivityStore(activities: [Self.activity(1)])
        store.replaceSelection(with: [1])
        store.inspect(1)
        store.clearScope()
        #expect(store.activities.isEmpty && store.selectedActivityIDs.isEmpty)
        #expect(store.activeActivityID == nil && store.inspectedActivityID == nil)
    }
}

@MainActor struct SelectionBrowsingScopeTests {
    @Test func scopeInvalidatesListAndFilteredSummaryButRetainsOrdinaryEligibility() {
        let store = ActivityStore(activities: (1...3).map { ActivityStoreSelectionTests.activity($0) })
        store.replaceSelection(with: [1, 2]); store.setCombine(true)
        _ = store.listedActivities
        let sorts = store.sortBuildCount, filters = store.filterBuildCount
        store.setOnlySelected(true)
        #expect(Set(store.listedActivities.map(\.id)) == [1, 2])
        #expect(store.sortBuildCount == sorts + 1 && store.filterBuildCount == filters)
        #expect(store.ordinaryVisibleActivityIDs == [1, 2, 3])
        #expect(store.visibleActivityIDs == [1, 2] && store.activeFilterCount == 1)
        store.listPresentation.settings.summaryMode = .filtered
        #expect(store.activitySummary?.activityCount == 2)
        store.toggleMember(1)
        #expect(store.listedActivities.map(\.id) == [2])
        #expect(store.filteredActivities.count == 3 && store.selectedActivityIDs == [2])
        #expect(store.activitySummary?.activityCount == 1)
        store.searchText = "Activity 3"
        #expect(store.activitySummary?.activityCount == 0 && store.hiddenSelectedCount == 1)
        store.listPresentation.settings.summaryMode = .selected
        #expect(store.activitySummary?.activityCount == 1, "Selected totals include ordinary-hidden members")
        store.resetFilters(); store.setOnlySelected(true)
        store.inspect(2); store.toggleMember(2)
        #expect(!store.onlySelected && store.isCombining && store.listedActivities.count == 3)
        #expect(store.inspectedActivityID == 2, "Final removal restores scope before validating independent inspection")
    }
    @Test func statsAndAccountLifetimesAreExplicit() {
        let store = ActivityStore(activities: (1...3).map { ActivityStoreSelectionTests.activity($0) })
        store.replaceSelection(with: [1]); store.setCombine(true); store.setOnlySelected(true)
        store.selectedTab = .list; store.selectedTab = .map
        #expect(store.isCombining)
        store.selectedTab = .stats
        #expect(!store.isCombining && store.onlySelected && store.selectedActivityIDs == [1])
        #expect(store.statsActivities.count == 3 && store.activeStatsFilterCount == 0)
        store.resetStatsActivityFilters()
        #expect(store.onlySelected)
        store.setCombine(true); store.resetFilters()
        #expect(!store.onlySelected && store.isCombining && store.selectedActivityIDs == [1])
        store.setOnlySelected(true); store.clearScope()
        #expect(!store.onlySelected && !store.isCombining && store.selectedActivityIDs.isEmpty)
    }
}

// Part of this suite because the native harness runs it on every pull request.
extension ActivityStoreSelectionTests {
    @Test func routesAreWrittenAsGeoJSONAndRemovedWithTheScope() async throws {
        let store = ActivityStore(activities: [ActivityStoreSelectionTests.activity(1), ActivityStoreSelectionTests.activity(2, sport: .ride),
                                               ActivityStoreSelectionTests.activity(3, route: false)])
        store.activities[0].coordinates[0] = .init(latitude: -0.5, longitude: 8.0000004)
        store.routeGeometry.update(activities: store.activities, revision: store.activitiesRevision)
        #expect(store.routeGeometry.fileURL == nil, "The map draws nothing until the file exists")
        await store.routeGeometry.fileWritten()
        let url = try #require(store.routeGeometry.fileURL)
        struct Collection: Decodable {
            struct Feature: Decodable {
                struct Properties: Decodable { let id: String; let sport_type: String }
                struct Geometry: Decodable { let type: String; let coordinates: [[Double]] }
                let id: String; let properties: Properties; let geometry: Geometry
            }
            let type: String; let features: [Feature]
        }
        let collection = try JSONDecoder().decode(Collection.self, from: Data(contentsOf: url))
        #expect(collection.type == "FeatureCollection" && collection.features.map(\.id) == ["1", "2"])
        #expect(collection.features.map(\.properties.id) == ["1", "2"])
        #expect(collection.features.map(\.properties.sport_type) == ["Run", "Ride"])
        #expect(collection.features[0].geometry.type == "LineString")
        #expect(collection.features[0].geometry.coordinates == [[8, -0.5], [8.01, 46.01]])

        // A route change replaces the file; an unrelated change keeps it.
        store.activities[0].name = "Renamed by sync"
        store.routeGeometry.update(activities: store.activities, revision: store.activitiesRevision)
        await store.routeGeometry.fileWritten()
        #expect(store.routeGeometry.fileURL == url)
        store.activities[1].coordinates[1].latitude = 47
        store.routeGeometry.update(activities: store.activities, revision: store.activitiesRevision)
        await store.routeGeometry.fileWritten()
        let replaced = try #require(store.routeGeometry.fileURL)
        #expect(replaced != url && !FileManager.default.fileExists(atPath: url.path))

        // Logout and account changes leave no route geometry on disk.
        store.clearScope()
        #expect(store.routeGeometry.fileURL == nil)
        let directory = replaced.deletingLastPathComponent()
        #expect(try FileManager.default.contentsOfDirectory(atPath: directory.path).isEmpty)
    }
}
