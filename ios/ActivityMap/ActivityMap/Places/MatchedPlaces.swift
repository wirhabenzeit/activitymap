import Foundation

nonisolated struct DisplayMatchedPlace: Identifiable, Equatable {
    let place: ActivityMapAPI.MatchedPlace
    let activityIDs: [String]
    var id: String { place.id }
    static func clusterKind(_ places: [Self]) -> ActivityMapAPI.PlaceKind? {
        let kinds = Set(places.flatMap { $0.place.kinds })
        return kinds.count == 1 ? kinds.first : nil
    }
    static func aggregate(_ results: [ActivityMapAPI.ActivityPlaces]) -> [Self] {
        var places: [String: ActivityMapAPI.MatchedPlace] = [:]
        var owners: [String: Set<String>] = [:]
        for result in results {
            for place in PlaceLibrary.effectivePlaces(result) {
                places[place.id] = place
                owners[place.id, default: []].insert(result.activityID)
            }
        }
        return places.values.map { Self(place: $0, activityIDs: owners[$0.id, default: []].sorted()) }
            .sorted { $0.id < $1.id }
    }
}

nonisolated struct ProfilePlace: Identifiable, Equatable {
    let id: String
    let place: ActivityMapAPI.MatchedPlace
    let distance: Double
    let altitude: Double
    static func project(_ result: ActivityMapAPI.ActivityPlaces?, onto profile: ElevationProfile,
                        metadata: ActivityMapAPI.StreamMetadata) -> [Self] {
        guard let result, result.status != .pending, result.streamGeneration == metadata.generation,
              result.streamRevision == metadata.revision else { return [] }
        let places = PlaceLibrary.effectivePlaces(result)
        guard !places.isEmpty else { return [] }
        return places.flatMap { place in
            place.visits.enumerated().compactMap { index, visit in
                guard let distance = visit.distanceM, distance.isFinite else { return nil }
                // Summary endpoint buckets are averaged, so raw encounters may
                // fall outside their domain. Keep those visits at the plot edge.
                let x = min(profile.span, max(0, distance - profile.providerDistanceStart))
                let exact = profile.points.filter { $0.distance == x }
                let altitude: Double
                if let first = exact.first {
                    guard exact.allSatisfy({ $0.altitude == first.altitude }) else { return nil }
                    altitude = first.altitude
                } else {
                    guard let right = profile.points.firstIndex(where: { $0.distance > x }), right > 0 else { return nil }
                    let a = profile.points[right - 1], b = profile.points[right]
                    guard b.distance > a.distance else { return nil }
                    altitude = a.altitude + (b.altitude - a.altitude) * (x - a.distance) / (b.distance - a.distance)
                }
                return Self(id: "\(place.id):\(index)", place: place, distance: x, altitude: altitude)
            }
        }
    }
}

extension ActivityMapAPI.MatchedPlace {
    var kind: ActivityMapAPI.PlaceKind { kinds.contains(.peak) ? .peak : kinds.contains(.pass) ? .pass : .hut }
    var kindLabel: String { kind == .peak ? "Peak" : kind == .pass ? "Pass" : "Hut" }
}
