import CoreLocation
import Foundation

/// Which activities can be merged into one. Ports `planMerge` from
/// `src/lib/activity-merge/eligibility.ts`; the server rechecks the same rules
/// against Strava before it builds anything.
struct MergePlan {
    static let minimumParts = 2
    static let maximumParts = 5
    /// Longer breaks are almost certainly separate trips.
    static let maximumGap = 24 * 3600
    /// Breaks longer than this are called out in the preview.
    static let longGap = 2 * 3600
    /// One part ending this far from where the next starts is called out.
    static let jumpMeters = 1000.0

    enum Blocker: Hashable {
        case tooFew, tooMany
        case manual(id: Int)
        case missingTime(id: Int)
        case overlap(first: Int, second: Int)
        case gapTooLong(after: Int, seconds: Int)
        case mixedGPS
        case notConsecutive(between: [Int])
    }

    enum Warning: Hashable {
        case longGap(after: Int, seconds: Int)
        case jump(after: Int, meters: Double)
        case mixedSports([SportType])
        case privatePart
        case photos(Int)
        case social(kudos: Int, comments: Int)
    }

    struct Gap: Hashable {
        /// The part the break follows.
        let after: Int
        let seconds: Int
        /// Straight-line distance from the end of one part to the next start.
        let meters: Double?
    }

    /// Parts ordered by start time.
    let parts: [Activity]
    let gaps: [Gap]
    let blockers: [Blocker]
    let warnings: [Warning]
    /// The sport the merged activity gets unless the athlete picks another.
    let sport: SportType

    /// `library` is every activity the athlete has: any other one starting
    /// inside the merged time span makes the selection non-consecutive.
    init(_ selected: [Activity], library: [Activity] = []) {
        let parts = selected.sorted {
            $0.startDate == $1.startDate ? $0.id < $1.id : $0.startDate < $1.startDate
        }
        var gaps: [Gap] = []
        var blockers: [Blocker] = []
        var warnings: [Warning] = []

        if parts.count < Self.minimumParts { blockers.append(.tooFew) }
        if parts.count > Self.maximumParts { blockers.append(.tooMany) }
        for part in parts {
            if part.manual == true { blockers.append(.manual(id: part.id)) }
            if part.elapsedTime == nil { blockers.append(.missingTime(id: part.id)) }
        }
        for (previous, next) in zip(parts, parts.dropFirst()) {
            let seconds = Int(next.startDate.timeIntervalSince(Self.end(previous)).rounded())
            let meters = previous.endCoordinate.flatMap { end in
                next.startCoordinate.map { Self.distance(end, $0).rounded() }
            }
            gaps.append(Gap(after: previous.id, seconds: seconds, meters: meters))
            if seconds < 0 { blockers.append(.overlap(first: previous.id, second: next.id)) }
            else if seconds > Self.maximumGap { blockers.append(.gapTooLong(after: previous.id, seconds: seconds)) }
            else if seconds > Self.longGap { warnings.append(.longGap(after: previous.id, seconds: seconds)) }
            if let meters, meters > Self.jumpMeters { warnings.append(.jump(after: previous.id, meters: meters)) }
        }
        let withGPS = parts.count(where: Self.hasGPS)
        if withGPS > 0 && withGPS < parts.count { blockers.append(.mixedGPS) }
        if parts.count >= 2, let first = parts.first?.startDate, let last = parts.last.map(Self.end) {
            let ids = Set(parts.map(\.id))
            let between = library.filter { !ids.contains($0.id) && $0.startDate >= first && $0.startDate <= last }.map(\.id)
            if !between.isEmpty { blockers.append(.notConsecutive(between: between)) }
        }

        // Ordered by first appearance, so equal totals go to the earliest part.
        var sports: [SportType] = []
        var totals: [SportType: Int] = [:]
        for part in parts {
            if totals[part.sportType] == nil { sports.append(part.sportType) }
            totals[part.sportType, default: 0] += part.elapsedTime ?? 0
        }
        if sports.count > 1 { warnings.append(.mixedSports(sports)) }
        if parts.contains(where: { $0.isPrivate == true }) { warnings.append(.privatePart) }
        let photos = parts.reduce(0) { $0 + ($1.totalPhotoCount ?? $1.photoCount ?? 0) }
        if photos > 0 { warnings.append(.photos(photos)) }
        let kudos = parts.reduce(0) { $0 + ($1.kudosCount ?? 0) }
        let comments = parts.reduce(0) { $0 + ($1.commentCount ?? 0) }
        if kudos + comments > 0 { warnings.append(.social(kudos: kudos, comments: comments)) }

        self.parts = parts
        self.gaps = gaps
        self.blockers = blockers
        self.warnings = warnings
        sport = sports.reduce(nil as SportType?) { best, sport in
            guard let best else { return sport }
            return totals[sport]! > totals[best]! ? sport : best
        } ?? .ride
    }

