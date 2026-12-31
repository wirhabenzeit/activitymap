import SwiftUI

/// Expanded Stats pages. Each one connects a headline, a chart of selectable
/// periods, the activities in the selected period and an optional data table,
/// as the web's explorers do. Selections live in `StatsTileInspection`, so they
/// survive opening an activity and returning.

private let referenceYear = 2000

private func valueText(_ value: Double, metric: StatsMetric, units: UnitSystem, locale: Locale) -> String {
    StatsDisplay.measurement(value, metric: metric, units: units, locale: locale)
}

/// Chart axis labels use the display unit and the tick interval in that unit.
private func axisText(_ value: Double, step: Double, metric: StatsMetric, units: UnitSystem, locale: Locale) -> String {
    StatsDisplay.compactAxis(metric.displayValue(value, units: units), step: metric.displayValue(step, units: units), locale: locale)
}

/// Catalogue copy as a plain string for the explorer parts, which take verbatim text.
private func text(_ resource: LocalizedStringResource) -> String { String(localized: resource) }

private func activityCount(_ count: Int, locale: Locale) -> String {
    text(AppMessages.selectionCount(count, locale: locale))
}

extension StatsMetric {
    func name(locale: Locale) -> String {
        let resource: LocalizedStringResource = switch self {
        case .count: AppMessages.statsMetricCount(locale: locale)
        case .distance: AppMessages.statsMetricDistance(locale: locale)
        case .elevation: AppMessages.statsMetricElevation(locale: locale)
        case .time: AppMessages.statsMetricTime(locale: locale)
        }
        return text(resource)
    }
}

private extension StatsMetric {
    /// The headline's number and unit, split so the unit can be set small.
    func headline(_ value: Double, units: UnitSystem, locale: Locale) -> (value: String, unit: String) {
        (StatsDisplay.value(value, metric: self, units: units, locale: locale),
         self == .count ? text(AppMessages.statsExplorerUnitActivities(locale: locale)) : displayUnit(units: units))
    }
    /// Chart series titles place the metric name mid-phrase.
    func lowercasedName(locale: Locale) -> String { name(locale: locale).lowercased(with: locale) }
}

/// One complete sentence per outcome; the difference is never assembled from fragments.
private func comparisonSentence(difference: Double, amount: String, roundsToZero: Bool, period: String, locale: Locale) -> String {
    if difference == 0 { return text(AppMessages.statsExplorerLevel(period, locale: locale)) }
    if roundsToZero { return text(AppMessages.statsExplorerAboutLevel(period, locale: locale)) }
    return text(difference > 0 ? AppMessages.statsExplorerAhead(amount, period, locale: locale)
                : AppMessages.statsExplorerBehind(amount, period, locale: locale))
}

// MARK: - Volume

struct StatsVolumeExplorer: View {
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    private var units: UnitSystem { preferences?.units ?? .metric }
    @Environment(\.locale) private var locale
    @Environment(\.statsTileInspection) private var inspection
    let history: [StatsHistoryRange: [StatsHistoryBucket]]
    let averages: [StatsHistoryRange: [StatsPoint]]
    let activities: [StatsActivity]
    let metric: StatsMetric
    @Binding var range: StatsHistoryRange
    let openActivity: StatsOpenActivity
    @State private var localPeriod: Int?

    private var saved: Int? {
        get { if let inspection { return inspection.volumePeriod } else { return localPeriod } }
        nonmutating set { if let inspection { inspection.volumePeriod = newValue } else { localPeriod = newValue } }
    }
    private var buckets: [StatsHistoryBucket] { history[range] ?? [] }
    private var selectedIndex: Int? {
        guard !buckets.isEmpty else { return nil }
        return buckets.firstIndex { $0.start == saved } ?? buckets.count - 1
    }
    private var sports: [ActivityCategory] {
        ActivityCategory.allCases.filter { sport in buckets.contains { ($0.bySport[sport] ?? 0) > 0 } }
    }
    private var dashedLabel: LocalizedStringResource {
        switch range {
        case .weeks: AppMessages.statsExplorerVolumeDashedWeeks(locale: locale)
        case .months: AppMessages.statsExplorerVolumeDashedMonths(locale: locale)
        case .years: AppMessages.statsExplorerVolumeDashedYears(locale: locale)
        }
    }
    private var chartHeading: LocalizedStringResource {
        switch range {
        case .weeks: AppMessages.statsExplorerVolumeByWeek(locale: locale)
        case .months: AppMessages.statsExplorerVolumeByMonth(locale: locale)
        case .years: AppMessages.statsExplorerVolumeByYear(locale: locale)
        }
    }
    private var periodHeader: LocalizedStringResource {
        switch range {
        case .weeks: AppMessages.statsExplorerHeaderWeek(locale: locale)
        case .months: AppMessages.statsExplorerHeaderMonth(locale: locale)
        case .years: AppMessages.statsExplorerHeaderYear(locale: locale)
        }
    }
    private func caption(from: String, to: String) -> String {
        let resource: LocalizedStringResource = switch range {
        case .weeks: AppMessages.statsExplorerVolumeCaptionWeeks(from, to, locale: locale)
        case .months: AppMessages.statsExplorerVolumeCaptionMonths(from, to, locale: locale)
        case .years: AppMessages.statsExplorerVolumeCaptionYears(from, to, locale: locale)
        }
        return text(resource)
    }

