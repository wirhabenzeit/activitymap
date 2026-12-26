@preconcurrency import ConvexMobile
import Foundation
import Observation
import SwiftUI

nonisolated struct PlaceOverrideEditorState: Decodable, Equatable, Sendable {
    let visited: [ActivityMapAPI.MatchedPlace]
    let removedAuto: [ActivityMapAPI.MatchedPlace]
    let hasOverrides: Bool
    let canDiscoverNearby: Bool
    let status: ActivityMapAPI.ActivityPlacesStatus?
}

nonisolated struct PlaceSearchCandidate: Identifiable, Decodable, Equatable, Sendable {
    let id: String
    let name: String
    let kinds: [ActivityMapAPI.PlaceKind]
    let longitude: Double
    let latitude: Double
    let elevationM: Double?
    let distanceFromStartM: Double?

    var primaryKind: ActivityMapAPI.PlaceKind {
        kinds.contains(.peak) ? .peak : kinds.contains(.pass) ? .pass : .hut
    }
}

nonisolated struct NearbyPlaceCandidate: Identifiable, Decodable, Equatable, Sendable {
    let id: String
    let name: String
    let kinds: [ActivityMapAPI.PlaceKind]
    let longitude: Double
    let latitude: Double
    let elevationM: Double?
    let distanceFromTrackM: Double
    let visitDistanceM: Double?

    var primaryKind: ActivityMapAPI.PlaceKind {
        kinds.contains(.peak) ? .peak : kinds.contains(.pass) ? .pass : .hut
    }
}

/// Controls whether `placeOverridesActions:add` computes track snapping on the server
/// or records an already-computed visit distance (including explicit `nil`).
nonisolated enum PlaceVisitDistance: Equatable, Sendable {
    case snap
    case explicit(Double?)
}

protocol PlaceOverridesSource: Sendable {
    func editorState(activityID: String) async throws -> PlaceOverrideEditorState?
    func nearbyCandidates(activityID: String) async throws -> [NearbyPlaceCandidate]
    func search(activityID: String, query: String) async throws -> [PlaceSearchCandidate]
    func add(activityID: String, placeID: String, visitDistance: PlaceVisitDistance) async throws
    func remove(activityID: String, placeID: String) async throws
    func restore(activityID: String, placeID: String) async throws
    func reset(activityID: String) async throws
}

/// Uses the live `ConvexSyncConnection` when available, or opens an on-demand
/// Convex connection for the current session so place editing works even during
/// REST fallback.
@MainActor
final class ConvexPlaceOverridesSource: PlaceOverridesSource {
    private let activeConnection: @MainActor () -> ConvexSyncConnection?
    private let sessionProvider: @MainActor () -> SyncSession?

    init(
        activeConnection: @escaping @MainActor () -> ConvexSyncConnection?,
        sessionProvider: @escaping @MainActor () -> SyncSession?
    ) {
        self.activeConnection = activeConnection
        self.sessionProvider = sessionProvider
    }

    private func withConnection<T: Sendable>(
        _ operation: @MainActor (ConvexSyncConnection) async throws -> T
    ) async throws -> T {
        if let live = activeConnection() {
            return try await operation(live)
        }
        guard let session = sessionProvider(),
              let temporary = try await ConvexSyncConnection.connect(session) as? ConvexSyncConnection
        else {
            throw ConvexSyncConnection.ConnectionError.unavailable
        }
        defer { temporary.close() }
        return try await operation(temporary)
    }

    func editorState(activityID: String) async throws -> PlaceOverrideEditorState? {
        try await withConnection { connection in
            try await connection.query(
                "placeOverrides:editorState",
                with: ["activityId": activityID],
                yielding: PlaceOverrideEditorState?.self
            )
        }
    }

    func nearbyCandidates(activityID: String) async throws -> [NearbyPlaceCandidate] {
        try await withConnection { connection in
            try await connection.action(
                "placeOverridesActions:nearbyCandidates",
                with: ["activityId": activityID],
                yielding: [NearbyPlaceCandidate].self
            )
        }
    }

