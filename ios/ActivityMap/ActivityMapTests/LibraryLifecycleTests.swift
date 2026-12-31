import Foundation
import Testing
@testable import ActivityMap

/// The authentication side of the lifecycle: `restoreSession` can change what
/// the next `syncSession` reads, as the server's answer would.
@MainActor
private final class FakeSessionProvider: LibrarySessionProvider {
    var syncSession: SyncSession?
    var onRestore: () -> Void = {}
    private(set) var restores = 0
    private(set) var invalidated: [String] = []

    init(_ session: SyncSession? = SyncFixtures.session()) { syncSession = session }

    func restoreSession() async {
        restores += 1
        onRestore()
    }

    func invalidateSession(token: String) {
        invalidated.append(token)
        if syncSession?.token == token { syncSession = nil }
    }
}

/// Holds the poll between ticks, and ends it on cancellation like `Task.sleep`.
@MainActor
private final class PollClock {
    private(set) var sleeps: [Duration] = []
    private var sleeper: AsyncStream<Void>.Continuation?
    var isSleeping: Bool { sleeper != nil }

    func sleep(_ duration: Duration) async throws {
        sleeps.append(duration)
        let (ticks, continuation) = AsyncStream<Void>.makeStream()
        sleeper = continuation
        defer { sleeper = nil }
        // The stream also ends, without a tick, when the task is cancelled.
        for await _ in ticks { return }
        throw CancellationError()
    }

    func tick() {
        sleeper?.yield()
        sleeper = nil
    }
}

/// A library that stays unchanged after its bootstrap. `passes` counts the
/// delta requests, one for each sync pass.
private actor LibrarySource: SyncPageSource {
    private let activities: ActivityMapAPI.SyncBootstrapPage
    private let photos: ActivityMapAPI.SyncBootstrapPage
    private let unchanged: ActivityMapAPI.SyncChangesPage
    private var failures: [APIClient.RequestError] = []
    private(set) var passes = 0

    init(activities: ActivityMapAPI.SyncBootstrapPage, photos: ActivityMapAPI.SyncBootstrapPage,
         unchanged: ActivityMapAPI.SyncChangesPage) {
        self.activities = activities
        self.photos = photos
        self.unchanged = unchanged
    }

    func failNext(_ error: APIClient.RequestError) { failures.append(error) }

    func bootstrap(resource: ActivityMapAPI.SyncResource, cursor: String?) -> ActivityMapAPI.SyncBootstrapPage {
        resource == .activities ? activities : photos
    }

    func changes(cursor: String) throws -> ActivityMapAPI.SyncChangesPage {
        passes += 1
        if !failures.isEmpty { throw failures.removeFirst() }
        return unchanged
    }
}

@MainActor
private final class NativeConnectionSpy: NativeLibraryConnection {
    let pages: any SyncPageSource
    private var events: AsyncThrowingStream<Void, Error>.Continuation?
    private(set) var closed = false

    init(_ pages: any SyncPageSource) { self.pages = pages }

    func updates() -> AsyncThrowingStream<Void, Error> {
        let stream = AsyncThrowingStream<Void, Error>.makeStream()
        events = stream.continuation
        return stream.stream
    }

    func close() {
        closed = true
        events?.finish()
    }
}

@MainActor
private struct Harness {
    let storage: LocalStore
    let store: ActivityStore
    let provider: FakeSessionProvider
    let pollClock: PollClock
    let connection: NativeConnectionSpy?
    let source: LibrarySource
    let lifecycle: LibraryLifecycle
    private let built: Built

    final class Built { var count = 0 }
    var controllersBuilt: Int { built.count }

