import SwiftUI
import Charts

enum StatsSeriesRole: String { case current, comparison, weeklyTotal, rollingAverage, hilliness }

struct StatsChartPoint: Identifiable {
    let x: Int
    let value: Double?
    let series: String
    let seriesID: String
    let role: StatsSeriesRole
    let partial: Bool
    /// What this period usually reaches, marked across its bar.
    let typical: Double?
    init(x: Int, value: Double?, series: String, partial: Bool, role: StatsSeriesRole = .current, seriesID: String? = nil, typical: Double? = nil) {
        self.typical = typical
        self.x = x; self.value = value; self.series = series; self.partial = partial
        self.role = role; self.seriesID = seriesID ?? role.rawValue
    }
    var id: String { "\(seriesID)-\(x)" }
}

struct StatsSeriesChart: View {
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    private var units: UnitSystem { preferences?.units ?? .metric }
    @Environment(\.locale) private var locale
    enum Axis { case date, day, year }
    enum Style { case bars, lines, volume, consistency }
    let points: [StatsChartPoint]
    let metric: StatsMetric
    let expanded: Bool
    let axis: Axis
    let style: Style
    var compact = false
    var band: StatsComparisonBand? = nil
    /// Continues the current line, dotted, to its expected total.
    var projection: StatsYearProjection? = nil
    @State private var selectedX: Int?
    @ScaledMetric private var height = 130.0
    @ScaledMetric(relativeTo: .caption2) private var endpointPadding = 34.0

