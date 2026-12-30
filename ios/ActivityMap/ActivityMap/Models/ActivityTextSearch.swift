import Foundation

/// Matches an activity's name or the name of a place it visited: the same
/// rule as the text filter (`ActivityStore.TextQuery`).
enum ActivityTextSearch {
    @MainActor static func activities(in activities: [Activity], query: String) -> [Activity] {
        let text = ActivityStore.TextQuery(query)
        guard !text.isEmpty else { return activities }
        return activities.filter { text.matches($0) }
    }

    /// The visited place that matched, when the name itself didn't.
    @MainActor static func viaPlace(_ activity: Activity, query: String) -> String? {
        let text = ActivityStore.TextQuery(query)
        guard !text.isEmpty, !text.matchesName(activity) else { return nil }
        return PlaceLibrary.effectivePlaces(activity).first { PlaceLibrary.normalizedSearch($0.name).contains(text.place) }?.name
    }
}
