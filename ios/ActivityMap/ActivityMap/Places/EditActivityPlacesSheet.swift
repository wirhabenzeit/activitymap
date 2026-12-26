import SwiftUI

/// Native editor for manually adding, removing, restoring or resetting visited
/// places on an activity, mirroring `EditActivityPlacesDialog` on web.
struct EditActivityPlacesSheet: View {
    let activityID: String
    let activityName: String
    let service: PlaceOverridesService

    @Environment(\.dismiss) private var dismiss
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    @Environment(\.locale) private var locale

    private enum LoadState: Equatable {
        case loading
        case loaded(PlaceOverrideEditorState)
        case unavailable
        case failed
    }

    @State private var loadState: LoadState = .loading
    @State private var nearby: [NearbyPlaceCandidate] = []
    @State private var loadingNearby = false
    @State private var nearbyLoaded = false
    @State private var query = ""
    @State private var searchResults: [PlaceSearchCandidate] = []
    @State private var searching = false
    @State private var searchTask: Task<Void, Never>?
    @State private var pendingKey: String?
    @State private var errorMessage: String?

    private var editorState: PlaceOverrideEditorState? {
        if case .loaded(let state) = loadState { return state }
        return nil
    }

    private var units: UnitSystem { preferences?.units ?? .metric }
    private var trimmedQuery: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var showingSearch: Bool { trimmedQuery.count >= 2 }