    private func label(_ bucket: StatsHistoryBucket) -> String {
        switch range {
        case .weeks: text(AppMessages.statsExplorerWeekOf(StatsDisplay.shortDate(bucket.start, locale: locale), locale: locale))
        case .months: StatsDisplay.month(bucket.start, locale: locale)
        case .years: String(StatsDates.parts(bucket.start).year!)
        }
    }
    private func tick(_ bucket: StatsHistoryBucket) -> String {
        switch range {
        case .weeks: StatsDisplay.shortDate(bucket.start, locale: locale)
        case .months: StatsDates.date(bucket.start).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated))
        case .years: String(StatsDates.parts(bucket.start).year!)
        }
    }
    private func total(_ bucket: StatsHistoryBucket) -> String { valueText(bucket.total, metric: metric, units: units, locale: locale) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let selectedIndex, let first = buckets.first, let last = buckets.last {
                let bucket = buckets[selectedIndex]
                let headline = metric.headline(buckets.reduce(0) { $0 + $1.total }, units: units, locale: locale)
                let format = preferences?.dateFormat ?? .system
                StatsExplorerHeadline(value: headline.value, unit: headline.unit,
                                      caption: caption(from: StatsDisplay.date(first.start, locale: locale, dateFormat: format), to: StatsDisplay.date(last.end, locale: locale, dateFormat: format)))
                StatsRangePicker(title: text(AppMessages.statsExplorerVolumeGrouping(locale: locale)), ranges: StatsHistoryRange.allCases, selection: $range, label: \.label)
                VStack(alignment: .leading, spacing: 8) {
                    Text(chartHeading).font(.subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader)
                    chart(selectedIndex)
                    StatsSportLegend(categories: sports)
                    if !(averages[range] ?? []).isEmpty {
                        Text(dashedLabel).font(.caption).foregroundStyle(.secondary)
                    }
                    Text(AppMessages.statsExplorerVolumeFadedNote(locale: locale)).font(.caption).foregroundStyle(.secondary)
                }
                StatsExplorerActivities(
                    heading: text(AppMessages.statsExplorerPeriodHeading(label(bucket), total(bucket), activityCount(inPeriod(bucket).count, locale: locale), locale: locale)),
                    activities: inPeriod(bucket), metric: metric, identifierPrefix: "stats-volume-activity-", openActivity: openActivity,
                    step: { offset in saved = buckets[min(max(0, selectedIndex + offset), buckets.count - 1)].start },
                    canStep: (selectedIndex > 0, selectedIndex < buckets.count - 1))
                StatsExplorerData { table }
            }
        }
        .onChange(of: range) { saved = nil }
    }

    private func inPeriod(_ bucket: StatsHistoryBucket) -> [StatsActivity] {
        activities.filter { $0.day >= bucket.start && $0.day <= bucket.end }
    }

    private func chart(_ selectedIndex: Int) -> some View {
        let count = buckets.count
        let stride = max(1, Int((Double(count) / 4).rounded(.up)))
        let ticks = buckets.indices.filter { $0 % stride == 0 }.map { StatsExplorerTick(x: Double($0) + 0.5, label: tick(buckets[$0])) }
        let trend = (averages[range] ?? []).compactMap { point in
            buckets.firstIndex { $0.start == point.x }.map { (x: Double($0) + 0.5, y: point.y) }
        }
        return StatsExplorerChart(
            columns: buckets.enumerated().map { index, bucket in
                .init(key: bucket.start, label: label(bucket), tickLabel: tick(bucket), x1: Double(index) + 0.1, x2: Double(index) + 0.9,
                      values: bucket.bySport, incomplete: bucket.incomplete)
            },
            domain: 0...Double(count), ticks: ticks, selected: buckets[selectedIndex].start,
            select: { saved = $0 }, trend: trend,
            formatValue: { valueText($0, metric: metric, units: units, locale: locale) },
            formatAxis: { axisText($0, step: $1, metric: metric, units: units, locale: locale) })
            .accessibilityIdentifier("stats-volume-chart")
    }

    private var table: some View {
        StatsExplorerTable(title: text(AppMessages.statsExplorerVolumeTableTitle(locale: locale)),
                           headers: [text(periodHeader)] + sports.map(\.name) + [text(AppMessages.statsExplorerTotal(locale: locale))],
                           rows: Array(buckets.reversed()), note: text(AppMessages.statsExplorerVolumeTableNote(locale: locale))) { bucket in
            let period = range == .weeks ? StatsDisplay.date(bucket.start, locale: locale, dateFormat: preferences?.dateFormat ?? .system) : label(bucket)
            Button { saved = bucket.start } label: {
                Text(bucket.incomplete ? text(AppMessages.statsExplorerIncomplete(period, locale: locale)) : period)
                    .frame(minHeight: 32, alignment: .leading)
            }
            .buttonStyle(.plain).foregroundStyle(bucket.start == buckets[selectedIndex ?? 0].start ? AppTheme.accent : .primary)
            .accessibilityAddTraits(bucket.start == buckets[selectedIndex ?? 0].start ? .isSelected : [])
            ForEach(sports) { sport in
                Text(valueText(bucket.bySport[sport] ?? 0, metric: metric, units: units, locale: locale))
                    .accessibilityLabel(Text(AppMessages.statsExplorerSportPeriod(sport.name, label(bucket), locale: locale)))
            }
            Text(total(bucket)).fontWeight(.semibold)
        }
    }
}

