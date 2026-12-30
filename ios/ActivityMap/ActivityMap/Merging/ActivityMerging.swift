import Foundation
import Observation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// Runs merge requests for the signed-in account.
@MainActor @Observable
final class ActivityMergeService {
    @ObservationIgnored var session: () -> SyncSession? = { nil }
    enum Obstacle { case permission, connection }
    /// Merging creates an activity on Strava, so it needs what editing needs.
    @ObservationIgnored var obstacle: () -> Obstacle? = { .connection }
    @ObservationIgnored var source: (SyncSession) -> any ActivityMergesSource = {
        ActivityMergesAPI(baseURL: $0.deployment, token: $0.token)
    }

    func unavailableReason(locale: Locale = .current) -> LocalizedStringResource? {
        switch obstacle() {
        case .permission: AppMessages.mergeBlockPermission(locale: locale)
        case .connection: AppMessages.mergeBlockConnection(locale: locale)
        case nil: nil
        }
    }

    /// An answer for another account is dropped.
    fileprivate func perform<T: Sendable>(_ operation: (any ActivityMergesSource) async throws -> T) async throws -> T {
        guard let captured = session() else { throw CancellationError() }
        let result = try await operation(source(captured))
        try Task.checkCancellation()
        guard session()?.scope == captured.scope else { throw CancellationError() }
        return result
    }
}

private struct ActivityMergingKey: EnvironmentKey {
    static let defaultValue: ActivityMergeService? = nil
}
private struct BeginActivityMergeKey: EnvironmentKey {
    static let defaultValue: (([Activity]) -> Void)? = nil
}
extension EnvironmentValues {
    var activityMerging: ActivityMergeService? {
        get { self[ActivityMergingKey.self] }
        set { self[ActivityMergingKey.self] = newValue }
    }
    /// Opens the merge in the shell, which outlives the selection it came from.
    var beginActivityMerge: (([Activity]) -> Void)? {
        get { self[BeginActivityMergeKey.self] }
        set { self[BeginActivityMergeKey.self] = newValue }
    }
}

/// One merge from review to cleanup. The parts are captured when it opens:
/// later selection changes, and the originals disappearing as they are deleted
/// on Strava, change neither the request nor the checklist.
@MainActor @Observable
final class ActivityMergeModel: Identifiable {
    enum Phase: Equatable {
        case review
        /// `processing` once Strava accepted the upload.
        case uploading(processing: Bool)
        case done(ActivityMapAPI.MergeUploadState)
    }

    let id = UUID()
    let parts: [Activity]
    var name: String
    var description: String
    var sport: SportType
    private(set) var phase = Phase.review
    private(set) var errorText: PresentationText?
    private(set) var retryAt: Date?
    /// The upload may have reached Strava. Sending it again could create a
    /// second activity, so this draft cannot be submitted any more.
    private(set) var needsStravaCheck = false
    private(set) var isPreparingFile = false
    private(set) var fileError: PresentationText?
    var file: ActivityGPXFile?

    @ObservationIgnored private var work: Task<Void, Never>?
    @ObservationIgnored private var fileWork: Task<Void, Never>?
    @ObservationIgnored private let sleep: @Sendable (TimeInterval) async throws -> Void
    /// The server already waits per request; web follows an upload as long.
    static let maximumContinuations = 8

