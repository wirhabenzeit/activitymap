#if !canImport(UIKit)
import CoreGraphics

// Stand-ins for the few UIKit and MapLibre types that logic shared with the
// macOS test package (ios/Package.swift) needs. The app never compiles these.

final class UIImage {
    let cgImage: CGImage?
    init(cgImage: CGImage) { self.cgImage = cgImage }
}

struct UIEdgeInsets: Equatable {
    var top: CGFloat = 0, left: CGFloat = 0, bottom: CGFloat = 0, right: CGFloat = 0
    static let zero = UIEdgeInsets()
}

enum MapTileCache {
    static func clearAmbientCache() async -> Bool { true }
}

/// `swift test` has no app bundle, so these replace the Info.plist values. They
/// match a simulator build pointed at an unreachable server.
nonisolated enum MacTestConfiguration {
    static let values = [
        "ActivityMapAPIBaseURL": "http://localhost:1",
        "ActivityMapAuthCallbackScheme": "activitymap",
        "ActivityMapAuthRedirectURI": "activitymap://auth/callback",
        "ActivityMapStravaAppRedirectURI": "activitymap://auth/strava",
    ]
}
#endif