    var distance: Double { parts.reduce(0) { $0 + ($1.distance ?? 0) } }
    var movingTime: Int { parts.reduce(0) { $0 + ($1.movingTime ?? 0) } }
    var elevationGain: Double { parts.reduce(0) { $0 + ($1.totalElevationGain ?? 0) } }
    /// From the first start to the last end, including the breaks.
    var elapsedTime: Int {
        guard let first = parts.first, let last = parts.last else { return 0 }
        return Int(Self.end(last).timeIntervalSince(first.startDate).rounded())
    }

    var defaultName: String {
        var names: [String] = []
        for name in parts.map({ $0.name.trimmingCharacters(in: .whitespacesAndNewlines) })
        where !name.isEmpty && !names.contains(name) { names.append(name) }
        let joined = names.joined(separator: " + ")
        guard joined.utf16.count > 255 else { return joined }
        var name = ""
        for character in joined {
            guard name.utf16.count + String(character).utf16.count <= 255 else { break }
            name.append(character)
        }
        return name
    }

    /// Descriptions joined in order, keeping each part's text verbatim.
    var defaultDescription: String {
        parts.compactMap { $0.description?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }.joined(separator: "\n\n")
    }

    private static func end(_ activity: Activity) -> Date {
        activity.startDate.addingTimeInterval(TimeInterval(activity.elapsedTime ?? 0))
    }

    private static func hasGPS(_ activity: Activity) -> Bool {
        activity.trainer != true && (activity.geometrySource != .none || activity.hasInvalidGeometry)
    }

    /// The web's haversine, so both clients warn at the same distance.
    static func distance(_ a: CLLocationCoordinate2D, _ b: CLLocationCoordinate2D) -> Double {
        let rad = Double.pi / 180
        let dLat = (b.latitude - a.latitude) * rad, dLon = (b.longitude - a.longitude) * rad
        let h = pow(sin(dLat / 2), 2) + cos(a.latitude * rad) * cos(b.latitude * rad) * pow(sin(dLon / 2), 2)
        return 2 * 6_371_000 * asin(min(1, sqrt(h)))
    }
}

extension MergePlan {
    static func gapText(_ seconds: Int) -> String {
        let minutes = Int((Double(abs(seconds)) / 60).rounded())
        guard minutes >= 60 else { return "\(minutes) min" }
        let (hours, rest) = minutes.quotientAndRemainder(dividingBy: 60)
        return rest == 0 ? "\(hours) h" : "\(hours) h \(rest) min"
    }

    private func name(_ id: Int) -> String { parts.first { $0.id == id }?.name ?? String(id) }

    func text(_ blocker: Blocker, locale: Locale) -> LocalizedStringResource {
        switch blocker {
        case .tooFew: AppMessages.mergeBlockTooFew(Self.minimumParts, locale: locale)
        case .tooMany: AppMessages.mergeBlockTooMany(Self.maximumParts, locale: locale)
        case .manual(let id): AppMessages.mergeBlockManual(name(id), locale: locale)
        case .missingTime(let id): AppMessages.mergeBlockMissingTime(name(id), locale: locale)
        case .overlap(let first, let second): AppMessages.mergeBlockOverlap(name(first), name(second), locale: locale)
        case .gapTooLong(let id, let seconds):
            AppMessages.mergeBlockGapTooLong(name(id), Self.gapText(seconds), Self.gapText(Self.maximumGap), locale: locale)
        case .mixedGPS: AppMessages.mergeBlockMixedGPS(locale: locale)
        case .notConsecutive(let between): AppMessages.mergeBlockNotConsecutive(between.count, locale: locale)
        }
    }

    func text(_ warning: Warning, locale: Locale, units: UnitSystem) -> LocalizedStringResource {
        switch warning {
        case .longGap(let id, let seconds): AppMessages.mergeWarnLongGap(Self.gapText(seconds), name(id), locale: locale)
        case .jump(let id, let meters):
            AppMessages.mergeWarnJump(name(id), Formatters.distance(meters, locale: locale, units: units), locale: locale)
        case .mixedSports(let sports):
            AppMessages.mergeWarnMixedSports(sports.map(\.editingTitle).joined(separator: ", "), locale: locale)
        case .privatePart: AppMessages.mergeWarnPrivatePart(locale: locale)
        case .photos(let count): AppMessages.mergeWarnPhotos(count, locale: locale)
        case .social(let kudos, let comments): AppMessages.mergeWarnSocial(kudos, comments, locale: locale)
        }
    }
}
