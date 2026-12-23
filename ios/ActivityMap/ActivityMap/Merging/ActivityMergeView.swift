import SwiftUI
import UIKit

/// Merge consecutive activities into one new Strava activity: preview, upload,
/// then a checklist for deleting the originals, which Strava lets no app do.
struct ActivityMergeView: View {
    @Bindable var model: ActivityMergeModel
    let store: ActivityStore
    let service: ActivityMergeService?
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    @Environment(\.locale) private var locale
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL
    @State private var currentTime = Date()
    @State private var openError: String?
    @FocusState private var editing: Bool
    private var units: UnitSystem { preferences?.units ?? .metric }

    var body: some View {
        NavigationStack {
            Form {
                switch model.phase {
                case .review, .uploading: review
                case .done(let state): done(state)
                }
            }
            .foregroundStyle(Color.primary)
            .navigationTitle(Text(AppMessages.mergeTitle(locale: locale)))
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(AppTheme.contentBackground, for: .navigationBar)
            .toolbarBackgroundVisibility(.visible, for: .navigationBar)
            .toolbarColorScheme(colorScheme, for: .navigationBar)
            .toolbar { toolbar }
        }
        // The shell's white navigation tint must not reach this sheet.
        .foregroundStyle(Color.primary)
        .tint(AppTheme.accent)
        .interactiveDismissDisabled(model.phase != .review)
        .accessibilityIdentifier("activity-merge")
        .alert(Text(AppMessages.mergeOpenFailed(locale: locale)), isPresented: Binding(
            get: { openError != nil }, set: { if !$0 { openError = nil } })) {
            Button { openError = nil } label: { Text(AppMessages.actionOk(locale: locale)) }
        } message: { Text(verbatim: openError ?? "") }
        .task(id: model.retryAt) {
            guard let deadline = model.retryAt else { return }
            do { try await Task.sleep(for: .seconds(max(0, deadline.timeIntervalSinceNow))) } catch { return }
            currentTime = Date()
        }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        if case .done = model.phase {
            ToolbarItem(placement: .confirmationAction) {
                Button { dismiss() } label: { Text(AppMessages.mergeDone(locale: locale)) }
                    .accessibilityIdentifier("merge-done")
            }
        } else {
            ToolbarItem(placement: .cancellationAction) {
                Button(role: .cancel) { dismiss() } label: { Text(AppMessages.activityEditCancel(locale: locale)) }
                    .disabled(model.isUploading)
                    .accessibilityIdentifier("merge-cancel")
            }
            ToolbarItem(placement: .confirmationAction) {
                Button {
                    editing = false
                    if let service { model.submit(using: service, library: store.activities) }
                } label: { Text(AppMessages.mergeSubmit(locale: locale)).fontWeight(.semibold) }
                    .disabled(!model.canSubmit(library: store.activities, now: currentTime) || unavailable != nil)
                    .accessibilityHint(Text(AppMessages.mergeSubmitHint(locale: locale)))
                    .accessibilityIdentifier("merge-submit")
            }
        }
    }

    private var unavailable: LocalizedStringResource? {
        guard let service else { return AppMessages.mergeBlockConnection(locale: locale) }
        return service.unavailableReason(locale: locale)
    }

    // MARK: Review

