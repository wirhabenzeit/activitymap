import CoreLocation
import Observation
import UIKit

@MainActor
protocol ForegroundLocationProvider: AnyObject {
    var delegate: CLLocationManagerDelegate? { get set }
    var authorizationStatus: CLAuthorizationStatus { get }
    func requestWhenInUseAuthorization()
    func startUpdatingLocation()
    func stopUpdatingLocation()
    func startUpdatingHeading()
    func stopUpdatingHeading()
}

extension CLLocationManager: ForegroundLocationProvider {}

/// Live foreground location for the map: a first fix that centres the map,
/// then continuous position and compass heading updates while the map is on
/// screen. No background access; updates stop whenever the map is hidden.
@MainActor @Observable
final class MapLocationController: NSObject, CLLocationManagerDelegate {
    enum FollowMode: Equatable {
        /// The position dot updates live; the camera stays where the user put it.
        case off
        /// The camera keeps the position centred.
        case follow
        /// The camera keeps the position centred and turns with the compass.
        case heading
    }

    enum Update {
        /// The first fix of a session. The map zooms in to it.
        case firstFix(CLLocationCoordinate2D)
        case fix(CLLocationCoordinate2D)
        case heading(Double)
    }

    /// Waiting for the first fix after Locate me.
    private(set) var isRequesting = false
    /// Delivering continuous updates.
    private(set) var isTracking = false
    private(set) var followMode = FollowMode.off
    var errorMessage: String?
    private(set) var offersSettings = false
    /// Degrees clockwise from true north, when the device has a compass.
    /// Read outside view bodies only: it changes many times per second.
    @ObservationIgnored private(set) var heading: Double?
    @ObservationIgnored private(set) var lastCoordinate: CLLocationCoordinate2D?
    /// Follow moves wait for a zoom-in animation to finish instead of cutting it short.
    @ObservationIgnored private var cameraHeldUntil = Date.distantPast
    @ObservationIgnored private let provider: any ForegroundLocationProvider
    @ObservationIgnored private let headingAvailable: Bool
    @ObservationIgnored private var timeout: Task<Void, Never>?
    @ObservationIgnored private var update: ((Update) -> Void)?
    @ObservationIgnored private var requestedAt: Date?
    @ObservationIgnored private var started = false
    /// Tracking that was running when the map was hidden, resumed when it returns.
    @ObservationIgnored private var paused = false
    @ObservationIgnored private var pausedMode = FollowMode.off
    /// A resumed session fails quietly: the person did not just ask for it.
    @ObservationIgnored private var resuming = false
    @ObservationIgnored private let requestTimeout: Duration

    init(provider: any ForegroundLocationProvider = CLLocationManager(),
         headingAvailable: Bool = CLLocationManager.headingAvailable(),
         requestTimeout: Duration = .seconds(15)) {
        self.provider = provider
        self.headingAvailable = headingAvailable
        self.requestTimeout = requestTimeout
        super.init()
        provider.delegate = self
        if let manager = provider as? CLLocationManager {
            manager.desiredAccuracy = kCLLocationAccuracyBest
            manager.distanceFilter = 3
            manager.headingFilter = 2
            manager.activityType = .fitness
        }
    }

    var canFollowHeading: Bool { headingAvailable }

    /// Locate me: starts live tracking, or steps through the follow modes
    /// once tracking is running, like the system Maps app.
    func locate(_ update: @escaping (Update) -> Void) {
        self.update = update
        if isTracking {
            switch followMode {
            case .off: followMode = .follow
            case .follow: followMode = headingAvailable ? .heading : .follow
            case .heading: followMode = .follow
            }
            return
        }
        guard !isRequesting else { return }
        errorMessage = nil
        offersSettings = false
        requestedAt = Date()
        isRequesting = true
        followMode = .follow
        authorizationChanged()
    }

    /// The person moved the map, or another navigation (a route, a place, Fit)
    /// took the camera. Follow moves would fight it; live position updates continue.
    func stopFollowing() {
        if isRequesting { stop(); return }
        followMode = .off
    }

    /// Keeps follow moves from interrupting a camera animation.
    func holdCamera(for seconds: TimeInterval, now: Date = Date()) {
        cameraHeldUntil = now.addingTimeInterval(seconds)
    }

    func cameraIsHeld(now: Date = Date()) -> Bool { now < cameraHeldUntil }

