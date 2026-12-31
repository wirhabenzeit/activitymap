import Foundation
import Observation

/// The visible capability set differs from the generated declaration catalogue.
/// Compound tile queries occupy one bounded controller-cache entry per tile.
enum StatsDashboard {
    static let ids: [StatsTileID] = [.thisWeek, .monthVsLastMonth, .weeklyVolume,
        .yearToDate, .records, .activityCalendar,
        .sportMix, .countries, .distanceVsElevation]
    static let tiles = ids.compactMap { id in SharedStatsTiles.tiles.first { $0.id == id } }
    static func expandable(_ id: StatsTileID) -> Bool { ids.contains(id) }
    static func defaultOption(_ id: StatsTileID) -> StatsToggleOption? {
        tiles.first { $0.id == id }?.toggle?.options.first
    }
}

nonisolated enum StatsDashboardResult: Equatable, Sendable {
    case week(StatsThisWeek, typical: StatsTypicalWeek)
    case volume(StatsPeriodComparison, starts: [Int], values: [Double], averages: [StatsHistoryRange: [StatsPoint]], buckets: [StatsHistoryRange: [StatsHistoryBucket]], activities: [StatsActivity])
    case comparison(StatsPeriodComparison, current: [StatsPoint], previous: [StatsPoint], band: StatsComparisonBand?, projection: StatsYearProjection?, explorer: StatsComparisonExplorer)
    case records(StatsRecords, allTime: StatsRecords, best30: [StatsMetric: StatsBestDays])
    case calendar(rolling: StatsCalendarSnapshot, years: [Int: StatsCalendarSnapshot])
    case mix([StatsShare], hours: Double, breakdown: [ActivityCategory: StatsTotals])
    case countries(VisitedCountries, thisYear: VisitedCountries)
    case hilliness(StatsClimbing, activities: [StatsHillPoint], explorer: StatsHillinessExplorer)
    case unsupported
}

nonisolated struct StatsCalendarSnapshot: Equatable, Sendable {
    let days: [Int: StatsCalendarDay]
    let months: [StatsCalendarMonth]
}

nonisolated struct StatsComparisonBand: Equatable, Sendable {
    struct Point: Identifiable, Equatable, Sendable {
        let x: Int
        let low: Double
        let high: Double
        let count: Int
        var id: Int { x }
    }
    let monthly: Bool
    let count: Int
    let first: Int
    let last: Int
    let points: [Point]
    /// Plain wording on the face; inspection and accessibility give the exact definition.
    var label: String { monthly ? "Shaded: typical range of \(count) past months" : "Shaded: range of \(count) past years" }
}

