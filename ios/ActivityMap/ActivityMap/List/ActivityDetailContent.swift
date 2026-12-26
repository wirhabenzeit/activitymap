import SwiftUI

/// Shared hierarchy for Map and List; see docs/activity-detail-presentation.md.
struct ActivityDetailContent<Profile: View, Photos: View>: View {
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    let activity: Activity
    @Environment(\.locale) private var locale
    @Environment(\.activityDetailOverMap) private var overMap
    var headerTrailingInset: CGFloat = 0
    var showsHeading = true
    var showsPrimaryMetrics = true
    var showsDescription = true
    /// Route and editing actions share the scrolling footer on every detail surface.
    var hasRoute = true
    var showOnMap: ((Int) -> Void)? = nil
    var editing: ActivityEditingService? = nil
    var streamSummaries: StreamSummaryLoader? = nil
    var exportStore: ActivityStore? = nil
    @ViewBuilder var profile: (Activity) -> Profile
    @ViewBuilder var photos: (Activity) -> Photos
    @Environment(\.dynamicTypeSize) private var typeSize

    private var columns: [GridItem] {
        Array(repeating: GridItem(.flexible(), alignment: .leading), count: typeSize.isAccessibilitySize ? 1 : 2)
    }

    var body: some View {
        #if DEBUG
        let _ = PerfProbe.count("ActivityDetailContent")
        #endif
        VStack(alignment: .leading, spacing: AppTheme.Spacing.medium) {
            if showsHeading {
                ActivityDetailHeading(activity: activity, trailingInset: headerTrailingInset)
            }
            profile(activity)
            if showsDescription { ActivityDetailDescription(activity: activity) }
            if showsPrimaryMetrics {
                Divider()
                ActivityHeadlineStats(activity: activity)
            }
            ActivityPlacesStripView(activity: activity, placesLoader: exportStore?.activityPlaces, isOnMap: overMap)
            photos(activity)
            ForEach(ActivityMetricGroup.groups(for: activity, locale: locale, units: preferences?.units ?? .metric, dateFormat: preferences?.dateFormat ?? .system)) { group in
                VStack(alignment: .leading, spacing: 12) {
                    Divider()
                    Label(group.title, systemImage: group.icon)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(AppTheme.secondaryText)
                        .accessibilityAddTraits(.isHeader)
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 12) {
                        ForEach(group.rows) { metric in
                            VStack(alignment: .leading, spacing: 3) {
                                Text(metric.value).font(.subheadline.weight(.medium)).monospacedDigit()
                                Text(metric.title).font(.caption).foregroundStyle(AppTheme.secondaryText)
                            }
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(Text(AppMessages.activityMetricAccessibility(group.title, metric.title, locale: locale)))
                            .accessibilityValue(metric.value)
                            .accessibilityIdentifier("activity-metric-\(metric.id)")
                        }
                    }
                }
                .accessibilityIdentifier("activity-metric-group-\(group.id)")
            }
            ActivityDetailActions(activity: activity, hasRoute: hasRoute, showOnMap: showOnMap,
                                  editing: editing, summaries: streamSummaries, exportStore: exportStore)
                .id(activity.id)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, AppTheme.Spacing.large)
        .padding(.vertical, AppTheme.Spacing.small)
        .background { if !overMap { AppTheme.surface } }
    }
}

/// Optional prose follows the chart on every detail surface.
struct ActivityDetailDescription: View {
    let activity: Activity

    var body: some View {
        if let description = activity.description, !description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            Text(verbatim: description).font(.subheadline)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
        }
    }
}

/// The same three actual measurements on every detail surface.
struct ActivityHeadlineStats: View {
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    let activity: Activity
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 12) { metrics }
            } else {
                HStack(alignment: .top, spacing: 8) { metrics }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("map-activity-stats")
    }

    @ViewBuilder private var metrics: some View {
        metric(AppMessages.metricDistance(locale: locale), value: Formatters.distance(activity.distance, locale: locale, units: preferences?.units ?? .metric))
        metric(AppMessages.metricMovingTime(locale: locale), value: Formatters.duration(activity.movingTime, locale: locale))
        let display = SpeedDisplay.forSport(activity.sportType)
        if display == .speed {
            metric(AppMessages.metricTotalElevationGain(locale: locale), value: Formatters.elevation(activity.totalElevationGain, locale: locale, units: preferences?.units ?? .metric))
        } else {
            metric(AppMessages.metricAveragePace(locale: locale), value: display.format(activity.averageSpeed, units: preferences?.units ?? .metric, locale: locale))
        }
    }

    private func metric(_ title: LocalizedStringResource, value: String) -> some View {
        VStack(alignment: typeSize.isAccessibilitySize ? .leading : .center, spacing: 5) {
            Text(value).font(.headline).monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.7)
            Text(title).font(.caption).foregroundStyle(AppTheme.secondaryText)
                .multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: typeSize.isAccessibilitySize ? .leading : .center)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(title))
        .accessibilityValue(value)
    }
}

/// Optional navigation supplied by a paged detail host. Closures read the live
/// selection so cached pages keep their accessibility actions up to date.
struct ActivityDetailPaging {
    let position: (Int) -> String?
    let previous: () -> Void
    let next: () -> Void
    var canGoPrevious: (Int) -> Bool = { _ in true }
    var canGoNext: (Int) -> Bool = { _ in true }
}

extension EnvironmentValues {
    @Entry var activityDetailPaging: ActivityDetailPaging? = nil
}

/// Shared identity stays in one place while Map summary grows into detail.
struct ActivityDetailIdentity: View {
    @Environment(\.locale) private var locale
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    @Environment(\.activityDetailPaging) private var paging
    let activity: Activity
    var trailingInset: CGFloat = 0
    var titleLineLimit: Int? = nil
    var onNavigationBar = false