    init(items: [ActivityMapAPI.Activity]? = nil,
         session: SyncSession? = SyncFixtures.session(),
         native: Bool = false,
         fetchInitialSummaries: ((SyncSession) async throws -> Int)? = nil) throws {
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let store = ActivityStore()
        let provider = FakeSessionProvider(session)
        let clock = PollClock()
        let source = LibrarySource(activities: SyncFixtures.activities(try items ?? [Fixtures.activity()]),
                                   photos: SyncFixtures.photos(),
                                   unchanged: SyncFixtures.changes(next: "snapshot"))
        let built = Built()
        let connection = native ? NativeConnectionSpy(source) : nil
        self.storage = storage
        self.store = store
        self.provider = provider
        self.source = source
        self.built = built
        self.connection = connection
        lifecycle = LibraryLifecycle(
            activities: store, session: provider,
            makeSync: { activities, invalidate in
                built.count += 1
                return SyncController(activities: activities, source: { _ in source },
                                      nativeFactory: connection.map { connection in { _ in connection } },
                                      fetchInitialSummaries: fetchInitialSummaries, invalidate: invalidate)
            },
            sleep: { try await clock.sleep($0) })
        self.pollClock = clock
    }

    var sync: SyncController { lifecycle.sync! }

    /// Starts an active scene and waits until it is sleeping between polls.
    func activate() async throws -> Task<Void, Never> {
        let task = Task { await lifecycle.run(sceneActive: true) }
        try await eventually { pollClock.isSleeping }
        return task
    }

    func poll() async throws {
        let sleeps = pollClock.sleeps.count
        pollClock.tick()
        try await eventually { pollClock.sleeps.count == sleeps + 1 && pollClock.isSleeping }
    }

    func stop() async {
        await lifecycle.sync?.pauseAndWait()
        await lifecycle.sync?.summarySync.stopAndWait()
    }
}

@MainActor
private func eventually(_ condition: () async -> Bool, sourceLocation: SourceLocation = #_sourceLocation) async throws {
    let deadline = ContinuousClock.now + .seconds(5)
    while !(await condition()), ContinuousClock.now < deadline {
        try await Task.sleep(for: .milliseconds(5))
    }
    try #require(await condition(), sourceLocation: sourceLocation)
}

@MainActor
struct LibraryLifecycleTests {
    // MARK: Launch

    @Test func shellWithoutStorageStaysOffline() async throws {
        let harness = try Harness()
        await harness.lifecycle.start(storage: nil)
        await harness.lifecycle.refresh()
        harness.lifecycle.sessionDidChange(harness.provider.syncSession)
        #expect(harness.lifecycle.sync == nil && harness.controllersBuilt == 0)
        #expect(harness.provider.restores == 0)
    }

    @Test func appearingSyncsAndAppearingAgainKeepsTheController() async throws {
        let harness = try Harness()
        await harness.lifecycle.start(storage: harness.storage)
        let first = harness.sync
        #expect(first.status == .ready && harness.store.activities.count == 1)
        #expect(harness.provider.restores == 1)
        await harness.lifecycle.start(storage: harness.storage)
        #expect(harness.lifecycle.sync === first && harness.controllersBuilt == 1)
        #expect(harness.provider.restores == 2)
        await harness.stop()
    }

    // MARK: Scene phase

    @Test func becomingActiveRefreshesAndThenPollsEveryMinute() async throws {
        let harness = try Harness()
        await harness.lifecycle.start(storage: harness.storage)
        let passes = await harness.source.passes
        let scene = try await harness.activate()
        #expect(harness.provider.restores == 2)
        #expect(await harness.source.passes == passes + 1)
        try await harness.poll()
        try await harness.poll()
        #expect(harness.provider.restores == 4)
        #expect(await harness.source.passes == passes + 3)
        #expect(harness.pollClock.sleeps == Array(repeating: .seconds(60), count: 3))
        scene.cancel()
        await scene.value
        await harness.stop()
    }

    @Test func sceneActiveBeforeTheShellAppearedLeavesTheFirstRefreshToStart() async throws {
        let harness = try Harness()
        let scene = try await harness.activate()
        #expect(harness.provider.restores == 0 && harness.lifecycle.sync == nil)
        await harness.lifecycle.start(storage: harness.storage)
        #expect(harness.provider.restores == 1)
        try await harness.poll()
        #expect(harness.provider.restores == 2)
        scene.cancel()
        await scene.value
        await harness.stop()
    }

    @Test func cancellingTheSceneStopsPolling() async throws {
        let harness = try Harness()
        await harness.lifecycle.start(storage: harness.storage)
        let scene = try await harness.activate()
        let restores = harness.provider.restores
        scene.cancel()
        await scene.value
        #expect(!harness.pollClock.isSleeping)
        #expect(harness.provider.restores == restores && harness.pollClock.sleeps.count == 1)
        await harness.stop()
    }

