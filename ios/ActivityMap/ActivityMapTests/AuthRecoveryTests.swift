import Foundation
import Testing
@testable import ActivityMap

/// In-memory replacement for the Keychain/UserDefaults pair so restore tests
/// do not depend on simulator code signing.
@MainActor
final class MemoryAuthSessions {
    private(set) var token: String?
    private(set) var identity: ActivityMapAPI.CurrentUser?

    init(token: String?, identity: ActivityMapAPI.CurrentUser?) {
        self.token = token
        self.identity = identity
    }

    var persistence: AuthSessionPersistence {
        AuthSessionPersistence(
            loadToken: { [weak self] in self?.token },
            saveToken: { [weak self] in self?.token = $0 },
            clearToken: { [weak self] in self?.token = nil },
            loadIdentity: { [weak self] token, _ in
                self?.token == token ? self?.identity : nil
            },
            saveIdentity: { [weak self] user, token, _ in
                guard self?.token == token else { return }
                self?.identity = user
            },
            clearIdentity: { [weak self] in self?.identity = nil })
    }
}

/// Suspends `/me` so a test can cancel the scene task and deliver a late
/// answer deterministically.
actor VerificationGate {
    private var hold = false
    private var user: ActivityMapAPI.CurrentUser
    private var failure: APIClient.RequestError?
    private var response: CheckedContinuation<ActivityMapAPI.CurrentUser, Error>?
    private var requested: CheckedContinuation<Void, Never>?
    private var heldRequests = 0
    private(set) var requests = 0

    init(_ user: ActivityMapAPI.CurrentUser) { self.user = user }

    func setHold(_ hold: Bool) { self.hold = hold }
    func setFailure(_ failure: APIClient.RequestError?) { self.failure = failure }

    func verify() async throws -> ActivityMapAPI.CurrentUser {
        requests += 1
        if !hold {
            if let failure { throw failure }
            return user
        }
        return try await withCheckedThrowingContinuation { continuation in
            response = continuation
            heldRequests += 1
            requested?.resume()
            requested = nil
        }
    }

    func waitForRequest() async {
        if heldRequests > 0 { return }
        await withCheckedContinuation { requested = $0 }
    }

    var isHoldingResponse: Bool { response != nil }

    func succeed(_ user: ActivityMapAPI.CurrentUser) {
        response?.resume(returning: user)
        response = nil
    }

    func fail(_ error: Error) {
        response?.resume(throwing: error)
        response = nil
    }
}

/// Session restore, sign-in callback and permission states (issue #303).
@MainActor
struct AuthRecoveryTests {
    private func callback(_ query: String) -> URL {
        URL(string: "activitymap://auth/callback?\(query)")!
    }

    @Test func aMatchingCodeCallbackCompletesTheAttempt() {
        #expect(AuthController.parseCallback(callback("code=c1&state=s1"), expectedState: "s1") == .code("c1"))
    }

    @Test func decliningOnStravaIsACancellationNotAFailure() {
        #expect(AuthController.parseCallback(callback("error=access_denied&state=s1"), expectedState: "s1") == .declined)
    }

    @Test func serverErrorsKeepTheirCodeAndRequestID() {
        let result = AuthController.parseCallback(
            callback("error=server_error&state=s1&request_id=req-1"), expectedState: "s1")
        #expect(result == .failure(.provider(code: "server_error", requestID: "req-1")))
    }

    @Test func aCallbackForAnotherAttemptNeverEndsOrCompletesThisOne() {
        #expect(AuthController.parseCallback(callback("code=c1&state=other"), expectedState: "s1") == .failure(.stateMismatch))
        #expect(AuthController.parseCallback(callback("error=access_denied&state=other"), expectedState: "s1") == .failure(.stateMismatch))
        #expect(AuthController.parseCallback(callback("error=access_denied"), expectedState: "s1") == .failure(.missingCodeOrState))
        #expect(AuthController.parseCallback(callback("state=s1"), expectedState: "s1") == .failure(.missingCodeOrState))
    }

    @Test func restoreFailuresUseShortCopyAndTheServersRetryTime() {
        let offline = AuthController.userMessage(for: APIClient.RequestError.transport("The Internet connection appears to be offline."))
        #expect(offline.contains("couldn’t be reached"))
        #expect(!offline.contains("Internet connection appears"))

        let busy = APIClient.RequestError.rateLimited(retryAfter: 120, requestID: "req-2")
        #expect(AuthController.userMessage(for: busy).hasPrefix("ActivityMap is busy. Try again after"))
        #expect(AuthController.retryAfter(busy) == 120)

        let unavailable = APIClient.RequestError.serviceUnavailable(retryAfter: nil, requestID: "req-3")
        #expect(AuthController.userMessage(for: unavailable).contains("in a moment"))
        #expect(AuthController.userMessage(for: unavailable).contains("req-3"))
        #expect(AuthController.retryAfter(unavailable) == nil)
    }

    @Test func cancellingSuspendedVerificationKeepsTheConfirmedAccountWithoutAnError() async throws {
        let session = SyncFixtures.session()
        let credentials = MemoryAuthSessions(token: session.token, identity: session.user)
        let gate = VerificationGate(session.user)
        let auth = AuthController(
            persistence: credentials.persistence,
            verifySession: { _ in try await gate.verify() })
        await auth.restoreSession()
        #expect(auth.status == .signedIn(session.user))

        await gate.setHold(true)
        let restore = Task { await auth.restoreSession() }
        await gate.waitForRequest()
        #expect(auth.isRestoringSession)
        restore.cancel()
        await gate.fail(CancellationError())
        await restore.value

        #expect(auth.status == .signedIn(session.user))
        #expect(auth.currentUser == session.user)
        #expect(auth.restoreRetryAt == nil)
        #expect(!auth.isRestoringSession)
        #expect(credentials.token == session.token)
    }

