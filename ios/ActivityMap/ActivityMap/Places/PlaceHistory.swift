import Foundation

/// Sort order for the Places list, mirroring `sortPlaces` in `src/lib/place-history.ts`.
nonisolated struct PlaceSort: Equatable, Hashable, Sendable {
    enum Column: String, CaseIterable, Hashable, Sendable {
        case latest, first, visits, elevation, name, kind, country, region

        var title: String {
            switch self {
            case .latest: "Last visit"
            case .first: "First visit"
            case .visits: "Visits"
            case .elevation: "Elevation"
            case .name: "Name"
            case .kind: "Kind"
            case .country: "Country"
            case .region: "Region"
            }
        }

        var defaultDescending: Bool {
            switch self {
            case .latest, .first, .visits, .elevation: true
            case .name, .kind, .country, .region: false
            }
        }
    }

    var column: Column = .latest
    var descending: Bool = true

    static let `default` = PlaceSort(column: .latest, descending: true)

    mutating func select(_ next: Column) {
        if column == next {
            descending.toggle()
        } else {
            column = next
            descending = next.defaultDescending
        }
    }

    /// Unknown elevations, countries and regions stay last in both directions;
    /// ties go by name then ID.
    func sorted(_ places: [LibraryPlace]) -> [LibraryPlace] {
        // Names are looked up once per place, not per comparison.
        let texts = column == .country || column == .region
            ? Dictionary(places.map { ($0.id, regionText($0)) }, uniquingKeysWith: { first, _ in first }) : [:]
        return places.sorted { lhs, rhs in
            if let ordered = comparePrimary(lhs, rhs, texts) { return ordered }
            let nameOrder = lhs.place.name.localizedCaseInsensitiveCompare(rhs.place.name)
            if nameOrder != .orderedSame { return nameOrder == .orderedAscending }
            return lhs.id < rhs.id
        }
    }

    private func regionText(_ place: LibraryPlace) -> String {
        (column == .country ? Regions.countries(of: place.regions) : place.regions.filter { !Regions.isCountry($0) })
            .map(Regions.name).joined(separator: ", ")
    }

    private func comparePrimary(_ lhs: LibraryPlace, _ rhs: LibraryPlace, _ texts: [String: String]) -> Bool? {
        switch column {
        case .country, .region:
            let a = texts[lhs.id] ?? "", b = texts[rhs.id] ?? ""
            if a.isEmpty != b.isEmpty { return b.isEmpty }
            let order = a.localizedCaseInsensitiveCompare(b)
            guard order != .orderedSame else { return nil }
            return descending ? order == .orderedDescending : order == .orderedAscending
        case .elevation:
            switch (lhs.place.elevationM, rhs.place.elevationM) {
            case (nil, nil): return nil
            case (nil, .some): return false
            case (.some, nil): return true
            case let (a?, b?):
                guard a != b else { return nil }
                return descending ? a > b : a < b
            }
        case .visits:
            guard lhs.activityCount != rhs.activityCount else { return nil }
            return descending ? lhs.activityCount > rhs.activityCount : lhs.activityCount < rhs.activityCount
        case .latest:
            guard lhs.latestVisit != rhs.latestVisit else { return nil }
            return descending ? lhs.latestVisit > rhs.latestVisit : lhs.latestVisit < rhs.latestVisit
        case .first:
            guard lhs.firstVisit != rhs.firstVisit else { return nil }
            return descending ? lhs.firstVisit > rhs.firstVisit : lhs.firstVisit < rhs.firstVisit
        case .name:
            let order = lhs.place.name.localizedCaseInsensitiveCompare(rhs.place.name)
            guard order != .orderedSame else { return nil }
            return descending ? order == .orderedDescending : order == .orderedAscending
        case .kind:
            let order = lhs.kindLabel.localizedCaseInsensitiveCompare(rhs.kindLabel)
            guard order != .orderedSame else { return nil }
            return descending ? order == .orderedDescending : order == .orderedAscending
        }
    }
}

