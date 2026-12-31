import MapLibre
import UIKit

/// Idempotent across data changes; a fresh style reinstalls all app-owned layers.
enum MapLayerSync {
    static func sync(style: MLNStyle, base: BaseStyle, overlays: Set<SharedRasterOverlayDefinition>,
                     vectorOverlays: Set<SharedVectorOverlayDefinition> = [],
                     routes: RouteLayers, heatmap: String? = nil, places: [DisplayMatchedPlace], showPlaceLabels: Bool, pitched: Bool = false) {
        for layer in style.layers where layer is MLNFillExtrusionStyleLayer { layer.isVisible = pitched }
        func raster(id: String, url: String, tileSize: Double, attribution: String?, opacity: Double) {
            guard style.source(withIdentifier: id) == nil else { return }
            var options: [MLNTileSourceOption: Any] = [.tileSize: tileSize]
            if let attribution { options[.attributionHTMLString] = attribution }
            let source = MLNRasterTileSource(identifier: id, tileURLTemplates: [url], options: options)
            style.addSource(source)
            let layer = MLNRasterStyleLayer(identifier: id + "-layer", source: source)
            layer.rasterOpacity = NSExpression(forConstantValue: opacity)
            if let route = style.layer(withIdentifier: RouteSource.ordinaryLayerID) { style.insertLayer(layer, below: route) }
            else { style.addLayer(layer) }
        }
        func remove(_ id: String) {
            if let layer = style.layer(withIdentifier: id + "-layer") { style.removeLayer(layer) }
            if let source = style.source(withIdentifier: id) { style.removeSource(source) }
        }
        // Raster bases share the fallback style, so switching between two of
        // them must replace the source even though no style load occurs.
        let baseID = "selected-raster-base-" + base.id
        for source in style.sources where source.identifier.hasPrefix("selected-raster-base-") && source.identifier != baseID {
            remove(source.identifier)
        }
        if let config = base.rasterSource {
            raster(id: baseID, url: config.url, tileSize: config.tileSize, attribution: base.attribution, opacity: 1)
        }
        for overlay in SharedMapCatalog.rasterOverlays {
            let id = overlay.id + "-source"
            if overlays.contains(overlay) {
                raster(id: id, url: overlay.url, tileSize: overlay.tileSize, attribution: overlay.attribution, opacity: overlay.opacity)
            } else { remove(id) }
        }
        routes.sync(style: style)
        syncVectorOverlays(style: style, active: vectorOverlays)
        let rasterIDs = (base.rasterSource == nil ? [] : [baseID + "-layer"])
            + SharedMapCatalog.rasterOverlays.filter(overlays.contains).map { $0.id + "-source-layer" }
        let vectorIDs = vectorLayerIdentifiers(for: vectorOverlays)
        let overlayLayerIDs = rasterIDs + vectorIDs
        let layerIdentifiers = style.layers.map(\.identifier)
        let routeIndex = layerIdentifiers.firstIndex(of: RouteSource.ordinaryLayerID)
        let overlayIndexes = overlayLayerIDs.compactMap { layerIdentifiers.firstIndex(of: $0) }
        let overlayOrder = layerIdentifiers.filter(overlayLayerIDs.contains)
        let misplaced = overlayOrder != overlayLayerIDs
            || overlayIndexes != overlayIndexes.sorted()
            || routeIndex.map { index in overlayIndexes.contains { $0 > index } } == true
        if misplaced, let route = style.layer(withIdentifier: RouteSource.ordinaryLayerID) {
            for id in overlayLayerIDs {
                guard let layer = style.layer(withIdentifier: id) else { continue }
                style.removeLayer(layer)
                style.insertLayer(layer, below: route)
            }
        }
        syncHeatmap(style: style, template: heatmap, coversLabels: !overlayLayerIDs.isEmpty)
        if !places.isEmpty, style.source(withIdentifier: "matched-places-attribution") == nil {
            style.addSource(MLNVectorTileSource(identifier: "matched-places-attribution", tileURLTemplates: [], options: [
                .attributionHTMLString: "<a href=\"https://www.openstreetmap.org/copyright\">© OpenStreetMap contributors</a>, <a href=\"https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model\">© DLR e.V. and Airbus, Copernicus programme</a>, <a href=\"https://overturemaps.org\">Overture Maps Foundation</a>"
            ]))
        } else if places.isEmpty, let source = style.source(withIdentifier: "matched-places-attribution") {
            style.removeSource(source)
        }
        let id = "matched-places-labels"
        let features = places.map { entry in
            let feature = MLNPointFeature()
            feature.coordinate = .init(latitude: entry.place.latitude, longitude: entry.place.longitude)
            feature.attributes = ["name": entry.place.name]
            return feature
        }
        let shape = MLNShapeCollectionFeature(shapes: features)
        let source: MLNShapeSource
        if let existing = style.source(withIdentifier: id) as? MLNShapeSource {
            source = existing
            source.shape = shape
        } else {
            source = MLNShapeSource(identifier: id, shape: MLNShapeCollectionFeature(shapes: features), options: nil)
            style.addSource(source)
        }
        let layer = style.layer(withIdentifier: id + "-layer") as? MLNSymbolStyleLayer ?? MLNSymbolStyleLayer(identifier: id + "-layer", source: source)
        layer.isVisible = showPlaceLabels
        layer.minimumZoomLevel = Float(MapPlaceLayout.labelZoom)
        layer.text = NSExpression(forKeyPath: "name")
        layer.textFontNames = NSExpression(forConstantValue: ["Noto Sans Regular"])
        layer.textFontSize = NSExpression(forConstantValue: 12)
        layer.textAnchor = NSExpression(forConstantValue: "top")
        layer.textOffset = NSExpression(forConstantValue: NSValue(cgVector: CGVector(dx: 0, dy: 1.4)))
        layer.textColor = NSExpression(forConstantValue: UIColor.black)
        layer.textHaloColor = NSExpression(forConstantValue: UIColor.white)
        layer.textHaloWidth = NSExpression(forConstantValue: 1.5)
        if style.layer(withIdentifier: layer.identifier) == nil { style.addLayer(layer) }
    }

