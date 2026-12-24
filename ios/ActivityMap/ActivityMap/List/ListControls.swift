import SwiftUI

struct ListControls: View {
    @Bindable var presentation: ActivityListPresentation
    var store: ActivityStore? = nil
    var iconOnly = false
    var onNavigationBar = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.locale) private var locale

    var body: some View {
        controls
        .font(.caption)
        .foregroundStyle(.primary)
        .buttonStyle(.plain)
    }

    private var controls: some View {
        let speedDisplay = store.map { SpeedDisplay.forActivities($0.browsingActivities) } ?? .speed
        return Menu {
            if let store, store.isCombining {
                Section(String(localized: AppMessages.listSelection(locale: locale))) {
                    Button(String(localized: AppMessages.listSelectAllFiltered(locale: locale))) { store.selectAllFiltered() }
                        .disabled(store.onlySelected || store.browsingActivities.isEmpty)
                    Button(String(localized: AppMessages.listDeselectAllFiltered(locale: locale))) { store.deselectAllFiltered() }
                        .disabled(store.visibleSelectedActivityIDs.isEmpty)
                }
            }
            Button { presentation.sortOpen = true } label: {
                Label(String(localized: AppMessages.listSortTitle(locale: locale)), systemImage: "arrow.up.arrow.down")
            }
            .accessibilityValue(Text(AppMessages.listSortValue(presentation.settings.sort.field.title(speedDisplay: speedDisplay, locale: locale), presentation.settings.sort.direction.title, locale: locale)))
            .accessibilityIdentifier("list-sort-control")
            Button { presentation.displayOpen = true } label: {
                Label(String(localized: AppMessages.listDisplayOpen(locale: locale)), systemImage: "rectangle.split.3x1")
            }
            .accessibilityIdentifier("list-display-control")
            Toggle(isOn: Binding(get: { presentation.settings.summaryMode != .off },
                                 set: { presentation.settings.summaryMode = $0 ? .filtered : .off })) {
                Label(String(localized: AppMessages.listDisplayShowSummary(locale: locale)), systemImage: "sum")
            }
            .accessibilityIdentifier("list-summary-toggle")
        } label: {
            Group {
                if iconOnly || typeSize.isAccessibilitySize {
                    Image(systemName: "slider.horizontal.3")
                } else {
                    Label(String(localized: AppMessages.navigationView(locale: locale)), systemImage: "slider.horizontal.3")
                }
            }
            .foregroundStyle(onNavigationBar ? Color.white : AppTheme.accent)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(Text(AppMessages.listOptions(locale: locale)))
        .accessibilityValue(Text(AppMessages.listSortSortedBy(presentation.settings.sort.field.title(speedDisplay: speedDisplay, locale: locale), presentation.settings.sort.direction.title, locale: locale)))
    }
}

/// Owned by the retained list, never by an adaptive header branch.
struct ListOptionsSheets: ViewModifier {
    @Bindable var presentation: ActivityListPresentation
    var availableWidth: CGFloat = 390
    var speedDisplay: SpeedDisplay = .speed
    @Environment(\.locale) private var locale

    private var metricsFitColumns: Bool {
        ActivityTableLayout.metricsFit(presentation.settings, availableWidth: availableWidth)
    }

    func body(content: Content) -> some View {
        content
        .sheet(isPresented: $presentation.sortOpen) {
            NavigationStack {
                Form {
                    Section {
                        Picker(String(localized: AppMessages.listSortDirection(locale: locale)), selection: $presentation.settings.sort.direction) {
                            ForEach(ActivitySortDirection.allCases) { direction in
                                Text(presentation.settings.sort.field == .selection
                                     ? String(localized: direction == .descending ? AppMessages.listSortSelectedFirst(locale: locale) : AppMessages.listSortUnselectedFirst(locale: locale))
                                     : direction.title).tag(direction)
                            }
                        }
                        Button(String(localized: AppMessages.listSortNone(locale: locale))) {
                            presentation.settings.sort = ActivityListSort()
                        }
                    } footer: {
                        Text(AppMessages.listSortFooter(locale: locale))
                    }
                    Section {
                        Picker(String(localized: AppMessages.listSortBy(locale: locale)), selection: $presentation.settings.sort.field) {
                            ForEach(ActivitySortField.allCases) { Text($0.title(speedDisplay: speedDisplay, locale: locale)).tag($0) }
                        }
                        .pickerStyle(.inline)
                    }
                }
                .navigationTitle(Text(AppMessages.listSortTitle(locale: locale)))
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button(String(localized: AppMessages.actionDone(locale: locale))) { presentation.sortOpen = false } } }
            }
        }
        .sheet(isPresented: $presentation.displayOpen) {
            NavigationStack {
                Form {
                    Section {
                        HStack(spacing: 2) {
                            ForEach(ActivityListWidth.allCases) { view in
                                let disabled = view == .columns && !metricsFitColumns
                                Button { presentation.settings.width = view } label: {
                                    Text(view.title)
                                        .font(.subheadline.weight(.medium))
                                        .foregroundStyle(disabled ? .secondary : .primary)
                                        .frame(maxWidth: .infinity, minHeight: 44)
                                        .background(presentation.settings.width == view ? AppTheme.surface : .clear,
                                                    in: RoundedRectangle(cornerRadius: 8))
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .disabled(disabled)
                                .accessibilityAddTraits(presentation.settings.width == view ? .isSelected : [])
                            }
                        }
                        .padding(3)
                        .background(Color(uiColor: .tertiarySystemFill), in: RoundedRectangle(cornerRadius: 11))
                        .accessibilityIdentifier("list-layout-picker")
                    } header: { Text(AppMessages.navigationView(locale: locale)) }
                    footer: {
                        Text(metricsFitColumns
                             ? AppMessages.listDisplayColumnsFooter(locale: locale)
                             : AppMessages.listDisplayDetailsRequired(locale: locale))
                    }
                    Section(String(localized: AppMessages.listDisplayDensity(locale: locale))) {
                        Picker(String(localized: AppMessages.listDisplayDensity(locale: locale)), selection: $presentation.settings.density) {
                            ForEach(ActivityListDensity.allCases) { Text($0.title).tag($0) }
                        }
                    }
                    Section {
                        ForEach(ActivityListMetric.allCases) { metric in
                            Toggle(metric.title(speedDisplay: speedDisplay, locale: locale), isOn: Binding(
                                get: { presentation.settings.visibleMetrics.contains(metric) },
                                set: { visible in
                                    if visible { presentation.settings.visibleMetrics.insert(metric) }
                                    else { presentation.settings.visibleMetrics.remove(metric) }
                                    if presentation.settings.width == .columns && !metricsFitColumns {
                                        presentation.settings.width = .details
                                    }
                                }))
                        }
                        Button(String(localized: AppMessages.listDisplayRestore(locale: locale))) {
                            presentation.settings.visibleMetrics = [.distance, .elapsedTime, .elevationGain]
                            presentation.settings.density = .comfortable
                            presentation.settings.width = .columns
                        }
                    } header: { Text(AppMessages.listDisplayMetrics(locale: locale)) }
                    footer: { Text(AppMessages.listDisplayMetricsFooter(locale: locale)) }
                }
                .navigationTitle(Text(AppMessages.listDisplayTitle(locale: locale)))
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button(String(localized: AppMessages.actionDone(locale: locale))) { presentation.displayOpen = false } } }
            }
        }
    }
}
