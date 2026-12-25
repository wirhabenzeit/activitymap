import MapLibre
import SwiftUI
import Testing
import UIKit
@testable import ActivityMap

/// Review captures of production screens, not pixel-golden assertions. Opt-in:
/// `scripts/ios-gallery.sh` sets `ACTIVITYMAP_GALLERY=1` and an output directory,
/// then builds a browsable index. Every scene renders in each variant.
@MainActor @Suite(.serialized, .enabled(if: GalleryEnvironment.isEnabled))
struct ScreenshotGalleryTests {
    @Test(arguments: GalleryScene.allCases)
    func capture(scene: GalleryScene) async throws {
        let manifest = try GalleryManifest.load()
        guard GalleryEnvironment.includes(scene.rawValue, key: "SCENES") else { return }
        let scenario = try #require(manifest.scenarios.first { $0.id == scene.rawValue })
        let library = try GalleryLibrary.load()
        let available = Set(library.activities.map(\.id))
        try #require(Set(scenario.selectedIDs + [scenario.detailID].compactMap { $0 }).isSubset(of: available), "Scenario IDs missing from gallery library")
        do {
            for spec in manifest.variants where GalleryEnvironment.includes(spec.name, key: "VARIANTS") {
                let variant = spec.variant
                // Like a person turning the phone: build in portrait, then rotate.
                try await GalleryWindow.orient(landscape: false)
                let staged = try await scene.stage(library, scenario: scenario, manifest: manifest)
                let window = try GalleryWindow(root: staged.root, variant: variant)
                defer { window.close() }
                if variant.landscape {
                    // Rotating before the first layout leaves stale safe-area
                    // backgrounds, which never happens on a device.
                    try await Task.sleep(for: .milliseconds(800))
                    try await GalleryWindow.orient(landscape: true)
                }
                try await window.settle(staged)
                if scene == .mapDetail, GalleryEnvironment.values["ACTIVITYMAP_GALLERY_DETAIL_ACTIONS"] == "1" {
                    window.revealActivityActions()
                    try await Task.sleep(for: .milliseconds(300))
                }
                if staged.revealBottom {
                    window.revealActivityActions()
                    try await Task.sleep(for: .milliseconds(300))
                }
                try window.save(scene: scene, variant: variant, library: library.source, scenario: scenario,
                                 elevationState: staged.elevationState, journey: staged.journey)
            }
        } catch {
            // Never leave the shared simulator rotated for later scenes or runs.
            try? await GalleryWindow.orient(landscape: false)
            throw error
        }
        try await GalleryWindow.orient(landscape: false)
    }
}

nonisolated enum GalleryEnvironment {
    static let values = ProcessInfo.processInfo.environment
    static var isEnabled: Bool { values["ACTIVITYMAP_GALLERY"] == "1" }
    static func includes(_ value: String, key: String) -> Bool {
        guard let filter = values["ACTIVITYMAP_GALLERY_" + key], !filter.isEmpty else { return true }
        return filter.split(separator: ",").contains(Substring(value))
    }
    static var output: URL {
        URL(fileURLWithPath: values["ACTIVITYMAP_GALLERY_OUTPUT"] ?? "/tmp/activitymap-gallery/latest")
    }
    /// A public token renders the real basemap; otherwise an offline plain style.
    static var liveMaps: Bool { values["ACTIVITYMAP_GALLERY_LIVE_MAPS"] == "1" }
}

struct GalleryVariant {
    let name: String
    let size: CGSize
    let dark: Bool
    let contentSize: UIContentSizeCategory
    let regular: Bool
    /// Rotates the simulator scene, so safe areas and size classes are real.
    var landscape = false

    var dynamicTypeSize: DynamicTypeSize { DynamicTypeSize(contentSize) ?? .large }
}

enum GalleryScene: String, CaseIterable, CustomTestStringConvertible {
    case map, mapResults = "map-results", mapDetail = "map-detail", mapSecond = "map-second"
    case list, listStep = "list-step", listDetail = "list-detail"
    case listNoRoute = "list-no-route", share
    case photosDetail = "photos-detail", photoViewer = "photo-viewer"
    case offlineStatus = "offline-status", offlineDetail = "offline-detail"
    case filters, stats, statsExpanded = "stats-expanded", statsPopulated = "stats-populated"
    case statsDrilldown = "stats-drilldown", statsReturn = "stats-return"
    case settings, settingsDisplay = "settings-display"

    var testDescription: String { rawValue }

    struct Staged {
        let root: AnyView
        var usesMap = false
        var collapse: (@MainActor () -> Void)?
        var reveal: @MainActor () -> Void = {}
        var prepare: @MainActor () -> Void = {}
        var ready: @MainActor () -> Bool = { true }
        var verifyLoaded: @MainActor () throws -> Void = {}
        var elevationState: String? = nil
        var coordinates: [CLLocationCoordinate2D] = []
        var navigationError: @MainActor () -> String? = { nil }
        var revealBottom = false
        var journey: [String: Any] = [:]
    }

