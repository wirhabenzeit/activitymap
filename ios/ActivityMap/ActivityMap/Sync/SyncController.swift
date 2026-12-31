import Foundation
import Observation
import OSLog

nonisolated struct SyncSession: Equatable, Sendable {
    let user: ActivityMapAPI.CurrentUser
    let token: String
    let deployment: URL
    let verified: Bool

    var scope: StoreScope { StoreScope(deployment: deployment, userID: user.id) }
}

@MainActor
@Observable
final class SyncController: StreamSummarySessionRejectionHandling {
    private static let syncLog = Logger(subsystem: "cc.activitymap", category: "Sync")
    enum Status: Equatable {
        case signedOut, syncing, ready, offline, expired, disconnected, paused
        case failed(String)
        case rateLimited(Date)
        case retryAfter(Date)

        var title: String {
            switch self {
            case .signedOut: "Connect Strava to see your activities"
            case .syncing: "Syncing activities…"
            case .ready: "Activity sync complete"
            case .offline: "Offline · reconnect to sync"
            case .expired: "Sign-in expired · connect with Strava again to sync"
            case .disconnected: "Strava is not connected"
            case .paused: "Activity sync paused"
            case .failed: "Couldn’t sync activities"
            case .rateLimited: "Sync paused · try again later"
            case .retryAfter: "Server unavailable · try again later"
            }
        }
    }

    let summaries: StreamSummaryLoader
    let places: ActivityPlacesLoader
    let summarySync: StreamSummarySync
    let editing = ActivityEditingService()
    let sharing = ActivitySharingService()
    let merging = ActivityMergeService()
    let placeOverrides = PlaceOverridesService()
    private(set) var editingInProgress = false
    let activities: ActivityStore
    private(set) var status: Status = .signedOut
    private(set) var checkpoint: SyncCheckpoint?
    private(set) var photos: [Photo] = []
    private(set) var session: SyncSession?
    var firstSummaryCount: Int?
    private(set) var firstSummaryMessage: PresentationText?
    var firstSummaryError: String? {
        get { firstSummaryMessage?.string() }
        set { firstSummaryMessage = newValue.map(PresentationText.verbatim) }
    }
    private(set) var firstSummaryRetryable = true
    private var pendingFirstSummaryCount: Int?
    private var fetchedInitialSummaries = false
    private var importingInitialSummaries = false
    private let fetchInitialSummaries: ((SyncSession) async throws -> Int)?
    private var storage: LocalStore?
    private var work: Task<Void, Never>?
    private var generation = 0
    @ObservationIgnored private var native: (any NativeLibraryConnection)?
    @ObservationIgnored private var nativeMonitor: Task<Void, Never>?
    @ObservationIgnored private var nativeMonitorID: UUID?
    private var nativeAttempted = false
    private var nativeDirty = false
    @ObservationIgnored private var pendingFollowUpRefresh = false
    @ObservationIgnored private var followUpTask: Task<Void, Never>?
    @ObservationIgnored private var editWaiters: [UUID: CheckedContinuation<Void, Never>] = [:]
    private let nativeFactory: ((SyncSession) async throws -> (any NativeLibraryConnection)?)?
    var usesNativeSync: Bool { native != nil }
    private var retryAt: Date?
    private var retryIsRateLimit = true
    // Checkpoint timestamps/cursors can advance without any visible data change.
    // Retain one detached snapshot so an unchanged poll does not invalidate
    // Stats, route sources, selection caches or loaded photo images.
    @ObservationIgnored private var publishedActivities: [ActivityMapAPI.Activity]?
    @ObservationIgnored private var publishedActivityRevision: Int?
    @ObservationIgnored private var publishedStoreRevision: Int?
    @ObservationIgnored private var publishedPhotos: [ActivityMapAPI.Photo]?
    @ObservationIgnored private var photoCacheConfigured = false

