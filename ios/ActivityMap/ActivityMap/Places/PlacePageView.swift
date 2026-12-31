import SwiftUI

/// Everything known about one place across the whole library.
/// Browsing filters only highlight which visits they include.
struct PlacePageView: View {
    @Bindable var store: ActivityStore
    let place: LibraryPlace
    var showsHeader = true
    var headerTrailingInset: CGFloat = 0
    let onOpenActivity: (Int) -> Void
    let onShow: (AppTab) -> Void

    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    @Environment(\.locale) private var locale
    private var units: UnitSystem { preferences?.units ?? .metric }
    private var dateFormat: PreferredDateFormat { preferences?.dateFormat ?? .system }

    private var matchingIDs: Set<Int> { Set(store.browsingActivities.map(\.id)) }
    private var isFiltered: Bool { store.activeFilterCount > 0 || store.onlySelected }

    private var currentYear: Int {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar.component(.year, from: .now)
    }

    var body: some View {
        let history = PlaceHistory(place: place, activityByID: { store.activity(id: $0) }, currentYear: currentYear)
        let matching = matchingIDs
        let count = place.activityCount
        let included = place.activityIDs.filter { matching.contains($0) }.count

        ScrollView {
            VStack(alignment: .leading, spacing: AppTheme.Spacing.large) {
                if showsHeader {
                    header
                } else {
                    quickActionsBar
                }

                summaryMetrics(count: count)

                if isFiltered {
                    filterMatchBanner(included: included, total: count)
                }

                if count >= PlaceHistory.yearsMinimumVisits && !history.years.isEmpty {
                    PlaceVisitsPerYearSection(history: history)
                }

                if count >= PlaceHistory.seasonMinimumVisits {
                    PlaceTimeOfYearSection(months: history.months, locale: locale)
                }

                if history.longestGapDays > 0 {
                    Text("Longest gap between visits: \(PlaceHistory.formatGap(days: history.longestGapDays, locale: locale))")
                        .font(.caption)
                        .foregroundStyle(AppTheme.secondaryText)
                        .accessibilityIdentifier("place-longest-gap")
                }

                activitiesSection(visits: history.visits, matching: matching)
            }
            .padding(.horizontal, AppTheme.Spacing.large)
            .padding(.vertical, AppTheme.Spacing.medium)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(AppTheme.surface)
        .accessibilityIdentifier("place-page")
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 12) {
            PlaceGlyphBadge(kind: place.place.kind, size: 38)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: place.place.name)
                    .font(.headline)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("place-page-name")
                Text(subtitle)
                    .font(.caption)
                    .foregroundStyle(AppTheme.secondaryText)
                regions
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            showButtons
        }
        .padding(.trailing, headerTrailingInset)
    }

    private var quickActionsBar: some View {
        HStack(spacing: 12) {
            PlaceGlyphBadge(kind: place.place.kind, size: 32)
            VStack(alignment: .leading, spacing: 2) {
                Text(subtitle)
                    .font(.subheadline)
                    .foregroundStyle(AppTheme.secondaryText)
                regions
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            showButtons
        }
    }

    @ViewBuilder private var regions: some View {
        if !place.regions.isEmpty {
            Text(verbatim: Regions.describe(place.regions))
                .font(.caption)
                .foregroundStyle(AppTheme.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("place-regions")
        }
    }

    private var showButtons: some View {
        HStack(spacing: 4) {
            Button { onShow(.list) } label: {
                Image(systemName: "list.bullet")
                    .font(.body.weight(.semibold))
                    .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(AppTheme.accent)
            .accessibilityLabel("Show activities")
            .accessibilityIdentifier("place-show-list")

            Button { onShow(.map) } label: {
                Image(systemName: "map")
                    .font(.body.weight(.semibold))
                    .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(AppTheme.accent)
            .accessibilityLabel("Show on map")
            .accessibilityIdentifier("place-show-map")
        }
    }

    private var subtitle: String {
        var parts = [place.kindLabel]
        if let elevation = place.place.elevationM {
            parts.append(Formatters.elevation(elevation, locale: locale, units: units))
        }
        return parts.joined(separator: " · ")
    }

    private func summaryMetrics(count: Int) -> some View {
        VStack(spacing: 0) {
            Divider()
            HStack(spacing: 8) {
                metricCell(
                    value: "\(count)",
                    label: count == 1 ? "Visit, all time" : "Visits, all time"
                )
                metricCell(
                    value: Formatters.shortDate(place.firstVisit, timeZone: .gmt, locale: locale, dateFormat: dateFormat),
                    label: "First visit"
                )
                metricCell(
                    value: Formatters.shortDate(place.latestVisit, timeZone: .gmt, locale: locale, dateFormat: dateFormat),
                    label: "Last visit"
                )
            }
            .padding(.vertical, 12)
            Divider()
        }
    }

    private func metricCell(value: String, label: String) -> some View {
        VStack(spacing: 3) {
            Text(verbatim: value)
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.75)
            Text(label)
                .font(.caption)
                .foregroundStyle(AppTheme.secondaryText)
                .multilineTextAlignment(.center)
                .lineLimit(2)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(value)
    }

    private func filterMatchBanner(included: Int, total: Int) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "line.3.horizontal.decrease.circle")
                .foregroundStyle(AppTheme.accent)
            Text("\(Text("\(included) of \(total)").fontWeight(.semibold)) \(total == 1 ? "visit matches" : "visits match") your filters")
                .font(.caption)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppTheme.accent.opacity(0.10), in: RoundedRectangle(cornerRadius: 8))
        .accessibilityIdentifier("place-filter-match")
    }

    private func activitiesSection(visits: [Activity], matching: Set<Int>) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Activities")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(AppTheme.secondaryText)
                .accessibilityAddTraits(.isHeader)

            VStack(spacing: 0) {
                ForEach(visits) { activity in
                    let outside = !matching.contains(activity.id)
                    Divider()
                    Button { onOpenActivity(activity.id) } label: {
                        HStack(spacing: 10) {
                            BrowseSportSymbol(category: activity.category)
                                .opacity(outside ? 0.4 : 1)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: activity.name)
                                    .font(.subheadline.weight(outside ? .regular : .medium))
                                    .foregroundStyle(outside ? AppTheme.secondaryText : .primary)
                                    .lineLimit(1)
                                Text(activityMetricsLine(activity))
                                    .font(.caption)
                                    .monospacedDigit()
                                    .foregroundStyle(AppTheme.secondaryText)
                                    .lineLimit(1)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            Text(Formatters.shortDate(activity.startDateLocal, timeZone: .gmt, locale: locale, dateFormat: dateFormat))
                                .font(.caption)
                                .monospacedDigit()
                                .foregroundStyle(outside ? AppTheme.secondaryText : .primary)
                                .fixedSize()
                        }
                        .padding(.vertical, 8)
                        .frame(minHeight: 48)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(activity.name)\(outside ? ", hidden by filters" : "")")
                    .accessibilityIdentifier("place-visit-\(activity.id)")
                }
            }
        }
    }

    private func activityMetricsLine(_ activity: Activity) -> String {
        var parts = [Formatters.distance(activity.distance, locale: locale, units: units)]
        if let gain = activity.totalElevationGain {
            parts.append("↑ \(Formatters.elevation(gain, locale: locale, units: units))")
        }
        return parts.joined(separator: " · ")
    }
}

