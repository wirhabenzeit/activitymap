import CoreGraphics
import CoreLocation
import Foundation

/// Route shapes for the opening card: one drawable frame around the area with
/// the most routes, without map tiles.
nonisolated struct RecapRouteMap: Sendable {
    struct Source: Sendable {
        let day: Int
        let sport: ActivityCategory
        let coordinates: [CLLocationCoordinate2D]
    }
    struct Route: Sendable {
        let day: Int
        let sport: ActivityCategory
        /// Web Mercator, in units of the world's width, y pointing down.
        let points: [CGPoint]
    }
    /// In date order.
    let routes: [Route]
    /// Routes outside the drawn area, for example from a trip abroad.
    let elsewhere: Int
    let bounds: CGRect

    /// How much of a route is drawn when the opening animation is at `progress`
    /// (0 to 1). Routes start through the first 80% by date and take 20% each.
    static func part(day: Int, first: Int, last: Int, progress: Double) -> Double {
        // Rounding must not leave the last day's routes a hair short of their end.
        if progress >= 1 { return 1 }
        let start = Double(day - first) / Double(max(last - first, 1)) * 0.8
        return min(1, max(0, (progress - start) / 0.2))
    }

    static func project(_ coordinate: CLLocationCoordinate2D) -> CGPoint {
        let sine = sin(max(-85, min(85, coordinate.latitude)) * .pi / 180)
        return CGPoint(x: (coordinate.longitude + 180) / 360, y: 0.5 - log((1 + sine) / (1 - sine)) / (4 * .pi))
    }

    /// A year with one trip abroad would shrink every route to a speck, so draw
    /// only the area around the start with the most other starts nearby.
    init?(_ sources: [Source]) {
        let usable = sources.filter { $0.coordinates.count > 1 }.enumerated()
            .sorted { $0.element.day == $1.element.day ? $0.offset < $1.offset : $0.element.day < $1.element.day }
            .map(\.element)
        guard !usable.isEmpty else { return nil }
        let starts = usable.map { Self.project($0.coordinates[0]) }
        func nearby(_ index: Int) -> [Int] {
            // Mercator stretches distances by 1 / cos(latitude).
            let scale = SharedStatsRecap.earthKm * cos(usable[index].coordinates[0].latitude * .pi / 180)
            let start = starts[index]
            return starts.indices.filter {
                hypot(start.x - starts[$0].x, start.y - starts[$0].y) * scale <= SharedStatsRecap.routeAreaKm
            }
        }
        var chosen: [Int] = []
        for index in usable.indices {
            if Task.isCancelled { return nil }
            let candidate = nearby(index)
            if candidate.count > chosen.count { chosen = candidate }
        }
        routes = chosen.map { index in
            Route(day: usable[index].day, sport: usable[index].sport, points: usable[index].coordinates.map(Self.project))
        }
        elsewhere = usable.count - chosen.count
        // Trim the outermost points: one long ride may run off the edge instead
        // of squeezing all the others into the middle.
        let xs = routes.flatMap { $0.points.map(\.x) }.sorted(), ys = routes.flatMap { $0.points.map(\.y) }.sorted()
        func quantile(_ sorted: [CGFloat], _ fraction: Double) -> CGFloat {
            sorted[Int((Double(sorted.count - 1) * fraction).rounded())]
        }
        let x = quantile(xs, 0.01), y = quantile(ys, 0.01)
        bounds = CGRect(x: x, y: y, width: quantile(xs, 0.99) - x, height: quantile(ys, 0.99) - y)
    }
}

/// One route's outline for a thumbnail, fitted into a unit square.
nonisolated struct RecapRouteShape: Sendable {
    let points: [CGPoint]

    init?(_ coordinates: [CLLocationCoordinate2D]) {
        let points = coordinates.map(RecapRouteMap.project)
        guard points.count > 1 else { return nil }
        let xs = points.map(\.x), ys = points.map(\.y)
        let x = (xs.min()! + xs.max()!) / 2, y = (ys.min()! + ys.max()!) / 2
        let span = max(xs.max()! - xs.min()!, ys.max()! - ys.min()!)
        guard span > 0 else { return nil }
        // A thumbnail shows no more than a few hundred points.
        let step = max(1, points.count / 300)
        self.points = points.enumerated().filter { $0.offset % step == 0 || $0.offset == points.count - 1 }
            .map { CGPoint(x: 0.5 + ($0.element.x - x) / span, y: 0.5 + ($0.element.y - y) / span) }
    }
}
