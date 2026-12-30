import CoreLocation
import MapLibre
import Observation

/// Owned by the activity store so switching tabs also reuses this snapshot.
/// Selection, camera and filter updates never construct library GeoJSON.
///
/// The map reads the routes from `fileURL`. MapLibre indexes a source it loads
/// from a URL on a background thread, while a shape installed in memory is
/// indexed on the main thread (about half a second for a few thousand routes).
@Observable
final class RouteGeometryCache {
    private(set) var revision: Int?
    private(set) var buildCount = 0
    /// The current routes as GeoJSON, once written. Nil while there are no
    /// routes or the file for a change is still being written.
    private(set) var fileURL: URL?
    @ObservationIgnored private(set) var routes: [RouteSource.Route] = []
    @ObservationIgnored private var shape: MLNShape?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var writer: Task<Void, Never>?
    @ObservationIgnored private let directory = RouteGeometryFiles.claimDirectory()

    deinit {
        writer?.cancel()
        RouteGeometryFiles.release(directory)
    }

    /// The same routes as an in-memory shape, for hosts that install one directly.
    var data: MLNShape {
        if let shape { return shape }
        let built = RouteSource.data(routes: routes)
        shape = built
        return built
    }

    /// Publishes new routes only when a drawn route changed. Most activity
    /// updates, such as a renamed activity or new kudos, leave them as they were.
    func update(activities: [Activity], revision: Int) {
        guard self.revision != revision else { return }
        self.revision = revision
        let next = activities.compactMap(RouteSource.Route.init)
        guard next != routes else { return }
        routes = next
        shape = nil
        buildCount += 1
        generation += 1
        writer?.cancel()
        guard !next.isEmpty else {
            // Logout and account changes arrive here: leave no geometry on disk.
            writer = nil
            fileURL = nil
            RouteGeometryFiles.empty(directory)
            return
        }
        let generation = generation
        let url = directory.appendingPathComponent("routes-\(generation).geojson")
        writer = Task.detached(priority: .userInitiated) { [weak self] in
            let written = RouteGeometryFiles.write(next, to: url)
            await MainActor.run {
                guard let self, written, self.generation == generation else {
                    try? FileManager.default.removeItem(at: url)
                    return
                }
                let previous = self.fileURL
                self.fileURL = url
                if let previous { try? FileManager.default.removeItem(at: previous) }
            }
        }
    }

    /// Waits for the file of the latest change. Tests use this.
    func fileWritten() async { await writer?.value }
}

/// Route GeoJSON on disk. Every cache owns one directory under Caches, and
/// directories left by an earlier launch are removed when the first is claimed.
nonisolated enum RouteGeometryFiles {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var live: Set<String> = []
    private static var root: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("RouteGeometry", isDirectory: true)
    }

    static func claimDirectory() -> URL {
        lock.lock(); defer { lock.unlock() }
        let files = FileManager.default
        if live.isEmpty { try? files.removeItem(at: root) }
        let name = UUID().uuidString
        live.insert(name)
        let directory = root.appendingPathComponent(name, isDirectory: true)
        try? files.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory
    }

    static func release(_ directory: URL) {
        lock.lock(); defer { lock.unlock() }
        live.remove(directory.lastPathComponent)
        try? FileManager.default.removeItem(at: directory)
    }

    static func empty(_ directory: URL) {
        let files = FileManager.default
        for file in (try? files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? [] {
            try? files.removeItem(at: file)
        }
    }

    /// Coordinates keep six decimals, about 0.1 m.
    static func write(_ routes: [RouteSource.Route], to url: URL) -> Bool {
        let files = FileManager.default
        try? files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard files.createFile(atPath: url.path, contents: nil), let handle = try? FileHandle(forWritingTo: url) else { return false }
        var buffer: [UInt8] = []
        buffer.reserveCapacity(1 << 20)
        func text(_ value: String) { buffer.append(contentsOf: value.utf8) }
        func integer(_ value: Int64, width: Int = 1) {
            var digits: [UInt8] = []
            var rest = value
            repeat { digits.append(UInt8(48 + rest % 10)); rest /= 10 } while rest > 0
            while digits.count < width { digits.append(48) }
            buffer.append(contentsOf: digits.reversed())
        }
        func number(_ value: Double) {
            var scaled = Int64((value * 1_000_000).rounded())
            if scaled < 0 { buffer.append(45); scaled = -scaled }
            integer(scaled / 1_000_000)
            buffer.append(46)
            integer(scaled % 1_000_000, width: 6)
        }
        do {
            text(#"{"type":"FeatureCollection","features":["#)
            for (index, route) in routes.enumerated() {
                if Task.isCancelled { throw CancellationError() }
                if index > 0 { buffer.append(44) }
                text(#"{"type":"Feature","id":"\#(route.id)","properties":{"id":"\#(route.id)","sport_type":"\#(route.sport.rawValue)"},"geometry":{"type":"LineString","coordinates":["#)
                var first = true
                for coordinate in route.coordinates where coordinate.latitude.isFinite && coordinate.longitude.isFinite {
                    if !first { buffer.append(44) }
                    first = false
                    buffer.append(91)
                    number(coordinate.longitude)
                    buffer.append(44)
                    number(coordinate.latitude)
                    buffer.append(93)
                }
                text("]}}")
                if buffer.count >= 1 << 20 {
                    try handle.write(contentsOf: Data(buffer))
                    buffer.removeAll(keepingCapacity: true)
                }
            }
            text("]}")
            try handle.write(contentsOf: Data(buffer))
            try handle.close()
            return true
        } catch {
            try? handle.close()
            try? files.removeItem(at: url)
            return false
        }
    }
}
