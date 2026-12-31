import Network
import SwiftUI
import UIKit

struct AppShell: View {
    @State private var store: ActivityStore
    @State private var auth: AuthController
    @State private var lifecycle: LibraryLifecycle
    @Environment(\.localStore) private var localStore
    @Environment(\.locale) private var locale
    /// Offline fixtures have no sync controller to take the service from.
    @Environment(\.activityMerging) private var providedMerging
    @Environment(\.scenePhase) private var scenePhase
    @State private var sheets: BrowseSheetPresentation
    @State private var statsNavigation = StatsShellNavigation()
    @State private var listNavigation = ListShellNavigation()
    @State private var placesNavigation = PlacesShellNavigation()
    @Environment(\.statsDetailPresentation) private var statsDetailPresentation
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shellSize: CGSize = .zero
    @State private var headerSearch = HeaderSearch()
    @Namespace private var statsZoom
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.verticalSizeClass) private var verticalSizeClass

    // Retained for review captures: the gallery stages map results inside the
    // production shell.
    private let mapPicker: RoutePicker?
    // Real dashboard content stays mounted with Map/List through switches.
    private let statsContent: BrowseStatsDestination?

    init(activities: [Activity] = [], browsingDefaults: UserDefaults? = nil) {
        self.init(store: ActivityStore(activities: activities, browsingDefaults: browsingDefaults))
    }

    init(store: ActivityStore, mapPicker: RoutePicker? = nil, sheets: BrowseSheetPresentation = BrowseSheetPresentation(),
         statsContent: BrowseStatsDestination? = .dashboard) {
        _sheets = State(initialValue: sheets)
        _store = State(initialValue: store)
        let auth = AuthController()
        _auth = State(initialValue: auth)
        _lifecycle = State(initialValue: LibraryLifecycle(activities: store, session: auth))
        self.mapPicker = mapPicker
        self.statsContent = statsContent
    }

    private var sync: SyncController? { lifecycle.sync }
    private var merging: ActivityMergeService? { sync?.merging ?? providedMerging }

    private var usesStatsNavigation: Bool {
        guard statsContent != nil else { return false }
        // Chart navigation belongs to the content column at every width.
        return statsDetailPresentation != .inline
    }

    private var statsDetailSelection: Binding<StatsTileID?> {
        Binding(get: { statsNavigation.dashboard?.expandedTile },
                set: { statsNavigation.dashboard?.expandedTile = $0 })
    }

    private var nativeStatsHeader: Bool { usesStatsNavigation && sizeClass == .compact }
    // Compact Map chrome belongs above the retained navigation host. An inset
    // inside that host can remain visible in AX but lose its hit region when
    // UIKit rotates the results sheet. Portrait keeps its native navigation bar.
    private var nativeMapHeader: Bool {
        usesStatsNavigation && sizeClass == .compact && !toolbarLayout.isCompact
    }

    var body: some View {
        browsingContent.overlay {
            BrowseStatusBarStyle().allowsHitTesting(false)
        }
    }

    private var browsingContent: some View {
        Group {
            if usesStatsNavigation {
                shellContent
                    .environment(\.statsShellNavigation, statsNavigation)
            } else {
                shellContent
            }
        }
        .environment(\.appToolbarLayout, toolbarLayout)
        .environment(\.listShellNavigation, listNavigation)
        .environment(\.placesShellNavigation, placesNavigation)
        .environment(\.activitySharing, sync?.sharing)
        .environment(\.activityMerging, merging)
        .environment(\.placeOverrides, sync?.placeOverrides)
        .environment(\.beginActivityMerge, beginMerge)
        .onGeometryChange(for: CGSize.self) { $0.size } action: { old, new in
            shellSize = new
            // A resize that switches between sheet and sidebar closes the old
            // host rather than reopening filters in the other one. The first
            // layout (from zero) keeps filters as requested.
            if old.width > 0, filterSidebarAvailable(width: old.width) != filterSidebarAvailable(width: new.width) {
                sheets.showsFilters = false
            }
        }
        .overlay {
            if let connectPrompt { StravaConnectOverlay(prompt: connectPrompt).transition(.opacity) }
            else if sync?.isLoadingInitialActivities == true {
                ProgressView { Text(AppMessages.statusFirstSummaryLoading(locale: locale)) }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(.regularMaterial)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: connectPrompt)
        .environment(\.stravaConnect, stravaConnect)
        .task { await lifecycle.start(storage: localStore) }
        .onChange(of: auth.syncSession) { _, session in lifecycle.sessionDidChange(session) }
        .alert(Text(firstSummaryTitle),
               isPresented: Binding(get: { lifecycle.isFirstSummaryAlertPresented },
                                    set: { if !$0 { lifecycle.dismissFirstSummaryAlert() } })) {
            switch lifecycle.firstSummaryAlert {
            case .failed(_, let canRetry):
                if canRetry {
                    Button { lifecycle.retryFirstSummary() } label: { Text(AppMessages.actionRetry(locale: locale)) }
                }
                Button(role: .cancel) { lifecycle.dismissFirstSummaryAlert() } label: { Text(AppMessages.actionClose(locale: locale)) }
            case .empty, .ready:
                Button { lifecycle.dismissFirstSummaryAlert() } label: { Text(AppMessages.actionContinue(locale: locale)) }
            }
        } message: {
            firstSummaryMessage
        }
        // The return from the installed Strava app (issue #305).
        .onOpenURL { auth.handleOpenURL($0) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { auth.applicationDidBecomeActive() }
        }
        .task(id: scenePhase) { await lifecycle.run(sceneActive: scenePhase == .active) }
        .task {
            for await path in NWPathMonitor() {
                await lifecycle.networkDidChange(available: path.status != .unsatisfied)
            }
        }
        // The presenter belongs to the stationary shell, so Settings can
        // open from either the dashboard or a focused chart.
        .sheet(item: Binding(
            get: { usesStatsNavigation && shellSize.width > 0 && !sheets.mapResultsPresented ? shellRequest(sidebarAvailable: filterSidebarAvailable) : nil },
            set: { if usesStatsNavigation && !sheets.mapResultsPresented && $0 == nil { clearShellRequest() } }
        ), onDismiss: { sheets.shellSheetPresented = false }) { destination in
            shellSheet(destination).onAppear { sheets.shellSheetPresented = true }
        }
        // Inspecting a List activity collapses the expanded panel to the rail
        // when list and detail would not fit beside it. Closing the detail
        // leaves the rail as it is rather than restoring the panel.
        .onChange(of: store.inspectedActivityID) { old, id in
            // Judged by the layout before inspection: the panel was a column.
            if old == nil, id != nil, store.selectedTab == .list, panelTight, sheets.showsFilters {
                setFiltersExpanded(false)
            }
            // The phone filter sheet leaves the list usable behind it; an
            // opened activity takes the screen.
            if id != nil, sheets.showsFilters, !filterSidebarAvailable { sheets.showsFilters = false }
        }
        // Likewise for routes picked on the map behind the sheet, whose
        // results need the sheet's place. Filters never change the selection.
        .onChange(of: store.selectedActivityIDs) { _, selected in
            if store.selectedTab == .map, !selected.isEmpty, sheets.showsFilters, !filterSidebarAvailable {
                sheets.showsFilters = false
            }
        }
        // Destinations never change filter visibility (#354).
        .onChange(of: store.selectedTab) { _, tab in
            if tab != .stats {
                statsNavigation.dashboard?.inspectedActivityID = nil
                statsNavigation.dashboard?.expandedTile = nil
            }
        }
        .onChange(of: store.mapContext.scopeRevision) { _, _ in
            sheets.merge?.cancel()
            sheets.merge = nil
            statsNavigation.dashboard?.resetInspection()
            placesNavigation.detailPresented = false
        }
    }

    private var firstSummaryTitle: LocalizedStringResource {
        switch lifecycle.firstSummaryAlert {
        case .failed: AppMessages.statusFirstSummaryFailed(locale: locale)
        case .empty: AppMessages.statusFirstSummaryEmpty(locale: locale)
        case .ready: AppMessages.statusFirstSummaryReady(locale: locale)
        }
    }

    private var firstSummaryMessage: Text {
        switch lifecycle.firstSummaryAlert {
        case .failed(let error, _): Text(verbatim: error.string(locale: locale))
        case .empty: Text(AppMessages.statusFirstSummaryEmptyMessage(locale: locale))
        case .ready(let count): Text(AppMessages.statusFirstSummaryCount(count, locale: locale))
        }
    }

    private func statsFocusPage(_ tile: StatsTileDefinition, dashboard: StatsDashboardState) -> some View {
        let content = StatsDetailScreen(store: store, dashboard: dashboard, tile: tile, sync: sync,
                                        usesShellHeader: !nativeStatsHeader,
                                        toolbarTrailing: nativeStatsHeader ? AnyView(filterButton(sidebarAvailable: false)) : AnyView(EmptyView()))
            .tint(AppTheme.accent)
        return content.statsFocusTransition(tile.id, in: statsZoom, reduceMotion: reduceMotion)
    }

    private var shellContent: some View {
        VStack(spacing: 0) {
            GeometryReader { geometry in
                let sidebarAvailable = filterSidebarAvailable(width: geometry.size.width)
                // Rotation must choose the filter host and content width from
                // the same geometry pass, before shellSize's callback arrives.
                let panelTight = panelTight(width: geometry.size.width)
                let panelFloats = panelTight && store.selectedTab == .list && store.inspectedActivityID != nil
                let filterWidth = sidebarAvailable
                    ? (sheets.showsFilters && !panelFloats ? BrowsePaneLayout.filterWidth : FilterRail.width) + 1 : 0
                let contentWidth = max(0, geometry.size.width - filterWidth)
                // Beside the filter sidebar, List keeps the full-width header
                // like Map and Stats; a pushed detail's bar stays in its column.
                let nativeListHeader = !sidebarAvailable && (listNavigation.detailPresented || sizeClass != .regular
                    || contentWidth < BrowsePaneLayout.minimumDetailWidth || typeSize.isAccessibilitySize)
                let nativePlacesHeader = !sidebarAvailable && (placesNavigation.detailPresented || sizeClass != .regular
                    || contentWidth < BrowsePaneLayout.minimumDetailWidth || typeSize.isAccessibilitySize)
                VStack(spacing: 0) {
                    if !(store.selectedTab == .list && nativeListHeader)
                        && !(store.selectedTab == .places && nativePlacesHeader)
                        && !(store.selectedTab == .stats && nativeStatsHeader)
                        && !(store.selectedTab == .map && nativeMapHeader) {
                        shellHeader(sidebarAvailable: sidebarAvailable).zIndex(1)
                    }
                    filterWorkspace(sidebarAvailable: sidebarAvailable, panelFloats: panelFloats) {
                        navigableContent(nativeListHeader: nativeListHeader, nativePlacesHeader: nativePlacesHeader, sidebarAvailable: sidebarAvailable)
                            .environment(\.browsePaneWidth, contentWidth)
                            .environment(\.headerSearch, headerSearch)
                            .environment(\.statsFocusZoom, statsZoom)
                            .environment(\.listRootToolbar, usesStatsNavigation ? nil : browseRootToolbar(sidebarAvailable: sidebarAvailable))
                            .environment(\.listRootHeader, nativeListHeader ? browseRootToolbar(sidebarAvailable: sidebarAvailable) : nil)
                            .environment(\.placesRootHeader, nativePlacesHeader ? browseRootToolbar(sidebarAvailable: sidebarAvailable) : nil)
                            .environment(\.filtersCollapseForDetail, panelTight && sheets.showsFilters && !panelFloats)
                            // Filters and Settings stack over the map's results sheet
                            // instead of waiting for it to dismiss first.
                            .environment(\.mapResultsSheetSuspended, sheets.shellSheetPresented || (headerSearch.isActive && !sidebarAvailable))
                            .environment(\.mapResultsPresentationChanged, { presented in
                                // Filters stacked over the results close with them, as
                                // when the map behind clears the selection, unannounced.
                                if !presented, sheets.mapResultsPresented, store.selectedTab == .map,
                                   sheets.showsFilters, !sidebarAvailable { sheets.showsFilters = false }
                                sheets.mapResultsPresented = presented
                            })
                            .environment(\.stackedShellSheet, StackedShellSheet(
                                request: Binding(get: { shellRequest(sidebarAvailable: sidebarAvailable) },
                                                 set: { if $0 == nil { clearShellRequest() } }),
                                retainsResults: sheets.merge != nil && sheets.mapResultsPresented,
                                content: { AnyView(shellSheet($0)) }))
                    }
                }
                .overlay(alignment: .top) {
                    // List and Places are their own results: their rows narrow instead.
                    if headerSearch.isActive && store.selectedTab != .list && store.selectedTab != .places {
                        HeaderSearchResults(store: store, query: headerSearch.query, onDone: headerSearch.end)
                            .padding(.top, toolbarLayout.height + 8)
                            .transition(.opacity.combined(with: .offset(y: -8)))
                    }
                }
                // A filter sheet would open under the keyboard. Beside a filter
                // sidebar (iPad) search and filters stay open together.
                .onChange(of: sheets.showsFilters) { _, shown in if shown && !sidebarAvailable { headerSearch.end() } }
                // Search belongs to the tab it started on: Show on map from a List
                // row or detail, a Stats result, or any other switch ends it.
                .onChange(of: store.selectedTab) { if headerSearch.isActive { headerSearch.end() } }
                .onChange(of: headerSearch.submitCount) {
                    // Search key: Map and Stats apply the text as a filter, like the
                    // panel's last row; List keeps its narrowed rows; Places opens the first match.
                    let text = headerSearch.trimmedQuery
                    guard store.selectedTab != .list, store.selectedTab != .places, !text.isEmpty else { return }
                    store.applyTextFilter(text)
                    headerSearch.end()
                }
                // While the map's results sheet is up, it presents these itself.
                .sheet(item: Binding(
                    get: { usesStatsNavigation || sheets.mapResultsPresented ? nil : shellRequest(sidebarAvailable: sidebarAvailable) },
                    set: { value in
                        guard !usesStatsNavigation, !sheets.mapResultsPresented, value == nil else { return }
                        clearShellRequest()
                    }
                ), onDismiss: { sheets.shellSheetPresented = false }) { destination in
                    shellSheet(destination)
                        .onAppear { sheets.shellSheetPresented = true }
                }
            }
            if sync?.isBrowsingOffline == true { offlineNotice }
        }
    }

    /// Its own row below every view, so it never covers the map or a list row.
    private var offlineNotice: some View {
        Label(String(localized: AppMessages.statusBrowsingOfflineBrowsingSavedActivities(locale: locale)),
              systemImage: "wifi.slash")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity)
            .background(Color(uiColor: .secondarySystemBackground), ignoresSafeAreaEdges: [.horizontal, .bottom])
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("offline-notice")
    }

    /// Stats focus animates only this column, with its header and filters
    /// outside the moving page. List and Stats share the adaptive navigation toolbar.
    @ViewBuilder private func navigableContent(nativeListHeader: Bool, nativePlacesHeader: Bool, sidebarAvailable: Bool) -> some View {
        if usesStatsNavigation {
            NavigationStack {
                content
                    .appNavigationBar(browseRootToolbar(sidebarAvailable: sidebarAvailable),
                        visible: (store.selectedTab == .list && nativeListHeader)
                            || (store.selectedTab == .places && nativePlacesHeader)
                            || (store.selectedTab == .stats && nativeStatsHeader)
                            || (store.selectedTab == .map && nativeMapHeader),
                        compactPlaceholder: store.selectedTab == .list || store.selectedTab == .places)
                    .navigationDestination(item: statsDetailSelection) { id in
                        if let dashboard = statsNavigation.dashboard,
                           let tile = StatsDashboard.tiles.first(where: { $0.id == id }) {
                            statsFocusPage(tile, dashboard: dashboard)
                        }
                    }
            }
        } else {
            content
        }
    }

    /// The filter host persists beside the dashboard and focused charts.
    private func filterWorkspace<Content: View>(sidebarAvailable: Bool, panelFloats: Bool,
                                                @ViewBuilder content: () -> Content) -> some View {
        let expanded = sidebarAvailable && sheets.showsFilters
        return HStack(spacing: 0) {
            if expanded && !panelFloats {
                filterPanel(floating: false)
                Divider().ignoresSafeArea(edges: .bottom)
            } else if sidebarAvailable {
                FilterRail(store: store, scope: filterScope)
                Divider().ignoresSafeArea(edges: .bottom)
            }
            content()
        }
        .overlay(alignment: .leading) {
            if expanded && panelFloats {
                ZStack(alignment: .leading) {
                    Color.black.opacity(0.12)
                        .contentShape(Rectangle())
                        .onTapGesture { setFiltersExpanded(false) }
                        .accessibilityHidden(true)
                        .transition(.opacity)
                    filterPanel(floating: true)
                        .overlay(alignment: .trailing) { Divider() }
                        .shadow(color: .black.opacity(0.15), radius: 8, x: 3)
                        .transition(.move(edge: .leading))
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func shellRequest(sidebarAvailable: Bool) -> ShellSheet? {
        if let merge = sheets.merge { return .merge(merge) }
        return sheets.showsFilters && !sidebarAvailable ? .filters : sheets.accountDestination.map(ShellSheet.account)
    }

    private func beginMerge(_ parts: [Activity]) {
        guard sheets.merge == nil else { return }
        sheets.merge = ActivityMergeModel(parts: parts, library: store.activities)
    }

    private var filterSidebarAvailable: Bool { filterSidebarAvailable(width: shellSize.width) }

    private func filterSidebarAvailable(width: CGFloat) -> Bool {
        BrowsePaneLayout.filtersUseSidebar(width: width, regular: sizeClass == .regular,
                                           accessibilityText: typeSize.isAccessibilitySize)
    }

    /// The full panel leaves no room for List and its adjacent detail, but
    /// the rail does (11-inch portrait).
    private var panelTight: Bool {
        panelTight(width: shellSize.width)
    }

    private func panelTight(width: CGFloat) -> Bool {
        BrowsePaneLayout.panelSqueezesDetail(width: width) && filterSidebarAvailable(width: width)
    }

    private func setFiltersExpanded(_ expanded: Bool) {
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) { sheets.showsFilters = expanded }
    }

    private func filterPanel(floating: Bool) -> some View {
        FilterPanel(store: store, scope: filterScope)
            .frame(width: BrowsePaneLayout.filterWidth)
            .frame(maxHeight: .infinity)
            .background(Color(uiColor: .secondarySystemBackground))
            // The shell's white bar tint must not reach the panel's controls.
            .tint(AppTheme.accent)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(Text(AppMessages.navigationFilters(locale: locale)))
            .accessibilityAddTraits(floating ? .isModal : [])
            // Tapping outside or the filter button closes the floating panel;
            // VoiceOver users dismiss it with the escape gesture.
            .accessibilityAction(.escape) { if floating { setFiltersExpanded(false) } }
            .accessibilityIdentifier("filter-sidebar")
    }

    private func clearShellRequest() {
        // Only the merge closes itself; it opened over whatever else was up.
        guard sheets.merge == nil else { sheets.merge = nil; return }
        sheets.showsFilters = false
        sheets.accountDestination = nil
    }

    @ViewBuilder private func shellSheet(_ destination: ShellSheet) -> some View {
        switch destination {
        case .filters:
            FilterSheet(store: store, scope: filterScope) { sheets.showsFilters = false }
        case .account(let account):
            AccountSheet(destination: account, auth: auth, sync: sync, refresh: refresh)
        case .merge(let model):
            // Outside the shell's environment when stacked over map results.
            ActivityMergeView(model: model, store: store, service: merging)
        }
    }

    /// Signed out, expired or disconnected: one prompt over the whole shell.
    private var connectPrompt: StravaConnectPrompt? {
        StravaConnectPrompt(status: sync?.status, authStatus: auth.status)
    }

    /// The single connection flow every entry point uses (#304). Starting it
    /// in place keeps the person on the tab and context they started from.
    private var stravaConnect: StravaConnect {
        StravaConnect(start: { Task { await auth.signIn() } },
                      isConnecting: auth.status == .signingIn,
                      failed: auth.signInFailed,
                      restoreSession: { await auth.restoreSession() },
                      isVerifyingSession: auth.isRestoringSession,
                      restoreRetryAt: auth.restoreRetryAt)
    }

    private var toolbarLayout: AppToolbarLayout {
        AppToolbarLayout(size: shellSize, verticalSizeClass: verticalSizeClass, typeSize: typeSize)
    }
    private var syncing: Bool { sync?.status.showsLoadingIndicator == true }

    private func browseRootToolbar(sidebarAvailable: Bool) -> AppToolbar {
        // While searching, the field takes the whole bar: Filters steps aside
        // with the other controls, so it can't open a sheet under the keyboard.
        return AppToolbar(leading: AnyView(HeaderSearchSlot(search: headerSearch) {
            HStack(spacing: 8) {
                filterButton(sidebarAvailable: sidebarAvailable)
                searchButton(sidebarAvailable: sidebarAvailable)
                if toolbarLayout.packsListControls && store.selectedTab == .list { SelectionBar(store: store, includesTotal: true, onNavigationBar: true) }
            }
            .transition(HeaderSearchTransition.swapOut)
        } active: {
            EmptyView()
        }), principal: AnyView(HeaderSearchSlot(search: headerSearch) {
            destinationPicker.transition(HeaderSearchTransition.swapOut)
        } active: {
            HeaderSearchField(search: headerSearch)
        }), trailing: AnyView(HeaderSearchSlot(search: headerSearch) {
            HStack(spacing: 8) {
                if toolbarLayout.packsListControls && store.selectedTab == .list { ListControls(presentation: store.listPresentation, store: store, iconOnly: true, onNavigationBar: true) }
                accountButton
            }
            .transition(HeaderSearchTransition.swapOut)
        } active: {
            HeaderSearchClose(search: headerSearch)
        }), identifier: "browse-header")
    }

    private func shellHeader(sidebarAvailable: Bool) -> some View {
        browseRootToolbar(sidebarAvailable: sidebarAvailable).bar
    }

    private func filterButton(sidebarAvailable: Bool) -> some View {
        // Expands the rail into the full panel (or opens the sheet) and back.
        let open = sheets.showsFilters
        return Button {
            if sidebarAvailable { setFiltersExpanded(!open) }
            else { sheets.showsFilters.toggle() }
        } label: {
            Image(systemName: "line.3.horizontal.decrease")
                .font(.body.weight(.semibold))
                .frame(width: 44, height: 44)
                .background(open ? Color.white.opacity(0.2) : .clear,
                            in: RoundedRectangle(cornerRadius: 12))
                .overlay(alignment: .topTrailing) {
                    if activeFilterCount > 0 { FilterCountBadge(count: activeFilterCount) }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(.white)
        .frame(width: 44, height: 44)
        .accessibilityLabel(filterButtonLabel)
        .accessibilityIdentifier("browse-filters")
        .accessibilityValue(Text(open ? AppMessages.navigationExpanded(locale: locale) : AppMessages.navigationCollapsed(locale: locale)))
        .accessibilityAddTraits(open ? .isSelected : [])
    }

    private var destinationPicker: some View {
        ViewThatFits(in: .horizontal) {
            // Phone portrait keeps the bar for Filters, search and the avatar:
            // the destinations move into a menu. Landscape and iPad have room.
            if toolbarLayout.isCompact || sizeClass == .regular { modePicker.fixedSize(horizontal: true, vertical: false) }
            Menu {
                ForEach(AppTab.available(stats: statsContent != nil), id: \.self) { tab in
                    Button(tab.title) { store.selectedTab = tab }
                        .accessibilityIdentifier("browse-destination-menu-\(tab.accessibilityID)")
                }
            } label: {
                HStack(spacing: 4) {
                    Text(store.selectedTab.title)
                    Image(systemName: "chevron.down").font(.caption.weight(.bold))
                }
                    .font(.headline)
                    .foregroundStyle(.white).frame(minHeight: 44)
            }
            .accessibilityLabel(Text(AppMessages.navigationCurrentView(store.selectedTab.title, locale: locale)))
            .accessibilityIdentifier("browse-destination-menu")
        }
    }

    private func searchButton(sidebarAvailable: Bool) -> some View {
        Button {
            // Search takes over on the phone: the Filters sheet closes, and the
            // route results step aside (mapResultsSheetSuspended), returning
            // if nothing is picked.
            if !sidebarAvailable { sheets.showsFilters = false }
            headerSearch.begin()
        } label: {
            Image(systemName: "magnifyingglass")
                .font(.body.weight(.semibold))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(.white)
        .frame(width: 44, height: 44)
        .accessibilityLabel("Search activities and places")
        .accessibilityIdentifier("browse-search")
    }

    private var accountButton: some View {
        Button {
            sheets.accountDestination = .settings
        } label: {
            AsyncImage(url: auth.currentUser?.image.flatMap(URL.init(string:))) { phase in
                if let image = phase.image {
                    image.resizable().scaledToFill()
                        .frame(width: 32, height: 32)
                        .clipShape(Circle())
                        .overlay { Circle().strokeBorder(.white.opacity(0.65), lineWidth: 1) }
                } else {
                    Image(systemName: "gearshape")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.white)
                }
            }
            .frame(width: 44, height: 44)
            // Quiet activity-loading indicator (#309); sync detail lives in Settings.
            .overlay { AvatarSyncIndicator(busy: syncing) }
            .contentShape(Rectangle())
            .accessibilityHidden(true)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(AppMessages.navigationSettings(locale: locale)))
        .accessibilityValue(syncing ? Text(AppMessages.statusActivitiesSyncing(locale: locale)) : Text(verbatim: ""))
        .accessibilityIdentifier("open-settings")
    }

    private var content: some View {
        BrowseContent(store: store, refresh: refresh, sync: sync, isSigningIn: auth.status == .signingIn,
                      mapPicker: mapPicker)
            .environment(\.browseStatsDestination, statsContent)
            .environment(\.statsRecovery, StatsRecovery(refresh: refresh))
            .tint(AppTheme.accent)
    }

    private func refresh() async { await lifecycle.refresh() }

    private var filterButtonLabel: String { FilterCountBadge.label(count: activeFilterCount) }

    private var filterScope: FilterScope { store.selectedTab == .stats ? .stats : .browsing }
    private var activeFilterCount: Int { filterScope == .stats ? store.activeStatsFilterCount : store.activeFilterCount }

    private var modePicker: some View {
        HStack(spacing: 2) {
            ForEach(AppTab.available(stats: statsContent != nil), id: \.self) { tab in
                Button {
                    store.selectedTab = tab
                } label: {
                    Text(tab.title)
                        .font(.subheadline)
                        .fontWeight(store.selectedTab == tab ? .semibold : .regular)
                        .foregroundStyle(Color.white)
                        .frame(minWidth: 54)
                        .padding(.horizontal, 8)
                        .frame(minHeight: toolbarLayout.pickerHeight)
                        .background(
                            store.selectedTab == tab ? Color.white.opacity(0.22) : .clear,
                            in: Capsule()
                        )
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(store.selectedTab == tab ? .isSelected : [])
                .accessibilityIdentifier("browse-destination-\(tab.accessibilityID)")
            }
        }
        .padding(.horizontal, toolbarLayout.pickerHorizontalInset)
        .padding(.vertical, toolbarLayout.pickerVerticalInset)
        .background(Color.white.opacity(0.08), in: Capsule())
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(AppMessages.navigationView(locale: locale)))
    }
}

enum AccountDestination: String, Identifiable {
    case profile
    case settings
    case about

    var id: String { rawValue }
}

#Preview {
    AppShell(activities: SampleData.activities)
}

enum ShellSheet: Identifiable {
    case filters
    case account(AccountDestination)
    case merge(ActivityMergeModel)
    var id: String {
        switch self {
        case .filters: "filters"
        case .account(let destination): "account-\(destination.rawValue)"
        case .merge(let model): "merge-\(model.id)"
        }
    }
}

/// The active-filter count on the shell's filter button, shared by iPhone and iPad.
struct FilterCountBadge: View {
    let count: Int

    /// VoiceOver reads the count with the button, e.g. "Filters, 3 active".
    static func label(count: Int) -> String { count == 0 ? String(localized: AppMessages.navigationFilters()) : String(localized: AppMessages.navigationActiveFilters(count)) }

    var body: some View {
        Text("\(count)")
            .font(.caption2.weight(.bold)).monospacedDigit()
            .foregroundStyle(AppTheme.navigationBlue)
            .padding(.horizontal, 4)
            .frame(minWidth: 17, minHeight: 17)
            .background(.white, in: Capsule())
            .offset(x: -1, y: 3)
            .accessibilityHidden(true)
    }
}

/// Separate requests from completed presentations so sheets never compete.
@MainActor @Observable
final class BrowseSheetPresentation {
    /// Filters are open: the sheet on narrow windows, the overlay sidebar on wide ones.
    var showsFilters = false
    var accountDestination: AccountDestination?
    /// An open merge. It holds its own parts and progress, so it survives the
    /// selection, its toolbar and the map results changing underneath.
    var merge: ActivityMergeModel?
    var mapResultsPresented = false
    var shellSheetPresented = false
}
