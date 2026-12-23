import Foundation

/// Numbers behind the yearly recap, matching the web's `recap.ts`.
/// shared/stats-rules.md ("Yearly recap") defines the rules and
/// shared/stats-recap-fixtures.v1.json pins the results. Nothing here knows
/// about cards, animation or the current Stats filters.
nonisolated struct RecapActivity: Sendable {
    let stats: StatsActivity
    let kudos: Int?
}

nonisolated struct YearRecap: Sendable {
    struct Day: Equatable, Sendable { let sport: ActivityCategory; let time: Double }
    struct Streak: Equatable, Sendable { let days: Int; let start: Int; let end: Int }

    let year: Int
    let first: Int
    /// 31 December, or today while the year is still running.
    let last: Int
    let complete: Bool
    let totals: StatsTotals
    /// The previous year through the same calendar date; nil without activities.
    let previous: StatsTotals?
    /// Active days only, with the sport that took the most moving time.
    let days: [Int: Day]
    let longestStreak: Streak?

    init(engine: StatsEngine, year: Int, today: Int) {
        let end = StatsDates.start(year: year + 1) - 1
        self.year = year
        first = StatsDates.start(year: year)
        last = min(end, today)
        // 31 December itself can still gain activities.
        complete = today > end
        totals = engine.totals(first: first, last: last)
        let before = engine.totals(first: StatsDates.start(year: year - 1), last: StatsDates.previousYear(last))
        previous = before.count > 0 ? before : nil
        days = engine.calendarDays(first: first, last: last)
            .mapValues { Day(sport: $0.dominantSport, time: $0.totals.time) }
        longestStreak = Self.longestStreak(days.keys.sorted())
    }

    /// The longest run of consecutive active days; a tie keeps the earlier run.
    private static func longestStreak(_ days: [Int]) -> Streak? {
        var best: Streak?, start = 0, previous: Int?
        for day in days {
            if previous != day - 1 { start = day }
            previous = day
            if day - start + 1 > best?.days ?? 0 { best = Streak(days: day - start + 1, start: start, end: day) }
        }
        return best
    }

    func contains(_ day: Int) -> Bool { first <= day && day <= last }

    /// Years with at least one activity up to today, newest first.
    static func years(_ activities: [StatsActivity], today: Int) -> [Int] {
        Set(activities.map(\.day).filter { $0 <= today }.map { StatsDates.parts($0).year! }).sorted(by: >)
    }

    /// The year the dashboard offers. January still belongs to the year that
    /// just ended, and the recap is promoted from 15 December through 31 January.
    static func season(today: Int) -> (year: Int, promoted: Bool) {
        let c = StatsDates.parts(today)
        if c.month! == 1 { return (c.year! - 1, true) }
        return (c.year!, c.month! == 12 && c.day! >= 15)
    }
}

nonisolated struct RecapSport: Sendable {
    let sport: ActivityCategory
    var share = 0.0
    var time = 0.0
    var count = 0
    /// Moving hours, January first.
    var months = [Double](repeating: 0, count: 12)

    /// Sports by share of moving time, largest first; empty without any time.
    static func ranked(_ activities: [StatsActivity], in recap: YearRecap) -> [RecapSport] {
        var sports: [ActivityCategory: RecapSport] = [:]
        for activity in activities where recap.contains(activity.day) {
            let time = activity.value(.time)
            sports[activity.sport, default: RecapSport(sport: activity.sport)].time += time
            sports[activity.sport]!.count += 1
            sports[activity.sport]!.months[StatsDates.parts(activity.day).month! - 1] += time
        }
        let total = recap.totals.time
        guard total > 0 else { return [] }
        return ActivityCategory.allCases.compactMap { sports[$0] }.filter { $0.time > 0 }.map {
            var sport = $0
            sport.share = sport.time / total
            return sport
        }.enumerated().sorted { a, b in
            a.element.share == b.element.share ? a.offset < b.offset : a.element.share > b.element.share
        }.map(\.element)
    }
}

nonisolated struct RecapPeak: Sendable {
    /// `month` is 1 for January. The earlier month wins a tie.
    struct Month: Equatable, Sendable { let month: Int; var time = 0.0; var count = 0 }
    let biggestMonth: Month
    /// Nil until the year has 30 days.
    let best30Days: StatsBestDays?
    /// Moving hours over the 30 days ending on each day, clipped at 1 January.
    let rolling: [Double]

    init?(engine: StatsEngine, recap: YearRecap) {
        guard recap.totals.time > 0 else { return nil }
        var months = (1...12).map { Month(month: $0) }
        var perDay = [Double](repeating: 0, count: recap.last - recap.first + 1)
        for (day, totals) in engine.calendarDays(first: recap.first, last: recap.last).mapValues(\.totals) {
            let month = StatsDates.parts(day).month! - 1
            months[month].time += totals.time
            months[month].count += Int(totals.count)
            perDay[day - recap.first] = totals.time
        }
        biggestMonth = months.dropFirst().reduce(months[0]) { $1.time > $0.time ? $1 : $0 }
        best30Days = perDay.count >= 30 ? engine.best30Days(today: recap.last, metric: .time) : nil
        var window = 0.0
        rolling = perDay.indices.map { index in
            window += perDay[index] - (index >= 30 ? perDay[index - 30] : 0)
            return max(window, 0)
        }
    }
}