    @ViewBuilder private var review: some View {
        let plan = model.plan(library: store.activities)
        if case .uploading(let processing) = model.phase {
            Section {
                HStack(spacing: 12) {
                    ProgressView()
                    Text(processing ? AppMessages.mergeProcessing(locale: locale) : AppMessages.mergeUploading(locale: locale))
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("merge-progress")
            } footer: { Text(AppMessages.mergeKeepOpen(locale: locale)).foregroundStyle(.secondary) }
        }
        if let error = model.errorText {
            Section {
                Text(verbatim: error.string(locale: locale)).foregroundStyle(.red)
                    .accessibilityIdentifier("merge-error")
                if let retry = model.retryAt, retry > currentTime {
                    Text(AppMessages.mutationRetryAfter(retry.formatted(date: .omitted, time: .standard), locale: locale))
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
        if !plan.blockers.isEmpty || unavailable != nil {
            Section {
                ForEach(plan.blockers, id: \.self) { blocker in
                    Text(plan.text(blocker, locale: locale)).foregroundStyle(.red)
                }
                if let unavailable { Text(unavailable).foregroundStyle(.secondary) }
            }.accessibilityIdentifier("merge-blockers")
        }
        Section {
            ForEach(Array(plan.parts.enumerated()), id: \.element.id) { index, part in
                if index > 0 { breakRow(plan.gaps[index - 1]) }
                partRow(part)
            }
        } header: { Text(AppMessages.mergeParts(locale: locale)) }
        footer: { Text(AppMessages.mergeIntro(locale: locale)).foregroundStyle(.secondary) }
        if !plan.warnings.isEmpty {
            Section {
                ForEach(plan.warnings, id: \.self) { warning in
                    Label {
                        Text(plan.text(warning, locale: locale, units: units)).font(.footnote).foregroundStyle(.secondary)
                    } icon: { Image(systemName: "exclamationmark.triangle").foregroundStyle(.orange) }
                }
            }
        }
        Section {
            total(AppMessages.metricDistance(locale: locale), Formatters.distance(plan.distance, locale: locale, units: units))
            total(AppMessages.metricMovingTime(locale: locale), Formatters.duration(plan.movingTime, locale: locale))
            total(AppMessages.metricElapsedTime(locale: locale), Formatters.duration(plan.elapsedTime, locale: locale))
            total(AppMessages.metricTotalElevationGain(locale: locale), Formatters.elevation(plan.elevationGain, locale: locale, units: units))
        } header: { Text(AppMessages.mergeResult(locale: locale)) }
        fields.disabled(model.isUploading)
        fileSection(enabled: plan.blockers.isEmpty && !model.isUploading)
    }

    @ViewBuilder private var fields: some View {
        Section {
            TextField(text: $model.name, axis: .vertical) { Text(AppMessages.activityEditNamePlaceholder(locale: locale)) }
                .focused($editing)
                .accessibilityLabel(Text(AppMessages.activityEditName(locale: locale)))
                .accessibilityIdentifier("merge-name")
            NavigationLink { ActivityEditSportPicker(sport: $model.sport) } label: {
                HStack(spacing: 12) {
                    BrowseSportSymbol(category: model.sport.category)
                    Text(verbatim: model.sport.editingTitle)
                }
            }
            .accessibilityLabel(Text(AppMessages.activityEditSport(locale: locale)))
            .accessibilityValue(model.sport.editingTitle)
            .accessibilityIdentifier("merge-sport")
        } header: { Text(AppMessages.activityEditName(locale: locale)) }
        Section {
            TextField(text: $model.description, axis: .vertical) { Text(AppMessages.activityEditDescription(locale: locale)) }
                .focused($editing)
                .lineLimit(2...8)
                .accessibilityLabel(Text(AppMessages.activityEditDescription(locale: locale)))
                .accessibilityIdentifier("merge-description")
        } header: { Text(AppMessages.activityEditDescription(locale: locale)) }
        footer: {
            if let message = model.validationMessage(locale: locale) { Text(message).foregroundStyle(.red) }
            else { Text(AppMessages.mergeRebuilt(locale: locale)).foregroundStyle(.secondary) }
        }
    }

    private func breakRow(_ gap: MergePlan.Gap) -> some View {
        let duration = MergePlan.gapText(gap.seconds)
        return Label {
            if let meters = gap.meters, meters > 200 {
                Text(AppMessages.mergeBreakApart(duration, Formatters.distance(meters, locale: locale, units: units), locale: locale))
            } else { Text(AppMessages.mergeBreak(duration, locale: locale)) }
        } icon: { Image(systemName: "pause") }
            .font(.caption).foregroundStyle(.secondary)
    }

    private func partRow(_ part: Activity) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: part.name)
                Text(verbatim: startText(part) + " · " + part.sportType.editingTitle)
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 3) {
                Text(verbatim: Formatters.distance(part.distance, locale: locale, units: units))
                Text(verbatim: Formatters.duration(part.elapsedTime, locale: locale)).foregroundStyle(.secondary)
            }
            .font(.caption).monospacedDigit()
        }
        .accessibilityElement(children: .combine)
    }

    private func startText(_ part: Activity) -> String {
        Formatters.shortDateTime(part.startDateLocal, timeZone: .gmt, locale: locale, dateFormat: preferences?.dateFormat ?? .system)
    }

    private func total(_ title: LocalizedStringResource, _ value: String) -> some View {
        LabeledContent { Text(verbatim: value).monospacedDigit() } label: { Text(title) }
    }

    private func fileSection(enabled: Bool) -> some View {
        Section {
            Button { if let service { model.prepareFile(using: service) } } label: {
                HStack(spacing: 12) {
                    Label {
                        Text(model.isPreparingFile ? AppMessages.mergePreparingFile(locale: locale) : AppMessages.mergeShareFile(locale: locale))
                    } icon: { Image(systemName: "square.and.arrow.up") }
                    if model.isPreparingFile { Spacer(); ProgressView() }
                }
            }
            .foregroundStyle(enabled ? AppTheme.accent : Color.secondary)
            .disabled(!enabled || model.isPreparingFile || unavailable != nil)
            .background(ActivityGPXSharePresenter(file: $model.file, onError: model.reportFileError))
            .accessibilityIdentifier("merge-share-file")
            if let error = model.fileError { Text(verbatim: error.string(locale: locale)).foregroundStyle(.red) }
        } footer: { Text(AppMessages.mergeShareFileHint(locale: locale)).foregroundStyle(.secondary) }
    }

    // MARK: Result