    /// The map is hidden: stop the hardware, remembering to resume tracking.
    func pause() {
        let wasTracking = isTracking, mode = followMode
        stop()
        paused = wasTracking
        pausedMode = mode
    }

    /// The map is visible again: resume tracking interrupted by `pause()`.
    func resume() {
        guard paused, let update else { return }
        paused = false
        locate(update)
        resuming = true
        // Keep the mode chosen before the pause.
        followMode = pausedMode
    }

    /// Stops all location work.
    func stop() {
        timeout?.cancel()
        timeout = nil
        if started {
            provider.stopUpdatingLocation()
            provider.stopUpdatingHeading()
        }
        started = false
        requestedAt = nil
        heading = nil
        paused = false
        resuming = false
        if isRequesting { isRequesting = false }
        if isTracking { isTracking = false }
        if followMode != .off { followMode = .off }
    }

    /// Kept for call sites that abandon a pending Locate me.
    func cancel() { stop() }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) { authorizationChanged() }

    func authorizationChanged() {
        guard isRequesting || isTracking else { return }
        switch provider.authorizationStatus {
        case .notDetermined:
            provider.requestWhenInUseAuthorization()
        case .authorizedAlways, .authorizedWhenInUse:
            guard !started else { return }
            started = true
            // Start after the permission dialog, giving the user time to decide.
            requestedAt = Date()
            let requestTimeout = requestTimeout
            timeout = Task { [weak self] in
                do { try await Task.sleep(for: requestTimeout) } catch { return }
                self?.fail("Your current location could not be found. Try again outdoors with Location Services enabled.")
            }
            provider.startUpdatingLocation()
            if headingAvailable {
                (provider as? CLLocationManager)?.headingOrientation = Self.headingOrientation()
                provider.startUpdatingHeading()
            }
        case .denied:
            fail("Location access is off. Allow location access for ActivityMap in Settings, then tap Locate me again.", settings: true)
        case .restricted:
            fail("Location access is restricted on this device. Check Screen Time or your device administrator’s settings.")
        @unknown default:
            fail("Location access is unavailable on this device.")
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        receive(locations)
    }

    func receive(_ locations: [CLLocation], now: Date = Date()) {
        guard started, let requestedAt else { return }
        // Reject invalid or stale cached fixes; reduced-accuracy fixes remain usable.
        let oldest = isTracking ? now.addingTimeInterval(-30) : requestedAt.addingTimeInterval(-30)
        guard let location = locations.last(where: {
            $0.horizontalAccuracy >= 0 && $0.horizontalAccuracy.isFinite
                && $0.coordinate.latitude.isFinite && $0.coordinate.longitude.isFinite
                && CLLocationCoordinate2DIsValid($0.coordinate)
                && $0.timestamp >= oldest
                && $0.timestamp <= now.addingTimeInterval(5)
        }) else { return }
        lastCoordinate = location.coordinate
        if isRequesting {
            timeout?.cancel()
            timeout = nil
            isRequesting = false
            isTracking = true
            resuming = false
            update?(.firstFix(location.coordinate))
        } else {
            update?(.fix(location.coordinate))
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateHeading newHeading: CLHeading) {
        guard newHeading.headingAccuracy >= 0 else { return }
        receive(heading: newHeading.trueHeading >= 0 ? newHeading.trueHeading : newHeading.magneticHeading)
    }

    func receive(heading value: Double) {
        guard started, value.isFinite else { return }
        heading = value
        update?(.heading(value))
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) { receive(error) }

    func receive(_ error: Error) {
        guard isRequesting || isTracking else { return }
        if let error = error as? CLError, error.code == .denied {
            fail("Location access is unavailable. Enable Location Services and allow ActivityMap access in Settings.", settings: true)
        } else if isRequesting {
            fail("Your current location could not be found. Try again outdoors with Location Services enabled.")
        }
        // While tracking, a transient failure keeps the last position.
    }

    private func fail(_ message: String, settings: Bool = false) {
        let quiet = resuming && !settings
        stop()
        guard !quiet else { return }
        offersSettings = settings
        errorMessage = message
    }

    private static func headingOrientation() -> CLDeviceOrientation {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        switch scene?.effectiveGeometry.interfaceOrientation {
        case .landscapeLeft: return .landscapeRight
        case .landscapeRight: return .landscapeLeft
        case .portraitUpsideDown: return .portraitUpsideDown
        default: return .portrait
        }
    }
}
