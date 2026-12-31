import CoreGraphics
import Testing
@testable import ActivityMap

/// List rows while an activity is open beside them.
@MainActor struct ActivityTableLayoutTests {
    private func settings(_ metrics: Set<ActivityListMetric>, sort: ActivitySortField = .id) -> ActivityListSettings {
        var settings = ActivityListSettings()
        settings.visibleMetrics = metrics
        settings.sort.field = sort
        settings.width = .details
        return settings
    }

    @Test func rowsKeepTwoMetricsInColumns() {
        let saved = settings([.distance, .elapsedTime, .elevationGain])
        let beside = saved.besideInspector(availableWidth: 440)
        #expect(beside.orderedMetrics == Array(saved.orderedMetrics.prefix(2)))
        #expect(beside.density == .compact)
        #expect(ActivityTableLayout.supports(beside, typeSize: .large, availableWidth: 440))
        #expect(saved.width == .details && saved.density == .comfortable && saved.visibleMetrics.count == 3)
    }

    @Test func theSortedMetricStaysVisible() {
        let saved = settings([.distance, .elapsedTime, .elevationGain], sort: ActivityListMetric.elevationGain.field)
        #expect(saved.besideInspector(availableWidth: 440).visibleMetrics.contains(.elevationGain))
        #expect(saved.besideInspector(availableWidth: 440).visibleMetrics.count == 2)
    }

    /// The narrowest List beside an open activity is 760 − 340 − 1 points.
    @Test func everyMetricChoiceFitsTheNarrowestList() {
        for first in ActivityListMetric.allCases {
            for second in ActivityListMetric.allCases {
                let beside = settings([first, second], sort: second.field).besideInspector(availableWidth: 419)
                #expect((1...2).contains(beside.visibleMetrics.count))
                #expect(beside.visibleMetrics.contains(second))
                #expect(ActivityTableLayout.supports(beside, typeSize: .large, availableWidth: 419))
            }
        }
        #expect(settings([]).besideInspector(availableWidth: 419).visibleMetrics.isEmpty)
    }
}