    @Test func aLateVerifiedAnswerCannotReplaceACancelledSession() async throws {
        let session = SyncFixtures.session()
        let replacement = SyncFixtures.session(id: "bob").user
        let credentials = MemoryAuthSessions(token: session.token, identity: session.user)
        let gate = VerificationGate(session.user)
        let auth = AuthController(
            persistence: credentials.persistence,
            verifySession: { _ in try await gate.verify() })
        await auth.restoreSession()

        await gate.setHold(true)
        let restore = Task { await auth.restoreSession() }
        await gate.waitForRequest()
        restore.cancel()
        // A transport that ignores cancellation must still not apply the answer.
        await gate.succeed(replacement)
        await restore.value

        #expect(auth.status == .signedIn(session.user))
        #expect(auth.currentUser == session.user)
        #expect(credentials.identity == session.user)
    }

    @Test func foregroundVerificationStartsBeforeACancelledRequestUnwinds() async throws {
        let session = SyncFixtures.session()
        let replacement = SyncFixtures.session(id: "bob").user
        let credentials = MemoryAuthSessions(token: session.token, identity: session.user)
        let gate = VerificationGate(session.user)
        let auth = AuthController(
            persistence: credentials.persistence,
            verifySession: { _ in try await gate.verify() })
        await auth.restoreSession()

        await gate.setHold(true)
        let abandoned = Task { await auth.restoreSession() }
        await gate.waitForRequest()
        let verifications = await gate.requests
        abandoned.cancel()

        // Foreground verifies while the cancelled transport is still held.
        await gate.setHold(false)
        let foreground = Task { await auth.restoreSession() }
        await foreground.value
        #expect(await gate.requests == verifications + 1)
        #expect(await gate.isHoldingResponse)
        #expect(auth.status == .signedIn(session.user))

        // The abandoned answer arriving later cannot replace the account.
        await gate.succeed(replacement)
        await abandoned.value
        #expect(auth.status == .signedIn(session.user))
        #expect(auth.currentUser == session.user)
        #expect(credentials.identity == session.user)
    }

    @Test func aLateVerifiedAnswerCannotRestoreASignedOutAccount() async throws {
        let session = SyncFixtures.session()
        let credentials = MemoryAuthSessions(token: session.token, identity: session.user)
        let gate = VerificationGate(session.user)
        let auth = AuthController(
            persistence: credentials.persistence,
            verifySession: { _ in try await gate.verify() })
        await auth.restoreSession()

        await gate.setHold(true)
        let restore = Task { await auth.restoreSession() }
        await gate.waitForRequest()
        auth.invalidateSession(token: session.token)
        await gate.succeed(session.user)
        await restore.value

        #expect(auth.status == .signedOut)
        #expect(auth.currentUser == nil)
        #expect(credentials.token == nil)
    }

    @Test func transientVerificationFailureStillReportsRecovery() async throws {
        let session = SyncFixtures.session()
        let credentials = MemoryAuthSessions(token: session.token, identity: session.user)
        let gate = VerificationGate(session.user)
        await gate.setFailure(.transport("The Internet connection appears to be offline."))
        let auth = AuthController(
            persistence: credentials.persistence,
            verifySession: { _ in try await gate.verify() })
        await auth.restoreSession()

        guard case .sessionRestoreFailed(let message) = auth.status else {
            Issue.record("Expected a restorable verification failure")
            return
        }
        #expect(message.contains("couldn’t be reached"))
        #expect(credentials.token == session.token)
        #expect(auth.currentUser == session.user)
    }

    @Test func rejectedVerificationStillClearsTheRejectedSession() async throws {
        let session = SyncFixtures.session()
        let credentials = MemoryAuthSessions(token: session.token, identity: session.user)
        let gate = VerificationGate(session.user)
        await gate.setFailure(.server(code: "not_authenticated", message: "Expired", status: 401,
                                      requestID: "r", retryable: false))
        let auth = AuthController(
            persistence: credentials.persistence,
            verifySession: { _ in try await gate.verify() })
        await auth.restoreSession()

        #expect(auth.status == .signedOut)
        #expect(auth.currentUser == nil)
        #expect(credentials.token == nil && credentials.identity == nil)
    }

    @Test func limitedGrantsAreExplainedAndUnknownGrantsAreNot() {
        let full = ActivityMapAPI.StravaPermissions(activities: .all, edit: true)
        #expect(!StravaPermissionsCopy.isLimited(full))
        #expect(StravaPermissionsCopy.notes(full).isEmpty)

        let publicOnly = ActivityMapAPI.StravaPermissions(activities: .public, edit: false)
        #expect(StravaPermissionsCopy.isLimited(publicOnly))
        #expect(StravaPermissionsCopy.notes(publicOnly).count == 2)

        let nothing = ActivityMapAPI.StravaPermissions(activities: .none, edit: true)
        #expect(StravaPermissionsCopy.notes(nothing).first == "No activities are shared.")

        #expect(!StravaPermissionsCopy.isLimited(nil))
        #expect(StravaPermissionsCopy.notes(nil).isEmpty)
    }

    @Test func savedSessionFailureNamesTheReason() {
        let prompt = StravaConnectPrompt(status: .signedOut, authStatus: .sessionRestoreFailed("ActivityMap is busy. Try again in a moment."))
        #expect(prompt?.message.contains("ActivityMap is busy") == true)
    }
}