extension StatsHistoryBucket: Identifiable { var id: Int { start } }

// MARK: - Month

struct StatsMonthExplorerView: View {
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    private var units: UnitSystem { preferences?.units ?? .metric }
    @Environment(\.locale) private var locale
    @Environment(\.statsTileInspection) private var inspection
    @AppStorage("stats.month-typical-range") private var showRange = true
    let explorer: StatsMonthExplorer
    let metric: StatsMetric
    let today: Int
    let openActivity: StatsOpenActivity
    @State private var localDay: Int?
    @State private var localComparison: Int?

    private var savedDay: Int? {
        get { if let inspection { return inspection.monthDay } else { return localDay } }
        nonmutating set { if let inspection { inspection.monthDay = newValue } else { localDay = newValue } }
    }
    private var savedComparison: Int? {
        get { if let inspection { return inspection.monthComparison } else { return localComparison } }
        nonmutating set { if let inspection { inspection.monthComparison = newValue } else { localComparison = newValue } }
    }
    private var days: [StatsMonthRhythmDay] { explorer.rhythm.days }
    private var current: StatsPeriodHistoryComparison { explorer.rows[0] }
    private var comparison: StatsPeriodHistoryComparison {
        explorer.rows.dropFirst().first { $0.start == savedComparison } ?? explorer.rows[1]
    }
    private var selectedDay: StatsMonthRhythmDay {
        if let day = days.first(where: { $0.day == savedDay && $0.day <= today }) { return day }
        return days.last { !$0.activities.isEmpty && $0.day <= today } ?? days.first { $0.day == today } ?? days[0]
    }
    private var sports: [ActivityCategory] {
        ActivityCategory.allCases.filter { sport in days.contains { ($0.bySport[sport] ?? 0) > 0 } }
    }
    private func longMonth(_ day: Int) -> String {
        StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.wide).year())
    }
    private func monthName(_ day: Int) -> String {
        StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated))
    }
    private func measure(_ value: Double) -> String { valueText(value, metric: metric, units: units, locale: locale) }
    private var sentence: String {
        let name = StatsDates.date(comparison.start).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.wide))
        let difference = current.elapsed - comparison.elapsed
        return comparisonSentence(
            difference: difference, amount: measure(abs(difference)),
            roundsToZero: StatsDisplay.value(abs(difference), metric: metric, units: units, locale: locale).allSatisfy({ "0.,\u{a0} ".contains($0) }),
            period: name, locale: locale)
    }
    private var rangeExplanation: String {
        guard let band = explorer.band else { return text(AppMessages.statsExplorerMonthRangeUnavailable(locale: locale)) }
        let format = preferences?.dateFormat ?? .system
        return text(AppMessages.statsExplorerMonthRangeExplanation(
            band.count, StatsDisplay.date(band.first, locale: locale, dateFormat: format), StatsDisplay.date(band.last, locale: locale, dateFormat: format),
            StatsDisplay.shortDate(today, locale: locale), locale: locale))
    }

    var body: some View {
        let headline = metric.headline(current.elapsed, units: units, locale: locale)
        let day = selectedDay
        VStack(alignment: .leading, spacing: 16) {
            StatsExplorerHeadline(value: headline.value, unit: headline.unit,
                                  caption: text(AppMessages.statsExplorerMonthCaption(longMonth(current.start), StatsDisplay.shortDate(today, locale: locale), locale: locale)), note: sentence)
            controls
            VStack(alignment: .leading, spacing: 8) {
                chart(day)
                StatsSportLegend(categories: sports)
            }
            StatsExplorerActivities(
                heading: text(AppMessages.statsExplorerPeriodHeading(StatsDisplay.shortDate(day.day, locale: locale), measure(day.bySport.values.reduce(0, +)), activityCount(day.activities.count, locale: locale), locale: locale)),
                activities: day.activities, metric: metric, identifierPrefix: "stats-month-activity-", openActivity: openActivity,
                emptyText: text(AppMessages.statsExplorerMonthEmptyDay(locale: locale)),
                step: { offset in
                    let reachable = days.filter { $0.day <= today }
                    if let index = reachable.firstIndex(where: { $0.day == day.day }) {
                        savedDay = reachable[min(max(0, index + offset), reachable.count - 1)].day
                    }
                },
                canStep: (day.day > (days.first?.day ?? day.day), day.day < min(today, days.last?.day ?? day.day)))
            StatsExplorerData { table }
        }
    }

    private var controls: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { comparisonPicker; Spacer(minLength: 0); StatsHistoricalRangeControl(isOn: $showRange, explanation: rangeExplanation) }
            VStack(alignment: .leading, spacing: 0) { comparisonPicker; StatsHistoricalRangeControl(isOn: $showRange, explanation: rangeExplanation) }
        }
    }
    private var comparisonPicker: some View {
        StatsComparisonPicker(title: text(AppMessages.statsExplorerMonthComparison(locale: locale)),
                              options: explorer.rows.dropFirst().map { ($0.start, longMonth($0.start)) },
                              selection: Binding(get: { comparison.start }, set: { savedComparison = $0 }),
                              identifier: "stats-month-comparison")
    }

    private func chart(_ day: StatsMonthRhythmDay) -> some View {
        let count = days.count
        let lines: [StatsExplorerLine] = [(current, true), (comparison, false)].map { row, isCurrent in
            .init(key: String(row.start), label: isCurrent ? monthName(row.start) : monthName(row.start), current: isCurrent,
                  points: (explorer.lines[row.start] ?? []).map { (x: Double($0.x), y: $0.y) })
        }
        let band = showRange ? (explorer.band?.points.filter { $0.x <= count }.map { StatsExplorerBandPoint(x: Double($0.x), low: $0.low, high: $0.high) } ?? []) : []
        let monthLabel = monthName(current.start)
        let ticks = [1, 8, 15, 22, 29].filter { $0 <= count }.map { StatsExplorerTick(x: Double($0), label: String($0)) }
        return StatsExplorerChart(
            lineTitle: text(AppMessages.statsExplorerAccumulated(metric.name(locale: locale), locale: locale)),
            barTitle: text(AppMessages.statsExplorerDaily(metric.lowercasedName(locale: locale), locale: locale)),
            lines: lines, band: band,
            columns: days.enumerated().map { index, item in
                .init(key: item.day, label: "\(monthLabel) \(index + 1)", tickLabel: String(index + 1), x1: Double(index) + 0.6, x2: Double(index) + 1.4,
                      values: item.bySport, disabled: item.day > today)
            },
            domain: 0...(Double(count) + 0.5), ticks: ticks, selected: day.day,
            select: { savedDay = $0 },
            boundary: (Double(StatsDates.parts(today).day!) + 0.5, text(AppMessages.statsExplorerAsOf(StatsDisplay.shortDate(today, locale: locale), locale: locale))),
            formatValue: measure,
            formatAxis: { axisText($0, step: $1, metric: metric, units: units, locale: locale) })
            .accessibilityIdentifier("stats-month-chart")
    }

    private var table: some View {
        StatsExplorerTable(title: text(AppMessages.statsExplorerMonthTableTitle(locale: locale)),
                           headers: [text(AppMessages.statsExplorerHeaderMonth(locale: locale)),
                                     text(AppMessages.statsExplorerMonthThroughDay(String(StatsDates.parts(today).day!), locale: locale)),
                                     text(AppMessages.statsExplorerMonthFull(locale: locale))],
                           rows: explorer.rows, note: text(AppMessages.statsExplorerMonthTableNote(locale: locale))) { row in
            if row.start == current.start {
                Text(AppMessages.statsExplorerSoFar(longMonth(row.start), locale: locale)).fontWeight(.medium).frame(minHeight: 32, alignment: .leading)
            } else {
                Button { savedComparison = row.start } label: {
                    Text(row.start == comparison.start ? text(AppMessages.statsExplorerComparing(longMonth(row.start), locale: locale)) : longMonth(row.start)).frame(minHeight: 32, alignment: .leading)
                }
                .buttonStyle(.plain).foregroundStyle(row.start == comparison.start ? AppTheme.accent : .primary)
                .accessibilityLabel(Text(AppMessages.statsExplorerCompare(longMonth(row.start), locale: locale)))
                .accessibilityAddTraits(row.start == comparison.start ? .isSelected : [])
            }
            Text(measure(row.elapsed))
            Text(row.start == current.start ? "—" : measure(row.total)).foregroundStyle(.secondary)
        }
    }
}
extension StatsPeriodHistoryComparison: Identifiable { var id: Int { start } }

