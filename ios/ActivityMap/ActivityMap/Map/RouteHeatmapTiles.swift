import CoreLocation
import MapLibre
import Observation
import UIKit

/// The visible routes, prepared for the heatmap while it is shown.
@Observable
final class RouteHeatmap {
    /// Tile URL template of the current routes; nil while there is no heatmap.
    private(set) var template: String?
    @ObservationIgnored private var preparation: Task<Void, Never>?

    func update(routes: [RouteSource.Route], visibleIDs: Set<Int>, isShown: Bool) {
        preparation?.cancel()
        guard isShown else {
            RouteHeatmapTiles.shared.clear()
            if template != nil { template = nil }
            return
        }
        let colors = Dictionary(uniqueKeysWithValues: Set(routes.map(\.sport)).map { ($0, Self.color(of: $0)) })
        preparation = Task {
            let layers = await Self.layers(routes: routes, visibleIDs: visibleIDs, colors: colors)
            guard !Task.isCancelled else { return }
            template = RouteHeatmapTiles.shared.publish(layers)
        }
    }

    private static func color(of sport: SportType) -> SIMD3<Float> {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0
        (UIColor(named: sport.category.assetName) ?? .black).getRed(&red, green: &green, blue: &blue, alpha: nil)
        return SIMD3(Float(red), Float(green), Float(blue)) * 255
    }

    @concurrent
    nonisolated private static func layers(routes: [RouteSource.Route], visibleIDs: Set<Int>,
                                           colors: [SportType: SIMD3<Float>]) async -> [RouteHeatmapRenderer.Layer] {
        var byColor: [SIMD3<Float>: [RouteHeatmapRenderer.Route]] = [:]
        for route in routes where visibleIDs.contains(route.id) {
            if Task.isCancelled { return [] }
            let points = route.coordinates.filter { $0.latitude.isFinite && $0.longitude.isFinite && abs($0.latitude) < 90 }
                .map { RouteHeatmapRenderer.project(latitude: $0.latitude, longitude: $0.longitude) }
            if let projected = RouteHeatmapRenderer.Route(points: points) { byColor[colors[route.sport] ?? .zero, default: []].append(projected) }
        }
        // Most common first, so rarer categories stay visible on top.
        return byColor.sorted {
            $0.value.count != $1.value.count ? $0.value.count > $1.value.count
                : ($0.key.x, $0.key.y, $0.key.z) < ($1.key.x, $1.key.y, $1.key.z)
        }.map { RouteHeatmapRenderer.Layer(color: $0.key, routes: $0.value) }
    }
}

