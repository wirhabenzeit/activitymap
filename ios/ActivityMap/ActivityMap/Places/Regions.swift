import Foundation

/// Countries and regions as activities and places name them: an ISO 3166-2 code
/// (`CH-GR`), or an ISO 3166-1 code (`LI`) where only the country is known.
/// Mirrors `src/lib/regions.ts`; see docs/activity-regions.md.
nonisolated enum Regions {
    /// A copy of shared/region-names.json, written by scripts/regions/build.py.
    private static let names: [String: String] = {
        guard let url = AppResources.bundle.url(forResource: "RegionNames", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
    }()
    // The interface is in English, whatever the formatting locale is.
    private static let english = Locale(identifier: "en")

    static func isCountry(_ code: String) -> Bool { code.count == 2 }
    static func country(of code: String) -> String { String(code.prefix(2)) }

    static func flag(_ code: String) -> String {
        let letters = country(of: code).unicodeScalars
        guard letters.count == 2, letters.allSatisfy({ (65...90).contains($0.value) }) else { return "" }
        return letters.compactMap { UnicodeScalar(0x1F1E6 + $0.value - 65) }.map(String.init).joined()
    }

    /// The region's name, or the country's for a country code.
    static func name(_ code: String) -> String {
        isCountry(code) ? english.localizedString(forRegionCode: code) ?? code : names[code] ?? code
    }

    /// Whether any of `codes` is `filter`, or lies in it when it is a country.
    static func contains(_ codes: [String], _ filter: String) -> Bool {
        codes.contains { $0 == filter || (isCountry(filter) && country(of: $0) == filter) }
    }

    /// The distinct countries of `codes`, in their order.
    static func countries(of codes: [String]) -> [String] {
        var seen = Set<String>()
        return codes.map(country).filter { seen.insert($0).inserted }
    }

    /// "Graubünden, Switzerland", and with several countries
    /// "Valais, Switzerland · Piemonte, Italy".
    static func describe(_ codes: [String]) -> String {
        countries(of: codes).map { country in
            (codes.filter { !isCountry($0) && self.country(of: $0) == country } + [country]).map(name).joined(separator: ", ")
        }.joined(separator: " · ")
    }

    struct Option: Identifiable, Equatable, Sendable {
        let code: String
        let name: String
        let count: Int
        var id: String { code }
    }
    struct Country: Identifiable, Equatable, Sendable {
        let option: Option
        let regions: [Option]
        var id: String { option.code }
    }

    /// The countries among `items`, by name, each with its regions and how many
    /// items lie in it. An item in two regions of a country counts once for it.
    static func options(_ items: [[String]]) -> [Country] {
        var counts: [String: Int] = [:]
        for codes in items {
            for code in Set(codes + countries(of: codes)) { counts[code, default: 0] += 1 }
        }
        let options = counts.map { Option(code: $0.key, name: name($0.key), count: $0.value) }
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        let regions = Dictionary(grouping: options.filter { !isCountry($0.code) }) { country(of: $0.code) }
        return options.filter { isCountry($0.code) }.map { Country(option: $0, regions: regions[$0.code] ?? []) }
    }
}
