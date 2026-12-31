import SwiftUI

/// The header and every row share widths, so values stay comparable vertically.
enum ActivityTableLayout {
    static func supports(_ settings: ActivityListSettings, typeSize: DynamicTypeSize,
                         availableWidth: CGFloat = 390) -> Bool {
        !typeSize.isAccessibilitySize && settings.width == .columns
            && metricsFit(settings, availableWidth: availableWidth)
    }

    static func metricsFit(_ settings: ActivityListSettings, availableWidth: CGFloat) -> Bool {
        // Preserve a readable activity name as well as the selected metrics.
        let nameWidth: CGFloat = availableWidth >= 700 ? 180 : 104
        return availableWidth >= 60 + nameWidth + settings.orderedMetrics.reduce(CGFloat(0)) {
            $0 + width($1, availableWidth: availableWidth)
        }
    }

    static func width(_ metric: ActivityListMetric, availableWidth: CGFloat = 390) -> CGFloat {
        switch metric {
        case .distance, .elevationGain: availableWidth >= 700 ? 90 : 50
        case .elapsedTime, .movingTime: availableWidth >= 700 ? 90 : 62
        case .averageSpeed, .maxSpeed: availableWidth >= 700 ? 110 : 80
        default: 110
        }
    }

    static func showsDate(_ settings: ActivityListSettings, availableWidth: CGFloat) -> Bool {
        availableWidth >= 700 && availableWidth >= 60 + 180 + 120
            + settings.orderedMetrics.reduce(CGFloat(0)) { $0 + width($1, availableWidth: availableWidth) }
    }

    static func title(_ metric: ActivityListMetric, speedDisplay: SpeedDisplay = .speed, units: UnitSystem = .metric, locale: Locale = .current) -> String {
        return switch metric {
        case .distance: units.distanceUnit
        case .elapsedTime: "Time"
        case .movingTime: "Moving"
        case .averageSpeed: "Avg \(speedDisplay.unit(units))"
        case .maxSpeed: "\(speedDisplay == .speed ? "Max" : "Best") \(speedDisplay.unit(units))"
        case .elevationGain: "↑ \(units.elevationUnit)"
        default: metric.title
        }
    }

    static func value(_ metric: ActivityListMetric, activity: Activity, speedDisplay: SpeedDisplay = .speed, units: UnitSystem = .metric, locale: Locale = .current) -> String {
        value(metric, formatted: metric.value(for: activity, speedDisplay: speedDisplay, units: units, locale: locale),
              speedDisplay: speedDisplay, units: units)
    }

    /// The column header carries the unit, so a cell shows the bare number.
    static func value(_ metric: ActivityListMetric, formatted value: String, speedDisplay: SpeedDisplay = .speed, units: UnitSystem = .metric) -> String {
        switch metric {
        case .distance: return value.replacingOccurrences(of: " \(units.distanceUnit)", with: "")
        case .elevationGain: return value.replacingOccurrences(of: " \(units.elevationUnit)", with: "")
        case .averageSpeed, .maxSpeed: return value.replacingOccurrences(of: " \(speedDisplay.unit(units))", with: "")
        default: return value
        }
    }
}

extension ActivityListSettings {
    /// Rows beside an open activity: name, date and at most two metrics. The
    /// sorted metric stays, so the order still makes sense. The saved
    /// preferences are unchanged and return when the inspector closes.
    func besideInspector(availableWidth: CGFloat) -> ActivityListSettings {
        var compact = self
        compact.density = .compact
        compact.width = .columns
        let ordered = orderedMetrics
        let sorted = ordered.first { $0.field == sort.field }
        var kept = Array(ordered.prefix(2))
        if let sorted, !kept.contains(sorted) { kept = [ordered[0], sorted] }
        compact.visibleMetrics = Set(kept)
        if kept.count == 2, !ActivityTableLayout.metricsFit(compact, availableWidth: availableWidth) {
            compact.visibleMetrics = [sorted ?? kept[0]]
        }
        return compact
    }
}
