import SwiftUI

struct RasterConfiguration {
    let url: String
    let tileSize: Double
}

enum BaseStyle: Hashable, Identifiable {
    case standard
    case shared(SharedBaseMapDefinition)

    static let street = BaseStyle.shared(SharedMapCatalog.baseMaps.first { $0.id == "mapboxStreet" }!)
    static let all: [BaseStyle] = SharedMapCatalog.baseMapGroups.flatMap(\.maps).compactMap { id in
        SharedMapCatalog.baseMaps.first { $0.id == id }
    }.map(BaseStyle.shared).filter { !$0.usesMapTiler || !mapTilerKey.isEmpty }

    static func restored(id: String) -> BaseStyle {
        let canonical = SharedMapCatalog.baseMapAliases[id] ?? id
        return all.first { $0.id == canonical } ?? .street
    }

    static var mapTilerKey: String {
        (Bundle.main.object(forInfoDictionaryKey: "ActivityMapMapTilerKey") as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var id: String {
        switch self {
        case .standard:
            "native.standard"
        case let .shared(definition):
            definition.id
        }
    }

    /// MapTiler's free plan requires its logo on these maps.
    var usesMapTiler: Bool { ["mapboxOutdoors", "mapboxSatellite"].contains(id) }

    var title: String {
        switch self {
        case .standard:
            "Standard"
        case let .shared(definition):
            definition.label
        }
    }

    var systemImage: String {
        switch id {
        case "mapboxSatellite", "swisstopoSatellite":
            "globe.americas"
        case "mapboxOutdoors", "swisstopoVectorWinter", "swisstopoWinter":
            "mountain.2"
        case "mapboxDark":
            "moon"
        case "mapboxLight", "mapboxTopolight", "swisstopoVectorLight":
            "sun.max"
        default:
            "map"
        }
    }

    var styleURL: String? {
        guard case let .shared(definition) = self,
              case let .style(url) = definition.source else {
            return nil
        }
        return url
    }

    var rasterSource: RasterConfiguration? {
        guard case let .shared(definition) = self,
              case let .raster(url, tileSize) = definition.source else {
            return nil
        }
        return RasterConfiguration(url: url, tileSize: tileSize)
    }

    var attribution: String? {
        switch self {
        case .standard:
            nil
        case let .shared(definition):
            definition.attribution
        }
    }
}
