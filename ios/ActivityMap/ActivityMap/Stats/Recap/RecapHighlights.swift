import SwiftUI

/// The lead line and headline shared by the cards that name one thing.
private struct RecapHeadline<Title: View>: View {
    let lead: LocalizedStringResource
    var size: CGFloat
    @ViewBuilder var title: Title
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(lead).font(.title3.weight(.medium)).foregroundStyle(RecapStyle.secondary).recapRise()
            title.font(.system(size: size, weight: .bold)).tracking(-1.5)
                .lineLimit(1).minimumScaleFactor(0.5)
                .recapRise(0.1)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// January to December under a chart, one equal column each.
private struct RecapMonthLabels: View {
    let year: Int
    @Environment(\.locale) private var locale
    var body: some View {
        HStack(spacing: 0) {
            ForEach(1...12, id: \.self) { month in
                Text(verbatim: RecapStyle.month(StatsDates.start(year: year, month: month), .narrow, locale: locale))
                    .frame(maxWidth: .infinity)
            }
        }
        .font(.system(size: 11)).foregroundStyle(.white.opacity(0.6))
    }
}

struct RecapSportsCard: View {
    let story: RecapStory
    @Environment(\.recapTime) private var time
    @Environment(\.recapSize) private var size
    @Environment(\.locale) private var locale
    @Environment(DisplayPreferences.self) private var preferences