    @Test func backgroundCancellationDuringVerificationKeepsTheLibraryAndForegroundVerifiesOnce() async throws {
        let session = SyncFixtures.session()
        let credentials = MemoryAuthSessions(token: session.token, identity: session.user)
        let gate = VerificationGate(session.user)
        let auth = AuthController(
            persistence: credentials.persistence,
            verifySession: { _ in try await gate.verify() })
        await auth.restoreSession()
        #expect(auth.status == .signedIn(session.user))

        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let store = ActivityStore()
        let source = LibrarySource(activities: SyncFixtures.activities([try Fixtures.activity()]),
                                   photos: SyncFixtures.photos(),
                                   unchanged: SyncFixtures.changes(next: "snapshot"))
        let clock = PollClock()
        let lifecycle = LibraryLifecycle(
            activities: store, session: auth,
            makeSync: { activities, invalidate in
                SyncController(activities: activities, source: { _ in source }, invalidate: invalidate)
            },
            sleep: { try await clock.sleep($0) })
        await lifecycle.start(storage: storage)
        #expect(lifecycle.sync?.status == .ready && store.activities.count == 1)

        let scene = Task { await lifecycle.run(sceneActive: true) }
        try await eventually { clock.isSleeping }
        let passes = await source.passes

        // The next poll suspends inside `/me`; the scene then leaves the
        // foreground and cancels that verification.
        await gate.setHold(true)
        clock.tick()
        await gate.waitForRequest()
        #expect(auth.isRestoringSession)
        let verifications = await gate.requests
        scene.cancel()
        await lifecycle.run(sceneActive: false)

        // The foreground starts a fresh check while the cancelled request is
        // still held, so it does not depend on that transport unwinding.
        await gate.setHold(false)
        let foreground = Task { await lifecycle.run(sceneActive: true) }
        try await eventually { clock.isSleeping }
        #expect(await gate.requests == verifications + 1)
        #expect(await gate.isHoldingResponse)
        #expect(auth.status == .signedIn(session.user))
        #expect(lifecycle.sync?.status == .ready)
        #expect(store.activities.count == 1)
        #expect(await source.passes == passes + 1)

        // The old answer now arrives late and must not replace the account or
        // restart another library pass.
        await gate.succeed(SyncFixtures.session(id: "bob").user)
        await scene.value
        #expect(auth.status == .signedIn(session.user))
        #expect(auth.currentUser == session.user)
        #expect(lifecycle.sync?.status == .ready)
        #expect(await source.passes == passes + 1)

        // The single foreground loop verifies again on its next poll.
        clock.tick()
        try await eventually {
            let requests = await gate.requests
            return clock.isSleeping && requests == verifications + 2
        }
        #expect(await gate.requests == verifications + 2)

        foreground.cancel()
        await foreground.value
        await lifecycle.sync?.pauseAndWait()
        await lifecycle.sync?.summarySync.stopAndWait()
    }

    @Test func leavingTheForegroundClosesTheConnectionAndReturningResumes() async throws {
        let harness = try Harness(native: true)
        await harness.lifecycle.start(storage: harness.storage)
        #expect(harness.sync.usesNativeSync)
        await harness.lifecycle.run(sceneActive: false)
        #expect(harness.connection?.closed == true && !harness.sync.usesNativeSync)
        // An inactive scene neither polls nor verifies.
        #expect(harness.pollClock.sleeps.isEmpty && harness.provider.restores == 1)
        let passes = await harness.source.passes
        let scene = try await harness.activate()
        #expect(harness.sync.status == .ready && harness.sync.usesNativeSync)
        #expect(await harness.source.passes == passes + 1)
        scene.cancel()
        await scene.value
        await harness.stop()
    }

