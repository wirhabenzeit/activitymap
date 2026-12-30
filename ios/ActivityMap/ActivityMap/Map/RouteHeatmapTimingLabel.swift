import SwiftUI

/// Tile drawing cost on this device, shown only in the ActivityMap Dev app.
struct RouteHeatmapTimingLabel: View {
    static let isAvailable = Bundle.main.bundleIdentifier?.hasSuffix(".dev") == true

    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { _ in
            let timing = RouteHeatmapTiles.shared.timing
            Text("""
            \(timing.milliseconds.count) tiles in \(Int(timing.elapsed)) ms
            median \(timing.median, specifier: "%.0f") · max \(timing.slowest, specifier: "%.0f") ms (z\(timing.slowestZoom))
            """)
            .font(.caption2.monospacedDigit())
            .padding(6)
            .background(.regularMaterial, in: .rect(cornerRadius: 6))
        }
        .allowsHitTesting(false)
    }
}