    var body: some View {
        let short = size.isShort
        let row = short ? AnyLayout(HStackLayout(alignment: .center, spacing: 36)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 28))
        RecapCardLayout {
            row {
                VStack(alignment: .leading, spacing: short ? 12 : 26) {
                    if let top = story.sports.first {
                        RecapHeadline(lead: AppMessages.statsRecapSportsLead(locale: locale), size: min(size.width * 0.15, short ? 44 : 64)) {
                            Text(top.sport.localizedName).foregroundStyle(RecapStyle.color(top.sport))
                        }
                    }
                    VStack(spacing: 6) {
                        months.frame(height: short ? 110 : max(120, size.height * 0.24))
                        RecapMonthLabels(year: story.recap.year)
                    }
                    .accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: short ? 6 : 14) {
                    ForEach(Array(story.sports.enumerated()), id: \.element.sport) { index, item in
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            RoundedRectangle(cornerRadius: 3).fill(RecapStyle.color(item.sport)).frame(width: 10, height: 10)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(item.sport.localizedName).font(.headline)
                                Text(AppMessages.statsRecapSportsDetail(
                                    StatsDisplay.measurement(item.time, metric: .time, units: preferences.units, locale: locale),
                                    String(localized: AppMessages.statsRecapNounActivities(item.count, locale: locale)), locale: locale))
                                    .font(.subheadline).foregroundStyle(RecapStyle.secondary)
                            }
                            Spacer(minLength: 8)
                            Text(verbatim: RecapText.share(item.share)).font(.title2.weight(.semibold)).monospacedDigit()
                        }
                        .accessibilityElement(children: .combine)
                        .recapRise(1.6 + Double(index) * 0.2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    /// Hours per month, stacked by sport, growing in from January.
    private var months: some View {
        let totals = (0..<12).map { month in story.sports.reduce(0) { $0 + $1.months[month] } }
        return Canvas { context, size in
            guard let tallest = totals.max(), tallest > 0 else { return }
            let column = size.width / 12, width = column * 0.8
            for month in 0..<12 where totals[month] > 0 {
                let grown = RecapCurve.spring(time, delay: 0.4 + Double(month) * 0.13, duration: 0.6, bounce: 0.2)
                // Leave room for the spring to overshoot.
                let height = size.height * 0.95 * totals[month] / tallest * grown
                guard height > 0 else { continue }
                let bar = CGRect(x: Double(month) * column + (column - width) / 2, y: size.height - height, width: width, height: height)
                var clipped = context
                clipped.clip(to: Path(roundedRect: bar, cornerRadii: .init(topLeading: 3, topTrailing: 3)))
                var bottom = size.height
                for sport in story.sports where sport.months[month] > 0 {
                    let part = height * sport.months[month] / totals[month]
                    clipped.fill(Path(CGRect(x: bar.minX, y: bottom - part, width: width, height: max(part - 1, 0.5))),
                                 with: .color(RecapStyle.color(sport.sport)))
                    bottom -= part
                }
            }
        }
    }
}

struct RecapPeakCard: View {
    let recap: YearRecap
    let peak: RecapPeak
    @Environment(\.recapTime) private var time
    @Environment(\.recapSize) private var size
    @Environment(\.locale) private var locale
    @Environment(DisplayPreferences.self) private var preferences

    var body: some View {
        let short = size.isShort, month = peak.biggestMonth
        let row = short ? AnyLayout(HStackLayout(alignment: .center, spacing: 36)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 30))
        RecapCardLayout {
            VStack(alignment: .leading, spacing: 0) {
                RecapHeadline(lead: AppMessages.statsRecapPeakLead(locale: locale), size: min(size.width * 0.19, short ? 46 : 84)) {
                    Text(verbatim: RecapStyle.month(StatsDates.start(year: recap.year, month: month.month), locale: locale))
                }
                RecapCountUp(value: month.time, metric: .time, suffix: "\u{a0}" + String(localized: AppMessages.statsRecapPeakDetail(
                    StatsMetric.time.displayUnit(units: preferences.units),
                    String(localized: AppMessages.statsRecapNounActivities(month.count, locale: locale)), locale: locale)))
                .font(.headline.weight(.medium)).foregroundStyle(.white.opacity(0.85))
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 6).recapRise(0.25)
                row {
                    VStack(alignment: .leading, spacing: 6) {
                        rolling.frame(height: short ? 90 : max(120, size.height * 0.26)).accessibilityHidden(true)
                        Divider().overlay(.white.opacity(0.2)).accessibilityHidden(true)
                        RecapMonthLabels(year: recap.year).accessibilityHidden(true)
                        Text(AppMessages.statsRecapPeakChart(locale: locale)).font(.caption).foregroundStyle(.white.opacity(0.6))
                            .padding(.top, 2)
                    }
                    .frame(maxWidth: .infinity)
                    .recapRise(0.4)
                    if let best = peak.best30Days {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(AppMessages.statsRecapPeakBest(locale: locale)).font(.subheadline.weight(.medium)).foregroundStyle(RecapStyle.accent)
                            Text(verbatim: StatsDisplay.measurement(best.total, metric: .time, units: preferences.units, locale: locale))
                                .font((short ? Font.title : .largeTitle).weight(.semibold))
                            Text(AppMessages.statsRecapPeakBestDates(RecapStyle.dayMonth(best.start, locale: locale),
                                                                     RecapStyle.dayMonth(best.end, locale: locale), locale: locale))
                                .font(.subheadline).foregroundStyle(RecapStyle.secondary)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityElement(children: .combine)
                        .recapRise(3.4)
                    }
                }
                .padding(.top, short ? 12 : 30)
            }
        }
    }

    /// Hours over the last 30 days, drawn through the year with the best window marked.
    private var rolling: some View {
        Canvas { context, size in
            guard let highest = peak.rolling.max(), highest > 0 else { return }
            let days = Double(StatsDates.start(year: recap.year + 1) - recap.first)
            func x(_ day: Double) -> Double { (day + 0.5) / days * size.width }
            func y(_ value: Double) -> Double { size.height - value / highest * (size.height - 8) }
            context.clip(to: Path(CGRect(x: 0, y: 0, width: size.width * RecapCurve.linear(time, delay: 0.4, duration: 3), height: size.height)))
            if let best = peak.best30Days {
                let from = x(Double(best.start - recap.first) - 0.5), to = x(Double(best.end - recap.first) + 0.5)
                context.fill(Path(CGRect(x: from, y: 0, width: to - from, height: size.height)), with: .color(RecapStyle.accent.opacity(0.22)))
            }
            var line = Path()
            line.addLines(peak.rolling.enumerated().map { CGPoint(x: x(Double($0.offset)), y: y($0.element)) })
            var area = line
            area.addLine(to: CGPoint(x: x(Double(peak.rolling.count - 1)), y: size.height))
            area.addLine(to: CGPoint(x: x(0), y: size.height))
            area.closeSubpath()
            context.fill(area, with: .color(.white.opacity(0.1)))
            context.stroke(line, with: .color(.white), style: StrokeStyle(lineWidth: 2.5, lineJoin: .round))
        }
    }
}

struct RecapStandoutsCard: View {
    let standouts: [RecapStory.Standout]
    let open: (Int) -> Void
    @Environment(\.recapSize) private var size
    @Environment(\.locale) private var locale