    var hasCompletedCache: Bool { checkpoint?.bootstrapComplete == true && checkpoint?.lastSyncAt != nil }
    var isLoadingInitialActivities: Bool {
        importingInitialSummaries && status == .syncing && activities.activities.isEmpty
    }
    var lastSyncAt: Date? { checkpoint?.lastSyncAt }
    var lastReconciliationAt: Date? { checkpoint?.freshness?.lastSummaryReconciledAt }
    var retryNotBefore: Date? { retryAt }
    var canRefresh: Bool {
        guard let session, session.user.stravaConnected,
              session.user.authentication.sessionExpiresAt > now(), status != .syncing else { return false }
        return retryAt.map { $0 <= now() } ?? true
    }
    /// Whether the device has a network connection. A failed request alone does
    /// not clear it: the server may be back, and a retry must stay possible.
    var networkAvailable = true
    var canSyncNow: Bool { networkAvailable && canRefresh }
    /// Offline with a completed library to browse. Without one, the views
    /// themselves explain that nothing can be loaded.
    var isBrowsingOffline: Bool {
        session != nil && hasCompletedCache && (!networkAvailable || status == .offline)
    }
    private var deferredStatus: Status {
        let date = retryAt ?? now()
        return retryIsRateLimit ? .rateLimited(date) : .retryAfter(date)
    }
    private var needsCleanup = false
    private let now: () -> Date
    private let source: (SyncSession) -> any SyncPageSource
    private let invalidate: (String) -> Void
    private let refreshSource: (SyncSession) -> any ActivityRefreshSource
    private let editSource: (SyncSession) -> any ActivityEditSource
    /// Public base-map tiles are not scoped to an account, so ordinary
    /// sign-out keeps them for offline use. Only a confirmed account deletion
    /// clears them.
    private let clearBasemapCache: () async -> Bool

    init(
        activities: ActivityStore,
        now: @escaping () -> Date = Date.init,
        source: @escaping (SyncSession) -> any SyncPageSource = { SyncAPI(baseURL: $0.deployment, token: $0.token) },
        nativeFactory: ((SyncSession) async throws -> (any NativeLibraryConnection)?)? = nil,
        summarySource: @escaping (SyncSession) -> any CompactSummarySource = {
            StreamsAPI(baseURL: $0.deployment, token: $0.token)
        },
        storedSummarySource: @escaping (SyncSession) -> any StoredSummarySource = {
            StreamsAPI(baseURL: $0.deployment, token: $0.token)
        },
        fetchInitialSummaries: ((SyncSession) async throws -> Int)? = nil,
        refreshSource: @escaping (SyncSession) -> any ActivityRefreshSource = {
            ActivityEditsAPI(baseURL: $0.deployment, token: $0.token)
        },
        editSource: @escaping (SyncSession) -> any ActivityEditSource = {
            ActivityEditsAPI(baseURL: $0.deployment, token: $0.token)
        },
        invalidate: @escaping (String) -> Void,
        clearBasemapCache: @escaping () async -> Bool = { await MapTileCache.clearAmbientCache() }
    ) {
        self.summaries = StreamSummaryLoader(source: summarySource, invalidate: invalidate)
        self.places = ActivityPlacesLoader()
        activities.activityPlaces = self.places
        self.summarySync = StreamSummarySync(now: now, source: storedSummarySource, invalidate: invalidate)
        activities.streamSummaries = self.summaries
        self.activities = activities
        self.now = now
        self.source = source
        self.nativeFactory = nativeFactory
        self.fetchInitialSummaries = fetchInitialSummaries
        self.invalidate = invalidate
        self.editSource = editSource
        self.refreshSource = refreshSource
        self.clearBasemapCache = clearBasemapCache
        editing.coordinator = self
        activities.activityEditing = editing
        sharing.session = { [weak self] in self?.session }
        merging.session = { [weak self] in self?.session }
        placeOverrides.source = ConvexPlaceOverridesSource(
            activeConnection: { [weak self] in self?.native as? ConvexSyncConnection },
            sessionProvider: { [weak self] in self?.session }
        )
        placeOverrides.isAvailable = { [weak self] in
            guard let self, let session = self.session else { return false }
            return session.user.stravaConnected && session.user.authentication.sessionExpiresAt > self.now()
        }
        placeOverrides.onMutate = { [weak self] in
            guard let self, !self.usesNativeSync else { return }
            self.scheduleRefresh()
        }
        merging.obstacle = { [weak editing] in
            guard let editing else { return .connection }
            if editing.editPermissionDenied { return .permission }
            return editing.unavailableReason == nil ? nil : .connection
        }
        summarySync.sessionRejectionHandler = self
    }

