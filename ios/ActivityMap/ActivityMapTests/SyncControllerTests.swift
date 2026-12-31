import Foundation
import Testing
@testable import ActivityMap

/// A server that delivers its first response even after the request is cancelled.
actor GatedSyncSource: SyncPageSource {
    private var response: CheckedContinuation<ActivityMapAPI.SyncBootstrapPage, Never>?
    private var requested: CheckedContinuation<Void, Never>?
    private var started = false

    func waitForRequest() async {
        if started { return }
        await withCheckedContinuation { requested = $0 }
    }
    func release(_ page: ActivityMapAPI.SyncBootstrapPage) { response?.resume(returning: page); response = nil }
    func bootstrap(resource: ActivityMapAPI.SyncResource, cursor: String?) async -> ActivityMapAPI.SyncBootstrapPage {
        await withCheckedContinuation { continuation in
            response = continuation
            started = true
            requested?.resume()
            requested = nil
        }
    }
    func changes(cursor: String) throws -> ActivityMapAPI.SyncChangesPage { throw ScriptedSyncSource.ScriptError.unexpectedRequest }
}

@MainActor
struct SyncControllerTests {
    @Test func unchangedRefreshRetriesFailedPhotoCacheConfiguration() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        // A file occupying the cache directory makes the first configuration fail.
        try Data().write(to: root)
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        try await storage.apply([.upsertActivity(try Fixtures.activity())], checkpoint: Fixtures.checkpoint, scope: Fixtures.scope)
        let source = ScriptedSyncSource([
            .changes("cursor-1", .success(SyncFixtures.changes(next: "cursor-1"))),
            .changes("cursor-1", .success(SyncFixtures.changes(next: "cursor-1"))),
        ])
        let activities = ActivityStore(photoImages: PhotoImageCache(bytes: PhotoByteCache(root: root)))
        let controller = SyncController(activities: activities, source: { _ in source }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()
        #expect(controller.status == .ready)
        try FileManager.default.removeItem(at: root)
        await controller.refresh()
        let index = root.appending(path: PhotoByteCache.digest(Fixtures.scope.key)).appending(path: "index.json")
        #expect(FileManager.default.fileExists(atPath: index.path))
        controller.pause()
        await controller.summarySync.stopAndWait()
    }

    @Test func summary401DuringAnActivePassCannotRepublishACheckpoint() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let streams = try JSONSerialization.jsonObject(
            with: Data(StreamFixtures.metadataJSON(revision: "1", state: "current").utf8))
        let dto = try Fixtures.activity(["streams": streams])
        try await storage.apply([.upsertActivity(dto)], checkpoint: Fixtures.checkpoint, scope: Fixtures.scope)
        let source = ReadyThenGatedChangesSource(
            ready: SyncFixtures.changes(next: "cursor-1"),
            gated: SyncFixtures.changes(next: "cursor-1"))
        let probe = SummaryRejectionProbe(error: .server(
            code: "not_authenticated", message: "Expired", status: 401,
            requestID: "summary", retryable: false))
        var invalidated: [String] = []
        let controller = SyncController(
            activities: ActivityStore(), source: { _ in source },
            storedSummarySource: { _ in probe },
            invalidate: { invalidated.append($0) })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()
        #expect(controller.status == .ready)
        await probe.waitForRequest()

        // A second library pass is in flight when the summary request rejects
        // the same token.
        let refresh = Task { await controller.refresh() }
        await source.waitForHold()
        #expect(controller.status == .syncing && controller.session != nil)
        await probe.reject()
        let deadline = ContinuousClock.now + .seconds(5)
        while controller.session != nil, ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(controller.session == nil)

        // The retired pass's page would complete the checkpoint if it were
        // still allowed to write after invalidation.
        await source.release()
        await refresh.value
        await controller.summarySync.stopAndWait()