    @Test func pollingAHealthyNativeConnectionOnlyRechecksTheSession() async throws {
        let harness = try Harness(native: true)
        await harness.lifecycle.start(storage: harness.storage)
        let scene = try await harness.activate()
        let passes = await harness.source.passes
        let restores = harness.provider.restores
        try await harness.poll()
        #expect(harness.provider.restores == restores + 1)
        #expect(await harness.source.passes == passes)
        // A failed pass leaves the connection unhealthy, so the poll retries it.
        await harness.source.failNext(.transport("Offline"))
        await harness.lifecycle.refresh()
        #expect(harness.sync.status == .offline)
        try await harness.poll()
        #expect(harness.sync.status == .ready)
        #expect(await harness.source.passes == passes + 2)
        scene.cancel()
        await scene.value
        await harness.stop()
    }

    @Test func losingTheConnectionShowsOfflineAndRegainingItSyncs() async throws {
        let harness = try Harness()
        await harness.lifecycle.networkDidChange(available: false)
        await harness.lifecycle.start(storage: harness.storage)
        // Reported before the controller existed, so it must still arrive.
        #expect(!harness.sync.networkAvailable && !harness.sync.canSyncNow)
        await harness.lifecycle.networkDidChange(available: true)
        #expect(harness.sync.canSyncNow && !harness.sync.isBrowsingOffline)
        let scene = try await harness.activate()
        let passes = await harness.source.passes
        await harness.lifecycle.networkDidChange(available: false)
        // The last sync succeeded, but the library can no longer be current.
        #expect(harness.sync.status == .ready && harness.sync.isBrowsingOffline)
        #expect(await harness.source.passes == passes)
        await harness.lifecycle.networkDidChange(available: true)
        #expect(harness.sync.status == .ready && !harness.sync.isBrowsingOffline)
        #expect(await harness.source.passes == passes + 1)
        scene.cancel()
        await scene.value
        // In the background, a returning connection waits for the next activation.
        await harness.lifecycle.run(sceneActive: false)
        await harness.lifecycle.networkDidChange(available: false)
        await harness.lifecycle.networkDidChange(available: true)
        #expect(await harness.source.passes == passes + 1)
        await harness.stop()
    }

    @Test func serverWaitSuspendsSessionChecksAndRequests() async throws {
        let harness = try Harness()
        await harness.lifecycle.start(storage: harness.storage)
        await harness.source.failNext(.server(code: "unavailable", message: "Wait", status: 503,
                                              requestID: "r", retryable: true, retryAfter: 600))
        await harness.lifecycle.refresh()
        let retry = try #require(harness.sync.retryNotBefore)
        #expect(harness.sync.status == .retryAfter(retry))
        let passes = await harness.source.passes
        let restores = harness.provider.restores
        await harness.lifecycle.refresh()
        let scene = try await harness.activate()
        try await harness.poll()
        #expect(harness.provider.restores == restores)
        #expect(await harness.source.passes == passes)
        #expect(harness.sync.status == .retryAfter(retry))
        scene.cancel()
        await scene.value
        await harness.stop()
    }

    // MARK: Account transitions

    @Test func sessionChangesReplaceAndThenClearTheLibrary() async throws {
        let harness = try Harness()
        await harness.lifecycle.start(storage: harness.storage)
        let bob = SyncFixtures.session(id: "bob")
        harness.provider.syncSession = bob
        harness.lifecycle.sessionDidChange(bob)
        #expect(harness.store.activities.isEmpty)
        await harness.lifecycle.refresh()
        #expect(harness.sync.session == bob && harness.sync.status == .ready)
        #expect(try await harness.storage.snapshot(scope: Fixtures.scope).activities.isEmpty)
        #expect(try await harness.storage.snapshot(scope: bob.scope).activities.count == 1)

        harness.provider.syncSession = nil
        harness.lifecycle.sessionDidChange(nil)
        #expect(harness.store.activities.isEmpty && harness.sync.status == .signedOut)
        await harness.lifecycle.refresh()
        #expect(try await harness.storage.snapshot(scope: bob.scope).activities.isEmpty)
        await harness.stop()
    }

    @Test func refreshAppliesWhatVerificationReturns() async throws {
        let harness = try Harness()
        await harness.lifecycle.start(storage: harness.storage)
        let provider = harness.provider
        provider.onRestore = { provider.syncSession = SyncFixtures.session(connected: false) }
        await harness.lifecycle.refresh()
        #expect(harness.sync.status == .disconnected && harness.store.activities.isEmpty)
        #expect(try await harness.storage.snapshot(scope: Fixtures.scope).activities.isEmpty)
        await harness.stop()
    }

