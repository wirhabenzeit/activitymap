import CoreGraphics
import Foundation
import ImageIO
import Testing
#if canImport(UIKit)
import UIKit
#endif
@testable import ActivityMap

/// The authentication side of a launch. `verification` is what the next
/// `/me` answers; without one the saved session stays as it is.
@MainActor
private final class JourneySessionProvider: LibrarySessionProvider {
    var syncSession: SyncSession?
    var verification: (() -> SyncSession?)?
    private(set) var invalidated: [String] = []

    init(_ session: SyncSession?) { syncSession = session }

    func restoreSession() async {
        if let verification { syncSession = verification() }
    }

    func invalidateSession(token: String) {
        invalidated.append(token)
        if syncSession?.token == token { syncSession = nil }
    }
}

/// The photo host: counts downloads and can be taken offline.
private actor PhotoHost {
    private let data: Data
    private var online = true
    private(set) var requests = 0

    init(data: Data) { self.data = data }

    func setOnline(_ online: Bool) { self.online = online }

    func fetch(_ url: URL) throws -> Data {
        requests += 1
        guard online else { throw URLError(.notConnectedToInternet) }
        return data
    }
}

/// What one installation keeps between launches: the SwiftData file, the
/// photo-byte directory and the browsing preferences.
@MainActor
private final class Installation {
    let directory: URL
    let defaults: UserDefaults
    let photoHost: PhotoHost
    private let defaultsName = "persisted-journeys-\(UUID())"
    fileprivate(set) var basemapClears = 0

    private var storeURL: URL { directory.appending(path: "library.store") }
    private var photoRoot: URL { directory.appending(path: "photos", directoryHint: .isDirectory) }

    init() throws {
        directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defaults = try #require(UserDefaults(suiteName: defaultsName))
        photoHost = PhotoHost(data: try Self.orangePNG())
    }

    private static func orangePNG() throws -> Data {
        let context = try #require(CGContext(data: nil, width: 40, height: 40, bitsPerComponent: 8, bytesPerRow: 0,
                                             space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.setFillColor(red: 1, green: 0.6, blue: 0, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 40, height: 40))
        let data = NSMutableData()
        let destination = try #require(CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(destination, try #require(context.makeImage()), nil)
        #expect(CGImageDestinationFinalize(destination))
        return data as Data
    }

    func remove() {
        try? FileManager.default.removeItem(at: directory)
        defaults.removePersistentDomain(forName: defaultsName)
    }

    /// A cold start: nothing is shared with an earlier launch except the files.
    func launch(_ session: SyncSession?, server: ScriptedSyncSource = ScriptedSyncSource([])) async throws -> Launch {
        let host = photoHost
        let launch = Launch(
            storage: try LocalStore(container: LocalStore.makeContainer(url: storeURL)),
            store: ActivityStore(
                photoImages: PhotoImageCache(bytes: PhotoByteCache(root: photoRoot, fetch: { try await host.fetch($0) })),
                browsingDefaults: defaults),
            provider: JourneySessionProvider(session), server: server, installation: self)
        await launch.lifecycle.start(storage: launch.storage)
        return launch
    }

    /// Reads the file through a container of its own, as the next launch would.
    func stored(_ scope: StoreScope) async throws -> StoreSnapshot {
        try await LocalStore(container: LocalStore.makeContainer(url: storeURL)).snapshot(scope: scope)
    }

    /// Photo bytes on disk, without the per-account manifests.
    func photoFiles() -> [String] {
        let files = FileManager.default.enumerator(at: photoRoot, includingPropertiesForKeys: [.isRegularFileKey])
        return (files?.allObjects as? [URL] ?? []).filter {
            (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true && $0.lastPathComponent != "index.json"
        }.map(\.lastPathComponent)
    }

    func browsingPreferenceKeys() -> [String] {
        (defaults.persistentDomain(forName: defaultsName) ?? [:]).keys.filter { $0.hasPrefix("browsing.v1.") }
    }
}

@MainActor
private final class Launch {
    let storage: LocalStore
    let store: ActivityStore
    let provider: JourneySessionProvider
    let lifecycle: LibraryLifecycle
    /// The sync server for this launch; replace it to script the next pass.
    var server: ScriptedSyncSource {
        get { box.server }
        set { box.server = newValue }
    }
    private let box: ServerBox