    /// Below the base map's labels. Overlays and raster base maps lie above
    /// those labels, so with one of them it goes directly below the routes.
    private static func syncHeatmap(style: MLNStyle, template: String?, coversLabels: Bool) {
        let prefix = "route-heatmap:"
        let id = template.map { prefix + $0 }
        for source in style.sources where source.identifier.hasPrefix(prefix) && source.identifier != id {
            if let layer = style.layer(withIdentifier: source.identifier + "-layer") { style.removeLayer(layer) }
            style.removeSource(source)
        }
        guard let id, let template else { return }
        let below = style.layers.filter { $0.identifier != id + "-layer" }.prefix { $0.identifier != RouteSource.ordinaryLayerID }
        guard let route = style.layer(withIdentifier: RouteSource.ordinaryLayerID) else { return }
        let labels = coversLabels ? nil : longestRun(below.map { $0 is MLNSymbolStyleLayer }).map { below[$0] }
        let anchor = labels ?? route
        if let layer = style.layer(withIdentifier: id + "-layer") {
            let identifiers = style.layers.map(\.identifier)
            if identifiers.firstIndex(of: layer.identifier).map({ identifiers[$0 + 1] }) != anchor.identifier {
                style.removeLayer(layer)
                style.insertLayer(layer, below: anchor)
            }
            return
        }
        let source = MLNRasterTileSource(identifier: id, tileURLTemplates: [template], options: [.tileSize: 256, .maximumZoomLevel: 18])
        // Drawn from private routes: never keep the tiles on disk.
        source.isVolatile = true
        style.addSource(source)
        let layer = MLNRasterStyleLayer(identifier: id + "-layer", source: source)
        layer.rasterFadeDuration = NSExpression(forConstantValue: 0)
        style.insertLayer(layer, below: anchor)
    }

    /// Start of the longest run of `true`: a style's main block of labels.
    /// Styles also have single labels between roads and fills above the block.
    static func longestRun(_ values: [Bool]) -> Int? {
        var best = 0, start: Int?, length = 0
        for (index, value) in values.enumerated() {
            length = value ? length + 1 : 0
            if length > best { best = length; start = index - length + 1 }
        }
        return start
    }

    private static func vectorLayerIdentifiers(for active: Set<SharedVectorOverlayDefinition>) -> [String] {
        SharedMapCatalog.vectorOverlays.filter(active.contains).flatMap { overlay in
            overlay.regions.flatMap { region in
                SharedVectorOverlayLayerKind.allCases.map { overlay.layerIdentifier(region: region, kind: $0) }
            }
        }
    }

