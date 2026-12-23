import CoreLocation
import Foundation
import Testing
@testable import ActivityMap

actor ScriptedMergesSource: ActivityMergesSource {
    private var results: [Result<ActivityMapAPI.MergeUploadState, any Error>]
    private(set) var merges: [ActivityMapAPI.MergeActivitiesRequest] = []
    private(set) var resumed: [(id: String, metadata: ActivityMapAPI.MergedActivityMetadata)] = []
    private(set) var files: [ActivityMapAPI.MergeFileRequest] = []
    private let beforeAnswer: @Sendable () async -> Void

    init(_ results: [Result<ActivityMapAPI.MergeUploadState, any Error>], beforeAnswer: @escaping @Sendable () async -> Void = {}) {
        self.results = results
        self.beforeAnswer = beforeAnswer
    }
    static func state(_ status: ActivityMapAPI.MergeUploadStatus, activityID: String? = nil) -> ActivityMapAPI.MergeUploadState {
        .init(uploadID: "900", status: status, activityID: activityID, error: nil, duplicateOf: nil, metadataApplied: status == .ready)
    }
    func merge(_ request: ActivityMapAPI.MergeActivitiesRequest) async throws -> ActivityMapAPI.MergeUploadState {
        merges.append(request)
        await beforeAnswer()
        return try results.removeFirst().get()
    }
    func resume(uploadID: String, metadata: ActivityMapAPI.MergedActivityMetadata) throws -> ActivityMapAPI.MergeUploadState {
        resumed.append((uploadID, metadata))
        return try results.removeFirst().get()
    }
    func file(_ request: ActivityMapAPI.MergeFileRequest) -> APIClient.File {
        files.append(request)
        return .init(data: Data([14, 16]), suggestedName: "../merged-ride.fit")
    }
}

@MainActor
struct ActivityMergeTests {
    private static let start = Date(timeIntervalSince1970: 1_790_000_000)

    /// Ten minutes long, starting `minute` minutes after the first.
    private func part(_ id: Int, minute: Double, sport: SportType = .ride, route: Bool = true,
                      change: (inout Activity) -> Void = { _ in }) -> Activity {
        var activity = ActivityStoreSelectionTests.activity(id, sport: sport, route: route)
        activity.startDate = Self.start.addingTimeInterval(minute * 60)
        activity.startDateLocal = activity.startDate
        activity.geometrySource = route ? .summary : .none
        activity.startCoordinate = route ? .init(latitude: 46, longitude: 8) : nil
        activity.endCoordinate = activity.startCoordinate
        change(&activity)
        return activity
    }

    private func service(_ source: ScriptedMergesSource) -> ActivityMergeService {
        let service = ActivityMergeService()
        service.session = { SyncFixtures.session() }
        service.obstacle = { nil }
        service.source = { _ in source }
        return service
    }

    private func model(_ parts: [Activity]) -> ActivityMergeModel {
        ActivityMergeModel(parts: parts, library: parts, sleep: { _ in })
    }

    private func submit(_ model: ActivityMergeModel, _ service: ActivityMergeService) async {
        await model.upload(model.request, metadata: model.metadata, using: service)
    }

    // MARK: Plan

    @Test func consecutiveActivitiesAreOrderedAndTotalled() {
        let plan = MergePlan([part(2, minute: 15), part(1, minute: 0)])
        #expect(plan.parts.map(\.id) == [1, 2])
        #expect(plan.blockers.isEmpty && plan.warnings.isEmpty)
        #expect(plan.gaps == [.init(after: 1, seconds: 300, meters: 0)])
        #expect(plan.elapsedTime == 25 * 60 && plan.movingTime == 1200 && plan.distance == 2000)
    }

