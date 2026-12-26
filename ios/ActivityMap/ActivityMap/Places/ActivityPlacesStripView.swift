import SwiftUI

/// Shows an activity's visited places as tappable pills (toggling map/profile
/// focus) and an Edit / Add place button when place overrides are available.
struct ActivityPlacesStripView: View {
    let activity: Activity
    var placesLoader: ActivityPlacesLoader? = nil
    var isOnMap = false

    @Environment(\.placeOverrides) private var placeOverrides
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    @Environment(\.locale) private var locale
    @State private var showingEditor = false

    private var units: UnitSystem { preferences?.units ?? .metric }
    private var activityID: String { String(activity.id) }
    private var places: [ActivityMapAPI.MatchedPlace] { PlaceLibrary.effectivePlaces(activity) }
    private var canEdit: Bool { placeOverrides?.canEdit == true }

    var body: some View {
        if !places.isEmpty || canEdit {
            VStack(alignment: .leading, spacing: 10) {
                Divider()
                HStack(spacing: 8) {
                    Label {
                        HStack(spacing: 5) {
                            Text("Places")
                            if !places.isEmpty {
                                Text("\(places.count)")
                                    .font(.caption.weight(.regular).monospacedDigit())
                            }
                        }
                    } icon: {
                        Image(systemName: "mappin.and.ellipse")
                    }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(AppTheme.secondaryText)
                    .accessibilityAddTraits(.isHeader)

                    Spacer(minLength: 8)

                    if canEdit {
                        Button { showingEditor = true } label: {
                            Label(
                                places.isEmpty ? "Add place" : "Edit",
                                systemImage: places.isEmpty ? "plus" : "pencil"
                            )
                            .font(.caption.weight(.medium))
                            .padding(.horizontal, 8)
                            .frame(minHeight: 32)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(AppTheme.accent)
                        .accessibilityIdentifier("activity-places-edit")
                    }
                }

                if !places.isEmpty {
                    FlowWrapLayout(horizontalSpacing: 6, verticalSpacing: 6) {
                        ForEach(places, id: \.id) { place in
                            placePill(place)
                        }
                    }
                } else {
                    Text("No visited places recorded.")
                        .font(.caption)
                        .foregroundStyle(AppTheme.secondaryText)
                }
            }
            .accessibilityIdentifier("activity-places-strip")
            .sheet(isPresented: $showingEditor) {
                if let placeOverrides {
                    EditActivityPlacesSheet(
                        activityID: activityID,
                        activityName: activity.name,
                        service: placeOverrides
                    )
                }
            }
        }
    }

    private func placePill(_ place: ActivityMapAPI.MatchedPlace) -> some View {
        let isFocused = placesLoader?.focus?.activityID == activityID
            && placesLoader?.focus?.placeID == place.id

        return Button {
            guard let placesLoader else { return }
            if isFocused {
                placesLoader.focus = nil
            } else {
                placesLoader.focus = PlaceFocus(activityID: activityID, placeID: place.id, revealOnMap: isOnMap)
            }
        } label: {
            HStack(spacing: 5) {
                PlaceGlyph(kind: place.kind)
                    .fill(isFocused ? AppTheme.accent : AppTheme.secondaryText)
                    .frame(width: 12, height: 12)
                Text(verbatim: place.name)
                    .font(.caption.weight(.medium))
                    .lineLimit(1)
                if let elevation = place.elevationM {
                    Text(Formatters.elevation(elevation, locale: locale, units: units))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(AppTheme.secondaryText)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(
                isFocused ? AppTheme.accent.opacity(0.14) : Color(uiColor: .secondarySystemFill),
                in: Capsule()
            )
            .overlay {
                Capsule()
                    .strokeBorder(isFocused ? AppTheme.accent : Color.primary.opacity(0.08), lineWidth: 1)
            }
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isFocused ? .isSelected : [])
        .accessibilityIdentifier("activity-place-pill-\(place.id)")
    }
}