    private var maximum: Double { style == .consistency ? 7 : max(1, points.compactMap(\.value).max() ?? 1, band?.points.map(\.high).max() ?? 0, projection?.points.map(\.y).max() ?? 0) * 1.08 }
    private var axisTicks: [Double] { StatsDisplay.axisTicks(maximum: maximum) }
    private var axisStep: Double { axisTicks.count > 1 ? metric.displayValue(axisTicks[1] - axisTicks[0], units: units) : 1 }
    private var selected: [StatsChartPoint] {
        guard let selectedX, let closest = points.min(by: { abs($0.x - selectedX) < abs($1.x - selectedX) }) else { return [] }
        return points.filter { $0.x == closest.x }
    }
    private var series: [String] { points.reduce(into: []) { if !$0.contains($1.seriesID) { $0.append($1.seriesID) } } }
    private func label(_ x: Int) -> String {
        switch axis {
        case .date: StatsDisplay.date(x, locale: locale, dateFormat: preferences?.dateFormat ?? .system)
        case .day: "Day \(x)"
        case .year: StatsDates.date(StatsDates.start(year: 2000) + x).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated).day())
        }
    }
    private func value(_ point: StatsChartPoint) -> String {
        guard let value = point.value else { return "Not yet elapsed" }
        if style == .consistency { return "\(StatsDisplay.number(value, locale: locale)) active days" }
        if point.role == .hilliness { return "\(StatsDisplay.number(value, locale: locale)) m / km" }
        return StatsDisplay.measurement(value, metric: metric, units: units, locale: locale)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Chart {
                historicalArea
                ForEach(points) { point in
                    if let value = point.value {
                        if style == .bars || style == .consistency {
                            BarMark(x: .value("Period", point.x), y: .value("Value", value))
                                .foregroundStyle(point.partial ? AppTheme.accent : Color.primary.opacity(0.65))
                                .accessibilityLabel("\(label(point.x))\(point.partial ? ", incomplete" : "")")
                                .accessibilityValue(self.value(point))
                        } else {
                            if style == .volume, point.role == .weeklyTotal, !point.partial {
                                // The lighter tail overlaps this series at its first point.
                                // Both fills share a zero baseline; they must never stack.
                                AreaMark(x: .value("Period", point.x), y: .value("Value", value), stacking: .unstacked)
                                    .foregroundStyle(Color.primary.opacity(0.12))
                                    .accessibilityHidden(true)
                            }
                            if !compact || style != .volume || !point.partial {
                            LineMark(x: .value("Period", point.x), y: .value("Value", value), series: .value("Series", point.seriesID))
                                .foregroundStyle(by: .value("Series", point.seriesID))
                                .lineStyle(StrokeStyle(lineWidth: isReference(point) ? 1.5 : 2,
                                                       dash: isReference(point) || point.role == .rollingAverage ? [4, 3] : []))
                                .accessibilityLabel("\(point.series), \(label(point.x))\(point.partial ? ", incomplete" : "")")
                                .accessibilityValue(self.value(point))
                            }
                        }
                    }
                }
                if compact && style == .volume {
                    ForEach(Array(points.filter { $0.role == .weeklyTotal }.suffix(2))) { point in
                        AreaMark(x: .value("Period", point.x), y: .value("Total", point.value ?? 0), series: .value("Series", "Incomplete week"), stacking: .unstacked)
                            .foregroundStyle(Color.primary.opacity(0.04)).accessibilityHidden(true)
                        LineMark(x: .value("Period", point.x), y: .value("Total", point.value ?? 0), series: .value("Series", "Incomplete week"))
                            .foregroundStyle(Color.secondary).lineStyle(.init(lineWidth: 1.5, dash: [3, 3]))
                            .accessibilityLabel("Week of \(label(point.x))\(point.partial ? ", incomplete" : "")")
                            .accessibilityValue(self.value(point))
                    }
                }
                if style == .lines {
                    ForEach(endpoints) { point in
                        PointMark(x: .value("Period", point.x), y: .value("Value", point.value ?? 0))
                            .symbolSize(isReference(point) ? 0 : 16)
                            .foregroundStyle(isReference(point) ? Color.secondary : Color.primary)
                            .annotation(position: labelPosition(point), spacing: 4) {
                                Text(point.series).font(.caption2)
                                    .foregroundStyle(isReference(point) ? Color.secondary : Color.primary)
                                    .offset(y: endpointLabelsOverlap ? (isReference(point) ? 7 : -7) : 0)
                            }
                            .accessibilityHidden(true)
                    }
                }
                projectionMarks
                if let point = selected.first {
                    RuleMark(x: .value("Selected period", point.x)).foregroundStyle(.secondary.opacity(0.4))
                }
            }
            .chartForegroundStyleScale(domain: series, range: series.map { id in
                switch points.first(where: { $0.seriesID == id })?.role {
                case .comparison: Color.secondary
                case .rollingAverage: AppTheme.accent
                default: Color.primary
                }
            })
            .chartYScale(domain: 0...maximum)
            .chartXScale(domain: xDomain)
            .chartXAxis {
                if style == .lines {
                    AxisMarks(values: comparisonTicks) { value in
                        AxisValueLabel {
                            if let x = value.as(Int.self) {
                                Text(axis == .day ? "\(x)" : StatsDates.date(StatsDates.start(year: 2000) + x).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated))).font(.caption2)
                            }
                        }
                    }
                } else if compact && style == .volume {
                    AxisMarks(values: points.filter { $0.role == .weeklyTotal }.enumerated().filter { $0.offset % 4 == 0 }.map { $0.element.x }) { value in
                        AxisValueLabel {
                            if let day = value.as(Int.self) { Text(shortAxisLabel(day)).font(.caption2) }
                        }
                    }
                } else {
                AxisMarks(values: .automatic(desiredCount: 3)) { value in
                    AxisTick()
                    AxisValueLabel {
                        if let x = value.as(Int.self) {
                            Text(axis == .day ? "\(x)" : shortAxisLabel(x)).font(.caption2)
                        }
                    }
                }
                }
            }
            .chartYAxis {
                if style == .consistency { AxisMarks(position: .leading, values: [0, 7]) }
                else { AxisMarks(position: .leading, values: axisTicks) { tick in
                    AxisGridLine()
                    AxisValueLabel { if let value = tick.as(Double.self) { Text(StatsDisplay.compactAxis(metric.displayValue(value, units: units), step: axisStep, locale: locale)).font(.caption2) } }
                } }
            }
            .chartLegend(position: .bottom, alignment: .leading) {
                HStack { ForEach(series, id: \.self) { id in
                    if let point = points.first(where: { $0.seriesID == id }) {
                        Label(point.series, systemImage: point.role == .comparison ? "line.diagonal" : "minus").font(.caption2)
                    }
                } }
            }
            .chartLegend(series.count > 1 && !compact ? .visible : .hidden)
            .padding(.trailing, style == .lines ? endpointPadding : 0)
            .chartXSelection(value: $selectedX)
            .statsExpansionHeight(expanded: expanded, compact: compact ? height * 110 / 130 : height, detail: max(240, height), fillsFocus: true)
            .accessibilityHint(style == .volume ? "Last week is incomplete. Dashed line: four-week average of full weeks." : "")
            .overlay(alignment: .topLeading) { selectionOverlay }
            if style == .lines {
                Text(band?.label ?? "Historical band needs 2 completed periods")
                    .font(.caption2).foregroundStyle(.secondary)
                    .accessibilityLabel(bandDescription)
                if let projection {
                    Text(projection.seasonalYears > 0 ? AppMessages.statsYearToDateExpectedSeasonal(locale: locale) : AppMessages.statsYearToDateExpectedAverage(locale: locale))
                        .font(.caption2).foregroundStyle(.secondary)
                }
            }
        }
    }
    private var bandDescription: String {
        guard let band else { return "Historical band needs 2 completed periods" }
        let kind = band.monthly ? "5th–95th percentile" : "Minimum–maximum"
        return "\(kind) of \(band.count) completed \(band.monthly ? "months" : "years"), \(StatsDisplay.date(band.first, locale: locale, dateFormat: preferences?.dateFormat ?? .system)) to \(StatsDisplay.date(band.last, locale: locale, dateFormat: preferences?.dateFormat ?? .system)). Current period excluded."
    }
    private func bandValue(_ point: StatsComparisonBand.Point) -> String {
        "\(StatsDisplay.measurement(point.low, metric: metric, units: units, locale: locale)) to \(StatsDisplay.measurement(point.high, metric: metric, units: units, locale: locale)), \(point.count) \(band?.monthly == true ? "months" : "years")"
    }
    @ChartContentBuilder private var historicalArea: some ChartContent {
        if let band {
            ForEach(band.points) { point in
                AreaMark(x: .value("Period", point.x), yStart: .value("Historical low", point.low), yEnd: .value("Historical high", point.high))
                    .foregroundStyle(Color.secondary.opacity(0.13))
                    .accessibilityLabel("\(label(point.x)), historical \(band.monthly ? "5th–95th percentile" : "minimum–maximum")")
                    .accessibilityValue(bandValue(point))
            }
        }
    }
    @ChartContentBuilder private var projectionMarks: some ChartContent {
        if let projection, let last = projection.points.last {
            ForEach(projection.points, id: \.x) { point in
                LineMark(x: .value("Period", point.x), y: .value("Value", point.y), series: .value("Series", "Expected"))
                    .foregroundStyle(Color.primary)
                    .lineStyle(StrokeStyle(lineWidth: 1.75, lineCap: .round, dash: [0.5, 4]))
                    .accessibilityHidden(true)
            }
            PointMark(x: .value("Period", last.x), y: .value("Value", last.y))
                .symbolSize(12)
                .foregroundStyle(Color.primary)
                .annotation(position: .trailing, spacing: 4) {
                    Text(StatsDisplay.compactAxis(metric.displayValue(last.y, units: units), step: metric.displayValue(last.y, units: units) >= 1000 ? 100 : 1, locale: locale))
                        .font(.caption2).foregroundStyle(Color.primary)
                        .offset(y: expectedLabelOffset(last.y))
                }
                .accessibilityLabel(projection.seasonalYears > 0 ? AppMessages.statsYearToDateExpectedSeasonal(locale: locale) : AppMessages.statsYearToDateExpectedAverage(locale: locale))
                .accessibilityValue(StatsDisplay.measurement(last.y, metric: metric, units: units, locale: locale))
        }
    }
    /// Keeps the expected total clear of the past year's name beside it.
    private func expectedLabelOffset(_ value: Double) -> Double {
        guard let past = endpoints.first(where: isReference)?.value else { return 0 }
        let gap = (value - past) / maximum * (height * 110 / 130 - 18), room = endpointPadding * 12 / 34
        guard abs(gap) < room else { return 0 }
        return gap >= 0 ? gap - room : gap + room
    }
    @ViewBuilder private var selectionOverlay: some View {
        if !selected.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(selected) { point in
                    Text("\(point.series) · \(label(point.x)): \(value(point))\(point.partial ? " · incomplete" : "")")
                        .font(.caption).fixedSize(horizontal: false, vertical: true)
                }
                if let point = projection?.points.first(where: { $0.x == selected.first?.x }), point.x != projection?.points.first?.x {
                    Text("Expected · \(label(point.x)): \(StatsDisplay.measurement(point.y, metric: metric, units: units, locale: locale))")
                        .font(.caption).fixedSize(horizontal: false, vertical: true)
                }
                if let band, let point = band.points.first(where: { $0.x == selected.first?.x }) {
                    Text("Historical \(band.monthly ? "5–95%" : "min–max"): \(bandValue(point))")
                        .font(.caption).fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(8)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 8))
            .allowsHitTesting(false)
        }
    }
    private func isReference(_ point: StatsChartPoint) -> Bool {
        // The first distinct series is the first point's series. Rebuilding
        // the full series list for every mark makes long charts quadratic.
        point.role == .comparison
    }
    private var endpoints: [StatsChartPoint] {
        series.compactMap { name in points.last { $0.seriesID == name && $0.value != nil } }
    }
    /// Early in a period the current line ends mid-chart, where a trailing
    /// label would run along the comparison line. Put it above or below the
    /// end point instead, on the side away from that line.
    private func labelPosition(_ point: StatsChartPoint) -> AnnotationPosition {
        guard !isReference(point), projection != nil || Double(point.x) < xDomain.upperBound * 0.85 else { return .trailing }
        // Low in the chart the label would land on the date axis.
        if (point.value ?? 0) < maximum * 0.15 { return .top }
        let reference = points.first { isReference($0) && $0.x == point.x }?.value
        return reference.map { (point.value ?? 0) >= $0 } ?? true ? .top : .bottom
    }
    private var currentEndsMidChart: Bool {
        projection != nil || endpoints.contains { !isReference($0) && Double($0.x) < xDomain.upperBound * 0.85 }
    }
    private var endpointLabelsOverlap: Bool {
        guard !currentEndsMidChart, endpoints.count == 2, let first = endpoints[0].value, let last = endpoints[1].value else { return false }
        return abs(first - last) / maximum < 0.13 && abs(endpoints[0].x - endpoints[1].x) < (axis == .year ? 40 : 4)
    }
    private var comparisonTicks: [Int] {
        axis == .day ? [1, 8, 15, 22, 29] : [1, 4, 7, 10].map { StatsDates.start(year: 2000, month: $0) - StatsDates.start(year: 2000) }
    }
    private var xDomain: ClosedRange<Double> {
        if axis == .year { return 0...365 }
        if axis == .day { return 0...31 }
        let first = points.map(\.x).min() ?? 0, last = points.map(\.x).max() ?? 1
        return Double(first)...Double(max(first + 1, last))
    }
    private func shortAxisLabel(_ x: Int) -> String {
        let day = axis == .year ? StatsDates.start(year: 2000) + x : x
        return StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.abbreviated).day())
    }
}

