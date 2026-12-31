import SwiftUI

extension StatsDashboardTile {
    init(tile: StatsTileDefinition, store: ActivityStore, dashboard: StatsDashboardState,
         expanded: Bool, detailScreen: Bool = false,
         toggleExpansion: @escaping () -> Void, openActivity: @escaping StatsOpenActivity) {
        let source = StatsDashboardSource(store)
        self.init(tile: tile, option: Binding(get: { dashboard.option(tile.id) },
                  set: { if let value = $0 { dashboard.select(value, for: tile) } }),
                  displayed: dashboard.face(tile.id, source: source), today: source.today,
                  expanded: expanded, filtered: store.activeStatsFilterCount > 0,
                  toggleExpansion: toggleExpansion, openActivity: openActivity,
                  showRegion: { store.show(region: $0) }, detailScreen: detailScreen,
                  inspection: dashboard.inspection(tile.id))
    }
}

/// Equatable, so a sync that leaves a tile's values alone does not redraw its
/// charts. The closures are left out: they only reach the shared dashboard.
struct StatsDashboardTile: View, Equatable {
    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.tile.id == rhs.tile.id && lhs.option == rhs.option && lhs.displayed?.version == rhs.displayed?.version
            && lhs.today == rhs.today && lhs.expanded == rhs.expanded && lhs.filtered == rhs.filtered
            && lhs.detailScreen == rhs.detailScreen && lhs.inspection === rhs.inspection
    }

    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    private var units: UnitSystem { preferences?.units ?? .metric }
    @Environment(\.locale) private var locale
    let tile: StatsTileDefinition
    /// A value rather than a binding: SwiftUI cannot compare closure-backed
    /// bindings, so holding one re-ran every tile, charts included, on each
    /// environment update while a focus page opened above the dashboard.
    let option: StatsToggleOption?
    private let selectOption: (StatsToggleOption?) -> Void
    let displayed: StatsDashboardFace?
    let today: Int
    let expanded: Bool
    let filtered: Bool
    let toggleExpansion: () -> Void
    var openActivity: StatsOpenActivity = { _, _ in }
    var showRegion: (String) -> Void = { _ in }
    var detailScreen = false
    var inspection: StatsTileInspection? = nil

    init(tile: StatsTileDefinition, option: Binding<StatsToggleOption?>, displayed: StatsDashboardFace?,
         today: Int, expanded: Bool, filtered: Bool, toggleExpansion: @escaping () -> Void,
         openActivity: @escaping StatsOpenActivity = { _, _ in },
         showRegion: @escaping (String) -> Void = { _ in }, detailScreen: Bool = false,
         inspection: StatsTileInspection? = nil, volumeRange: StatsHistoryRange = .weeks) {
        self.tile = tile
        self.option = option.wrappedValue
        selectOption = { option.wrappedValue = $0 }
        self.displayed = displayed
        self.today = today
        self.expanded = expanded
        self.filtered = filtered
        self.toggleExpansion = toggleExpansion
        self.openActivity = openActivity
        self.showRegion = showRegion
        self.detailScreen = detailScreen
        self.inspection = inspection
        _volumeRange = State(initialValue: volumeRange)
    }

    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.statsInspectedActivityID) private var inspectedActivityID
    @State var volumeRange = StatsHistoryRange.weeks
    private var selectedVolumeRange: Binding<StatsHistoryRange> {
        if let inspection {
            return Binding(get: { inspection.volumeRange }, set: { inspection.volumeRange = $0 })
        }
        return $volumeRange
    }
    private var pilot: Bool { [StatsTileID.thisWeek, .weeklyVolume, .monthVsLastMonth, .yearToDate, .distanceVsElevation, .sportMix, .countries, .records, .activityCalendar].contains(tile.id) }
    private var displayedOption: StatsToggleOption? { displayed?.option ?? option }
    private var metric: StatsMetric { displayedOption.flatMap { StatsMetric(rawValue: $0.rawValue) } ?? .distance }
    private var year: Int { StatsDates.parts(today).year! }
    private var headlineControls: Bool {
        !expanded && [.weeklyVolume, .monthVsLastMonth, .yearToDate].contains(tile.id)
    }
    private var period: String {
        switch tile.id {
        // The title already says "This week"; name its dates instead.
        case .thisWeek: "\(StatsDisplay.shortDate(StatsDates.monday(today), locale: locale)) – \(StatsDisplay.shortDate(StatsDates.monday(today) + 6, locale: locale))"
        case .weeklyVolume: expanded ? "" : "Last 28 days · 12-week trend"
        case .monthVsLastMonth: expanded ? "" : "\(comparisonLabels.current) so far · vs \(comparisonLabels.previous)"
        case .yearToDate: expanded ? "" : "\(year.formatted(.number.grouping(.never).locale(locale))) so far · vs \((year - 1).formatted(.number.grouping(.never).locale(locale)))"
        case .records: expanded ? "Personal bests" : "This year"
        case .activityCalendar: ""
        case .sportMix: !expanded ? "Moving time" : displayedOption == .allTime ? "All time by moving time" : "\(year.formatted(.number.grouping(.never).locale(locale))) by moving time"
        case .countries: !expanded ? String(localized: AppMessages.statsCountriesActivities(locale: locale))
            : displayedOption == .currentYear ? year.formatted(.number.grouping(.never).locale(locale)) : "All time"
        default: expanded ? "" : "Last 12 months"
        }
    }

    private var comparisonPeriods: StatsComparisonPeriods {
        if let displayed, case .comparison(let values, _, _, _, _, _) = displayed.result, let periods = values.periods { return periods }
        return .make(today: today, monthly: tile.id != .yearToDate)
    }
    private var comparisonLabels: (current: String, previous: String) {
        let periods = comparisonPeriods
        if tile.id == .yearToDate {
            return (String(StatsDates.parts(periods.current.first).year!), String(StatsDates.parts(periods.previous.first).year!))
        }
        func name(_ day: Int) -> String {
            StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated))
        }
        return (name(periods.current.first), name(periods.previous.first))
    }
    private var comparisonContext: String {
        let previous = comparisonPeriods.previous
        if tile.id == .yearToDate { return "vs \(comparisonLabels.previous) by \(StatsDisplay.shortDate(previous.last, locale: locale))" }
        return "vs \(comparisonLabels.previous) 1–\(StatsDates.parts(previous.last).day!)"
    }

    var body: some View {
        #if DEBUG
        let _ = PerfProbe.count("StatsDashboardTile")
        #endif
        StatsTileSurface(title: tile.title, titleResource: tile.id.titleResource(locale: locale), period: period,
                         expand: StatsDashboard.expandable(tile.id) ? toggleExpansion : nil,
                         expanded: expanded, compactHeader: pilot, detailScreen: detailScreen,
                         controlsInContent: tile.id == .activityCalendar && !expanded,
                         expandIdentifier: "stats-expand-\(tile.id.rawValue)") {
            if !headlineControls || displayed == nil { controls }
        } content: {
            if let displayed {
                VStack(alignment: .leading, spacing: AppTheme.Spacing.medium) {
                    face(displayed.result)
                }
                .overlay(alignment: .topTrailing) {
                    if displayed.option != option {
                        ProgressView().controlSize(.small)
                            .accessibilityLabel("Updating \(tile.title)")
                            // A compact picker now occupies the headline row.
                            // Keep refresh feedback above it, beside the period.
                            .alignmentGuide(.top) { dimensions in
                                headlineControls ? dimensions[.bottom] + AppTheme.Spacing.medium : dimensions[.top]
                            }
                            .allowsHitTesting(false)
                    }
                }
            }
            else { ProgressView("Calculating…").frame(minHeight: 120) }
        }
        .environment(\.statsTileInspection, inspection)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("stats-tile-\(tile.id.rawValue)")
        .zIndex(expanded ? 1 : 0)
    }

    @ViewBuilder private var controls: some View {
        if let toggle = tile.toggle {
            let metrics = toggle.options.compactMap { StatsMetric(rawValue: $0.rawValue) }
            if metrics.count == toggle.options.count {
                StatsMetricPicker(title: "\(tile.title): \(toggle.label)", metrics: metrics, selection: Binding(
                    get: { option.flatMap { StatsMetric(rawValue: $0.rawValue) } ?? .distance },
                    set: { selectOption(StatsToggleOption(rawValue: $0.rawValue)) }
                ))
            } else {
                StatsRangePicker(title: "\(tile.title): \(toggle.label)", ranges: toggle.options,
                    selection: Binding(
                        get: { option ?? toggle.options[0] },
                        set: { selectOption($0) }
                    ), label: { value in
                        if let metric = StatsMetric(rawValue: value.rawValue) {
                            metric == .count ? "#" : metric.displayUnit(units: units)
                        } else { StatsDisplay.option(value) }
                    }, accessibilityLabel: StatsDisplay.option)
            }
        }
    }

    @ViewBuilder private func face(_ result: StatsDashboardResult) -> some View {
        switch result {
        case .week(let week, let typical):
            headline(week.current, metric: metric, suffix: " so far")
            comparison(.init(current: week.current, previous: week.typical),
                       context: today == StatsDates.monday(today)
                           ? String(localized: AppMessages.statsThisWeekTypicalFirstDay(StatsDisplay.weekday(today, locale: locale, width: .wide), locale: locale))
                           : String(localized: AppMessages.statsThisWeekTypicalRange(StatsDisplay.weekday(StatsDates.monday(today), locale: locale), StatsDisplay.weekday(today, locale: locale), locale: locale)))
            StatsPeriodBars(points: week.days.enumerated().map {
                .init(x: StatsDates.monday(today) + $0.offset, value: $0.element, series: "This week", partial: StatsDates.monday(today) + $0.offset == today,
                      typical: week.typicalDays[$0.offset])
            }, expanded: expanded, label: { StatsDisplay.weekday($0.x, locale: locale) },
               detailLabel: { "\(StatsDisplay.weekday($0.x, locale: locale)), \(StatsDisplay.date($0.x, locale: locale, dateFormat: preferences?.dateFormat ?? .system))" },
               valueLabel: { StatsDisplay.measurement($0, metric: metric, units: units, locale: locale) },
               axisValue: { metric.displayValue($0, units: units) },
               // Today is still the emphasised bar of the week.
               base: Color.secondary.opacity(0.45), partial: .primary)
            Text(AppMessages.statsThisWeekTypicalMarkers(locale: locale)).font(.caption2).foregroundStyle(.secondary)
            if expanded { typicalWeek(typical) }
        case .volume(let values, _, _, let averages, let buckets, let activities):
            if expanded {
                StatsVolumeExplorer(history: buckets, averages: averages, activities: activities, metric: metric,
                                    range: selectedVolumeRange, openActivity: openActivity)
            } else {
                StatsVolumeDetail(history: buckets, averages: averages, metric: metric, range: selectedVolumeRange) {
                    VStack(alignment: .leading, spacing: AppTheme.Spacing.medium) {
                        headline(values.current, metric: metric, suffix: " · last 28 days")
                        comparison(values, context: "vs previous 28 days")
                    }
                }
            }
        case .comparison(let values, let current, let previous, let band, let projection, let explorer):
            if expanded {
                switch explorer {
                case .month(let month): StatsMonthExplorerView(explorer: month, metric: metric, today: today, openActivity: openActivity)
                case .year(let year): StatsYearExplorerView(explorer: year, metric: metric, today: today, openActivity: openActivity)
                }
            } else {
                headline(values.current, metric: metric, suffix: " so far")
                comparison(values, context: comparisonContext)
                comparisonChart(current: current, previous: previous, band: band, projection: projection)
            }
        case .records(let current, let allTime, let best30):
            StatsRecordsDetail(current: current, allTime: allTime, best30: best30, year: year, expanded: expanded, filtered: filtered, openActivity: openActivity)
        case .calendar(let rolling, let years):
            StatsCalendarDetail(rolling: rolling, years: years, today: today, option: displayedOption ?? .sport,
                expanded: expanded, openActivity: openActivity, expand: toggleExpansion,
                summaryControls: expanded ? nil : AnyView(controls),
                background: detailScreen ? AppTheme.contentBackground : AppTheme.surface)
        case .mix(let shares, let hours, let breakdown):
            if let top = shares.first {
                Text("\(Text("\(StatsDisplay.number(top.share * 100, locale: locale))%").font(AppTheme.Typography.metric)) \(Text(top.sport.name).font(.caption).foregroundColor(.secondary))").monospacedDigit().fixedSize(horizontal: false, vertical: true)
                note(shares.count == 1 ? "One sport represented; no mix to compare" : "of \(StatsDisplay.measurement(hours, metric: .time, units: units, locale: locale)) moving time")
                // Window width chooses the detail's layout, never its amount
                // of information. Compact cards keep the same summary on iPad.
                StatsSportMixVisual(shares: shares, breakdown: breakdown, expanded: expanded)
            } else { note("No moving time yet") }
        case .countries(let visited, let thisYear):
            StatsCountriesVisual(visited: visited, thisYear: thisYear, year: year, expanded: expanded, show: showRegion)
        case .hilliness(let climb, _, let explorer):
            if expanded {
                StatsHillinessExplorerView(explorer: explorer, today: today, openActivity: openActivity)
            } else {
                headline(units.hilliness(climb.current / 100), unit: units.hillinessUnit, decimals: 1)
                comparison(.init(current: climb.current, previous: climb.previous), context: "vs the 12 months before", unitless: true)
                hillinessChart(climb)
            }
        case .unsupported: EmptyView()
        }
    }

    private func comparisonChart(current: [StatsPoint], previous: [StatsPoint], band: StatsComparisonBand?, projection: StatsYearProjection?) -> some View {
        StatsSeriesChart(points: current.map { .init(x: $0.x, value: $0.y, series: comparisonLabels.current, partial: false, role: .current) }
                + previous.map { .init(x: $0.x, value: $0.y, series: comparisonLabels.previous, partial: false, role: .comparison) },
                metric: metric, expanded: expanded, axis: tile.id == .yearToDate ? .year : .day, style: .lines, compact: true, band: band, projection: projection)
    }

    private func typicalWeek(_ week: StatsTypicalWeek) -> some View {
        func total(_ metric: StatsMetric) -> StatsSummaryItem {
            .init(label: metric.name(locale: locale), value: metric == .count
                ? StatsDisplay.number(week.totals.count, decimals: 1, locale: locale)
                : StatsDisplay.measurement(week.totals[metric], metric: metric, units: units, locale: locale))
        }
        return VStack(alignment: .leading, spacing: AppTheme.Spacing.medium) {
            Divider()
            VStack(alignment: .leading, spacing: 2) {
                Text(AppMessages.statsThisWeekTypicalTitle(locale: locale)).font(.headline).accessibilityAddTraits(.isHeader)
                Text(AppMessages.statsThisWeekTypicalNote(locale: locale)).font(.caption).foregroundStyle(.secondary)
            }
            StatsSummaryValues(items: [total(.time), .init(label: String(localized: AppMessages.statsThisWeekActiveDays(locale: locale)),
                                                           value: StatsDisplay.number(week.activeDays, decimals: 1, locale: locale))])
            StatsSummaryValues(items: [total(.distance), total(.elevation), total(.count)])
        }
        .padding(.top, AppTheme.Spacing.small)
    }

    private func hillinessChart(_ climb: StatsClimbing) -> some View {
        StatsPeriodBars(points: climb.months.enumerated().map { .init(x: $0.element.monthStart, value: $0.element.rate / 100, series: units.hillinessUnit, partial: $0.offset == climb.months.count - 1, role: .hilliness) }, expanded: expanded,
                            label: { StatsDates.date($0.x).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated)) },
                            detailLabel: { StatsDisplay.month($0.x, locale: locale) },
                            valueLabel: { "\(StatsDisplay.number(units.hilliness($0), decimals: 1, locale: locale)) \(units.hillinessUnit)" },
                            axisValue: { units.hilliness($0) })
    }

    private func headline(_ value: Double, metric: StatsMetric, suffix: String = "") -> some View {
        headline(metric.displayValue(value, units: units), unit: (metric == .count ? "activities" : metric.displayUnit(units: units)) + (headlineControls ? "" : suffix),
                 decimals: metric == .time && abs(value) < 10 ? 1 : 0)
    }
    private func headline(_ value: Double, unit: String, decimals: Int = 0) -> some View {
        Group {
            if headlineControls {
                if typeSize.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 4) {
                        headlineValue(value, unit: unit, decimals: decimals)
                        controls
                    }
                } else {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 12) {
                            headlineValue(value, unit: unit, decimals: decimals).fixedSize()
                            Spacer(minLength: 0)
                            controls.fixedSize()
                        }
                        VStack(alignment: .leading, spacing: 4) {
                            headlineValue(value, unit: unit, decimals: decimals)
                            controls
                        }
                    }
                }
            } else {
                headlineValue(value, unit: unit, decimals: decimals)
            }
        }
    }
    private func headlineValue(_ value: Double, unit: String, decimals: Int = 0) -> some View {
        Group {
            if pilot {
                Text("\(Text(StatsDisplay.number(value, decimals: decimals, locale: locale)).font(tile.isPrimary ? AppTheme.Typography.statsHeadline : AppTheme.Typography.metric)) \(Text(unit).font(.caption).foregroundColor(.secondary))")
                    .monospacedDigit().fixedSize(horizontal: false, vertical: true)
            } else {
                VStack(alignment: .leading, spacing: 2) {
                    Text(StatsDisplay.number(value, decimals: decimals, locale: locale))
                        .font(tile.isPrimary ? AppTheme.Typography.statsHeadline : AppTheme.Typography.metric)
                        .monospacedDigit()
                    Text(unit).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
    @ViewBuilder private func comparison(_ values: StatsPeriodComparison, context: String, unitless: Bool = false) -> some View {
        let presentation = StatsComparisonPresentation(current: values.current, previous: values.previous)
        if let percent = presentation.percentage() {
            let delta = values.current - values.previous
            let absolute = unitless ? "" : "\(delta == 0 ? "" : delta > 0 ? "+" : "−")\(StatsDisplay.measurement(abs(delta), metric: metric, units: units, locale: locale)) · "
            StatsComparison(value: "\(absolute)\(percent)", context: context,
                            direction: presentation.direction == .unchanged ? .unchanged : presentation.direction == .higher ? .higher : .lower,
                            emphasisesIncrease: !unitless)
        } else { note(context) }
    }
    private func note(_ text: String) -> some View {
        Text(text).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
    private func valueRow(_ label: String, _ value: String) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack { Text(label).foregroundStyle(.secondary); Spacer(); Text(value).monospacedDigit() }
            VStack(alignment: .leading, spacing: 4) { Text(label).foregroundStyle(.secondary); Text(value).monospacedDigit() }
        }
        .font(.subheadline).accessibilityElement(children: .combine)
    }
}
