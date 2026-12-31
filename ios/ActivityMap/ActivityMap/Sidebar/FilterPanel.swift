import SwiftUI

/// The phone filter sheet opens over the browsing view at its short stop.
/// The grabber can expand it without changing how the form scrolls.
struct FilterSheet: View {
    @Bindable var store: ActivityStore
    var scope: FilterScope
    let onDismiss: () -> Void
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @Environment(\.dynamicTypeSize) private var typeSize
    private static let restingDetent: PresentationDetent = .fraction(0.4)
    private var fullHeight: Bool { verticalSizeClass == .compact || typeSize.isAccessibilitySize }

    var body: some View {
        NavigationStack {
            FilterPanel(store: store, scope: scope, inNavigationStack: true, onDismiss: onDismiss)
        }
        .presentationDetents(fullHeight ? [.large] : [Self.restingDetent, .large])
        .presentationBackgroundInteraction(.enabled(upThrough: fullHeight ? .large : Self.restingDetent))
        .background(SheetWithoutPressStretch())
        .presentationDragIndicator(.visible)
        .presentationContentInteraction(.scrolls)
    }
}

/// Liquid Glass sheets stretch under every press, which made the whole sheet
/// bounce on each tap. The system adds the stretch as an interaction on the
/// sheet's view; removing it keeps the glass, its colour and its slide-in.
/// Changing the sheet's background effect instead jumped the slide-in to its
/// end, and a background other than the system glass looked different.
private struct SheetWithoutPressStretch: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> Controller { Controller() }
    func updateUIViewController(_ controller: Controller, context: Context) {}

    final class Controller: UIViewController {
        override func viewWillAppear(_ animated: Bool) {
            super.viewWillAppear(animated)
            removePressStretch()
        }

        // In case the sheet installs it again when its layout changes.
        override func viewDidLayoutSubviews() {
            super.viewDidLayoutSubviews()
            removePressStretch()
        }

        private func removePressStretch() {
            // From the sheet's own view up, as this one isn't in it yet before it appears.
            var root: UIViewController = self
            while let parent = root.parent { root = parent }
            var view = root.viewIfLoaded
            while let current = view {
                for interaction in current.interactions
                where String(describing: type(of: interaction)) == "_UIFlexInteraction" {
                    current.removeInteraction(interaction)
                }
                view = current.superview
            }
        }
    }
}

