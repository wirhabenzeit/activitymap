import Foundation
import Testing
import zlib
@testable import ActivityMap

@MainActor
struct ActivityGPXArchiveTests {
    /// Reads the archive through its central directory, as unzip tools do.
    private func entries(_ data: Data) throws -> [(name: String, text: String)] {
        let bytes = [UInt8](data)
        func number(_ offset: Int, _ count: Int) -> Int { (0..<count).reduce(0) { $0 | Int(bytes[offset + $1]) << (8 * $1) } }
        let end = bytes.count - 22
        try #require(number(end, 4) == 0x0605_4b50)
        var cursor = number(end + 16, 4)
        #expect(cursor + number(end + 12, 4) == end)
        return try (0..<number(end + 10, 2)).map { _ in
            try #require(number(cursor, 4) == 0x0201_4b50)
            let method = number(cursor + 10, 2), checksum = number(cursor + 16, 4)
            let compressed = number(cursor + 20, 4), size = number(cursor + 24, 4), nameLength = number(cursor + 28, 2)
            let local = number(cursor + 42, 4)
            let name = String(decoding: bytes[(cursor + 46)..<(cursor + 46 + nameLength)], as: UTF8.self)
            try #require(number(local, 4) == 0x0403_4b50)
            // The local header repeats the version-to-name-length fields.
            #expect(bytes[(local + 4)..<(local + 28)] == bytes[(cursor + 6)..<(cursor + 30)])
            let start = local + 30 + nameLength
            let stored = Data(bytes[start..<(start + compressed)])
            let content = method == 8 ? try (stored as NSData).decompressed(using: .zlib) as Data : stored
            #expect(content.count == size)
            #expect(content.withUnsafeBytes { Int(crc32_z(0, $0.bindMemory(to: Bytef.self).baseAddress, $0.count)) } == checksum)
            cursor += 46 + nameLength
            return (name, String(decoding: content, as: UTF8.self))
        }
    }

    private func export(_ activities: [Activity], summaries: [Int: CachedStreamSummary] = [:]) async throws -> (ActivityGPXFile?, ActivityGPXArchive.Summary) {
        let archive = try ActivityGPXArchive(date: Date(timeIntervalSince1970: 1_790_000_000))
        for activity in activities {
            try await archive.add(ActivityGPX(activity: activity), startDateLocal: activity.startDateLocal, summary: summaries[activity.id])
        }
        return (try await archive.finish(), await archive.summary)
    }

    @Test func archiveContainsOneDocumentPerRouteAndReportsTheRest() async throws {
        var named = ActivityStoreSelectionTests.activity(2)
        named.name = "Zürich / Üetliberg"
        let sampled = ActivityStoreSelectionTests.activity(Int(StreamFixtures.activityID)!, route: false)
        let activities = [ActivityStoreSelectionTests.activity(1), named, ActivityStoreSelectionTests.activity(3, route: false), sampled]
        let (result, summary) = try await export(activities, summaries: [sampled.id: try GPXFixtures.cached()])
        let file = try #require(result)
        #expect(summary == .init(exported: 3, withElevation: 1, skipped: 1) && summary.missingElevation == 2)
        #expect(file.url.lastPathComponent == "activitymap-3-activities-2026-09-21.zip")
        let entries = try entries(Data(contentsOf: file.url))
        #expect(entries.map(\.name) == ["2023-11-14 Activity 1.gpx", "2023-11-14 Zürich - Üetliberg.gpx", "2023-11-14 \(sampled.name).gpx"])
        #expect(entries[0].text == String(decoding: try ActivityGPX(activity: activities[0]).data(), as: UTF8.self))
        #expect(entries[2].text.contains("<ele>") && !entries[1].text.contains("<ele>"))
        #expect(try FileManager.default.contentsOfDirectory(atPath: file.directory.path).count == 1)
        file.remove()
    }

    @Test func routelessSelectionLeavesNoFileBehind() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let archive = try ActivityGPXArchive(in: root)
        let activity = ActivityStoreSelectionTests.activity(1, route: false)
        try await archive.add(ActivityGPX(activity: activity), startDateLocal: activity.startDateLocal, summary: nil)
        #expect(try await archive.finish() == nil)
        #expect(try FileManager.default.contentsOfDirectory(atPath: root.path).isEmpty)
    }

    @Test func fileNamesFollowTheWeb() {
        var used: Set<String> = []
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        let names = ["Run", "run", "  a \n\t b  ", "..", "a/b\\c:d*e?f\"g<h>i|j", " ", String(repeating: "x", count: 150)]
            .map { ActivityGPXArchive.fileName($0, startDateLocal: date, used: &used) }
        #expect(names == ["2023-11-14 Run.gpx", "2023-11-14 run (2).gpx", "2023-11-14 a b.gpx", "2023-11-14 ...gpx",
                          "2023-11-14 a-b-c-d-e-f-g-h-i-j.gpx", "2023-11-14 Activity.gpx",
                          "2023-11-14 \(String(repeating: "x", count: 100)).gpx"])
    }

    @Test func controllerPublishesOneLeaseAndExplainsOmissionsAfterSharing() async throws {
        let activities = [ActivityStoreSelectionTests.activity(1), ActivityStoreSelectionTests.activity(2, route: false)]
        let store = ActivityStore(activities: activities)
        let controller = ActivityGPXArchiveController()
        controller.export(activities, store: store)
        #expect(controller.isExporting)
        while controller.isExporting { await Task.yield() }
        let file = try #require(controller.file)
        #expect(controller.notice == nil, "The share sheet comes first")
        controller.file = nil
        controller.finished(error: nil)
        #expect(controller.notice == .incomplete(.init(exported: 1, withElevation: 0, skipped: 1)))
        file.remove()

        controller.notice = nil
        controller.export([activities[0]], selected: 3, store: store)
        while controller.isExporting { await Task.yield() }
        let partial = try #require(controller.file)
        controller.file = nil
        controller.finished(error: nil)
        #expect(controller.notice == .incomplete(.init(exported: 1, withElevation: 0, skipped: 0, notLoaded: 2)),
                "Selected activities that are not loaded are named, not dropped silently")
        partial.remove()

        controller.notice = nil
        controller.export([activities[1]], store: store)
        while controller.isExporting { await Task.yield() }
        #expect(controller.file == nil && controller.notice == .nothing)
    }

    @Test func accountChangeAndCancellationPublishNothing() async {
        let activities = (1...40).map { ActivityStoreSelectionTests.activity($0) }
        let store = ActivityStore(activities: activities)
        let controller = ActivityGPXArchiveController()
        controller.export(activities, store: store)
        store.clearScope()
        while controller.isExporting { await Task.yield() }
        #expect(controller.file == nil && controller.notice == nil)
        controller.export(activities, store: store)
        controller.cancel()
        #expect(!controller.isExporting)
        for _ in 0..<200 { await Task.yield() }
        #expect(controller.file == nil && controller.notice == nil)
    }
}
