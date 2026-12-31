import Foundation
import Testing
@testable import ActivityMap

@MainActor
private final class MockPlaceOverridesSource: PlaceOverridesSource {
    struct AddCall: Equatable {
        let activityID: String
        let placeID: String
        let visitDistance: PlaceVisitDistance
    }

    var state: PlaceOverrideEditorState?
    var nearby: [NearbyPlaceCandidate] = []
    var searchResults: [PlaceSearchCandidate] = []
    var addCalls: [AddCall] = []
    var removeCalls: [(String, String)] = []
    var restoreCalls: [(String, String)] = []
    var resetCalls: [String] = []

    func editorState(activityID: String) async throws -> PlaceOverrideEditorState? { state }
    func nearbyCandidates(activityID: String) async throws -> [NearbyPlaceCandidate] { nearby }
    func search(activityID: String, query: String) async throws -> [PlaceSearchCandidate] { searchResults }
    func add(activityID: String, placeID: String, visitDistance: PlaceVisitDistance) async throws {
        addCalls.append(AddCall(activityID: activityID, placeID: placeID, visitDistance: visitDistance))
    }
    func remove(activityID: String, placeID: String) async throws {
        removeCalls.append((activityID, placeID))
    }
    func restore(activityID: String, placeID: String) async throws {
        restoreCalls.append((activityID, placeID))
    }
    func reset(activityID: String) async throws {
        resetCalls.append(activityID)
    }
}

@MainActor struct PlaceOverridesTests {
    @Test func serviceForwardsQueriesMutationsAndInvokesOnMutate() async throws {
        let mock = MockPlaceOverridesSource()
        let samplePlace = ActivityMapAPI.MatchedPlace(
            id: "place-1",
            name: "Pilatus",
            kinds: [.peak],
            longitude: 8.25,
            latitude: 46.97,
            elevationM: 2128,
            visits: [.init(distanceM: 5000)],
            source: .auto, regions: nil
        )
        mock.state = PlaceOverrideEditorState(
            visited: [samplePlace],
            removedAuto: [],
            hasOverrides: false,
            canDiscoverNearby: true,
            status: .complete
        )
        mock.nearby = [
            NearbyPlaceCandidate(
                id: "place-2", name: "Tomlishorn", kinds: [.peak],
                longitude: 8.24, latitude: 46.97, elevationM: 2128,
                distanceFromTrackM: 240, visitDistanceM: 5120
            )
        ]
        mock.searchResults = [
            PlaceSearchCandidate(
                id: "place-3", name: "Fräkmüntegg", kinds: [.hut],
                longitude: 8.24, latitude: 46.99, elevationM: 1416,
                distanceFromStartM: 3200
            )
        ]

        var mutateCount = 0
        let service = PlaceOverridesService(
            source: mock,
            isAvailable: { true },
            onMutate: { mutateCount += 1 }
        )

        #expect(service.canEdit)
        let loaded = try await service.editorState(activityID: "42")
        #expect(loaded?.visited.map(\.id) == ["place-1"])
        #expect(loaded?.canDiscoverNearby == true)

        let nearby = try await service.nearbyCandidates(activityID: "42")
        #expect(nearby.count == 1 && nearby[0].primaryKind == .peak)

        let found = try await service.search(activityID: "42", query: "Fräk")
        #expect(found.count == 1 && found[0].primaryKind == .hut)

        try await service.add(activityID: "42", placeID: "place-3", visitDistance: .snap)
        try await service.add(activityID: "42", placeID: "place-2", visitDistance: .explicit(5120))
        try await service.remove(activityID: "42", placeID: "place-1")
        try await service.restore(activityID: "42", placeID: "place-1")
        try await service.reset(activityID: "42")

        #expect(mutateCount == 5)
        #expect(mock.addCalls == [
            .init(activityID: "42", placeID: "place-3", visitDistance: .snap),
            .init(activityID: "42", placeID: "place-2", visitDistance: .explicit(5120)),
        ])
        #expect(mock.removeCalls.count == 1 && mock.removeCalls[0].1 == "place-1")
        #expect(mock.restoreCalls.count == 1 && mock.restoreCalls[0].1 == "place-1")
        #expect(mock.resetCalls == ["42"])
    }

    @Test func editorStateDecodesConvexJSONShape() throws {
        let json = """
        {
          "visited": [
            {
              "id": "osm:node:123",
              "name": "Rigi Kulm",
              "kinds": ["peak"],
              "longitude": 8.485,
              "latitude": 47.056,
              "elevationM": 1797,
              "visits": [{ "distanceM": 4200 }],
              "source": "manual"
            }
          ],
          "removedAuto": [
            {
              "id": "osm:node:456",
              "name": "Rigi Staffel",
              "kinds": ["pass"],
              "longitude": 8.47,
              "latitude": 47.05,
              "elevationM": 1603,
              "visits": [{ "distanceM": 3100 }],
              "source": "auto"
            }
          ],
          "hasOverrides": true,
          "canDiscoverNearby": true,
          "status": "complete"
        }
        """
        let decoded = try JSONDecoder().decode(PlaceOverrideEditorState.self, from: Data(json.utf8))
        #expect(decoded.visited.count == 1)
        #expect(decoded.visited[0].source == .manual)
        #expect(decoded.removedAuto.count == 1)
        #expect(decoded.hasOverrides)
        #expect(decoded.canDiscoverNearby)
        #expect(decoded.status == .complete)
    }
}