    init(parts: [Activity], library: [Activity],
         sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }) {
        let plan = MergePlan(parts, library: library)
        self.parts = plan.parts
        name = plan.defaultName
        description = plan.defaultDescription
        sport = plan.sport
        self.sleep = sleep
    }

    var isUploading: Bool { if case .uploading = phase { true } else { false } }

    func plan(library: [Activity]) -> MergePlan { MergePlan(parts, library: library) }

    func validationMessage(locale: Locale) -> LocalizedStringResource? {
        if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return AppMessages.activityEditValidationName(locale: locale) }
        if name.utf16.count > 255 { return AppMessages.activityEditNameLength(255, locale: locale) }
        if description.utf16.count > 10_000 { return AppMessages.activityEditDescriptionLength(10_000, locale: locale) }
        return nil
    }

    func canSubmit(library: [Activity], now: Date = .now) -> Bool {
        phase == .review && !needsStravaCheck && validationMessage(locale: .current) == nil
            && plan(library: library).blockers.isEmpty && (retryAt.map { $0 <= now } ?? true)
    }

    var request: ActivityMapAPI.MergeActivitiesRequest {
        let metadata = metadata
        return .init(name: metadata.name, description: metadata.description, sportType: metadata.sportType,
                     commute: metadata.commute, hideFromHome: metadata.hideFromHome, gearID: metadata.gearID,
                     activityIds: activityIDs)
    }

    var metadata: ActivityMapAPI.MergedActivityMetadata {
        .init(name: name.trimmingCharacters(in: .whitespacesAndNewlines), description: description,
              sportType: apiSport, commute: parts.allSatisfy { $0.commute == true },
              hideFromHome: parts.contains { $0.hideFromHome == true },
              gearID: parts.first?.gearID.flatMap { $0.isEmpty ? nil : $0 })
    }

    private var activityIDs: [String] { parts.map { String($0.id) } }
    /// Both enums are generated from the same sport list.
    private var apiSport: ActivityMapAPI.SportType { .init(rawValue: sport.rawValue) ?? .workout }

    func submit(using service: ActivityMergeService, library: [Activity]) {
        guard work == nil, canSubmit(library: library) else { return }
        if let reason = service.unavailableReason() { errorText = .localized(reason); return }
        phase = .uploading(processing: false)
        errorText = nil; retryAt = nil
        let request = request, metadata = metadata
        work = Task {
            // Leaving the app should not cut off an answer that is on its way.
            #if canImport(UIKit)
            let background = UIApplication.shared.beginBackgroundTask()
            defer { UIApplication.shared.endBackgroundTask(background) }
            #endif
            defer { work = nil }
            await upload(request, metadata: metadata, using: service)
        }
    }

    /// Test seam and body of `submit`.
    func upload(_ request: ActivityMapAPI.MergeActivitiesRequest, metadata: ActivityMapAPI.MergedActivityMetadata,
                using service: ActivityMergeService) async {
        phase = .uploading(processing: false)
        var state: ActivityMapAPI.MergeUploadState
        do {
            state = try await service.perform { try await $0.merge(request) }
        } catch {
            fail(error)
            return
        }
        // Strava has the file now. Whatever goes wrong while waiting, the honest
        // answer is that it is still processing, never that the merge failed.
        phase = .uploading(processing: true)
        for _ in 0..<Self.maximumContinuations where state.status == .processing {
            let uploadID = state.uploadID
            do {
                state = try await service.perform { try await $0.resume(uploadID: uploadID, metadata: metadata) }
            } catch is CancellationError {
                break
            } catch {
                let facts = APIClient.errorFacts(for: error)
                guard facts.serverRetryable != false, !facts.authenticationRejected,
                      (facts.retryAfter ?? 0) <= 30 else { break }
                do { try await sleep(facts.retryAfter ?? 3) } catch { break }
            }
        }
        phase = .done(state)
    }

    private func fail(_ error: Error) {
        phase = .review
        guard let error = error as? APIClient.RequestError else {
            errorText = .localized(AppMessages.mergeErrorUnconfirmed())
            needsStravaCheck = true
            return
        }
        retryAt = error.facts.retryAfter.map { .now.addingTimeInterval($0) }
        switch error {
        case .rateLimited:
            errorText = .localized(AppMessages.mergeErrorRateLimited())
        case .server(_, let message, let status, _, _, _) where status < 500 || status == 503:
            // Refused before anything was uploaded; the draft stays usable.
            errorText = .verbatim(message)
        case .encoding:
            errorText = .verbatim(error.description)
        default:
            errorText = .localized(AppMessages.mergeErrorUnconfirmed())
            needsStravaCheck = true
        }
    }

    func prepareFile(using service: ActivityMergeService) {
        guard !isPreparingFile, file == nil else { return }
        if let reason = service.unavailableReason() { fileError = .localized(reason); return }
        isPreparingFile = true; fileError = nil
        let request = ActivityMapAPI.MergeFileRequest(activityIds: activityIDs, sportType: apiSport)
        fileWork = Task {
            defer { isPreparingFile = false; fileWork = nil }
            do {
                let download = try await service.perform { try await $0.file(request) }
                file = try Self.write(download)
            } catch is CancellationError {
            } catch APIClient.RequestError.rateLimited {
                fileError = .localized(AppMessages.mergeErrorRateLimited())
            } catch APIClient.RequestError.server(_, let message, _, _, _, _) {
                fileError = .verbatim(message)
            } catch {
                fileError = .localized(AppMessages.mergeErrorFile())
            }
        }
    }

    func reportFileError(_ error: Error) { fileError = .verbatim(error.localizedDescription) }

    static func write(_ download: APIClient.File, in root: URL = FileManager.default.temporaryDirectory) throws -> ActivityGPXFile {
        // The name comes from the server: keep its last component only.
        let suggested = (download.suggestedName ?? "").split(separator: "/").last.map(String.init) ?? ""
        let name = suggested.lowercased().hasSuffix(".fit") && !suggested.hasPrefix(".") ? suggested : "merged.fit"
        let directory = root.appendingPathComponent("activitymap-merge-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = ActivityGPXFile(url: directory.appendingPathComponent(name), directory: directory)
        try download.data.write(to: file.url, options: .atomic)
        return file
    }

    /// For account changes: nothing of this merge may be shown afterwards.
    func cancel() {
        work?.cancel()
        fileWork?.cancel()
        file = nil
    }
}