    var body: some View {
        let short = size.isShort
        RecapCardLayout {
            VStack(alignment: .leading, spacing: short ? 10 : 22) {
                Text(AppMessages.statsRecapStandoutsTitle(locale: locale)).font((short ? Font.title2 : .title).bold())
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .recapRise()
                Grid(alignment: .leading, horizontalSpacing: 24, verticalSpacing: short ? 8 : 16) {
                    let columns = short ? 2 : 1
                    ForEach(Array(stride(from: 0, to: standouts.count, by: columns)), id: \.self) { first in
                        GridRow {
                            ForEach(first..<min(first + columns, standouts.count), id: \.self) { index in
                                RecapStandoutRow(standout: standouts[index], delay: 0.4 + Double(index) * 0.7, open: open)
                            }
                        }
                    }
                }
            }
        }
    }
}

private struct RecapStandoutRow: View {
    let standout: RecapStory.Standout
    let delay: Double
    let open: (Int) -> Void
    @Environment(\.recapTime) private var time
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(DisplayPreferences.self) private var preferences

    private var values: String {
        standout.leader.kinds.map { kind in
            let value = RecapStandout.value(standout.leader.activity, kind)
            let metric: StatsMetric? = switch kind { case .distance: .distance; case .elevation: .elevation; case .time: .time; case .kudos: nil }
            return metric.map { StatsDisplay.measurement(value, metric: $0, units: preferences.units, locale: locale) }
                ?? String(localized: AppMessages.statsRecapStandoutsKudosValue(Int(value), locale: locale))
        }.joined(separator: ", ")
    }

    var body: some View {
        let activity = standout.leader.activity.stats, color = RecapStyle.color(activity.sport)
        Button { open(standout.id) } label: {
            HStack(spacing: 14) {
                Group {
                    if let shape = standout.shape {
                        RecapRouteOutline(shape: shape)
                            .trim(from: 0, to: RecapCurve.easeInOut(RecapCurve.linear(time, delay: delay + 0.3, duration: 1.8)))
                            .stroke(color, style: StrokeStyle(lineWidth: 2.4, lineCap: .round, lineJoin: .round))
                            .padding(9)
                    } else {
                        RoundedRectangle(cornerRadius: 3).fill(color).frame(width: 16, height: 16)
                    }
                }
                .frame(width: 68, height: 68)
                .background(.white.opacity(0.08), in: .rect(cornerRadius: 14))
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: RecapText.standoutTitle(standout.leader.kinds, locale: locale))
                        .font(.caption.weight(.medium)).foregroundStyle(color)
                    if activity.name.isEmpty { Text(AppMessages.statsRecapStandoutsUntitled(locale: locale)).font(.headline) }
                    else { Text(verbatim: activity.name).font(.headline).lineLimit(typeSize.isAccessibilitySize ? 3 : 1) }
                    Text(AppMessages.statsRecapStandoutsDetail(values, RecapStyle.dayMonth(activity.day, locale: locale), locale: locale))
                        .font(.subheadline).foregroundStyle(RecapStyle.secondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.white.opacity(0.5))
                    .accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("recap-standout")
        .recapRise(delay)
    }
}

private nonisolated struct RecapRouteOutline: Shape {
    let shape: RecapRouteShape
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.addLines(shape.points.map { CGPoint(x: rect.minX + $0.x * rect.width, y: rect.minY + $0.y * rect.height) })
        return path
    }
}

struct RecapPlacesCard: View {
    let places: RecapPlaces
    @Environment(\.recapSize) private var size
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.locale) private var locale
    @Environment(DisplayPreferences.self) private var preferences

