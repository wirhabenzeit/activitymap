import Foundation

/// The order of an account deletion: the server must confirm the account is
/// gone before anything is cleared on the device. A failed or offline request
/// therefore leaves the local cache untouched and lets the person retry.
///
/// Once the server confirms, the deletion is final. `deletionConfirmed` runs
/// before local cleanup so a local failure can still be presented as such
/// rather than as a failed deletion.
@MainActor
struct AccountDeletion {
    var deleteAccount: () async throws -> Void
    var clearLocalData: () async throws -> Void
    var deletionConfirmed: () -> Void = {}

    /// Runs the server request unless an earlier attempt already confirmed it,
    /// then clears the device's data. Local cleanup is retryable on its own.
    func run(alreadyDeleted: Bool) async throws {
        if !alreadyDeleted {
            try await deleteAccount()
            deletionConfirmed()
        }
        try await clearLocalData()
    }
}