    /// Cancellation and a generation check protect both disk and visible state.
    /// New work waits for its predecessor before removing the old account's data.
    func setSession(_ next: SyncSession?, storage: LocalStore) {
        guard self.storage == nil || session != next || (needsCleanup && work == nil) else { return }
        let sameCredential = session?.token == next?.token && session?.scope == next?.scope
        let expiredSignIn = status == .expired && next == nil
        self.storage = storage
        session = next
        activities.mapContext.allowsSkitourenguru = next?.user.features?.skitourenguru == true
        summarySync.configure(next)
        generation += 1
        followUpTask?.cancel()
        followUpTask = nil
        pendingFollowUpRefresh = false
        editingInProgress = false
        resumeEditWaiters()
        let current = generation
        let previous = work
        previous?.cancel()
        let keepConnection = sameCredential && next.map {
            $0.verified && $0.user.stravaConnected && $0.user.authentication.sessionExpiresAt > now()
        } == true
        if keepConnection {
            nativeMonitor?.cancel()
            nativeMonitor = nil
            nativeMonitorID = nil
        } else { stopNative() }
        // Verification and profile metadata may change during normal refresh.
        // Keep browsing state for the same usable credential; actual scope,
        // expiry and connection transitions still clear it immediately.
        let retainsVisibleState = sameCredential && next.map {
            $0.user.stravaConnected && $0.user.authentication.sessionExpiresAt > now()
        } == true
        if !retainsVisibleState {
            editing.clearRefreshModels()
            let scope = next.flatMap { $0.user.stravaConnected && $0.user.authentication.sessionExpiresAt > now() ? $0.scope : nil }
            // Every launch and sign-in passes here before the cache loads.
            // The account being loaded keeps its downloaded photos, so they
            // are still there offline; any other account's are removed.
            clearVisible(keepingPhotosFor: scope)
            activities.restoreBrowsingScope(scope)
        }
        if !sameCredential { retryAt = nil }
        status = next.map { session in
            if !session.user.stravaConnected { return .disconnected }
            if session.user.authentication.sessionExpiresAt <= now() { return .expired }
            return .syncing
        } ?? (expiredSignIn ? .expired : .signedOut)
        needsCleanup = true
        work = Task {
            defer { if current == generation { work = nil } }
            await previous?.value
            guard current == generation, !Task.isCancelled else { return }
            do {
                let active = next.flatMap { $0.user.authentication.sessionExpiresAt > now() && $0.user.stravaConnected ? $0 : nil }
                try await storage.clearExcept(scope: active?.scope)
                guard current == generation, !Task.isCancelled else { return }
                needsCleanup = false
                await summaries.configure(active, storage: storage)
                await places.configure(active, storage: storage)
                guard current == generation, !Task.isCancelled else { return }
                if let active {
                    await perform(active, storage: storage, generation: current)
                } else if let next {
                    status = next.user.stravaConnected ? .expired : .disconnected
                } else {
                    status = expiredSignIn ? .expired : .signedOut
                }
            } catch {
                if current == generation { status = .failed(String(describing: error)) }
            }
        }
    }

    func refresh() async {
        guard !Task.isCancelled else { return }
        // An edit waits for the existing reader, then owns the write interval.
        // The next normal sync catches up from the unchanged cursor afterwards.
        guard !editingInProgress else { return }
        if let pending = work {
            await pending.value
            if pending.isCancelled { await refresh() }
            return
        }
        guard let storage else { return }
        if needsCleanup {
            setSession(session, storage: storage)
            await work?.value
            return
        }
        guard let session else { return }
        let authorized = session.user.stravaConnected && session.user.authentication.sessionExpiresAt > now()
        if authorized, let retryAt, retryAt > now() { status = deferredStatus; return }
        let current = generation
        work = Task {
            defer { if current == generation { work = nil } }
            await perform(session, storage: storage, generation: current)
        }
        await work?.value
    }

    /// Runs a background sync pass without blocking the caller. If a sync is
    /// already in progress, waits for it and then runs one fresh pass so edits
    /// committed after the in-flight pass started are not missed.
    func scheduleRefresh() {
        pendingFollowUpRefresh = true
        guard followUpTask == nil else { return }
        let current = generation
        followUpTask = Task { [weak self] in
            defer {
                if let self, current == self.generation { self.followUpTask = nil }
            }
            while let self, self.pendingFollowUpRefresh, current == self.generation, !Task.isCancelled {
                self.pendingFollowUpRefresh = false
                if let pending = self.work {
                    await pending.value
                    guard current == self.generation, !Task.isCancelled else { return }
                }
                await self.waitForEdit()
                guard current == self.generation, !Task.isCancelled else { return }
                await self.refresh()
                if self.status != .ready || self.retryAt != nil || self.usesNativeSync { break }
            }
        }
    }

