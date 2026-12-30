import CoreLocation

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

    static func filter(ids: [Int]) -> NSPredicate {
        NSPredicate(format: "id IN %@", ids.map(String.init))
    }
}
