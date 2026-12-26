import SwiftUI

struct BrowseContent: View {
    @Bindable var store: ActivityStore
    var refresh: () async -> Void = {}
    var sync: SyncController? = nil
    var isSigningIn = false
    var mapPicker: RoutePicker? = nil
    @Environment(\.locale) private var locale
    @Environment(\.browseStatsDestination) private var statsDestination
    @Environment(\.stravaConnect) private var stravaConnect
    @Environment(\.browsePaneWidth) private var paneWidth
    @Environment(\.listRootHeader) private var listRootHeader
    @Environment(\.placesRootHeader) private var placesRootHeader
    @State private var landscapeInsets = PhoneLandscapeInsets()
    @AppToolbarEnvironment private var toolbarLayout

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                // Retaining this native List preserves the exact scroll offset,
                // including partially visible rows. No reconstructed anchor jump.
                NavigationStack {
                    ListScreen(store: store, emptyState: presentation.empty, recover: recover)
                        .environment(\.browsePaneWidth, landscapeInsets == PhoneLandscapeInsets()
                            ? paneWidth : geometry.size.width)
                        // Establish inline metrics before the first detail push.
                        .navigationBarTitleDisplayMode(.inline)
                }
                    // List owns its header inside this stack. Reclaim the shell's
                    // placeholder consistently, including offscreen: in landscape
                    // the whole top inset, in portrait only the placeholder so
                    // the header stays below the status bar.
                    .ignoresSafeArea(.container, edges: listRootHeader != nil && toolbarLayout.isCompact ? .top : [])
                    .padding(.top, listRootHeader != nil && !toolbarLayout.isCompact ? -toolbarLayout.height : 0)
                    .id(store.mapContext.scopeRevision)
                    .refreshable {
                        guard sync?.canRefresh ?? true else { return }
                        await refresh()
                    }
                    .opacity(store.selectedTab == .list ? 1 : 0)
                    .allowsHitTesting(store.selectedTab == .list)
                    .accessibilityHidden(store.selectedTab != .list)
                NavigationStack {
                    PlacesScreen(store: store, emptyState: presentation.empty, recover: recover)
                        .environment(\.browsePaneWidth, landscapeInsets == PhoneLandscapeInsets()
                            ? paneWidth : geometry.size.width)
                        .navigationBarTitleDisplayMode(.inline)
                }
                    .ignoresSafeArea(.container, edges: placesRootHeader != nil && toolbarLayout.isCompact ? .top : [])
                    .padding(.top, placesRootHeader != nil && !toolbarLayout.isCompact ? -toolbarLayout.height : 0)
                    .id(store.mapContext.scopeRevision)
                    .refreshable {
                        guard sync?.canRefresh ?? true else { return }
                        await refresh()
                    }
                    .opacity(store.selectedTab == .places ? 1 : 0)
                    .allowsHitTesting(store.selectedTab == .places)
                    .accessibilityHidden(store.selectedTab != .places)
                // Keep the loaded style, GeoJSON source and rendered route tiles
                // alive too; saving only the camera causes routes to pop in later.
                RetainedMapScreen(store: store, topOcclusion: geometry.safeAreaInsets.top, picker: mapPicker)
                    .equatable()
                    .id(store.mapContext.scopeRevision)
                    .ignoresSafeArea(edges: .top)
                    .opacity(store.selectedTab == .map ? 1 : 0)
                    .allowsHitTesting(store.selectedTab == .map)
                    .accessibilityHidden(store.selectedTab != .map)
                if store.selectedTab == .map, let empty = mapEmptyState {
                    BrowsingEmptyView(state: empty, recover: recover, scrolls: false)
                        .frame(maxWidth: min(560, max(0, geometry.size.width - 32)))
                        .padding(.horizontal, 16)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                        .padding(.top, 16)
                }