nonisolated struct RecapStandout: Sendable {
    enum Kind: String, CaseIterable, Sendable { case distance, elevation, time, kudos }
    let activity: RecapActivity
    var kinds: [Kind]

    static func value(_ activity: RecapActivity, _ kind: Kind) -> Double {
        switch kind {
        case .distance: activity.stats.value(.distance)
        case .elevation: activity.stats.value(.elevation)
        case .time: activity.stats.value(.time)
        case .kudos: Double(activity.kudos ?? 0)
        }
    }

    /// The year's top activity of each kind. One that leads several appears once.
    static func top(_ activities: [RecapActivity], in recap: YearRecap) -> [RecapStandout] {
        let own = activities.filter { recap.contains($0.stats.day) }.enumerated().sorted { a, b in
            if a.element.stats.start != b.element.stats.start { return a.element.stats.start < b.element.stats.start }
            if let x = a.element.stats.id, let y = b.element.stats.id, x != y { return x < y }
            return a.offset < b.offset
        }.map(\.element)
        var result: [(index: Int, standout: RecapStandout)] = []
        for kind in Kind.allCases {
            var winner: Int?
            for index in own.indices where value(own[index], kind) > (winner.map { value(own[$0], kind) } ?? 0) {
                winner = index
            }
            guard let winner else { continue }
            if let known = result.firstIndex(where: { $0.index == winner }) { result[known].standout.kinds.append(kind) }
            else { result.append((winner, .init(activity: own[winner], kinds: [kind]))) }
        }
        return result.map(\.standout)
    }
}

nonisolated struct RecapPlaces: Sendable {
    struct Source: Sendable {
        let day: Int
        /// Nil while the activity's route has not been fully matched.
        let places: [ActivityMapAPI.MatchedPlace]?

        init(day: Int, places: [ActivityMapAPI.MatchedPlace]?) { self.day = day; self.places = places }
        /// Finished matches count even when there is no route to draw. Without
        /// either, the activity cannot hide a visit and is no source.
        init?(day: Int, hasRoute: Bool, matched: [ActivityMapAPI.MatchedPlace]?) {
            guard hasRoute || matched != nil else { return nil }
            self.init(day: day, places: matched)
        }
    }
    struct Place: Identifiable, Sendable {
        let id: String
        let name: String
        let kind: ActivityMapAPI.PlaceKind
        let elevationM: Double?
        var visits = 1
    }
    /// A place with several kinds counts as peak, then pass, then hut.
    static let kindOrder: [ActivityMapAPI.PlaceKind] = [.peak, .pass, .hut]

    /// Highest first; places of unknown height last.
    let places: [Place]
    /// First recorded visits, or nil when too much earlier history is unmatched.
    let firstVisits: Int?

    /// Distinct places of the year. `sources` comes from all years, so
    /// that first visits can be told from returns.
    init?(_ sources: [Source], in recap: YearRecap) {
        var seenBefore = Set<String>(), found: [String: Place] = [:], earlier = 0, unmatched = 0
        for source in sources where source.day <= recap.last {
            if source.day < recap.first {
                earlier += 1
                if source.places == nil { unmatched += 1 }
                seenBefore.formUnion(source.places?.map(\.id) ?? [])
                continue
            }
            // One activity counts as one visit, however often it passes a place.
            var counted = Set<String>()
            for place in source.places ?? [] where counted.insert(place.id).inserted {
                if found[place.id] != nil { found[place.id]!.visits += 1; continue }
                found[place.id] = Place(id: place.id, name: place.name,
                                        kind: Self.kindOrder.first(where: place.kinds.contains) ?? .hut,
                                        elevationM: place.elevationM)
            }
        }
        guard !found.isEmpty else { return nil }
        places = found.values.sorted {
            let a = $0.elevationM ?? -1e6, b = $1.elevationM ?? -1e6
            return a == b ? $0.id < $1.id : a > b
        }
        firstVisits = earlier > 0 && Double(unmatched) / Double(earlier) <= 0.1
            ? found.keys.filter { !seenBefore.contains($0) }.count : nil
    }
}
