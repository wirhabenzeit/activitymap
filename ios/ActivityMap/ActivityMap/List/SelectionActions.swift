import SwiftUI

/// Whether the selected group can be exported or merged. The raw reasons are
/// the ones in `shared/parity/export-actions.v2.json`; the web decides the same
/// in `src/lib/export-actions.ts`.
nonisolated enum SelectionActionReason: String {
    case available
    case libraryUnavailable = "library_unavailable"
    case combineOff = "combine_off"
    case emptySelection = "empty_selection"
    case noMatchingActivities = "no_matching_activities"
    case incompleteSelection = "incomplete_selection"
    case selectionTooSmall = "selection_too_small"
    case selectionTooLarge = "selection_too_large"
    case editUnavailable = "edit_unavailable"
}

nonisolated enum SelectionArchiveAvailability {
    /// Exports what is loaded, also when some selected activities are not.
    static func reason(storedLibrary: Bool, combine: Bool, selected: Int, matched: Int) -> SelectionActionReason {
        if !storedLibrary { return .libraryUnavailable }
        if !combine { return .combineOff }
        if selected == 0 { return .emptySelection }
        return matched == 0 ? .noMatchingActivities : .available
    }
}

nonisolated enum SelectionMergeAvailability {
    /// `MergePlan` checks the activities themselves once the merge is open.
    static func reason(canEdit: Bool, combine: Bool, selected: Int, matched: Int) -> SelectionActionReason {
        if !canEdit { return .editUnavailable }
        if !combine { return .combineOff }
        if selected < 2 { return .selectionTooSmall }
        if selected > 5 { return .selectionTooLarge }
        return matched == selected ? .available : .incompleteSelection
    }
}

/// GPX archive and merge for the Combine selection, including members hidden by
/// filters. Sits beside Share in the List and in the Map results header.
struct SelectionActionsMenu: View {
    let store: ActivityStore
    var onNavigationBar = false
    @Environment(\.locale) private var locale
    @Environment(\.activityMerging) private var merging
    @Environment(\.beginActivityMerge) private var beginMerge
    @State private var archive = ActivityGPXArchiveController()

    var body: some View {
        if store.isCombining && !store.selectedActivityIDs.isEmpty {
            let activities = store.activitiesForGroupSharing
            Menu { items(activities) } label: {
                Group {
                    if archive.isExporting {
                        ProgressView().tint(onNavigationBar ? .white : nil)
                    } else {
                        Image(systemName: "ellipsis.circle")
                    }
                }
                .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .foregroundStyle(onNavigationBar ? Color.white : AppTheme.accent)
            .disabled(archive.isExporting)
            .accessibilityLabel(Text(archive.isExporting ? AppMessages.exportZipPreparing(locale: locale) : AppMessages.selectionActions(locale: locale)))
            .accessibilityIdentifier("selection-actions")
            .background(ActivityGPXSharePresenter(file: Binding(get: { archive.file }, set: { file in
                archive.file = file
                if file == nil { archive.finished(error: nil) }
            }), onError: { archive.finished(error: $0) }))
            .alert(noticeTitle, isPresented: Binding(get: { archive.notice != nil }, set: { if !$0 { archive.notice = nil } })) {
                Button { archive.notice = nil } label: { Text(AppMessages.actionOk(locale: locale)) }
            } message: { noticeMessage }
            .onDisappear { archive.cancel() }
        }
    }

    @ViewBuilder private func items(_ activities: [Activity]) -> some View {
        let selected = store.selectedActivityIDs.count
        if SelectionArchiveAvailability.reason(storedLibrary: true, combine: store.isCombining,
                                               selected: selected, matched: activities.count) == .available {
            Button { archive.export(activities, selected: selected, store: store) } label: {
                Label { Text(AppMessages.exportZipNativeAction(activities.count, locale: locale)) }
                    icon: { Image(systemName: ActionPresentation.glyph(.exportGPX)) }
            }
            .accessibilityIdentifier("selection-export-gpx")
        }
        if let beginMerge {
            let blocked = mergeBlocked(selected: selected, matched: activities.count)
            Button { beginMerge(activities) } label: {
                Label {
                    Text(AppMessages.mergeAction(selected, locale: locale))
                    if let blocked { Text(blocked) }
                } icon: { Image(systemName: "arrow.triangle.merge") }
            }
            .disabled(blocked != nil)
            .accessibilityIdentifier("selection-merge")
        }
    }

    /// Why the merge cannot be opened, shown under the disabled menu item.
    private func mergeBlocked(selected: Int, matched: Int) -> LocalizedStringResource? {
        let unavailable = merging.map { $0.unavailableReason(locale: locale) } ?? AppMessages.mergeBlockConnection(locale: locale)
        switch SelectionMergeAvailability.reason(canEdit: unavailable == nil, combine: store.isCombining,
                                                 selected: selected, matched: matched) {
        case .available: return nil
        case .selectionTooSmall: return AppMessages.mergeBlockTooFew(MergePlan.minimumParts, locale: locale)
        case .selectionTooLarge: return AppMessages.mergeBlockTooMany(MergePlan.maximumParts, locale: locale)
        case .incompleteSelection: return AppMessages.mergeBlockIncomplete(locale: locale)
        default: return unavailable ?? AppMessages.mergeBlockConnection(locale: locale)
        }
    }

    private var noticeTitle: Text {
        switch archive.notice {
        case .nothing: Text(AppMessages.exportZipNativeNothingTitle(locale: locale))
        case .incomplete(let summary): Text(AppMessages.exportZipCreatedTitle(summary.exported, locale: locale))
        case .failed, nil: Text(AppMessages.exportZipNativeFailedTitle(locale: locale))
        }
    }

    private var noticeMessage: Text {
        switch archive.notice {
        case .nothing: return Text(AppMessages.exportZipNothingDescription(locale: locale))
        case .failed, nil: return Text(AppMessages.exportZipFailedDescription(locale: locale))
        case .incomplete(let summary):
            var lines: [String] = []
            if summary.notLoaded > 0 { lines.append(String(localized: AppMessages.exportZipNotLoaded(summary.notLoaded, locale: locale))) }
            if summary.skipped > 0 { lines.append(String(localized: AppMessages.exportZipSkippedNoRoute(summary.skipped, locale: locale))) }
            if summary.missingElevation > 0 { lines.append(String(localized: AppMessages.exportZipNativeMissingElevation(summary.missingElevation, locale: locale))) }
            return Text(verbatim: lines.joined(separator: "\n"))
        }
    }
}