struct PlaceGlyphBadge: View {
    let kind: ActivityMapAPI.PlaceKind
    var size: CGFloat = 34

    var body: some View {
        PlaceGlyph(kind: kind)
            .fill(Color.primary)
            .frame(width: size * 0.56, height: size * 0.56)
            .frame(width: size, height: size)
            .background(Color.primary.opacity(0.09), in: RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
            .accessibilityHidden(true)
    }
}

private struct PlaceVisitsPerYearSection: View {
    let history: PlaceHistory
    private let barHeight: CGFloat = 56

    var body: some View {
        let years = history.years
        let most = max(1, years.map(\.total).max() ?? 1)
        let categories = history.activeCategories
        let every = max(1, Int(ceil(Double(years.count) / 14.0)))
        let shortLabels = years.count > 6

        VStack(alignment: .leading, spacing: 8) {
            Text("Visits per year")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(AppTheme.secondaryText)
                .accessibilityAddTraits(.isHeader)

            HStack(alignment: .bottom, spacing: 2) {
                ForEach(Array(years.enumerated()), id: \.element.id) { index, bucket in
                    let activeInYear = categories.filter { (bucket.sports[$0] ?? 0) > 0 }
                    VStack(spacing: 2) {
                        VStack(spacing: 1) {
                            Spacer(minLength: 0)
                            if bucket.total > 0 {
                                Text("\(bucket.total)")
                                    .font(.system(size: 10).monospacedDigit())
                                    .foregroundStyle(AppTheme.secondaryText)
                            }
                            ForEach(Array(activeInYear.enumerated()), id: \.element.id) { segIndex, category in
                                let count = bucket.sports[category] ?? 0
                                let height = max(2, CGFloat(count) / CGFloat(most) * barHeight)
                                UnevenRoundedRectangle(
                                    topLeadingRadius: segIndex == 0 ? 3 : 0,
                                    bottomLeadingRadius: 0,
                                    bottomTrailingRadius: 0,
                                    topTrailingRadius: segIndex == 0 ? 3 : 0
                                )
                                .fill(category.color)
                                .frame(maxWidth: 18)
                                .frame(height: height)
                            }
                        }
                        .frame(height: barHeight + 16)

                        Divider()

                        let showLabel = (years.count - 1 - index) % every == 0
                        Text(verbatim: showLabel ? (shortLabels ? "’\(String(bucket.year).suffix(2))" : String(bucket.year)) : " ")
                            .font(.system(size: 10).monospacedDigit())
                            .foregroundStyle(AppTheme.secondaryText)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(yearsAccessibilitySummary(years: years, categories: categories))
            .accessibilityIdentifier("place-years-chart")

            FlowWrapLayout(horizontalSpacing: 14, verticalSpacing: 6) {
                ForEach(categories) { category in
                    HStack(spacing: 5) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(category.color)
                            .frame(width: 10, height: 10)
                        Text(category.name)
                            .font(.caption)
                        Text("\(history.sports[category] ?? 0)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(AppTheme.secondaryText)
                    }
                }
            }
        }
    }

    private func yearsAccessibilitySummary(years: [PlaceHistory.YearBucket], categories: [ActivityCategory]) -> String {
        let parts = years.filter { $0.total > 0 }.map { bucket in
            let breakdown = categories.compactMap { category -> String? in
                guard let count = bucket.sports[category], count > 0 else { return nil }
                return "\(count) \(category.name)"
            }.joined(separator: ", ")
            return "\(bucket.year): \(breakdown)"
        }
        return "Visits per year: \(parts.joined(separator: "; "))"
    }
}

private struct PlaceTimeOfYearSection: View {
    let months: [Int]
    let locale: Locale

    private var narrowSymbols: [String] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = locale
        return calendar.veryShortMonthSymbols
    }

    private var longSymbols: [String] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = locale
        return calendar.monthSymbols
    }

    var body: some View {
        let most = max(1, months.max() ?? 1)
        let narrow = narrowSymbols
        let long = longSymbols

        VStack(alignment: .leading, spacing: 8) {
            Text("Time of year")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(AppTheme.secondaryText)
                .accessibilityAddTraits(.isHeader)

            HStack(spacing: 4) {
                ForEach(0..<12, id: \.self) { index in
                    let count = index < months.count ? months[index] : 0
                    let opacity = count > 0 ? 0.15 + 0.35 * (Double(count) / Double(most)) : 0
                    VStack(spacing: 3) {
                        RoundedRectangle(cornerRadius: 4)
                            .fill(count > 0 ? AppTheme.accent.opacity(opacity) : Color(uiColor: .secondarySystemFill))
                            .frame(height: 28)
                            .overlay {
                                if count > 0 {
                                    Text("\(count)")
                                        .font(.system(size: 11, weight: .medium).monospacedDigit())
                                        .foregroundStyle(.primary)
                                }
                            }
                        Text(index < narrow.count ? narrow[index] : "")
                            .font(.system(size: 10))
                            .foregroundStyle(AppTheme.secondaryText)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(monthsAccessibilitySummary(long: long))
            .accessibilityIdentifier("place-months-chart")
        }
    }

    private func monthsAccessibilitySummary(long: [String]) -> String {
        let parts = months.enumerated().compactMap { index, count -> String? in
            guard count > 0, index < long.count else { return nil }
            return "\(long[index]): \(count)"
        }
        return "Visits by month: \(parts.joined(separator: ", "))"
    }
}

/// Simple wrapping horizontal layout for pills and chart legends.
struct FlowWrapLayout: Layout {
    var horizontalSpacing: CGFloat = 8
    var verticalSpacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var usedWidth: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > maxWidth {
                x = 0
                y += rowHeight + verticalSpacing
                rowHeight = 0
            }
            usedWidth = max(usedWidth, x + size.width)
            rowHeight = max(rowHeight, size.height)
            x += size.width + horizontalSpacing
        }
        return CGSize(width: min(maxWidth, usedWidth), height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > bounds.minX && x + size.width > bounds.maxX {
                x = bounds.minX
                y += rowHeight + verticalSpacing
                rowHeight = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            rowHeight = max(rowHeight, size.height)
            x += size.width + horizontalSpacing
        }
    }
}
