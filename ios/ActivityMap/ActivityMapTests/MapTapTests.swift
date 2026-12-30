import MapLibre
import Testing
import UIKit
@testable import ActivityMap

@MainActor struct MapTapTests {
    @Test func routeTapsWaitForBothZoomsThatStartWithATap() {
        // As in the app: the first map in the process fixes MapLibre's network setup.
        RouteHeatmapTiles.register()
        let map = MLNMapView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), styleURL: nil)
        let zooms = MapLibreView.zoomsStartingWithTap(in: map)
        #expect(zooms.contains { ($0 as? UITapGestureRecognizer)?.numberOfTapsRequired == 2 }, "Double tap")
        #expect(zooms.contains { ($0 as? UILongPressGestureRecognizer)?.numberOfTapsRequired == 1 }, "Tap, hold and slide")
        #expect(!zooms.contains { ($0 as? UITapGestureRecognizer)?.numberOfTapsRequired == 1 })
    }
}