    func pause() {
        followUpTask?.cancel()
        followUpTask = nil
        pendingFollowUpRefresh = false
        work?.cancel()
        stopNative()
        summarySync.pause()
        summaries.pause()
        if status == .syncing { status = .paused }
    }

    func pauseAndWait() async {
        let connection = native
        pause()
        await connection?.closeAndWait()
    }

    func updateActivity(activityID: Int, fields: ActivityMapAPI.UpdateActivityRequest) async throws {
        _ = try await changeActivity(activityID: activityID, fields: fields)
    }

    func refreshActivity(activityID: Int) async throws -> ActivityMapAPI.ActivityRefreshResult {
        guard let result = try await changeActivity(activityID: activityID, fields: nil) else {
            throw ActivityEditingError.reconciliation
        }
        return result
    }

    /// Edits and deliberate refreshes share the same sync fence and mutation lock.
    private func changeActivity(activityID: Int, fields: ActivityMapAPI.UpdateActivityRequest?) async throws -> ActivityMapAPI.ActivityRefreshResult? {
        let unavailable = { fields == nil ? self.editing.refreshUnavailableReason() : self.editing.unavailableReason }
        if let reason = unavailable() { throw ActivityEditingError.unavailable(reason) }
        guard !editingInProgress, let session, let storage else {
            throw ActivityEditingError.unavailable(String(localized: AppMessages.activityRefreshBusy()))
        }
        let current = generation
        editingInProgress = true
        defer {
            if current == generation {
                editingInProgress = false
                resumeEditWaiters()
            }
        }
        await work?.value
        try Task.checkCancellation()
        guard current == generation, self.session == session else { throw CancellationError() }
        if let reason = unavailable() { throw ActivityEditingError.unavailable(reason) }
        let id = String(activityID)
        guard try await storage.summaryActivityExists(activityID: id, scope: session.scope) else {
            throw ActivityEditingError.unavailable(String(localized: AppMessages.activityRefreshUnavailable()))
        }
        let fence = await storage.streamFence()
        guard current == generation else { throw CancellationError() }
        do {
            let result: ActivityMapAPI.ActivityRefreshResult?
            let updated: ActivityMapAPI.Activity
            if let fields {
                updated = try await editSource(session).update(activityID: id, fields: fields)
                result = nil
            } else {
                let refreshed = try await refreshSource(session).refresh(activityID: id)
                guard refreshed.photos.allSatisfy({ $0.activityID == id }),
                      Set(refreshed.photos.map(\.uniqueID)).count == refreshed.photos.count else {
                    throw ActivityEditingError.reconciliation
                }
                updated = refreshed.activity
                result = refreshed
            }
            try Task.checkCancellation()
            guard current == generation, self.session == session else { throw CancellationError() }
            guard updated.id == id else { throw ActivityEditingError.reconciliation }
            do {
                try await storage.commitActivityEdit(updated, scope: session.scope, fence: fence,
                    sessionExpiresAt: session.user.authentication.sessionExpiresAt, now: now(),
                    photos: result.flatMap { $0.photosStatus == .complete ? $0.photos : nil })
                try await loadCache(session, storage: storage, generation: current)
            } catch is CancellationError { throw CancellationError() }
            catch { throw ActivityEditingError.reconciliation }
            return result
        } catch {
            guard current == generation else { throw CancellationError() }
            if AuthController.isExplicitlyUnauthenticated(error) {
                clearVisible()
                status = .expired
                invalidate(session.token)
                try await storage.clear(scope: session.scope)
            }
            throw error
        }
    }

    /// A stored-summary request rejected the bearer token. Cancel and await any
    /// library pass for the same token before clearing its scope, so a page or
    /// completed checkpoint from that pass cannot be republished afterwards.
    /// A newer session is untouched.
    func summarySessionWasRejected(_ token: String) async {
        guard let session, session.token == token else {
            invalidate(token)
            return
        }
        status = .expired
        invalidate(token)
        guard let storage else {
            clearVisible()
            return
        }
        setSession(nil, storage: storage)
        await work?.value
    }

