import MapLibre
import UIKit

struct RouteLayers {
    private static let sources = NSMapTable<MLNStyle, MLNShapeSource>.weakToStrongObjects()
    /// Where each style's source last read its routes from, for `.file`.
    private static let files = NSMapTable<MLNStyle, NSURL>.weakToStrongObjects()
    enum Content {
        /// Indexed by MapLibre on the main thread as it is installed.
        case shape(MLNShape)
        /// GeoJSON that MapLibre loads and indexes in the background. Nil draws nothing.
        case file(URL?)
    }
    let content: Content
    let visibleIDs: Set<Int>
    let selectedIDs: Set<Int>
    let activeID: Int?
    /// The heatmap draws the ordinary routes instead. Their lines stay barely
    /// opaque: MapLibre finds no tapped features in a fully transparent layer.
    var hidesOrdinary = false

    init(data: MLNShape, visibleIDs: Set<Int>, selectedIDs: Set<Int>, activeID: Int?) {
        self.init(content: .shape(data), visibleIDs: visibleIDs, selectedIDs: selectedIDs, activeID: activeID)
    }

    init(file: URL?, visibleIDs: Set<Int>, selectedIDs: Set<Int>, activeID: Int?) {
        self.init(content: .file(file), visibleIDs: visibleIDs, selectedIDs: selectedIDs, activeID: activeID)
    }

    private init(content: Content, visibleIDs: Set<Int>, selectedIDs: Set<Int>, activeID: Int?) {
        self.content = content
        self.visibleIDs = visibleIDs
        self.selectedIDs = selectedIDs
        self.activeID = activeID
    }

    func sync(style: MLNStyle) {
        let source: MLNShapeSource
        let existing = Self.sources.object(forKey: style)
        switch content {
        case .shape(let data):
            if let existing {
                source = existing
                if existing.shape !== data { existing.shape = data }
            } else {
                source = MLNShapeSource(identifier: RouteSource.id, shape: data, options: nil)
            }
            Self.files.removeObject(forKey: style)
        case .file(let url):
            let applied = Self.files.object(forKey: style) as URL?
            if let existing {
                source = existing
                if applied != url {
                    if let url { existing.url = url } else { existing.shape = MLNShapeCollectionFeature(shapes: []) }
                }
            } else if let url {
                source = MLNShapeSource(identifier: RouteSource.id, url: url, options: nil)
            } else {
                source = MLNShapeSource(identifier: RouteSource.id, shape: MLNShapeCollectionFeature(shapes: []), options: nil)
            }
            if let url { Self.files.setObject(url as NSURL, forKey: style) } else { Self.files.removeObject(forKey: style) }
        }
        if existing == nil {
            Self.sources.setObject(source, forKey: style)
            style.addSource(source)
        }
        let visible = RouteSource.filter(ids: visibleIDs.sorted())
        let selected = RouteSource.filter(ids: selectedIDs.intersection(visibleIDs).sorted())
        let active = RouteSource.filter(ids: activeID.flatMap { visibleIDs.contains($0) ? [$0] : nil } ?? [])
        let definitions: [(String, CGFloat, UIColor?, NSPredicate)] = [
            (RouteSource.ordinaryLayerID, 3, nil, visible),
            ("routeSelectedCasing", 8, .white, selected), ("routeSelected", 5, nil, selected),
            ("routeActiveCasing", 12, .black, active), ("routeActiveHalo", 9, .white, active),
            ("routeActive", 6, nil, active)
        ]
        for (id, width, color, filter) in definitions {
            let layer = style.layer(withIdentifier: id) as? MLNLineStyleLayer ?? MLNLineStyleLayer(identifier: id, source: source)
            layer.predicate = filter
            layer.lineWidth = NSExpression(forConstantValue: width)
            layer.lineColor = color.map { NSExpression(forConstantValue: $0) } ?? RouteSource.lineColor
            layer.lineOpacity = NSExpression(forConstantValue: hidesOrdinary && id == RouteSource.ordinaryLayerID ? 0.004 : 1)
            layer.lineJoin = NSExpression(forConstantValue: "round")
            layer.lineCap = NSExpression(forConstantValue: "round")
            if style.layer(withIdentifier: id) == nil { style.addLayer(layer) }
        }
    }
}