struct FilterPanel: View {
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    private var units: UnitSystem { preferences?.units ?? .metric }
    @Bindable var store: ActivityStore
    var scope: FilterScope = .browsing
    /// One part alone, as the iPad filter rail's popovers show it; nil is the whole panel.
    var part: FilterPart? = nil
    /// Hosted in a navigation stack: the count, Reset and Close move into its
    /// title and toolbar.
    var inNavigationStack = false
    var onDismiss: (() -> Void)? = nil
    @State private var editingCustomDates = false
    @State private var showsRegionPicker = false
    @State private var contentScrolled = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.locale) private var locale
    @State private var startDate = Date()
    @State private var endDate = Date()

    private var count: Int { scope == .stats ? store.stats.matchingActivityCount(for: store) : store.browsingActivities.count }
    private var activeCount: Int { scope == .stats ? store.activeStatsFilterCount : store.activeFilterCount }

    var body: some View {
        if inNavigationStack {
            form
                .navigationTitle(Text(AppMessages.navigationFilters(locale: locale)))
                .navigationSubtitle(resultSummary)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) { FilterResetButton(store: store, scope: scope) }
                    if let onDismiss {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button(role: .close, action: onDismiss)
                                .accessibilityLabel(Text(AppMessages.navigationCloseFilters(locale: locale)))
                                .accessibilityIdentifier("filters-done")
                        }
                    }
                }
        } else {
            VStack(spacing: 0) {
                if part == nil { summaryHeader }
                form
            }
        }
    }

    private var form: some View {
        Form {
            if let part { single(part) } else { full }
        }
        .scrollContentBackground(inNavigationStack ? .automatic : .hidden)
        .listSectionSpacing(.compact)
        .contentMargins(.top, 8, for: .scrollContent)
        .scrollDismissesKeyboard(.interactively)
        .onScrollGeometryChange(for: Bool.self) {
            $0.contentOffset.y + $0.contentInsets.top > 1
        } action: { _, scrolled in
            contentScrolled = scrolled
        }
        .onChange(of: store.filterResetRevision) { _, _ in
            editingCustomDates = false
            loadDateDraft()
        }
    }

    @ViewBuilder private func single(_ part: FilterPart) -> some View {
        switch part {
        case .text: Section { textFilters }
        case .selection: Section { selectionFilter }
        case .sports: if scope == .stats { statsSection } else { activitySection }
        case .dates: dateSection
        case .region: regionSection
        case .distance, .duration, .elevation: metricsSection([part]).id(store.filterResetRevision)
        case .details: binarySection
        }
    }

    @ViewBuilder private var full: some View {
        if scope == .stats { statsSection } else {
        Section {
            textFilters
            if scope != .stats { selectionFilter }
        }
        activitySection
        if scope != .stats { dateSection }
        if hasRegions { regionSection }
        metricsSection([.distance, .duration, .elevation]).id(store.filterResetRevision)
        binarySection
        }
    }

    private var summaryHeader: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(resultCountLabel)
                    .font(.subheadline.weight(.semibold))
                    .accessibilityValue(Text(AppMessages.filtersActiveCount(activeCount, locale: locale)))
                    .accessibilityIdentifier("filter-result-count")
                if activeCount > 0 {
                    Text(AppMessages.filtersActiveCount(activeCount, locale: locale))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            FilterResetButton(store: store, scope: scope)
                .font(.subheadline)
                .fixedSize(horizontal: true, vertical: false)
        }
        .padding(.horizontal, 20)
        .padding(.top, 4)
        .padding(.bottom, 4)
        .overlay(alignment: .bottom) {
            if contentScrolled { Divider() }
        }
    }

    private var resultCountLabel: String {
        scope == .stats ? String(localized: AppMessages.filtersSportCount(store.statsSports.count, ActivityCategory.allCases.count, locale: locale))
            : String(localized: AppMessages.filtersResultCount(count, store.activities.count, locale: locale))
    }

    private var resultSummary: String {
        let total = resultCountLabel
        return activeCount > 0 ? String(localized: AppMessages.filtersSummaryActive(total, activeCount, locale: locale)) : total
    }

    private var selectionFilter: some View {
        Toggle(String(localized: AppMessages.filtersOnlySelected(locale: locale)), isOn: Binding(get: { store.onlySelected }, set: { store.setOnlySelected($0) }))
            .disabled(store.selectedActivityIDs.isEmpty)
            .accessibilityIdentifier("only-selected-filter")
    }

    /// Text and place filters are set from header search. Filters shows them
    /// only while on, as chips that remove them.
    @ViewBuilder private var textFilters: some View {
        let name = store.searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        if store.selectedPlace != nil || !name.isEmpty {
            HStack(spacing: 8) {
                SelectedPlacePill(store: store)
                if !name.isEmpty {
                    HStack(spacing: 0) {
                        Text(AppMessages.filtersMatchingText(name, locale: locale)).font(.subheadline.weight(.medium)).lineLimit(1)
                        Button { store.searchText = "" } label: {
                            Image(systemName: "xmark").font(.caption.weight(.semibold))
                                .frame(width: 44, height: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(Text(AppMessages.filtersRemoveText(name, locale: locale)))
                    }
                    .padding(.leading, 12)
                    .foregroundStyle(AppTheme.accent)
                    .background(AppTheme.accent.opacity(0.12), in: Capsule())
                }
                Spacer(minLength: 0)
            }
            .accessibilityIdentifier("active-text-filters")
        }
    }

    private var statsSection: some View {
        Section {
            ForEach(ActivityCategory.allCases) { category in
                Toggle(isOn: Binding(get: { store.statsSports.contains(category) }, set: { selected in
                    if selected { store.statsSports.insert(category) }
                    else { store.statsSports.remove(category) }
                })) {
                    Label { Text(category.name) } icon: { BrowseSportSymbol(category: category) }
                }
                .accessibilityIdentifier("stats-sport-group-\(category.rawValue)")
                .contextMenu {
                    Button(String(localized: AppMessages.filtersOnlyGroup(category.name, locale: locale))) { store.statsSports = [category] }
                }
            }
        } header: {
            Text(AppMessages.filtersSports(locale: locale))
        }
    }

    private var activitySection: some View {
        Section {
            HStack {
                Button(String(localized: AppMessages.filtersAll(locale: locale))) { store.showAllCategories() }
                    .disabled(store.activeSportTypes.count == SportType.allCases.count)
                    .accessibilityLabel(Text(AppMessages.filtersSelectAllSports(locale: locale)))
                Button(String(localized: AppMessages.filtersNone(locale: locale))) { store.activeSportTypes = [] }
                    .disabled(store.activeSportTypes.isEmpty)
                    .accessibilityLabel(Text(AppMessages.filtersDeselectAllSports(locale: locale)))
                Spacer()
                Text("\(store.activeSportTypes.count)/\(SportType.allCases.count)")
                    .font(.caption).foregroundStyle(.secondary)
                    .accessibilityLabel(Text(AppMessages.filtersSportTypesSelected(store.activeSportTypes.count, SportType.allCases.count, locale: locale)))
            }
            .buttonStyle(.borderless)
            .frame(minHeight: 44)
            VStack(spacing: 8) {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 8) {
                    ForEach(ActivityCategory.allCases.filter { $0 != .misc }) { sportChip($0) }
                }
                sportChip(.misc)
            }
            .listRowSeparator(.hidden)
            DisclosureGroup(String(localized: AppMessages.filtersSpecificSportTypes(locale: locale))) {
                ForEach(ActivityCategory.allCases) { category in
                    DisclosureGroup {
                        Button(String(localized: AppMessages.filtersOnlyGroup(category.name, locale: locale))) { store.isolateCategory(category) }
                            .buttonStyle(.borderless)
                            .frame(minHeight: 44)
                        ForEach(category.sportTypes) { sport in
                            Toggle(sport.rawValue, isOn: Binding(
                                get: { store.activeSportTypes.contains(sport) },
                                set: { selected in
                                    if selected { store.activeSportTypes.insert(sport) }
                                    else { store.activeSportTypes.remove(sport) }
                                }
                            ))
                            .accessibilityIdentifier("sport-\(sport.rawValue)")
                        }
                    } label: {
                        HStack {
                            Text(category.name)
                            Spacer()
                            Text("\(store.activeSportTypes.intersection(category.sportTypes).count)/\(category.sportTypes.count)")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        } header: {
            // A popover already titles its single part.
            if part == nil { Text(AppMessages.filtersSports(locale: locale)) }
        }
    }

    private func sportChip(_ category: ActivityCategory) -> some View {
        let state = store.categorySelection(category)
        return Button { store.toggleCategory(category) } label: {
            HStack(spacing: 4) {
                BrowseSportSymbol(category: category)
                    .opacity(state == .none ? 0.45 : 1)
                Text(category.name)
                    .font(.caption.weight(.medium))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: state.symbolName).font(.caption2)
                    .foregroundStyle(state == .none ? Color.secondary : category.color)
            }
            .padding(.horizontal, 8).padding(.vertical, 4)
            .frame(minHeight: 44)
            .foregroundStyle(.primary)
            .background(category.color.opacity(state == .all ? 0.12 : 0.03), in: RoundedRectangle(cornerRadius: 10))
            .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(state == .none ? Color.secondary.opacity(0.2) : category.color.opacity(0.65)) }
            .contentShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(category.name)
        .accessibilityValue(state.label)
        .accessibilityHint(Text(AppMessages.filtersGroupHint(locale: locale)))
        .accessibilityAddTraits(state == .all ? .isSelected : [])
        .accessibilityIdentifier("sport-group-\(category.rawValue)")
        .contextMenu {
            Button(String(localized: AppMessages.filtersOnlyGroup(category.name, locale: locale))) { store.isolateCategory(category) }
        }
    }

    private var dateSection: some View {
        Section {
            Picker(String(localized: AppMessages.filtersDatesRange(locale: locale)), selection: dateSelection) {
                ForEach(ActivityDatePreset.allCases) { preset in
                    Text(preset.rawValue).tag(preset)
                }
            }
            if editingCustomDates || dateSelection.wrappedValue == .custom {
                DatePicker(String(localized: AppMessages.filtersDatesFrom(locale: locale)), selection: $startDate, displayedComponents: .date)
                    .environment(\.calendar, ActivityDayRange.calendar(timeZone: .current))
                DatePicker(String(localized: AppMessages.filtersDatesThrough(locale: locale)), selection: $endDate, displayedComponents: .date)
                    .environment(\.calendar, ActivityDayRange.calendar(timeZone: .current))
                if customRange == nil {
                    Text(AppMessages.filtersDatesInvalid(locale: locale))
                        .font(.caption)
                        .foregroundStyle(.red)
                }
                Button(String(localized: AppMessages.filtersDatesApply(locale: locale))) {
                    if let customRange { store.dateDayRange = customRange }
                }
                .disabled(customRange == nil)
            }
            if let range = store.dateDayRange {
                Text(AppMessages.filtersDatesApplied(range.start, range.end, locale: locale))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Button(String(localized: AppMessages.filtersDatesClear(locale: locale))) {
                    store.dateDayRange = nil
                    editingCustomDates = false
                }
            }
        } header: {
            if part == nil { Text(AppMessages.filtersDatesHeader(locale: locale)) }
        } footer: {
            Text(AppMessages.filtersDatesFooter(locale: locale))
        }
        .onAppear { loadDateDraft() }
        .onChange(of: store.dateDayRange) { _, _ in loadDateDraft() }
    }

    private var hasRegions: Bool { FilterPart.region.isOffered(store) }

    private var regionSection: some View {
        let countries = Regions.options(store.activities.map(PlaceLibrary.regions))
        let title = FilterPart.region.title(locale: locale)
        let picker = ActivityRegionPicker(countries: countries, selection: $store.regionFilter)
        return Section {
            if inNavigationStack || part == .region {
                NavigationLink { picker } label: { regionLabel(title) }
                    .accessibilityIdentifier("region-filter")
            } else {
                Button { showsRegionPicker = true } label: { regionLabel(title) }
                    .foregroundStyle(.primary)
                    .accessibilityIdentifier("region-filter")
                    .popover(isPresented: $showsRegionPicker, arrowEdge: .leading) {
                        NavigationStack { picker }
                            .frame(width: 320, height: 420)
                            .presentationCompactAdaptation(.popover)
                    }
            }
        }
    }

    private func regionLabel(_ title: String) -> some View {
        LabeledContent(title) {
            if let region = store.regionFilter {
                HStack(spacing: 6) {
                    Text(verbatim: Regions.flag(region)).accessibilityHidden(true)
                    Text(verbatim: Regions.name(region)).lineLimit(1)
                }
            } else {
                Text(AppMessages.filtersRegionAny(locale: locale))
            }
        }
    }

    private func metricsSection(_ metrics: [FilterPart]) -> some View {
        Section {
            if metrics.contains(.distance) {
                NumericFilterRow(title: FilterPart.distance.title(locale: locale), icon: "ruler", unit: units.distanceUnit, scale: units.distanceScale, filter: $store.distanceFilter, suggestedMaximum: max(100, (store.activities.compactMap(\.distance).max() ?? 0) / units.distanceScale))
            }
            if metrics.contains(.duration) {
                NumericFilterRow(title: FilterPart.duration.title(locale: locale), icon: "stopwatch", unit: "h", scale: 3_600, filter: $store.durationFilter, suggestedMaximum: max(12, Double(store.activities.compactMap(\.elapsedTime).max() ?? 0) / 3600), step: 0.25)
            }
            if metrics.contains(.elevation) {
                NumericFilterRow(title: FilterPart.elevation.title(locale: locale), icon: "mountain.2", unit: units.elevationUnit, scale: units.elevationScale, filter: $store.elevationFilter, suggestedMaximum: max(3000, store.activities.compactMap(\.totalElevationGain).max() ?? 0) / units.elevationScale, step: 50)
            }
        } header: {
            if part == nil { Text(AppMessages.filtersMeasurementsHeader(locale: locale)) }
        } footer: {
            Text(AppMessages.filtersMeasurementsFooter(locale: locale))
        }
    }

    private var binarySection: some View {
        Section {
            binaryPicker(String(localized: AppMessages.metricCommute(locale: locale)), value: $store.commuteOnly)
            binaryPicker(String(localized: AppMessages.metricPrivate(locale: locale)), value: $store.privateFilter)
            binaryPicker(String(localized: AppMessages.metricFlagged(locale: locale)), value: $store.flaggedFilter)
        } header: {
            if part == nil { Text(AppMessages.activityDetailsTitle(locale: locale)) }
        } footer: {
            Text(AppMessages.filtersDetailsFooter(locale: locale))
        }
    }

    private func binaryPicker(_ title: String, value: Binding<Bool?>) -> some View {
        Picker(title, selection: Binding(
            get: { BinaryFilterMode(value.wrappedValue) },
            set: { value.wrappedValue = $0.value }
        )) {
            ForEach(BinaryFilterMode.allCases) { mode in Text(mode.rawValue).tag(mode) }
        }
    }

    private var customRange: ActivityDayRange? { ActivityDayRange(start: startDate, end: endDate) }

    private var dateSelection: Binding<ActivityDatePreset> {
        Binding(
            get: {
                if editingCustomDates { return .custom }
                guard let range = store.dateDayRange else { return .allTime }
                return ActivityDatePreset.allCases.first { $0 != .custom && $0.range() == range } ?? .custom
            },
            set: { preset in
                editingCustomDates = preset == .custom
                if preset == .custom { loadDateDraft() }
                else { store.dateDayRange = preset.range() }
            }
        )
    }

    private func loadDateDraft() {
        if let range = store.dateDayRange?.pickerRange() {
            startDate = range.lowerBound
            endDate = range.upperBound
        } else {
            endDate = Date()
            startDate = ActivityDayRange.calendar(timeZone: .current).date(byAdding: .year, value: -1, to: endDate) ?? endDate
        }
    }
}

/// The panel's independently usable parts, in panel order.
enum FilterPart: CaseIterable, Identifiable {
    case text, selection, sports, dates, region, distance, duration, elevation, details

    var id: Self { self }

    var title: String { title(locale: .current) }
    func title(locale: Locale) -> String {
        let resource: LocalizedStringResource = switch self {
        case .text: AppMessages.filtersPartText(locale: locale)
        case .selection: AppMessages.filtersPartSelection(locale: locale)
        case .sports: AppMessages.filtersSports(locale: locale)
        case .dates: AppMessages.filtersPartDates(locale: locale)
        case .region: AppMessages.filtersPartRegion(locale: locale)
        case .distance: AppMessages.metricDistance(locale: locale)
        case .duration: AppMessages.filtersPartDuration(locale: locale)
        case .elevation: AppMessages.filtersPartElevation(locale: locale)
        case .details: AppMessages.activityDetailsTitle(locale: locale)
        }
        return String(localized: resource)
    }

    var symbol: String {
        switch self {
        case .text: "magnifyingglass"
        case .selection: "line.3.horizontal.decrease"
        case .sports: "figure.run"
        case .dates: "calendar"
        case .region: "globe.europe.africa"
        case .distance: "ruler"
        case .duration: "stopwatch"
        case .elevation: "mountain.2"
        case .details: "flag"
        }
    }

    /// Stats measures its own periods, so it has no date filter.
    static func available(in scope: FilterScope) -> [FilterPart] {
        scope == .stats ? [.sports] : allCases
    }

    /// Text and place filters are set from header search: shown only while on.
    /// Regions only once activities have some.
    @MainActor func isOffered(_ store: ActivityStore) -> Bool {
        switch self {
        case .text: isActive(store)
        case .region: isActive(store) || store.activities.contains { !PlaceLibrary.regions($0).isEmpty }
        default: true
        }
    }

    /// Matches the parts `ActivityStore.activeFilterCount` counts.
    @MainActor func isActive(_ store: ActivityStore) -> Bool {
        switch self {
        case .selection: store.onlySelected
        case .text: store.selectedPlace != nil || !store.searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        case .sports: store.activeSportTypes != Set(SportType.allCases)
        case .dates: store.dateDayRange != nil
        case .region: store.regionFilter != nil
        case .distance: store.distanceFilter != nil
        case .duration: store.durationFilter != nil
        case .elevation: store.elevationFilter != nil
        case .details: store.commuteOnly != nil || store.privateFilter != nil || store.flaggedFilter != nil
        }
    }
}

enum FilterScope {
    case browsing, stats

    @MainActor func reset(_ store: ActivityStore) {
        if self == .stats { store.resetStatsScope() }
        else { store.resetFilters() }
    }
}

/// Reset also discards local numeric/date drafts when no predicates are applied.
/// Keep it available in both full-panel and rail presentations; the store's
/// reset revision invalidates draft editors without unnecessary filter work.
struct FilterResetButton: View {
    @Environment(\.locale) private var locale
    let store: ActivityStore
    let scope: FilterScope
    var iconOnly = false
    var body: some View {
        Button { scope.reset(store) } label: {
            if iconOnly {
                Image(systemName: "arrow.counterclockwise")
                    .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                    .contentShape(Rectangle())
            } else { Text(AppMessages.filtersReset(locale: locale)).frame(minHeight: AppTheme.minimumTarget) }
        }
        .accessibilityLabel(scope == .stats ? String(localized: AppMessages.filtersResetStatsScope(locale: locale)) : String(localized: AppMessages.filtersResetAll(locale: locale)))
        .accessibilityIdentifier("filter-reset")
    }
}