    @MainActor func stage(_ library: GalleryLibrary.Loaded, scenario: GalleryManifest.Scenario, manifest: GalleryManifest) async throws -> Staged {
        let activities = library.activities
        // The production image cache, reading the generated gallery photos
        // where the app would download; scenes without photos never ask it.
        let store = ActivityStore(activities: activities, listPresentation: ActivityListPresentation(defaults: nil),
                                  photoImages: try GalleryPhotos.imageCache(manifest))
        // Stats fixture dates are fixed; pin the reporting day so a populated
        // period does not depend on when the gallery runs.
        if let day = scenario.day {
            store.stats.refreshToday(now: StatsDates.date(StatsDates.day(day)), timeZone: .gmt)
        }
        // Review the active selection control on both blue and neutral surfaces.
        store.setCombine(GalleryEnvironment.values["ACTIVITYMAP_GALLERY_COMBINE"] == "1")
        // Optional native list variants share the normal activity fixture.
        if GalleryEnvironment.values["ACTIVITYMAP_GALLERY_LIST_VIEW"] == "details" {
            store.listPresentation.settings.width = .details
        }
        if let metrics = GalleryEnvironment.values["ACTIVITYMAP_GALLERY_LIST_METRICS"] {
            store.listPresentation.settings.visibleMetrics = Set(metrics.split(separator: ",")
                .compactMap { ActivityListMetric(rawValue: String($0)) })
        }
        let picker = RoutePicker()
        func shell(_ tab: AppTab) -> AnyView {
            store.selectedTab = tab
            return AnyView(AppShell(store: store, mapPicker: picker).galleryMapStyle())
        }
        switch self {
        case .map:
            return Staged(root: shell(.map), usesMap: true)
        case .mapResults:
            let ids = scenario.selectedIDs
            return Staged(root: shell(.map), usesMap: true, collapse: { picker.detent = .compact },
                          reveal: { picker.detent = .medium }, prepare: {
                store.replaceSelection(with: ids)
                picker.reviewSelection(store: store)
                store.mapContext.request(.fitSelection)
            }, ready: { store.mapContext.pendingRequest == nil },
                coordinates: activities.filter { ids.contains($0.id) }.flatMap(\.coordinates),
                navigationError: { store.mapContext.navigationError })
        case .mapDetail:
            let id = try #require(scenario.detailID)
            var elevationState: String? = nil
            var expectedElevation: GalleryManifest.Elevation? = nil
            if library.source == "curated" {
                let samples = try #require(
                    scenario.elevation ?? manifest.elevation(for: id),
                    "Missing synthetic elevation samples for map-detail activity \(id)",
                )
                expectedElevation = samples
                store.streamSummaries = try await GalleryManifest.Elevation.loader(for: String(id), samples: samples)
                elevationState = "loaded"
            }
            return Staged(root: shell(.list), usesMap: true, reveal: { picker.detent = .medium }, prepare: {
                store.replaceSelection(with: scenario.selectedIDs)
                store.showOnMap(id)
            }, ready: {
                guard store.mapContext.pendingRequest == nil else { return false }
                guard expectedElevation != nil else { return true }
                return store.streamSummaries?.currentSummary(for: String(id)) != nil
            }, verifyLoaded: {
                guard let samples = expectedElevation else { return }
                let cached = try #require(store.streamSummaries?.currentSummary(for: String(id)), "Expected loaded elevation summary for map-detail")
                let profile = try #require(ElevationProfile.decode(cached), "Expected decodable elevation profile for map-detail")
                try #require(profile.points.map(\.distance) == samples.distance && profile.points.map(\.altitude) == samples.altitude,
                             "Map-detail elevation profile samples did not match shared manifest")
            }, elevationState: elevationState,
                coordinates: activities.filter { $0.id == id }.flatMap(\.coordinates),
                navigationError: { store.mapContext.navigationError })
        case .mapSecond:
            let ids = scenario.selectedIDs
            let id = try #require(scenario.detailID)
            let samples = try #require(
                scenario.elevation ?? manifest.elevation(for: id),
                "Missing synthetic elevation samples for map-second activity \(id)",
            )
            store.streamSummaries = try await GalleryManifest.Elevation.loader(for: String(id), samples: samples)
            return Staged(root: shell(.map), usesMap: true, reveal: { picker.detent = .medium }, prepare: {
                store.replaceSelection(with: ids)
                picker.reviewSelection(store: store)
                picker.showDetail(id, store: store)
                store.mapContext.request(.activity(id))
            }, ready: {
                store.mapContext.pendingRequest == nil && picker.detailID == id
            }, verifyLoaded: {
                try #require(store.selectedActivityIDs == Set(ids), "Multi-route selection did not survive inspection")
                try #require(picker.candidateIDs.count == ids.count, "Map results did not keep all selected routes")
                try #require(picker.detailID == id, "Map detail did not open the requested route")
                let sequence = ActivityDetailSequence(ids: picker.candidateIDs, currentID: id)
                try #require(sequence.previousID != nil && sequence.nextID != nil && sequence.position != nil,
                             "The second of four routes did not expose both stepping directions")
                let summary = try #require(store.streamSummaries?.currentSummary(for: String(id)),
                                           "Expected loaded elevation summary for map-second")
                let profile = try #require(ElevationProfile.decode(summary))
                try #require(profile.points.map(\.distance) == samples.distance
                             && profile.points.map(\.altitude) == samples.altitude,
                             "Map-second elevation profile samples did not match the shared manifest")
                picker.showResults()
                try #require(picker.detailID == nil, "Back did not return to the selected-route list")
                try #require(store.selectedActivityIDs == Set(ids), "Back changed the multi-route selection")
                picker.showDetail(id, store: store)
                try #require(picker.detailID == id, "Reopening the second route failed")
            }, elevationState: "loaded",
                coordinates: activities.filter { $0.id == id }.flatMap(\.coordinates),
                navigationError: { store.mapContext.navigationError },
                journey: [
                    "selectedCount": ids.count,
                    "detailIndex": 1,
                    "backRetainedSelection": true,
                ])
        case .list:
            store.replaceSelection(with: scenario.selectedIDs)
            if GalleryEnvironment.values["ACTIVITYMAP_GALLERY_LIST_OPTIONS"] == "1" {
                store.listPresentation.displayOpen = true
                return Staged(root: AnyView(NavigationStack { ListScreen(store: store) }))
            }
            return Staged(root: shell(.list))
        case .listStep:
            let id = try #require(scenario.detailID)
            let from = try #require(scenario.fromID)
            let samples = try #require(scenario.elevation ?? manifest.elevation(for: id))
            store.streamSummaries = try await GalleryManifest.Elevation.loader(for: String(id), samples: samples)
            return Staged(root: shell(.list), prepare: {
                store.inspect(from)
                // Same visible sequence and destination as the Next action.
                let sequence = ActivityDetailSequence(ids: store.listedActivities.map(\.id), currentID: from)
                if let next = sequence.nextID { store.inspect(next) }
            }, ready: { store.inspectedActivityID == id }, verifyLoaded: {
                try #require(store.inspectedActivityID == id, "Next did not inspect the following activity")
                let sequence = ActivityDetailSequence(ids: store.listedActivities.map(\.id), currentID: id)
                try #require(sequence.previousID == from, "Previous did not return to the starting activity")
                try #require(sequence.nextID != nil && sequence.position != nil,
                             "Stepped detail did not expose its position and remaining direction")
                let summary = try #require(store.streamSummaries?.currentSummary(for: String(id)),
                                           "Expected loaded elevation summary for list-step")
                let profile = try #require(ElevationProfile.decode(summary))
                try #require(profile.points.map(\.distance) == samples.distance
                             && profile.points.map(\.altitude) == samples.altitude)
                store.dismissInspection()
                try #require(store.inspectedActivityID == nil, "Closing the stepped detail failed")
                store.inspect(id)
                try #require(store.inspectedActivityID == id, "Reopening the stepped detail failed")
            }, elevationState: "loaded",
                journey: ["fromID": from, "stepped": "next", "closeReopen": true])
        case .share:
            let id = try #require(scenario.detailID)
            let activity = try #require(activities.first { $0.id == id })
            let model = ActivityShareModel(activities: [activity])
            // Configure, never create: the form compares with the web dialog
            // without a live session or a network write.
            let service = ActivitySharingService()
            service.session = {
                SyncSession(
                    user: ActivityMapAPI.CurrentUser(
                        id: "gallery-fixture", name: "Gallery fixture", email: nil, image: nil,
                        athleteID: "gallery-athlete", stravaConnected: true, stravaPermissions: nil,
                        features: nil, authentication: .init(method: .cookie, sessionExpiresAt: .distantFuture)),
                    token: "gallery-fixture", deployment: URL(string: "https://gallery.invalid")!, verified: true)
            }
            return Staged(root: AnyView(ActivityShareView(model: model)
                .environment(\.activitySharing, service)), verifyLoaded: {
                try #require(model.activities.map(\.id) == [id])
                guard case .configure = model.step else {
                    Issue.record("Sharing capture must start in the configure step")
                    return
                }
                try #require(model.expiresInHours == 7 * 24)
            }, journey: ["activityID": id, "expiryHours": model.expiresInHours])
        case .listDetail, .listNoRoute:
            let id = try #require(scenario.detailID)
            if self == .listNoRoute {
                let activity = try #require(activities.first { $0.id == id })
                try #require(activity.coordinates.isEmpty)
            }
            var elevationState: String? = nil
            var expectedElevation: GalleryManifest.Elevation? = nil
            if library.source == "curated" {
                let samples = self == .listDetail ? try #require(scenario.elevation ?? manifest.elevation(for: id)) : nil
                expectedElevation = samples
                store.streamSummaries = try await GalleryManifest.Elevation.loader(for: String(id), samples: samples)
                elevationState = samples != nil ? "loaded" : "unavailable"
            }
            let root = shell(.list)
            return Staged(root: root, prepare: { store.inspect(id) }, verifyLoaded: {
                guard library.source == "curated" else { return }
                if let samples = expectedElevation {
                    let cached = try #require(store.streamSummaries?.currentSummary(for: String(id)), "Expected loaded elevation summary for list-detail")
                    let profile = try #require(ElevationProfile.decode(cached), "Expected decodable elevation profile for list-detail")
                    try #require(profile.points.map(\.distance) == samples.distance && profile.points.map(\.altitude) == samples.altitude)
                } else if case .unavailable = store.streamSummaries?.state(for: String(id)) {
                    return
                } else {
                    Issue.record("Expected confirmed unavailable elevation summary for list-no-route")
                }
            }, elevationState: elevationState)
        case .photosDetail:
            let id = try #require(scenario.detailID)
            let samples = try #require(scenario.elevation ?? manifest.elevation(for: id))
            store.streamSummaries = try await GalleryManifest.Elevation.loader(for: String(id), samples: samples)
            let photos = try await GalleryPhotos.seed(store, manifest: manifest, full: false)
            try #require(photos.allSatisfy { $0.activityID == String(id) }, "Gallery photos belong to the detail activity")
            return Staged(root: shell(.list), prepare: { store.inspect(id) },
                          ready: { store.inspectedActivityID == id && store.streamSummaries?.currentSummary(for: String(id)) != nil },
                          verifyLoaded: {
                try #require(store.photos.filter { $0.activityID == String(id) }.count == photos.count)
            }, elevationState: "loaded", journey: ["photoCount": photos.count])
        case .photoViewer:
            let id = try #require(scenario.detailID)
            let photoID = try #require(scenario.photoID)
            let photos = try await GalleryPhotos.seed(store, manifest: manifest, full: true)
            let index = try #require(photos.firstIndex { $0.id == photoID })
            try #require(index == 1, "photo-viewer opens the second photo")
            try #require(photos[index].caption?.isEmpty == false, "The second photo carries the caption under review")
            // The production viewer as the thumbnail presents it. The host
            // cannot tap, so it opens on the photo instead of pressing Next.
            return Staged(root: AnyView(PhotoViewer(store: store, activityID: id, initialPhotoID: photoID)),
                          journey: ["photoCount": photos.count, "photoID": photoID,
                                    "photoPosition": "\(index + 1) of \(photos.count)"])
        case .offlineStatus:
            let offline = try await GalleryOffline.stage(store: store, manifest: manifest)
            let sync = offline.sync
            // The sheet reads its saved import status only while the scene is
            // active, which a hosted view is not told.
            return Staged(root: AnyView(AccountSheet(destination: .settings, auth: offline.auth, sync: sync,
                                                     refresh: { await sync.refresh() })
                                            .environment(\.scenePhase, .active)),
                          ready: { sync.status == .offline }, verifyLoaded: {
                offline.removeSavedImportStatus()
                try #require(sync.status == .offline && sync.hasCompletedCache)
                try #require(store.activities.count == activities.count, "The saved library did not load offline")
                // What the status model says, whether or not a view shows it.
                let presentation = BrowsingPresentation(store: store, sync: sync)
                try #require(presentation.empty == nil, "A saved library must stay browsable offline")
                try #require(presentation.statusTitle == String(localized: AppMessages.statusBrowsingOfflineBrowsingSavedActivities()))
            }, journey: ["offline": true, "syncStatus": "offline", "syncNowEnabled": sync.canRefresh,
                         "savedActivities": store.activities.count])
        case .offlineDetail:
            let id = try #require(scenario.detailID)
            let samples = try #require(scenario.elevation ?? manifest.elevation(for: id))
            let offline = try await GalleryOffline.stage(store: store, manifest: manifest, elevation: (id, samples))
            offline.removeSavedImportStatus()
            let sync = offline.sync
            return Staged(root: shell(.list), prepare: { store.inspect(id) },
                          ready: { store.inspectedActivityID == id && sync.summaries.currentSummary(for: String(id)) != nil },
                          verifyLoaded: {
                try #require(sync.status == .offline && sync.summaries.isOffline)
                try #require(store.streamSummaries === sync.summaries, "The detail must read the offline loader")
                let summary = try #require(sync.summaries.currentSummary(for: String(id)),
                                           "Expected the saved elevation summary offline")
                let profile = try #require(ElevationProfile.decode(summary))
                try #require(profile.points.map(\.distance) == samples.distance
                             && profile.points.map(\.altitude) == samples.altitude,
                             "The saved profile did not match the shared manifest")
            }, elevationState: "loaded", journey: ["offline": true, "syncStatus": "offline"])
        case .filters:
            store.searchText = scenario.search ?? ""
            store.selectedTab = .list
            let sheets = BrowseSheetPresentation()
            return Staged(root: AnyView(AppShell(store: store, sheets: sheets).galleryMapStyle()),
                          prepare: { sheets.showsFilters = true })
        case .stats, .statsExpanded, .statsPopulated, .statsDrilldown, .statsReturn:
            let dashboard = StatsDashboardState()
            store.selectedTab = .stats
            let root = AppShell(store: store, mapPicker: picker, statsContent: .init { store, _ in
                AnyView(StatsScreen(store: store, dashboard: dashboard))
            })
            var staged = Staged(root: AnyView(root.galleryMapStyle()))
            // A populated capture must not include a tile still calculating.
            staged.ready = { dashboard.completedTiles.count == StatsDashboard.ids.count }
            if self == .statsExpanded {
                // Review other expandable tiles with ACTIVITYMAP_GALLERY_STATS_TILE.
                let tile = GalleryEnvironment.values["ACTIVITYMAP_GALLERY_STATS_TILE"].flatMap(StatsTileID.init(rawValue:)) ?? .weeklyVolume
                staged.prepare = { dashboard.toggleExpansion(tile) }
                return staged
            }
            guard self == .statsDrilldown || self == .statsReturn else {
                staged.journey = ["day": scenario.day ?? ""]
                return staged
            }
            let id = try #require(scenario.activityID ?? scenario.detailID)
            let samples = try #require(scenario.elevation ?? manifest.elevation(for: id),
                                       "Missing synthetic elevation samples for Stats activity \(id)")
            store.streamSummaries = try await GalleryManifest.Elevation.loader(for: String(id), samples: samples)
            staged.prepare = {
                dashboard.toggleExpansion(.weeklyVolume)
                dashboard.inspectedActivityID = id
            }
            staged.ready = {
                dashboard.completedTiles.count == StatsDashboard.ids.count
                    && dashboard.expandedTile == .weeklyVolume
                    && dashboard.inspectedActivityID == id
                    && dashboard.result(.weeklyVolume, source: StatsDashboardSource(store)) != nil
            }
            staged.verifyLoaded = {
                let summary = try #require(store.streamSummaries?.currentSummary(for: String(id)),
                                           "Expected loaded elevation summary for Stats drilldown")
                let profile = try #require(ElevationProfile.decode(summary))
                try #require(profile.points.map(\.distance) == samples.distance
                             && profile.points.map(\.altitude) == samples.altitude)
                if self == .statsReturn {
                    dashboard.inspectedActivityID = nil
                    try #require(dashboard.inspectedActivityID == nil, "Return from the Stats activity did not close it")
                    try #require(dashboard.expandedTile == .weeklyVolume,
                                 "Return from the Stats activity lost the expanded Training volume tile")
                }
            }
            staged.elevationState = "loaded"
            staged.journey = [
                "day": scenario.day ?? "",
                "tile": "weeklyVolume",
                "activityID": id,
                "returned": self == .statsReturn,
            ]
            return staged
        case .settings:
            return Staged(root: AnyView(AccountSheet(destination: .settings, auth: AuthController())))
        case .settingsDisplay:
            return Staged(root: AnyView(AccountSheet(destination: .settings, auth: AuthController())),
                          revealBottom: true, journey: ["section": "display"])
        }
    }

}

