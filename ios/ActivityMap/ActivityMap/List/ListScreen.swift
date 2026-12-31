import SwiftUI

struct ListScreen: View {
    @Bindable var store: ActivityStore
    var emptyState: BrowsingPresentation.EmptyState? = nil
    var recover: (BrowsingPresentation.Recovery) -> Void = { _ in }
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.locale) private var locale
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    @Environment(\.browsePaneWidth) private var paneWidth
    @Environment(\.listShellNavigation) private var shellNavigation
    @Environment(\.listRootToolbar) private var shellToolbar
    @Environment(\.listRootHeader) private var shellHeader
    @State private var localPushedDetail = false
    /// Header search narrows the rows while it is open; the filters are untouched
    /// until its Filter button makes the narrowing a text filter.
    @Environment(\.headerSearch) private var headerSearch
    private var trimmedQuery: String { headerSearch?.isActive == true ? headerSearch!.trimmedQuery : "" }
    private var hasPushedDetail: Bool {
        get { shellNavigation?.detailPresented ?? localPushedDetail }
        nonmutating set {
            if let shellNavigation { shellNavigation.detailPresented = newValue }
            else { localPushedDetail = newValue }
        }
    }
    @Environment(\.filtersCollapseForDetail) private var filtersCollapseForDetail
    // iPhone landscape: the shell bar carries the status/options row (#315).
    @Environment(\.verticalSizeClass) private var verticalSizeClass

    var body: some View {
        AdaptiveActivityInspection(selection: Binding(get: { store.inspectedActivityID }, set: { id in
            if id == nil { store.dismissInspection() }
        }), externalPushed: Binding(get: { hasPushedDetail }, set: { hasPushedDetail = $0 }),
            active: store.selectedTab == .list, retainsPresentationWhenInactive: true,
            waitsForWidth: filtersCollapseForDetail,
            widthOverride: paneWidth, dividerIgnoresBottom: true, rootToolbar: shellToolbar, rootHeader: shellHeader,
            closeIdentifier: "list-activity-close", panelIdentifier: "list-activity-panel") { layout in
            ScrollViewReader { scroll in
                activityList(width: layout.contentWidth, inspectedID: layout.showsPanel ? store.inspectedActivityID : nil)
                    // Opening or closing also changes the row heights, which
                    // moves the row being read. Without an anchor, a row that
                    // is already visible stays in place.
                    .onChange(of: store.inspectedActivityID) { old, new in
                        guard let id = new ?? old else { return }
                        // Let the new row heights settle first.
                        Task { @MainActor in scroll.scrollTo(id) }
                    }
            }
        } panel: { id in
            ActivityDetailPanel(store: store, activityID: id, headerTrailingInset: AppTheme.minimumTarget)
                .modifier(continuation(id))
        } destination: { id in
            ActivityDetailView(store: store, activityID: id)
                .modifier(continuation(id))
        }
        // The footer belongs to the root page, so native push/pop and
        // interactive Back carry it with the list rather than hiding it later.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            BrowseListFooter(store: store)
        }
        // The search keyboard covers the footer instead of lifting it.
        .ignoresSafeArea(.keyboard, edges: .bottom)
        .modifier(ActivityRowEditorPresenter(store: store))
    }

    /// Continue within the current sorted/filtered List, independently of map selection.
    private func continuation(_ id: Int) -> ActivitySequenceContinuation {
        ActivitySequenceContinuation(store: store, activityID: id, isActive: store.selectedTab == .list,
                                     isCurrent: { store.inspectedActivityID == id },
                                     ids: { store.listedActivities.map(\.id) }, inspect: { store.inspect($0) })
    }

    private func activityList(width: CGFloat, inspectedID: Int?) -> some View {
        let activities = ActivityTextSearch.activities(in: store.listedActivities, query: trimmedQuery)
        let speedDisplay = SpeedDisplay.forActivities(activities)
        let widthReferences = metricWidthReferences(speedDisplay)
        let saved = store.listPresentation.settings
        let settings = inspectedID == nil ? saved : saved.besideInspector(availableWidth: width)
        return List {
            if !trimmedQuery.isEmpty {
                HStack {
                    Text("\(activities.count) of \(store.listedActivities.count) match “\(trimmedQuery)”")
                        .font(.footnote).foregroundStyle(AppTheme.secondaryText)
                        .accessibilityIdentifier("list-search-count")
                    Spacer(minLength: 8)
                    Button {
                        store.applyTextFilter(trimmedQuery)
                        headerSearch?.end()
                    } label: {
                        Label("Filter", systemImage: "line.3.horizontal.decrease").font(.footnote.weight(.semibold))
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Filter to \(activities.count) activities matching \(trimmedQuery)")
                    .accessibilityIdentifier("list-search-apply-filter")
                }
                .listRowSeparator(.hidden)
            }
            if store.listPresentation.settings.summaryMode != .off {
                ActivitySummaryView(store: store, availableWidth: max(1, width - 32))
                    .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
            // A List finds a row by walking its section from the first row, so
            // one long section costs more the further down it is scrolled.
            // Short sections keep that walk bounded (#229).
            ForEach(ActivityRowChunk.chunks(of: activities, ranks: store.listRanks)) { chunk in
                Section {
                    ForEach(chunk.activities) { activity in
                        ActivityRowView(store: store, activity: activity, availableWidth: width,
                                        isInspected: activity.id == inspectedID, settings: settings, speedDisplay: speedDisplay,
                                        widthReferences: widthReferences)
                            .listRowInsets(EdgeInsets(top: verticalSizeClass == .compact ? 2 : 4, leading: 8,
                                                      bottom: verticalSizeClass == .compact ? 2 : 4, trailing: 8))
                            .alignmentGuide(.listRowSeparatorLeading) { _ in 44 }
                            .listRowBackground(ActivityRowBackground(selected: store.selectedActivityIDs.contains(activity.id),
                                                                    inspected: activity.id == inspectedID))
                    }
                }
            }
            if let emptyState {
                BrowsingEmptyView(state: emptyState, recover: recover, scrolls: false)
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
        }
        .listStyle(.plain)
        // Reading narrowed results puts the search keyboard away; editing a
        // row title keeps the system behaviour.
        .scrollDismissesKeyboard(headerSearch?.isActive == true ? .immediately : .automatic)
        .onChange(of: store.inspectedActivityID) { _, id in
            if id != nil, headerSearch?.isActive == true {
                UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if ActivityTableLayout.supports(settings, typeSize: typeSize, availableWidth: width) {
                ActivityTableHeader(store: store, settings: settings, availableWidth: width,
                                    rowHeight: verticalSizeClass == .compact ? 32 : 44, speedDisplay: speedDisplay)
            } else if settings.width == .columns && !typeSize.isAccessibilitySize {
                // A resized window or older saved preferences can exceed the
                // column budget. Keep every metric visible and explain the fallback.
                HStack {
                    Text("These metrics need more room.")
                        .font(.caption).foregroundStyle(AppTheme.secondaryText)
                    Spacer(minLength: 8)
                    Button("Use Details") { store.listPresentation.settings.width = .details }
                        .font(.caption.weight(.medium)).frame(minHeight: 44)
                }
                .padding(.horizontal, AppTheme.Spacing.small)
                .background(AppTheme.surface)
            }
        }
        .modifier(ListOptionsSheets(presentation: store.listPresentation, availableWidth: width, speedDisplay: speedDisplay))
    }

    private func metricWidthReferences(_ speedDisplay: SpeedDisplay) -> [ActivityListMetric: String] {
        store.listPresentation.settings.visibleMetrics.reduce(into: [:]) { references, metric in
            references[metric] = metric.widthReference(speedDisplay: speedDisplay, units: preferences?.units ?? .metric, locale: locale)
        }
    }
}

/// A run of consecutive rows that are neighbours in the unfiltered list. A
/// row's group follows from its own rank there, so filtering or searching
/// removes rows from a group without moving any row to another group; the
/// List would otherwise rebuild and animate most rows on every filter change.
struct ActivityRowChunk: Identifiable {
    static let size = 50
    let id: Int
    let activities: ArraySlice<Activity>

    static func chunks(of activities: [Activity], ranks: [Int: Int]) -> [ActivityRowChunk] {
        guard !activities.isEmpty else { return [] }
        func key(_ index: Int) -> Int { (ranks[activities[index].id] ?? index) / size }
        var chunks: [ActivityRowChunk] = [], seen = Set<Int>(), start = 0, current = key(0)
        for index in 1...activities.count {
            let next = index < activities.count ? key(index) : nil
            guard next != current else { continue }
            // An order that disagrees with the ranks can revisit a group;
            // identities must still be unique.
            let id = seen.insert(current).inserted ? current : -(start + 1)
            chunks.append(ActivityRowChunk(id: id, activities: activities[start..<index]))
            start = index
            if let next { current = next }
        }
        return chunks
    }
}

/// Root-page controls remain available beside an adjacent inspector and
/// leave with the list during native navigation to a full-page detail.
struct BrowseListFooter: View {
    @Bindable var store: ActivityStore
    @AppToolbarEnvironment private var toolbarLayout
    var body: some View {
        if store.selectedTab == .list && !toolbarLayout.packsListControls {
            HStack(spacing: 8) {
                SelectionBar(store: store, includesTotal: true, expandsCount: true)
                ListControls(presentation: store.listPresentation, store: store, iconOnly: true)
            }
            .padding(.horizontal, 8).background(.bar)
            .overlay(alignment: .top) { Color(uiColor: .separator).frame(height: 0.5) }
            .accessibilityIdentifier("list-status-bar")
        }
    }
}

/// Shared native group controls; the mode is a direct button, not a menu.
struct SelectionBar: View {
    @Bindable var store: ActivityStore
    var iconOnly = false
    var includesTotal = false
    var onNavigationBar = false
    var showsClear = true
    var expandsCount = false

    private var combineForeground: Color {
        if onNavigationBar { return store.isCombining ? AppTheme.navigationBlue : .white }
        return store.isCombining ? AppTheme.accent : .secondary
    }

    private var combineBackground: Color {
        guard store.isCombining else { return .clear }
        return onNavigationBar ? .white : AppTheme.accent.opacity(0.14)
    }

    var body: some View {
        HStack(spacing: 2) {
            Button { store.setCombine(!store.isCombining) } label: {
                Image(systemName: "checklist").font(.body)
                    .foregroundStyle(combineForeground)
                    .frame(width: 32, height: 32)
                    .background(combineBackground, in: RoundedRectangle(cornerRadius: 10))
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Combine selections")
            .accessibilityValue(store.isCombining ? "On" : "Off")
            .accessibilityAddTraits(store.isCombining ? .isSelected : [])
            .accessibilityIdentifier("combine-selection")
            if !iconOnly {
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 4) {
                        Text("\(store.selectedActivityIDs.count) selected").font(.caption.weight(.medium))
                        if store.onlySelected { Image(systemName: "line.3.horizontal.decrease").font(.caption2) }
                    }
                    if store.hiddenSelectedCount > 0 { Text("\(store.hiddenSelectedCount) hidden by filters").font(.caption2) }
                    if store.isCombining { Text("Combine on").font(.caption2) }
                    else if store.onlySelected { Text("Selected only").font(.caption2) }
                    else if includesTotal { Text("\(store.browsingActivities.count) activities").font(.caption2) }
                }.foregroundStyle(onNavigationBar ? AnyShapeStyle(Color.white) : AnyShapeStyle(.secondary))
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: expandsCount ? .infinity : nil, alignment: .leading)
            }
            if showsClear && !store.selectedActivityIDs.isEmpty {
                SelectionShareButton(store: store, onNavigationBar: onNavigationBar)
                SelectionActionsMenu(store: store, onNavigationBar: onNavigationBar)
                Button { store.clearSelection() } label: { Image(systemName: "xmark").frame(width: 44, height: 44).contentShape(Rectangle()) }
                    .accessibilityLabel("Clear selection").accessibilityIdentifier("clear-selection")
            }
        }.buttonStyle(.plain)
    }
}

struct ActivitySelectionSymbol: View {
    @Bindable var store: ActivityStore
    let activity: Activity
    private var selected: Bool { store.selectedActivityIDs.contains(activity.id) }
    var body: some View {
        if store.isCombining {
            Button { store.toggleMember(activity.id) } label: {
                BrowseSportSymbol(category: activity.category, isSelected: selected)
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }.buttonStyle(.plain)
                .accessibilityLabel("\(selected ? "Deselect" : "Select") \(activity.name)")
                .accessibilityValue(selected ? "Selected" : "Not selected")
                .accessibilityAddTraits(selected ? .isSelected : [])
        } else {
            BrowseSportSymbol(category: activity.category)
                .frame(width: 44, height: 44)
                .accessibilityHidden(false).accessibilityLabel(activity.sportType.rawValue)
        }
    }
}
