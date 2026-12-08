import MapLibre

/// Sizes MapLibre's ambient tile cache, which keeps recently viewed map areas
/// usable offline. Downloaded offline packs don't count towards this limit.
enum MapTileCache {
    /// MapLibre's default is 50 MB, which holds only a few areas at street zoom.
    static let maximumSize = 500 * 1024 * 1024

    /// MapLibre wants the size set before the first map and style load, so
    /// call this before creating a map view. Later calls do nothing.
    static func configure() {
        guard !isConfigured else { return }
        isConfigured = true
        MLNOfflineStorage.shared.setMaximumAmbientCacheSize(UInt(maximumSize)) { _ in
            // A failed resize keeps MapLibre's default cache, which still works.
        }
    }

    private static var isConfigured = false
}
