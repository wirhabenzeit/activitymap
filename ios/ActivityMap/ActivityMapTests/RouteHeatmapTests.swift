import CoreLocation
import MapLibre
import Testing
import UIKit
@testable import ActivityMap

@MainActor @Suite(.serialized) struct RouteHeatmapTests {
    private let red = SIMD3<Float>(255, 0, 0)
    private func route(_ points: [(Double, Double)]) -> RouteHeatmapRenderer.Route {
        RouteHeatmapRenderer.Route(points: points.map { SIMD2($0.0, $0.1) })!
    }
    private func pixel(_ tile: [UInt8], _ x: Int, _ y: Int) -> [UInt8] {
        let i = (y * RouteHeatmapRenderer.pixels + x) * 4
        return Array(tile[i..<i + 4])
    }

    @Test func routesOutsideTheTileAreSkippedWithoutChangingIt() throws {
        // Tile 1/0/0 covers 0..<0.5. The first route leaves it and returns.
        let crossing = route([(0.1, 0.1), (0.3, 0.1), (0.9, 0.1), (0.9, 0.3), (0.1, 0.3)])
        let outside = route([(0.7, 0.7), (0.9, 0.9)])
        let alone = try #require(RouteHeatmapRenderer.tile(z: 1, x: 0, y: 0, layers: [.init(color: red, routes: [crossing])]))
        #expect(RouteHeatmapRenderer.tile(z: 1, x: 0, y: 0, layers: [.init(color: red, routes: [crossing, outside])]) == alone)
        #expect(RouteHeatmapRenderer.tile(z: 1, x: 0, y: 0, layers: [.init(color: red, routes: [outside])]) == nil)
        #expect(pixel(alone, 205, 102)[3] > 130)
        #expect(pixel(alone, 511, 307)[3] > 130)
        #expect(pixel(alone, 205, 205)[3] == 0)
    }

    @Test func repeatedRoutesGetDarker() throws {
        let line = route([(0.05, 0.25), (0.45, 0.25)])
        let once = try #require(RouteHeatmapRenderer.tile(z: 1, x: 0, y: 0, layers: [.init(color: red, routes: [line])]))
        let often = try #require(RouteHeatmapRenderer.tile(z: 1, x: 0, y: 0, layers: [.init(color: red, routes: Array(repeating: line, count: 20))]))
        // One pass lets the map through; many are solid and still clearly red.
        #expect((130...180).contains(pixel(once, 256, 256)[3]))
        #expect(pixel(often, 256, 256)[3] > 235)
        #expect((160...230).contains(pixel(often, 256, 256)[0]))
    }

    @Test func drawnTilesAreKeptUntilTheRoutesChange() throws {
        let tiles = RouteHeatmapTiles()
        func url(_ template: String) -> URL { URL(string: template.replacing("{z}/{x}/{y}", with: "1/0/0"))! }
        let first = tiles.publish([.init(color: red, routes: [route([(0.05, 0.25), (0.45, 0.25)])])])
        let data = try #require(tiles.png(for: url(first)))
        #expect(tiles.png(for: url(first)) == data)
        #expect(tiles.timing.milliseconds.count == 1, "Drawn once")
        let second = tiles.publish([])
        #expect(tiles.png(for: url(first)) == nil)
        #expect(tiles.png(for: url(second)) == nil)
    }

    @Test func keptTilesStayWithinTheLimitEvenWhenEmpty() {
        let tiles = RouteHeatmapTiles(maximumCost: 10 * 4_096)
        let template = tiles.publish([.init(color: red, routes: [route([(0.05, 0.25), (0.06, 0.25)])])])
        var most = 0
        for x in 100..<200 {
            #expect(tiles.png(for: URL(string: template.replacing("{z}/{x}/{y}", with: "8/\(x)/200"))!) == nil)
            most = max(most, tiles.keptTileCount)
        }
        #expect(most == 10)
        tiles.releaseMemory()
        #expect(tiles.keptTileCount == 0)
    }

    @Test func labelsStartAtTheLongestRun() {
        #expect(MapLayerSync.longestRun([false, true, false, true, true, true, false, true]) == 3)
        #expect(MapLayerSync.longestRun([false, false]) == nil)
    }

