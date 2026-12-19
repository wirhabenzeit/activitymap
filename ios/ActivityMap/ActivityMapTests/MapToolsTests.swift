import CoreLocation
import MapLibre
import Testing
@testable import ActivityMap

@MainActor
struct MapToolsTests {
    @Test func foregroundPermissionThenLiveUpdates() {
        let provider = LocationProviderStub()
        let location = MapLocationController(provider: provider, headingAvailable: true)
        var updates: [MapLocationController.Update] = []
        location.locate { updates.append($0) }
        #expect(location.isRequesting && provider.permissionRequests == 1 && provider.starts == 0)
        provider.authorizationStatus = .authorizedWhenInUse
        location.authorizationChanged()
        location.authorizationChanged()
        #expect(provider.starts == 1 && provider.headingStarts == 1)
        location.receive([CLLocation(latitude: 47.4, longitude: 8.5)])
        #expect(!location.isRequesting && location.isTracking && location.followMode == .follow)
        location.receive([CLLocation(latitude: 47.41, longitude: 8.51)])
        location.receive(heading: 90)
        #expect(location.heading == 90 && provider.stops == 0)
        guard updates.count == 3,
              case let .firstFix(first) = updates[0], case let .fix(next) = updates[1],
              case let .heading(heading) = updates[2] else {
            Issue.record("Unexpected updates \(updates)"); return
        }
        #expect(first.latitude == 47.4 && next.latitude == 47.41 && heading == 90)
        // A transient failure keeps tracking.
        location.receive(CLError(.locationUnknown))
        #expect(location.isTracking && location.errorMessage == nil)
        location.stop()
        #expect(!location.isTracking && provider.stops == 1 && provider.headingStops == 1)
    }

    @Test func locateCyclesFollowModesAndGesturesStopFollowing() {
        let provider = LocationProviderStub()
        provider.authorizationStatus = .authorizedWhenInUse
        let location = MapLocationController(provider: provider, headingAvailable: true)
        location.locate { _ in }
        location.receive([CLLocation(latitude: 47, longitude: 8)])
        #expect(location.followMode == .follow)
        location.locate { _ in }
        #expect(location.followMode == .heading)
        location.locate { _ in }
        #expect(location.followMode == .follow, "Heading mode returns to plain following")
        location.stopFollowing()
        #expect(location.followMode == .off && location.isTracking, "A gesture stops following, not tracking")
        location.locate { _ in }
        #expect(location.followMode == .follow)
        #expect(provider.starts == 1, "Cycling modes never restarts the hardware")

        let noCompass = MapLocationController(provider: LocationProviderStub(status: .authorizedWhenInUse), headingAvailable: false)
        noCompass.locate { _ in }
        noCompass.receive([CLLocation(latitude: 47, longitude: 8)])
        noCompass.locate { _ in }
        #expect(noCompass.followMode == .follow)
    }

    @Test func hiddenMapPausesAndResumesTracking() {
        let provider = LocationProviderStub(status: .authorizedWhenInUse)
        let location = MapLocationController(provider: provider, headingAvailable: true)
        var firstFixes = 0
        location.locate { if case .firstFix = $0 { firstFixes += 1 } }
        location.receive([CLLocation(latitude: 47, longitude: 8)])
        location.stopFollowing()
        location.pause()
        #expect(!location.isTracking && provider.stops == 1 && location.heading == nil)
        location.resume()
        #expect(location.isRequesting && provider.starts == 2 && location.followMode == .off)
        location.receive([CLLocation(latitude: 47, longitude: 8)])
        #expect(location.isTracking && firstFixes == 2)
        location.resume()
        #expect(provider.starts == 2, "Resume only restarts paused tracking")
    }

    @Test(arguments: [CLAuthorizationStatus.denied, .restricted])
    func permissionFailuresNeverProduceFallbackCoordinates(status: CLAuthorizationStatus) {
        let provider = LocationProviderStub()
        provider.authorizationStatus = status
        let location = MapLocationController(provider: provider)
        var calls = 0
        location.locate { _ in calls += 1 }
        #expect(!location.isRequesting && location.errorMessage != nil)
        #expect(location.offersSettings == (status == .denied))
        #expect(provider.starts == 0 && calls == 0)
    }

