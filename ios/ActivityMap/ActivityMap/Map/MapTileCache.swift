import MapLibre
import OSLog

/// Sizes MapLibre's ambient tile cache, which keeps recently viewed map areas
/// usable offline. Downloaded offline packs don't count towards this limit.
enum MapTileCache {
    /// MapLibre's default is 50 MB, which holds only a few areas at street zoom.
    static let maximumSize = 500 * 1024 * 1024

    private static let log = Logger(subsystem: "cc.activitymap", category: "Map")

    /// MapLibre wants the size set before the first map and style load, so
    /// call this before creating a map view. Later calls do nothing.
    static func configure() {
        guard !isConfigured else { return }
        isConfigured = true
        MLNOfflineStorage.shared.setMaximumAmbientCacheSize(UInt(maximumSize)) { _ in
            // A failed resize keeps MapLibre's default cache, which still works.
        }
    }

    /// Deletes the ambient cache after an account deletion is confirmed.
    ///
    /// The cache holds only public base-map tiles, not Strava data, and is
    /// shared across accounts. It is therefore kept through ordinary sign-out
    /// so offline browsing keeps working, but removed when the account and its
    /// offline data are deleted. Downloaded offline packs are unaffected.
    ///
    /// A failure is reported only as `false` and logged: the account deletion
    /// is already final, so the caller must not present the whole operation as
    /// failed or attempt it again.
    @discardableResult
    static func clearAmbientCache() async -> Bool {
        // Capture the Sendable logger before entering the callback so the
        // completion handler does not touch MainActor-isolated state.
        let logger = Self.log
        return await withCheckedContinuation { continuation in
            MLNOfflineStorage.shared.clearAmbientCache { error in
                if let error {
                    logger.error("Could not clear the ambient map cache: \(error.localizedDescription, privacy: .public)")
                }
                continuation.resume(returning: error == nil)
            }
        }
    }

    private static var isConfigured = false
}
