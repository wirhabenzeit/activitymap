import CoreLocation
import MapLibre
import UIKit

enum RouteSource {
    static let id = "routeSource"
    static let ordinaryLayerID = "routeLayer"
    /// What the map draws of an activity.
    nonisolated struct Route: Equatable, Sendable {
        let id: Int
        let sport: SportType
        let coordinates: [CLLocationCoordinate2D]

        init?(_ activity: Activity) {
            guard activity.coordinates.count > 1 else { return nil }
            id = activity.id
            sport = activity.sportType
            coordinates = activity.coordinates
        }

        static func == (lhs: Route, rhs: Route) -> Bool {
            guard lhs.id == rhs.id, lhs.sport == rhs.sport, lhs.coordinates.count == rhs.coordinates.count else { return false }
            return lhs.coordinates.withUnsafeBytes { left in
                rhs.coordinates.withUnsafeBytes { right in
                    // An unchanged activity shares its storage with the last snapshot.
                    left.baseAddress == right.baseAddress || memcmp(left.baseAddress, right.baseAddress, left.count) == 0
                }
            }
        }
    }

    static func data(for activities: [Activity]) -> MLNShape { data(routes: activities.compactMap(Route.init)) }

    static func data(routes: [Route]) -> MLNShape {
        MLNShapeCollectionFeature(shapes: routes.map { route in
            var coordinates = route.coordinates
            let feature = MLNPolylineFeature(coordinates: &coordinates, count: UInt(coordinates.count))
            feature.identifier = String(route.id)
            feature.attributes = ["id": String(route.id), "sport_type": route.sport.rawValue]
            return feature
        })
    }
    /// An explicit match preserves UIColor outputs as style colours. A generic
    /// dictionary lookup treats its values as untyped literals in MapLibre.
    static let lineColor: NSExpression = {
        var matches: [NSExpression: NSExpression] = [:]
        for sport in SportType.allCases {
            let color = UIColor(named: sport.category.assetName) ?? .black
            matches[NSExpression(forConstantValue: sport.rawValue)] = NSExpression(forConstantValue: color)
        }
        return NSExpression(forMLNMatchingKey: NSExpression(forKeyPath: "sport_type"),
                            in: matches, default: NSExpression(forConstantValue: UIColor.black))
    }()
    static func filter(ids: [Int]) -> NSPredicate {
        NSPredicate(format: "id IN %@", ids.map(String.init))
    }
}
