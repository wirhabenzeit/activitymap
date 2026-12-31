import CoreGraphics
import Testing
@testable import ActivityMap

/// Resting heights of the wide Map results panel.
@MainActor struct MapResultsStopsTests {
    private nonisolated static let portrait = CGSize(width: 834, height: 1120)
    private nonisolated static let landscape = CGSize(width: 1194, height: 760)

    private func stops(_ size: CGSize, largeText: Bool = false) -> MapResultsStops {
        MapResultsStops(size: size, topInset: 50, bottomInset: 20, largeText: largeText)
    }

    @Test(arguments: [portrait, landscape, CGSize(width: 700, height: 600)], [false, true])
    func mediumLeavesMapAndResultsVisible(size: CGSize, largeText: Bool) {
        let stops = stops(size, largeText: largeText)
        #expect(stops.hasMedium)
        #expect(stops.medium >= stops.compact + 180)
        #expect(stops.medium <= size.height * 0.62)
        #expect(stops.expanded > stops.medium + 100)
        for detent in MapResultsDetent.allCases { #expect(stops.resting(detent) == detent) }
    }

    @Test func shortWindowsKeepTwoStops() {
        let stops = stops(CGSize(width: 844, height: 340))
        #expect(!stops.hasMedium)
        #expect(stops.resting(.medium) == .expanded)
        #expect(stops.afterTap(.medium) == .compact)
        #expect(stops.afterTap(.compact) == .expanded)
        #expect(stops.smaller(than: .medium) == .compact)
        #expect(stops.target(start: stops.compact, predictedTranslation: -200) == .expanded)
        #expect(stops.target(start: stops.expanded, predictedTranslation: 200) == .compact)
    }

    @Test func dragsSnapToTheNearestStopFromEveryRestingHeight() {
        let stops = stops(Self.portrait)
        for start in MapResultsDetent.allCases {
            for end in MapResultsDetent.allCases {
                for miss: CGFloat in [-40, 0, 40] {
                    let translation = stops.height(start) - stops.height(end) + miss
                    #expect(stops.target(start: stops.height(start), predictedTranslation: translation) == end)
                }
            }
            #expect(stops.target(start: stops.height(start), predictedTranslation: -5000) == .expanded)
            #expect(stops.target(start: stops.height(start), predictedTranslation: 5000) == .compact)
        }
    }

    @Test func tapsAndAdjustmentsMoveOneStop() {
        let stops = stops(Self.landscape)
        #expect(stops.afterTap(.compact) == .medium)
        #expect(stops.afterTap(.medium) == .expanded)
        #expect(stops.afterTap(.expanded) == .compact)
        #expect(stops.larger(than: .compact) == .medium)
        #expect(stops.larger(than: .expanded) == .expanded)
        #expect(stops.smaller(than: .expanded) == .medium)
        #expect(stops.smaller(than: .compact) == .compact)
    }

    @Test func everyStopKeepsTheSameColumnForFit() {
        for size in [Self.portrait, Self.landscape] {
            let layouts = MapResultsDetent.allCases.map {
                MapResultsLayout(size: size, topInset: 50, bottomInset: 20, detent: $0)
            }
            #expect(Set(layouts.map(\.trailingOcclusion)).count == 1)
            #expect(Set(layouts.map(\.frame.maxY)).count == 1)
            #expect(layouts.allSatisfy { $0.bottomOcclusion == 0 })
        }
    }
}
