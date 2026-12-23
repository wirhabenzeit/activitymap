import Foundation
import Testing
@testable import ActivityMap

/// The signed-in rows of the matrix the web runs in `export-actions.test.ts`.
struct SelectionActionsTests {
    private struct Fixture: Decodable {
        struct Principal: Decodable {
            struct Permissions: Decodable { let edit: Bool }
            let isGuest: Bool
            let stravaConnected: Bool
            let permissions: Permissions?
        }
        struct Case: Decodable {
            struct Expected: Decodable { let available: Bool; let reason: String }
            let id: String
            let principal: String
            let combine: Bool
            let selectedCount: Int
            let matchedCount: Int
            let expected: Expected
        }
        let version: Int
        let principals: [String: Principal]
        let archiveCases: [Case]
        let mergeCases: [Case]

        static func load() throws -> Self {
            let url = URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent().deletingLastPathComponent()
                .appending(path: "shared/parity/export-actions.v2.json")
            let decoder = JSONDecoder()
            decoder.keyDecodingStrategy = .convertFromSnakeCase
            return try decoder.decode(Self.self, from: Data(contentsOf: url))
        }

        /// The native app has no guest session.
        func signedIn(_ cases: [Case]) throws -> [(Case, Principal)] {
            try cases.compactMap { row in
                // Principal keys are data, but the strategy converts them too.
                let key = row.principal.split(separator: "_").enumerated()
                    .map { $0.offset == 0 ? String($0.element) : $0.element.capitalized }.joined()
                let principal = try #require(principals[row.principal] ?? principals[key], "\(row.id)")
                return principal.isGuest ? nil : (row, principal)
            }
        }
    }

    @Test func archiveRowsMatchTheSharedMatrix() throws {
        let fixture = try Fixture.load()
        #expect(fixture.version == 2)
        let rows = try fixture.signedIn(fixture.archiveCases)
        #expect(rows.count >= 9)
        for (row, principal) in rows {
            let reason = SelectionArchiveAvailability.reason(storedLibrary: principal.stravaConnected, combine: row.combine,
                                                             selected: row.selectedCount, matched: row.matchedCount)
            #expect(reason.rawValue == row.expected.reason, "\(row.id)")
            #expect((reason == .available) == row.expected.available, "\(row.id)")
        }
    }

    @Test func mergeRowsMatchTheSharedMatrix() throws {
        let fixture = try Fixture.load()
        let rows = try fixture.signedIn(fixture.mergeCases)
        #expect(rows.count >= 9)
        for (row, principal) in rows {
            let canEdit = principal.stravaConnected && principal.permissions?.edit != false
            let reason = SelectionMergeAvailability.reason(canEdit: canEdit, combine: row.combine,
                                                           selected: row.selectedCount, matched: row.matchedCount)
            #expect(reason.rawValue == row.expected.reason, "\(row.id)")
            #expect((reason == .available) == row.expected.available, "\(row.id)")
        }
    }
}