    var body: some View {
        NavigationStack {
            Group {
                switch loadState {
                case .loading:
                    ProgressView("Loading places…")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                case .unavailable:
                    ContentUnavailableView(
                        "Activity unavailable",
                        systemImage: "figure.run.circle",
                        description: Text("This activity is no longer in your library.")
                    )
                case .failed:
                    ContentUnavailableView {
                        Label("Could not load places", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text("Please close and try again in a moment.")
                    } actions: {
                        Button("Retry") { Task { await initialLoad() } }
                    }
                case .loaded(let state):
                    editorList(state: state)
                }
            }
            .navigationTitle("Edit visited places")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if editorState?.hasOverrides == true {
                    ToolbarItem(placement: .cancellationAction) {
                        Button {
                            Task { await handleReset() }
                        } label: {
                            if pendingKey == "reset" {
                                ProgressView()
                            } else {
                                Text("Reset to auto")
                            }
                        }
                        .disabled(pendingKey != nil)
                        .accessibilityIdentifier("place-editor-reset")
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("place-editor-done")
                }
            }
            .alert("Place update failed", isPresented: Binding(
                get: { errorMessage != nil },
                set: { if !$0 { errorMessage = nil } }
            )) {
                Button("OK", role: .cancel) { errorMessage = nil }
            } message: {
                Text(errorMessage ?? "Please try again.")
            }
            .task(id: activityID) {
                await initialLoad()
            }
            .onDisappear {
                searchTask?.cancel()
            }
        }
    }

    private func editorList(state: PlaceOverrideEditorState) -> some View {
        List {
            Section {
                Text(verbatim: activityName)
                    .font(.subheadline)
                    .foregroundStyle(AppTheme.secondaryText)
            }

            Section("Visited (\(state.visited.count))") {
                if state.visited.isEmpty {
                    Text("No visited places recorded for this activity.")
                        .font(.subheadline)
                        .foregroundStyle(AppTheme.secondaryText)
                } else {
                    ForEach(state.visited, id: \.id) { place in
                        visitedRow(place)
                    }
                }
            }

            Section("Add a place") {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(AppTheme.secondaryText)
                    TextField("Search peaks, passes, huts…", text: $query)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("place-editor-search")
                        .onChange(of: query) { _, newValue in
                            scheduleSearch(for: newValue)
                        }
                    if !query.isEmpty {
                        Button {
                            query = ""
                            searchTask?.cancel()
                            searchResults = []
                            searching = false
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(AppTheme.secondaryText)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Clear search")
                    }
                }

                if showingSearch {
                    if searching {
                        HStack(spacing: 8) {
                            ProgressView()
                            Text("Searching…").font(.subheadline).foregroundStyle(AppTheme.secondaryText)
                        }
                    } else if searchResults.isEmpty {
                        Text("No matching places found.")
                            .font(.subheadline)
                            .foregroundStyle(AppTheme.secondaryText)
                    } else {
                        ForEach(searchResults) { candidate in
                            searchCandidateRow(candidate)
                        }
                    }
                } else if state.canDiscoverNearby {
                    if loadingNearby {
                        HStack(spacing: 8) {
                            ProgressView()
                            Text("Finding nearby places…").font(.subheadline).foregroundStyle(AppTheme.secondaryText)
                        }
                    } else if nearbyLoaded && nearby.isEmpty {
                        Text("No other places found near this route. Try searching by name above.")
                            .font(.subheadline)
                            .foregroundStyle(AppTheme.secondaryText)
                    } else {
                        ForEach(nearby) { candidate in
                            nearbyCandidateRow(candidate)
                        }
                    }
                }
            }

            if !state.removedAuto.isEmpty {
                Section("Removed automatic matches (\(state.removedAuto.count))") {
                    ForEach(state.removedAuto, id: \.id) { place in
                        removedAutoRow(place)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .accessibilityIdentifier("place-editor-list")
    }

    private func visitedRow(_ place: ActivityMapAPI.MatchedPlace) -> some View {
        let busy = pendingKey == "remove:\(place.id)"
        return HStack(spacing: 10) {
            PlaceGlyph(kind: place.kind)
                .fill(Color.primary)
                .frame(width: 18, height: 18)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(verbatim: place.name)
                        .font(.subheadline.weight(.medium))
                        .lineLimit(1)
                    if let elevation = place.elevationM {
                        Text(Formatters.elevation(elevation, locale: locale, units: units))
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(AppTheme.secondaryText)
                    }
                }
                Text(place.source == .manual ? "Added manually" : "Matched automatically")
                    .font(.caption)
                    .foregroundStyle(AppTheme.secondaryText)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Button(role: .destructive) {
                Task { await handleRemove(place.id) }
            } label: {
                if busy {
                    ProgressView()
                } else {
                    Label("Remove", systemImage: "trash")
                        .font(.caption.weight(.medium))
                }
            }
            .buttonStyle(.borderless)
            .disabled(pendingKey != nil)
            .accessibilityLabel("Remove \(place.name)")
            .accessibilityIdentifier("place-editor-remove-\(place.id)")
        }
    }

    private func searchCandidateRow(_ candidate: PlaceSearchCandidate) -> some View {
        let busy = pendingKey == "add:\(candidate.id)"
        return HStack(spacing: 10) {
            PlaceGlyph(kind: candidate.primaryKind)
                .fill(Color.primary)
                .frame(width: 18, height: 18)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(verbatim: candidate.name)
                        .font(.subheadline.weight(.medium))
                        .lineLimit(1)
                    if let elevation = candidate.elevationM {
                        Text(Formatters.elevation(elevation, locale: locale, units: units))
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(AppTheme.secondaryText)
                    }
                }
                if let dist = candidate.distanceFromStartM {
                    Text("\(formatShortDistance(dist)) from start")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(AppTheme.secondaryText)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Button {
                Task { await handleAdd(candidate.id, visitDistance: .snap) }
            } label: {
                if busy {
                    ProgressView()
                } else {
                    Label("Add", systemImage: "plus")
                        .font(.caption.weight(.semibold))
                }
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
            .disabled(pendingKey != nil)
            .accessibilityLabel("Add \(candidate.name)")
            .accessibilityIdentifier("place-editor-add-\(candidate.id)")
        }
    }

    private func nearbyCandidateRow(_ candidate: NearbyPlaceCandidate) -> some View {
        let busy = pendingKey == "add:\(candidate.id)"
        return HStack(spacing: 10) {
            PlaceGlyph(kind: candidate.primaryKind)
                .fill(Color.primary)
                .frame(width: 18, height: 18)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(verbatim: candidate.name)
                        .font(.subheadline.weight(.medium))
                        .lineLimit(1)
                    if let elevation = candidate.elevationM {
                        Text(Formatters.elevation(elevation, locale: locale, units: units))
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(AppTheme.secondaryText)
                    }
                }
                Text("\(formatShortDistance(candidate.distanceFromTrackM)) from track")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(AppTheme.secondaryText)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Button {
                Task { await handleAdd(candidate.id, visitDistance: .explicit(candidate.visitDistanceM)) }
            } label: {
                if busy {
                    ProgressView()
                } else {
                    Label("Add", systemImage: "plus")
                        .font(.caption.weight(.semibold))
                }
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
            .disabled(pendingKey != nil)
            .accessibilityLabel("Add \(candidate.name)")
            .accessibilityIdentifier("place-editor-add-nearby-\(candidate.id)")
        }
    }

    private func removedAutoRow(_ place: ActivityMapAPI.MatchedPlace) -> some View {
        let busy = pendingKey == "restore:\(place.id)"
        return HStack(spacing: 10) {
            PlaceGlyph(kind: place.kind)
                .fill(AppTheme.secondaryText)
                .frame(width: 18, height: 18)
                .opacity(0.6)
            Text(verbatim: place.name)
                .font(.subheadline)
                .foregroundStyle(AppTheme.secondaryText)
                .strikethrough()
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                Task { await handleRestore(place.id) }
            } label: {
                if busy {
                    ProgressView()
                } else {
                    Label("Restore", systemImage: "arrow.uturn.backward")
                        .font(.caption.weight(.medium))
                }
            }
            .buttonStyle(.borderless)
            .disabled(pendingKey != nil)
            .accessibilityLabel("Restore \(place.name)")
            .accessibilityIdentifier("place-editor-restore-\(place.id)")
        }
    }

    private func formatShortDistance(_ metres: Double) -> String {
        if units == .metric && metres < 1000 {
            return "\(Int(metres.rounded())) m"
        }
        return Formatters.distance(metres, locale: locale, units: units)
    }

    private func initialLoad() async {
        loadState = .loading
        do {
            guard let loaded = try await service.editorState(activityID: activityID) else {
                loadState = .unavailable
                return
            }
            loadState = .loaded(loaded)
            if loaded.canDiscoverNearby {
                await loadNearby()
            } else {
                nearby = []
                nearbyLoaded = true
            }
        } catch {
            loadState = .failed
        }
    }

    private func loadNearby() async {
        loadingNearby = true
        defer {
            loadingNearby = false
            nearbyLoaded = true
        }
        do {
            nearby = try await service.nearbyCandidates(activityID: activityID)
        } catch {
            nearby = []
        }
    }

    private func scheduleSearch(for rawValue: String) {
        searchTask?.cancel()
        let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else {
            searchResults = []
            searching = false
            return
        }
        searching = true
        searchTask = Task {
            try? await Task.sleep(for: .milliseconds(220))
            guard !Task.isCancelled else { return }
            do {
                let results = try await service.search(activityID: activityID, query: trimmed)
                guard !Task.isCancelled else { return }
                searchResults = results
            } catch {
                guard !Task.isCancelled else { return }
                searchResults = []
            }
            searching = false
        }
    }

    private func runMutation(key: String, errorTitle: String, work: () async throws -> Void) async {
        guard pendingKey == nil else { return }
        pendingKey = key
        defer { pendingKey = nil }
        do {
            try await work()
        } catch {
            errorMessage = "\(errorTitle). Please try again."
            return
        }
        do {
            if let refreshed = try await service.editorState(activityID: activityID) {
                loadState = .loaded(refreshed)
                let visitedIDs = Set(refreshed.visited.map(\.id))
                nearby.removeAll { visitedIDs.contains($0.id) }
                searchResults.removeAll { visitedIDs.contains($0.id) }
            } else {
                loadState = .unavailable
            }
        } catch {
            errorMessage = "Your change was saved, but the updated places could not be loaded. Close and reopen to refresh."
        }
    }

    private func handleAdd(_ placeID: String, visitDistance: PlaceVisitDistance) async {
        await runMutation(key: "add:\(placeID)", errorTitle: "Could not add place") {
            try await service.add(activityID: activityID, placeID: placeID, visitDistance: visitDistance)
        }
    }

    private func handleRemove(_ placeID: String) async {
        await runMutation(key: "remove:\(placeID)", errorTitle: "Could not remove place") {
            try await service.remove(activityID: activityID, placeID: placeID)
        }
    }

    private func handleRestore(_ placeID: String) async {
        await runMutation(key: "restore:\(placeID)", errorTitle: "Could not restore place") {
            try await service.restore(activityID: activityID, placeID: placeID)
        }
    }

    private func handleReset() async {
        await runMutation(key: "reset", errorTitle: "Could not reset places") {
            try await service.reset(activityID: activityID)
            if editorState?.canDiscoverNearby == true {
                await loadNearby()
            }
        }
    }
}
