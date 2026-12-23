#if DEBUG
import CoreLocation
import MapLibre
import SwiftUI

/// Real Stats navigation with a private, offline library. No LocalStore is
/// injected, so AppShell cannot restore a session or start network sync.
struct StatsUITestFixture: View {
    @State private var store: ActivityStore
    @State private var preferences = DisplayPreferences(defaults: nil)
    @State private var accessibilityDashboard = StatsDashboardState()
    private let largeText = ProcessInfo.processInfo.arguments.contains { ["--stats-ui-scenario=large-text", "--stats-ui-scenario=recap-card-large-text"].contains($0) }
    private var scenario: String {
        ProcessInfo.processInfo.arguments.first { $0.hasPrefix("--stats-ui-scenario=") }?
            .replacingOccurrences(of: "--stats-ui-scenario=", with: "") ?? "standard"
    }

    init() {
        PerfProbe.install()
        let today = StatsDates.localToday()
        let sports: [SportType] = [.ride, .run, .hike, .swim]
        // Relative dates remain representative when the suite runs after the
        // original regression date; AppShell owns the production day refresh.
        var activities = stride(from: today - 6 * 365, through: today - 1, by: 11).enumerated().map { index, day in
            Self.activity(id: index + 1, day: day, sport: sports[index % sports.count])
        }
        // Selecting the latest calendar day exposes enough real rows to scroll
        // on iPad as well as iPhone, without artificial fixture-only padding.
        activities += (1...24).map { index in
            Self.activity(id: 9000 + index, day: today, sport: sports[index % sports.count])
        }
        if ProcessInfo.processInfo.arguments.contains(where: { $0.hasPrefix("--stats-ui-scenario=recap") }) {
            activities = Self.recapActivities(today: today)
            UserDefaults.standard.removeObject(forKey: RecapBanner.hiddenKey)
        }
        let store = ActivityStore(activities: activities, listPresentation: ActivityListPresentation(defaults: nil))
        store.selectedTab = .stats
        if ProcessInfo.processInfo.arguments.contains("--stats-ui-scenario=recap-empty-filter") { store.statsSports = [.misc] }
        _store = State(initialValue: store)
    }

    var body: some View {
        Group {
            if ["metric-picker", "month-rhythm", "month-rhythm-large-text", "year-rhythm"].contains(scenario) {
                StatsAccessibilityUITestFixture(scenario: scenario)
            } else if scenario == "empty-history" {
                VStack {
                    Button("Remove fixture history") { store.activities = [] }
                    StatsScreen(store: store, dashboard: accessibilityDashboard)
                }
                .task { accessibilityDashboard.expandedTile = .weeklyVolume }
            } else if scenario.hasPrefix("recap-card") {
                // One finished or playing card, for layout checks at any size.
                RecapScreen(store: store, sync: nil, preparing: false,
                            year: YearRecap.season(today: store.stats.reportingDay).year)
            } else {
                AppShell(store: store)
            }
        }
            .environment(preferences)
            .environment(\.colorScheme, scenario == "dark" ? .dark : .light)
            .environment(\.dynamicTypeSize, largeText ? .accessibility3 : .large)
            .environment(\.mapStyleOverride, MapStyle(json: ##"{"version":8,"sources":{},"layers":[{"id":"background","type":"background","paint":{"background-color":"#e5e8df"}}]}"##))
    }

    /// Two years of loops around one home, busier in summer, plus one trip abroad.
    private static func recapActivities(today: Int) -> [Activity] {
        var random = SeededRandom(state: 7)
        let sports: [SportType] = [.ride, .run, .run, .hike, .ride, .backcountrySki]
        return (0..<700).compactMap { offset -> Activity? in
            let day = today - offset, month = StatsDates.parts(day).month!
            let summer = 1 - abs(Double(month) - 7) / 7
            guard random.next() < 0.35 + 0.4 * summer else { return nil }
            var sport = sports[Int(random.next() * Double(sports.count))]
            if sport == .backcountrySki, (5...11).contains(month) { sport = .ride }
            let radius = (sport == .ride ? 0.16 : 0.05) * (0.4 + random.next())
            let abroad = offset % 97 == 40, heading = random.next() * 2 * .pi, wobble = random.next() * 6
            let home = abroad ? (latitude: 39.6, longitude: 2.9) : (latitude: 47.38, longitude: 8.54)
            let route = (0...90).map { step -> CLLocationCoordinate2D in
                let angle = Double(step) / 90 * 2 * .pi
                let reach = radius * (1 + 0.25 * sin(3 * angle + wobble) + 0.12 * sin(7 * angle + 2 * wobble))
                return CLLocationCoordinate2D(
                    latitude: home.latitude + 0.68 * (radius * sin(heading) + reach * sin(angle + heading + .pi)),
                    longitude: home.longitude + radius * cos(heading) + reach * cos(angle + heading + .pi))
            }
            var activity = Self.activity(id: offset + 1, day: day, sport: sport)
            let hours = 0.6 + 4 * random.next() * random.next()
            activity.movingTime = Int(hours * 3600)
            activity.distance = hours * (sport == .ride ? 24_000 : 8_500)
            activity.totalElevationGain = hours * 380 * random.next()
            activity.coordinates = route
            activity.kudosCount = Int(40 * random.next() * random.next())
            let climbs = sport == .hike || sport == .backcountrySki
            let visited = Self.places.enumerated().filter { climbs && random.next() < 0.04 + 0.03 * Double($0.offset) }
            activity.placeMatches = .init(
                userID: "42", activityID: String(offset + 1), status: .complete, streamGeneration: nil, streamRevision: "1",
                catalogueSnapshotID: nil, matcherVersion: "sample", matchingVersion: nil, resultRevision: nil,
                places: visited.map { index, place in
                    .init(id: "sample-\(index)", name: place.0, kinds: [place.1], longitude: 8.5, latitude: 47,
                          elevationM: place.2, visits: [])
                })
            return activity
        }
    }
    private static let places: [(String, ActivityMapAPI.PlaceKind, Double)] = [
        ("Sample Horn", .peak, 2904), ("Example Peak", .peak, 2551), ("Fixture Ridge", .peak, 2282),
        ("Test Summit", .peak, 2104), ("Demo Pass", .pass, 1948), ("Mock Mountain", .peak, 1898),
        ("Draft Hut", .hut, 1795), ("Sketch Saddle", .pass, 1550), ("Stub Lodge", .hut, 1420),
    ]
    /// The same library on every launch.
    private struct SeededRandom {
        var state: UInt64
        mutating func next() -> Double {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            return Double(state >> 11) / Double(1 << 53)
        }
    }

    private static func activity(id: Int, day: Int, sport: SportType) -> Activity {
        let date = StatsDates.date(day).addingTimeInterval(12 * 3600)
        return Activity(id: id, name: "Stats activity \(id)", sportType: sport,
            startDate: date, startDateLocal: date, timezone: "UTC", distance: 12_000,
            movingTime: 3600, elapsedTime: 3900, totalElevationGain: 240, averageSpeed: 3.3,
            commute: false, coordinates: [])
    }
}
#endif
