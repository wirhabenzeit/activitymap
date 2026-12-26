import Foundation
import SwiftUI

nonisolated struct DisplayMatchedPlace: Identifiable, Equatable {
    let place: ActivityMapAPI.MatchedPlace
    let activityIDs: [String]
    var id: String { place.id }
    static func clusterKind(_ places: [Self]) -> ActivityMapAPI.PlaceKind? {
        let kinds = Set(places.flatMap { $0.place.kinds })
        return kinds.count == 1 ? kinds.first : nil
    }
    static func aggregate(_ results: [ActivityMapAPI.ActivityPlaces]) -> [Self] {
        var places: [String: ActivityMapAPI.MatchedPlace] = [:]
        var owners: [String: Set<String>] = [:]
        for result in results {
            for place in PlaceLibrary.effectivePlaces(result) {
                places[place.id] = place
                owners[place.id, default: []].insert(result.activityID)
            }
        }
        return places.values.map { Self(place: $0, activityIDs: owners[$0.id, default: []].sorted()) }
            .sorted { $0.id < $1.id }
    }
}

nonisolated struct ProfilePlace: Identifiable, Equatable {
    let id: String
    let place: ActivityMapAPI.MatchedPlace
    let distance: Double
    let altitude: Double
    static func project(_ result: ActivityMapAPI.ActivityPlaces?, onto profile: ElevationProfile,
                        metadata: ActivityMapAPI.StreamMetadata) -> [Self] {
        guard let result, result.status != .pending, result.streamGeneration == metadata.generation,
              result.streamRevision == metadata.revision else { return [] }
        let places = PlaceLibrary.effectivePlaces(result)
        guard !places.isEmpty else { return [] }
        return places.flatMap { place in
            place.visits.enumerated().compactMap { index, visit in
                guard let distance = visit.distanceM, distance.isFinite else { return nil }
                // Summary endpoint buckets are averaged, so raw encounters may
                // fall outside their domain. Keep those visits at the plot edge.
                let x = min(profile.span, max(0, distance - profile.providerDistanceStart))
                let exact = profile.points.filter { $0.distance == x }
                let altitude: Double
                if let first = exact.first {
                    guard exact.allSatisfy({ $0.altitude == first.altitude }) else { return nil }
                    altitude = first.altitude
                } else {
                    guard let right = profile.points.firstIndex(where: { $0.distance > x }), right > 0 else { return nil }
                    let a = profile.points[right - 1], b = profile.points[right]
                    guard b.distance > a.distance else { return nil }
                    altitude = a.altitude + (b.altitude - a.altitude) * (x - a.distance) / (b.distance - a.distance)
                }
                return Self(id: "\(place.id):\(index)", place: place, distance: x, altitude: altitude)
            }
        }
    }
}

extension ActivityMapAPI.MatchedPlace {
    var kind: ActivityMapAPI.PlaceKind { kinds.contains(.peak) ? .peak : kinds.contains(.pass) ? .pass : .hut }
    var kindLabel: String { kind == .peak ? "Peak" : kind == .pass ? "Pass" : "Hut" }
}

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
