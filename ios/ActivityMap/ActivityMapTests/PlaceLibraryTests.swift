import Foundation
import Testing
@testable import ActivityMap

@MainActor struct PlaceLibraryTests {
    static let fixtureURL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent()
        .appending(path: "shared/place-library-fixtures.v1.json")

    private func fixture() throws -> (root: [String: Any], snapshot: StoreSnapshot) {
        let root = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: Self.fixtureURL)) as? [String: Any])
        let rows = try #require(root["activities"] as? [[String: Any]])
        var checkpoint = Fixtures.checkpoint
        checkpoint.freshness = .init(lastSummaryReconciledAt: nil, placeMatchingVersion: root["matchingVersion"] as? String)
        return (root, StoreSnapshot(activities: try rows.map(Fixtures.activity), photos: [], checkpoint: checkpoint))
    }

    @Test func sharedIndexCountsFreshnessAndCompleteness() throws {
        let (root, snapshot) = try fixture()
        let store = ActivityStore()
        try store.replaceSyncedActivities(snapshot, scope: Fixtures.scope)
        let expected = try #require(root["expected"] as? [String: Any])
        let counts = try #require(expected["counts"] as? [String: Int])
        #expect(Dictionary(uniqueKeysWithValues: store.placeLibrary.places.map { ($0.id, $0.activityCount) }) == counts)
        #expect(store.placeLibrary.statusCounts == expected["statusCounts"] as? [String: Int])
        #expect(!store.placeLibrary.complete)
        let search = store.placeLibrary.search("PILATUS", limit: 1)
        #expect(search.total == 2 && search.places.count == 1)
        #expect(search.places[0].activityCount == 2)
        #expect(search.places[0].id != store.placeLibrary.search("pilatus", offset: 1, limit: 1).places[0].id)
        #expect(search.places[0].place.visits.count == 2, "Repeated profile encounters remain intact")
        #expect(Formatters.dayKey(search.places[0].firstVisit, timeZone: .gmt) == "2025-05-01")
        #expect(store.placeLibrary.byID["00000000-0000-4000-8000-000000000003"]?.place.elevationM == 0)
    }

    @Test func filterIntersectionStatsHistoryAndResets() throws {
        let (root, snapshot) = try fixture()
        let store = ActivityStore()
        try store.replaceSyncedActivities(snapshot, scope: Fixtures.scope)
        let expected = try #require(root["expected"] as? [String: Any])
        let id = try #require(expected["placeFilter"] as? String)
        let place = try #require(store.placeLibrary.byID[id])
        store.selectPlace(place)
        store.dateDayRange = ActivityDayRange(start: "2026-01-01", end: "2026-12-31")
        #expect(store.filteredActivities.map(\.id) == expected["browsingIds"] as? [Int])
        #expect(store.statsActivities.map(\.id) == store.activities.map(\.id))
        let key = StatsFilterScope(store)
        store.selectedPlace = nil
        #expect(StatsFilterScope(store) == key)
        store.selectPlace(place)
        store.searchText = "Morning"
        #expect(store.filteredActivities.isEmpty)
        #expect(store.statsActivities.map(\.id) == store.activities.map(\.id))
        store.resetStatsActivityFilters()
        #expect(store.selectedPlace != nil)
        #expect(store.dateDayRange != nil)
        store.selectPlace(place)
        store.clearScope()
        #expect(store.placeLibrary.places.isEmpty && store.selectedPlace == nil)
    }

    @Test func activitiesVisitTheRegionsOfTheirRouteAndPlaces() throws {
        var (root, _) = try fixture()
        var rows = try #require(root["activities"] as? [[String: Any]])
        let index = try #require(rows.firstIndex { !((($0["placeMatches"] as? [String: Any])?["places"] as? [Any]) ?? []).isEmpty })
        var matches = try #require(rows[index]["placeMatches"] as? [String: Any])
        var places = try #require(matches["places"] as? [[String: Any]])
        for i in places.indices { places[i]["regions"] = ["CH-VS", "IT-23"] }
        matches["places"] = places
        matches["regions"] = ["CH-VS"]
        rows[index]["placeMatches"] = matches
        root["activities"] = rows
        var checkpoint = Fixtures.checkpoint
        checkpoint.freshness = .init(lastSummaryReconciledAt: nil, placeMatchingVersion: root["matchingVersion"] as? String)
        let store = ActivityStore()
        try store.replaceSyncedActivities(StoreSnapshot(activities: rows.map(Fixtures.activity), photos: [], checkpoint: checkpoint), scope: Fixtures.scope)
        let visited = store.activities.filter { !PlaceLibrary.regions($0).isEmpty }
        #expect(visited.map(PlaceLibrary.regions) == [["CH-VS", "IT-23"]])
        #expect(visited.map(PlaceLibrary.visitedRegions) == [.known(["CH-VS", "IT-23"])])
        #expect(store.activities.filter { PlaceLibrary.regions($0).isEmpty }
            .allSatisfy { [.noRoute, .waiting].contains(PlaceLibrary.visitedRegions($0)) })
        var virtual = try #require(visited.first)
        for sport in [SportType.virtualRide, .virtualRun, .virtualRow] {
            virtual.sportType = sport
            #expect(PlaceLibrary.regions(virtual).isEmpty)
            #expect(PlaceLibrary.visitedRegions(virtual) == .known([]))
        }
        for region in ["CH", "CH-VS", "IT-23"] {
            store.regionFilter = region
            #expect(store.filteredActivities.map(\.id) == visited.map(\.id), "\(region)")
        }
        #expect(store.activeFilterCount == 1)
        store.regionFilter = "CH-GR"
        #expect(store.filteredActivities.isEmpty)
        store.resetFilters()
        #expect(store.regionFilter == nil && store.activeFilterCount == 0)
    }

    @Test func namesAndListsRegions() {
        #expect(Regions.name("CH-GR") == "Graubünden" && Regions.name("LI") == "Liechtenstein" && Regions.name("CH-XX") == "CH-XX")
        #expect(Regions.describe(["CH-VS", "IT-23", "CH-BE"]) == "Valais, Bern, Switzerland · Valle d'Aosta, Italy")
        let options = Regions.options([["CH-VS", "IT-23"], ["CH-VS", "CH-BE"], ["LI"], []])
        #expect(options.map(\.option.code) == ["IT", "LI", "CH"])
        #expect(options.last?.option.count == 2 && options.last?.regions.map(\.code) == ["CH-BE", "CH-VS"])
    }

    @Test func textFilterMatchesNamesAndVisitedPlacesLikeHeaderSearch() throws {
        let (root, snapshot) = try fixture()
        let store = ActivityStore()
        try store.replaceSyncedActivities(snapshot, scope: Fixtures.scope)
        let expected = try #require(root["expected"] as? [String: Any])
        let cases = try #require(expected["textFilterCases"] as? [[String: Any]])
        #expect(!cases.isEmpty)
        for testCase in cases {
            let search = try #require(testCase["search"] as? String)
            let ids = try #require(testCase["expected_ids"] as? [Int])
            let name = testCase["name"] as? String ?? search
            // Header search, the count it shows and the filter it applies agree.
            #expect(ActivityTextSearch.activities(in: store.activities, query: search).map(\.id).sorted() == ids, "\(name)")
            #expect(store.countWithTextFilter(search, includeDate: true) == ids.count, "\(name)")
            store.searchText = search
            #expect(store.filteredActivities.map(\.id).sorted() == ids, "\(name)")
        }
        store.searchText = ""
    }

    @Test func replacementAndVersionChangesRemoveOldMemberships() throws {
        let (_, snapshot) = try fixture()
        let store = ActivityStore()
        try store.replaceSyncedActivities(snapshot, scope: Fixtures.scope)
        #expect(!store.placeLibrary.places.isEmpty)
        var changed = try #require(snapshot.checkpoint)
        changed.freshness = .init(lastSummaryReconciledAt: nil, placeMatchingVersion: String(repeating: "b", count: 64))
        try store.replaceSyncedActivities(StoreSnapshot(activities: Array(snapshot.activities.prefix(4)), photos: [], checkpoint: changed), scope: Fixtures.scope)
        #expect(store.placeLibrary.places.isEmpty)
        #expect(store.placeLibrary.statusCounts["unknown"] == 4)
        try store.replaceSyncedActivities(StoreSnapshot(activities: [], photos: [], checkpoint: snapshot.checkpoint), scope: Fixtures.scope)
        #expect(store.placeLibrary.places.isEmpty && store.placeLibrary.complete)
        try store.replaceSyncedActivities(StoreSnapshot(activities: Array(snapshot.activities.prefix(4)), photos: [], checkpoint: snapshot.checkpoint), scope: StoreScope(deployment: Fixtures.scope.deployment, userID: "other"))
        #expect(store.placeLibrary.places.isEmpty)
    }
}