// MARK: - Year

struct StatsYearExplorerView: View {
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    private var units: UnitSystem { preferences?.units ?? .metric }
    @Environment(\.locale) private var locale
    @Environment(\.statsTileInspection) private var inspection
    @AppStorage("stats.year-typical-range") private var showRange = true
    let explorer: StatsYearExplorer
    let metric: StatsMetric
    let today: Int
    let openActivity: StatsOpenActivity
    @State private var localMonth: Int?
    @State private var localComparison: Int?

    private var savedMonth: Int? {
        get { if let inspection { return inspection.yearMonth } else { return localMonth } }
        nonmutating set { if let inspection { inspection.yearMonth = newValue } else { localMonth = newValue } }
    }
    private var savedComparison: Int? {
        get { if let inspection { return inspection.yearComparison } else { return localComparison } }
        nonmutating set { if let inspection { inspection.yearComparison = newValue } else { localComparison = newValue } }
    }
    private var year: Int { StatsDates.parts(today).year! }
    private var current: StatsPeriodHistoryComparison { explorer.rows[0] }
    private var comparison: StatsPeriodHistoryComparison? {
        explorer.rows.dropFirst().first { $0.start == savedComparison } ?? explorer.rows.dropFirst().first
    }
    private var comparedYear: Int { comparison.map { StatsDates.parts($0.start).year! } ?? year - 1 }
    private var months: [StatsYearMonthRhythm] { explorer.months[comparedYear] ?? explorer.months[year - 1] ?? [] }
    private var selectedMonth: StatsYearMonthRhythm? {
        months.first { $0.start == savedMonth } ?? months.last
    }
    private var sports: [ActivityCategory] {
        ActivityCategory.allCases.filter { sport in
            months.contains { ($0.current[sport] ?? 0) > 0 || (comparison != nil && ($0.previous[sport] ?? 0) > 0) }
        }
    }
    private func measure(_ value: Double) -> String { valueText(value, metric: metric, units: units, locale: locale) }
    private func monthName(_ day: Int) -> String {
        StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated))
    }
    private func yearText(_ row: StatsPeriodHistoryComparison) -> String { String(StatsDates.parts(row.start).year!) }
    /// A comparison row's year with its states, each added as a complete phrase.
    private func rowLabel(_ row: StatsPeriodHistoryComparison) -> String {
        var label = yearText(row)
        if row.start == comparison?.start { label = text(AppMessages.statsExplorerComparing(label, locale: locale)) }
        if row.incomplete { label = text(AppMessages.statsExplorerPartialHistory(label, locale: locale)) }
        return label
    }
    private var sentence: String {
        guard let comparison else { return text(explorer.activities.isEmpty ? AppMessages.statsExplorerYearNoActivities(locale: locale) : AppMessages.statsExplorerYearFirst(locale: locale)) }
        let difference = current.elapsed - comparison.elapsed
        return comparisonSentence(
            difference: difference, amount: measure(abs(difference)),
            roundsToZero: StatsDisplay.value(abs(difference), metric: metric, units: units, locale: locale).allSatisfy({ "0.,\u{a0} ".contains($0) }),
            period: String(comparedYear), locale: locale)
    }
    private var rangeExplanation: String {
        guard let band = explorer.band else { return text(AppMessages.statsExplorerYearRangeUnavailable(locale: locale)) }
        return text(AppMessages.statsExplorerYearRangeExplanation(
            band.count, String(StatsDates.parts(band.first).year!), String(StatsDates.parts(band.last).year!),
            StatsDisplay.shortDate(today, locale: locale), locale: locale))
    }

    var body: some View {
        let headline = metric.headline(current.elapsed, units: units, locale: locale)
        VStack(alignment: .leading, spacing: 16) {
            StatsExplorerHeadline(value: headline.value, unit: headline.unit,
                                  caption: text(AppMessages.statsExplorerYearCaption(String(year), StatsDisplay.shortDate(today, locale: locale), locale: locale)), note: sentence)
            if comparison != nil { controls }
            if let month = selectedMonth {
                VStack(alignment: .leading, spacing: 8) {
                    chart(month)
                    StatsSportLegend(categories: sports)
                    if comparison != nil { Text(AppMessages.statsExplorerYearPairedBars(String(year), String(comparedYear), locale: locale)).font(.caption).foregroundStyle(.secondary) }
                    Text(AppMessages.statsExplorerYearCompletedNote(monthName(today), StatsDisplay.shortDate(today, locale: locale), locale: locale)).font(.caption).foregroundStyle(.secondary)
                    if let projection = explorer.projection {
                        let total = measure(projection.total), end = StatsDisplay.shortDate(StatsDates.start(year: year + 1) - 1, locale: locale)
                        Text(projection.seasonalYears > 0 ? AppMessages.statsExplorerYearExpectedSeasonal(total, end, locale: locale)
                             : AppMessages.statsExplorerYearExpectedAverage(total, end, locale: locale))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                let rows = activities(in: month)
                StatsExplorerActivities(
                    heading: text(AppMessages.statsExplorerPeriodHeading(StatsDisplay.month(month.start, locale: locale), measure(rows.reduce(0) { $0 + $1.value(metric) }), activityCount(rows.count, locale: locale), locale: locale)),
                    activities: rows, metric: metric, identifierPrefix: "stats-year-activity-", openActivity: openActivity,
                    emptyText: text(AppMessages.statsExplorerYearEmptyMonth(locale: locale)),
                    step: { offset in
                        if let index = months.firstIndex(where: { $0.start == month.start }) {
                            savedMonth = months[min(max(0, index + offset), months.count - 1)].start
                        }
                    },
                    canStep: (month.start != months.first?.start, month.start != months.last?.start))
            }
            StatsExplorerData { table }
        }
    }

    private func activities(in month: StatsYearMonthRhythm) -> [StatsActivity] {
        let end = min(today, StatsDates.start(year: StatsDates.parts(month.start).year!, month: StatsDates.parts(month.start).month! + 1) - 1)
        return explorer.activities.filter { $0.day >= month.start && $0.day <= end }
    }

    private var controls: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { comparisonPicker; Spacer(minLength: 0); StatsHistoricalRangeControl(isOn: $showRange, explanation: rangeExplanation) }
            VStack(alignment: .leading, spacing: 0) { comparisonPicker; StatsHistoricalRangeControl(isOn: $showRange, explanation: rangeExplanation) }
        }
    }
    private var comparisonPicker: some View {
        StatsComparisonPicker(title: text(AppMessages.statsExplorerYearComparison(locale: locale)), options: explorer.rows.dropFirst().map { ($0.start, yearText($0)) },
                              selection: Binding(get: { comparison?.start ?? 0 }, set: { savedComparison = $0 }),
                              identifier: "stats-year-comparison")
    }

    private func chart(_ selected: StatsYearMonthRhythm) -> some View {
        let origin = StatsDates.start(year: referenceYear)
        func offset(_ month: Int) -> Double { Double(StatsDates.start(year: referenceYear, month: month) - origin) }
        let lines: [StatsExplorerLine] = ([(current, true)] + (comparison.map { [($0, false)] } ?? [])).map { row, isCurrent in
            .init(key: String(row.start), label: yearText(row), current: isCurrent,
                  points: (explorer.lines[row.start] ?? []).map { (x: Double($0.x), y: $0.y) })
        }
        let date = StatsDates.parts(today)
        let cutoff = offset(date.month!) + Double(date.day!) - 1
        let ticks = months.indices.map { StatsExplorerTick(x: (offset($0 + 1) + offset($0 + 2) - 1) / 2, label: monthName(months[$0].start)) }
        return StatsExplorerChart(
            lineTitle: text(AppMessages.statsExplorerAccumulated(metric.name(locale: locale), locale: locale)),
            barTitle: text(comparison == nil ? AppMessages.statsExplorerMonthly(metric.lowercasedName(locale: locale), locale: locale)
                           : AppMessages.statsExplorerMonthlyCompared(metric.lowercasedName(locale: locale), String(year), String(comparedYear), locale: locale)),
            lines: lines,
            band: showRange ? (explorer.band?.points.map { StatsExplorerBandPoint(x: Double($0.x), low: $0.low, high: $0.high) } ?? []) : [],
            projection: explorer.projection?.points.map { (x: Double($0.x), y: $0.y) } ?? [],
            columns: months.enumerated().map { index, item in
                .init(key: item.start, label: "\(StatsDisplay.month(item.start, locale: locale))", tickLabel: monthName(item.start),
                      x1: offset(index + 1), x2: offset(index + 2) - 1, values: item.current,
                      previous: comparison == nil ? nil : item.previous, incomplete: item.inProgress)
            },
            domain: 0...365, ticks: ticks, selected: selected.start, select: { savedMonth = $0 },
            boundary: (min(365, cutoff + 0.5), text(AppMessages.statsExplorerAsOf(StatsDisplay.shortDate(today, locale: locale), locale: locale))),
            comparisonLabel: comparison == nil ? nil : String(comparedYear),
            formatValue: measure,
            formatAxis: { axisText($0, step: $1, metric: metric, units: units, locale: locale) })
            .accessibilityIdentifier("stats-year-chart")
    }

    private var table: some View {
        StatsExplorerTable(title: text(AppMessages.statsExplorerYearTableTitle(locale: locale)),
                           headers: [text(AppMessages.statsExplorerHeaderYear(locale: locale)),
                                     text(AppMessages.statsExplorerYearThrough(StatsDisplay.shortDate(today, locale: locale), locale: locale)),
                                     text(AppMessages.statsExplorerYearFull(locale: locale))],
                           rows: explorer.rows, note: text(AppMessages.statsExplorerYearTableNote(locale: locale))) { row in
            if row.start == current.start {
                Text(AppMessages.statsExplorerSoFar(yearText(row), locale: locale)).fontWeight(.medium).frame(minHeight: 32, alignment: .leading)
            } else {
                Button { savedComparison = row.start } label: {
                    Text(rowLabel(row))
                        .frame(minHeight: 32, alignment: .leading)
                }
                .buttonStyle(.plain).foregroundStyle(row.start == comparison?.start ? AppTheme.accent : .primary)
                .accessibilityLabel(Text(AppMessages.statsExplorerCompare(yearText(row), locale: locale)))
                .accessibilityAddTraits(row.start == comparison?.start ? .isSelected : [])
            }
            Text(measure(row.elapsed))
            Text(row.start == current.start ? "—" : measure(row.total)).foregroundStyle(.secondary)
        }
    }
}

