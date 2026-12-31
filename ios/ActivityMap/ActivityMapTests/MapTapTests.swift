import MapLibre
import Testing
import UIKit
@testable import ActivityMap

@MainActor struct MapTapTests {
    @Test func routeTapsWaitForBothZoomsThatStartWithATap() {
        let map = MLNMapView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), styleURL: nil)
        let zooms = MapLibreView.zoomsStartingWithTap(in: map)
        #expect(zooms.contains { ($0 as? UITapGestureRecognizer)?.numberOfTapsRequired == 2 }, "Double tap")
        #expect(zooms.contains { ($0 as? UILongPressGestureRecognizer)?.numberOfTapsRequired == 1 }, "Tap, hold and slide")
        #expect(!zooms.contains { ($0 as? UITapGestureRecognizer)?.numberOfTapsRequired == 1 })
    }

    @Test func mapTilerLogoSitsBesideTheMapLibreLogoOnlyWhenShown() throws {
        let map = ActivityMapLibreMapView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), styleURL: nil)
        let logo = { map.subviews.first { $0.accessibilityIdentifier == "maptiler-logo" } }
        #expect(logo() == nil)
        map.showsMapTilerLogo = true
        map.layoutIfNeeded()
        let frame = try #require(logo()).frame
        #expect(frame.width > 0 && frame.height > 0)
        #expect(frame.minX >= map.logoView.frame.maxX)
        #expect(map.bounds.contains(frame))
        map.showsMapTilerLogo = false
        #expect(logo() == nil)
    }
}