private extension View {
    @ViewBuilder func galleryMapStyle() -> some View {
        if !GalleryEnvironment.liveMaps {
            environment(\.mapStyleOverride, MapStyle(json: ##"{"version":8,"sources":{},"layers":[{"id":"background","type":"background","paint":{"background-color":"#e5e8df"}}]}"##))
        } else {
            self
        }
    }
}

@MainActor
private final class GalleryWindow {
    let window: UIWindow
    let oldWindow: UIWindow?
    let host: UIHostingController<AnyView>
    private var framing: [String: Any] = [:]
    private var readinessDetail = ""

    init(root: AnyView, variant: GalleryVariant) throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        oldWindow = scene.keyWindow
        window = UIWindow(windowScene: scene)
        // Landscape windows start portrait; UIKit swaps the bounds on rotation.
        window.frame = CGRect(origin: .zero, size: variant.landscape && GalleryEnvironment.values["ACTIVITYMAP_GALLERY_HOSTED_VIEWPORTS"] != "1"
            ? CGSize(width: variant.size.height, height: variant.size.width) : variant.size)
        window.traitOverrides.userInterfaceStyle = variant.dark ? .dark : .light
        window.traitOverrides.preferredContentSizeCategory = variant.contentSize
        window.traitOverrides.horizontalSizeClass = variant.regular ? .regular : .compact
        window.traitOverrides.verticalSizeClass = variant.landscape && !variant.regular ? .compact : .regular
        host = UIHostingController(rootView: AnyView(root
            // Swiss German is the owner's review default; marketing captures set
            // ACTIVITYMAP_GALLERY_LOCALE=en_GB.
            .environment(\.locale, Locale(identifier: GalleryEnvironment.values["ACTIVITYMAP_GALLERY_LOCALE"] ?? "de_CH"))
            .environment(\.timeZone, TimeZone(identifier: "Europe/Zurich")!)
            .environment(\.colorScheme, variant.dark ? .dark : .light)
            .environment(\.dynamicTypeSize, variant.dynamicTypeSize)
            .environment(\.horizontalSizeClass, variant.regular ? .regular : .compact)
            .environment(\.verticalSizeClass, variant.landscape && !variant.regular ? .compact : .regular)
            .environment(\.statsDetailPresentation, .automatic)))
        window.rootViewController = host
        window.makeKeyAndVisible()
        host.view.frame = window.bounds
    }

    /// Island-on-the-right landscape, as reported in #315; portrait otherwise.
    static func orient(landscape: Bool) async throws {
        if GalleryEnvironment.values["ACTIVITYMAP_GALLERY_HOSTED_VIEWPORTS"] == "1" { return }
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        scene.keyWindow?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        guard scene.effectiveGeometry.interfaceOrientation.isLandscape != landscape else { return }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: landscape ? .landscapeLeft : .portrait))
        let end = Date().addingTimeInterval(5)
        while scene.effectiveGeometry.interfaceOrientation.isLandscape != landscape, Date() < end {
            try await Task.sleep(for: .milliseconds(50))
        }
        try #require(scene.effectiveGeometry.interfaceOrientation.isLandscape == landscape, "Simulator did not rotate")
        // The reported orientation changes before the rotation animation ends.
        try await Task.sleep(for: .seconds(1))
    }

    func close() {
        window.isHidden = true
        oldWindow?.makeKeyAndVisible()
    }

    /// Review the bottom actions in their real Map sheet, rather than a bare row.
    func revealActivityActions() {
        func scrolls(in view: UIView) -> [UIScrollView] {
            guard !view.isHidden, view.alpha > 0 else { return [] }
            return ((view as? UIScrollView).map { [$0] } ?? []) + view.subviews.flatMap { scrolls(in: $0) }
        }
        let root = host.presentedViewController?.view ?? host.view!
        let scroll = scrolls(in: root).filter { $0.bounds.height > 100 && $0.contentSize.height > $0.bounds.height + 1 }
            .max { $0.contentSize.height < $1.contentSize.height }
        if let scroll {
            scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x,
                y: scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom), animated: false)
        }
    }

    func settle(_ staged: GalleryScene.Staged) async throws {
        try await Task.sleep(for: .milliseconds(400))
        guard staged.usesMap else {
            staged.prepare()
            try await wait(seconds: 20, phase: "content readiness", staged.ready)
            try await Task.sleep(for: .milliseconds(900))
            try staged.verifyLoaded()
            // A return journey may dismiss a panel in verifyLoaded; let the
            // production transition settle before the capture.
            try await Task.sleep(for: .milliseconds(400))
            return
        }
        try await wait(seconds: 15) { self.mapView(in: self.host.view)?.renderer.isStyleLoaded == true }
        let map = try #require(mapView(in: host.view))
        var idleCamera: MapCamera?

        staged.prepare()
        map.renderer.triggerRepaint()
        try await wait(seconds: 15, phase: "navigation request", staged.ready)
        try #require(staged.navigationError() == nil, "Navigation failed: \(staged.navigationError() ?? "")")
        // Request consumption alone does not prove that SwiftUI applied the
        // intended camera. Require the route inside that camera's padded rect.
        try await wait(seconds: 30, phase: "fitted route and map idle") {
            let camera = map.renderer.cameraState
            let points = map.renderer.points(for: staged.coordinates)
            let projected = points.reduce(CGRect.null) { $0.union(CGRect(origin: $1, size: CGSize(width: 0.01, height: 0.01))) }
            // A centre point outside the padded rect means Mapbox kept a stale size.
            self.readinessDetail = "idleCamera=\(String(describing: idleCamera)), projected=\(projected), centerPoint=\(map.renderer.point(for: camera.center))"
            defer { idleCamera = camera }
            guard idleCamera == camera else { return false }
            guard !staged.coordinates.isEmpty else { return true }
            guard camera.padding != .zero else { return false }
            let visible = self.routeViewport(map)
            return points.allSatisfy { visible.contains($0) }
        }
        let fitted = map.renderer.cameraState
        staged.reveal()
        func waitForPanel(_ phase: String, matching matches: (CGRect) -> Bool) async throws {
            var lastFrame = "", stableSince = Date()
            try await wait(seconds: 15, phase: phase) {
                self.host.view.layoutIfNeeded()
                let panel = self.host.presentedViewController?.view
                let frame = panel.map { $0.convert($0.bounds, to: map) } ?? .zero
                let signature = "\(frame)|\(map.bounds)|\(map.renderer.cameraState)"
                if signature != lastFrame { lastFrame = signature; stableSince = Date() }
                return matches(frame) && Date().timeIntervalSince(stableSince) >= 0.35
            }
        }
        try await waitForPanel("revealed panel stability") { _ in true }
        // In portrait, verify that the sheet actually moves and settles again.
        // On wider maps the results panel stays beside the fitted geometry.
        let layout = MapResultsLayout(size: map.bounds.size, topInset: map.safeAreaInsets.top,
                                      bottomInset: map.safeAreaInsets.bottom, detent: .medium)
        let cycledSheet = staged.collapse != nil && !layout.isSidePanel
        if cycledSheet, let collapse = staged.collapse {
            let sheet = try #require(host.presentedViewController?.view)
            let opening = sheet.convert(sheet.bounds, to: map)
            collapse()
            try await waitForPanel("collapsed results") { $0.minY > opening.minY + 60 }
            staged.reveal()
            try await waitForPanel("restored results") { !$0.isEmpty && abs($0.minY - opening.minY) < 1 }
        }
        let camera = map.renderer.cameraState
        try #require(abs(camera.zoom - fitted.zoom) < 0.001 && camera.padding == fitted.padding
                     && abs(camera.center.latitude - fitted.center.latitude) < 0.00001
                     && abs(camera.center.longitude - fitted.center.longitude) < 0.00001
                     && camera.bearing == fitted.bearing && camera.pitch == fitted.pitch,
                     "Revealing results unexpectedly changed the fitted camera")
        let points = map.renderer.points(for: staged.coordinates)
        let visible = routeViewport(map)
        try #require(points.allSatisfy { visible.contains($0) }, "Route escaped the fitted viewport after reveal")
        let panel = host.presentedViewController?.view
        let panelFrame = panel.map { $0.convert($0.bounds, to: map) }
        if let panelFrame {
            try #require(points.allSatisfy { !panelFrame.insetBy(dx: -16, dy: -16).contains($0) },
                         "Revealed native sheet covers the fitted route: \(panelFrame)")
        } else if !staged.coordinates.isEmpty {
            // Wide panels live in the map's own hierarchy, rather than a UIKit
            // presentation controller. Use their production frame, in map points.
            let safeArea = map.safeAreaInsets
            let layout = MapResultsLayout(size: CGSize(width: map.bounds.width, height: map.bounds.height - safeArea.bottom),
                topInset: safeArea.top, bottomInset: safeArea.bottom, detent: .medium)
            if layout.isSidePanel {
                try #require(points.allSatisfy { $0.x < layout.frame.minX - 16 },
                             "Revealed side panel covers the fitted route")
            }
        }
        framing = ["zoom": camera.zoom, "routePointCount": points.count,
                   "cycledSheet": cycledSheet,
                   "paddedVisibleRect": NSCoder.string(for: visible),
                   "nativePanelFrame": panelFrame.map { NSCoder.string(for: $0) } ?? "none",
                   "cameraSettled": true, "routeContained": true]
        if cycledSheet, let panelFrame, let lowest = points.map(\.y).max() {
            let clearance = panelFrame.minY - lowest
            try #require(clearance >= 16, "Selected route too close to the restored sheet")
            framing["sheetClearance"] = clearance
        }
        try staged.verifyLoaded()
    }

    private func routeViewport(_ map: MLNMapView) -> CGRect {
        // Standard's rendered coordinates can differ a few points from the
        // fitting API's inset (3.5pt in the wide fixture). Allow 8pt within the
        // reserved breathing room, then independently check the actual panel.
        map.bounds.inset(by: map.renderer.cameraState.padding).insetBy(dx: -8, dy: -8)
            .intersection(map.bounds.insetBy(dx: 16, dy: 16))
    }

    func save(scene: GalleryScene, variant: GalleryVariant, library: String, scenario: GalleryManifest.Scenario,
              elevationState: String? = nil, journey: [String: Any] = [:]) throws {
        host.view.layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let directory = GalleryEnvironment.output
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let name = "\(scene.rawValue)--\(variant.name)"
        // JPEG keeps runs small enough to embed in one self-contained index.
        try #require(image.jpegData(compressionQuality: 0.82)).write(to: directory.appendingPathComponent("\(name).jpg"))
        let metadata: [String: Any] = [
            "platform": "ios",
            "scene": scene.rawValue, "title": scenario.title,
            "listView": GalleryEnvironment.values["ACTIVITYMAP_GALLERY_LIST_VIEW"] ?? "columns",
            "listMetrics": GalleryEnvironment.values["ACTIVITYMAP_GALLERY_LIST_METRICS"] ?? "distance,elapsedTime,elevationGain",
            "listOptions": GalleryEnvironment.values["ACTIVITYMAP_GALLERY_LIST_OPTIONS"] == "1",
            "selectedIDs": scenario.selectedIDs, "search": scenario.search ?? "", "detailID": scenario.detailID as Any? ?? NSNull(),
            "day": scenario.day as Any? ?? NSNull(),
            "journey": journey,
            "elevationState": elevationState as Any? ?? NSNull(),
            "fixtureHash": GalleryEnvironment.values["ACTIVITYMAP_GALLERY_FIXTURE_HASH"] ?? "unknown",
            "commit": GalleryEnvironment.values["ACTIVITYMAP_GALLERY_COMMIT"] ?? "unknown", "order": GalleryScene.allCases.firstIndex(of: scene) ?? 0,
            "variant": variant.name, "width": variant.size.width, "height": variant.size.height,
            "dark": variant.dark, "appearance": variant.dark ? "dark" : "light",
            "timezone": "Europe/Zurich", "locale": GalleryEnvironment.values["ACTIVITYMAP_GALLERY_LOCALE"] ?? "de_CH",
            "units": "metric",
            "simulator": GalleryEnvironment.values["ACTIVITYMAP_GALLERY_SIMULATOR"] ?? UIDevice.current.name,
            "contentSize": variant.contentSize.rawValue, "library": library,
            "orientationCapture": GalleryEnvironment.values["ACTIVITYMAP_GALLERY_HOSTED_VIEWPORTS"] == "1" ? "hosted viewport" : "scene rotation",
            "basemap": !GalleryEnvironment.liveMaps ? "offline" : "maplibre",
            "framing": framing,
        ]
        try JSONSerialization.data(withJSONObject: metadata, options: [.prettyPrinted, .sortedKeys])
            .write(to: directory.appendingPathComponent("\(name).json"))
    }

    private func mapView(in view: UIView) -> MLNMapView? {
        if let map = view as? MLNMapView { return map }
        return view.subviews.lazy.compactMap { self.mapView(in: $0) }.first
    }

    private func wait(seconds: Double, phase: String = "style loading", _ condition: () -> Bool) async throws {
        let settled = try await poll(seconds: seconds, condition)
        let map = mapView(in: host.view)
        try #require(settled, "Gallery \(phase) did not settle; camera=\(String(describing: map?.renderer.cameraState)), bounds=\(String(describing: map?.bounds)), \(readinessDetail)")
    }

    private func poll(seconds: Double, _ condition: () -> Bool) async throws -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !condition(), Date() < end { try await Task.sleep(for: .milliseconds(50)) }
        return condition()
    }
}