        #expect(invalidated == ["test-token-alice"])
        #expect(controller.status == .expired)
        #expect(controller.checkpoint == nil && controller.activities.activities.isEmpty)
        let snapshot = try await storage.snapshot(scope: Fixtures.scope)
        #expect(snapshot.checkpoint == nil && snapshot.activities.isEmpty)
        controller.pause()
    }

    @Test func deletionWaitsForCancelledSyncBeforeClearingOfflineData() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let dto = try Fixtures.activity()
        try await storage.apply([.upsertActivity(dto)], scope: Fixtures.scope)
        let source = GatedSyncSource()
        let photoRoot = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: photoRoot) }
        let activities = ActivityStore(photoImages: PhotoImageCache(bytes: PhotoByteCache(root: photoRoot)))
        let controller = SyncController(activities: activities, source: { _ in source },
                                        invalidate: { _ in }, clearBasemapCache: { true })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await source.waitForRequest()
        let deletion = Task { try await controller.clearAfterAccountDeletion() }
        while controller.session != nil { await Task.yield() }
        await source.release(SyncFixtures.activities([dto]))
        try await deletion.value
        #expect(controller.session == nil && controller.status == .signedOut)
        #expect(activities.activities.isEmpty && controller.photos.isEmpty)
        #expect(try await storage.snapshot(scope: Fixtures.scope).activities.isEmpty)
        #expect(try await storage.snapshot(scope: Fixtures.scope).checkpoint == nil)
    }

    @Test func deletionDiscardsPendingFirstSummaryCompletion() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let photoRoot = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: photoRoot) }
        let activities = ActivityStore(photoImages: PhotoImageCache(bytes: PhotoByteCache(root: photoRoot)))
        let source = SyncFixtures.complete()
        let gate = SummaryFetchGate()
        let controller = SyncController(activities: activities, source: { _ in source },
                                        fetchInitialSummaries: { _ in await gate.fetch() }, invalidate: { _ in },
                                        clearBasemapCache: { true })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await gate.waitForRequest()
        let deletion = Task { try await controller.clearAfterAccountDeletion() }
        while controller.session != nil { await Task.yield() }
        await gate.release()
        try await deletion.value
        #expect(controller.status == .signedOut && controller.firstSummaryCount == nil)
        #expect(controller.firstSummaryError == nil && activities.activities.isEmpty)
        #expect(try await storage.snapshot(scope: Fixtures.scope).checkpoint == nil)
        #expect(await source.calls == 3)
    }

    @Test func failedDownloadRetainsSummaryCountForRecoveryWithoutRepeatingImport() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let imported = try Fixtures.activity(["id": "1"])
        let source = ScriptedSyncSource([
            .bootstrap(.activities, nil, .success(SyncFixtures.activities())),
            .bootstrap(.photos, nil, .success(SyncFixtures.photos())),
            .changes("snapshot", .success(SyncFixtures.changes(next: "snapshot"))),
            .changes("snapshot", .failure(.transport("The connection was lost."))),
            .changes("snapshot", .success(SyncFixtures.changes([SyncFixtures.upsert(imported)], next: "delta"))),
            .changes("delta", .success(SyncFixtures.changes(next: "delta"))),
            .changes("delta", .success(SyncFixtures.changes(next: "delta"))),
        ])
        var imports = 0
        let controller = SyncController(activities: ActivityStore(), source: { _ in source },
                                        fetchInitialSummaries: { _ in imports += 1; return 1 }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()
        #expect(controller.status == .offline && controller.firstSummaryCount == nil)
        #expect(controller.firstSummaryError == "Network error: The connection was lost.")
        await controller.refresh()
        #expect(imports == 1 && controller.firstSummaryCount == 1)
        #expect(controller.status == .ready && controller.firstSummaryError == nil)
        #expect(controller.activities.activities.map(\.id) == [1])
        controller.firstSummaryCount = nil
        await controller.refresh()
        #expect(controller.firstSummaryCount == nil && imports == 1)
    }

    @Test func summaryFetchFailureSurfacesTheServerMessageAndConnectionRecovery() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let controller = SyncController(activities: ActivityStore(), source: { _ in SyncFixtures.complete() },
                                        fetchInitialSummaries: { _ in
                                            throw APIClient.RequestError.server(code: "strava_not_connected", message: "The connected Strava account is unavailable.",
                                                                                status: 409, requestID: "r", retryable: false)
                                        }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()
        #expect(controller.firstSummaryCount == nil)
        #expect(controller.firstSummaryError == "The connected Strava account is unavailable. Connect with Strava again in Settings.")
        #expect(!controller.firstSummaryRetryable)
        controller.setSession(nil, storage: storage)
        await controller.refresh()
        #expect(controller.firstSummaryError == nil)
    }

    @Test func initialBootstrapFailureDoesNotPretendTheServerLibraryIsEmpty() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let source = ScriptedSyncSource([
            .bootstrap(.activities, nil, .failure(.server(code: "internal_error", message: "The activities could not be downloaded.",
                                                         status: 500, requestID: "r", retryable: true))),
        ])
        let controller = SyncController(activities: ActivityStore(), source: { _ in source },
                                        fetchInitialSummaries: { _ in throw ScriptedSyncSource.ScriptError.unexpectedRequest }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()
        #expect(controller.firstSummaryError == nil)
        #expect(!controller.isLoadingInitialActivities)
        guard case .failed(let message) = controller.status else {
            Issue.record("Expected the normal sync failure state")
            return
        }
        #expect(message.contains("The activities could not be downloaded."))
    }

    @Test func emptyAccountWaitsForOneSummaryFetchAndPublishesCompletionAfterCacheRefresh() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let imported = try Fixtures.activity(["id": "1"])
        let source = ScriptedSyncSource([
            .bootstrap(.activities, nil, .success(SyncFixtures.activities())),
            .bootstrap(.photos, nil, .success(SyncFixtures.photos())),
            .changes("snapshot", .success(SyncFixtures.changes(next: "snapshot"))),
            .changes("snapshot", .success(SyncFixtures.changes([SyncFixtures.upsert(imported)], next: "delta"))),
            .changes("delta", .success(SyncFixtures.changes(next: "delta"))),
            .changes("delta", .success(SyncFixtures.changes(next: "delta"))),
        ])
        let gate = SummaryFetchGate()
        let controller = SyncController(activities: ActivityStore(), source: { _ in source },
                                        fetchInitialSummaries: { _ in await gate.fetch() }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await gate.waitForRequest()
        #expect(controller.status == .syncing && controller.firstSummaryCount == nil)
        #expect(controller.isLoadingInitialActivities)
        await gate.release()
        await controller.refresh()
        #expect(controller.status == .ready && controller.firstSummaryCount == 1)
        #expect(!controller.isLoadingInitialActivities)
        #expect(controller.activities.activities.map(\.id) == [1])
        await controller.refresh()
        #expect(await gate.calls == 1)
    }

    @Test func returningAccountWithEmptyPhoneCacheSyncsWithoutTheFirstImportScreen() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let dto = try Fixtures.activity()
        let source = GatedInitialActivitiesSource(
            firstPage: SyncFixtures.activities([dto]),
            remaining: ScriptedSyncSource([
                .bootstrap(.photos, nil, .success(SyncFixtures.photos())),
                .changes("snapshot", .success(SyncFixtures.changes(next: "snapshot"))),
            ]))
        var imports = 0
        let controller = SyncController(activities: ActivityStore(), source: { _ in source },
                                        fetchInitialSummaries: { _ in imports += 1; return 0 }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await source.waitForRequest()
        #expect(controller.status == .syncing && controller.activities.activities.isEmpty)
        #expect(!controller.isLoadingInitialActivities)
        await source.release()
        await controller.refresh()
        #expect(controller.activities.activities.map(\.id) == [Int(dto.id)!])
        #expect(controller.status == .ready && imports == 0)
        #expect(!controller.isLoadingInitialActivities && controller.firstSummaryCount == nil)
    }
    @Test func reconnectingTheSameSessionPreservesSelectionAndInspection() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let dto = try Fixtures.activity()
        var checkpoint = Fixtures.checkpoint
        checkpoint.lastSyncAt = Date()
        try await storage.apply([.upsertActivity(dto)], checkpoint: checkpoint, scope: Fixtures.scope)
        let source = ScriptedSyncSource([
            .changes("cursor-1", .success(SyncFixtures.changes(next: "cursor-1")))
        ])
        let activities = ActivityStore()
        let controller = SyncController(activities: activities, source: { _ in source }, invalidate: { _ in })
        let offline = SyncFixtures.session(verified: false)
        controller.setSession(offline, storage: storage)
        await controller.refresh()
        let id = try #require(activities.activities.first?.id)
        activities.replaceSelection(with: [id])
        activities.inspect(id)

        let online = SyncSession(user: offline.user, token: offline.token, deployment: offline.deployment, verified: true)
        controller.setSession(online, storage: storage)
        #expect(activities.selectedActivityIDs == [id] && activities.inspectedActivityID == id)
        await controller.refresh()
        #expect(controller.status == .ready)
        #expect(activities.selectedActivityIDs == [id] && activities.activeActivityID == id)
        #expect(activities.inspectedActivityID == id)

        controller.setSession(SyncFixtures.session(connected: false), storage: storage)
        #expect(activities.selectedActivityIDs.isEmpty && activities.inspectedActivityID == nil)
        await controller.refresh()
        #expect(controller.status == .disconnected)
    }

    @Test func refreshRestartsWorkCancelledBeforeItBegins() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        // Cleanup must still run even if the queued account transition never started.
        try await storage.apply([.upsertActivity(try Fixtures.activity())], scope: Fixtures.scope)
        let source = SyncFixtures.complete([try Fixtures.activity(["id": "2"])])
        let controller = SyncController(activities: ActivityStore(), source: { _ in source }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(id: "bob"), storage: storage)
        controller.pause()
        await controller.refresh()
        #expect(controller.status == .ready && controller.activities.activities.map(\.id) == [2])
        #expect(try await storage.snapshot(scope: Fixtures.scope).activities.isEmpty)
        #expect(await source.calls == 3)
    }

    @Test func accountSwitchCancelsLateResponsesBeforePurgingPreviousAccount() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let oldSource = GatedSyncSource()
        let newActivity = try Fixtures.activity(["id": "2", "name": "Bob's activity"])
        let newSource = SyncFixtures.complete([newActivity])
        let activities = ActivityStore()
        let controller = SyncController(activities: activities, source: {
            if $0.user.id == "alice" { return oldSource }
            return newSource
        }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await oldSource.waitForRequest()
        controller.setSession(SyncFixtures.session(id: "bob"), storage: storage)
        #expect(activities.activities.isEmpty)
        await oldSource.release(SyncFixtures.activities([try Fixtures.activity()]))
        await controller.refresh()
        #expect(controller.status == .ready)
        #expect(activities.activities.map(\.name) == ["Bob's activity"])
        let old = try await storage.snapshot(scope: Fixtures.scope)
        #expect(old.activities.isEmpty && old.photos.isEmpty && old.checkpoint == nil)
        #expect(await newSource.calls == 3)
    }

    @Test func logoutCancelsSyncAndClearsCacheAndSelection() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let source = GatedSyncSource()
        let activities = ActivityStore()
        let controller = SyncController(activities: activities, source: { _ in source }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await source.waitForRequest()
        activities.activities = [ActivityStoreSelectionTests.activity(42)]
        activities.replaceSelection(with: [42])
        activities.inspect(42)
        #expect(activities.selectedActivityIDs == [42] && activities.inspectedActivityID == 42)
        controller.setSession(nil, storage: storage)
        await source.release(SyncFixtures.activities([try Fixtures.activity()]))
        await controller.refresh()
        #expect(controller.status == .signedOut && activities.activities.isEmpty && activities.selectedActivityIDs.isEmpty)
        #expect(activities.activeActivityID == nil && activities.inspectedActivityID == nil)
        #expect(try await storage.snapshot(scope: Fixtures.scope).checkpoint == nil)
    }

    @Test func cachedAccountCanReadOfflineWithoutNetworkOrTokenInvalidation() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let dto = try Fixtures.activity()
        var checkpoint = Fixtures.checkpoint
        checkpoint.lastSyncAt = Date()
        checkpoint.freshness = SyncFixtures.freshness
        try await storage.apply([.upsertActivity(dto)], checkpoint: checkpoint, scope: Fixtures.scope)
        let source = ScriptedSyncSource([])
        let activities = ActivityStore()
        var invalidated = false
        let controller = SyncController(activities: activities, source: { _ in source }, invalidate: { _ in invalidated = true })
        controller.setSession(SyncFixtures.session(verified: false), storage: storage)
        await controller.refresh()
        #expect(controller.status == .offline && activities.activities.count == 1)
        // The server could not be reached, but the device is connected: a retry
        // stays possible until the connection itself is gone.
        #expect(controller.isBrowsingOffline && controller.canSyncNow)
        controller.networkAvailable = false
        #expect(controller.isBrowsingOffline && !controller.canSyncNow)
        #expect(await source.calls == 0)
        #expect(!invalidated)
    }

    @Test func oldOfflineDataStaysAndDisconnectedAccountsArePurged() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        var checkpoint = Fixtures.checkpoint
        // The server enforces freshness; the device keeps its copy until it syncs.
        checkpoint.lastSyncAt = Date().addingTimeInterval(-30 * 86400)
        checkpoint.freshness = SyncFixtures.freshness
        try await storage.apply([.upsertActivity(try Fixtures.activity())], checkpoint: checkpoint, scope: Fixtures.scope)
        let source = ScriptedSyncSource([])
        let controller = SyncController(activities: ActivityStore(), source: { _ in source }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(verified: false), storage: storage)
        await controller.refresh()
        #expect(controller.status == .offline && controller.activities.activities.count == 1)
        #expect(try await storage.snapshot(scope: Fixtures.scope).activities.count == 1)
        controller.setSession(SyncFixtures.session(connected: false), storage: storage)
        await controller.refresh()
        #expect(controller.status == .disconnected)
        #expect(try await storage.snapshot(scope: Fixtures.scope).activities.isEmpty)
    }

    @Test func recentSavedDataRemainsAvailableWhenBackendReconciliationIsPending() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        var checkpoint = Fixtures.checkpoint
        checkpoint.lastSyncAt = Date()
        checkpoint.freshness = .init(lastSummaryReconciledAt: nil, placeMatchingVersion: nil)
        try await storage.apply([.upsertActivity(try Fixtures.activity())], checkpoint: checkpoint, scope: Fixtures.scope)
        let source = ScriptedSyncSource([])
        let controller = SyncController(activities: ActivityStore(), source: { _ in source }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(verified: false), storage: storage)
        await controller.refresh()

        #expect(controller.status == .offline && controller.activities.activities.count == 1)
        let snapshot = try await storage.snapshot(scope: Fixtures.scope)
        #expect(snapshot.activities.count == 1 && snapshot.checkpoint != nil)
        #expect(await source.calls == 0)
    }

    @Test func onlineSyncDisplaysDataAndUsesChangesCursorWithoutBackendReconciliation() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let dto = try Fixtures.activity()
        let pending = ActivityMapAPI.SyncFreshnessMeta(lastSummaryReconciledAt: nil, placeMatchingVersion: nil)
        let source = ScriptedSyncSource([
            .bootstrap(.activities, nil, .success(SyncFixtures.activities([dto], freshness: pending))),
            .bootstrap(.photos, nil, .success(SyncFixtures.photos(freshness: pending))),
            .changes("snapshot", .success(SyncFixtures.changes(next: "snapshot", freshness: pending))),
            .changes("snapshot", .success(SyncFixtures.changes(next: "snapshot", freshness: pending))),
        ])
        let controller = SyncController(activities: ActivityStore(), source: { _ in source }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()
        #expect(controller.status == .ready)
        #expect(controller.activities.activities.map(\.name) == [dto.name])
        #expect(try await storage.snapshot(scope: Fixtures.scope).activities == [dto])

        await controller.refresh()
        #expect(controller.status == .ready)
        #expect(controller.activities.activities.count == 1)
        #expect(await source.calls == 4) // One later delta poll, no second bootstrap.

        controller.pause()
        #expect(controller.status == .ready && controller.activities.activities.count == 1)
        controller.setSession(SyncFixtures.session(verified: false), storage: storage)
        await controller.refresh()
        #expect(controller.status == .offline && controller.activities.activities.count == 1)
        #expect(try await storage.snapshot(scope: Fixtures.scope).activities.count == 1)
        #expect(await source.calls == 4)
    }

    @Test func networkFailureKeepsRecentSavedActivitiesVisible() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let dto = try Fixtures.activity()
        var checkpoint = Fixtures.checkpoint
        checkpoint.lastSyncAt = Date()
        checkpoint.freshness = .init(lastSummaryReconciledAt: nil, placeMatchingVersion: nil)
        try await storage.apply([.upsertActivity(dto)], checkpoint: checkpoint, scope: Fixtures.scope)
        let source = ScriptedSyncSource([
            .changes("cursor-1", .failure(.transport("offline")))
        ])
        let controller = SyncController(activities: ActivityStore(), source: { _ in source }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()

        #expect(controller.status == .offline)
        #expect(controller.activities.activities.map(\.name) == [dto.name])
        #expect(try await storage.snapshot(scope: Fixtures.scope).activities == [dto])
    }

    @Test func unauthorizedSyncClearsCacheAndInvalidatesOnlyItsToken() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        var checkpoint = Fixtures.checkpoint
        checkpoint.lastSyncAt = Date()
        checkpoint.freshness = SyncFixtures.freshness
        try await storage.apply([.upsertActivity(try Fixtures.activity())], checkpoint: checkpoint, scope: Fixtures.scope)
        let source = ScriptedSyncSource([
            .changes("cursor-1", .failure(.server(code: "not_authenticated", message: "Expired", status: 401, requestID: "r", retryable: false)))
        ])
        var token: String?
        let controller = SyncController(activities: ActivityStore(), source: { _ in source }, invalidate: { token = $0 })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()
        #expect(token == "test-token-alice")
        #expect(controller.status == .expired && controller.activities.activities.isEmpty)
        #expect(try await storage.snapshot(scope: Fixtures.scope).checkpoint == nil)
    }

    @Test func rateLimitSuppressesManualRetriesUntilRetryAfter() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let source = ScriptedSyncSource([
            .bootstrap(.activities, nil, .failure(.rateLimited(retryAfter: 120, requestID: "r")))
        ])
        let now = Date()
        let controller = SyncController(activities: ActivityStore(), now: { now }, source: { _ in source }, invalidate: { _ in })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()
        await controller.refresh()
        #expect(controller.status == .rateLimited(now.addingTimeInterval(120)))
        #expect(await source.calls == 1)
    }

    @Test func transientFailureAfterDeleteReloadsCommittedData() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let dto = try Fixtures.activity()
        var checkpoint = Fixtures.checkpoint
        checkpoint.lastSyncAt = Date()
        checkpoint.freshness = SyncFixtures.freshness
        try await storage.apply([.upsertActivity(dto)], checkpoint: checkpoint, scope: Fixtures.scope)
        let source = ScriptedSyncSource([
            .changes("cursor-1", .success(SyncFixtures.changes([
                .init(sequence: "1", entityType: .activity, operation: .delete, id: dto.id, activity: nil, photo: nil)
            ], next: "deleted"))),
            .changes("deleted", .failure(.transport("offline"))),
        ])
        var invalidated = false
        let controller = SyncController(activities: ActivityStore(), source: { _ in source }, invalidate: { _ in invalidated = true })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()
        #expect(controller.status == .offline && controller.activities.activities.isEmpty)
        #expect(controller.checkpoint?.changesCursor == "deleted" && !invalidated)
    }

    @Test func confirmedDeletionClearsThePublicBasemapCacheWithTheOfflineData() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let dto = try Fixtures.activity()
        try await storage.apply([.upsertActivity(dto)], scope: Fixtures.scope)
        let source = ScriptedSyncSource([])
        let activities = ActivityStore()
        var cacheClears = 0
        let controller = SyncController(activities: activities, source: { _ in source },
                                        invalidate: { _ in },
                                        clearBasemapCache: { cacheClears += 1; return true })
        controller.setSession(SyncFixtures.session(), storage: storage)
        try await controller.clearAfterAccountDeletion()
        #expect(cacheClears == 1)
        #expect(controller.session == nil && controller.status == .signedOut)
        #expect(activities.activities.isEmpty && controller.photos.isEmpty)
        #expect(try await storage.snapshot(scope: Fixtures.scope).activities.isEmpty)
        #expect(try await storage.snapshot(scope: Fixtures.scope).checkpoint == nil)
        controller.pause()
        await controller.summarySync.stopAndWait()
    }

    @Test func basemapCacheFailureDoesNotUndoTheConfirmedDeletion() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let dto = try Fixtures.activity()
        try await storage.apply([.upsertActivity(dto)], scope: Fixtures.scope)
        let activities = ActivityStore()
        var cacheClears = 0
        let controller = SyncController(activities: activities, source: { _ in ScriptedSyncSource([]) },
                                        invalidate: { _ in },
                                        clearBasemapCache: { cacheClears += 1; return false })
        controller.setSession(SyncFixtures.session(), storage: storage)
        // A cache failure is best effort: the deletion and local cleanup stand.
        try await controller.clearAfterAccountDeletion()
        #expect(cacheClears == 1)
        #expect(controller.session == nil && controller.status == .signedOut)
        #expect(activities.activities.isEmpty)
        #expect(try await storage.snapshot(scope: Fixtures.scope).activities.isEmpty)
        #expect(try await storage.snapshot(scope: Fixtures.scope).checkpoint == nil)
        controller.pause()
        await controller.summarySync.stopAndWait()
    }

    @Test func ordinarySignOutKeepsThePublicBasemapCacheForOfflineUse() async throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let source = SyncFixtures.complete()
        var cacheClears = 0
        let controller = SyncController(activities: ActivityStore(), source: { _ in source },
                                        invalidate: { _ in },
                                        clearBasemapCache: { cacheClears += 1; return true })
        controller.setSession(SyncFixtures.session(), storage: storage)
        await controller.refresh()
        controller.setSession(nil, storage: storage)
        await controller.refresh()
        #expect(cacheClears == 0)
        #expect(controller.status == .signedOut && controller.session == nil)
        controller.pause()
        await controller.summarySync.stopAndWait()
    }
}