nonisolated extension StatsEngine {
    func comparisonBand(today: Int, metric: StatsMetric, monthly: Bool) -> StatsComparisonBand? {
        guard let earliest = activities.map(\.day).min(), earliest < today else { return nil }
        func startOf(_ day: Int) -> Int {
            let c = StatsDates.parts(day)
            return StatsDates.start(year: c.year!, month: monthly ? c.month! : 1)
        }
        func next(_ day: Int) -> Int {
            let c = StatsDates.parts(day)
            return monthly ? StatsDates.start(year: c.year!, month: c.month! + 1) : StatsDates.start(year: c.year! + 1)
        }
        let first = earliest == startOf(earliest) ? earliest : next(startOf(earliest))
        let end = startOf(today)
        guard first < end else { return nil }
        var samples: [Int: [Double]] = [:], start = first, count = 0
        while start < end {
            count += 1
            let limit = next(start)
            let cumulative = cumulativeByDay(metric: metric, first: start, last: limit - 1)
            if monthly {
                samples[0, default: []].append(0)
                // Shorter months retain their final total through day 31.
                for x in 1...31 { samples[x, default: []].append(cumulative[min(x, cumulative.count) - 1]) }
            } else {
                let year = StatsDates.parts(start).year!
                for x in 0..<366 {
                    let c = StatsDates.parts(StatsDates.start(year: 2000) + x), month = c.month!
                    let length = StatsDates.start(year: year, month: month + 1) - StatsDates.start(year: year, month: month)
                    // Match Feb 29 to Feb 28 in non-leap years, as in same-date comparisons.
                    let day = StatsDates.start(year: year, month: month, date: min(c.day!, length))
                    samples[x, default: []].append(cumulative[day - start])
                }
            }
            start = limit
        }
        guard count >= 2 else { return nil }
        func quantile(_ sorted: [Double], _ p: Double) -> Double {
            let index = Double(sorted.count - 1) * p, lower = Int(floor(index)), upper = Int(ceil(index))
            return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - Double(lower))
        }
        let points: [StatsComparisonBand.Point] = samples.keys.sorted().compactMap { x in
            let values = samples[x]!.sorted()
            guard values.count >= 2 else { return nil }
            return .init(x: x, low: quantile(values, monthly ? 0.05 : 0), high: quantile(values, monthly ? 0.95 : 1), count: values.count)
        }
        return .init(monthly: monthly, count: count, first: first, last: end - 1, points: points)
    }

    func dashboard(_ tile: StatsTileID, option: StatsToggleOption?, today: Int) -> StatsDashboardResult {
        let metric = option.flatMap { StatsMetric(rawValue: $0.rawValue) } ?? .distance
        let date = StatsDates.parts(today), year = date.year!, month = date.month!
        switch tile {
        case .thisWeek: return .week(thisWeek(today: today, metric: metric), typical: typicalWeek(today: today))
        case .weeklyVolume:
            let series = weeklyVolume(today: today, metric: metric)
            let averages = Dictionary(uniqueKeysWithValues: StatsHistoryRange.allCases.map {
                ($0, volumeHistoryAverage(today: today, metric: metric, range: $0))
            })
            return .volume(fourWeekVolume(today: today, metric: metric), starts: series.weekStarts,
                           values: series.values, averages: averages,
                           buckets: Dictionary(uniqueKeysWithValues: StatsHistoryRange.allCases.map {
                               ($0, volumeHistory(today: today, metric: metric, range: $0))
                           }), activities: activities)
        case .monthVsLastMonth:
            let first = StatsDates.start(year: year, month: month)
            let previous = StatsDates.start(year: year, month: month - 1)
            func points(_ first: Int, _ last: Int) -> [StatsPoint] {
                [.init(x: 0, y: 0)] + cumulativeByDay(metric: metric, first: first, last: last)
                    .enumerated().map { .init(x: $0.offset + 1, y: $0.element) }
            }
            let band = comparisonBand(today: today, metric: metric, monthly: true)
            return .comparison(monthComparison(today: today, metric: metric),
                               current: points(first, today), previous: points(previous, first - 1), band: band, projection: nil,
                               explorer: .month(monthExplorer(today: today, metric: metric, band: band)))
        case .yearToDate:
            let band = comparisonBand(today: today, metric: metric, monthly: false)
            let projection = yearProjection(today: today, metric: metric)
            return .comparison(yearToDate(today: today, metric: metric),
                current: cumulativeYearPoints(metric: metric, year: year, last: today),
                previous: cumulativeYearPoints(metric: metric, year: year - 1, last: StatsDates.start(year: year) - 1), band: band, projection: projection,
                explorer: .year(yearExplorer(today: today, metric: metric, band: band, projection: projection)))
        case .records: return .records(records(today: today), allTime: records(today: today, range: .allTime),
            best30: Dictionary(uniqueKeysWithValues: [StatsMetric.distance, .time, .elevation].map { ($0, best30Days(today: today, metric: $0)) }))
        case .activityCalendar:
            let firstYear = StatsDates.parts(min(today, activities.map(\.day).min() ?? today)).year!
            let years = Dictionary(uniqueKeysWithValues: (firstYear...year).map { value in
                let first = StatsDates.start(year: value), last = min(today, StatsDates.start(year: value + 1) - 1)
                return (value, StatsCalendarSnapshot(days: calendarDays(first: first, last: last), months: calendarMonths(today: last, first: first)))
            })
            return .calendar(rolling: .init(days: activityCalendar(today: today), months: calendarMonths(today: today)), years: years)
        case .sportMix:
            let range: StatsWindow = option == .allTime ? .allTime : .currentYear
            let first = range == .allTime ? activities.map(\.day).min() ?? today : StatsDates.start(year: year)
            return .mix(sportMix(today: today, range: range), hours: sum(.time, first: first, last: today), breakdown: sportBreakdown(first: first, last: today))
        case .countries:
            let thisYear = VisitedCountries(activities, first: StatsDates.start(year: year), last: today)
            return .countries(option == .currentYear ? thisYear : VisitedCountries(activities, first: .min, last: today), thisYear: thisYear)
        case .distanceVsElevation: return .hilliness(climbing(today: today), activities: hilliestActivities(today: today), explorer: hillinessExplorer(today: today))
        case .yearPace, .typicalWeek, .totals, .best30Days, .restDays, .consistency, .speedTrend: return .unsupported
        }
    }
}