    func search(activityID: String, query: String) async throws -> [PlaceSearchCandidate] {
        try await withConnection { connection in
            try await connection.query(
                "placeOverrides:search",
                with: ["activityId": activityID, "query": query],
                yielding: [PlaceSearchCandidate].self
            )
        }
    }

    func add(activityID: String, placeID: String, visitDistance: PlaceVisitDistance) async throws {
        try await withConnection { connection in
            var args: [String: ConvexEncodable?] = [
                "activityId": activityID,
                "placeId": placeID,
            ]
            if case .explicit(let value) = visitDistance {
                args["visitDistanceM"] = value
            }
            try await connection.action("placeOverridesActions:add", with: args)
        }
    }

    func remove(activityID: String, placeID: String) async throws {
        try await withConnection { connection in
            try await connection.mutation(
                "placeOverrides:remove",
                with: ["activityId": activityID, "placeId": placeID]
            )
        }
    }

    func restore(activityID: String, placeID: String) async throws {
        try await withConnection { connection in
            try await connection.mutation(
                "placeOverrides:restore",
                with: ["activityId": activityID, "placeId": placeID]
            )
        }
    }

    func reset(activityID: String) async throws {
        try await withConnection { connection in
            try await connection.mutation(
                "placeOverrides:reset",
                with: ["activityId": activityID]
            )
        }
    }
}

/// Service exposed to detail views and the place editor sheet.
@MainActor
@Observable
final class PlaceOverridesService {
    @ObservationIgnored var source: (any PlaceOverridesSource)?
    @ObservationIgnored var isAvailable: () -> Bool = { false }
    @ObservationIgnored var onMutate: (() async -> Void)?

    var canEdit: Bool { source != nil && isAvailable() }

    init(
        source: (any PlaceOverridesSource)? = nil,
        isAvailable: @escaping () -> Bool = { true },
        onMutate: (() async -> Void)? = nil
    ) {
        self.source = source
        self.isAvailable = isAvailable
        self.onMutate = onMutate
    }

    func editorState(activityID: String) async throws -> PlaceOverrideEditorState? {
        guard let source else { throw ConvexSyncConnection.ConnectionError.unavailable }
        return try await source.editorState(activityID: activityID)
    }

    func nearbyCandidates(activityID: String) async throws -> [NearbyPlaceCandidate] {
        guard let source else { throw ConvexSyncConnection.ConnectionError.unavailable }
        return try await source.nearbyCandidates(activityID: activityID)
    }

    func search(activityID: String, query: String) async throws -> [PlaceSearchCandidate] {
        guard let source else { throw ConvexSyncConnection.ConnectionError.unavailable }
        return try await source.search(activityID: activityID, query: query)
    }

    func add(activityID: String, placeID: String, visitDistance: PlaceVisitDistance = .snap) async throws {
        guard let source else { throw ConvexSyncConnection.ConnectionError.unavailable }
        try await source.add(activityID: activityID, placeID: placeID, visitDistance: visitDistance)
        await onMutate?()
    }

    func remove(activityID: String, placeID: String) async throws {
        guard let source else { throw ConvexSyncConnection.ConnectionError.unavailable }
        try await source.remove(activityID: activityID, placeID: placeID)
        await onMutate?()
    }

    func restore(activityID: String, placeID: String) async throws {
        guard let source else { throw ConvexSyncConnection.ConnectionError.unavailable }
        try await source.restore(activityID: activityID, placeID: placeID)
        await onMutate?()
    }

    func reset(activityID: String) async throws {
        guard let source else { throw ConvexSyncConnection.ConnectionError.unavailable }
        try await source.reset(activityID: activityID)
        await onMutate?()
    }
}

extension EnvironmentValues {
    @Entry var placeOverrides: PlaceOverridesService? = nil
}