/// The first delta is caught up immediately; the next one is held so a test
/// can invalidate the session while that library pass is writing.
actor ReadyThenGatedChangesSource: SyncPageSource {
    let ready: ActivityMapAPI.SyncChangesPage
    let gated: ActivityMapAPI.SyncChangesPage
    private var calls = 0
    private var holding = false
    private var response: CheckedContinuation<ActivityMapAPI.SyncChangesPage, Never>?
    private var requested: CheckedContinuation<Void, Never>?

    init(ready: ActivityMapAPI.SyncChangesPage, gated: ActivityMapAPI.SyncChangesPage) {
        self.ready = ready
        self.gated = gated
    }

    func waitForHold() async {
        if holding { return }
        await withCheckedContinuation { requested = $0 }
    }

    func release() {
        response?.resume(returning: gated)
        response = nil
    }

    func bootstrap(resource: ActivityMapAPI.SyncResource, cursor: String?) throws -> ActivityMapAPI.SyncBootstrapPage {
        throw ScriptedSyncSource.ScriptError.unexpectedRequest
    }

    func changes(cursor: String) async -> ActivityMapAPI.SyncChangesPage {
        calls += 1
        if calls == 1 { return ready }
        return await withCheckedContinuation { continuation in
            response = continuation
            holding = true
            requested?.resume()
            requested = nil
        }
    }
}