struct GalleryManifest: Decodable {
    struct Elevation: Decodable {
        let distance: [Double]
        let altitude: [Double]

        @MainActor static func loader(for id: String, samples: Elevation?) async throws -> StreamSummaryLoader {
            let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
            let activity = try Fixtures.activity(["id": id])
            try await storage.apply([.upsertActivity(activity)], scope: Fixtures.scope)
            let metadata = ActivityMapAPI.StreamMetadata(generation: "list-fixture", revision: "1", state: .current,
                fetchStatus: .succeeded, availableTypes: samples == nil ? [] : [.distance, .altitude], fetchedAt: .now, expiresAt: nil)
            let summary = try samples.map {
                try CompactStreamCodec.encode(.init(version: 1, basis: .distance, time: nil,
                    distance: $0.distance, latlng: nil, altitude: $0.altitude, watts: nil, heartrate: nil))
            }
            let fence = await storage.streamFence()
            try await storage.saveStreamSummary(.init(owner: nil, activityID: id, metadata: metadata,
                summary: summary, lastError: nil, nextRetryAt: nil),
                scope: Fixtures.scope, fence: fence)
            let loader = StreamSummaryLoader(source: { _ in SummarySourceProbe([]) })
            await loader.configure(SyncFixtures.session(verified: false), storage: storage)
            await loader.load(activityID: id)
            let cached = try #require(loader.currentSummary(for: id))
            if let samples {
                let profile = try #require(ElevationProfile.decode(cached))
                try #require(profile.points.map(\.distance) == samples.distance && profile.points.map(\.altitude) == samples.altitude)
            } else if case .unavailable = loader.state(for: id) {
                // A missing loader would incorrectly capture the initial placeholder.
                return loader
            } else {
                Issue.record("Expected a confirmed unavailable elevation summary")
            }
            return loader
        }
    }

