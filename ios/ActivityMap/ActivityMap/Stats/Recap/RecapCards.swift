import SwiftUI

struct RecapCard: View {
    let id: RecapCardID
    let story: RecapStory
    let openActivity: (Int) -> Void
    var body: some View {
        switch id {
        case .opening: RecapOpeningCard(story: story)
        case .totals: RecapTotalsCard(recap: story.recap)
        case .rhythm: RecapRhythmCard(recap: story.recap)
        case .sports: RecapSportsCard(story: story)
        case .peak: if let peak = story.peak { RecapPeakCard(recap: story.recap, peak: peak) }
        case .standouts: RecapStandoutsCard(standouts: story.standouts, open: openActivity)
        case .places: if let places = story.places { RecapPlacesCard(places: places) }
        case .countries: RecapCountriesCard(year: story.recap.year, visited: story.countries)
        case .summary: RecapSummaryCard(story: story)
        }
    }
}

/// Centres a card, and lets large text scroll instead of being cut off.
struct RecapCardLayout<Content: View>: View {
    var alignment = Alignment.leading
    @ViewBuilder var content: Content
    @Environment(\.recapScrolled) private var scrolled
    var body: some View {
        ViewThatFits(in: .vertical) {
            content.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment)
            ScrollView { content.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 8) }
                .scrollIndicators(.visible)
                .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > 1 } action: { scrolled($1) }
        }
        .padding(.horizontal, 24)
    }
}

extension CGSize {
    /// iPhone landscape: cards spread sideways instead of down.
    var isShort: Bool { height < 420 }
}

struct RecapOpeningCard: View {
    let story: RecapStory
    @Environment(\.recapTime) private var time
    @Environment(\.recapSize) private var size
    @Environment(\.locale) private var locale

    private var caption: String {
        guard story.routes != nil else { return String(localized: AppMessages.statsRecapOpeningTitle(locale: locale)) }
        // The month being drawn.
        let now = RecapCurve.linear(time, duration: RecapRouteCanvas.seconds * 0.85)
        let day = story.recap.first + Int((now * Double(story.recap.last - story.recap.first)).rounded())
        return RecapStyle.month(day, locale: locale)
    }
    private var sentence: String {
        let count = Int(story.recap.totals.count)
        let text = String(localized: story.recap.complete ? AppMessages.statsRecapOpeningCount(count, locale: locale)
            : AppMessages.statsRecapOpeningCountSoFar(count, locale: locale))
        return story.routes == nil ? text : text + " " + String(localized: AppMessages.statsRecapOpeningRoutes(locale: locale))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Spacer(minLength: 0)
            Text(verbatim: caption).font(.subheadline.weight(.medium)).foregroundStyle(RecapStyle.secondary)
                .contentTransition(.identity)
                .accessibilityHidden(story.routes != nil)
                .recapRise()
            Text(verbatim: String(story.recap.year))
                .font(.system(size: min(size.width * 0.38, size.height * 0.3), weight: .bold))
                .tracking(-4).lineLimit(1).minimumScaleFactor(0.5)
                .accessibilityAddTraits(.isHeader)
                .recapRise(0.15)
            Text(verbatim: sentence).font(.title3.weight(.medium))
                .fixedSize(horizontal: false, vertical: true)
                .recapRise(0.5)
            if let elsewhere = story.routes?.elsewhere, elsewhere > 0 {
                Text(AppMessages.statsRecapOpeningElsewhere(elsewhere, locale: locale))
                    .font(.subheadline).foregroundStyle(RecapStyle.secondary)
                    .padding(.top, 6).recapRise(0.9)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(.horizontal, 24).padding(.bottom, 8)
        .background {
            if let routes = story.routes {
                RecapRouteCanvas(recap: story.recap, map: routes).id(story.id)
                    .overlay {
                        LinearGradient(stops: [.init(color: RecapStyle.stage, location: 0),
                                               .init(color: .clear, location: 0.16),
                                               .init(color: .clear, location: 0.42),
                                               .init(color: RecapStyle.stage.opacity(0.85), location: 0.7),
                                               .init(color: RecapStyle.stage, location: 0.92)],
                                       startPoint: .top, endPoint: .bottom)
                    }
                    .ignoresSafeArea()
                    .accessibilityHidden(true)
            }
        }
    }
}

struct RecapTotalsCard: View {
    let recap: YearRecap
    @Environment(\.recapSize) private var size
    @Environment(\.locale) private var locale
    @Environment(DisplayPreferences.self) private var preferences

