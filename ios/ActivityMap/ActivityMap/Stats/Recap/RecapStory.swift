import CoreLocation
import Foundation

/// Everything the cards tell, computed once per year away from the main actor.
nonisolated struct RecapStory: Sendable {
    /// One activity of the whole library; Stats filters never apply.
    struct Source: Sendable {
        let activity: RecapActivity
        let coordinates: [CLLocationCoordinate2D]
        let places: [ActivityMapAPI.MatchedPlace]?
    }

    let recap: YearRecap
    let routes: RecapRouteMap?
    /// Years the recap can show, newest first.
    let years: [Int]
    /// In the shared order.
    let cards: [RecapCardID]

    init(_ sources: [Source], year: Int, today: Int) {
        let activities = sources.map(\.activity.stats)
        let recap = YearRecap(engine: StatsEngine(activities: activities), year: year, today: today)
        self.recap = recap
        years = YearRecap.years(activities, today: today)
        routes = RecapRouteMap(sources.filter { recap.contains($0.activity.stats.day) }.map {
            .init(day: $0.activity.stats.day, sport: $0.activity.stats.sport, coordinates: $0.coordinates)
        })
        cards = RecapCardID.allCases.filter {
            switch $0 {
            case .opening, .totals, .rhythm: true
            // Their numbers exist (YearRecap.swift); the cards come next.
            case .sports, .peak, .standouts, .places, .summary: false
            }
        }
    }

    @MainActor static func sources(_ activities: [Activity]) -> [Source] {
        activities.map { activity in
            // A route outside the catalogue's coverage is fully matched too.
            let matched = [.complete, .uncovered].contains(activity.placeMatches?.status)
            return Source(
                activity: RecapActivity(
                    stats: StatsActivity(id: activity.id, name: activity.name, sport: activity.category,
                                         start: activity.startDateLocal, distance: activity.distance,
                                         movingTime: activity.movingTime.map(Double.init),
                                         elevation: activity.totalElevationGain),
                    kudos: activity.kudosCount),
                coordinates: activity.coordinates,
                places: matched ? PlaceLibrary.effectivePlaces(activity) : nil)
        }
    }

    static func load(_ sources: [Source], year: Int, today: Int) async -> RecapStory? {
        let work = Task.detached(priority: .userInitiated) { RecapStory(sources, year: year, today: today) }
        let story = await withTaskCancellationHandler { await work.value } onCancel: { work.cancel() }
        // A cancelled index is empty, not a year without activities.
        return Task.isCancelled ? nil : story
    }
}