                if let statsDestination {
                    statsDestination.content(store, sync)
                        .id(store.mapContext.scopeRevision)
                        .opacity(store.selectedTab == .stats ? 1 : 0)
                        .allowsHitTesting(store.selectedTab == .stats)
                        .accessibilityHidden(store.selectedTab != .stats)
                }

            }
        }
        // Extend only the browsing pane; native navigation bars keep their
        // system safe areas. Negative padding reclaims the unused gutter while
        // GeometryReader and map fitting see the resulting actual viewport.
        .padding(.leading, store.selectedTab == .stats ? 0 : -landscapeInsets.leading)
        .padding(.trailing, store.selectedTab == .stats ? 0 : -landscapeInsets.trailing)
        .background(PhoneLandscapeInsetsReader { landscapeInsets = $0 }.allowsHitTesting(false))
        .confirmationDialog("This activity is hidden by filters", isPresented: Binding(
            get: { store.mapContext.hiddenTargetID != nil },
            set: { if !$0 { store.mapContext.hiddenTargetID = nil } }
        ), titleVisibility: .visible) {
            if let id = store.mapContext.hiddenTargetID {
                Button { store.clearFiltersAndShowOnMap(id) } label: { BrowseActionLabel(.clearFiltersAndShowOnMap) }
            }
            Button("Cancel", role: .cancel) { store.mapContext.hiddenTargetID = nil }
        }
        .alert("Map camera", isPresented: Binding(
            get: { store.mapContext.navigationError != nil },
            set: { if !$0 { store.mapContext.navigationError = nil } }
        )) {
            Button("OK", role: .cancel) { store.mapContext.navigationError = nil }
        } message: {
            Text(store.mapContext.navigationError ?? "")
        }
    }

    // Sync/loading/auth information belongs in Settings, and the Strava
    // connection in the shell's overlay (#304). Only map-specific filtering
    // and missing-route context uses an inline, content-sized notice.
    private var mapEmptyState: BrowsingPresentation.EmptyState? {
        guard let empty = presentation.empty,
              empty.kind == .noMatches || empty.kind == .noRoutes else { return nil }
        return empty
    }

    private var presentation: BrowsingPresentation {
        BrowsingPresentation(store: store, sync: sync, isSigningIn: isSigningIn, locale: locale)
    }

    private func recover(_ action: BrowsingPresentation.Recovery) {
        switch action {
        case .clearFilters: store.resetFilters()
        case .retry:
            guard sync?.canRefresh == true else { return }
            Task { await refresh() }
        case .account: stravaConnect.start()
        case .showList: store.selectedTab = .list
        case .cancelSync: sync?.pause()
        }
    }
}

/// This host re-runs for every shell update and whenever a push slides the
/// root page, which changes GeometryReader's frame. MapScreen seeds its state
/// with fresh objects in init, so SwiftUI cannot prove a rebuilt MapScreen
/// unchanged; comparing its three inputs here skips the map's body instead.
private struct RetainedMapScreen: View, Equatable {
    let store: ActivityStore
    let topOcclusion: CGFloat
    let picker: RoutePicker?

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.store === rhs.store && lhs.topOcclusion == rhs.topOcclusion && lhs.picker === rhs.picker
    }

    var body: some View {
        MapScreen(store: store, topOcclusion: topOcclusion, picker: picker)
    }
}

/// A real Stats screen registers once at the shell boundary, retaining its
/// scroll/metric/history state. It uses the shared store and StatsController,
/// and receives SyncController for truthful history/loading presentation.
struct BrowseStatsDestination {
    let content: @MainActor (ActivityStore, SyncController?) -> AnyView
}

private struct BrowseStatsDestinationKey: EnvironmentKey {
    static let defaultValue: BrowseStatsDestination? = nil
}

/// Pushed List details replace the shell header with their native Back/title
/// bar. This state follows the retained navigation page across tab and width changes.
@MainActor @Observable final class ListShellNavigation {
    var detailPresented = false
}

/// Pushed Places details replace the shell header with their native Back/title bar.
@MainActor @Observable final class PlacesShellNavigation {
    var detailPresented = false
}

extension EnvironmentValues {
    @Entry var listShellNavigation: ListShellNavigation? = nil
    @Entry var placesShellNavigation: PlacesShellNavigation? = nil
    @Entry var listRootToolbar: AppToolbar? = nil
    /// Compact landscape chrome belongs to the List's root page, so pushing
    /// native detail does not resize the navigation controller itself.
    @Entry var listRootHeader: AppToolbar? = nil
    @Entry var placesRootHeader: AppToolbar? = nil

    /// The shell's target column width, independent of a retained native
    /// navigation root's temporarily stale frame during destination switches.
    @Entry var browsePaneWidth: CGFloat? = nil

    /// The expanded filter panel collapses to its rail as List inspection
    /// starts, so List waits for that width instead of pushing its detail.
    @Entry var filtersCollapseForDetail = false

    var browseStatsDestination: BrowseStatsDestination? {
        get { self[BrowseStatsDestinationKey.self] }
        set { self[BrowseStatsDestinationKey.self] = newValue }
    }
}

enum BrowsePaneLayout {
    static let filterWidth: CGFloat = 320
    static let minimumDetailWidth: CGFloat = 760

    static func supportsDetail(width: CGFloat, regular: Bool, accessibilityText: Bool) -> Bool {
        regular && width >= minimumDetailWidth && !accessibilityText
    }

    /// Wide regular windows keep the filter rail beside the content; narrower
    /// ones and accessibility text use the phone's filter sheet.
    static func filtersUseSidebar(width: CGFloat, regular: Bool, accessibilityText: Bool) -> Bool {
        supportsDetail(width: width, regular: regular, accessibilityText: accessibilityText)
    }

    /// The full panel leaves no room for List and its adjacent detail, but the
    /// collapsed rail does, as in 11-inch portrait (#354).
    static func panelSqueezesDetail(width: CGFloat) -> Bool {
        width - filterWidth - 1 < minimumDetailWidth && width - FilterRail.width - 1 >= minimumDetailWidth
    }
}