/// Every published face is tagged with its scope and exact choice. Filtering,
/// sign-out or a day rollover cannot briefly display the previous scope's values.
/// A new library revision alone keeps them until their replacements are ready.
struct StatsDashboardSource: Equatable {
    let scope: Int
    let revision: Int
    let filters: StatsFilterScope
    let today: Int
    init(_ store: ActivityStore) {
        scope = store.mapContext.scopeRevision; revision = store.activitiesRevision
        filters = StatsFilterScope(store); today = store.stats.reportingDay
    }
    /// The same account, filters and day: only the library may have changed.
    func showsSameView(as other: Self) -> Bool {
        scope == other.scope && filters == other.filters && today == other.today
    }
}
struct StatsDashboardRequest: Equatable {
    let source: StatsDashboardSource
    let choices: [StatsTileID: StatsToggleOption]
    let canLoad: Bool
}

/// Keep values and their units/period together while a new choice calculates.
struct StatsDashboardFace {
    let option: StatsToggleOption?
    let result: StatsDashboardResult
    /// Changes only with the values, so a refresh that recalculates the same
    /// result does not redraw its tile.
    let version: Int
}

/// Inspection choices outlive a detail destination and are shared with its source tile.
@MainActor @Observable final class StatsTileInspection {
    var volumeRange = StatsHistoryRange.weeks
    /// The selected bucket's start day for the current grouping; nil follows the latest.
    var volumePeriod: Int?
    /// Comparison month or year, as its start day; nil compares with the previous one.
    var monthComparison: Int?
    var yearComparison: Int?
    var hillinessSport: ActivityCategory?
    var hillinessMonth: Int?
    var calendarWeek: Int?
    var calendarDay: Int?
    var monthDay: Int?
    var yearMonth: Int?
    var recordsRange = StatsToggleOption.currentYear
}

/// Opens an activity, with the ids of the list it stands in.
typealias StatsOpenActivity = (_ id: Int, _ among: [Int]) -> Void

@MainActor @Observable final class StatsDashboardState {
    private var inspections = Dictionary(uniqueKeysWithValues: StatsDashboard.ids.map { ($0, StatsTileInspection()) })
    func inspection(_ id: StatsTileID) -> StatsTileInspection? { inspections[id] }
    var inspectedActivityID: Int?
    /// The rows of the list the activity was opened from, in their order.
    private(set) var inspectionSequence: [Int] = []
    func inspect(_ id: Int, among ids: [Int]) {
        inspectionSequence = ids
        inspectedActivityID = id
    }
    func resetInspection() {
        inspectedActivityID = nil
        expandedTile = nil
        inspections = Dictionary(uniqueKeysWithValues: StatsDashboard.ids.map { ($0, StatsTileInspection()) })
    }
    var choices: [StatsTileID: StatsToggleOption] = [:]
    var expandedTile: StatsTileID? {
        // Every way of leaving a focus page, including the interactive pop
        // gesture, ends its activity inspection rather than handing it to
        // the dashboard.
        didSet { if expandedTile != oldValue { inspectedActivityID = nil } }
    }
    private(set) var completedTiles: Set<StatsTileID> = []
    private struct Entry {
        let source: StatsDashboardSource
        let option: StatsToggleOption?
        let result: StatsDashboardResult
        let version: Int
    }
    @ObservationIgnored private var lastVersion = 0
    private var entries: [StatsTileID: Entry] = [:]
    func option(_ id: StatsTileID) -> StatsToggleOption? { choices[id] ?? StatsDashboard.defaultOption(id) }
    func select(_ option: StatsToggleOption, for tile: StatsTileDefinition) {
        guard tile.toggle?.options.contains(option) == true else { return }
        choices[tile.id] = option
    }
    func toggleExpansion(_ id: StatsTileID) {
        guard StatsDashboard.expandable(id) else { return }
        expandedTile = expandedTile == id ? nil : id
    }
    func result(_ id: StatsTileID, source: StatsDashboardSource) -> StatsDashboardResult? {
        guard let entry = entries[id], entry.source == source, entry.option == option(id) else { return nil }
        return entry.result
    }
    func face(_ id: StatsTileID, source: StatsDashboardSource) -> StatsDashboardFace? {
        // Filter, day and account changes hide obsolete values immediately. A
        // sync keeps them on screen until the new ones replace them in place.
        guard let entry = entries[id], entry.source.showsSameView(as: source) else { return nil }
        return StatsDashboardFace(option: entry.option, result: entry.result, version: entry.version)
    }
    private func nextVersion() -> Int { lastVersion += 1; return lastVersion }
    func load(store: ActivityStore, request: StatsDashboardRequest) async {
        guard request.canLoad else { return }
        // Tiles already showing this view change together, once all are ready.
        var refreshed: [StatsTileID: Entry] = [:]
        for id in StatsDashboard.ids {
            guard !Task.isCancelled, StatsDashboardSource(store) == request.source, choices == request.choices else { return }
            if result(id, source: request.source) != nil { continue }
            let option = option(id)
            guard case .dashboard(let result) = await store.stats.result(.dashboard(id, option), for: store),
                  !Task.isCancelled, StatsDashboardSource(store) == request.source, choices == request.choices else { return }
            let shown = entries[id].flatMap { $0.option == option && $0.source.showsSameView(as: request.source) ? $0 : nil }
            if let shown {
                refreshed[id] = Entry(source: request.source, option: option, result: result,
                                      version: shown.result == result ? shown.version : nextVersion())
            } else {
                entries[id] = Entry(source: request.source, option: option, result: result, version: nextVersion())
            }
            completedTiles.insert(id)
        }
        if !refreshed.isEmpty { entries.merge(refreshed) { $1 } }
    }
}