    var body: some View {
        let short = size.isShort, text = RecapText.places(places, locale: locale)
        let row = short ? AnyLayout(HStackLayout(alignment: .center, spacing: 36)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 24))
        RecapCardLayout {
            VStack(alignment: .leading, spacing: 0) {
                RecapHeadline(lead: AppMessages.statsRecapPlacesLead(locale: locale), size: min(size.width * 0.19, short ? 46 : 84)) {
                    HStack(alignment: .firstTextBaseline, spacing: 14) {
                        RecapCountUp(value: Double(text.count), metric: .count)
                        Text(verbatim: RecapText.placeNoun(text.kind, text.count, locale: locale))
                    }
                }
                if !text.detail.isEmpty {
                    Text(verbatim: text.detail).font(.headline.weight(.medium)).foregroundStyle(.white.opacity(0.85))
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 6).recapRise(0.3)
                }
                row {
                    let peaks = places.places.filter { ($0.elevationM ?? 0) > 0 }.prefix(9)
                    if peaks.count >= 3 {
                        RecapRidge(heights: peaks.map { $0.elevationM! })
                            .aspectRatio(3, contentMode: .fit).frame(maxWidth: short ? size.width * 0.42 : .infinity)
                            .accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: short ? 7 : 13) {
                        ForEach(Array(places.places.prefix(4).enumerated()), id: \.element.id) { index, place in
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                PlaceGlyph(kind: place.kind).fill(.white.opacity(0.6)).frame(width: 18, height: 18)
                                    .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }
                                    .accessibilityHidden(true)
                                if typeSize.isAccessibilitySize {
                                    // Names need the whole line; the rest goes below.
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(verbatim: place.name).font(.headline).lineLimit(3)
                                        details(place)
                                    }
                                    Spacer(minLength: 0)
                                } else {
                                    Text(verbatim: place.name).font(.headline).lineLimit(1)
                                    details(place)
                                }
                            }
                            .accessibilityElement(children: .combine)
                            .recapRise(1.6 + Double(index) * 0.25)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.top, short ? 12 : 24)
            }
        }
    }

    @ViewBuilder private func details(_ place: RecapPlaces.Place) -> some View {
        if place.visits > 1 {
            Text(AppMessages.statsRecapPlacesVisits(place.visits, locale: locale))
                .font(.subheadline).foregroundStyle(RecapStyle.secondary).layoutPriority(1)
        }
        if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
        if let height = place.elevationM {
            Text(verbatim: RecapStyle.height(height, units: preferences.units, locale: locale))
                .monospacedDigit().layoutPriority(2)
        }
    }
}

/// The year's highest places as one ridge, tallest in the middle.
private struct RecapRidge: View {
    /// Highest first.
    let heights: [Double]
    @Environment(\.recapTime) private var time

    var body: some View {
        Canvas { context, size in
            let count = heights.count, low = heights.last!, range = max(heights[0] - low, 1)
            let scale = size.height / 200, step = size.width * 0.86 / Double(count), middle = (count - 1) / 2
            for rank in heights.indices.reversed() {
                // Alternate right and left of the highest one.
                let slot = (middle + (rank % 2 == 1 ? (rank + 1) / 2 : -(rank / 2)) + count) % count
                let grown = RecapCurve.spring(time, delay: 0.3 + Double(count - rank) * 0.13, duration: 0.7, bounce: 0.15)
                let full = (80 + (heights[rank] - low) / range * 100) * scale
                let center = size.width * 0.07 + step * (Double(slot) + 0.5), half = full * 0.72
                var peak = Path()
                peak.addLines([CGPoint(x: center - half, y: size.height), CGPoint(x: center, y: size.height - full * grown),
                               CGPoint(x: center + half, y: size.height)])
                peak.closeSubpath()
                guard grown > 0 else { continue }
                context.fill(peak, with: .color(rank == 0 ? RecapStyle.accent.opacity(0.95) : RecapStyle.ridge.opacity(0.4)))
                context.stroke(peak, with: .color(RecapStyle.stage), lineWidth: 1.5)
            }
        }
    }
}

