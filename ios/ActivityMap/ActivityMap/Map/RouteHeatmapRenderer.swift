import CoreGraphics
import Foundation
import ImageIO

/// Draws the route heatmap as map tiles, like `src/lib/route-heatmap.ts` on the
/// web: count how many routes pass each pixel, blur the counts into a density
/// field and map it through a colour ramp per sport category.
nonisolated enum RouteHeatmapRenderer {
    struct Route: Sendable {
        /// Web Mercator, 0...1 across the world.
        let points: [SIMD2<Double>]
        let low: SIMD2<Double>
        let high: SIMD2<Double>

        init?(points: [SIMD2<Double>]) {
            guard points.count > 1 else { return nil }
            self.points = points
            low = points.reduce(SIMD2(repeating: .infinity)) { pointwiseMin($0, $1) }
            high = points.reduce(SIMD2(repeating: -.infinity)) { pointwiseMax($0, $1) }
        }
    }

    /// Routes of one colour. Layers draw in order, so every tile must get the
    /// same order or shared paths change colour at tile borders.
    struct Layer: Sendable {
        /// sRGB, 0...255.
        let color: SIMD3<Float>
        let routes: [Route]
    }

    /// Tiles are 256 pt and drawn at 2x, as on the web.
    static let pixels = 512
    /// Added to the 8-bit counts by each pass, so up to 63 passes count.
    private static let passValue: Float = 4

    static func project(latitude: Double, longitude: Double) -> SIMD2<Double> {
        let s = sin(latitude * .pi / 180)
        return SIMD2(longitude / 360 + 0.5, 0.5 - log((1 + s) / (1 - s)) / (4 * .pi))
    }

    /// Premultiplied RGBA, or nil when no route reaches the tile.
    static func tile(z: Int, x: Int, y: Int, layers: [Layer]) -> [UInt8]? {
        // Thin and faint zoomed out, where a city's routes would otherwise merge.
        let width = z < 8 ? 2.5 : z < 14 ? 2 : z < 16 ? 2.5 : 3
        let radius = z < 14 ? 1 : z < 16 ? 2 : 3
        let singlePassAlpha = 0.6 + 0.2 * Float(min(6, max(0, z - 10))) / 6
        // A border lets the blur see routes beyond the tile, so it has no seams.
        let border = 4 * radius
        let size = pixels + 2 * border
        let scale = Double(1 << z) * Double(pixels)
        let origin = SIMD2(Double(x * pixels - border), Double(y * pixels - border))
        let low = (origin - width) / scale, high = (origin + Double(size) + width) / scale
        let density = 1 / (passValue * singlePassPeak(width: width, radius: radius))
        var output: [UInt8]?
        var counts: [Float] = [], scratch: [Float] = []
        for layer in layers {
            let routes = layer.routes.filter { !any($0.high .< low) && !any($0.low .> high) }
            guard !routes.isEmpty, let context = countContext(size: size, width: width),
                  let drawn = stroke(routes, in: context, scale: scale, origin: origin, size: size, margin: width),
                  let data = context.data else { continue }
            // Only the pixels the strokes and their blur can reach.
            let reach = Double(2 * radius) + width + 1
            let limit = Double(size)
            let x0 = Int(max(0, min(limit, drawn.low.x - reach))), y0 = Int(max(0, min(limit, drawn.low.y - reach)))
            let x1 = Int(max(0, min(limit, drawn.high.x + reach + 1))), y1 = Int(max(0, min(limit, drawn.high.y + reach + 1)))
            let firstRow = max(border, y0), lastRow = min(size - border, y1)
            let firstColumn = max(border, x0), lastColumn = min(size - border, x1)
            guard firstRow < lastRow, firstColumn < lastColumn else { continue }

            if counts.isEmpty {
                counts = [Float](repeating: 0, count: size * size)
                scratch = counts
            }
            let ramp = Ramp(color: layer.color, singlePassAlpha: singlePassAlpha)
            let raw = data.assumingMemoryBound(to: UInt8.self), stride = context.bytesPerRow
            for row in y0..<y1 { for column in x0..<x1 { counts[row * size + column] = Float(raw[row * stride + column]) } }
            blur(&counts, &scratch, size: size, radius: radius, rows: y0..<y1, columns: x0..<x1)

            if output == nil { output = [UInt8](repeating: 0, count: pixels * pixels * 4) }
            output!.withUnsafeMutableBufferPointer { output in
                for row in firstRow..<lastRow {
                    for column in firstColumn..<lastColumn {
                        let passes = counts[row * size + column] * density
                        guard passes >= 0.03 else { continue }
                        let color = ramp[passes]
                        let i = ((row - border) * pixels + column - border) * 4
                        let below = SIMD4(Float(output[i]), Float(output[i + 1]), Float(output[i + 2]), Float(output[i + 3]))
                        let blended = pointwiseMin(color + below * (1 - color.w / 255) + 0.5, SIMD4(repeating: 255))
                        output[i] = UInt8(blended.x); output[i + 1] = UInt8(blended.y)
                        output[i + 2] = UInt8(blended.z); output[i + 3] = UInt8(blended.w)
                    }
                }
            }
        }
        return output
    }

    static func png(_ tile: [UInt8]) -> Data? {
        var tile = tile
        let image = tile.withUnsafeMutableBytes { bytes in
            CGContext(data: bytes.baseAddress, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: pixels * 4,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?.makeImage()
        }
        let data = NSMutableData()
        guard let image, let destination = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, nil)
        return CGImageDestinationFinalize(destination) ? data as Data : nil
    }

    private static func countContext(size: Int, width: Double) -> CGContext? {
        guard let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return nil }
        context.translateBy(x: 0, y: CGFloat(size))
        context.scaleBy(x: 1, y: -1)
        context.setBlendMode(.plusLighter)
        context.setLineWidth(width)
        context.setLineCap(.round)
        // Stroking dominates the cost of a tile. Steps are short, so bevelled
        // corners look the same as round ones for much less work.
        context.setLineJoin(.bevel)
        context.setStrokeColor(gray: CGFloat(passValue) / 255, alpha: 1)
        return context
    }

    /// Strokes the parts of the routes near the tile and returns their bounds.
    private static func stroke(_ routes: [Route], in context: CGContext, scale: Double, origin: SIMD2<Double>,
                               size: Int, margin: Double) -> (low: SIMD2<Double>, high: SIMD2<Double>)? {
        let near = SIMD2(repeating: -margin), far = SIMD2(repeating: Double(size) + margin)
        var low = SIMD2(repeating: Double.infinity), high = SIMD2(repeating: -Double.infinity)
        var line: [CGPoint] = []
        for route in routes {
            var hasPath = false
            func finishLine() {
                if line.count > 1 { context.addLines(between: line); hasPath = true }
                line.removeAll(keepingCapacity: true)
            }
            var last = route.points[0] * scale - origin
            line.append(CGPoint(x: last.x, y: last.y))
            for index in 1..<route.points.count {
                let point = route.points[index] * scale - origin
                let step = pointwiseMax(point - last, last - point)
                // Merge steps under one point, but always reach the route's end.
                if step.x < 2, step.y < 2, index < route.points.count - 1 { continue }
                let segmentLow = pointwiseMin(point, last), segmentHigh = pointwiseMax(point, last)
                if any(segmentHigh .< near) || any(segmentLow .> far) {
                    finishLine()
                } else {
                    low = pointwiseMin(low, segmentLow)
                    high = pointwiseMax(high, segmentHigh)
                }
                line.append(CGPoint(x: point.x, y: point.y))
                last = point
            }
            finishLine()
            // One stroke per route: a route never counts itself twice.
            if hasPath { context.strokePath() }
        }
        return low.x.isFinite ? (low, high) : nil
    }

    /// Two box blurs in each direction, close to a gaussian.
    private static func blur(_ values: inout [Float], _ scratch: inout [Float], size: Int, radius: Int,
                             rows: Range<Int>, columns: Range<Int>) {
        let weight = 1 / Float(2 * radius + 1)
        values.withUnsafeMutableBufferPointer { a in
            scratch.withUnsafeMutableBufferPointer { b in
                for _ in 0..<2 {
                    for row in rows {
                        let base = row * size
                        var sum: Float = 0
                        for offset in -radius...radius { sum += a[base + min(columns.upperBound - 1, max(columns.lowerBound, columns.lowerBound + offset))] }
                        for column in columns {
                            b[base + column] = sum * weight
                            sum += a[base + min(columns.upperBound - 1, column + radius + 1)] - a[base + max(columns.lowerBound, column - radius)]
                        }
                    }
                    // Whole rows at a time, which vectorises unlike walking columns.
                    for row in rows {
                        let target = row * size
                        for column in columns { a[target + column] = 0 }
                        for offset in -radius...radius {
                            let source = min(rows.upperBound - 1, max(rows.lowerBound, row + offset)) * size
                            for column in columns { a[target + column] += b[source + column] * weight }
                        }
                    }
                }
            }
        }
    }

    /// Density of one isolated pass after blurring, so one pass maps to 1
    /// whatever the line width and blur radius.
    static func singlePassPeak(width: Double, radius: Int) -> Float {
        let size = 64, centre = 32.0
        var profile = (0..<size).map { max(0, min(Double($0) + 1, centre + width / 2) - max(Double($0), centre - width / 2)) }
        for _ in 0..<2 {
            let copy = profile
            for i in 0..<size {
                profile[i] = (-radius...radius).reduce(0) { $0 + copy[min(size - 1, max(0, i + $1))] } / Double(2 * radius + 1)
            }
        }
        return Float(profile.max()!)
    }

    /// Colour by number of passes: the category colour, fading in below one pass
    /// and translucent there, then more solid and only slightly darker on a log
    /// scale up to 50 passes.
    private struct Ramp {
        private static let steps = 1024
        private static let maximum: Float = 64
        private let table: [SIMD4<Float>]

        init(color: SIMD3<Float>, singlePassAlpha: Float) {
            // (heat, lighten or darken, alpha), as in the web ramp.
            let stops: [SIMD3<Float>] = [SIMD3(0, 0.1, singlePassAlpha), SIMD3(0.5, 0, 0.9), SIMD3(1, -0.35, 1)]
            // Spaced by square root, finest where thin edges fade.
            table = (0..<Self.steps).map { step in
                let root = Float(step) / Float(Self.steps - 1), passes = root * root * Self.maximum
                let heat = passes < 1 ? 0 : min(1, log(passes) / log(50))
                let from = heat < stops[1].x ? stops[0] : stops[1], to = heat < stops[1].x ? stops[1] : stops[2]
                let stop = from + (to - from) * ((heat - from.x) / (to.x - from.x))
                let alpha = stop.z * (passes < 1 ? pow(passes, 0.7) : 1)
                let shaded = stop.y >= 0 ? color + (SIMD3(repeating: 255) - color) * stop.y : color * (1 + stop.y)
                return SIMD4(shaded * alpha, 255 * alpha)
            }
        }

        subscript(passes: Float) -> SIMD4<Float> {
            table[min(Self.steps - 1, Int((passes / Self.maximum).squareRoot() * Float(Self.steps - 1) + 0.5))]
        }
    }
}
