import SwiftUI

/// The Countries tile: how many countries the activities visited, or regions
/// while they are all in one country, and in focus every one of them.
struct StatsCountriesVisual: View {
    let visited: VisitedCountries
    /// Tells what is new, also beside the total of all years.
    let thisYear: VisitedCountries
    let year: Int
    let expanded: Bool
    /// Filters to a country or region and shows it on the map.
    let show: (String) -> Void
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var typeSize
    private static let faceRows = 5

    var body: some View {
        let areas = visited.leading
        if areas.isEmpty {
            secondary(visited.waiting > 0 ? AppMessages.statsCountriesWaiting(visited.waiting, locale: locale)
                : AppMessages.statsCountriesNone(locale: locale))
        } else {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(Text(StatsDisplay.number(Double(areas.count), locale: locale)).font(AppTheme.Typography.metric)) \(Text(verbatim: RecapText.areaNoun(visited.level, areas.count, locale: locale)).font(.caption).foregroundColor(.secondary))")
                    .monospacedDigit()
                if !context.isEmpty {
                    Text(verbatim: context).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            .accessibilityElement(children: .combine)
            if expanded { details } else { leading(areas) }
        }
    }

    private var context: String {
        let areas = visited.leading
        var parts: [LocalizedStringResource] = []
        if visited.level == .region {
            parts.append(AppMessages.statsCountriesWithin(Regions.name(Regions.country(of: areas[0].code)), locale: locale))
        }
        if let new = thisYear.firstVisitCount(areas), new > 0 {
            parts.append(AppMessages.statsCountriesNew(new, String(year), locale: locale))
        }
        if visited.level == .country, visited.regionCount > 0 {
            parts.append(AppMessages.statsCountriesRegions(visited.regionCount, locale: locale))
        }
        return parts.map { String(localized: $0) }.joined(separator: " · ")
    }

    private func leading(_ areas: [VisitedCountries.Area]) -> some View {
        // A single hidden row takes the space of the line that would replace it.
        let shown = areas.prefix(areas.count == Self.faceRows + 1 ? areas.count : Self.faceRows)
        return VStack(alignment: .leading, spacing: 6) {
            ForEach(shown) { area in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(verbatim: Regions.flag(area.code)).accessibilityHidden(true)
                    Text(verbatim: Regions.name(area.code)).lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    Spacer(minLength: 4)
                    Text(StatsDisplay.number(Double(area.count), locale: locale)).foregroundStyle(.secondary).monospacedDigit()
                }
                .font(.caption)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: "\(Regions.name(area.code)), \(activities(area))"))
            }
            if areas.count > shown.count {
                Text(AppMessages.statsCountriesMore(areas.count - shown.count, locale: locale)).font(.caption2).foregroundStyle(.secondary)
            }
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(visited.countries) { country in
                VStack(alignment: .leading, spacing: 2) {
                    row(country.area, isCountry: true)
                    ForEach(country.regions) { row($0, isCountry: false) }
                }
                Divider()
            }
            secondary(AppMessages.statsCountriesCounted(locale: locale))
            if visited.waiting > 0 { secondary(AppMessages.statsCountriesWaiting(visited.waiting, locale: locale)) }
        }
    }

    private func row(_ area: VisitedCountries.Area, isCountry: Bool) -> some View {
        let line = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        // Regions keep the flag's space, so every name starts at the same edge.
        return Button { show(area.code) } label: {
            HStack(spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(verbatim: Regions.flag(area.code)).font(.subheadline).opacity(isCountry ? 1 : 0).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        line {
                            Text(verbatim: Regions.name(area.code)).font(isCountry ? .subheadline.weight(.medium) : .subheadline)
                            if !typeSize.isAccessibilitySize { Spacer(minLength: 4) }
                            Text(verbatim: activities(area)).font(.subheadline).monospacedDigit()
                        }
                        Text(verbatim: dates(area)).font(.caption).foregroundStyle(.secondary)
                    }
                }
                Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(minHeight: AppTheme.minimumTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint(Text(AppMessages.statsCountriesShow(Regions.name(area.code), locale: locale)))
        .accessibilityIdentifier("stats-country-\(area.code)")
    }

    private func activities(_ area: VisitedCountries.Area) -> String {
        String(localized: AppMessages.statsRecapNounActivities(area.count, locale: locale))
    }
    private func dates(_ area: VisitedCountries.Area) -> String {
        func date(_ day: Int) -> String { StatsDisplay.date(day, locale: locale, dateFormat: preferences?.dateFormat ?? .system) }
        let last = "\(String(localized: AppMessages.statsCountriesLast(locale: locale))) \(date(area.last))"
        return area.first == area.last ? last
            : "\(String(localized: AppMessages.statsCountriesFirst(locale: locale))) \(date(area.first)) · \(last)"
    }
    private func secondary(_ text: LocalizedStringResource) -> some View {
        Text(text).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
}