    @ViewBuilder private func done(_ state: ActivityMapAPI.MergeUploadState) -> some View {
        switch state.status {
        case .ready:
            outcome("checkmark.circle.fill", .green, AppMessages.mergeReadyTitle(locale: locale),
                    Text(state.metadataApplied ? AppMessages.mergeReadyMessage(locale: locale) : AppMessages.mergeReadyMetadataFailed(locale: locale)))
            if let id = state.activityID.flatMap({ Int($0) }) {
                Section {
                    Button { openOnStrava(id) } label: {
                        Label { Text(AppMessages.mergeReadyOpen(locale: locale)) } icon: { Image(systemName: "arrow.up.right.square") }
                    }
                    .foregroundStyle(AppTheme.accent)
                    .accessibilityIdentifier("merge-open-result")
                }
            }
            photos
            cleanup
        case .processing:
            outcome("clock", .orange, AppMessages.mergePendingTitle(locale: locale), Text(AppMessages.mergePendingMessage(locale: locale)))
        case .failed:
            outcome("xmark.octagon", .red, AppMessages.mergeFailedTitle(locale: locale),
                    state.error.map { Text(verbatim: $0) } ?? Text(AppMessages.mergeFailedMessage(locale: locale)))
            if state.duplicateOf != nil {
                Section {
                    Button { openURL(URL(string: "https://www.strava.com/upload/select")!) } label: {
                        Label { Text(AppMessages.mergeFailedUploadPage(locale: locale)) } icon: { Image(systemName: "arrow.up.right.square") }
                    }
                    .foregroundStyle(AppTheme.accent)
                } footer: { Text(AppMessages.mergeFailedDuplicate(locale: locale)).foregroundStyle(.secondary) }
            }
        }
        fileSection(enabled: true)
    }

    private func outcome(_ symbol: String, _ color: Color, _ title: LocalizedStringResource, _ message: Text) -> some View {
        Section {
            Label {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.headline)
                    message.font(.subheadline).foregroundStyle(.secondary)
                }
            } icon: { Image(systemName: symbol).foregroundStyle(color) }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("merge-outcome")
            .onAppear { UIAccessibility.post(notification: .screenChanged, argument: nil) }
        }
    }

    private var cleanup: some View {
        let present = Set(store.activities.map(\.id))
        let remaining = model.parts.count { present.contains($0.id) }
        return Section {
            ForEach(model.parts) { part in
                if present.contains(part.id) {
                    Button { openOnStrava(part.id) } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(verbatim: part.name).foregroundStyle(Color.primary)
                                Text(verbatim: startText(part)).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Image(systemName: "arrow.up.right.square").foregroundStyle(AppTheme.accent)
                        }
                    }
                    .accessibilityHint(Text(AppMessages.actionOpenInStrava(locale: locale)))
                } else {
                    HStack {
                        Text(verbatim: part.name).foregroundStyle(.secondary)
                        Spacer()
                        Label { Text(AppMessages.mergeCleanupDeleted(locale: locale)) } icon: { Image(systemName: "checkmark.circle") }
                            .font(.caption).foregroundStyle(.green)
                    }
                    .accessibilityElement(children: .combine)
                    // The trailing label would otherwise set where the separator starts.
                    .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
                }
            }
            Text(remaining == 0 ? AppMessages.mergeCleanupDone(locale: locale)
                 : AppMessages.mergeCleanupRemaining(remaining, model.parts.count, locale: locale))
                .font(.footnote).foregroundStyle(.secondary)
                .accessibilityIdentifier("merge-cleanup-status")
        } header: { Text(AppMessages.mergeCleanupTitle(locale: locale)) }
        footer: { Text(AppMessages.mergeCleanupMessage(locale: locale)).foregroundStyle(.secondary) }
    }

    @ViewBuilder private var photos: some View {
        let ids = Set(model.parts.map { String($0.id) })
        let photos = Photo.ordered(store.photos.filter { ids.contains($0.activityID) })
        if !photos.isEmpty {
            Section {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 72), spacing: 8)], spacing: 8) {
                    ForEach(photos) { photo in
                        // The browser shows the full size, where it can be saved.
                        Button { if let url = photo.variant(.full)?.url { openURL(url) } } label: {
                            PhotoImageView(cache: store.photoImages, photo: photo, use: .thumbnail)
                                .frame(height: 72).clipShape(RoundedRectangle(cornerRadius: 8))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(photo.caption ?? String(localized: AppMessages.mergePhotosTitle(locale: locale)))
                    }
                }
            } header: { Text(AppMessages.mergePhotosTitle(locale: locale)) }
            footer: { Text(AppMessages.mergePhotosMessage(locale: locale)).foregroundStyle(.secondary) }
        }
    }

    private func openOnStrava(_ id: Int) {
        Task {
            do { try await StravaActivityLink.open(activityID: id) }
            catch is CancellationError { }
            catch { openError = error.localizedDescription }
        }
    }
}