    private static func syncVectorOverlays(style: MLNStyle, active: Set<SharedVectorOverlayDefinition>) {
        for overlay in SharedMapCatalog.vectorOverlays {
            let enabled = active.contains(overlay)
            for region in overlay.regions {
                let sourceID = overlay.sourceIdentifier(region: region)
                let layerIDs = SharedVectorOverlayLayerKind.allCases.map { overlay.layerIdentifier(region: region, kind: $0) }
                guard enabled else {
                    for id in layerIDs {
                        if let layer = style.layer(withIdentifier: id) { style.removeLayer(layer) }
                    }
                    if let source = style.source(withIdentifier: sourceID) { style.removeSource(source) }
                    continue
                }
                let source: MLNVectorTileSource
                if let existing = style.source(withIdentifier: sourceID) as? MLNVectorTileSource,
                   existing.configurationURL?.absoluteString == region.configurationURL {
                    source = existing
                } else {
                    for id in layerIDs {
                        if let layer = style.layer(withIdentifier: id) { style.removeLayer(layer) }
                    }
                    if let existing = style.source(withIdentifier: sourceID) { style.removeSource(existing) }
                    guard let url = URL(string: region.configurationURL) else { continue }
                    let created = MLNVectorTileSource(identifier: sourceID, configurationURL: url)
                    style.addSource(created)
                    source = created
                }
                for kind in SharedVectorOverlayLayerKind.allCases {
                    let id = overlay.layerIdentifier(region: region, kind: kind)
                    let layer: MLNLineStyleLayer
                    if let existing = style.layer(withIdentifier: id) as? MLNLineStyleLayer,
                       existing.sourceIdentifier == source.identifier {
                        layer = existing
                    } else {
                        if let existing = style.layer(withIdentifier: id) { style.removeLayer(existing) }
                        layer = MLNLineStyleLayer(identifier: id, source: source)
                        style.addLayer(layer)
                    }
                    configure(layer: layer, overlay: overlay, kind: kind)
                }
            }
        }
    }

    private static func configure(layer: MLNLineStyleLayer, overlay: SharedVectorOverlayDefinition, kind: SharedVectorOverlayLayerKind) {
        layer.sourceLayerIdentifier = overlay.sourceLayer
        layer.minimumZoomLevel = Float(overlay.minZoom)
        layer.lineCap = NSExpression(forConstantValue: "round")
        layer.lineJoin = NSExpression(forConstantValue: "round")
        layer.lineDashPattern = nil
        layer.lineColor = NSExpression(forConstantValue: VectorOverlayStyle.lineColor)
        layer.lineWidth = zoomScaledWidthExpression(minZoom: overlay.minZoom, maxZoom: overlay.maxZoom,
            minimum: VectorOverlayStyle.minimumLineWidth, maximum: VectorOverlayStyle.maximumLineWidth)
        layer.lineOpacity = NSExpression(forConstantValue: 1)
        switch kind {
        case .casing:
            layer.predicate = NSPredicate(format: "kind IN %@", ["ski", "foot", "caution"])
            layer.lineColor = NSExpression(forConstantValue: VectorOverlayStyle.casingColor)
            layer.lineOpacity = NSExpression(forConstantValue: VectorOverlayStyle.casingOpacity)
            layer.lineWidth = zoomScaledWidthExpression(minZoom: overlay.minZoom, maxZoom: overlay.maxZoom,
                minimum: VectorOverlayStyle.minimumCasingWidth, maximum: VectorOverlayStyle.maximumCasingWidth)
        case .ski:
            layer.predicate = NSPredicate(format: "kind == %@", "ski")
        case .foot:
            layer.predicate = NSPredicate(format: "kind == %@", "foot")
            layer.lineDashPattern = NSExpression(forConstantValue: VectorOverlayStyle.footDashPattern)
        case .caution:
            layer.predicate = NSPredicate(format: "kind == %@", "caution")
            layer.lineDashPattern = NSExpression(forConstantValue: VectorOverlayStyle.cautionDashPattern)
        }
    }

    private static func zoomScaledWidthExpression(minZoom: Double, maxZoom: Double,
                                                   minimum: CGFloat, maximum: CGFloat) -> NSExpression {
        let stops: [NSNumber: NSNumber] = [
            NSNumber(value: minZoom): NSNumber(value: Double(minimum)),
            NSNumber(value: maxZoom): NSNumber(value: Double(maximum)),
        ]
        return NSExpression(forMLNInterpolating: NSExpression.zoomLevelVariable,
                            curveType: .linear, parameters: nil,
                            stops: NSExpression(forConstantValue: stops))
    }
}