    @Test func neighbouringTilesMeetWithoutASeam() throws {
        let layers = [RouteHeatmapRenderer.Layer(color: red, routes: [route([(0.1, 0.2), (0.9, 0.21)])])]
        let left = try #require(RouteHeatmapRenderer.tile(z: 1, x: 0, y: 0, layers: layers))
        let right = try #require(RouteHeatmapRenderer.tile(z: 1, x: 1, y: 0, layers: layers))
        for y in 200..<220 { #expect(abs(Int(pixel(left, 511, y)[3]) - Int(pixel(right, 0, y)[3])) < 40) }
    }

    @Test func mapDrawsTheHeatmapAndStillFindsTappedRoutes() async throws {
        let coordinates = [CLLocationCoordinate2D(latitude: 47.37, longitude: 8.44), .init(latitude: 47.37, longitude: 8.64)]
        let points = coordinates.map { RouteHeatmapRenderer.project(latitude: $0.latitude, longitude: $0.longitude) }
        let template = RouteHeatmapTiles.shared.publish([.init(color: red, routes: Array(repeating: .init(points: points)!, count: 20))])
        defer { RouteHeatmapTiles.shared.clear() }
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIViewController()
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let map = MLNMapView(frame: window.bounds, styleURL: nil)
        window.rootViewController?.view.addSubview(map)
        let controller = MapController(view: map), delegate = NativeMapTestDelegate()
        delegate.renderer = controller
        map.delegate = delegate
        map.styleJSON = ##"{"version":8,"sources":{"none":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}}},"layers":[{"id":"bg","type":"background","paint":{"background-color":"#ffffff"}},{"id":"label-1","type":"symbol","source":"none"},{"id":"label-2","type":"symbol","source":"none"}]}"##
        for _ in 0..<200 where !controller.isStyleLoaded { try await Task.sleep(for: .milliseconds(25)) }
        let style = try #require(map.style)
        map.setCenter(.init(latitude: 47.37, longitude: 8.54), zoomLevel: 11, animated: false)
        var line = coordinates
        let feature = MLNPolylineFeature(coordinates: &line, count: 2)
        feature.attributes = ["id": "1", "sport_type": "Run"]
        var routes = RouteLayers(data: MLNShapeCollectionFeature(shapes: [feature]), visibleIDs: [1], selectedIDs: [], activeID: nil)
        routes.hidesOrdinary = true
        func sync(_ heatmap: String?, overlays: Set<SharedRasterOverlayDefinition> = []) {
            MapLayerSync.sync(style: style, base: .street, overlays: overlays, routes: routes, heatmap: heatmap, places: [], showPlaceLabels: false)
        }
        func layerAboveHeatmap() throws -> String {
            let ids = style.layers.map(\.identifier)
            return ids[try #require(ids.firstIndex { $0.hasPrefix("route-heatmap:") }) + 1]
        }
        sync(template)
        #expect(try layerAboveHeatmap() == "label-1")
        sync(template, overlays: [SharedMapCatalog.rasterOverlays[0]])
        #expect(try layerAboveHeatmap() == RouteSource.ordinaryLayerID, "Overlays do not cover the heatmap")
        sync(template)
        #expect(try layerAboveHeatmap() == "label-1")

        let centre = controller.point(for: map.centerCoordinate)
        /// The heatmap's red on the white map, anywhere down the middle of the screen.
        func drawsRoute() -> Bool {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let image = UIGraphicsImageRenderer(bounds: map.bounds, format: format).image { _ in
                map.drawHierarchy(in: map.bounds, afterScreenUpdates: true)
            }.cgImage!
            var pixels = [UInt8](repeating: 0, count: image.height * 4)
            CGContext(data: &pixels, width: 1, height: image.height, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
                .draw(image, in: CGRect(x: -image.width / 2, y: 0, width: image.width, height: image.height))
            let strongest = stride(from: 0, to: pixels.count, by: 4).map { Int(pixels[$0]) - Int(pixels[$0 + 1]) }.max() ?? 0
            return strongest > 60
        }
        var isDrawn = false
        for _ in 0..<200 {
            isDrawn = drawsRoute()
            if isDrawn { break }
            try await Task.sleep(for: .milliseconds(50))
        }
        #expect(isDrawn, "The heatmap is drawn")
        func hits() -> [MLNFeature] { map.visibleFeatures(in: CGRect(x: centre.x - 22, y: centre.y - 22, width: 44, height: 44),
                                       styleLayerIdentifiers: [RouteSource.ordinaryLayerID]) }
        for _ in 0..<80 where hits().isEmpty { try await Task.sleep(for: .milliseconds(50)) }
        #expect(!hits().isEmpty, "Routes under the heatmap can be tapped")
        sync(nil)
        #expect(!style.sources.contains { $0.identifier.hasPrefix("route-heatmap:") })
    }
}