/// Serves heatmap tiles to MapLibre, which requests them like remote images.
nonisolated final class RouteHeatmapTiles: @unchecked Sendable {
    static let shared = RouteHeatmapTiles()
    static let scheme = "activity-heatmap"

    /// Cost of the tiles drawn since the map last had none to draw.
    struct Timing: Equatable {
        var milliseconds: [Double] = []
        var elapsed: Double = 0
        var slowest = 0.0, slowestZoom = 0
        var median: Double { milliseconds.isEmpty ? 0 : milliseconds.sorted()[milliseconds.count / 2] }
    }

    private let lock = NSLock()
    private var revision = 0
    private var layers: [RouteHeatmapRenderer.Layer] = []
    /// PNGs by URL, nil for empty tiles. The map forgets tiles that leave the
    /// screen, and the zoomed-out ones it loads as placeholders are the slowest.
    private var drawn: [String: Data?] = [:]
    private var drawnCost = 0
    private let maximumCost: Int
    /// Charged for every tile, so empty ones cannot pile up either.
    private static let minimumTileCost = 4_096
    private var batch = Timing()
    private var batchStart = 0.0, lastFinish = 0.0, running = 0

    init(maximumCost: Int = 32_000_000) { self.maximumCost = maximumCost }

    /// MapLibre reads its session configuration when the first map loads, so
    /// the app calls this at launch.
    @MainActor static func register() {
        let configuration = MLNNetworkConfiguration.sharedManager.sessionConfiguration ?? .default
        guard configuration.protocolClasses?.contains(where: { $0 == RouteHeatmapURLProtocol.self }) != true else { return }
        configuration.protocolClasses = [RouteHeatmapURLProtocol.self] + (configuration.protocolClasses ?? [])
        MLNNetworkConfiguration.sharedManager.sessionConfiguration = configuration
        NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil) { _ in
            shared.releaseMemory()
        }
    }

    /// Drops the kept tiles; the map asks again for those it still needs.
    func releaseMemory() { lock.withLock { forgetTiles() } }

    var keptTileCount: Int { lock.withLock { drawn.count } }

    /// A new URL per route set makes the map draw tiles it already has again.
    func publish(_ layers: [RouteHeatmapRenderer.Layer]) -> String {
        lock.withLock {
            revision += 1
            self.layers = layers
            forgetTiles()
            return "\(Self.scheme)://routes/\(revision)/{z}/{x}/{y}"
        }
    }

    func clear() { lock.withLock { revision += 1; layers = []; forgetTiles() } }

    private func forgetTiles() {
        drawn.removeAll()
        drawnCost = 0
    }

    var timing: Timing { lock.withLock { batch } }

    /// Nil when the tile is empty or its routes have been replaced.
    func png(for url: URL) -> Data? {
        let numbers = url.pathComponents.compactMap { Int($0) }
        guard numbers.count == 4, (0...24).contains(numbers[1]) else { return nil }
        let start = CACurrentMediaTime(), key = url.absoluteString
        if let known = lock.withLock({ numbers[0] == revision ? drawn[key] : nil }) { return known }
        let layers: [RouteHeatmapRenderer.Layer]? = lock.withLock {
            guard numbers[0] == revision else { return nil }
            if running == 0, start - lastFinish > 0.3 { batch = Timing(); batchStart = start }
            running += 1
            return self.layers
        }
        guard let layers else { return nil }
        let data = RouteHeatmapRenderer.tile(z: numbers[1], x: numbers[2], y: numbers[3], layers: layers)
            .flatMap(RouteHeatmapRenderer.png)
        let end = CACurrentMediaTime()
        lock.withLock {
            running -= 1
            lastFinish = end
            batch.elapsed = (end - batchStart) * 1000
            batch.milliseconds.append((end - start) * 1000)
            if batch.milliseconds.last! > batch.slowest { batch.slowest = batch.milliseconds.last!; batch.slowestZoom = numbers[1] }
            guard numbers[0] == revision else { return }
            // Another request may have drawn the same tile meanwhile.
            guard drawn[key] == nil else { return }
            let cost = max(Self.minimumTileCost, data?.count ?? 0)
            if drawnCost + cost > maximumCost { forgetTiles() }
            guard cost <= maximumCost else { return }
            drawn.updateValue(data, forKey: key)
            drawnCost += cost
        }
        return data
    }
}

nonisolated final class RouteHeatmapURLProtocol: URLProtocol, @unchecked Sendable {
    /// Leaves a core for the map and the interface.
    private static let queue: OperationQueue = {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = max(2, ProcessInfo.processInfo.activeProcessorCount - 1)
        queue.qualityOfService = .userInitiated
        return queue
    }()
    private let operation = BlockOperation()

    override class func canInit(with request: URLRequest) -> Bool { request.url?.scheme == RouteHeatmapTiles.scheme }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        operation.addExecutionBlock { [weak self] in self?.respond() }
        Self.queue.addOperation(operation)
    }

    /// Tiles the map no longer needs are dropped before they are drawn.
    override func stopLoading() { operation.cancel() }

    private func respond() {
        guard !operation.isCancelled, let url = request.url else { return }
        let data = autoreleasepool { RouteHeatmapTiles.shared.png(for: url) }
        guard !operation.isCancelled,
              let response = HTTPURLResponse(url: url, statusCode: data == nil ? 204 : 200, httpVersion: "HTTP/1.1",
                                             headerFields: ["Content-Type": "image/png", "Cache-Control": "no-store"]) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        if let data { client?.urlProtocol(self, didLoad: data) }
        client?.urlProtocolDidFinishLoading(self)
    }
}
