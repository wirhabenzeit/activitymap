import SwiftUI
import UIKit

/// Draws the year's routes in date order. Finished lines stay in one bitmap
/// and each frame only adds what is new, however many routes there are. Give it
/// the story's identity: another library needs a new drawing.
struct RecapRouteCanvas: UIViewRepresentable {
    let recap: YearRecap
    let map: RecapRouteMap
    static let seconds = 6.5
    @Environment(\.recapTime) private var time

    func makeUIView(context: Context) -> RecapRouteView {
        let view = RecapRouteView(recap: recap, map: map)
        view.isAccessibilityElement = false
        view.isUserInteractionEnabled = false
        return view
    }
    func updateUIView(_ view: RecapRouteView, context: Context) {
        view.progress = RecapCurve.linear(time, duration: Self.seconds)
    }
}

final class RecapRouteView: UIView {
    private struct Line { let day: Int; let color: CGColor; var points: [CGPoint]; var drawn = 0 }
    private let recap: YearRecap
    private let map: RecapRouteMap
    private var lines: [Line] = []
    private var bitmap: CGContext?
    private var laidOut = CGSize.zero

    var progress = 0.0 {
        didSet { if progress != oldValue { draw() } }
    }

    init(recap: YearRecap, map: RecapRouteMap) {
        self.recap = recap
        self.map = map
        super.init(frame: .zero)
        backgroundColor = .clear
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != laidOut, bounds.width > 0, bounds.height > 0 else { return }
        laidOut = bounds.size
        // Two pixels per point is sharp enough for soft lines on a 3x screen.
        let scale = min(traitCollection.displayScale, 2)
        bitmap = CGContext(data: nil, width: Int(bounds.width * scale), height: Int(bounds.height * scale),
                           bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                           bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        guard let bitmap else { return }
        bitmap.translateBy(x: 0, y: CGFloat(bitmap.height))
        bitmap.scaleBy(x: scale, y: -scale)
        // Repeated routes build up to their full sport color.
        bitmap.setAlpha(map.routes.count > 150 ? 0.45 : 0.7)
        bitmap.setLineWidth(1.6)
        bitmap.setLineJoin(.round)

        let margin = min(bounds.width, bounds.height) * 0.08
        // Below the story's header, above the title on the lower part.
        let top = safeAreaInsets.top, usable = max(1, bounds.height * 0.66 - top)
        let fit = min((bounds.width - 2 * margin) / max(map.bounds.width, 1e-6),
                      (usable - margin) / max(map.bounds.height, 1e-6))
        let dark = UITraitCollection(userInterfaceStyle: .dark)
        var colors: [ActivityCategory: CGColor] = [:]
        lines = map.routes.map { route in
            var points: [CGPoint] = []
            for (index, point) in route.points.enumerated() {
                let next = CGPoint(x: bounds.midX + (point.x - map.bounds.midX) * fit,
                                   y: top + usable / 2 + (point.y - map.bounds.midY) * fit)
                // Detailed routes hold far more points than the screen can show.
                if let last = points.last, index < route.points.count - 1, hypot(next.x - last.x, next.y - last.y) < 0.75 { continue }
                points.append(next)
            }
            let color = colors[route.sport] ?? UIColor(RecapStyle.color(route.sport)).resolvedColor(with: dark).cgColor
            colors[route.sport] = color
            return Line(day: route.day, color: color, points: points)
        }
        layer.contents = nil
        layer.contentsScale = scale
        draw()
    }

    private func draw() {
        guard let bitmap else { return }
        var changed = false
        for index in lines.indices {
            let part = RecapRouteMap.part(day: lines[index].day, first: recap.first, last: recap.last, progress: progress)
            let end = Int(part * Double(lines[index].points.count - 1)), from = lines[index].drawn
            guard end > from else { continue }
            bitmap.setStrokeColor(lines[index].color)
            bitmap.addLines(between: Array(lines[index].points[from...end]))
            bitmap.strokePath()
            lines[index].drawn = end
            changed = true
        }
        if changed { layer.contents = bitmap.makeImage() }
    }
}
