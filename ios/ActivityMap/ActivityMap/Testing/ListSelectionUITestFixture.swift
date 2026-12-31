#if DEBUG
import MapLibre
import SwiftUI

/// Offline browsing fixture for real accessibility/rotation tests. No local
/// store is attached, so the shell never starts authentication or sync work.
struct ListSelectionUITestFixture: View {
    @State private var store: ActivityStore
    @State private var merging: ActivityMergeService?

    init() {
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        // Enough rows to scroll, for stepping through them with a keyboard.
        let stepping = ProcessInfo.processInfo.arguments.contains("--list-stepping-ui-testing")
        let activities = (1...(stepping ? 24 : 4)).map { id in
            var activity = Activity(id: id, name: "Activity \(id)", sportType: .ride, startDate: date,
                     startDateLocal: date, timezone: "UTC", distance: 1000, movingTime: 600,
                     elapsedTime: 600, totalElevationGain: 10, averageSpeed: 2, commute: false,
                     coordinates: [.init(latitude: 46, longitude: 8), .init(latitude: 46.01, longitude: 8.01)])
            if id == 2 {
                // Representative recorded details make the inspection scroll,
                // while the selection and four browsing rows stay unchanged.
                activity.elevLow = 680
                activity.elevHigh = 1420
                activity.maxSpeed = 14.2
                activity.averageHeartrate = 142
                activity.maxHeartrate = 176
                activity.averageWatts = 185
                activity.maxWatts = 620
                activity.weightedAverageWatts = 198
                activity.calories = 680
                activity.kilojoules = 720
                activity.kudosCount = 12
                activity.achievementCount = 3
                activity.commentCount = 2
                activity.isPrivate = false
                activity.flagged = false
                activity.trainer = false
                activity.manual = false
            }
            return activity
        }
        let store = ActivityStore(activities: activities, listPresentation: ActivityListPresentation(defaults: nil))
        store.selectedTab = .list
        store.replaceSelection(with: [2, 4])
        store.setCombine(true)
        if ProcessInfo.processInfo.arguments.contains("--merge-ui-testing") {
            Self.makeConsecutive(in: store)
            _merging = State(initialValue: Self.mergeService(store: store))
        }
        _store = State(initialValue: store)
    }

    /// Activities 2 and 4 are selected and become neighbours in time.
    private static func makeConsecutive(in store: ActivityStore) {
        var activities = store.activities
        for index in activities.indices {
            let start = Date(timeIntervalSince1970: 1_700_000_000 + ([4: 900][activities[index].id] ?? Double(activities[index].id - 2) * 86_400 * 2))
            activities[index].startDate = start
            activities[index].startDateLocal = start
            activities[index].geometrySource = .summary
        }
        store.activities = activities
        store.replaceSelection(with: [2, 4])
        store.setCombine(true)
    }

    /// Accepts the upload, finishes on the first continuation, then reports the
    /// originals deleted one after the other, as sync would.
    private static func mergeService(store: ActivityStore) -> ActivityMergeService {
        struct Source: ActivityMergesSource {
            let finished: @Sendable () async -> Void
            func merge(_ request: ActivityMapAPI.MergeActivitiesRequest) async throws -> ActivityMapAPI.MergeUploadState {
                .init(uploadID: "900", status: .processing, activityID: nil, error: nil, duplicateOf: nil, metadataApplied: false)
            }
            func resume(uploadID: String, metadata: ActivityMapAPI.MergedActivityMetadata) async throws -> ActivityMapAPI.MergeUploadState {
                try await Task.sleep(for: .milliseconds(250))
                await finished()
                return .init(uploadID: uploadID, status: .ready, activityID: "555", error: nil, duplicateOf: nil, metadataApplied: true)
            }
            func file(_ request: ActivityMapAPI.MergeFileRequest) async throws -> APIClient.File {
                .init(data: Data([14]), suggestedName: "merged.fit")
            }
        }
        let service = ActivityMergeService()
        service.obstacle = { nil }
        service.session = {
            SyncSession(user: .init(id: "fixture", name: nil, email: nil, image: nil, athleteID: "1", stravaConnected: true, stravaPermissions: nil,
                                    features: nil, authentication: .init(method: .bearer, sessionExpiresAt: .distantFuture)),
                        token: "fixture", deployment: URL(string: "https://example.invalid")!, verified: true)
        }
        service.source = { _ in
            Source(finished: {
                Task { @MainActor in
                    for id in [2, 4] {
                        try? await Task.sleep(for: .milliseconds(300))
                        store.activities.removeAll { $0.id == id }
                    }
                }
            })
        }
        return service
    }

    var body: some View {
        AppShell(store: store)
            .environment(\.activityMerging, merging)
            .environment(\.mapStyleOverride, MapStyle(json: ##"{"version":8,"sources":{},"layers":[{"id":"background","type":"background","paint":{"background-color":"#e5e8df"}}]}"##))
    }
}
#endif