struct RecapCountriesCard: View {
    let year: Int
    let visited: VisitedCountries
    @Environment(\.recapTime) private var time
    @Environment(\.recapSize) private var size
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.locale) private var locale

    var body: some View {
        let short = size.isShort, areas = visited.leading, detail = RecapText.countries(visited, locale: locale)
        let row = short ? AnyLayout(HStackLayout(alignment: .center, spacing: 36)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 28))
        RecapCardLayout {
            row {
                VStack(alignment: .leading, spacing: 0) {
                    RecapHeadline(lead: AppMessages.statsRecapCountriesLead(locale: locale), size: min(size.width * 0.15, short ? 44 : 72)) {
                        HStack(alignment: .firstTextBaseline, spacing: 14) {
                            RecapCountUp(value: Double(areas.count), metric: .count)
                            Text(verbatim: RecapText.areaNoun(visited.level, areas.count, locale: locale))
                        }
                    }
                    if !detail.isEmpty {
                        Text(verbatim: detail).font(.headline.weight(.medium)).foregroundStyle(.white.opacity(0.85))
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.top, 6).recapRise(0.3)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: short ? 8 : 16) {
                    ForEach(Array(areas.prefix(5).enumerated()), id: \.element.id) { index, area in
                        VStack(alignment: .leading, spacing: 6) {
                            title(area)
                            strip(area, start: 1 + Double(index) * 0.35).frame(height: short ? 6 : 8).accessibilityHidden(true)
                        }
                        .accessibilityElement(children: .combine)
                        .recapRise(0.8 + Double(index) * 0.35)
                    }
                    RecapMonthLabels(year: year).accessibilityHidden(true).recapRise(0.8)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func title(_ area: VisitedCountries.Area) -> some View {
        // Large text needs the whole line for a name.
        let line = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        return line {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                if visited.level == .country { Text(verbatim: Regions.flag(area.code)).accessibilityHidden(true) }
                Text(verbatim: Regions.name(area.code)).lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
            }
            .font(.headline)
            if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
            Text(AppMessages.statsRecapNounActivities(area.count, locale: locale))
                .font(.subheadline).foregroundStyle(RecapStyle.secondary).monospacedDigit().layoutPriority(1)
        }
    }

    /// The months of the year, brighter with more activities.
    private func strip(_ area: VisitedCountries.Area, start: Double) -> some View {
        let busiest = Double(area.months.max() ?? 1)
        return Canvas { context, size in
            let column = size.width / 12
            for month in 0..<12 {
                let cell = Path(roundedRect: CGRect(x: Double(month) * column + 2, y: 0, width: column - 4, height: size.height), cornerRadius: 3)
                context.fill(cell, with: .color(.white.opacity(0.08)))
                guard area.months[month] > 0 else { continue }
                let shown = RecapCurve.linear(time, delay: start + Double(month) * 0.09, duration: 0.3)
                let strength = 0.45 + 0.55 * (Double(area.months[month]) / busiest).squareRoot()
                context.fill(cell, with: .color(RecapStyle.accent.opacity(strength * shown)))
            }
        }
    }
}

struct RecapSummaryCard: View {
    let story: RecapStory
    @Environment(\.recapSize) private var size
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(DisplayPreferences.self) private var preferences

    private struct Fact: Identifiable { let label: String, value: String; var id: String { label } }
    private var facts: [Fact] {
        let recap = story.recap
        var facts: [Fact] = []
        func add(_ label: LocalizedStringResource, _ value: String) { facts.append(.init(label: String(localized: label), value: value)) }
        for (metric, label) in [(StatsMetric.distance, AppMessages.statsRecapSummaryDistance(locale: locale)),
                                (.elevation, AppMessages.statsRecapSummaryElevation(locale: locale)),
                                (.time, AppMessages.statsRecapSummaryTime(locale: locale))] where recap.totals[metric] > 0 {
            add(label, StatsDisplay.measurement(recap.totals[metric], metric: metric, units: preferences.units, locale: locale))
        }
        add(AppMessages.statsRecapSummaryActiveDays(locale: locale), StatsDisplay.number(Double(recap.days.count), locale: locale))
        if let streak = recap.longestStreak, streak.days > 1 {
            add(AppMessages.statsRecapSummaryLongestStreak(locale: locale),
                String(localized: AppMessages.statsRecapSummaryStreakValue(streak.days, locale: locale)))
        }
        if let top = story.sports.first { add(AppMessages.statsRecapSummaryTopSport(locale: locale), top.sport.name) }
        if let peak = story.peak {
            add(AppMessages.statsRecapSummaryBiggestMonth(locale: locale),
                RecapStyle.month(StatsDates.start(year: recap.year, month: peak.biggestMonth.month), locale: locale))
        }
        if let highest = story.places?.places.first, let height = highest.elevationM, height > 0 {
            add(AppMessages.statsRecapSummaryHighestPlace(locale: locale), String(localized: AppMessages.statsRecapSummaryPlaceValue(
                highest.name, RecapStyle.height(height, units: preferences.units, locale: locale), locale: locale)))
        }
        return facts
    }

    var body: some View {
        let short = size.isShort, facts = facts
        let columns = typeSize.isAccessibilitySize ? 1 : short ? 4 : 2
        RecapCardLayout(alignment: short ? .leading : .bottomLeading) {
            VStack(alignment: .leading, spacing: 0) {
                Text(story.recap.complete ? AppMessages.statsRecapSummaryComplete(locale: locale) : AppMessages.statsRecapSummarySoFar(locale: locale))
                    .font(.title3.weight(.medium)).foregroundStyle(.white.opacity(0.85)).recapRise()
                Text(verbatim: String(story.recap.year))
                    .font(.system(size: min(size.width * 0.3, size.height * (short ? 0.26 : 0.22)), weight: .bold)).tracking(-3)
                    .lineLimit(1).minimumScaleFactor(0.5)
                    .accessibilityAddTraits(.isHeader)
                    .recapRise(0.1)
                Grid(alignment: .topLeading, horizontalSpacing: 20, verticalSpacing: short ? 12 : 20) {
                    ForEach(Array(stride(from: 0, to: facts.count, by: columns)), id: \.self) { first in
                        GridRow {
                            ForEach(first..<min(first + columns, facts.count), id: \.self) { index in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(verbatim: facts[index].label).font(.subheadline).foregroundStyle(RecapStyle.secondary)
                                    Text(verbatim: facts[index].value).font(.title3.weight(.semibold))
                                }
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .accessibilityElement(children: .combine)
                                .recapRise(0.4 + Double(index) * 0.12)
                            }
                        }
                    }
                }
                .padding(.top, short ? 10 : 24)
            }
            .padding(.bottom, short ? 0 : 12)
        }
        .background {
            if let routes = story.routes {
                RecapRouteCanvas(recap: story.recap, map: routes)
                    .id(story.id)
                    // The finished map, as a backdrop.
                    .environment(\.recapTime, .infinity)
                    .opacity(0.45)
                    .overlay {
                        LinearGradient(stops: [.init(color: RecapStyle.stage, location: 0),
                                               .init(color: RecapStyle.stage.opacity(0.2), location: 0.16),
                                               .init(color: RecapStyle.stage.opacity(0.3), location: 0.35),
                                               .init(color: RecapStyle.stage, location: 0.62)],
                                       startPoint: .top, endPoint: .bottom)
                    }
                    .ignoresSafeArea()
                    .accessibilityHidden(true)
            }
        }
    }
}
