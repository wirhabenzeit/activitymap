import Foundation
import Testing
@testable import ActivityMap

@MainActor struct MapContextTests {
    @Test func routeDisplayDefaultsToTheHeatmapAndIsRemembered() throws {
        let name = "MapContextTests-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        // Saved before the choice existed.
        defaults.set(Data(#"{"baseStyle":"mapboxLight","overlays":[],"photos":true,"places":false}"#.utf8), forKey: "browsing.v1.mapAppearance")
        let context = MapContext(defaults: defaults)
        #expect(context.routeDisplay == .heatmap)
        #expect(context.showPhotos && context.baseStyle.id == "mapboxLight", "Other choices are kept")
        context.routeDisplay = .routes
        #expect(MapContext(defaults: defaults).routeDisplay == .routes)
    }

    @Test func onlyMapTilerMapsShowTheMapTilerLogo() {
        let ids = SharedMapCatalog.baseMaps.map(BaseStyle.shared).filter(\.usesMapTiler).map(\.id)
        #expect(Set(ids) == ["mapboxOutdoors", "mapboxSatellite"])
    }
}