// MARK: - Hilliness

struct StatsHillinessExplorerView: View {
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    private var units: UnitSystem { preferences?.units ?? .metric }
    @Environment(\.locale) private var locale
    @Environment(\.statsTileInspection) private var inspection
    @Environment(\.statsInspectedActivityID) private var inspectedActivityID
    let explorer: StatsHillinessExplorer
    let today: Int
    let openActivity: StatsOpenActivity
    @State private var localSport: ActivityCategory?
    @State private var localMonth: Int?

    private var savedSport: ActivityCategory? {
        get { if let inspection { return inspection.hillinessSport } else { return localSport } }
        nonmutating set { if let inspection { inspection.hillinessSport = newValue } else { localSport = newValue } }
    }
    private var savedMonth: Int? {
        get { if let inspection { return inspection.hillinessMonth } else { return localMonth } }
        nonmutating set { if let inspection { inspection.hillinessMonth = newValue } else { localMonth = newValue } }
    }
    private var data: StatsHillinessSport? {
        explorer.sports.first { $0.sport == savedSport } ?? explorer.sports.first { $0.sport == explorer.dominant } ?? explorer.sports.first
    }
    private func number(_ value: Double) -> String { StatsDisplay.number(units.hilliness(value), decimals: 1, locale: locale) }
    private func monthName(_ day: Int) -> String {
        StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated))
    }

    var body: some View {
        if let data { content(data) } else {
            Text(AppMessages.statsExplorerHillinessEmpty(locale: locale)).font(.subheadline).foregroundStyle(.secondary).padding(.vertical, 24)
        }
    }

    private func content(_ data: StatsHillinessSport) -> some View {
        let months = data.months
        let index = months.firstIndex { $0.start == savedMonth }
            ?? months.lastIndex { $0.total > 0 } ?? months.count - 1
        let month = months[index]
        let selected = data.activities.filter { $0.day >= month.start && $0.day <= month.end }
        let distance = selected.reduce(0) { $0 + ($1.distance ?? 0) / 1000 }
        let ascent = selected.reduce(0) { $0 + ($1.elevation ?? 0) }
        let ranked = selected.filter { ($0.distance ?? 0) >= 5000 }
            .enumerated().sorted { a, b in
                let ra = (a.element.elevation ?? 0) / (a.element.distance ?? 1), rb = (b.element.elevation ?? 0) / (b.element.distance ?? 1)
                return ra == rb ? a.offset < b.offset : ra > rb
            }.map(\.element)
        let label = StatsDisplay.month(month.start, locale: locale)
        let previousText = data.hasPreviousYear ? "\(number(data.climbing.previous / 100)) \(units.hillinessUnit)" : text(AppMessages.statsExplorerHillinessNoAscent(locale: locale))
        return VStack(alignment: .leading, spacing: 16) {
            StatsExplorerHeadline(value: number(data.climbing.current / 100), unit: units.hillinessUnit,
                                  caption: text(AppMessages.statsExplorerHillinessCaption(data.sport.name, locale: locale)),
                                  note: text(AppMessages.statsExplorerHillinessPrevious(previousText, locale: locale)))
            if explorer.sports.count > 1 {
                StatsRangePicker(title: text(AppMessages.statsExplorerHillinessSport(locale: locale)), ranges: explorer.sports.map(\.sport), selection: Binding(get: { data.sport }, set: { savedSport = $0; savedMonth = nil }),
                                 label: \.name)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text(AppMessages.statsExplorerHillinessChartTitle(locale: locale)).font(.subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader)
                chart(data, months: months, selected: month.start)
                Text(AppMessages.statsExplorerHillinessDashedNote(locale: locale)).font(.caption).foregroundStyle(.secondary)
                Text(AppMessages.statsExplorerHillinessRatioNote(locale: locale)).font(.caption).foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("\(label) · \(distance > 0 ? number(ascent / distance) : "—") \(units.hillinessUnit)").font(.subheadline.weight(.semibold))
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 4)
                    stepButton("chevron.left", text(AppMessages.statsExplorerHillinessPreviousMonth(locale: locale)), enabled: index > 0) { savedMonth = months[index - 1].start }
                    stepButton("chevron.right", text(AppMessages.statsExplorerHillinessNextMonth(locale: locale)), enabled: index < months.count - 1) { savedMonth = months[index + 1].start }
                }
                StatsSummaryValues(items: [
                    .init(label: text(AppMessages.metricDistance(locale: locale)), value: StatsDisplay.measurement(distance, metric: .distance, units: units, locale: locale)),
                    .init(label: text(AppMessages.statsExplorerHillinessAscent(locale: locale)), value: StatsDisplay.measurement(ascent, metric: .elevation, units: units, locale: locale)),
                    .init(label: text(AppMessages.statsExplorerHillinessMeasured(locale: locale)), value: String(selected.count)),
                ])
                Text(AppMessages.statsExplorerHillinessHilliest(locale: locale)).font(.subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader)
                Text(AppMessages.statsExplorerHillinessThreshold(Formatters.distance(5000, locale: locale, units: units), locale: locale)).font(.caption).foregroundStyle(.secondary)
                if ranked.isEmpty { Text(AppMessages.statsExplorerHillinessNoQualifying(locale: locale)).font(.caption).foregroundStyle(.secondary) }
                ForEach(Array(ranked.enumerated()), id: \.offset) { _, activity in
                    let distance = (activity.distance ?? 0) / 1000
                    StatsActivityRow(sport: activity.sport, name: activity.name,
                                     summary: text(AppMessages.statsExplorerHillinessRowSummary(StatsDisplay.shortDate(activity.day, locale: locale), StatsDisplay.measurement(distance, metric: .distance, units: units, locale: locale), StatsDisplay.measurement(activity.elevation ?? 0, metric: .elevation, units: units, locale: locale), locale: locale)),
                                     detail: "\(number((activity.elevation ?? 0) / distance)) \(units.hillinessUnit)",
                                     open: activity.id.map { id in { openActivity(id, ranked.compactMap(\.id)) } })
                        .background(activity.id != nil && activity.id == inspectedActivityID ? Color.accentColor.opacity(0.1) : .clear, in: RoundedRectangle(cornerRadius: 8))
                        .accessibilityIdentifier(activity.id.map { "stats-hilliness-activity-\($0)" } ?? "")
                    Divider()
                }
            }
            .padding(.top, 4)
        }
    }

    private func stepButton(_ symbol: String, _ label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.body.weight(.semibold))
                .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget).contentShape(Rectangle())
        }
        .buttonStyle(.plain).foregroundStyle(enabled ? AppTheme.accent : Color.secondary.opacity(0.4)).disabled(!enabled)
        .accessibilityLabel(label)
    }

    private func chart(_ data: StatsHillinessSport, months: [StatsHistoryBucket], selected: Int) -> some View {
        let rates = data.climbing.months.map(\.rate)
        let stride = 2
        return StatsExplorerChart(
            columns: months.enumerated().map { index, bucket in
                .init(key: bucket.start, label: StatsDisplay.month(bucket.start, locale: locale), tickLabel: monthName(bucket.start),
                      x1: Double(index) + 0.1, x2: Double(index) + 0.9,
                      values: [data.sport: (rates.indices.contains(index) ? rates[index] : 0) / 100], incomplete: bucket.incomplete)
            },
            domain: 0...Double(months.count),
            ticks: months.indices.filter { $0 % stride == 0 }.map { StatsExplorerTick(x: Double($0) + 0.5, label: monthName(months[$0].start)) },
            selected: selected, select: { savedMonth = $0 },
            trend: months.indices.map { (x: Double($0) + 0.5, y: data.climbing.current / 100) },
            formatValue: { "\(number($0)) \(units.hillinessUnit)" },
            formatAxis: { value, step in StatsDisplay.compactAxis(units.hilliness(value), step: units.hilliness(step), locale: locale) })
            .accessibilityIdentifier("stats-hilliness-chart")
    }
}
