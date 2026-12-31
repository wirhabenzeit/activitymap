import Foundation
import Testing
import UIKit
@testable import ActivityMap

/// Synthetic photos for the gallery: metadata from the shared manifest and
/// bytes from the generated files in `shared/gallery-photos`. The production
/// cache asks its byte source for each URL; nothing here draws or lays out UI.
@MainActor
enum GalleryPhotos {
    private static var shared: URL {
        URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../../../shared").standardized
    }

    /// The production image cache over a byte source that knows only the
    /// manifest's URLs. Any other URL is unavailable, so no request leaves.
    static func imageCache(_ manifest: GalleryManifest) throws -> PhotoImageCache {
        var files: [URL: Data] = [:]
        for photo in manifest.photos ?? [] {
            let data = try Data(contentsOf: shared.appendingPathComponent("gallery-photos/\(photo.file)"))
            for raw in photo.urls.values { files[try #require(URL(string: raw))] = data }
        }
        let root = FileManager.default.temporaryDirectory
            .appending(path: "ActivityMapGalleryPhotos-\(UUID().uuidString)", directoryHint: .isDirectory)
        let available = files
        return PhotoImageCache(bytes: PhotoByteCache(root: root, fetch: { url in
            guard let data = available[url] else { throw PhotoByteCache.Failure.unavailable }
            return data
        }))
    }

    /// Decoded through the sync DTO, like photos that arrive from the server.
    static func dtos(_ manifest: GalleryManifest, athleteID: String = "42") throws -> [ActivityMapAPI.Photo] {
        try (manifest.photos ?? []).map { photo in
            let fields: [String: Any] = [
                "unique_id": photo.unique_id, "activity_id": photo.activity_id, "athlete_id": athleteID,
                "type": 1, "caption": photo.caption as Any? ?? NSNull(), "urls": photo.urls, "sizes": photo.sizes,
                "created_at": photo.created_at,
            ]
            return try ActivityMapAPI.makeDecoder().decode(
                ActivityMapAPI.Photo.self, from: JSONSerialization.data(withJSONObject: fields))
        }
    }

    /// Hands the photos to the store and waits until the cache has decoded
    /// every image the scene shows, so a capture never holds a spinner.
    static func seed(_ store: ActivityStore, manifest: GalleryManifest, full: Bool) async throws -> [Photo] {
        let photos = Photo.ordered(try dtos(manifest).map(StoredModelMapper.photo))
        try #require(!photos.isEmpty, "The shared manifest has no gallery photos")
        store.photos = photos
        try await store.photoImages.configure(scope: Fixtures.scope, photos: photos)
        for photo in photos {
            let image = try await store.photoImages.image(photo: photo, use: full ? .full : .thumbnail)
            try #require(image.size.width > 0 && image.size.height > 0)
        }
        return photos
    }
}

/// The app's own offline state with a saved library: a stored sign-in whose
/// check fails for lack of a connection, and a sync controller that then reads
/// only what the device has. No view or status text is replaced.
@MainActor
struct GalleryOffline {
    let auth: AuthController
    let sync: SyncController
    let session: SyncSession
    let ingestionKey: String

    /// Every request the app could make fails as an unreachable network would.
    private actor Unreachable: SyncPageSource, CompactSummarySource, StoredSummarySource {
        private let failure = APIClient.RequestError.transport("The Internet connection appears to be offline.")
        func bootstrap(resource: ActivityMapAPI.SyncResource, cursor: String?) throws -> ActivityMapAPI.SyncBootstrapPage { throw failure }
        func changes(cursor: String) throws -> ActivityMapAPI.SyncChangesPage { throw failure }
        func summary(activityID: String, mode: StreamFetchMode) throws
            -> APIClient.Response<ActivityMapAPI.ActivityCompactStreamSummary> { throw failure }
        func storedSummaryBatch(activityIDs: [String]) throws
            -> APIClient.Response<ActivityMapAPI.ActivityCompactStreamSummaries> { throw failure }
    }

    private struct IngestionCorpus: Decodable {
        struct Scenario: Decodable { let id: String; let status: ActivityMapAPI.IngestionStatus? }
        let scenarios: [Scenario]
    }

    static func stage(store: ActivityStore, manifest: GalleryManifest,
                      elevation: (id: Int, samples: GalleryManifest.Elevation)? = nil) async throws -> GalleryOffline {
        let offline = try #require(manifest.offline, "The shared manifest has no offline fixture")
        let token = "gallery-fixture"
        let user = ActivityMapAPI.CurrentUser(
            id: "gallery-fixture", name: "Gallery fixture", email: nil, image: nil,
            athleteID: "gallery-athlete", stravaConnected: true, stravaPermissions: nil,
            features: nil, authentication: .init(method: .bearer, sessionExpiresAt: .distantFuture))
        // A sign-in saved on an earlier launch; the check with the server
        // cannot connect, which is the launch-offline path in production.
        let auth = AuthController(
            persistence: AuthSessionPersistence(
                loadToken: { token }, saveToken: { _ in }, clearToken: {},
                loadIdentity: { _, _ in user }, saveIdentity: { _, _, _ in }, clearIdentity: {}),
            // What `APIClient` throws when the request never reaches the server.
            verifySession: { _ in
                throw APIClient.RequestError.transport("The Internet connection appears to be offline.",
                                                       code: URLError.Code.notConnectedToInternet.rawValue)
            })
        await auth.restoreSession()
        let session = try #require(auth.syncSession, "The saved sign-in was dropped while offline")
        try #require(!session.verified, "An unreachable server must not verify the session")

        // The library a completed sync left on the device.
        let storage = try LocalStore(container: LocalStore.makeContainer(inMemory: true))
        let lastSync = try #require(ISO8601DateFormatter.gallery.date(from: offline.lastSyncAt))
        let checkpoint = SyncCheckpoint(
            bootstrapCursor: "gallery-fixture", bootstrapComplete: true, changesCursor: "gallery-fixture",
            lastSyncAt: lastSync,
            retention: .init(retentionDays: 30, cursorValidUntil: .distantFuture),
            freshness: .init(lastSummaryReconciledAt: lastSync, placeMatchingVersion: nil))
        try await storage.apply(try GalleryLibrary.loadDTOs().map { .upsertActivity($0) },
                                checkpoint: checkpoint, scope: session.scope)
        if let elevation {
            let summary = try CompactStreamCodec.encode(.init(
                version: 1, basis: .distance, time: nil, distance: elevation.samples.distance, latlng: nil,
                altitude: elevation.samples.altitude, watts: nil, heartrate: nil))
            let metadata = ActivityMapAPI.StreamMetadata(
                generation: "gallery-fixture", revision: "1", state: .current, fetchStatus: .succeeded,
                availableTypes: [.distance, .altitude], fetchedAt: lastSync, expiresAt: nil)
            let fence = await storage.streamFence()
            _ = try await storage.saveStreamSummary(
                .init(owner: nil, activityID: String(elevation.id), metadata: metadata, summary: summary,
                      lastError: nil, nextRetryAt: nil), scope: session.scope, fence: fence)
        }

        // The import status Settings last read from the server, as the
        // production controller saves it for offline use.
        let corpus = try ActivityMapAPI.makeDecoder().decode(IngestionCorpus.self, from: Data(contentsOf:
            URL(fileURLWithPath: #filePath).deletingLastPathComponent()
                .appendingPathComponent("../../../../shared/ingestion-status-fixtures.v1.json").standardized))
        let status = try #require(corpus.scenarios.first { $0.id == offline.ingestionStatusScenario }?.status)
        let ingestionKey = "ingestion-status.v1." + session.scope.key
        UserDefaults.standard.set(
            try ActivityMapAPI.makeEncoder().encode(IngestionStatusController.Cache(status: status, nextCheck: .distantPast)),
            forKey: ingestionKey)

        let unreachable = Unreachable()
        let sync = SyncController(activities: store, source: { _ in unreachable },
                                  summarySource: { _ in unreachable }, storedSummarySource: { _ in unreachable },
                                  invalidate: { _ in })
        sync.networkAvailable = false
        sync.setSession(session, storage: storage)
        await sync.refresh()
        try #require(sync.status == .offline, "Expected the offline sync status, saw \(sync.status)")
        try #require(sync.hasCompletedCache, "The saved library must count as a completed cache")
        return GalleryOffline(auth: auth, sync: sync, session: session, ingestionKey: ingestionKey)
    }

    /// The saved status belongs to this run only.
    func removeSavedImportStatus() { UserDefaults.standard.removeObject(forKey: ingestionKey) }
}

extension ISO8601DateFormatter {
    nonisolated(unsafe) static let gallery: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
}
