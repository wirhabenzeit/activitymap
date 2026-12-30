import SwiftUI

struct MatchedPlaceSymbol: View {
    let place: ActivityMapAPI.MatchedPlace
    var active = false
    var mapMarker = false
    var body: some View {
        PlaceGlyph(kind: place.kind).fill(active || mapMarker ? Color.white : Color(uiColor: .systemBackground))
            .frame(width: PlaceGlyph.chartSymbol(for: place.kind).size,
                   height: PlaceGlyph.chartSymbol(for: place.kind).size)
            .frame(width: PlaceGlyph.chartSymbol(for: place.kind).diameter,
                   height: PlaceGlyph.chartSymbol(for: place.kind).diameter)
            .background(Circle().fill(active ? AppTheme.accent : mapMarker ? MapMarkerPalette.ink : Color.primary))
            .overlay { if mapMarker { Circle().stroke(.white, lineWidth: 1.5) } }
            .accessibilityHidden(true)
    }
}

/// The place filter on the map: an accent pin whose tip marks the place.
/// Taps pass through to the routes and places beneath.
struct PlaceFilterPin: View {
    let place: ActivityMapAPI.MatchedPlace
    var body: some View {
        VStack(spacing: -2) {
            PlaceGlyph(kind: place.kind).fill(Color.white)
                .frame(width: PlaceGlyph.chartSymbol(for: place.kind).size, height: PlaceGlyph.chartSymbol(for: place.kind).size)
                .frame(width: 32, height: 32)
                .background(Circle().fill(AppTheme.accent))
                .overlay { Circle().stroke(.white, lineWidth: 2) }
            Image(systemName: "arrowtriangle.down.fill").font(.system(size: 10)).foregroundStyle(AppTheme.accent)
        }
        .shadow(color: .black.opacity(0.3), radius: 3, y: 1)
        .allowsHitTesting(false)
        .accessibilityElement()
        .accessibilityLabel("Place filter: \(place.name)")
        .accessibilityIdentifier("place-filter-pin")
    }
}

struct MatchedPlaceCard: View {
    let place: ActivityMapAPI.MatchedPlace
    var routeCount = 1
    var overview = false
    var onClose: () -> Void = {}
    @Environment(DisplayPreferences.self) private var preferences: DisplayPreferences?
    var body: some View {
        PlaceCalloutLayout {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: place.name).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                    .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 4) {
                    if let elevation = place.elevationM {
                        let units = preferences?.units ?? .metric
                        Text("\((elevation / units.elevationScale).formatted(.number.precision(.fractionLength(0)))) \(units.elevationUnit)")
                    }
                    if routeCount > 1 { Text("\(place.elevationM == nil ? "" : "· ")\(routeCount) \(overview ? "activities" : "selected routes")") }
                }.font(.caption2).foregroundStyle(.secondary)
            }
            .padding(.vertical, 10)
            .padding(.leading, 12)
            Button(action: onClose) {
                Image(systemName: "xmark").font(.system(size: 12, weight: .medium))
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain).foregroundStyle(.secondary)
            .accessibilityLabel("Close place").accessibilityIdentifier("close-place")
        }
        .background(.background, in: RoundedRectangle(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(.primary.opacity(0.1), lineWidth: 0.5) }
        .shadow(color: .black.opacity(0.16), radius: 8, y: 3)
        .accessibilityElement(children: .contain)
    }
}

/// Fit short labels to their contents; propose a bounded text width for long
/// names so they wrap while the close control keeps its full touch target.
private struct PlaceCalloutLayout: Layout {
    private let maximumWidth: CGFloat = 240
    private let closeWidth: CGFloat = 44

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard subviews.count == 2 else { return .zero }
        let textWidth = min(subviews[0].sizeThatFits(.unspecified).width, maximumWidth - closeWidth)
        let text = subviews[0].sizeThatFits(ProposedViewSize(width: textWidth, height: nil))
        return CGSize(width: textWidth + closeWidth, height: max(text.height, closeWidth))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard subviews.count == 2 else { return }
        subviews[0].place(at: CGPoint(x: bounds.minX, y: bounds.midY), anchor: .leading,
                          proposal: ProposedViewSize(width: bounds.width - closeWidth, height: nil))
        subviews[1].place(at: CGPoint(x: bounds.maxX - closeWidth, y: bounds.midY), anchor: .leading,
                          proposal: ProposedViewSize(width: closeWidth, height: closeWidth))
    }
}
