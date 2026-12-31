import SwiftUI

struct ActivityRowView: View {
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    private var units: UnitSystem { preferences?.units ?? .metric }
    @Environment(\.locale) private var locale
    @Bindable var store: ActivityStore
    let activity: Activity
    var availableWidth: CGFloat = 390
    var isInspected = false
    /// What the row shows; compact beside an open activity.
    var settings: ActivityListSettings
    var speedDisplay: SpeedDisplay = .speed
    /// Shared by all rows, so the List formats them once instead of per row.
    var widthReferences: [ActivityListMetric: String] = [:]
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.verticalSizeClass) private var verticalSizeClass

    private var isSelected: Bool { store.selectedActivityIDs.contains(activity.id) }
    private var isActive: Bool { store.activeActivityID == activity.id }
    private var hasGeometry: Bool { store.canShowOnMap(activity.id) }

    private var usesTable: Bool { ActivityTableLayout.supports(settings, typeSize: typeSize, availableWidth: availableWidth) }

    var body: some View {
        // Formatted once per update: the visible cells and the accessibility
        // value show the same numbers. Compact rows show fewer metrics, but
        // the accessibility value keeps every chosen one.
        let described = store.listPresentation.settings.orderedMetrics
        let formatted = Dictionary(uniqueKeysWithValues: described.map { ($0, value($0)) })
        let values = settings.orderedMetrics.map { formatted[$0] ?? value($0) }
        HStack(alignment: usesTable ? .center : .top, spacing: 0) {
            ActivitySelectionSymbol(store: store, activity: activity)
            Button(action: inspect) {
                Group {
                    if usesTable {
                        tableContent(values)
                    } else {
                        VStack(alignment: .leading, spacing: AppTheme.Spacing.small) {
                            BrowseActivityHeading(activity: activity, isActive: isActive, comfortable: settings.density == .comfortable)
                            metrics(values)
                        }
                    }
                }
                .frame(maxWidth: .infinity, minHeight: AppTheme.minimumTarget, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Details for \(activity.name)")
            .accessibilityValue(accessibleDetails(described.map { ($0, formatted[$0] ?? Formatters.unknown) }))
            .accessibilityHint("Inspect activity without changing selection")
            .modifier(ActivityRowContextMenu(activity: activity, store: store, showsMapAction: true))
        }
        .padding(.vertical, settings.density == .compact || verticalSizeClass == .compact ? 0 : 2)
        .contentShape(Rectangle())
        .swipeActions(edge: .leading, allowsFullSwipe: false) {
            if hasGeometry {
                Button { store.showOnMap(activity.id) } label: {
                    BrowseActionLabel(.showOnMap)
                }.tint(AppTheme.accent)
            }
        }
        .accessibilityIdentifier("activity-list-row-\(activity.id)")
    }

    private func value(_ metric: ActivityListMetric) -> String {
        metric.value(for: activity, speedDisplay: speedDisplay, units: units, locale: locale)
    }

    private func tableContent(_ values: [String]) -> some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 2) {
                    Text(activity.name)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(settings.density == .compact ? 1 : 2)
                    if isActive {
                        Image(systemName: ActiveRoutePresentation.glyph(active: true, variant: .badge)).font(.caption2).foregroundStyle(AppTheme.accent)
                    }
                }
                if !ActivityTableLayout.showsDate(settings, availableWidth: availableWidth) {
                    Text(Formatters.shortDate(activity.startDateLocal, timeZone: .gmt, locale: locale, dateFormat: preferences?.dateFormat ?? .system))
                        .font(.caption2).foregroundStyle(AppTheme.secondaryText)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.trailing, 6)
            if ActivityTableLayout.showsDate(settings, availableWidth: availableWidth) {
                Text(Formatters.shortDate(activity.startDateLocal, timeZone: .gmt, locale: locale, dateFormat: preferences?.dateFormat ?? .system))
                    .font(.caption).foregroundStyle(AppTheme.secondaryText)
                    .frame(width: 120, alignment: .leading)
            }
            ForEach(Array(zip(settings.orderedMetrics, values)), id: \.0) { metric, value in
                Text(ActivityTableLayout.value(metric, formatted: value, speedDisplay: speedDisplay, units: units))
                    .font(.caption).monospacedDigit()
                    .lineLimit(1).minimumScaleFactor(0.85)
                    .frame(width: ActivityTableLayout.width(metric, availableWidth: availableWidth), alignment: .trailing)
            }
        }
    }

    private func metrics(_ values: [String]) -> some View {
        ActivityMetricFlow(spacing: 16, rowSpacing: 8, stacked: typeSize.isAccessibilitySize) {
            ForEach(Array(zip(settings.orderedMetrics, values)), id: \.0) { metric, value in
                VStack(alignment: .leading, spacing: 2) {
                    ZStack(alignment: .leading) {
                        // Reserves a shared column width across rows.
                        if !typeSize.isAccessibilitySize, let reference = widthReferences[metric] {
                            Text(reference).lineLimit(1).hidden()
                        }
                        Text(value)
                    }
                    .font(.subheadline.weight(.medium)).monospacedDigit()
                    Text(metric.title(speedDisplay: speedDisplay, locale: locale))
                        .font(.caption2).foregroundStyle(AppTheme.secondaryText)
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(metric.title(speedDisplay: speedDisplay, locale: locale))
                .accessibilityValue(value)
            }
        }
    }

    private func accessibleDetails(_ values: [(ActivityListMetric, String)]) -> String {
        ([activity.sportType.rawValue, Formatters.shortDateTime(activity.startDateLocal, timeZone: .gmt, locale: locale, dateFormat: preferences?.dateFormat ?? .system)]
            + values.map { metric, value in
                return "\(metric.title(speedDisplay: speedDisplay, locale: locale)): \(value == Formatters.unknown ? "Not recorded" : value)"
            } + [isInspected ? "Inspected" : "Not inspected", isSelected ? "Selected" : "Not selected"]
            + (isActive ? [String(localized: ActiveRoutePresentation.state(true, locale: locale))] : [])).joined(separator: ". ")
    }

    private func inspect() {
        if store.inspectedActivityID == activity.id { store.dismissInspection() }
        else { store.inspect(activity.id) }
    }

}

/// Each metric keeps its own width and wraps as a unit. The outer List
/// remains the only scroll view, leaving horizontal gestures for row actions.
struct ActivityMetricFlow: Layout {
    var spacing: CGFloat = 16
    var rowSpacing: CGFloat = 8
    var stacked = false

    private func frames(width: CGFloat, subviews: Subviews) -> [CGRect] {
        var x: CGFloat = 0, y: CGFloat = 0, rowHeight: CGFloat = 0
        return subviews.map { subview in
            let ideal = subview.sizeThatFits(.unspecified)
            let size = subview.sizeThatFits(ProposedViewSize(width: min(width, ideal.width), height: nil))
            if x > 0 && (stacked || x + size.width > width) {
                x = 0
                y += rowHeight + rowSpacing
                rowHeight = 0
            }
            let frame = CGRect(origin: CGPoint(x: x, y: y), size: size)
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
            return frame
        }
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = max(0, proposal.width ?? subviews.reduce(CGFloat(0)) {
            $0 + $1.sizeThatFits(.unspecified).width + spacing
        })
        let frames = frames(width: width, subviews: subviews)
        return CGSize(width: width, height: frames.map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (subview, frame) in zip(subviews, frames(width: bounds.width, subviews: subviews)) {
            subview.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                          anchor: .topLeading, proposal: ProposedViewSize(frame.size))
        }
    }
}