    private final class ServerBox {
        var server: ScriptedSyncSource
        init(_ server: ScriptedSyncSource) { self.server = server }
    }

    init(storage: LocalStore, store: ActivityStore, provider: JourneySessionProvider,
         server: ScriptedSyncSource, installation: Installation) {
        let box = ServerBox(server)
        self.storage = storage
        self.store = store
        self.provider = provider
        self.box = box
        lifecycle = LibraryLifecycle(
            activities: store, session: provider,
            makeSync: { activities, invalidate in
                SyncController(activities: activities, source: { _ in box.server }, invalidate: invalidate,
                               clearBasemapCache: { installation.basemapClears += 1; return true })
            },
            sleep: { try await Task.sleep(for: $0) })
    }

    var sync: SyncController { lifecycle.sync! }
    var names: [String] { store.activities.map(\.name).sorted() }

    /// Loads the first photo the way a view would, from disk or the host.
    func loadPhoto() async throws -> UIImage {
        try await store.photoImages.image(photo: try #require(sync.photos.first), use: .thumbnail)
    }

    func signIn(_ session: SyncSession?) async {
        provider.syncSession = session
        lifecycle.sessionDidChange(session)
        await lifecycle.refresh()
    }

    func terminate() async {
        await sync.pauseAndWait()
        await sync.summarySync.stopAndWait()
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

/// Journeys across launches of one installation (#227): each launch builds a
/// new container, photo cache, store, controller and lifecycle over the same
/// files, so only what reached disk carries over. The single-launch
/// transitions are in `LibraryLifecycleTests` and `SyncControllerTests`.
@MainActor
struct PersistedLibraryJourneyTests {
    private static let unverified = SyncFixtures.session(verified: false)

    private static func ride(name: String = "Evening ride") throws -> ActivityMapAPI.Activity {
        try Fixtures.activity(["id": "2", "name": name, "sport_type": "Ride",
                               "start_date": "2026-09-21T17:00:00.000Z", "start_date_local": "2026-09-21T19:00:00.000Z"])
    }

    private static func library(_ items: [ActivityMapAPI.Activity], photos: [ActivityMapAPI.Photo] = [],
                                snapshot: String = "snapshot") -> ScriptedSyncSource {
        ScriptedSyncSource([
            .bootstrap(.activities, nil, .success(SyncFixtures.activities(items, snapshot: snapshot))),
            .bootstrap(.photos, nil, .success(SyncFixtures.photos(photos))),
            .changes(snapshot, .success(SyncFixtures.changes(next: snapshot))),
        ])
    }

    private static func deletion(_ activity: ActivityMapAPI.Activity) -> ActivityMapAPI.SyncChangeItem {
        .init(sequence: "2", entityType: .activity, operation: .delete, id: activity.id, activity: nil, photo: nil)
    }

    /// A first launch that syncs two activities and downloads one photo.
    private func installed() async throws -> (Installation, hike: ActivityMapAPI.Activity, ride: ActivityMapAPI.Activity) {
        let installation = try Installation()
        let hike = try Fixtures.activity(), ride = try Self.ride()
        let launch = try await installation.launch(
            SyncFixtures.session(), server: Self.library([hike, ride], photos: [try Fixtures.photo()]))
        #expect(launch.sync.status == .ready && launch.names == ["Evening ride", "Morning hike"])
        _ = try await launch.loadPhoto()
        #expect(await installation.photoHost.requests == 1 && installation.photoFiles().count == 1)
        await launch.terminate()
        return (installation, hike, ride)
    }

    // MARK: Offline launch and reconnect

    @Test func offlineLaunchShowsThePersistedLibraryAndReconnectingAppliesOnlyTheDelta() async throws {
        let (installation, hike, _) = try await installed()
        defer { installation.remove() }

        // No network at launch: the saved credential cannot be verified.
        await installation.photoHost.setOnline(false)
        var launch = try await installation.launch(Self.unverified)
        #expect(launch.sync.status == .offline && launch.names == ["Evening ride", "Morning hike"])
        #expect(launch.sync.checkpoint?.changesCursor == "snapshot")
        _ = try await launch.loadPhoto()
        #expect(await installation.photoHost.requests == 1, "The photo must come from disk")
        #expect(await launch.server.calls == 0)

        // The connection returns while the app is open: one delta from the
        // persisted cursor, never another bootstrap.
        launch.server = ScriptedSyncSource([
            .changes("snapshot", .success(SyncFixtures.changes(
                [SyncFixtures.upsert(try Self.ride(name: "Renamed ride")), Self.deletion(hike)], next: "delta-1"))),
            .changes("delta-1", .success(SyncFixtures.changes(next: "delta-1"))),
        ])
        launch.provider.verification = { SyncFixtures.session() }
        await launch.lifecycle.refresh()
        #expect(launch.sync.status == .ready && launch.names == ["Renamed ride"])
        #expect(launch.sync.photos.isEmpty && launch.store.photos.isEmpty)
        #expect(await launch.server.calls == 2)
        await launch.terminate()

        // The delta, its tombstone and its cursor are what the next launch finds.
        launch = try await installation.launch(Self.unverified)
        #expect(launch.sync.status == .offline && launch.names == ["Renamed ride"])
        #expect(launch.sync.checkpoint?.changesCursor == "delta-1" && launch.sync.photos.isEmpty)
        #expect(installation.photoFiles().isEmpty, "The deleted activity's photo bytes must not stay on disk")
        #expect(await launch.server.calls == 0)
        await launch.terminate()
    }

    @Test func reconnectingWithAnExpiredCursorRebootstrapsOnceAndDropsWhatTheServerNoLongerHas() async throws {
        let (installation, _, ride) = try await installed()
        defer { installation.remove() }

        var launch = try await installation.launch(SyncFixtures.session(), server: ScriptedSyncSource([
            .changes("snapshot", .failure(SyncFixtures.rebootstrap)),
            .bootstrap(.activities, nil, .success(SyncFixtures.activities([ride], snapshot: "snapshot-2"))),
            .bootstrap(.photos, nil, .success(SyncFixtures.photos())),
            .changes("snapshot-2", .success(SyncFixtures.changes(next: "snapshot-2"))),
        ]))
        #expect(launch.sync.status == .ready && launch.names == ["Evening ride"] && launch.sync.photos.isEmpty)
        #expect(await launch.server.calls == 4)
        await launch.terminate()

        let stored = try await installation.stored(Fixtures.scope)
        #expect(stored.activities == [ride] && stored.photos.isEmpty)
        #expect(stored.checkpoint?.changesCursor == "snapshot-2")
        #expect(installation.photoFiles().isEmpty)

        launch = try await installation.launch(Self.unverified)
        #expect(launch.sync.status == .offline && launch.names == ["Evening ride"])
        #expect(await launch.server.calls == 0)
        await launch.terminate()
    }

    @Test func aRebootstrapThatFailsPartwayKeepsThePersistedLibraryForTheNextLaunch() async throws {
        let (installation, _, ride) = try await installed()
        defer { installation.remove() }

        var launch = try await installation.launch(SyncFixtures.session(), server: ScriptedSyncSource([
            .changes("snapshot", .failure(SyncFixtures.rebootstrap)),
            .bootstrap(.activities, nil, .success(SyncFixtures.activities([ride], snapshot: "snapshot-2"))),
            .bootstrap(.photos, nil, .failure(.transport("offline"))),
        ]))
        #expect(launch.sync.status == .offline && launch.names == ["Evening ride", "Morning hike"])
        #expect(launch.sync.photos.count == 1)
        #expect(await launch.server.calls == 3)
        await launch.terminate()

        launch = try await installation.launch(Self.unverified)
        #expect(launch.sync.status == .offline && launch.names == ["Evening ride", "Morning hike"])
        #expect(launch.sync.checkpoint?.changesCursor == "snapshot")
        await launch.terminate()
    }

    // MARK: Account journeys

    @Test func signingOutLeavesNothingOnDiskForTheNextLaunch() async throws {
        let (installation, _, _) = try await installed()
        defer { installation.remove() }

        var launch = try await installation.launch(Self.unverified)
        #expect(launch.names.count == 2)
        await launch.signIn(nil)
        #expect(launch.sync.status == .signedOut && launch.store.activities.isEmpty && launch.sync.photos.isEmpty)
        await launch.terminate()

        let stored = try await installation.stored(Fixtures.scope)
        #expect(stored.activities.isEmpty && stored.photos.isEmpty && stored.checkpoint == nil)
        try await eventually { installation.photoFiles().isEmpty }

        launch = try await installation.launch(nil)
        #expect(launch.sync.status == .signedOut && launch.store.activities.isEmpty)
        await launch.terminate()

        // Even the same account, launched offline, has nothing to read.
        launch = try await installation.launch(Self.unverified)
        #expect(launch.sync.status == .offline && launch.store.activities.isEmpty && launch.sync.photos.isEmpty)
        #expect(await launch.server.calls == 0)
        await launch.terminate()
    }

    @Test func switchingAccountsPurgesThePreviousLibraryAndPersistsOnlyTheNewOne() async throws {
        let (installation, _, _) = try await installed()
        defer { installation.remove() }
        let bob = SyncFixtures.session(id: "bob")
        let run = try Fixtures.activity(["id": "7", "name": "Bob's run", "sport_type": "Run"])

        var launch = try await installation.launch(Self.unverified)
        #expect(launch.names.count == 2)
        launch.server = Self.library([run])
        await launch.signIn(bob)
        #expect(launch.sync.status == .ready && launch.names == ["Bob's run"] && launch.sync.photos.isEmpty)
        await launch.terminate()

        let previous = try await installation.stored(Fixtures.scope)
        #expect(previous.activities.isEmpty && previous.photos.isEmpty && previous.checkpoint == nil)
        #expect(try await installation.stored(bob.scope).activities == [run])
        try await eventually { installation.photoFiles().isEmpty }

        launch = try await installation.launch(SyncFixtures.session(id: "bob", verified: false))
        #expect(launch.sync.status == .offline && launch.names == ["Bob's run"])
        #expect(await launch.server.calls == 0)
        await launch.terminate()

        // The first account returning offline finds nothing, and its launch
        // removes the second account's library in turn.
        launch = try await installation.launch(Self.unverified)
        #expect(launch.sync.status == .offline && launch.store.activities.isEmpty)
        await launch.terminate()
        #expect(try await installation.stored(bob.scope).activities.isEmpty)
    }

    @Test func aFailedAccountDeletionKeepsEveryPersistedStoreAndAConfirmedOneEmptiesThem() async throws {
        struct Unreachable: Error {}
        let (installation, _, _) = try await installed()
        defer { installation.remove() }

        var launch = try await installation.launch(Self.unverified)
        launch.store.statsSports = [.ride]
        #expect(!installation.browsingPreferenceKeys().isEmpty)
        var confirmed = false
        var current = launch
        let failed = AccountDeletion(
            deleteAccount: { throw Unreachable() },
            clearLocalData: { try await current.sync.clearAfterAccountDeletion() },
            deletionConfirmed: { confirmed = true })
        await #expect(throws: Unreachable.self) { try await failed.run(alreadyDeleted: false) }
        #expect(!confirmed && launch.names.count == 2)
        await launch.terminate()

        launch = try await installation.launch(Self.unverified)
        current = launch
        #expect(launch.names == ["Evening ride", "Morning hike"] && launch.store.statsSports == [.ride])
        _ = try await launch.loadPhoto()
        #expect(await installation.photoHost.requests == 1)

        let deletion = AccountDeletion(
            deleteAccount: {},
            clearLocalData: { try await current.sync.clearAfterAccountDeletion() },
            deletionConfirmed: { confirmed = true; current.provider.syncSession = nil })
        try await deletion.run(alreadyDeleted: false)
        #expect(confirmed && installation.basemapClears == 1)
        #expect(launch.sync.status == .signedOut && launch.store.activities.isEmpty && launch.sync.photos.isEmpty)
        await launch.terminate()

        let stored = try await installation.stored(Fixtures.scope)
        #expect(stored.activities.isEmpty && stored.photos.isEmpty && stored.checkpoint == nil)
        #expect(installation.photoFiles().isEmpty && installation.browsingPreferenceKeys().isEmpty)

        launch = try await installation.launch(nil)
        #expect(launch.sync.status == .signedOut && launch.store.activities.isEmpty)
        await launch.terminate()
    }
}