/// Equal-width bars for calendar periods (days of a week, months of a year).
/// A categorical x axis centres every label under its bar; numeric axes draw
/// labels to the trailing side of their ticks.
struct StatsPeriodBars: View {
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    private var units: UnitSystem { preferences?.units ?? .metric }
    @Environment(\.locale) private var locale
    let points: [StatsChartPoint]
    let expanded: Bool
    /// Short axis label, e.g. "Mon" or "Nov".
    let label: (StatsChartPoint) -> String
    /// Inspection label, e.g. "Mon, 28 Sep".
    let detailLabel: (StatsChartPoint) -> String
    let valueLabel: (Double) -> String
    /// Converts a canonical value to display units for the compact y-axis labels.
    var axisValue: (Double) -> Double = { $0 }
    var base: Color = Color.primary.opacity(0.28)
    /// The incomplete (current) period; lighter by default, as in Training volume.
    var partial: Color = Color.primary.opacity(0.12)
    @State private var selectedKey: String?
    @ScaledMetric private var overviewHeight = 110.0
    private var maximum: Double { max(1, points.compactMap(\.value).max() ?? 0, points.compactMap(\.typical).max() ?? 0) * 1.08 }
    private var axisTicks: [Double] { StatsDisplay.axisTicks(maximum: maximum) }
    private var axisStep: Double {
        axisTicks.count > 1 ? abs(axisValue(axisTicks[1]) - axisValue(axisTicks[0])) : 1
    }
    private func key(_ index: Int) -> String { String(index) }
    private func spokenValue(_ point: StatsChartPoint) -> String {
        (point.value.map(valueLabel) ?? "Not yet elapsed") + (point.typical.map { " · typical \(valueLabel($0))" } ?? "")
    }
    private var selected: StatsChartPoint? {
        selectedKey.flatMap(Int.init).flatMap { points.indices.contains($0) ? points[$0] : nil }
    }
    var body: some View {
        Chart {
            ForEach(Array(points.enumerated()), id: \.offset) { index, point in
                if let value = point.value {
                    BarMark(x: .value("Period", key(index)), y: .value("Value", value), width: .ratio(0.68))
                        .foregroundStyle(point.partial ? partial : base)
                        .accessibilityLabel("\(detailLabel(point))\(point.partial ? ", incomplete" : "")")
                        .accessibilityValue(spokenValue(point))
                }
                if let typical = point.typical {
                    RectangleMark(x: .value("Period", key(index)), y: .value("Typical", typical), width: .ratio(0.84), height: 2)
                        .foregroundStyle(Color.secondary)
                        .accessibilityHidden(point.value != nil)
                        .accessibilityLabel(detailLabel(point))
                        .accessibilityValue(spokenValue(point))
                }
            }
            if let selectedKey, selected != nil {
                RuleMark(x: .value("Selected", selectedKey)).foregroundStyle(.secondary.opacity(0.5))
            }
        }
        .chartXScale(domain: points.indices.map(key))
        .chartYScale(domain: 0...maximum)
        .chartXAxis {
            // Every bar is labelled; a categorical axis drops labels that collide.
            AxisMarks(values: points.indices.map(key)) { value in
                AxisValueLabel {
                    if let index = value.as(String.self).flatMap(Int.init), points.indices.contains(index) {
                        Text(label(points[index])).font(.caption2)
                    }
                }
            }
        }
        .chartYAxis {
            AxisMarks(position: .leading, values: axisTicks) { value in
                AxisGridLine()
                AxisValueLabel {
                    if let y = value.as(Double.self).map(axisValue) {
                        Text(StatsDisplay.compactAxis(y, step: axisStep, locale: locale)).font(.caption2)
                    }
                }
            }
        }
        .chartXSelection(value: $selectedKey)
        .statsExpansionHeight(expanded: expanded, compact: overviewHeight, detail: max(240, overviewHeight), fillsFocus: true)
        .overlay(alignment: .topLeading) {
            if let point = selected {
                Text("\(detailLabel(point)): \(spokenValue(point))\(point.partial ? " · incomplete" : "")")
                    .font(.caption).padding(8).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 8))
                    .allowsHitTesting(false)
            }
        }
    }
}
