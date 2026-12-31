import CoreLocation
import Foundation
import Testing
@testable import ActivityMap

/// The recap's numbers, sentences and opening area against the cases the web runs.
@MainActor struct YearRecapTests {
    typealias Row = [String: Any]
    static let english = Locale(identifier: "en")
    static func corpus() throws -> Row { try StatsFixtureTests.json("stats-recap-fixtures.v1.json") }
    static func rows(_ key: String) throws -> [Row] { try #require(corpus()[key] as? [Row]) }
    static func day(_ row: Row, _ key: String) throws -> Int { StatsDates.day(try #require(row[key] as? String)) }
    static func number(_ row: Row, _ key: String) throws -> Double { try #require(row[key] as? Double) }

    static func activities() throws -> [RecapActivity] {
        try rows("activities").map { row in
            RecapActivity(stats: StatsActivity(
                id: row["id"] as? Int, name: "", sport: try #require(ActivityCategory(rawValue: row["sport"] as? String ?? "")),
                start: try #require(ISO8601DateFormatter().date(from: "\(row["startDateLocal"] as? String ?? "")Z")),
                distance: row["distance"] as? Double, movingTime: row["movingTime"] as? Double,
                elevation: row["elevationGain"] as? Double), kudos: row["kudos"] as? Int)
        }
    }
    static func recap(_ year: Int, today: String, activities: [RecapActivity]? = nil) throws -> (YearRecap, StatsEngine) {
        let engine = StatsEngine(activities: try (activities ?? Self.activities()).map(\.stats))
        return (YearRecap(engine: engine, year: year, today: StatsDates.day(today)), engine)
    }
    static func expectTotals(_ actual: StatsTotals?, _ expected: Row?, _ comment: Comment) throws {
        #expect((actual == nil) == (expected == nil), comment)
        guard let actual, let expected else { return }
        for metric in StatsMetric.allCases {
            #expect(abs(actual[metric] - (try number(expected, metric.rawValue))) < 1e-9, comment)
        }
    }

    @Test func numbersMatchTheSharedCases() throws {
        let activities = try Self.activities()
        let cases = try Self.rows("cases")
        #expect(!cases.isEmpty)
        for row in cases {
            let name = Comment(rawValue: row["description"] as? String ?? "")
            let expected = try #require(row["expected"] as? Row)
            let (recap, engine) = try Self.recap(try #require(row["year"] as? Int), today: try #require(row["today"] as? String))
            #expect(recap.complete == expected["complete"] as? Bool, name)
            #expect(StatsDates.key(recap.last) == expected["last"] as? String, name)
            try Self.expectTotals(recap.totals, expected["totals"] as? Row, name)
            try Self.expectTotals(recap.previous, expected["previous"] as? Row, name)
            #expect(Dictionary(uniqueKeysWithValues: recap.days.map { (StatsDates.key($0.key), $0.value.sport.rawValue) })
                == expected["days"] as? [String: String], name)
            let streak = expected["longestStreak"] as? Row
            #expect(recap.longestStreak?.days == streak?["days"] as? Int, name)
            #expect(recap.longestStreak.map { StatsDates.key($0.start) } == streak?["start"] as? String, name)
            #expect(recap.longestStreak.map { StatsDates.key($0.end) } == streak?["end"] as? String, name)

            let sports = RecapSport.ranked(activities.map(\.stats), in: recap)
            let expectedSports = try #require(expected["sports"] as? [Row])
            #expect(sports.map(\.sport.rawValue) == expectedSports.map { $0["sport"] as? String }, name)
            for (sport, row) in zip(sports, expectedSports) {
                #expect(abs(sport.share - (try Self.number(row, "share"))) < 1e-9, name)
                #expect(abs(sport.time - (try Self.number(row, "time"))) < 1e-9, name)
                #expect(sport.count == row["count"] as? Int, name)
                #expect(abs(sport.months.reduce(0, +) - sport.time) < 1e-9, name)
            }

            let peak = try #require(RecapPeak(engine: engine, recap: recap)), best = try #require(peak.best30Days)
            let month = try #require(expected["biggestMonth"] as? Row), window = try #require(expected["best30Days"] as? Row)
            #expect(peak.biggestMonth.month == month["month"] as? Int, name)
            #expect(peak.biggestMonth.count == month["count"] as? Int, name)
            #expect(abs(peak.biggestMonth.time - (try Self.number(month, "time"))) < 1e-9, name)
            #expect(StatsDates.key(best.start) == window["start"] as? String, name)
            #expect(StatsDates.key(best.end) == window["end"] as? String, name)
            #expect(abs(best.total - (try Self.number(window, "time"))) < 1e-9, name)

            let standouts = RecapStandout.top(activities, in: recap)
            let leaders = Dictionary(uniqueKeysWithValues: standouts.flatMap { item in
                item.kinds.map { ($0.rawValue, item.activity.stats.id!) }
            })
            #expect(leaders == expected["standouts"] as? [String: Int], name)
            #expect(Set(standouts.map { $0.activity.stats.id }).count == standouts.count, name)
        }
    }

    @Test func seasonYearsAndEarlyJanuary() throws {
        for row in try Self.rows("seasons") {
            let season = YearRecap.season(today: try Self.day(row, "today"))
            #expect(season.year == row["year"] as? Int)
            #expect(season.promoted == row["promoted"] as? Bool)
        }
        #expect(YearRecap.years(try Self.activities().map(\.stats), today: StatsDates.day("2025-06-01")) == [2025, 2024])
        let (recap, engine) = try Self.recap(2026, today: "2026-01-20")
        #expect(RecapPeak(engine: engine, recap: recap)?.best30Days == nil)
        let (full, fullEngine) = try Self.recap(2025, today: "2026-01-01")
        let peak = try #require(RecapPeak(engine: fullEngine, recap: full))
        #expect(peak.rolling.count == 365)
        #expect(peak.rolling.max() == peak.rolling[peak.best30Days!.end - full.first])
    }

    @Test func sentencesFollowTheSharedWording() throws {
        func totals(_ value: Double) -> StatsTotals { .init(count: value, distance: value, elevation: value, time: value) }
        for row in try Self.rows("changes") {
            #expect(RecapText.change(current: totals(try Self.number(row, "total")), previous: totals(try Self.number(row, "previous")),
                                     year: try #require(row["year"] as? Int), complete: try #require(row["complete"] as? Bool),
                                     metric: .distance, locale: Self.english) == row["text"] as? String)
        }
        for row in try Self.rows("facts") {
            var value = totals(1)
            value.distance = try Self.number(row, "distance"); value.elevation = try Self.number(row, "elevation")
            #expect(RecapText.fact(value, locale: Self.english) == row["text"] as? String)
        }
        for row in try Self.rows("standoutTitles") {
            let kinds = try #require(row["kinds"] as? [String]).compactMap(RecapStandout.Kind.init(rawValue:))
            #expect(RecapText.standoutTitle(kinds, locale: Self.english) == row["text"] as? String)
        }
    }

    @Test func placesMatchTheSharedCases() throws {
        for row in try Self.rows("places") {
            let name = Comment(rawValue: row["description"] as? String ?? "")
            let sources = try #require(row["sources"] as? [Row]).map { source in
                RecapPlaces.Source(day: try Self.day(source, "date"), places: try (source["places"] as? [Row])?.map { place in
                    ActivityMapAPI.MatchedPlace(
                        id: try #require(place["id"] as? String), name: place["name"] as? String ?? "",
                        kinds: try #require(place["kinds"] as? [String]).compactMap(ActivityMapAPI.PlaceKind.init(rawValue:)),
                        longitude: 0, latitude: 0, elevationM: place["elevationM"] as? Double, visits: [], source: nil, regions: nil)
                })
            }
            let (recap, _) = try Self.recap(try #require(row["year"] as? Int), today: try #require(row["today"] as? String), activities: [])
            let result = RecapPlaces(sources, in: recap)
            guard let expected = row["expected"] as? Row else { #expect(result == nil, name); continue }
            let places = try #require(result, name), expectedPlaces = try #require(expected["places"] as? [Row])
            #expect(places.places.map(\.id) == expectedPlaces.map { $0["id"] as? String }, name)
            #expect(places.places.map(\.kind.rawValue) == expectedPlaces.map { $0["kind"] as? String }, name)
            #expect(places.places.map(\.visits) == expectedPlaces.map { $0["visits"] as? Int }, name)
            #expect(places.firstVisits == expected["firstVisits"] as? Int, name)
            let text = RecapText.places(places, locale: Self.english), lead = try #require(expected["lead"] as? Row)
            #expect(text.kind.rawValue == lead["kind"] as? String, name)
            #expect(text.count == lead["count"] as? Int, name)
            #expect(text.detail == expected["detail"] as? String, name)
        }
    }

    @Test func countriesMatchTheSharedCases() throws {
        let cases = try Self.rows("countries")
        #expect(!cases.isEmpty)
        func expectArea(_ area: VisitedCountries.Area, _ row: Row, _ name: Comment) {
            #expect(area.code == row["code"] as? String, name)
            #expect(area.count == row["count"] as? Int, name)
            #expect(StatsDates.key(area.first) == row["first"] as? String, name)
            #expect(StatsDates.key(area.last) == row["last"] as? String, name)
        }
        for row in cases {
            let name = Comment(rawValue: row["description"] as? String ?? "")
            let sources = try #require(row["sources"] as? [Row]).map { source in
                let regions: VisitedRegions = source["regions"] == nil ? .noRoute
                    : (source["regions"] as? [String]).map(VisitedRegions.known) ?? .waiting
                return VisitedCountries.Source(day: try Self.day(source, "date"), regions: regions)
            }
            let visited = VisitedCountries(sources, first: try Self.day(row, "first"), last: try Self.day(row, "last"))
            let expected = try #require(row["expected"] as? Row), countries = try #require(expected["countries"] as? [Row])
            try #require(visited.countries.count == countries.count, name)
            for (country, row) in zip(visited.countries, countries) {
                expectArea(country.area, row, name)
                let regions = try #require(row["regions"] as? [Row])
                try #require(country.regions.count == regions.count, name)
                for (region, row) in zip(country.regions, regions) { expectArea(region, row, name) }
            }
            #expect(visited.waiting == expected["waiting"] as? Int, name)
            #expect(visited.level.rawValue == expected["level"] as? String, name)
            #expect(visited.leading.map(\.code) == expected["leading"] as? [String], name)
            #expect(visited.leading.first?.months == expected["months"] as? [Int], name)
            #expect(visited.firstVisitCount(visited.leading) == expected["new"] as? Int, name)
            #expect(RecapText.countries(visited, locale: Self.english) == expected["detail"] as? String, name)
        }
    }

    @Test func openingMapDrawsTheSharedArea() throws {
        for row in try Self.rows("routes") {
            let name = Comment(rawValue: row["description"] as? String ?? "")
            let sources = try #require(row["sources"] as? [Row]), expected = try #require(row["expected"] as? Row)
            let map = try #require(RecapRouteMap(try sources.map {
                .init(day: try Self.day($0, "date"), sport: .run,
                      coordinates: ($0["polyline"] as? String).flatMap { try? Polyline.decode($0) } ?? [])
            }), name)
            let drawn = try #require(expected["drawn"] as? [Int]).map { id in
                sources.first { $0["id"] as? Int == id }?["date"] as? String
            }
            #expect(map.routes.map { StatsDates.key($0.day) } == drawn, name)
            #expect(map.elsewhere == expected["elsewhere"] as? Int, name)
            #expect(map.bounds.width > 0 && map.bounds.height > 0, name)
        }
        #expect(RecapRouteMap([]) == nil)
    }

    @Test func everyRouteIsCompleteWhenTheOpeningEnds() {
        // Every length of a year so far, where the last day is the risky one.
        for last in 0...365 {
            #expect(RecapRouteMap.part(day: last, first: 0, last: last, progress: 1) == 1)
        }
        #expect(RecapRouteMap.part(day: 0, first: 0, last: 364, progress: 0) == 0)
        #expect(RecapRouteMap.part(day: 364, first: 0, last: 364, progress: 0.79) == 0)
    }

    @Test func placeHistoryDoesNotNeedADrawableRoute() throws {
        let summit = ActivityMapAPI.MatchedPlace(id: "1", name: "Summit", kinds: [.peak], longitude: 0, latitude: 0, elevationM: 2000, visits: [], source: nil, regions: nil)
        #expect(RecapPlaces.Source(day: 1, hasRoute: false, matched: nil) == nil)
        #expect(try #require(RecapPlaces.Source(day: 1, hasRoute: true, matched: nil)).places == nil)
        let (recap, _) = try Self.recap(2025, today: "2026-01-01", activities: [])
        let earlier = try #require(RecapPlaces.Source(day: StatsDates.day("2024-07-01"), hasRoute: false, matched: [summit]))
        let again = try #require(RecapPlaces.Source(day: StatsDates.day("2025-07-01"), hasRoute: true, matched: [summit]))
        #expect(RecapPlaces([earlier, again], in: recap)?.firstVisits == 0)
    }

    @Test func thumbnailsKeepARoutesEndsAndProportions() throws {
        let route = (0...1000).map { CLLocationCoordinate2D(latitude: 0, longitude: Double($0) / 1000) }
        let shape = try #require(RecapRouteShape(route))
        #expect(shape.points.count < 400)
        #expect(abs(shape.points.first!.x) < 1e-6 && abs(shape.points.last!.x - 1) < 1e-6)
        #expect(shape.points.allSatisfy { abs($0.y - 0.5) < 1e-6 })
        #expect(RecapRouteShape([]) == nil)
    }
}
