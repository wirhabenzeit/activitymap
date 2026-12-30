import Foundation

extension BaseStyle {
    func mapLibreStyle(dark: Bool) -> MapStyle {
        let fallback = dark ? "mapboxDark" : "mapboxStreet"
        let name: String
        if let path = styleURL, path.hasPrefix("/map-styles/") {
            name = URL(fileURLWithPath: path).deletingPathExtension().lastPathComponent
        } else if let path = styleURL, let url = URL(string: path) {
            return MapStyle(url: url, globe: true)
        } else { name = fallback }
        return Self.bundledStyles[name] ?? MapStyle(json: "{\"version\":8,\"projection\":{\"type\":\"globe\"},\"sources\":{},\"layers\":[]}")
    }

    private static let bundledStyles: [String: MapStyle] = {
        let key = mapTilerKey.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        return Dictionary(uniqueKeysWithValues: SharedMapCatalog.baseMaps.compactMap { definition in
            guard case let .style(path) = definition.source, path.hasPrefix("/map-styles/"),
                  let url = Bundle.main.url(forResource: definition.id, withExtension: "json"),
                  let json = try? String(contentsOf: url, encoding: .utf8),
                  let globeJSON = try? MapStyleProjection.globeJSON(json.replacingOccurrences(of: "{MAPTILER_KEY}", with: key)) else { return nil }
            return (definition.id, MapStyle(json: globeJSON))
        })
    }()
}
