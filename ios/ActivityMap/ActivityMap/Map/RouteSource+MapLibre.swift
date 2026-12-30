import MapLibre
import UIKit

extension RouteSource {
    /// An explicit match preserves UIColor outputs as style colours. A generic
    /// dictionary lookup treats its values as untyped literals in MapLibre.
    static let lineColor: NSExpression = {
        var matches: [NSExpression: NSExpression] = [:]
        for sport in SportType.allCases {
            let color = UIColor(named: sport.category.assetName) ?? .black
            matches[NSExpression(forConstantValue: sport.rawValue)] = NSExpression(forConstantValue: color)
        }
        return NSExpression(forMLNMatchingKey: NSExpression(forKeyPath: "sport_type"),
                            in: matches, default: NSExpression(forConstantValue: UIColor.black))
    }()
}
