import Foundation

nonisolated struct PlaceFilter: Codable, Hashable, Sendable {
    let id: String
    let name: String
    let userID: String
}

nonisolated struct LibraryPlace: Identifiable, Equatable, Sendable {
    var place: ActivityMapAPI.MatchedPlace
    var activityIDs: Set<Int>
    var firstVisit: Date
    var latestVisit: Date
    var id: String { place.id }
    /// Codes, every side for a place on a border; empty while unknown.
    var regions: [String] { place.regions ?? [] }
    var activityCount: Int { activityIDs.count }
    var kindLabel: String {
        place.kinds.sorted { $0.rawValue < $1.rawValue }.map {
            $0 == .peak ? "Peak" : $0 == .pass ? "Pass" : "Hut"
        }.joined(separator: " · ")
    }
}

/// Local read model of current synchronized bundles. No catalogue download or
/// per-activity reads. Override composition for #463 belongs at effectivePlaces.
nonisolated struct PlaceLibrary: Sendable {
    let userID: String?
    let places: [LibraryPlace]
    let byID: [String: LibraryPlace]
    let statusCounts: [String: Int]
    let complete: Bool

    static func currentResult(_ activity: ActivityMapAPI.Activity, userID: String, version: String?) -> ActivityMapAPI.ActivityPlaces? {
        guard let result = activity.placeMatches, let version,
              result.userID == userID, result.activityID == activity.id,
              result.matchingVersion == version else { return nil }
        if let metadata = activity.streams {
            guard result.streamGeneration == metadata.generation, result.streamRevision == metadata.revision,
                  result.status != .complete || metadata.state == .current else { return nil }
        }
        return result
    }

    static func effectivePlaces(_ result: ActivityMapAPI.ActivityPlaces?) -> [ActivityMapAPI.MatchedPlace] {
        guard let result, result.status != .pending else { return [] }
        if result.status == .complete { return result.places }
        return result.places.filter { $0.source == .manual }
    }

    @MainActor static func effectivePlaces(_ activity: Activity) -> [ActivityMapAPI.MatchedPlace] {
        effectivePlaces(activity.placeMatches)
    }

    /// Every region an activity visited: those of its route, then those of its
    /// places on a border the route itself did not cross. A virtual activity
    /// visited none, whatever its track passes.
    @MainActor static func regions(_ activity: Activity) -> [String] {
        if activity.sportType.rawValue.hasPrefix("Virtual") { return [] }
        var seen = Set<String>()
        return ((activity.placeMatches?.regions ?? []) + effectivePlaces(activity).flatMap { $0.regions ?? [] })
            .filter { seen.insert($0).inserted }
    }

    /// `regions`, told apart from a route that still waits for them and from
    /// an activity without a route, where nothing will be looked up.
    @MainActor static func visitedRegions(_ activity: Activity) -> VisitedRegions {
        let regions = regions(activity)
        if !regions.isEmpty || activity.placeMatches?.regions != nil || activity.sportType.rawValue.hasPrefix("Virtual") {
            return .known(regions)
        }
        return activity.coordinates.isEmpty && !activity.hasInvalidGeometry ? .noRoute : .waiting
    }

    @MainActor init(activities: [Activity], userID: String?, libraryComplete: Bool = true) {
        self.userID = userID
        var byID: [String: LibraryPlace] = [:]
        var statuses: [String: Int] = [:]
        for activity in activities {
            let result = activity.placeMatches
            let valid = userID != nil && result?.userID == userID && result?.activityID == String(activity.id)
            statuses[valid ? result!.status.rawValue : "unknown", default: 0] += 1
            guard valid else { continue }
            for place in Self.effectivePlaces(activity) {
                if var existing = byID[place.id] {
                    existing.activityIDs.insert(activity.id)
                    let kinds = Array(Set(existing.place.kinds + place.kinds)).sorted { $0.rawValue < $1.rawValue }
                    existing.place = ActivityMapAPI.MatchedPlace(id: existing.id, name: existing.place.name, kinds: kinds, longitude: existing.place.longitude, latitude: existing.place.latitude, elevationM: existing.place.elevationM, visits: existing.place.visits, source: existing.place.source, regions: existing.place.regions ?? place.regions)
                    existing.firstVisit = min(existing.firstVisit, activity.startDateLocal)
                    existing.latestVisit = max(existing.latestVisit, activity.startDateLocal)
                    byID[place.id] = existing
                } else {
                    byID[place.id] = LibraryPlace(place: place, activityIDs: [activity.id], firstVisit: activity.startDateLocal, latestVisit: activity.startDateLocal)
                }
            }
        }
        self.byID = byID
        places = byID.values.sorted {
            if $0.activityCount != $1.activityCount { return $0.activityCount > $1.activityCount }
            if $0.place.name != $1.place.name { return $0.place.name < $1.place.name }
            return $0.id < $1.id
        }
        statusCounts = statuses
        complete = libraryComplete && statuses.keys.allSatisfy { $0 == "complete" }
    }

    static func normalizedSearch(_ value: String) -> String {
        value.folding(options: [.diacriticInsensitive], locale: Locale(identifier: "en_US_POSIX"))
            .lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func search(_ query: String, offset: Int = 0, limit: Int = 8) -> (places: [LibraryPlace], total: Int) {
        let text = Self.normalizedSearch(query)
        let matches = places.filter { Self.normalizedSearch($0.place.name).contains(text) || text.isEmpty }
        return (Array(matches.dropFirst(max(0, offset)).prefix(max(0, min(100, limit)))), matches.count)
    }
}
