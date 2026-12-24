import MapLibre
import UIKit

enum SharedVectorOverlayLayerKind: String, CaseIterable {
    case casing
    case ski
    case foot
    case caution
}

extension SharedVectorOverlayDefinition {
    var minimumZoomHint: String {
        "Zoom in to level \(Int(minZoom)) or closer to view."
    }

    func sourceIdentifier(region: SharedVectorOverlayRegionDefinition) -> String {
        "\(id)-\(region.region)-source"
    }

    func layerIdentifier(region: SharedVectorOverlayRegionDefinition, kind: SharedVectorOverlayLayerKind) -> String {
        "\(id)-\(region.region)-\(kind.rawValue)"
    }
}

enum VectorOverlayStyle {
    // #7c3aed
    static let lineColor = UIColor(red: 124.0 / 255.0, green: 58.0 / 255.0, blue: 237.0 / 255.0, alpha: 1)
    static let casingColor = UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 252.0 / 255.0, alpha: 1)
    static let casingOpacity: CGFloat = 0.8
    static let minimumLineWidth: CGFloat = 1.5
    static let maximumLineWidth: CGFloat = 3.0
    static let minimumCasingWidth: CGFloat = 2.5
    static let maximumCasingWidth: CGFloat = 4.2
    static let footDashPattern: [NSNumber] = [NSNumber(value: 0.2), NSNumber(value: 2.0)]
    static let cautionDashPattern: [NSNumber] = [NSNumber(value: 2.0), NSNumber(value: 1.5)]
}
