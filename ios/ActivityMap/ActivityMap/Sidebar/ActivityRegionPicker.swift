import SwiftUI

/// A single activity filter, with country-wide choices alongside each country's regions.
struct ActivityRegionPicker: View {
    let countries: [Regions.Country]
    @Binding var selection: String?
    @Environment(\.locale) private var locale

    var body: some View {
        Form {
            Section {
                choice(String(localized: AppMessages.filtersRegionAny(locale: locale)), code: nil)
            }
            Section {
                ForEach(countries) { country in
                    let option = country.option
                    if country.regions.isEmpty {
                        choice(option.name, code: option.code, count: option.count, flag: Regions.flag(option.code))
                    } else {
                        let selected = selection.map { Regions.country(of: $0) == option.code } ?? false
                        NavigationLink {
                            regions(in: country)
                        } label: {
                            row(option.name, count: option.count, flag: Regions.flag(option.code), selected: selected)
                        }
                        .accessibilityAddTraits(selected ? .isSelected : [])
                        .accessibilityIdentifier("region-country-\(option.code)")
                    }
                }
            }
        }
        .navigationTitle(Text(AppMessages.filtersPartRegion(locale: locale)))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func regions(in country: Regions.Country) -> some View {
        Form {
            Section {
                choice(String(localized: AppMessages.filtersRegionEntireCountry(locale: locale)),
                       code: country.id, count: country.option.count)
            }
            Section {
                ForEach(country.regions) { option in
                    choice(option.name, code: option.code, count: option.count)
                }
            }
        }
        .navigationTitle(country.option.name)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func choice(_ name: String, code: String?, count: Int? = nil, flag: String? = nil) -> some View {
        Button { selection = code } label: {
            row(name, count: count, flag: flag, selected: selection == code)
                .foregroundStyle(.primary)
                .contentShape(Rectangle())
        }
        .accessibilityAddTraits(selection == code ? .isSelected : [])
        .accessibilityIdentifier("region-option-\(code ?? "any")")
    }

    private func row(_ name: String, count: Int?, flag: String?, selected: Bool) -> some View {
        HStack(spacing: 8) {
            if let flag { Text(verbatim: flag).accessibilityHidden(true) }
            Text(verbatim: name)
            Spacer(minLength: 4)
            if let count { Text(count.formatted()).foregroundStyle(.secondary).monospacedDigit() }
            if selected {
                Image(systemName: "checkmark").foregroundStyle(AppTheme.accent).accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