/// Column-level filters specific to the Places list, matching `src/lib/place-filters.ts`.
nonisolated struct PlaceListFilters: Equatable, Hashable, Sendable {
    var kinds: Set<ActivityMapAPI.PlaceKind> = []
    /// Metres. Unknown elevations never match when set.
    var minimumElevationM: Double? = nil
    var minimumVisits: Int? = nil
    /// Countries and regions; a place on a border matches either side.
    var regions: Set<String> = []

    var isActive: Bool {
        activeCount > 0
    }

    var activeCount: Int {
        (!kinds.isEmpty ? 1 : 0)
            + ((minimumElevationM ?? 0) > 0 ? 1 : 0)
            + ((minimumVisits ?? 0) > 0 ? 1 : 0)
            + (!regions.isEmpty ? 1 : 0)
    }

    mutating func reset() {
        self = PlaceListFilters()
    }

    func matches(_ place: LibraryPlace) -> Bool {
        if !kinds.isEmpty && !place.place.kinds.contains(where: { kinds.contains($0) }) {
            return false
        }
        if let minElev = minimumElevationM, minElev > 0 {
            guard let elevation = place.place.elevationM, elevation >= minElev else { return false }
        }
        if let minVisits = minimumVisits, minVisits > 0 {
            guard place.activityCount >= minVisits else { return false }
        }
        if !regions.isEmpty && !regions.contains(where: { Regions.contains(place.regions, $0) }) {
            return false
        }
        return true
    }
}

/// One place's visit history across the whole library, mirroring `placeHistory` in `src/lib/place-history.ts`.
struct PlaceHistory {
    struct YearBucket: Identifiable, Equatable {
        let year: Int
        let total: Int
        let sports: [ActivityCategory: Int]
        var id: Int { year }
    }

    static let yearsMinimumVisits = 2
    static let seasonMinimumVisits = 5
    private static let daySeconds: TimeInterval = 86_400

    let visits: [Activity]
    let sports: [ActivityCategory: Int]
    /// 12 entries (index 0 = January ... 11 = December).
    let months: [Int]
    let years: [YearBucket]
    let longestGapDays: Int

    /// Active sport categories in the canonical display order.
    var activeCategories: [ActivityCategory] {
        ActivityCategory.allCases.filter { (sports[$0] ?? 0) > 0 }
    }

    init(place: LibraryPlace, activityByID: (Int) -> Activity?, currentYear: Int) {
        let visits = place.activityIDs
            .compactMap(activityByID)
            .sorted { lhs, rhs in
                if lhs.startDateLocal != rhs.startDateLocal {
                    return lhs.startDateLocal > rhs.startDateLocal
                }
                return lhs.id > rhs.id
            }
        self.visits = visits

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt

        var sports: [ActivityCategory: Int] = [:]
        var months = Array(repeating: 0, count: 12)
        var byYear: [Int: [ActivityCategory: Int]] = [:]
        var longestGap = 0

        for (index, visit) in visits.enumerated() {
            let date = visit.startDateLocal
            let year = calendar.component(.year, from: date)
            let monthIndex = max(0, min(11, calendar.component(.month, from: date) - 1))
            let category = visit.category

            var yearSports = byYear[year, default: [:]]
            yearSports[category, default: 0] += 1
            byYear[year] = yearSports

            sports[category, default: 0] += 1
            months[monthIndex] += 1

            if index + 1 < visits.count {
                let earlier = visits[index + 1]
                let gap = Int(floor(date.timeIntervalSince1970 / Self.daySeconds))
                    - Int(floor(earlier.startDateLocal.timeIntervalSince1970 / Self.daySeconds))
                if gap > longestGap { longestGap = gap }
            }
        }

        self.sports = sports
        self.months = months
        self.longestGapDays = longestGap

        if let firstYear = byYear.keys.min(), let maxVisitYear = byYear.keys.max() {
            let lastYear = max(currentYear, maxVisitYear)
            self.years = (firstYear...lastYear).map { year in
                let counts = byYear[year] ?? [:]
                let total = counts.values.reduce(0, +)
                return YearBucket(year: year, total: total, sports: counts)
            }
        } else {
            self.years = []
        }
    }

    static func formatGap(days: Int, locale: Locale = .current) -> String {
        let formatter = MeasurementFormatter()
        formatter.locale = locale
        formatter.unitOptions = .providedUnit
        formatter.unitStyle = .long
        formatter.numberFormatter.maximumFractionDigits = 1

        if days >= 730 {
            let years = Double(days) / 365.25
            let rounded = (years * 10).rounded() / 10
            let unit = rounded == 1 ? "year" : "years"
            let num = rounded.formatted(.number.precision(.fractionLength(0...1)).locale(locale))
            return "\(num) \(unit)"
        } else if days >= 60 {
            let months = Int((Double(days) / 30.44).rounded())
            return months == 1 ? "1 month" : "\(months) months"
        } else {
            return days == 1 ? "1 day" : "\(days) days"
        }
    }
}