    func clearAfterAccountDeletion() async throws {
        guard let storage else { return }
        let deletedScope = session?.scope
        setSession(nil, storage: storage)
        if let deletedScope { activities.forgetBrowsingPreferences(scope: deletedScope) }
        await work?.value
        await summarySync.stopAndWait()
        // The public base-map cache is not scoped to the account, but it still
        // reveals which areas were viewed. Clear it only here, after the
        // server has confirmed the deletion. Its failure is best effort: the
        // account is already gone, so it must not undo or mask that result.
        _ = await clearBasemapCache()
        try await storage.clearExcept(scope: nil)
        try await activities.photoImages.configure(scope: nil, photos: [])
    }


    private func perform(_ session: SyncSession, storage: LocalStore, generation current: Int) async {
        // Consume the wakeup before cache reads or any other fallible step.
        // A new notification during this pass can schedule one further pass.
        nativeDirty = false
        var importing = pendingFirstSummaryCount != nil
        defer { if current == generation { importingInitialSummaries = false } }
        do {
            guard session.user.authentication.sessionExpiresAt > now(), session.user.stravaConnected else {
                clearVisible()
                try await storage.clear(scope: session.scope)
                if current == generation { status = session.user.stravaConnected ? .expired : .disconnected }
                return
            }
            try await loadCache(session, storage: storage, generation: current)
            guard current == generation, !Task.isCancelled else { return }
            guard session.verified else {
                status = .offline
                return
            }
            if let retryAt, retryAt > now() { status = deferredStatus; return }
            if importing { firstSummaryError = nil }
            importingInitialSummaries = importing
            status = .syncing
            try await syncLibrary(session, storage: storage, generation: current)
            guard current == generation, !Task.isCancelled else { return }
            try await loadCache(session, storage: storage, generation: current)
            if activities.activities.isEmpty, !fetchedInitialSummaries,
               session.user.stravaPermissions?.activities != ActivityMapAPI.StravaActivityAccess.none,
               let fetchInitialSummaries {
                importing = true
                // Only a completed server sync with no activities starts the
                // blocking first import. An empty phone cache is insufficient.
                importingInitialSummaries = true
                firstSummaryError = nil
                let count = try await fetchInitialSummaries(session)
                guard current == generation, !Task.isCancelled else { return }
                fetchedInitialSummaries = true
                pendingFirstSummaryCount = count
                try await syncLibrary(session, storage: storage, generation: current)
                guard current == generation, !Task.isCancelled else { return }
                try await loadCache(session, storage: storage, generation: current)
            }
            if current == generation {
                if let count = pendingFirstSummaryCount {
                    firstSummaryCount = count
                    pendingFirstSummaryCount = nil
                }
                firstSummaryError = nil
                retryAt = nil
                status = .ready
                summarySync.start(storage: storage)
                places.revalidateDemanded()
            }
        } catch {
            guard current == generation, !Task.isCancelled else { return }
            summarySync.pause()
            if AuthController.isExplicitlyUnauthenticated(error) {
                clearVisible()
                needsCleanup = true
                status = .expired
                invalidate(session.token)
                do { try await storage.clear(scope: session.scope) }
                catch {
                    if current == generation { status = .failed(String(describing: error)) }
                    return
                }
                guard current == generation else { return }
                needsCleanup = false
                status = .expired
                if importing { firstSummaryMessage = Self.summaryErrorMessage(error) }
                return
            }
            // Reload committed pages even on failure: already-applied tombstones
            // must not remain visible just because a subsequent request failed.
            do { try await loadCache(session, storage: storage, generation: current) }
            catch { if current == generation { clearVisible() } }
            guard current == generation else { return }
            let facts = APIClient.errorFacts(for: error)
            if case .rateLimited = error as? APIClient.RequestError, let delay = facts.retryAfter {
                retryAt = now().addingTimeInterval(delay)
                retryIsRateLimit = true
                status = deferredStatus
            } else if let delay = Self.serverRetryDelay(error) {
                retryAt = now().addingTimeInterval(delay)
                retryIsRateLimit = false
                status = deferredStatus
            } else if case .transport = error as? APIClient.RequestError {
                status = .offline
            } else {
                status = .failed(String(describing: error))
            }
            if importing {
                firstSummaryMessage = Self.summaryErrorMessage(error)
                firstSummaryRetryable = facts.serverRetryable ?? true
            }
        }
    }

