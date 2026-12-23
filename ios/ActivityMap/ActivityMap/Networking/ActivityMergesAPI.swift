import Foundation

nonisolated protocol ActivityMergesSource: Sendable {
    func merge(_ request: ActivityMapAPI.MergeActivitiesRequest) async throws -> ActivityMapAPI.MergeUploadState
    /// Continue an upload Strava is still processing, with the same metadata.
    func resume(uploadID: String, metadata: ActivityMapAPI.MergedActivityMetadata) async throws -> ActivityMapAPI.MergeUploadState
    /// The merged FIT file, without uploading it.
    func file(_ request: ActivityMapAPI.MergeFileRequest) async throws -> APIClient.File
}

nonisolated struct ActivityMergesAPI: ActivityMergesSource {
    /// The server reads every part, builds and uploads the file and waits for
    /// Strava, for up to 60 seconds. Giving up earlier would lose the answer
    /// about an activity that was created.
    static let timeout: TimeInterval = 90

    let baseURL: URL
    let token: String
    var session: URLSession = .shared

    func merge(_ request: ActivityMapAPI.MergeActivitiesRequest) async throws -> ActivityMapAPI.MergeUploadState {
        try await APIClient.post("/api/v1/activity-merges", body: request, bearerToken: token,
            baseURL: baseURL, session: session, timeout: Self.timeout, as: ActivityMapAPI.MergeUploadState.self)
    }

    func resume(uploadID: String, metadata: ActivityMapAPI.MergedActivityMetadata) async throws -> ActivityMapAPI.MergeUploadState {
        guard !uploadID.isEmpty, uploadID.allSatisfy({ $0.isASCII && $0.isNumber }) else {
            throw APIClient.RequestError.encoding("Invalid upload ID")
        }
        return try await APIClient.post("/api/v1/activity-merges/uploads/\(uploadID)", body: metadata, bearerToken: token,
            baseURL: baseURL, session: session, timeout: Self.timeout, as: ActivityMapAPI.MergeUploadState.self)
    }

    func file(_ request: ActivityMapAPI.MergeFileRequest) async throws -> APIClient.File {
        try await APIClient.postFile("/api/v1/activity-merges/file", body: request, bearerToken: token,
            baseURL: baseURL, session: session, timeout: Self.timeout)
    }
}