    var body: some View {
        HStack(alignment: .top, spacing: AppTheme.Spacing.small) {
            BrowseSportSymbol(category: activity.category)
            VStack(alignment: .leading, spacing: AppTheme.Spacing.tight) {
                Text(verbatim: activity.name).font(.headline)
                    .foregroundStyle(onNavigationBar ? Color.white : .primary)
                    // Native bars reserve one line for identity and one for
                    // metadata; wrapping a long title must not grow the bar.
                    .lineLimit(onNavigationBar ? 1 : titleLineLimit)
                    .truncationMode(.tail)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("activity-detail-name")
                    .accessibilityValue(paging?.position(activity.id) ?? "")
                    .accessibilityActions {
                        if let paging, paging.position(activity.id) != nil {
                            if paging.canGoPrevious(activity.id) { Button(action: paging.previous) { Text(AppMessages.actionPreviousActivity()) } }
                            if paging.canGoNext(activity.id) { Button(action: paging.next) { Text(AppMessages.actionNextActivity()) } }
                        }
                    }
                Text(AppMessages.activityRowSubtitle(activity.sportType.editingTitle, Formatters.shortDateTime(activity.startDateLocal, timeZone: .gmt, locale: locale, dateFormat: preferences?.dateFormat ?? .system), locale: locale))
                    .font(.caption).foregroundStyle(onNavigationBar ? Color.white.opacity(0.8) : AppTheme.secondaryText)
                    .lineLimit(onNavigationBar || titleLineLimit == 1 ? 1 : nil)
                    .truncationMode(.tail)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.trailing, trailingInset)
    }
}

/// The title row stays focused on identity and moving between activities.
/// Map owns its previous/next controls in the persistent group header.
struct ActivityDetailHeading: View {
    @Environment(\.activityDetailPaging) private var paging
    @Environment(\.activityDetailOverMap) private var overMap
    let activity: Activity
    var trailingInset: CGFloat = 0
    var titleLineLimit: Int? = nil
    var onNavigationBar = false

    var body: some View {
        HStack(alignment: .center, spacing: AppTheme.Spacing.small) {
            ActivityDetailIdentity(activity: activity, titleLineLimit: titleLineLimit, onNavigationBar: onNavigationBar)
            if !overMap, let paging, paging.position(activity.id) != nil {
                ActivityDetailStepButtons(previous: paging.canGoPrevious(activity.id) ? paging.previous : nil,
                                          next: paging.canGoNext(activity.id) ? paging.next : nil,
                                          position: paging.position(activity.id),
                                          onNavigationBar: onNavigationBar)
            }
        }
        .padding(.trailing, trailingInset)
    }
}

extension ActivityDetailContent where Profile == EmptyView, Photos == EmptyView {
    init(activity: Activity, headerTrailingInset: CGFloat = 0, showsHeading: Bool = true, streamSummaries: StreamSummaryLoader? = nil) {
        self.init(activity: activity, headerTrailingInset: headerTrailingInset, showsHeading: showsHeading,
                  streamSummaries: streamSummaries, profile: { _ in EmptyView() }, photos: { _ in EmptyView() })
    }
}

/// Both browsing hosts use their visible order and stop at its boundaries.
struct ActivityDetailSequence {
    let ids: [Int]
    let currentID: Int
    private var index: Int? { ids.firstIndex(of: currentID) }
    var previousID: Int? {
        guard let index, index > 0 else { return nil }
        return ids[index - 1]
    }
    var nextID: Int? {
        guard let index, index + 1 < ids.count else { return nil }
        return ids[index + 1]
    }
    var position: String? {
        guard ids.count > 1, let index else { return nil }
        return String(localized: AppMessages.activityPosition(index + 1, ids.count))
    }
}

/// Visible alternatives to pulling past the end; shared by Map and List.
struct ActivityDetailStepButtons: View {
    let previous: (() -> Void)?
    let next: (() -> Void)?
    /// "2 of 20" in the host's own order. Map leaves this out: its group
    /// header already shows the position beside Back.
    var position: String? = nil
    var onNavigationBar = false
    var body: some View {
        HStack(spacing: 0) {
            // The navigation bar has room beside the arrows.
            if onNavigationBar, let position {
                positionLabel(position).padding(.trailing, AppTheme.Spacing.tight)
            }
            HStack(spacing: 0) {
                step(AppMessages.actionPreviousActivity(), icon: ActionPresentation.glyph(.previousActivity), identifier: "activity-previous", action: previous)
                step(AppMessages.actionNextActivity(), icon: ActionPresentation.glyph(.nextActivity), identifier: "activity-next", action: next)
            }
            // A narrow inspector keeps its width for the title: the position
            // sits under the arrows, inside their touch targets' height.
            .overlay(alignment: .bottom) {
                if !onNavigationBar, let position { positionLabel(position).allowsHitTesting(false) }
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(onNavigationBar ? Color.white : AppTheme.accent)
    }

    private func positionLabel(_ position: String) -> some View {
        Text(verbatim: position)
            .font(.caption2).monospacedDigit()
            .foregroundStyle(onNavigationBar ? Color.white.opacity(0.8) : AppTheme.secondaryText)
            .lineLimit(1).fixedSize()
            .accessibilityIdentifier("activity-position")
    }

    private func step(_ label: LocalizedStringResource, icon: String, identifier: String,
                      action: (() -> Void)?) -> some View {
        Button { action?() } label: {
            Image(systemName: icon)
                .font(.body.weight(.semibold))
                .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                .contentShape(Rectangle())
        }
        .disabled(action == nil)
        .opacity(action == nil ? 0.35 : 1)
        .accessibilityLabel(Text(label))
        .accessibilityIdentifier(identifier)
    }
}
