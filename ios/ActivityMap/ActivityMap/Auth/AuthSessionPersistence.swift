import Foundation

/// Credential storage used by `AuthController`. Production keeps the bearer
/// token in the Keychain and the confirmed identity in `UserDefaults`; tests
/// can supply an in-memory copy so verification cancellation is exercised
/// without touching the simulator Keychain.
struct AuthSessionPersistence {
    var loadToken: @MainActor () -> String?
    var saveToken: @MainActor (String) throws -> Void
    var clearToken: @MainActor () -> Void
    var loadIdentity: @MainActor (String, URL) -> ActivityMapAPI.CurrentUser?
    var saveIdentity: @MainActor (ActivityMapAPI.CurrentUser, String, URL) throws -> Void
    var clearIdentity: @MainActor () -> Void

    static let live = AuthSessionPersistence(
        loadToken: { SessionStore.load() },
        saveToken: { try SessionStore.save($0) },
        clearToken: { SessionStore.clear() },
        loadIdentity: { token, deployment in
            SessionIdentityStore.load(token: token, deployment: deployment)
        },
        saveIdentity: { user, token, deployment in
            try SessionIdentityStore.save(user, token: token, deployment: deployment)
        },
        clearIdentity: { SessionIdentityStore.clear() })
}