/// Calendar coordinates are wall-clock dates; never format them in the viewer's timezone.
enum StatsDisplay {
    /// Explicit ticks let labels use the actual interval after unit conversion.
    static func axisTicks(maximum: Double, count: Int = 3) -> [Double] {
        guard maximum.isFinite, maximum > 0, count > 0 else { return [0] }
        let raw = maximum / Double(count)
        let power = pow(10, floor(log10(raw)))
        let error = raw / power
        let factor = error >= sqrt(50) ? 10.0 : error >= sqrt(10) ? 5.0 : error >= sqrt(2) ? 2.0 : 1.0
        let step = factor * power
        return (0...Int(floor(maximum / step))).map { Double($0) * step }
    }
    static func compactAxis(_ value: Double, step: Double, locale: Locale = .current) -> String {
        let scale = abs(value) >= 1000 ? 1000.0 : 1.0
        let interval = abs(step) / scale
        let decimals = interval.isFinite && interval > 0 ? min(12, max(0, Int(ceil(-log10(interval))))) : 0
        let scaled = value / scale
        let factor = pow(10, Double(decimals))
        let rounded = (scaled * factor).rounded(.toNearestOrAwayFromZero) / factor
        let text = (rounded == 0 ? 0 : rounded).formatted(.number.precision(.fractionLength(0...decimals)).locale(locale))
        return text + (scale == 1000 ? "k" : "")
    }
    static func number(_ value: Double, decimals: Int = 0, locale: Locale = .current) -> String {
        value.formatted(.number.precision(.fractionLength(decimals)).locale(locale))
    }
    static func value(_ value: Double, metric: StatsMetric, units: UnitSystem = .metric, locale: Locale = .current) -> String {
        number(metric.displayValue(value, units: units), decimals: metric == .time && abs(value) < 10 ? 1 : 0, locale: locale)
    }
    static func measurement(_ value: Double, metric: StatsMetric, units: UnitSystem = .metric, locale: Locale = .current) -> String {
        "\(self.value(value, metric: metric, units: units, locale: locale)) \(metric == .count ? "activities" : metric.displayUnit(units: units))"
    }
    static func weekday(_ day: Int, locale: Locale = .current, width: Date.FormatStyle.Symbol.Weekday = .abbreviated) -> String {
        StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).weekday(width))
    }
    static func date(_ day: Int, locale: Locale = .current, dateFormat: PreferredDateFormat = .system) -> String {
        Formatters.shortDate(StatsDates.date(day), timeZone: .gmt, locale: locale, dateFormat: dateFormat)
    }
    /// Day and month without the year, e.g. "28 Sep".
    static func shortDate(_ day: Int, locale: Locale = .current) -> String {
        StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated).day())
    }
    /// A whole month, e.g. "Oct 2026", for monthly bars and readouts.
    static func month(_ day: Int, locale: Locale = .current) -> String {
        StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated).year())
    }
    static func option(_ option: StatsToggleOption) -> String {
        switch option {
        case .distance: "Distance"
        case .time: "Moving time"
        case .elevation: "Elevation"
        case .count: "Activities"
        case .sport: "Sport"
        case .last12Weeks: "12 weeks"
        case .last52Weeks: "52 weeks"
        case .currentYear: "This year"
        case .allTime: "All time"
        default: option.rawValue
        }
    }
}
