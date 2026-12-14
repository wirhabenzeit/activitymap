import Testing
@testable import ActivityMap

/// The gate between a server-confirmed deletion and local cleanup. Local data
/// must remain untouched when the account request fails, and a confirmed
/// deletion must stay final even when cleanup then fails.
@MainActor
struct AccountDeletionTests {
    private struct DeletionError: Error {}
    private struct CleanupError: Error {}

    @Test func failedDeletionLeavesLocalDataUntouched() async {
        var events: [String] = []
        let deletion = AccountDeletion(
            deleteAccount: { events.append("delete"); throw DeletionError() },
            clearLocalData: { events.append("clear") },
            deletionConfirmed: { events.append("confirmed") })
        await #expect(throws: DeletionError.self) {
            try await deletion.run(alreadyDeleted: false)
        }
        #expect(events == ["delete"])
    }

    @Test func confirmedDeletionClearsLocalDataOnce() async throws {
        var events: [String] = []
        let deletion = AccountDeletion(
            deleteAccount: { events.append("delete") },
            clearLocalData: { events.append("clear") },
            deletionConfirmed: { events.append("confirmed") })
        try await deletion.run(alreadyDeleted: false)
        #expect(events == ["delete", "confirmed", "clear"])
    }

    @Test func retryAfterConfirmedDeletionSkipsTheServer() async throws {
        var events: [String] = []
        let deletion = AccountDeletion(
            deleteAccount: { events.append("delete") },
            clearLocalData: { events.append("clear") },
            deletionConfirmed: { events.append("confirmed") })
        try await deletion.run(alreadyDeleted: true)
        #expect(events == ["clear"])
    }

    @Test func confirmedDeletionStaysFinalWhenLocalCleanupFails() async {
        var confirmed = false
        let deletion = AccountDeletion(
            deleteAccount: {},
            clearLocalData: { throw CleanupError() },
            deletionConfirmed: { confirmed = true })
        await #expect(throws: CleanupError.self) {
            try await deletion.run(alreadyDeleted: false)
        }
        #expect(confirmed)
    }
}