    /// A year of, say, gym sessions has no distance; lead with what it does have.
    private var metrics: [StatsMetric] {
        [.distance, .elevation, .time, .count].filter { recap.totals[$0] > 0 }
    }
    private func label(_ metric: StatsMetric) -> LocalizedStringResource {
        switch metric {
        case .distance: AppMessages.statsRecapTotalsDistance(locale: locale)
        case .elevation: AppMessages.statsRecapTotalsElevation(locale: locale)
        case .time: AppMessages.statsRecapTotalsTime(locale: locale)
        case .count: AppMessages.statsRecapTotalsCount(locale: locale)
        }
    }
    private func unit(_ metric: StatsMetric) -> String {
        metric == .count ? RecapText.activitiesNoun(recap.totals.count, locale: locale)
            : metric.displayUnit(units: preferences.units)
    }

    var body: some View {
        let short = size.isShort, lead = metrics.first ?? .count
        RecapCardLayout {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(label(lead)).font(.title3.weight(.medium)).foregroundStyle(RecapStyle.secondary).recapRise()
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        RecapCountUp(value: recap.totals[lead], metric: lead)
                            .font(.system(size: min(size.width * 0.24, size.height * (short ? 0.24 : 0.17)), weight: .bold))
                            .tracking(-2)
                        Text(verbatim: unit(lead)).font(.title.weight(.semibold)).foregroundStyle(RecapStyle.accent)
                    }
                    .lineLimit(1).minimumScaleFactor(0.4)
                    .recapRise(0.1)
                    change(lead).recapRise(0.2)
                }
                .accessibilityElement(children: .combine)
                let rest = Array(metrics.dropFirst().enumerated())
                let row = short ? AnyLayout(HStackLayout(alignment: .top, spacing: 32))
                    : AnyLayout(VStackLayout(alignment: .leading, spacing: 20))
                row {
                    ForEach(rest, id: \.element) { index, metric in
                        VStack(alignment: .leading, spacing: 1) {
                            Text(label(metric)).font(.subheadline).foregroundStyle(RecapStyle.secondary)
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                RecapCountUp(value: recap.totals[metric], metric: metric)
                                    .font((short ? Font.title : .largeTitle).weight(.semibold))
                                Text(verbatim: unit(metric)).font(.headline.weight(.medium)).foregroundStyle(RecapStyle.secondary)
                            }
                            .lineLimit(1).minimumScaleFactor(0.5)
                            change(metric)
                        }
                        .accessibilityElement(children: .combine)
                        .recapRise(0.5 + Double(index) * 0.25)
                    }
                }
                .padding(.top, short ? 12 : 34)
                if let fact = RecapText.fact(recap.totals, locale: locale) {
                    Text(verbatim: fact).font(short ? .headline : .title3.weight(.medium))
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, short ? 10 : 34)
                        .recapRise(2)
                }
            }
        }
    }

    @ViewBuilder private func change(_ metric: StatsMetric) -> some View {
        if let text = RecapText.change(recap, metric, locale: locale) {
            Text(verbatim: text).font(.subheadline).foregroundStyle(RecapStyle.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct RecapRhythmCard: View {
    let recap: YearRecap
    @Environment(\.recapSize) private var size
    @Environment(\.locale) private var locale

    private var sports: [ActivityCategory] {
        let present = Set(recap.days.values.map(\.sport))
        return ActivityCategory.allCases.filter(present.contains)
    }

    var body: some View {
        let short = size.isShort
        let row = short ? AnyLayout(HStackLayout(alignment: .center, spacing: 28))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
        RecapCardLayout {
            VStack(alignment: .leading, spacing: short ? 12 : 26) {
                Text(recap.complete ? AppMessages.statsRecapRhythmDays(recap.days.count, locale: locale)
                    : AppMessages.statsRecapRhythmDaysSoFar(recap.days.count, locale: locale))
                    .font((short ? Font.title2 : .title).bold())
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .recapRise()
                row {
                    RecapDayGrid(recap: recap)
                        .aspectRatio(RecapDayGrid.aspectRatio, contentMode: .fit)
                        .frame(maxWidth: short ? size.width * 0.58 : .infinity)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: short ? 18 : 30) {
                        legend.recapRise(0.4)
                        if let streak = recap.longestStreak, streak.days > 1 {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(AppMessages.statsRecapRhythmStreak(streak.days, locale: locale))
                                    .font((short ? Font.title2 : .largeTitle).weight(.semibold))
                                Text(AppMessages.statsRecapRhythmStreakDates(
                                    RecapStyle.dayMonth(streak.start, locale: locale),
                                    RecapStyle.dayMonth(streak.end, locale: locale), locale: locale))
                                    .font(.subheadline).foregroundStyle(RecapStyle.secondary)
                            }
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityElement(children: .combine)
                            .recapRise(4.6)
                        }
                    }
                    .padding(.top, short ? 0 : 18)
                }
            }
        }
    }

    private var legend: some View {
        RecapFlow(spacing: 14, lineSpacing: 6) {
            ForEach(sports) { sport in
                HStack(spacing: 6) {
                    RoundedRectangle(cornerRadius: 3).fill(RecapStyle.color(sport)).frame(width: 10, height: 10)
                    Text(sport.localizedName).font(.caption).foregroundStyle(RecapStyle.secondary)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// The year as twelve rows of days, filling in through the year.
private struct RecapDayGrid: View {
    let recap: YearRecap
    static let labelWidth = 0.65 // in cells
    static var aspectRatio: CGFloat { (31 + labelWidth) / 12 }
    @Environment(\.recapTime) private var time
    @Environment(\.locale) private var locale

    var body: some View {
        let longest = recap.days.values.map(\.time).max() ?? 0
        let span = Double(max(recap.last - recap.first, 1))
        Canvas { context, size in
            let step = min(size.width / (31 + Self.labelWidth), size.height / 12), cell = step * 0.84
            for month in 1...12 {
                let start = StatsDates.start(year: recap.year, month: month)
                let end = StatsDates.start(year: recap.year, month: month + 1)
                let y = Double(month - 1) * step
                context.draw(Text(verbatim: RecapStyle.month(start, .narrow, locale: locale))
                    .font(.system(size: min(11, step * 0.95))).foregroundStyle(.white.opacity(0.6)),
                    at: CGPoint(x: 0, y: y + cell / 2), anchor: .leading)
                for day in start..<end {
                    let rect = CGRect(x: (Double(day - start) + Self.labelWidth) * step, y: y, width: cell, height: cell)
                    context.fill(Path(roundedRect: rect, cornerRadius: cell * 0.25),
                                 with: .color(.white.opacity(day > recap.last ? 0.035 : 0.08)))
                    guard let active = recap.days[day] else { continue }
                    let delay = 0.3 + Double(day - recap.first) / span * 4.2
                    let grown = RecapCurve.spring(time, delay: delay, duration: 0.45, bounce: 0.45)
                    guard grown > 0 else { continue }
                    // Longer days are stronger; short ones stay visible.
                    let strength = 0.65 + 0.35 * (longest > 0 ? sqrt(active.time / longest) : 1)
                    let inset = cell / 2 * (1 - grown)
                    context.fill(Path(roundedRect: rect.insetBy(dx: inset, dy: inset), cornerRadius: cell * 0.25 * grown),
                                 with: .color(RecapStyle.color(active.sport).opacity(strength)))
                }
            }
        }
    }
}

/// Wraps the legend's items onto as many lines as they need.
private struct RecapFlow: Layout {
    let spacing: CGFloat
    let lineSpacing: CGFloat

    private func arrange(_ width: CGFloat, _ subviews: Subviews) -> (size: CGSize, origins: [CGPoint]) {
        var origins: [CGPoint] = [], x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.init(width: width, height: nil))
            if x > 0, x + size.width > width { x = 0; y += line + lineSpacing; line = 0 }
            origins.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            line = max(line, size.height)
            widest = max(widest, x - spacing)
        }
        return (CGSize(width: widest, height: y + line), origins)
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(proposal.width ?? .infinity, subviews).size
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, origin) in zip(subviews, arrange(bounds.width, subviews).origins) {
            view.place(at: CGPoint(x: bounds.minX + origin.x, y: bounds.minY + origin.y),
                       proposal: .init(width: bounds.width, height: nil))
        }
    }
}
