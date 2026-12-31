import Foundation
import Observation

/// What the library lifecycle needs from authentication.
@MainActor
protocol LibrarySessionProvider: AnyObject {
    var syncSession: SyncSession? { get }
    func restoreSession() async
    func invalidateSession(token: String)
}

extension AuthController: LibrarySessionProvider {}

/// The session and sync lifecycle behind `AppShell`: it builds the sync
/// controller, hands it the current session, refreshes, polls and pauses, and
/// decides which first-summary alert is due. The view reports when it appears
/// and when the session or scene phase changes.
@MainActor
@Observable
final class LibraryLifecycle {
    /// Builds the controller, which reports a rejected token to `invalidate`.
    typealias SyncFactory = @MainActor (_ activities: ActivityStore,
                             _ invalidate: @escaping (String) -> Void) -> SyncController

    enum FirstSummaryAlert: Equatable {
        case failed(PresentationText, canRetry: Bool)
        case empty
        case ready(count: Int)
    }

    /// Nil until the shell appears with storage, so previews stay offline.
    private(set) var sync: SyncController?
    @ObservationIgnored private var storage: LocalStore?
    @ObservationIgnored private var networkAvailable = true
    @ObservationIgnored private var sceneActive = false
    private let activities: ActivityStore
    private let session: any LibrarySessionProvider
    private let makeSync: SyncFactory
    private let sleep: (Duration) async throws -> Void

    init(activities: ActivityStore,
         session: any LibrarySessionProvider,
         makeSync: @escaping SyncFactory = LibraryLifecycle.liveSync,
         sleep: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) }) {
        self.activities = activities
        self.session = session
        self.makeSync = makeSync
        self.sleep = sleep
    }

    static func liveSync(activities: ActivityStore, invalidate: @escaping (String) -> Void) -> SyncController {
        SyncController(activities: activities,
                       nativeFactory: { try await ConvexSyncConnection.connect($0) },
                       fetchInitialSummaries: { session in
                           try await APIClient.post("/api/v1/activities", bearerToken: session.token,
                                                    baseURL: session.deployment, as: Int.self)
                       },
                       invalidate: invalidate)
    }

    /// The shell appeared.
    func start(storage: LocalStore?) async {
        guard let storage else { return }
        self.storage = storage
        if sync == nil {
            sync = makeSync(activities, { [session] in session.invalidateSession(token: $0) })
            sync?.networkAvailable = networkAvailable
        }
        sync?.setSession(session.syncSession, storage: storage)
        await refresh()
    }

    /// Sign-in, sign-out, account and verification changes.
    func sessionDidChange(_ next: SyncSession?) {
        if let storage { sync?.setSession(next, storage: storage) }
    }

    /// The device lost or regained its connection. Regaining it syncs at once
    /// instead of leaving saved data on screen until the next poll.
    func networkDidChange(available: Bool) async {
        guard available != networkAvailable else { return }
        networkAvailable = available
        sync?.networkAvailable = available
        if available, sceneActive { await refresh() }
    }

    /// Runs for as long as one scene phase lasts; the view cancels it when the
    /// phase changes. An active scene refreshes and then polls until then.
    func run(sceneActive: Bool) async {
        self.sceneActive = sceneActive
        guard sceneActive else { await sync?.pauseAndWait(); return }
        activities.stats.refreshToday()
        // At launch `start` may not have run yet; it does its own refresh.
        if sync != nil { await refresh() }
        while !Task.isCancelled {
            do { try await sleep(.seconds(60)) } catch { return }
            activities.stats.refreshToday()
            // A healthy native connection pushes library changes, so the poll
            // then only re-checks the session.
            await refreshSession(syncLibrary: sync?.usesNativeSync != true || sync?.status != .ready)
        }
    }

    func refresh() async {
        await refreshSession(syncLibrary: true)
    }

    private func refreshSession(syncLibrary: Bool) async {
        guard !Task.isCancelled, let storage else { return }
        if let sync, let retry = sync.retryNotBefore, retry > Date() {
            // The controller still applies expiry/disconnection cleanup during
            // a server wait, without issuing another session/sync request.
            await sync.refresh()
            return
        }
        await session.restoreSession()
        // The scene can leave the foreground while `/me` is suspended. The
        // cancelled refresh must not hand a late verification to the
        // controller or start a library pass after `pauseAndWait()`.
        guard !Task.isCancelled else { return }
        sync?.setSession(session.syncSession, storage: storage)
        if syncLibrary { await sync?.refresh() }
    }

    // MARK: - First activity summaries

    /// A failure shows at once; a count waits until its activities are ready.
    var isFirstSummaryAlertPresented: Bool {
        sync?.firstSummaryMessage != nil || (sync?.firstSummaryCount != nil && sync?.status == .ready)
    }

    /// The alert's content, defined even while it is not presented.
    var firstSummaryAlert: FirstSummaryAlert {
        if let message = sync?.firstSummaryMessage {
            return .failed(message, canRetry: sync?.canRefresh == true && sync?.firstSummaryRetryable == true)
        }
        let count = sync?.firstSummaryCount
        return count == 0 ? .empty : .ready(count: count ?? 0)
    }

    func dismissFirstSummaryAlert() {
        sync?.firstSummaryCount = nil
        sync?.firstSummaryError = nil
    }

    @discardableResult
    func retryFirstSummary() -> Task<Void, Never> {
        sync?.firstSummaryError = nil
        return Task { await refresh() }
    }
}
