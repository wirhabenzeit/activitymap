import MapLibre
import Testing
import UIKit
@testable import ActivityMap

@MainActor @Suite(.serialized)
struct MapPickerTests {
    @Test func legacySelectionsRestoreToStreetAndSwissMapsStayAvailable() throws {
        let definitions = SharedMapCatalog.baseMaps
        let swiss = try #require(SharedMapCatalog.baseMapGroups.first { $0.id == "switzerland" })
        #expect(Set(swiss.maps) == Set(definitions.filter { $0.id.hasPrefix("swisstopo") }.map(\.id)))
        #expect(!BaseStyle.all.contains { $0.id == "mapboxStreet3d" || $0.id == "native.standard" })
        #expect(BaseStyle.restored(id: "mapboxStreet3d") == .street)
        #expect(BaseStyle.restored(id: "native.standard") == .street)
        for id in swiss.maps { #expect(BaseStyle.restored(id: id).id == id) }
    }

    @Test func pickerGroupsAreCountriesWithFlags() {
        #expect(SharedMapCatalog.baseMapGroups.map(\.label) == ["Worldwide", "Switzerland", "Norway"])
        #expect(SharedMapCatalog.overlayGroups.map(\.label) == ["Worldwide", "Switzerland", "Norway"])
        #expect(SharedMapCatalog.overlayGroups.last?.overlays == ["nveAvalanche"])
        #expect(SharedMapCatalog.baseMapGroups.first?.country == nil)
        #expect(RegionIcon.flag("CH") == "🇨🇭")
        #expect(RegionIcon.flag("NO") == "🇳🇴")
        #expect(RegionIcon.flag("ch1") == nil)
    }

    @Test func savedStreet3DPreferenceMigratesWithoutLosingOverlays() throws {
        let name = "map-picker-\(UUID())"
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let saved = #"{"baseStyle":"mapboxStreet3d","overlays":["swisstopoSki"],"photos":true,"places":true}"#
        defaults.set(Data(saved.utf8), forKey: "browsing.v1.mapAppearance")
        let context = MapContext(defaults: defaults)
        #expect(context.baseStyle == .street)
        #expect(context.showPhotos && context.showPlaces)
        #expect(context.activeOverlays.map(\.id) == ["swisstopoSki"])
    }

    @Test func streetBuildingsFollow3DAndSurviveStyleReload() async throws {
        let styleURL = try #require(Bundle.main.url(forResource: "mapboxStreet", withExtension: "json"))
        let json = try String(contentsOf: styleURL, encoding: .utf8)
        let harness = try await CameraHarness(size: CGSize(width: 390, height: 844), styleJSON: json)
        defer { harness.close() }
        func sync(_ pitched: Bool) throws {
            let style = try #require(harness.map.style)
            MapLayerSync.sync(style: style, base: .street, overlays: [],
                routes: RouteLayers(data: RouteSource.data(for: []), visibleIDs: [], selectedIDs: [], activeID: nil),
                places: [], showPlaceLabels: false, pitched: pitched)
            let buildings = try #require(style.layer(withIdentifier: "building-3d") as? MLNFillExtrusionStyleLayer)
            #expect(buildings.isVisible == pitched)
            #expect(buildings.minimumZoomLevel == 15)
        }
        try sync(false)
        try sync(true)
        harness.renderer.isStyleLoaded = false
        harness.map.styleJSON = json
        let deadline = Date().addingTimeInterval(10)
        while !harness.renderer.isStyleLoaded && Date() < deadline { try await Task.sleep(for: .milliseconds(25)) }
        try #require(harness.renderer.isStyleLoaded)
        try sync(true)
        try sync(false)
    }

    @Test func vectorOverlayMatchesSharedSkiConfigAndIsGroupedWorldwide() throws {
        let overlay = try #require(SharedMapCatalog.vectorOverlays.first { $0.id == "skitourenguru" })
        #expect(overlay.label == "Skitourenguru")
        #expect(overlay.sourceLayer == "ski_segments")
        #expect(overlay.minZoom == 9 && overlay.maxZoom == 14)
        #expect(!overlay.visibleByDefault)
        #expect(overlay.regions.map(\.region) == ["ch", "at", "fr", "pyrenees"])
        #expect(overlay.regions.map(\.configurationURL) == [
            "https://tiles.activitymap.cc/ski-ch-e0bb9fd4-v1.json",
            "https://tiles.activitymap.cc/ski-at-e0bb9fd4-v1.json",
            "https://tiles.activitymap.cc/ski-fr-e0bb9fd4-v1.json",
            "https://tiles.activitymap.cc/ski-pyrenees-e0bb9fd4-v1.json"
        ])
        #expect(SharedMapCatalog.overlayGroups.filter { $0.overlays.contains(overlay.id) }.map(\.id) == ["worldwide"])
        #expect(SharedMapCatalog.rasterOverlays.contains { $0.id == "swisstopoSki" })
    }

    @Test func vectorOverlayVisibilityPersistsAlongsideRasterOverlays() throws {
        let name = "map-picker-\(UUID())"
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let raster = try #require(SharedMapCatalog.rasterOverlays.first { $0.id == "swisstopoSki" })
        let vector = try #require(SharedMapCatalog.vectorOverlays.first { $0.id == "skitourenguru" })
        let context = MapContext(defaults: defaults)
        #expect(context.activeOverlays.isEmpty && context.activeVectorOverlays.isEmpty)
        context.activeOverlays.insert(raster)
        context.activeVectorOverlays.insert(vector)
        let saved = try #require(defaults.data(forKey: "browsing.v1.mapAppearance"))
        let json = try #require(try JSONSerialization.jsonObject(with: saved) as? [String: Any])
        #expect(json["overlays"] as? [String] == ["skitourenguru", "swisstopoSki"])
        let restored = MapContext(defaults: defaults)
        #expect(restored.activeOverlays.map(\.id) == ["swisstopoSki"])
        #expect(restored.activeVectorOverlays.map(\.id) == ["skitourenguru"])
        restored.activeVectorOverlays.remove(vector)
        let relaunched = MapContext(defaults: defaults)
        #expect(relaunched.activeOverlays.map(\.id) == ["swisstopoSki"])
        #expect(relaunched.activeVectorOverlays.isEmpty)
    }

    @Test func skitourenguruIsHiddenUntilTheAccountAllowsIt() throws {
        let name = "map-picker-\(UUID())"
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let overlay = try #require(SharedMapCatalog.vectorOverlays.first { $0.id == "skitourenguru" })
        MapContext(defaults: defaults).activeVectorOverlays.insert(overlay)
        // A choice saved by an earlier build stays hidden for other accounts.
        let context = MapContext(defaults: defaults)
        #expect(context.activeVectorOverlays == [overlay])
        #expect(context.availableVectorOverlays.isEmpty && context.visibleVectorOverlays.isEmpty)
        context.allowsSkitourenguru = true
        #expect(context.availableVectorOverlays == [overlay] && context.visibleVectorOverlays == [overlay])
        context.allowsSkitourenguru = false
        #expect(context.visibleVectorOverlays.isEmpty)
    }

    @Test func vectorOverlayLayersInstallIdempotentlyAndRemoveCleanly() async throws {
        let harness = try await CameraHarness(size: CGSize(width: 390, height: 700), styleJSON: CameraHarness.style)
        defer { harness.close() }
        let style = try #require(harness.map.style)
        let overlay = try #require(SharedMapCatalog.vectorOverlays.first { $0.id == "skitourenguru" })
        let slope = try #require(SharedMapCatalog.rasterOverlays.first { $0.id == "swisstopoSlope" })
        let routes = RouteLayers(data: RouteSource.data(for: []), visibleIDs: [], selectedIDs: [], activeID: nil)
        MapLayerSync.sync(style: style, base: .standard, overlays: [slope],
                          vectorOverlays: [overlay], routes: routes, places: [], showPlaceLabels: false)
        let initialLayerCount = style.layers.count
        let layerIDs = style.layers.map(\.identifier)
        let rasterIndex = try #require(layerIDs.firstIndex(of: "swisstopoSlope-source-layer"))
        let routeIndex = try #require(layerIDs.firstIndex(of: RouteSource.ordinaryLayerID))
        var installed: [(id: String, layer: MLNLineStyleLayer)] = []
        for region in overlay.regions {
            let sourceID = overlay.sourceIdentifier(region: region)
            let source = try #require(style.source(withIdentifier: sourceID) as? MLNVectorTileSource)
            #expect(source.configurationURL?.absoluteString == region.configurationURL)
            let regionLayerIDs = SharedVectorOverlayLayerKind.allCases.map { overlay.layerIdentifier(region: region, kind: $0) }
            let indexes = try regionLayerIDs.map { id in try #require(layerIDs.firstIndex(of: id)) }
            #expect(indexes == indexes.sorted())
            #expect(indexes.allSatisfy { $0 > rasterIndex && $0 < routeIndex })
            for kind in SharedVectorOverlayLayerKind.allCases {
                let id = overlay.layerIdentifier(region: region, kind: kind)
                let layer = try #require(style.layer(withIdentifier: id) as? MLNLineStyleLayer)
                #expect(layer.sourceIdentifier == sourceID)
                #expect(layer.sourceLayerIdentifier == overlay.sourceLayer)
                #expect(layer.minimumZoomLevel == Float(overlay.minZoom))
                #expect(layer.lineWidth?.expressionType == .function)
                installed.append((id, layer))
            }
        }
        func rgba(_ expression: NSExpression?) -> (CGFloat, CGFloat, CGFloat, CGFloat) {
            let color = expression?.constantValue as? UIColor ?? .clear
            var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
            color.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
            return (red, green, blue, alpha)
        }
        let ski = try #require(style.layer(withIdentifier: overlay.layerIdentifier(region: overlay.regions[0], kind: .ski)) as? MLNLineStyleLayer)
        let foot = try #require(style.layer(withIdentifier: overlay.layerIdentifier(region: overlay.regions[0], kind: .foot)) as? MLNLineStyleLayer)
        let caution = try #require(style.layer(withIdentifier: overlay.layerIdentifier(region: overlay.regions[0], kind: .caution)) as? MLNLineStyleLayer)
        let casing = try #require(style.layer(withIdentifier: overlay.layerIdentifier(region: overlay.regions[0], kind: .casing)) as? MLNLineStyleLayer)
        let purple = rgba(ski.lineColor)
        #expect(abs(purple.0 - 124.0 / 255.0) < 0.01 && abs(purple.1 - 58.0 / 255.0) < 0.01 && abs(purple.2 - 237.0 / 255.0) < 0.01)
        #expect(rgba(foot.lineColor) == purple && rgba(caution.lineColor) == purple)
        #expect(rgba(casing.lineColor) != purple && rgba(casing.lineColor).3 > 0.5)
        let casingOpacity = try #require(casing.lineOpacity?.constantValue as? Double)
        #expect(casingOpacity < 1)
        func dashValues(_ expression: NSExpression?) -> [Double] {
            guard let expression, let array = expression.constantValue as? NSArray else { return [] }
            return array.map { element in
                let value = (element as? NSExpression)?.constantValue ?? element
                if let number = value as? NSNumber { return number.doubleValue }
                if let number = value as? Double { return number }
                return .nan
            }
        }
        #expect(dashValues(ski.lineDashPattern).isEmpty)
        let footDash = dashValues(foot.lineDashPattern)
        let cautionDash = dashValues(caution.lineDashPattern)
        #expect(footDash.count == 2 && cautionDash.count == 2)
        if footDash.count == 2, cautionDash.count == 2 {
            #expect(abs(footDash[0] - 0.2) < 0.001 && abs(footDash[1] - 2.0) < 0.001)
            #expect(abs(cautionDash[0] - 2.0) < 0.001 && abs(cautionDash[1] - 1.5) < 0.001)
            #expect(footDash != cautionDash)
        }
        #expect(ski.predicate?.evaluate(with: ["kind": "ski"]) == true)
        #expect(ski.predicate?.evaluate(with: ["kind": "foot"]) == false)
        #expect(foot.predicate?.evaluate(with: ["kind": "foot"]) == true)
        #expect(caution.predicate?.evaluate(with: ["kind": "caution"]) == true)
        #expect(overlay.regions.allSatisfy { region in
            let layer = style.layer(withIdentifier: overlay.layerIdentifier(region: region, kind: .casing)) as? MLNLineStyleLayer
            return layer?.predicate?.evaluate(with: ["kind": "ski"]) == true
        })
        let widthDescription = try #require(ski.lineWidth).description
        #expect(widthDescription.contains("zoom"), "\(widthDescription)")

        let before = Dictionary(uniqueKeysWithValues: installed.map { ($0.id, $0.layer) })
        MapLayerSync.sync(style: style, base: .standard, overlays: [slope],
                          vectorOverlays: [overlay], routes: routes, places: [], showPlaceLabels: false)
        #expect(style.layers.count == initialLayerCount)
        for (id, layer) in installed {
            #expect(style.layer(withIdentifier: id) === before[id])
        }
        #expect(style.layers.map(\.identifier).filter { $0.hasPrefix("skitourenguru-") }.count == installed.count)

        MapLayerSync.sync(style: style, base: .standard, overlays: [slope],
                          vectorOverlays: [], routes: routes, places: [], showPlaceLabels: false)
        #expect(style.layers.map(\.identifier).filter { $0.hasPrefix("skitourenguru-") }.isEmpty)
        for region in overlay.regions {
            #expect(style.source(withIdentifier: overlay.sourceIdentifier(region: region)) == nil)
        }
        #expect(style.layers.count == initialLayerCount - installed.count)
        #expect(style.layer(withIdentifier: "swisstopoSlope-source-layer") != nil)
        #expect(style.layer(withIdentifier: RouteSource.ordinaryLayerID) != nil)
    }

    @Test func vectorOverlaysRestoreAfterStyleReload() async throws {
        let harness = try await CameraHarness(size: CGSize(width: 390, height: 700), styleJSON: CameraHarness.style)
        defer { harness.close() }
        let overlay = try #require(SharedMapCatalog.vectorOverlays.first { $0.id == "skitourenguru" })
        let routes = RouteLayers(data: RouteSource.data(for: []), visibleIDs: [], selectedIDs: [], activeID: nil)
        func sync(_ style: MLNStyle) {
            MapLayerSync.sync(style: style, base: .standard, overlays: [],
                              vectorOverlays: [overlay], routes: routes, places: [], showPlaceLabels: false)
        }
        sync(try #require(harness.map.style))
        try await harness.loadStyle()
        let reloaded = try #require(harness.map.style)
        #expect(reloaded.layers.map(\.identifier).filter { $0.hasPrefix("skitourenguru-") }.isEmpty)
        sync(reloaded)
        let ids = reloaded.layers.map(\.identifier)
        let routeIndex = try #require(ids.firstIndex(of: RouteSource.ordinaryLayerID))
        for region in overlay.regions {
            #expect(reloaded.source(withIdentifier: overlay.sourceIdentifier(region: region)) is MLNVectorTileSource)
            for kind in SharedVectorOverlayLayerKind.allCases {
                let id = overlay.layerIdentifier(region: region, kind: kind)
                let index = try #require(ids.firstIndex(of: id))
                #expect(index < routeIndex)
            }
        }
        sync(reloaded)
        #expect(reloaded.layers.map(\.identifier) == ids)
    }

    @Test func vectorOverlaysDoNotChangeRouteTapPicking() async throws {
        let harness = try await CameraHarness(size: CGSize(width: 390, height: 700), styleJSON: CameraHarness.style)
        defer { harness.close() }
        let overlay = try #require(SharedMapCatalog.vectorOverlays.first { $0.id == "skitourenguru" })
        let store = ActivityStore(activities: [ActivityStoreSelectionTests.activity(10)])
        let picker = RoutePicker()
        store.routeGeometry.update(activities: store.activities, revision: store.activitiesRevision)
        let center = CLLocationCoordinate2D(latitude: 46.005, longitude: 8.005)
        harness.renderer.setCamera(to: MapCamera(center: center, zoom: 13))
        func render() async throws {
            let style = try #require(harness.map.style)
            MapLayerSync.sync(style: style, base: .standard, overlays: [],
                              vectorOverlays: [overlay],
                              routes: RouteLayers(data: store.routeGeometry.data, visibleIDs: store.visibleActivityIDs,
                                                  selectedIDs: store.selectedActivityIDs, activeID: store.activeActivityID),
                              places: [], showPlaceLabels: false)
            try await Task.sleep(for: .milliseconds(250))
        }
        try await render()
        let point = harness.renderer.point(for: center)
        let deadline = Date().addingTimeInterval(10)
        var routeFeatures: [MLNFeature] = []
        while routeFeatures.isEmpty, Date() < deadline {
            routeFeatures = harness.map.visibleFeatures(
                in: CGRect(x: point.x - 4, y: point.y - 4, width: 8, height: 8),
                styleLayerIdentifiers: [RouteSource.ordinaryLayerID])
            if routeFeatures.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
        }
        #expect(!routeFeatures.isEmpty)
        picker.pick(at: point, map: harness.renderer, store: store)
        #expect(store.selectedActivityIDs == [10])
        #expect(store.activeActivityID == 10)
        #expect(picker.candidateIDs == [10])
        #expect(picker.errorMessage == nil)
        store.replaceSelection(with: [])
        try await render()
        picker.pick(at: CGPoint(x: 5, y: 5), map: harness.renderer, store: store)
        #expect(store.selectedActivityIDs.isEmpty)
        #expect(picker.errorMessage == nil)
        let style = try #require(harness.map.style)
        for region in overlay.regions {
            for kind in SharedVectorOverlayLayerKind.allCases {
                let layer = style.layer(withIdentifier: overlay.layerIdentifier(region: region, kind: kind))
                #expect(layer is MLNLineStyleLayer)
            }
        }
    }
}