    @Test func sizeManualAndTimeRulesBlock() {
        #expect(MergePlan([part(1, minute: 0)]).blockers == [.tooFew])
        #expect(MergePlan((0..<6).map { part($0 + 1, minute: Double($0) * 20) }).blockers == [.tooMany])
        let broken = MergePlan([part(1, minute: 0) { $0.manual = true }, part(2, minute: 15) { $0.elapsedTime = nil }])
        #expect(broken.blockers == [.manual(id: 1), .missingTime(id: 2)])
    }

    @Test func breaksOverlapsAndJumpsMatchTheWebLimits() {
        #expect(MergePlan([part(1, minute: 0), part(2, minute: 5)]).blockers == [.overlap(first: 1, second: 2)])
        // Exactly two hours and exactly a day are still inside the limits.
        #expect(MergePlan([part(1, minute: 0), part(2, minute: 130)]).warnings.isEmpty)
        #expect(MergePlan([part(1, minute: 0), part(2, minute: 131)]).warnings == [.longGap(after: 1, seconds: 7260)])
        #expect(MergePlan([part(1, minute: 0), part(2, minute: 1450)]).blockers.isEmpty)
        #expect(MergePlan([part(1, minute: 0), part(2, minute: 1451)]).blockers == [.gapTooLong(after: 1, seconds: 86460)])
        let far = MergePlan([part(1, minute: 0), part(2, minute: 15) { $0.startCoordinate = .init(latitude: 46.01, longitude: 8) }])
        #expect(far.warnings == [.jump(after: 1, meters: 1112)])
    }

    @Test func gpsAndLibraryRulesBlock() {
        #expect(MergePlan([part(1, minute: 0), part(2, minute: 15, route: false)]).blockers == [.mixedGPS])
        #expect(MergePlan([part(1, minute: 0), part(2, minute: 15) { $0.trainer = true }]).blockers == [.mixedGPS])
        #expect(MergePlan([part(1, minute: 0, route: false), part(2, minute: 15, route: false)]).blockers.isEmpty)
        let selected = [part(1, minute: 0), part(3, minute: 40)]
        #expect(MergePlan(selected, library: selected + [part(2, minute: 20)]).blockers == [.notConsecutive(between: [2])])
        #expect(MergePlan(selected, library: selected + [part(4, minute: 60)]).blockers.isEmpty)
    }

    @Test func warningsAndSportFollowTheParts() {
        let plan = MergePlan([
            part(1, minute: 0, sport: .run) { $0.isPrivate = true; $0.kudosCount = 3 },
            part(2, minute: 15, sport: .ride) { $0.totalPhotoCount = 2; $0.photoCount = 9; $0.commentCount = 1 },
        ])
        #expect(plan.sport == .run, "Equal time goes to the earliest sport")
        #expect(plan.warnings == [.mixedSports([.run, .ride]), .privatePart, .photos(2), .social(kudos: 3, comments: 1)])
        #expect(MergePlan([part(1, minute: 0, sport: .run), part(2, minute: 15) { $0.elapsedTime = 601 }]).sport == .ride)
    }

    @Test func defaultsJoinDistinctNamesAndDescriptions() {
        let plan = MergePlan([
            part(1, minute: 0) { $0.name = " Climb "; $0.description = "Up" },
            part(2, minute: 15) { $0.name = "Climb"; $0.description = "  " },
            part(3, minute: 30) { $0.name = "Descent"; $0.description = "Down" },
        ])
        #expect(plan.defaultName == "Climb + Descent" && plan.defaultDescription == "Up\n\nDown")
        let long = MergePlan([part(1, minute: 0) { $0.name = String(repeating: "a", count: 254) + "🚴🚴" }])
        #expect(long.defaultName.utf16.count == 254, "A surrogate pair is never split")
        #expect(MergePlan.gapText(300) == "5 min" && MergePlan.gapText(7200) == "2 h" && MergePlan.gapText(5400) == "1 h 30 min")
    }

    // MARK: Upload

