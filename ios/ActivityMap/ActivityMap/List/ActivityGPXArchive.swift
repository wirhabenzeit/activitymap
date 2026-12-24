import Foundation
import Observation

/// Writes the selected routes as one GPX file each into a ZIP archive, like the
/// web's `buildActivitiesGPXArchive`. Runs off the main actor.
actor ActivityGPXArchive {
    struct Summary: Equatable, Sendable {
        /// Tracks written to the archive.
        var exported = 0
        /// Of those, tracks that carry elevation.
        var withElevation = 0
        /// Activities without any route (manual entries, indoor rides).
        var skipped = 0
        /// Selected activities that are not in the loaded library: no file.
        var notLoaded = 0
        var missingElevation: Int { exported - withElevation }
        var isIncomplete: Bool { skipped > 0 || notLoaded > 0 || missingElevation > 0 }
    }

    private let directory: URL
    private let draft: URL
    private let date: Date
    private var writer: ZIPArchiveWriter
    private var usedNames: Set<String> = []
    private(set) var summary = Summary()

    init(in temporaryDirectory: URL = FileManager.default.temporaryDirectory, date: Date = .now) throws {
        let directory = temporaryDirectory.appendingPathComponent("activitymap-gpx-\(UUID().uuidString)", isDirectory: true)
        let draft = directory.appendingPathComponent("archive.zip")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        do { writer = try ZIPArchiveWriter(url: draft, modified: date) }
        catch { try? FileManager.default.removeItem(at: directory); throw error }
        self.directory = directory
        self.draft = draft
        self.date = date
    }

    func add(_ snapshot: ActivityGPX, startDateLocal: Date, summary cached: CachedStreamSummary?) throws {
        let name = Self.fileName(snapshot.name, startDateLocal: startDateLocal, used: &usedNames)
        let track = snapshot.includingSampledElevation(from: cached)
        let data: Data
        do { data = try track.data() }
        // One unusable route must not cost the athlete the whole archive.
        catch is ActivityGPX.ExportError { summary.skipped += 1; return }
        try writer.add(name: name, data: data)
        summary.exported += 1
        if track.hasSampledElevation { summary.withElevation += 1 }
    }

    /// Nil when no activity had a route.
    func finish() throws -> ActivityGPXFile? {
        guard summary.exported > 0 else { discard(); return nil }
        try writer.finish()
        let day = Self.day(date)
        let url = directory.appendingPathComponent("activitymap-\(summary.exported)-activities-\(day).zip")
        try FileManager.default.moveItem(at: draft, to: url)
        return ActivityGPXFile(url: url, directory: directory)
    }

    func discard() { try? FileManager.default.removeItem(at: directory) }

    /// UTC, which is also how `startDateLocal` encodes its wall time.
    private static func day(_ date: Date) -> String { date.formatted(.iso8601.year().month().day()) }

    /// The web's names: local date and activity name, numbered when repeated.
    static func fileName(_ name: String, startDateLocal: Date, used: inout Set<String>) -> String {
        let label = name.map { character in
            character.isWhitespace ? " " : "\\/:*?\"<>|".contains(character)
                || character.unicodeScalars.contains { $0.value < 0x20 } ? "-" : character
        }
        let collapsed = String(label).split(separator: " ").joined(separator: " ").prefix(100)
            .trimmingCharacters(in: .whitespaces)
        let base = "\(day(startDateLocal)) \(collapsed.isEmpty ? "Activity" : collapsed)"
        var candidate = "\(base).gpx"
        var copy = 2
        while !used.insert(candidate.lowercased()).inserted {
            candidate = "\(base) (\(copy)).gpx"
            copy += 1
        }
        return candidate
    }
}

/// Owns one bulk export. Presentation stays in the view, like the
/// single-activity controller.
@MainActor @Observable
final class ActivityGPXArchiveController {
    enum Notice: Equatable {
        case nothing, failed
        /// Shown after sharing when the archive is missing something.
        case incomplete(ActivityGPXArchive.Summary)
    }

    private(set) var isExporting = false
    var file: ActivityGPXFile?
    var notice: Notice?
    @ObservationIgnored private var pendingNotice: Notice?
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var operationID: UUID?

    /// `selected` is the size of the selection `activities` was loaded from.
    func export(_ activities: [Activity], selected: Int? = nil, store: ActivityStore) {
        guard !isExporting, file == nil, !activities.isEmpty else { return }
        let id = UUID(), scope = store.mapContext.scopeRevision
        operationID = id
        isExporting = true
        notice = nil; pendingNotice = nil
        task = Task {
            defer { if operationID == id { operationID = nil; isExporting = false; task = nil } }
            var archive: ActivityGPXArchive?
            do {
                let current = try ActivityGPXArchive()
                archive = current
                for activity in activities {
                    try Task.checkCancellation()
                    let summary = await store.streamSummaries?.storedSummary(for: String(activity.id))
                    // A changed account must not finish the previous one's export.
                    guard store.mapContext.scopeRevision == scope else { throw CancellationError() }
                    try await current.add(ActivityGPX(activity: activity), startDateLocal: activity.startDateLocal, summary: summary)
                }
                let result = try await current.finish()
                var summary = await current.summary
                summary.notLoaded = max(0, (selected ?? activities.count) - activities.count)
                guard !Task.isCancelled, operationID == id, store.mapContext.scopeRevision == scope else {
                    result?.remove()
                    return
                }
                guard let result else { notice = .nothing; return }
                if summary.isIncomplete { pendingNotice = .incomplete(summary) }
                file = result
            } catch {
                await archive?.discard()
                if !(error is CancellationError), operationID == id { notice = .failed }
            }
        }
    }

    /// The share sheet closed.
    func finished(error: Error?) {
        notice = error == nil ? pendingNotice : .failed
        pendingNotice = nil
    }

    func cancel() {
        operationID = nil
        task?.cancel()
        task = nil
        isExporting = false
        pendingNotice = nil
        // The presenter keeps its own lease through dismissal.
        file = nil
    }
}
