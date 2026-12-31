import CoreLocation
import Foundation

/// Everything the cards tell, computed once per year away from the main actor.
nonisolated struct RecapStory: Sendable {
    /// One activity of the whole library; Stats filters never apply.
    struct Source: Sendable {
        let activity: RecapActivity
        let coordinates: [CLLocationCoordinate2D]
        /// The activity has a route, even one that cannot be drawn.
        let hasRoute: Bool
        /// Nil until its matching is finished.
        let places: [ActivityMapAPI.MatchedPlace]?
    }
    struct Standout: Identifiable, Sendable {
        let leader: RecapStandout
        let shape: RecapRouteShape?
        var id: Int { leader.activity.stats.id ?? 0 }
    }

    /// Changes with every load, so drawings made from an older library are replaced.
    let id = UUID()
    let recap: YearRecap
    let routes: RecapRouteMap?
    let sports: [RecapSport]
    let peak: RecapPeak?
    let standouts: [Standout]
    let places: RecapPlaces?
    let countries: VisitedCountries
    /// Years the recap can show, newest first.
    let years: [Int]
    /// In the shared order.
    let cards: [RecapCardID]

    init(_ sources: [Source], year: Int, today: Int) {
        let activities = sources.map(\.activity.stats)
        let engine = StatsEngine(activities: activities)
        let recap = YearRecap(engine: engine, year: year, today: today)
        self.recap = recap
        years = YearRecap.years(activities, today: today)
        routes = RecapRouteMap(sources.filter { recap.contains($0.activity.stats.day) }.map {
            .init(day: $0.activity.stats.day, sport: $0.activity.stats.sport, coordinates: $0.coordinates)
        })
        let sports = RecapSport.ranked(activities, in: recap), peak = RecapPeak(engine: engine, recap: recap)
        let standouts = RecapStandout.top(sources.map(\.activity), in: recap).map { leader in
            Standout(leader: leader, shape: sources.first { $0.activity.stats.id == leader.activity.stats.id }
                .flatMap { RecapRouteShape($0.coordinates) })
        }
        let places = RecapPlaces(sources.compactMap {
            .init(day: $0.activity.stats.day, hasRoute: $0.hasRoute, matched: $0.places)
        }, in: recap)
        let countries = VisitedCountries(activities, first: recap.first, last: recap.last)
        (self.sports, self.peak, self.standouts, self.places) = (sports, peak, standouts, places)
        self.countries = countries
        // Cards without enough to tell are left out.
        cards = RecapCardID.allCases.filter {
            switch $0 {
            case .opening, .totals, .rhythm, .summary: true
            case .sports: !sports.isEmpty
            // Early in January every month is the biggest one.
            case .peak: peak?.best30Days != nil
            case .standouts: !standouts.isEmpty
            case .places: places != nil
            case .countries: countries.leading.count > 1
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
                                         elevation: activity.totalElevationGain,
                                         regions: PlaceLibrary.visitedRegions(activity)),
                    kudos: activity.kudosCount),
                coordinates: activity.coordinates,
                hasRoute: !activity.coordinates.isEmpty || activity.hasInvalidGeometry,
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
