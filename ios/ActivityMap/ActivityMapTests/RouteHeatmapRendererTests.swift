import Testing
@testable import ActivityMap

@MainActor struct RouteHeatmapRendererTests {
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

    @Test func neighbouringTilesMeetWithoutASeam() throws {
        let layers = [RouteHeatmapRenderer.Layer(color: red, routes: [route([(0.1, 0.2), (0.9, 0.21)])])]
        let left = try #require(RouteHeatmapRenderer.tile(z: 1, x: 0, y: 0, layers: layers))
        let right = try #require(RouteHeatmapRenderer.tile(z: 1, x: 1, y: 0, layers: layers))
        for y in 200..<220 { #expect(abs(Int(pixel(left, 511, y)[3]) - Int(pixel(right, 0, y)[3])) < 40) }
    }
}