    private func syncLibrary(_ session: SyncSession, storage: LocalStore, generation current: Int) async throws {
        let nativeCheckpoint = checkpoint?.changesCursor?.hasPrefix("ios-convex-") == true
            || checkpoint?.bootstrapCursor?.hasPrefix("ios-convex-") == true
        if !nativeAttempted, let nativeFactory {
            nativeAttempted = true
            do {
                let connection = try await nativeFactory(session)
                guard current == generation, !Task.isCancelled else {
                    connection?.close()
                    throw CancellationError()
                }
                native = connection
                if connection != nil { Self.syncLog.info("Library transport: native Convex") }
                // A nil result explicitly means this deployment does not offer native sync.
            } catch {
                try Task.checkCancellation()
                guard current == generation else { throw CancellationError() }
                nativeAttempted = error is NativeSyncCapabilityError
                if AuthController.isExplicitlyUnauthenticated(error) { throw error }
                if case .rateLimited = error as? APIClient.RequestError { throw error }
                if Self.serverRetryDelay(error) != nil { throw error }
                if !(error is NativeSyncCapabilityError) {
                    // A temporary outage must not migrate an existing native cache
                    // to HTTP and force another full download on reconnect.
                    if nativeCheckpoint { throw error }
                }
                Self.syncLog.notice("Native Convex unavailable; continuing HTTP sync")
            }
        }
        if let native {
            if nativeMonitor == nil { watchNative(native, generation: current) }
            // Errors preserve the native checkpoint and connection. The SDK can
            // reconnect; manual/periodic refresh resumes from the saved position.
            _ = try await SyncEngine(source: native.pages, store: storage, scope: session.scope).run()
            return
        }
        _ = try await SyncEngine(source: source(session), store: storage, scope: session.scope).run()
    }

    private func watchNative(_ connection: any NativeLibraryConnection, generation current: Int) {
        let monitorID = UUID()
        nativeMonitorID = monitorID
        nativeMonitor = Task { [weak self] in
            do {
                for try await _ in connection.updates() {
                    guard let self, current == generation, !Task.isCancelled else { return }
                    nativeDirty = true
                    while nativeDirty, current == generation, !Task.isCancelled {
                        await waitForEdit()
                        guard current == generation, !Task.isCancelled else { return }
                        await refresh()
                        // A failed pass waits for another external wakeup or a
                        // user/periodic retry, including failures before sync began.
                        if status != .ready || retryAt != nil || !usesNativeSync { break }
                    }
                }
                throw APIClient.RequestError.transport("Native update subscription ended")
            } catch {
                guard let self, current == generation, nativeMonitorID == monitorID, !Task.isCancelled else { return }
                native?.close()
                native = nil
                nativeMonitor = nil
                nativeAttempted = false
                nativeDirty = false
                await work?.value
                guard current == generation, nativeMonitorID == monitorID, !Task.isCancelled else { return }
                // Do not switch transports for a subscription/network error.
                // The next refresh reconnects and resumes the native position.
                summarySync.pause()
                status = .offline
            }
        }
    }