    @Test func invalidStaleAndCancelledFixesDoNotMoveMap() {
        let provider = LocationProviderStub()
        provider.authorizationStatus = .authorizedWhenInUse
        let location = MapLocationController(provider: provider)
        var calls = 0
        location.locate { _ in calls += 1 }
        let old = CLLocation(coordinate: .init(latitude: 47, longitude: 8), altitude: 0,
            horizontalAccuracy: 100, verticalAccuracy: 100, timestamp: Date().addingTimeInterval(-120))
        let invalid = CLLocation(coordinate: .init(latitude: .nan, longitude: 8), altitude: 0,
            horizontalAccuracy: -1, verticalAccuracy: -1, timestamp: Date())
        location.receive([old, invalid])
        #expect(calls == 0 && location.isRequesting)
        location.cancel()
        location.receive([CLLocation(latitude: 47, longitude: 8)])
        location.receive(heading: 10)
        location.receive(CLError(.locationUnknown))
        #expect(calls == 0 && !location.isRequesting && location.errorMessage == nil)
    }

    @Test func unavailableLocationAndTimeoutAllowRetry() async throws {
        let provider = LocationProviderStub()
        provider.authorizationStatus = .authorizedWhenInUse
        let location = MapLocationController(provider: provider, requestTimeout: .milliseconds(20))
        location.locate { _ in Issue.record("A failed fix must not navigate") }
        location.receive(CLError(.locationUnknown))
        #expect(!location.isRequesting && location.errorMessage != nil)
        location.locate { _ in Issue.record("A timeout must not navigate") }
        // Poll rather than sleep a fixed time: a loaded main actor delays the timeout.
        for _ in 0..<100 where location.isRequesting { try await Task.sleep(for: .milliseconds(20)) }
        #expect(!location.isRequesting && location.errorMessage != nil && provider.starts == 2)
        var success = false
        location.locate { _ in success = true }
        #expect(location.errorMessage == nil)
        location.receive([CLLocation(latitude: 46, longitude: 9)])
        #expect(success)
    }

    @Test func compassWrapsNorthAndUsesHysteresis() {
        let compass = MapCompassState(bearing: 359.5)
        #expect(!compass.isVisible)
        compass.record(357)
        #expect(compass.isVisible && compass.bearing == -3)
        compass.record(358.5)
        #expect(compass.isVisible)
        compass.record(359.2)
        #expect(!compass.isVisible)
        compass.record(-1.5)
        #expect(!compass.isVisible)
        compass.record(90)
        #expect(compass.isVisible && compass.bearing == 90)
        compass.record(360)
        #expect(!compass.isVisible && compass.bearing == 0)
        compass.record(.nan)
        #expect(compass.bearing == 0)
    }

    @Test(arguments: [CGSize(width: 390, height: 844), CGSize(width: 768, height: 1024), CGSize(width: 800, height: 390)])
    func compassAvoidsNavigationControlsAndResults(size: CGSize) throws {
        let controlsCenter = MapResultsLayout.controlsCenter(size: size, topInset: 106)
        let controls = CGRect(x: controlsCenter.x - 26, y: controlsCenter.y - 77, width: 52, height: 154)
        for largeText in [false, true] {
            for detent in MapResultsDetent.allCases {
                let results = MapResultsLayout(size: size, topInset: 106, bottomInset: 34, detent: detent, largeText: largeText)
                let center = MapCompassLayout.center(size: size, topInset: 106, bottomInset: 34,
                    showingResults: true, detent: detent, largeText: largeText)
                if !results.isSidePanel && detent == .expanded { #expect(center == nil); continue }
                let point = try #require(center)
                let target = CGRect(x: point.x - 22, y: point.y - 22, width: 44, height: 44)
                #expect(target.minY > 106 && CGRect(origin: .zero, size: size).contains(target))
                #expect(!target.intersects(controls) && !target.intersects(results.frame))
            }
        }
    }

    @Test func terrainRemainsDisabled() { #expect(!MapTerrain.enabled) }

}

@MainActor
private final class LocationProviderStub: ForegroundLocationProvider {
    weak var delegate: CLLocationManagerDelegate?
    var authorizationStatus: CLAuthorizationStatus
    var permissionRequests = 0
    var starts = 0
    var stops = 0
    var headingStarts = 0
    var headingStops = 0
    init(status: CLAuthorizationStatus = .notDetermined) { authorizationStatus = status }
    func requestWhenInUseAuthorization() { permissionRequests += 1 }
    func startUpdatingLocation() { starts += 1 }
    func stopUpdatingLocation() { stops += 1 }
    func startUpdatingHeading() { headingStarts += 1 }
    func stopUpdatingHeading() { headingStops += 1 }
}