/// Holds the stored-summary request, then rejects its bearer token.
actor SummaryRejectionProbe: StoredSummarySource {
    typealias Response = APIClient.Response<ActivityMapAPI.ActivityCompactStreamSummaries>
    let error: APIClient.RequestError
    private var response: CheckedContinuation<Response, Error>?
    private var requested: CheckedContinuation<Void, Never>?

    init(error: APIClient.RequestError) { self.error = error }

    func storedSummaryBatch(activityIDs: [String]) async throws -> Response {
        try await withCheckedThrowingContinuation { continuation in
            response = continuation
            requested?.resume()
            requested = nil
        }
    }

    func waitForRequest() async {
        if response != nil { return }
        await withCheckedContinuation { requested = $0 }
    }

    func reject() {
        response?.resume(throwing: error)
        response = nil
    }
}

actor SummaryFetchGate {
    private var response: CheckedContinuation<Int, Never>?
    private var requested: CheckedContinuation<Void, Never>?
    private(set) var calls = 0
    func fetch() async -> Int {
        calls += 1
        return await withCheckedContinuation { response = $0; requested?.resume(); requested = nil }
    }
    func waitForRequest() async {
        if calls > 0 { return }
        await withCheckedContinuation { requested = $0 }
    }
    func release() { response?.resume(returning: 1); response = nil }
}

actor GatedInitialActivitiesSource: SyncPageSource {
    let firstPage: ActivityMapAPI.SyncBootstrapPage
    let remaining: ScriptedSyncSource
    private var response: CheckedContinuation<ActivityMapAPI.SyncBootstrapPage, Never>?
    private var requested: CheckedContinuation<Void, Never>?
    private var started = false

    init(firstPage: ActivityMapAPI.SyncBootstrapPage, remaining: ScriptedSyncSource) {
        self.firstPage = firstPage
        self.remaining = remaining
    }
    func waitForRequest() async {
        if started { return }
        await withCheckedContinuation { requested = $0 }
    }
    func release() { response?.resume(returning: firstPage); response = nil }
    func bootstrap(resource: ActivityMapAPI.SyncResource, cursor: String?) async throws -> ActivityMapAPI.SyncBootstrapPage {
        if started { return try await remaining.bootstrap(resource: resource, cursor: cursor) }
        return await withCheckedContinuation {
            response = $0
            started = true
            requested?.resume(); requested = nil
        }
    }
    func changes(cursor: String) async throws -> ActivityMapAPI.SyncChangesPage {
        try await remaining.changes(cursor: cursor)
    }
}
