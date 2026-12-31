import Foundation

/// Every sentence of the recap that depends on its numbers.
/// shared/stats-recap-fixtures.v1.json pins the results for both clients.
nonisolated enum RecapText {
    static func change(current: StatsTotals, previous: StatsTotals?, year: Int, complete: Bool,
                       metric: StatsMetric, locale: Locale = .current) -> String? {
        guard let previous else { return nil }
        let comparison = StatsComparisonPresentation(current: current[metric], previous: previous[metric])
        guard let magnitude = comparison.magnitude else { return nil }
        let before = String(year - 1), percent = Int(magnitude)
        let text = if percent == 0 {
            complete ? AppMessages.statsRecapChangeSame(before, locale: locale)
                : AppMessages.statsRecapChangeSameSoFar(before, locale: locale)
        } else if comparison.direction == .higher {
            complete ? AppMessages.statsRecapChangeMore(percent, before, locale: locale)
                : AppMessages.statsRecapChangeMoreSoFar(percent, before, locale: locale)
        } else {
            complete ? AppMessages.statsRecapChangeLess(percent, before, locale: locale)
                : AppMessages.statsRecapChangeLessSoFar(percent, before, locale: locale)
        }
        return String(localized: text)
    }

    static func change(_ recap: YearRecap, _ metric: StatsMetric, locale: Locale = .current) -> String? {
        change(current: recap.totals, previous: recap.previous, year: recap.year, complete: recap.complete,
               metric: metric, locale: locale)
    }

    static func fact(_ totals: StatsTotals, locale: Locale = .current) -> String? {
        let everest = totals.elevation / SharedStatsRecap.everestM
        if everest >= 1 {
            let times = everest.formatted(.number.precision(.fractionLength(1)).grouping(.never).locale(locale))
            return String(localized: AppMessages.statsRecapFactEverest(times, locale: locale))
        }
        let earth = totals.distance / SharedStatsRecap.earthKm * 100
        guard earth >= 1 else { return nil }
        return String(localized: AppMessages.statsRecapFactEarth(Int(earth.rounded()), locale: locale))
    }

    /// "a", "a and b", "a, b and c".
    private static func list(_ parts: [String], locale: Locale) -> String {
        guard let last = parts.last, parts.count > 1 else { return parts.first ?? "" }
        let first = parts.dropFirst().dropLast().reduce(parts[0]) {
            String(localized: AppMessages.statsRecapListNext($0, $1, locale: locale))
        }
        return String(localized: AppMessages.statsRecapListLast(first, last, locale: locale))
    }

    static func standoutTitle(_ kinds: [RecapStandout.Kind], locale: Locale = .current) -> String {
        list(kinds.enumerated().map { index, kind in
            let resource = switch kind {
            case .distance: AppMessages.statsRecapStandoutsDistance(locale: locale)
            case .elevation: AppMessages.statsRecapStandoutsElevation(locale: locale)
            case .time: AppMessages.statsRecapStandoutsTime(locale: locale)
            case .kudos: AppMessages.statsRecapStandoutsKudos(locale: locale)
            }
            let label = String(localized: resource)
            return index == 0 ? label : label.lowercased(with: locale)
        }, locale: locale)
    }

    /// The headline kind, and one line about everything else.
    static func places(_ recap: RecapPlaces, locale: Locale = .current)
        -> (kind: ActivityMapAPI.PlaceKind, count: Int, detail: String) {
        let counts = RecapPlaces.kindOrder.map { kind in (kind: kind, count: recap.places.count { $0.kind == kind }) }
            .filter { $0.count > 0 }
        var detail: [String] = []
        if counts.count > 1 {
            let others = counts.dropFirst().map { kind, count in
                let resource = switch kind {
                case .peak: AppMessages.statsRecapPlacesPeak(count, locale: locale)
                case .pass: AppMessages.statsRecapPlacesPass(count, locale: locale)
                case .hut: AppMessages.statsRecapPlacesHut(count, locale: locale)
                }
                return String(localized: resource)
            }
            detail.append(String(localized: AppMessages.statsRecapPlacesOthers(list(others, locale: locale), locale: locale)))
        }
        if let first = recap.firstVisits, first > 0 {
            detail.append(String(localized: AppMessages.statsRecapPlacesFirst(first, locale: locale)))
        }
        return (counts[0].kind, counts[0].count, detail.joined(separator: " "))
    }

    static func placeNoun(_ kind: ActivityMapAPI.PlaceKind, _ count: Int, locale: Locale = .current) -> String {
        let resource = switch (kind, count == 1) {
        case (.peak, true): AppMessages.statsRecapNounPeak(locale: locale)
        case (.peak, false): AppMessages.statsRecapNounPeakPlural(locale: locale)
        case (.pass, true): AppMessages.statsRecapNounPass(locale: locale)
        case (.pass, false): AppMessages.statsRecapNounPassPlural(locale: locale)
        case (.hut, true): AppMessages.statsRecapNounHut(locale: locale)
        case (.hut, false): AppMessages.statsRecapNounHutPlural(locale: locale)
        }
        return String(localized: resource)
    }

    /// The line under the number of countries or regions.
    static func countries(_ visited: VisitedCountries, locale: Locale = .current) -> String {
        let areas = visited.leading, regions = visited.regionCount
        var detail: [LocalizedStringResource] = []
        if visited.level == .region {
            detail.append(AppMessages.statsRecapCountriesWithin(Regions.name(Regions.country(of: areas[0].code)), locale: locale))
        } else if regions > 0 {
            detail.append(AppMessages.statsRecapCountriesRegions(regions, locale: locale))
        }
        if let first = visited.firstVisitCount(areas), first > 0 {
            detail.append(visited.level == .region ? AppMessages.statsRecapCountriesFirstRegions(first, locale: locale)
                : AppMessages.statsRecapCountriesFirst(first, locale: locale))
        }
        return detail.map { String(localized: $0) }.joined(separator: " ")
    }

    static func areaNoun(_ level: VisitedCountries.Level, _ count: Int, locale: Locale = .current) -> String {
        let resource = switch (level, count == 1) {
        case (.country, true): AppMessages.statsRecapNounCountry(locale: locale)
        case (.country, false): AppMessages.statsRecapNounCountryPlural(locale: locale)
        case (.region, true): AppMessages.statsRecapNounRegion(locale: locale)
        case (.region, false): AppMessages.statsRecapNounRegionPlural(locale: locale)
        }
        return String(localized: resource)
    }

    static func share(_ share: Double) -> String { share < 0.01 ? "<1%" : "\(Int((share * 100).rounded()))%" }

    /// The noun after a number that counts up by itself.
    static func activitiesNoun(_ count: Double, locale: Locale = .current) -> String {
        String(localized: count == 1 ? AppMessages.statsRecapNounActivity(locale: locale)
            : AppMessages.statsRecapNounActivityPlural(locale: locale))
    }
}