    @Test func requestCarriesTheMetadataTheWebSends() async throws {
        let model = model([
            part(1, minute: 0) { $0.gearID = "b1"; $0.commute = true },
            part(2, minute: 15) { $0.gearID = "b2"; $0.hideFromHome = true },
        ])
        model.name = "  Tour  "
        let source = ScriptedMergesSource([.success(ScriptedMergesSource.state(.ready, activityID: "555"))])
        await submit(model, service(source))
        let request = try #require(await source.merges.first)
        #expect(request.activityIds == ["1", "2"] && request.name == "Tour" && request.sportType == .ride)
        #expect(request.gearID == "b1" && request.commute == false && request.hideFromHome == true)
        #expect(model.phase == .done(ScriptedMergesSource.state(.ready, activityID: "555")))
        #expect(!model.canSubmit(library: model.parts), "A finished merge cannot be sent again")
    }

    @Test func processingUploadsContinueAndSurviveTransientFailures() async {
        let model = model([part(1, minute: 0), part(2, minute: 15)])
        let source = ScriptedMergesSource([
            .success(ScriptedMergesSource.state(.processing)),
            .failure(APIClient.RequestError.transport("offline")),
            .success(ScriptedMergesSource.state(.ready, activityID: "555")),
        ])
        await submit(model, service(source))
        #expect(await source.merges.count == 1)
        #expect(await source.resumed.map(\.id) == ["900", "900"])
        #expect(model.phase == .done(ScriptedMergesSource.state(.ready, activityID: "555")) && model.errorText == nil)
    }

    @Test func anAcceptedUploadIsNeverReportedAsFailed() async {
        let model = model([part(1, minute: 0), part(2, minute: 15)])
        let source = ScriptedMergesSource([
            .success(ScriptedMergesSource.state(.processing)),
            .failure(APIClient.RequestError.server(code: "not_found", message: "Gone", status: 404, requestID: nil, retryable: false)),
        ])
        await submit(model, service(source))
        #expect(model.phase == .done(ScriptedMergesSource.state(.processing)))
    }

    @Test func refusalsKeepTheDraftButUnconfirmedUploadsCannotRepeat() async {
        let parts = [part(1, minute: 0), part(2, minute: 15)]
        let refused = model(parts)
        await submit(refused, service(ScriptedMergesSource([
            .failure(APIClient.RequestError.server(code: "merge_not_allowed", message: "Not consecutive", status: 422, requestID: nil, retryable: false)),
        ])))
        #expect(refused.phase == .review && refused.errorText?.string() == "Not consecutive")
        #expect(refused.canSubmit(library: parts))

        let limited = model(parts)
        await submit(limited, service(ScriptedMergesSource([.failure(APIClient.RequestError.rateLimited(retryAfter: 60, requestID: nil))])))
        #expect(!limited.canSubmit(library: parts) && limited.canSubmit(library: parts, now: .now.addingTimeInterval(61)))

        for error in [APIClient.RequestError.transport("timed out"), .decoding("truncated"), .unexpectedStatus(504)] {
            let unknown = model(parts)
            await submit(unknown, service(ScriptedMergesSource([.failure(error)])))
            #expect(unknown.phase == .review && unknown.needsStravaCheck && !unknown.canSubmit(library: parts))
        }
    }

    @Test func anAnswerForAnotherAccountIsDropped() async {
        let model = model([part(1, minute: 0), part(2, minute: 15)])
        let service = ActivityMergeService()
        service.session = { SyncFixtures.session() }
        let source = ScriptedMergesSource([.success(ScriptedMergesSource.state(.ready, activityID: "555"))],
            beforeAnswer: { await MainActor.run { service.session = { SyncFixtures.session(id: "bob") } } })
        service.source = { _ in source }
        await submit(model, service)
        #expect(model.phase == .review && model.needsStravaCheck)
    }