    @Test func rejectedCredentialInvalidatesTheSessionAndStaysExpired() async throws {
        let harness = try Harness()
        await harness.lifecycle.start(storage: harness.storage)
        await harness.source.failNext(.server(code: "not_authenticated", message: "Expired", status: 401,
                                              requestID: "r", retryable: false))
        await harness.lifecycle.refresh()
        #expect(harness.provider.invalidated == ["test-token-alice"])
        // The view then reports the cleared session.
        harness.lifecycle.sessionDidChange(harness.provider.syncSession)
        await harness.lifecycle.refresh()
        #expect(harness.sync.status == .expired && harness.store.activities.isEmpty)
        await harness.stop()
    }

    // MARK: First-summary alert

    @Test func firstSummaryCountIsShownOnlyWhileItsLibraryIsReady() async throws {
        let harness = try Harness(items: [], fetchInitialSummaries: { _ in 3 })
        #expect(!harness.lifecycle.isFirstSummaryAlertPresented)
        await harness.lifecycle.start(storage: harness.storage)
        #expect(harness.lifecycle.isFirstSummaryAlertPresented)
        #expect(harness.lifecycle.firstSummaryAlert == .ready(count: 3))

        await harness.source.failNext(.transport("Offline"))
        await harness.lifecycle.refresh()
        #expect(harness.sync.status == .offline && !harness.lifecycle.isFirstSummaryAlertPresented)
        await harness.lifecycle.refresh()
        #expect(harness.lifecycle.isFirstSummaryAlertPresented)

        harness.lifecycle.dismissFirstSummaryAlert()
        #expect(!harness.lifecycle.isFirstSummaryAlertPresented)
        await harness.lifecycle.refresh()
        #expect(!harness.lifecycle.isFirstSummaryAlertPresented)
        await harness.stop()
    }

    @Test func emptyFirstImportHasItsOwnAlert() async throws {
        let harness = try Harness(items: [], fetchInitialSummaries: { _ in 0 })
        await harness.lifecycle.start(storage: harness.storage)
        #expect(harness.lifecycle.isFirstSummaryAlertPresented)
        #expect(harness.lifecycle.firstSummaryAlert == .empty)
        await harness.stop()
    }

    @Test func failedFirstImportOffersARetryThatEndsInTheCount() async throws {
        var attempts = 0
        let harness = try Harness(items: [], fetchInitialSummaries: { _ in
            attempts += 1
            if attempts == 1 { throw APIClient.RequestError.transport("The connection was lost.") }
            return 2
        })
        await harness.lifecycle.start(storage: harness.storage)
        #expect(harness.lifecycle.isFirstSummaryAlertPresented)
        guard case .failed(let message, let canRetry) = harness.lifecycle.firstSummaryAlert else {
            Issue.record("Expected the failure alert")
            return
        }
        #expect(message.string() == "Network error: The connection was lost." && canRetry)

        let retry = harness.lifecycle.retryFirstSummary()
        // The failure is gone before the retry runs.
        #expect(!harness.lifecycle.isFirstSummaryAlertPresented)
        await retry.value
        #expect(attempts == 2 && harness.lifecycle.firstSummaryAlert == .ready(count: 2))
        #expect(harness.lifecycle.isFirstSummaryAlertPresented)
        await harness.stop()
    }

    @Test func finalFirstImportFailureCanOnlyBeClosed() async throws {
        let harness = try Harness(items: [], fetchInitialSummaries: { _ in
            throw APIClient.RequestError.server(code: "strava_not_connected", message: "Unavailable.",
                                                status: 409, requestID: "r", retryable: false)
        })
        await harness.lifecycle.start(storage: harness.storage)
        guard case .failed(_, let canRetry) = harness.lifecycle.firstSummaryAlert else {
            Issue.record("Expected the failure alert")
            return
        }
        #expect(harness.lifecycle.isFirstSummaryAlertPresented && !canRetry)
        harness.lifecycle.dismissFirstSummaryAlert()
        #expect(!harness.lifecycle.isFirstSummaryAlertPresented)
        await harness.stop()
    }
}