    struct Scenario: Decodable {
        let elevation: Elevation?
        let id: String
        let title: String
        let selectedIDs: [Int]
        let detailID: Int?
        let search: String?
        let day: String?
        let fromID: Int?
        let activityID: Int?
        let photoID: String?
    }
    struct GalleryPhoto: Decodable {
        let unique_id: String
        let activity_id: String
        let caption: String?
        let created_at: String
        let file: String
        let urls: [String: String]
        let sizes: [String: [Double]]
    }
    struct Offline: Decodable {
        let lastSyncAt: String
        let ingestionStatusScenario: String
    }
    struct Variant: Decodable {
        let name: String
        let width: Double
        let height: Double
        let dark: Bool
        let largeText: Bool
        let landscape: Bool?
        var variant: GalleryVariant {
            GalleryVariant(name: name, size: CGSize(width: width, height: height), dark: dark,
                           contentSize: largeText ? .accessibilityExtraLarge : .large, regular: min(width, height) >= 600,
                           landscape: landscape ?? false)
        }
    }
    let scenarios: [Scenario]
    let variants: [Variant]
    let photos: [GalleryPhoto]?
    let offline: Offline?
    func elevation(for activityID: Int) -> Elevation? {
        scenarios.first { $0.detailID == activityID && $0.elevation != nil }?.elevation
    }
    static func load() throws -> Self {
        let url = GalleryEnvironment.values["ACTIVITYMAP_GALLERY_MANIFEST"].map { URL(fileURLWithPath: $0) }
            ?? URL(fileURLWithPath: #filePath).deletingLastPathComponent()
                .appendingPathComponent("../../../../shared/gallery-scenarios.json").standardized
        return try JSONDecoder().decode(Self.self, from: Data(contentsOf: url))
    }
}
