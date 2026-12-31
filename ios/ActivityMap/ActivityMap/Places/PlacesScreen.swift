import SwiftUI
import UIKit

/// The Places tab: peaks, passes and huts visited by the activities the shared
/// filters include. Sorting, place-specific filters and header search only
/// concern this list; a place's detail page always covers the whole library.
struct PlacesScreen: View {
    @Bindable var store: ActivityStore
    var emptyState: BrowsingPresentation.EmptyState? = nil
    var recover: (BrowsingPresentation.Recovery) -> Void = { _ in }

    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.browsePaneWidth) private var paneWidth
    @Environment(\.placesShellNavigation) private var shellNavigation
    @Environment(\.placesRootHeader) private var shellHeader
    @Environment(\.headerSearch) private var headerSearch
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    @Environment(\.locale) private var locale

    @State private var sort = PlaceSort.default
    @State private var filters = PlaceListFilters()
    @State private var inspectedPlaceID: String?
    @State private var inspectedVisitActivityID: Int?
    @State private var pushedPlace = false
    @State private var showingFiltersSheet = false

    private var units: UnitSystem { preferences?.units ?? .metric }
    private var dateFormat: PreferredDateFormat { preferences?.dateFormat ?? .system }
    private var isActiveTab: Bool { store.selectedTab == .places }
    private var trimmedQuery: String { isActiveTab && headerSearch?.isActive == true ? headerSearch!.trimmedQuery : "" }

    private var hasPushedDetail: Bool {
        get { shellNavigation?.detailPresented ?? pushedPlace }
        nonmutating set {
            if let shellNavigation { shellNavigation.detailPresented = newValue }
            pushedPlace = newValue
        }
    }

    var body: some View {
        // Avoid rebuilding/sorting the place library when another tab is active
        // (e.g. filter changes or header-search typing on Map or List).
        let active = isActiveTab
        let browsingCount = active ? store.browsingActivities.count : 0
        let visited = active
            ? store.browsingPlaceLibrary
            : PlaceLibrary(activities: [], userID: nil, libraryComplete: true)
        let normalizedQuery = active ? PlaceLibrary.normalizedSearch(trimmedQuery) : ""
        let searched = !active
            ? []
            : normalizedQuery.isEmpty
                ? visited.places
                : visited.places.filter { PlaceLibrary.normalizedSearch($0.place.name).contains(normalizedQuery) }
        let filtered = !active ? [] : (filters.isActive ? searched.filter { filters.matches($0) } : searched)
        let sorted = active ? sort.sorted(filtered) : []
        let waitingCount = active ? ((visited.statusCounts["pending"] ?? 0) + (visited.statusCounts["unknown"] ?? 0)) : 0

        GeometryReader { geometry in
            let width = paneWidth ?? geometry.size.width
            let adjacent = BrowsePaneLayout.supportsDetail(
                width: width,
                regular: sizeClass == .regular,
                accessibilityText: typeSize.isAccessibilitySize
            )
            let showsPanel = adjacent && !hasPushedDetail && inspectedPlaceID != nil
            let panelWidth = min(420, max(340, width * 0.42))
            let listWidth = showsPanel ? max(0, width - panelWidth - 1) : width

            HStack(spacing: 0) {
                placesList(
                    places: sorted,
                    totalBeforePlaceFilters: searched.count,
                    visitedLibrary: visited,
                    browsingCount: browsingCount,
                    waitingCount: waitingCount,
                    selectedPlaceID: showsPanel ? inspectedPlaceID : nil,
                    adjacent: adjacent
                )
                .frame(width: listWidth, alignment: .leading)

                if showsPanel, let placeID = inspectedPlaceID {
                    Divider().ignoresSafeArea(edges: .bottom)
                    sidePanel(placeID: placeID, orderedIDs: sorted.map(\.id))
                        .frame(width: panelWidth)
                        .frame(maxHeight: .infinity)
                        .accessibilityIdentifier("places-detail-panel")
                }
            }
            .modifier(PlacesRootChrome(header: shellHeader))
            .navigationDestination(item: Binding<String?>(
                get: { (!adjacent || hasPushedDetail) && store.selectedTab == .places ? inspectedPlaceID : nil },
                set: { next in
                    if next == nil {
                        inspectedPlaceID = nil
                        inspectedVisitActivityID = nil
                        hasPushedDetail = false
                    }
                }
            )) { placeID in
                PlaceDetailDestination(
                    store: store,
                    placeID: placeID,
                    orderedIDs: sorted.map(\.id),
                    onSelectPlace: { nextID in
                        inspectedVisitActivityID = nil
                        inspectedPlaceID = nextID
                    },
                    onShow: { place, tab in
                        inspectedPlaceID = nil
                        inspectedVisitActivityID = nil
                        hasPushedDetail = false
                        store.show(place, in: tab)
                    }
                )
            }
            .onChange(of: adjacent) { _, isAdjacent in
                if !isAdjacent, inspectedPlaceID != nil, store.selectedTab == .places {
                    hasPushedDetail = true
                }
            }
            .onChange(of: store.activitiesRevision) { _, _ in
                if let id = inspectedPlaceID, store.placeLibrary.byID[id] == nil {
                    inspectedPlaceID = nil
                    inspectedVisitActivityID = nil
                    hasPushedDetail = false
                }
            }
            .onChange(of: headerSearch?.submitCount ?? 0) { _, _ in
                guard store.selectedTab == .places, !normalizedQuery.isEmpty, let first = sorted.first else { return }
                openPlace(first.id, adjacent: adjacent)
                headerSearch?.end()
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            placesFooter(shown: sorted.count, total: searched.count, waiting: waitingCount)
        }
        .ignoresSafeArea(.keyboard, edges: .bottom)
        .onAppear {
            if inspectedPlaceID == nil { hasPushedDetail = false }
        }
        .sheet(isPresented: $showingFiltersSheet) {
            PlaceFiltersSheet(filters: $filters, countries: Regions.options(store.browsingPlaceLibrary.places.map(\.regions)))
        }
    }

    private func openPlace(_ id: String, adjacent: Bool) {
        inspectedVisitActivityID = nil
        inspectedPlaceID = id
        if !adjacent { hasPushedDetail = true }
        if headerSearch?.isActive == true {
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        }
    }

    private func placesList(
        places: [LibraryPlace],
        totalBeforePlaceFilters: Int,
        visitedLibrary: PlaceLibrary,
        browsingCount: Int,
        waitingCount: Int,
        selectedPlaceID: String?,
        adjacent: Bool
    ) -> some View {
        List {
            if !trimmedQuery.isEmpty {
                HStack {
                    Text("\(places.count) \(places.count == 1 ? "place" : "places") matching “\(trimmedQuery)”")
                        .font(.footnote)
                        .foregroundStyle(AppTheme.secondaryText)
                        .accessibilityIdentifier("places-search-count")
                    Spacer(minLength: 8)
                }
                .listRowSeparator(.hidden)
            }

            ForEach(places) { item in
                let isSelected = item.id == selectedPlaceID
                Button { openPlace(item.id, adjacent: adjacent) } label: {
                    PlaceRowView(item: item, units: units, dateFormat: dateFormat, locale: locale)
                }
                .buttonStyle(.plain)
                .listRowInsets(EdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12))
                .listRowBackground(isSelected ? AppTheme.accent.opacity(0.12) : Color.clear)
                .contextMenu {
                    Button { store.show(item, in: .list) } label: {
                        Label("Show activities", systemImage: "list.bullet")
                    }
                    Button { store.show(item, in: .map) } label: {
                        Label("Show on map", systemImage: "map")
                    }
                }
                .accessibilityIdentifier("place-row-\(item.id)")
            }

            if places.isEmpty {
                emptyPlacesView(
                    visitedLibrary: visitedLibrary,
                    browsingCount: browsingCount,
                    waitingCount: waitingCount
                )
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
        }
        .listStyle(.plain)
        .scrollDismissesKeyboard(headerSearch?.isActive == true ? .immediately : .automatic)
        .accessibilityIdentifier("places-list")
    }

    @ViewBuilder
    private func emptyPlacesView(
        visitedLibrary: PlaceLibrary,
        browsingCount: Int,
        waitingCount: Int
    ) -> some View {
        if browsingCount > 0 {
            VStack(spacing: 10) {
                Text(emptyPlacesMessage(visitedCount: visitedLibrary.places.count, waitingCount: waitingCount))
                    .font(.subheadline)
                    .foregroundStyle(AppTheme.secondaryText)
                    .multilineTextAlignment(.center)
                if !visitedLibrary.places.isEmpty && filters.isActive {
                    Button("Clear place filters") { filters.reset() }
                        .font(.subheadline.weight(.medium))
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 32)
            .padding(.horizontal, 16)
        } else if let emptyState {
            BrowsingEmptyView(state: emptyState, recover: recover, scrolls: false)
        }
    }

    private func emptyPlacesMessage(visitedCount: Int, waitingCount: Int) -> String {
        if visitedCount > 0 {
            return "No matching places"
        }
        if waitingCount > 0 {
            return "Places on these activities have not been checked yet. They appear after matching and the next sync."
        }
        if store.activeFilterCount > 0 || store.onlySelected {
            return "No visited places on these activities"
        }
        return "No visited peaks, passes or huts yet"
    }

    @ViewBuilder
    private func sidePanel(placeID: String, orderedIDs: [String]) -> some View {
        if let place = store.placeLibrary.byID[placeID] {
            if let activityID = inspectedVisitActivityID, place.activityIDs.contains(activityID) {
                VStack(spacing: 0) {
                    HStack(spacing: 8) {
                        Button { inspectedVisitActivityID = nil } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "chevron.left")
                                Text("Back to \(place.place.name)").lineLimit(1)
                            }
                            .font(.subheadline.weight(.medium))
                            .frame(minHeight: AppTheme.minimumTarget)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(AppTheme.accent)
                        .accessibilityIdentifier("places-panel-back")
                        Spacer(minLength: 8)
                        closePanelButton
                    }
                    .padding(.horizontal, AppTheme.Spacing.large)
                    .padding(.vertical, 4)
                    Divider()
                    ActivityDetailPanel(store: store, activityID: activityID, hostTab: .places)
                }
            } else {
                let index = orderedIDs.firstIndex(of: placeID)
                let previous = index.flatMap { $0 > 0 ? orderedIDs[$0 - 1] : nil }
                let next = index.flatMap { $0 + 1 < orderedIDs.count ? orderedIDs[$0 + 1] : nil }
                PlacePageView(
                    store: store,
                    place: place,
                    headerTrailingInset: AppTheme.minimumTarget,
                    onOpenActivity: { inspectedVisitActivityID = $0 },
                    onShow: { destination in store.show(place, in: destination) }
                )
                .overlay(alignment: .topTrailing) {
                    closePanelButton
                        .padding(.trailing, AppTheme.Spacing.large)
                        .padding(.top, AppTheme.Spacing.small)
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if orderedIDs.count > 1, let index {
                        HStack {
                            Text("\(index + 1) of \(orderedIDs.count)")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(AppTheme.secondaryText)
                            Spacer()
                            Button {
                                if let previous { inspectedPlaceID = previous }
                            } label: {
                                Image(systemName: "chevron.up")
                                    .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                            }
                            .disabled(previous == nil)
                            .accessibilityLabel("Previous place")
                            Button {
                                if let next { inspectedPlaceID = next }
                            } label: {
                                Image(systemName: "chevron.down")
                                    .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                            }
                            .disabled(next == nil)
                            .accessibilityLabel("Next place")
                        }
                        .padding(.horizontal, AppTheme.Spacing.large)
                        .background(.bar)
                        .overlay(alignment: .top) { Color(uiColor: .separator).frame(height: 0.5) }
                    }
                }
            }
        } else {
            ContentUnavailableView("Place unavailable", systemImage: "mappin.slash")
        }
    }

    private var closePanelButton: some View {
        Button {
            inspectedPlaceID = nil
            inspectedVisitActivityID = nil
        } label: {
            BrowseActionIcon(.close)
                .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Close place details")
        .accessibilityIdentifier("places-detail-close")
    }

    private func placesFooter(shown: Int, total: Int, waiting: Int) -> some View {
        HStack(spacing: 8) {
            HStack(spacing: 4) {
                if filters.isActive {
                    Text("\(shown) of \(total) \(total == 1 ? "place" : "places")")
                } else {
                    Text("\(total) \(total == 1 ? "place" : "places")")
                }
                if waiting > 0 {
                    Text("· \(waiting) not checked")
                        .lineLimit(1)
                }
            }
            .font(.caption.monospacedDigit())
            .foregroundStyle(AppTheme.secondaryText)
            .lineLimit(1)
            .accessibilityIdentifier("places-footer-count")

            if filters.isActive {
                Button("Clear") { filters.reset() }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(AppTheme.accent)
                    .accessibilityIdentifier("places-footer-clear")
            }

            Spacer(minLength: 4)

            Button { showingFiltersSheet = true } label: {
                Image(systemName: filters.isActive ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                    .font(.body)
                    .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(filters.isActive ? AppTheme.accent : .secondary)
            .accessibilityLabel(filters.isActive ? "Place filters, \(filters.activeCount) active" : "Place filters")
            .accessibilityIdentifier("places-filter-button")

            Menu {
                ForEach(PlaceSort.Column.allCases, id: \.self) { column in
                    Button { sort.select(column) } label: {
                        if sort.column == column {
                            Label(column.title, systemImage: sort.descending ? "arrow.down" : "arrow.up")
                        } else {
                            Text(column.title)
                        }
                    }
                }
            } label: {
                Image(systemName: "arrow.up.arrow.down")
                    .font(.body)
                    .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                    .contentShape(Rectangle())
            }
            .foregroundStyle(.secondary)
            .accessibilityLabel("Sort places: \(sort.column.title), \(sort.descending ? "descending" : "ascending")")
            .accessibilityIdentifier("places-sort-button")
        }
        .padding(.horizontal, 12)
        .background(.bar)
        .overlay(alignment: .top) { Color(uiColor: .separator).frame(height: 0.5) }
        .accessibilityIdentifier("places-footer")
    }
}

private struct PlaceRowView: View {
    let item: LibraryPlace
    let units: UnitSystem
    let dateFormat: PreferredDateFormat
    let locale: Locale

    var body: some View {
        HStack(spacing: 12) {
            PlaceGlyphBadge(kind: item.place.kind, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: item.place.name)
                    .font(.subheadline.weight(.medium))
                    .lineLimit(1)
                Text(subtitle)
                    .font(.caption)
                    .foregroundStyle(AppTheme.secondaryText)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            VStack(alignment: .trailing, spacing: 2) {
                Text("\(item.activityCount) \(item.activityCount == 1 ? "visit" : "visits")")
                    .font(.caption.weight(.medium))
                    .monospacedDigit()
                Text(Formatters.shortDate(item.latestVisit, timeZone: .gmt, locale: locale, dateFormat: dateFormat))
                    .font(.caption2)
                    .monospacedDigit()
                    .foregroundStyle(AppTheme.secondaryText)
            }
            .fixedSize()
        }
        .contentShape(Rectangle())
    }

    private var subtitle: String {
        var parts = [item.kindLabel]
        if let elevation = item.place.elevationM {
            parts.append(Formatters.elevation(elevation, locale: locale, units: units))
        }
        // The regions alone tell where it is; the place page adds the countries.
        parts += item.regions.map(Regions.name)
        return parts.joined(separator: " · ")
    }
}

/// Pushed place page on narrow windows (iPhone / accessibility text).
private struct PlaceDetailDestination: View {
    @Bindable var store: ActivityStore
    let placeID: String
    let orderedIDs: [String]
    let onSelectPlace: (String) -> Void
    let onShow: (LibraryPlace, AppTab) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var nestedActivityID: Int?
    @State private var navigationReference = DetailNavigationReference()

    private var place: LibraryPlace? { store.placeLibrary.byID[placeID] }

    var body: some View {
        Group {
            if let place {
                PlacePageView(
                    store: store,
                    place: place,
                    showsHeader: false,
                    onOpenActivity: { nestedActivityID = $0 },
                    onShow: { destination in onShow(place, destination) }
                )
            } else {
                ContentUnavailableView("Place unavailable", systemImage: "mappin.slash")
            }
        }
        .background(AppTheme.surface)
        .navigationBarBackButtonHidden()
        .appNavigationBar(toolbar)
        .background(DetailBackGesture(navigationReference: navigationReference))
        .accessibilityAction(.escape) { dismiss() }
        .navigationDestination(item: $nestedActivityID) { activityID in
            ActivityDetailView(
                store: store,
                activityID: activityID,
                backLabel: place.map { "Back to \($0.place.name)" } ?? "Back to place",
                backIdentifier: "place-activity-back",
                hostTab: .places
            )
        }
    }

    private var toolbar: AppToolbar {
        let index = orderedIDs.firstIndex(of: placeID)
        let previous = index.flatMap { $0 > 0 ? orderedIDs[$0 - 1] : nil }
        let next = index.flatMap { $0 + 1 < orderedIDs.count ? orderedIDs[$0 + 1] : nil }
        let position = (orderedIDs.count > 1 && index != nil) ? "\(index! + 1) of \(orderedIDs.count)" : nil

        return AppToolbar(
            leading: AnyView(AppToolbarBackButton(label: "Back to places", identifier: "places-detail-back") { dismiss() }),
            principal: AnyView(Group {
                if let place {
                    Text(verbatim: place.place.name)
                        .font(.headline)
                        .foregroundStyle(.white)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }),
            trailing: AnyView(Group {
                if orderedIDs.count > 1 {
                    ActivityDetailStepButtons(
                        previous: previous.map { id in { onSelectPlace(id) } },
                        next: next.map { id in { onSelectPlace(id) } },
                        position: position,
                        onNavigationBar: true
                    )
                }
            })
        )
    }
}

private struct PlaceFiltersSheet: View {
    @Binding var filters: PlaceListFilters
    let countries: [Regions.Country]
    @Environment(\.dismiss) private var dismiss
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    @State private var elevationText = ""
    @State private var visitsText = ""

    private var units: UnitSystem { preferences?.units ?? .metric }

    var body: some View {
        NavigationStack {
            Form {
                Section("Show only") {
                    kindRow(.peak, label: "Peaks")
                    kindRow(.pass, label: "Passes")
                    kindRow(.hut, label: "Huts")
                }
                if !countries.isEmpty || !filters.regions.isEmpty {
                    Section {
                        NavigationLink {
                            PlaceRegionList(selection: $filters.regions, countries: countries)
                        } label: {
                            LabeledContent("Countries and regions") {
                                Text(verbatim: filters.regions.isEmpty ? "All" : filters.regions.map(Regions.name).sorted().joined(separator: ", "))
                                    .lineLimit(1)
                            }
                        }
                        .accessibilityIdentifier("place-filter-regions")
                    }
                }
                Section("Minimums") {
                    HStack {
                        Text("Elevation at least")
                        Spacer()
                        TextField("0", text: $elevationText)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 80)
                            .onChange(of: elevationText) { _, newValue in
                                let digits = newValue.filter(\.isNumber)
                                if digits != newValue { elevationText = digits }
                                if let val = Double(digits), val > 0 {
                                    filters.minimumElevationM = val * units.elevationScale
                                } else {
                                    filters.minimumElevationM = nil
                                }
                            }
                        Text(units.elevationUnit)
                            .foregroundStyle(AppTheme.secondaryText)
                    }
                    HStack {
                        Text("Visits at least")
                        Spacer()
                        TextField("0", text: $visitsText)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 80)
                            .onChange(of: visitsText) { _, newValue in
                                let digits = newValue.filter(\.isNumber)
                                if digits != newValue { visitsText = digits }
                                if let val = Int(digits), val > 0 {
                                    filters.minimumVisits = val
                                } else {
                                    filters.minimumVisits = nil
                                }
                            }
                    }
                }
            }
            .navigationTitle("Place filters")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if filters.isActive {
                        Button("Reset") {
                            filters.reset()
                            elevationText = ""
                            visitsText = ""
                        }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .onAppear {
                if let elev = filters.minimumElevationM, elev > 0 {
                    elevationText = "\(Int((elev / units.elevationScale).rounded()))"
                }
                if let visits = filters.minimumVisits, visits > 0 {
                    visitsText = "\(visits)"
                }
            }
        }
        .presentationDetents([.medium])
    }

    private func kindRow(_ kind: ActivityMapAPI.PlaceKind, label: String) -> some View {
        let selected = filters.kinds.contains(kind)
        return Button {
            if selected { filters.kinds.remove(kind) } else { filters.kinds.insert(kind) }
        } label: {
            HStack(spacing: 10) {
                PlaceGlyph(kind: kind).fill(Color.primary).frame(width: 18, height: 18)
                Text(label).foregroundStyle(.primary)
                Spacer()
                if selected {
                    Image(systemName: "checkmark").foregroundStyle(AppTheme.accent).fontWeight(.semibold)
                }
            }
        }
    }
}

private struct PlacesRootChrome: ViewModifier {
    let header: AppToolbar?
    @ViewBuilder func body(content: Content) -> some View {
        if let header {
            content.appNavigationBar(header)
        } else {
            content
        }
    }
}

/// Every country and region with visited places. Choosing several shows places
/// in any of them, a country all its regions.
private struct PlaceRegionList: View {
    @Binding var selection: Set<String>
    let countries: [Regions.Country]

    var body: some View {
        // A chosen one stays, so that it can be cleared.
        let listed = Set(countries.flatMap { [$0.option.code] + $0.regions.map(\.code) })
        let gone = selection.subtracting(listed).sorted()
        List {
            ForEach(gone, id: \.self) { row(.init(code: $0, name: Regions.name($0), count: 0)) }
            ForEach(countries) { country in
                Section {
                    row(country.option)
                    ForEach(country.regions) { row($0).padding(.leading, 20) }
                }
            }
        }
        .navigationTitle("Countries and regions")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ option: Regions.Option) -> some View {
        let selected = selection.contains(option.code)
        return Button {
            if selected { selection.remove(option.code) } else { selection.insert(option.code) }
        } label: {
            HStack(spacing: 10) {
                Text(verbatim: option.name).foregroundStyle(.primary)
                Spacer()
                if selected {
                    Image(systemName: "checkmark").foregroundStyle(AppTheme.accent).fontWeight(.semibold)
                }
                Text(option.count, format: .number).monospacedDigit().foregroundStyle(AppTheme.secondaryText)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("place-region-\(option.code)")
    }
}
