import Foundation

/// Why ActivityMap connects to Strava and what the requested `read`,
/// `activity:read`, `activity:read_all` and `activity:write` scopes are for. Mirrors the web
/// adapter through the shared presentation catalog.
enum StravaConnectCopy {
    static let purpose = String(localized: AppMessages.connectPurpose())
    static let permissions = String(localized: AppMessages.connectPermissions())
    static let failure = String(localized: AppMessages.connectFailed())
}

/// What a limited Strava grant leaves out (issue #303). Mirrors
/// `stravaPermissionNotes` in `src/lib/strava-permissions.ts`.
enum StravaPermissionsCopy {
    static let reconnect = String(localized: AppMessages.permissionReconnect())

    static func isLimited(_ permissions: ActivityMapAPI.StravaPermissions?) -> Bool {
        guard let permissions else { return false }
        return permissions.activities != .all || !permissions.edit
    }

    static func notes(_ permissions: ActivityMapAPI.StravaPermissions?) -> [String] {
        guard let permissions else { return [] }
        var notes: [String] = []
        switch permissions.activities {
        case .none:
            notes.append(String(localized: AppMessages.permissionNone()))
        case .public:
            notes.append(String(localized: AppMessages.permissionPublic()))
        case .all:
            break
        }
        if !permissions.edit {
            notes.append(String(localized: AppMessages.permissionEdit()))
        }
        return notes
    }
}

/// Synthetic `<athlete>@strava.local` fallback addresses are an implementation
/// detail, not account identity.
func displayEmail(_ email: String?) -> String? {
    guard let email, !email.lowercased().hasSuffix("@strava.local") else { return nil }
    return email
}

/// What the shell-level connection prompt says for a sync status that needs
/// Strava, or `nil` when browsing can continue.
struct StravaConnectPrompt: Equatable {
    enum Recovery: Equatable { case connect, verifySession }
    let localizedTitle: LocalizedStringResource
    let localizedMessage: LocalizedStringResource
    var title: String { String(localized: localizedTitle) }
    var message: String { String(localized: localizedMessage) }
    let recovery: Recovery

    init?(status: SyncController.Status?, authStatus: AuthController.Status? = nil) {
        // A saved token whose verification failed is not a failed OAuth grant.
        // Keep cached browsing available; recover here only when the shell is blocked.
        if case .sessionRestoreFailed(let reason) = authStatus,
           status == .signedOut || status == .expired || status == .disconnected {
            localizedTitle = AppMessages.connectVerifyTitle()
            localizedMessage = AppMessages.connectVerifyMessage(reason)
            recovery = .verifySession
            return
        }
        recovery = .connect
        switch status {
        case .signedOut:
            localizedTitle = AppMessages.connectTitle()
            localizedMessage = AppMessages.connectPurpose()
        case .expired:
            localizedTitle = AppMessages.connectExpiredTitle()
            localizedMessage = AppMessages.connectExpiredMessage()
        case .disconnected:
            localizedTitle = AppMessages.connectDisconnectedTitle()
            localizedMessage = AppMessages.connectDisconnectedMessage()
        default:
            return nil
        }
    }
}