    private func waitForEdit() async {
        guard editingInProgress else { return }
        let id = UUID()
        await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                if editingInProgress && !Task.isCancelled { editWaiters[id] = continuation }
                else { continuation.resume() }
            }
        } onCancel: {
            Task { @MainActor [weak self] in self?.editWaiters.removeValue(forKey: id)?.resume() }
        }
    }

    private func resumeEditWaiters() {
        let pending = Array(editWaiters.values)
        editWaiters.removeAll()
        pending.forEach { $0.resume() }
    }

    private func stopNative() {
        nativeMonitor?.cancel()
        nativeMonitor = nil
        nativeMonitorID = nil
        native?.close()
        native = nil
        nativeAttempted = false
        nativeDirty = false
    }

    private static func summaryErrorMessage(_ error: Error) -> PresentationText {
        if case .server(let code, let message, _, _, _, _) = error as? APIClient.RequestError {
            if code == "strava_not_connected" { return .localized(AppMessages.errorFirstSummaryReconnect(message)) }
            if code == "not_authenticated" { return .localized(AppMessages.errorFirstSummarySignIn(message)) }
            return .verbatim(message)
        }
        return .verbatim(String(describing: error))
    }

    private static func serverRetryDelay(_ error: Error) -> TimeInterval? {
        let facts = APIClient.errorFacts(for: error)
        switch error as? APIClient.RequestError {
        case .serviceUnavailable: return facts.retryAfter
        case .server where facts.serverRetryable == true: return facts.retryAfter
        default: return nil
        }
    }

    /// The cache has no age limit of its own: the server revalidates Strava data
    /// within seven days (docs/strava-data-policy.md), and every sync applies
    /// its upserts and tombstones. Sign-out, sign-in expiry, disconnection and
    /// an explicit 401 still clear it.
    private func loadCache(_ session: SyncSession, storage: LocalStore, generation current: Int) async throws {
        let metadata = try await storage.syncMetadata(scope: session.scope)
        guard current == generation, !Task.isCancelled else { throw CancellationError() }
        if publishedStoreRevision == metadata.revision, publishedActivities != nil, photoCacheConfigured,
           publishedActivityRevision == activities.activitiesRevision,
           metadata.checkpoint?.bootstrapComplete == true, metadata.checkpoint?.lastSyncAt != nil,
           activities.placeMatchingVersion == metadata.checkpoint?.freshness?.placeMatchingVersion {
            checkpoint = metadata.checkpoint
            return
        }
        let snapshot = try await storage.snapshot(scope: session.scope)
        guard current == generation, !Task.isCancelled else { throw CancellationError() }
        checkpoint = snapshot.checkpoint
        publishedStoreRevision = snapshot.revision
        guard let checkpoint, checkpoint.bootstrapComplete, checkpoint.lastSyncAt != nil else {
            publishedActivities = nil; publishedActivityRevision = nil; publishedPhotos = nil; publishedStoreRevision = nil
            photoCacheConfigured = false
            if !activities.activities.isEmpty { activities.activities = [] }
            if !photos.isEmpty { photos = [] }
            if !activities.photos.isEmpty { activities.photos = [] }
            try? await activities.photoImages.configure(scope: session.scope, photos: [])
            return
        }
        let activitiesChanged = publishedActivities != snapshot.activities
            || publishedActivityRevision != activities.activitiesRevision
            || activities.placeMatchingVersion != checkpoint.freshness?.placeMatchingVersion
        if activitiesChanged {
            // Actual edits/deletions still invalidate derived data and reconcile
            // selection/inspection. An identical cache reload leaves it intact.
            try activities.replaceSyncedActivities(snapshot, scope: session.scope)
            publishedActivities = snapshot.activities
            publishedActivityRevision = activities.activitiesRevision
        }
        if activitiesChanged || publishedPhotos != snapshot.photos {
            let activityIDs = Set(activities.activities.map { String($0.id) })
            let mappedPhotos = snapshot.photos.map(StoredModelMapper.photo).filter { photo in
                activityIDs.contains(photo.activityID)
            }
            photos = mappedPhotos
            activities.photos = mappedPhotos
            publishedPhotos = snapshot.photos
            photoCacheConfigured = false
        }
        // Image-cache I/O failure must not invalidate committed metadata or sync.
        // Retry a failed configuration even if the metadata remains unchanged.
        if !photoCacheConfigured {
            let configured: Bool
            do {
                try await activities.photoImages.configure(scope: session.scope, photos: photos)
                configured = true
            } catch { configured = false }
            guard current == generation, !Task.isCancelled else { throw CancellationError() }
            photoCacheConfigured = configured
        }
        guard current == generation, !Task.isCancelled else { throw CancellationError() }
    }

    private func clearVisible(keepingPhotosFor scope: StoreScope? = nil) {
        firstSummaryCount = nil
        firstSummaryError = nil
        firstSummaryRetryable = true
        pendingFirstSummaryCount = nil
        fetchedInitialSummaries = false
        importingInitialSummaries = false
        summarySync.pause()
        publishedActivities = nil; publishedActivityRevision = nil; publishedPhotos = nil; publishedStoreRevision = nil
        photoCacheConfigured = false
        summaries.reset()
        places.reset()
        activities.clearScope(keepingPhotosFor: scope)
        photos = []
        checkpoint = nil
    }
}
