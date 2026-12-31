import Foundation
import Testing
@testable import ActivityMap

@MainActor struct PlaceHistoryTests {
    private static func day(_ iso: String) -> Date {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withFullDate]
        formatter.timeZone = .gmt
        return formatter.date(from: iso)!
    }

    private static func place(
        id: String,
        name: String,
        kinds: [ActivityMapAPI.PlaceKind] = [.peak],
        elevationM: Double? = nil,
        activityIDs: Set<Int> = [1],
        firstVisit: String = "2024-06-01",
        latestVisit: String = "2025-06-01",
        regions: [String]? = nil
    ) -> LibraryPlace {
        LibraryPlace(
            place: ActivityMapAPI.MatchedPlace(
                id: id,
                name: name,
                kinds: kinds,
                longitude: 8.2,
                latitude: 46.9,
                elevationM: elevationM,
                visits: [],
                source: .auto,
                regions: regions
            ),
            activityIDs: activityIDs,
            firstVisit: day(firstVisit),
            latestVisit: day(latestVisit)
        )
    }

    @Test func sortPlacesKeepsUnknownElevationsLastInBothDirections() {
        let low = Self.place(id: "low", name: "B Peak", elevationM: 1200)
        let high = Self.place(id: "high", name: "A Peak", elevationM: 3200)
        let unknown = Self.place(id: "unknown", name: "0 Unknown", elevationM: nil)

        var sort = PlaceSort(column: .elevation, descending: true)
        #expect(sort.sorted([unknown, low, high]).map(\.id) == ["high", "low", "unknown"])

        sort.select(.elevation)
        #expect(!sort.descending)
        #expect(sort.sorted([unknown, high, low]).map(\.id) == ["low", "high", "unknown"])
    }

    @Test func sortPlacesByRegionKeepsUnknownOnesLast() {
        let places = [
            Self.place(id: "unknown", name: "0 Unknown"),
            Self.place(id: "matterhorn", name: "Matterhorn", regions: ["CH-VS", "IT-23"]),
            Self.place(id: "saentis", name: "Säntis", regions: ["CH-AI"]),
            Self.place(id: "vaduz", name: "Vaduz", regions: ["LI"]),
        ]
        var sort = PlaceSort(column: .country, descending: false)
        #expect(sort.sorted(places).map(\.id) == ["vaduz", "saentis", "matterhorn", "unknown"])
        sort.select(.country)
        #expect(sort.sorted(places).map(\.id) == ["matterhorn", "saentis", "vaduz", "unknown"])
        sort.select(.region)
        #expect(sort.sorted(places).map(\.id).prefix(2) == ["saentis", "matterhorn"])
    }

    @Test func placeListFiltersMatchEitherSideOfABorder() {
        let border = Self.place(id: "matterhorn", name: "Matterhorn", regions: ["CH-VS", "IT-23"])
        let unknown = Self.place(id: "unknown", name: "Unknown")
        var filters = PlaceListFilters()
        for (regions, matches) in [(["CH-VS"], true), (["CH-GR", "IT-23"], true), (["IT"], true), (["CH-GR"], false), (["FR"], false)] {
            filters.regions = Set(regions)
            #expect(filters.isActive && filters.activeCount == 1)
            #expect(filters.matches(border) == matches && !filters.matches(unknown), "\(regions)")
        }
        filters.reset()
        #expect(filters.matches(unknown))
    }

    @Test func sortPlacesBreaksTiesByNameThenID() {
        let alpha = Self.place(id: "p2", name: "Alpha", activityIDs: [1, 2])
        let beta = Self.place(id: "p1", name: "Beta", activityIDs: [1, 2])
        let alphaDup = Self.place(id: "p0", name: "Alpha", activityIDs: [1, 2])

        let sort = PlaceSort(column: .visits, descending: true)
        #expect(sort.sorted([beta, alpha, alphaDup]).map(\.id) == ["p0", "p2", "p1"])
    }

    @Test func placeListFiltersMatchKindElevationAndVisits() {
        let peak = Self.place(id: "peak", name: "Pilatus", kinds: [.peak], elevationM: 2128, activityIDs: [1, 2, 3])
        let hut = Self.place(id: "hut", name: "SAC Hut", kinds: [.hut], elevationM: 1800, activityIDs: [1])
        let passNoElev = Self.place(id: "pass", name: "Col", kinds: [.pass], elevationM: nil, activityIDs: [1, 2])

        var filters = PlaceListFilters()
        #expect(!filters.isActive)
        #expect(filters.matches(peak) && filters.matches(hut) && filters.matches(passNoElev))

        filters.kinds = [.peak, .pass]
        #expect(filters.isActive && filters.activeCount == 1)
        #expect(filters.matches(peak) && !filters.matches(hut) && filters.matches(passNoElev))

        filters.minimumElevationM = 2000
        #expect(filters.activeCount == 2)
        #expect(filters.matches(peak) && !filters.matches(passNoElev))

        filters.minimumVisits = 3
        #expect(filters.activeCount == 3)
        #expect(filters.matches(peak))
        filters.minimumVisits = 4
        #expect(!filters.matches(peak))

        filters.reset()
        #expect(!filters.isActive)
    }

    private static func activity(id: Int, name: String, sportType: SportType, date: String) -> Activity {
        Activity(
            id: id, name: name, description: nil, sportType: sportType,
            startDate: day(date), startDateLocal: day(date), timezone: "(GMT+00:00) UTC",
            distance: 12000, movingTime: 7200, elapsedTime: 8000, totalElevationGain: 1200,
            elevHigh: nil, elevLow: nil, averageSpeed: nil,
            averageHeartrate: nil, maxHeartrate: nil,
            averageWatts: nil, maxWatts: nil, weightedAverageWatts: nil,
            commute: nil, coordinates: []
        )
    }

    @Test func placeHistoryBuildsYearsMonthsSportsAndLongestGap() {
        let a1 = Self.activity(id: 1, name: "Ski Tour", sportType: .backcountrySki, date: "2023-02-10")
        let a2 = Self.activity(id: 2, name: "Summer Hike", sportType: .hike, date: "2023-07-15")
        let a3 = Self.activity(id: 3, name: "Autumn Run", sportType: .run, date: "2025-10-01")
        let byID = Dictionary(uniqueKeysWithValues: [a1, a2, a3].map { ($0.id, $0) })
        let place = Self.place(
            id: "p1", name: "Summit", activityIDs: [1, 2, 3],
            firstVisit: "2023-02-10", latestVisit: "2025-10-01"
        )

        let history = PlaceHistory(place: place, activityByID: { byID[$0] }, currentYear: 2026)
        #expect(history.visits.map(\.id) == [3, 2, 1])
        #expect(history.sports[.bcXcSki] == 1)
        #expect(history.sports[.trailHike] == 1)
        #expect(history.sports[.run] == 1)
        #expect(history.months[1] == 1)  // Feb
        #expect(history.months[6] == 1)  // Jul
        #expect(history.months[9] == 1)  // Oct
        #expect(history.years.map(\.year) == [2023, 2024, 2025, 2026])
        #expect(history.years.map(\.total) == [2, 0, 1, 0])
        // Gap from 2023-07-15 to 2025-10-01 is 809 days
        #expect(history.longestGapDays == 809)
        #expect(PlaceHistory.formatGap(days: 1, locale: Locale(identifier: "en_US")) == "1 day")
        #expect(PlaceHistory.formatGap(days: 90, locale: Locale(identifier: "en_US")) == "3 months")
        #expect(PlaceHistory.formatGap(days: 809, locale: Locale(identifier: "en_US")) == "2.2 years")
    }
}
