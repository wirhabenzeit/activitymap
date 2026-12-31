import Foundation

/// Where an activity went. Mirrors `StatsActivity.regions` on the web.
nonisolated enum VisitedRegions: Equatable, Sendable {
    /// Without a route there is nothing to look up.
    case noRoute
    /// The route's regions are not known yet.
    case waiting
    /// Codes; empty where the activity visited none.
    case known([String])
}

/// The countries and regions a set of activities visited, for the Countries
/// tile and the yearly recap. shared/stats-rules.md ("Countries and regions")
/// defines the rules and shared/stats-recap-fixtures.v1.json pins the results
/// for both clients.
nonisolated struct VisitedCountries: Equatable, Sendable {
    struct Source: Sendable {
        let day: Int
        let regions: VisitedRegions
    }
    /// One country or region.
    struct Area: Identifiable, Equatable, Sendable {
        let code: String
        /// Activities that visited it. One activity counts in each of its areas.
        var count = 0
        var first: Int
        var last: Int
        /// Activities per calendar month, January first.
        var months = Array(repeating: 0, count: 12)
        var id: String { code }
    }
    struct Country: Identifiable, Equatable, Sendable {
        let area: Area
        let regions: [Area]
        var id: String { area.code }
    }
    enum Level: String, Sendable { case country, region }

    /// Most activities first.
    let countries: [Country]
    /// Activities with a route whose regions are not known yet.
    let waiting: Int
    /// Countries and regions without a recorded visit before the window, or
    /// nil when too much earlier history is missing to tell.
    let firstVisits: Set<String>?

    /// Visits from `first` through `last`. `sources` holds all years, so that
    /// first visits can be told from returns.
    init(_ sources: [Source], first: Int, last: Int) {
        var areas: [String: Area] = [:], before = Set<String>()
        var waiting = 0, earlier = 0, earlierWaiting = 0
        for source in sources where source.day <= last {
            var regions: [String] = []
            switch source.regions {
            case .noRoute: continue
            case .waiting: if source.day < first { earlierWaiting += 1 } else { waiting += 1 }
            case .known(let codes): regions = codes
            }
            let codes = Set(regions + regions.map(Regions.country))
            if source.day < first {
                earlier += 1
                before.formUnion(codes)
                continue
            }
            guard !codes.isEmpty else { continue }
            let month = StatsDates.parts(source.day).month! - 1
            for code in codes {
                var area = areas[code] ?? Area(code: code, first: source.day, last: source.day)
                area.count += 1
                area.first = min(area.first, source.day)
                area.last = max(area.last, source.day)
                area.months[month] += 1
                areas[code] = area
            }
        }
        let sorted = areas.values.sorted { $0.count == $1.count ? $0.code < $1.code : $0.count > $1.count }
        countries = sorted.filter { Regions.isCountry($0.code) }.map { country in
            Country(area: country, regions: sorted.filter {
                !Regions.isCountry($0.code) && Regions.country(of: $0.code) == country.code
            })
        }
        self.waiting = waiting
        firstVisits = earlier > 0 && Double(earlierWaiting) / Double(earlier) <= 0.1
            ? Set(areas.keys).subtracting(before) : nil
    }

    init(_ activities: [StatsActivity], first: Int, last: Int) {
        self.init(activities.map { Source(day: $0.day, regions: $0.regions) }, first: first, last: last)
    }

    /// What to count and list: the countries, or the regions of the only one.
    var level: Level { countries.count == 1 && countries[0].regions.count > 1 ? .region : .country }
    var leading: [Area] { level == .region ? countries[0].regions : countries.map(\.area) }
    var regionCount: Int { countries.reduce(0) { $0 + $1.regions.count } }

    /// How many of `areas` are first visits; nil when that cannot be told.
    func firstVisitCount(_ areas: [Area]) -> Int? {
        firstVisits.map { new in areas.count { new.contains($0.code) } }
    }
}