    @Test func missingPermissionOrConnectionSendsNothing() async {
        let parts = [part(1, minute: 0), part(2, minute: 15)]
        let source = ScriptedMergesSource([])
        let service = service(source)
        for obstacle in [ActivityMergeService.Obstacle.permission, .connection] {
            service.obstacle = { obstacle }
            let model = model(parts)
            model.submit(using: service, library: parts)
            #expect(model.phase == .review && model.errorText != nil)
        }
        #expect(await source.merges.isEmpty)
    }

    @Test func sharedFileKeepsOnlyASafeServerName() throws {
        let file = try ActivityMergeModel.write(.init(data: Data([14]), suggestedName: "../../merged-ride.fit"))
        #expect(file.url.lastPathComponent == "merged-ride.fit")
        #expect(file.url.deletingLastPathComponent().lastPathComponent == file.directory.lastPathComponent)
        let fallback = try ActivityMergeModel.write(.init(data: Data([14]), suggestedName: "Unknown"))
        #expect(fallback.url.lastPathComponent == "merged.fit")
        file.remove(); fallback.remove()
        #expect(!FileManager.default.fileExists(atPath: file.directory.path))
    }
}

nonisolated final class ActivityMergesURLProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var answer: (status: Int, headers: [String: String], body: Data) = (200, [:], Data())
    nonisolated(unsafe) static var request: URLRequest?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.request = request
        let answer = Self.answer
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: answer.status, httpVersion: nil,
            headerFields: answer.headers)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: answer.body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

@MainActor @Suite(.serialized)
struct ActivityMergesAPITests {
    private var api: ActivityMergesAPI {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ActivityMergesURLProtocol.self]
        return ActivityMergesAPI(baseURL: Fixtures.scope.deployment, token: "merge-token", session: URLSession(configuration: configuration))
    }

    @Test func fileUsesTheServerNameAndOutlastsTheServer() async throws {
        ActivityMergesURLProtocol.answer = (200, ["Content-Type": "application/vnd.ant.fit",
            "Content-Disposition": "attachment; filename=\"merged-1-2.fit\""], Data([14, 16, 0]))
        let file = try await api.file(.init(activityIds: ["1", "2"], sportType: .ride))
        #expect(file.data == Data([14, 16, 0]) && file.suggestedName == "merged-1-2.fit")
        let request = try #require(ActivityMergesURLProtocol.request)
        #expect(request.url?.path == "/api/v1/activity-merges/file" && request.httpMethod == "POST")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer merge-token")
        #expect(request.timeoutInterval > 60, "The route may run for 60 seconds")
    }

    @Test func fileErrorsUseTheSharedEnvelope() async throws {
        ActivityMergesURLProtocol.answer = (422, [:],
            Data(#"{"error":{"code":"merge_not_allowed","message":"Overlap","requestId":"r1","retryable":false}}"#.utf8))
        await #expect { try await api.file(.init(activityIds: ["1", "2"], sportType: nil)) } throws: { error in
            guard case APIClient.RequestError.server(let code, let message, 422, _, false, _) = error else { return false }
            return code == "merge_not_allowed" && message == "Overlap"
        }
    }

    @Test func continuationTargetsTheUploadAndRejectsUnsafeIDs() async throws {
        ActivityMergesURLProtocol.answer = (200, [:], StreamFixtures.envelope(
            #"{"upload_id":"900","status":"ready","activity_id":"555","error":null,"duplicate_of":null,"metadata_applied":true}"#))
        let metadata = ActivityMapAPI.MergedActivityMetadata(name: "Tour", description: "", sportType: .ride, commute: nil, hideFromHome: nil, gearID: nil)
        let state = try await api.resume(uploadID: "900", metadata: metadata)
        #expect(state.status == .ready && state.activityID == "555")
        #expect(ActivityMergesURLProtocol.request?.url?.path == "/api/v1/activity-merges/uploads/900")
        await #expect(throws: APIClient.RequestError.self) { try await api.resume(uploadID: "9/../x", metadata: metadata) }
    }
}
