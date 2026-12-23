import SwiftUI

/// One card's own time. Every animation is a function of it, so holding the
/// card freezes all of them together and letting go continues in place.
@MainActor struct RecapClock {
    private var banked = 0.0
    private var resumed: Date?

    var isRunning: Bool { resumed != nil }
    func time(at date: Date = .now) -> TimeInterval {
        banked + (resumed.map { max(0, date.timeIntervalSince($0)) } ?? 0)
    }
    mutating func run(_ running: Bool, at date: Date = .now) {
        guard running != isRunning else { return }
        banked = time(at: date)
        resumed = running ? date : nil
    }
}

extension EnvironmentValues {
    /// Seconds since the card appeared. The default shows the finished card,
    /// which is also what Reduce Motion gets.
    @Entry var recapTime: TimeInterval = .infinity
    /// Reports whether a card that scrolls is away from its top, where a pull
    /// down scrolls back instead of closing the recap.
    @Entry var recapScrolled: (Bool) -> Void = { _ in }
    /// The size a card can use, for its display type and landscape layout.
    @Entry var recapSize = CGSize(width: 390, height: 640)
}

nonisolated enum RecapCurve {
    /// 0...1 over `duration` seconds after `delay`.
    static func linear(_ time: TimeInterval, delay: Double = 0, duration: Double) -> Double {
        min(1, max(0, (time - delay) / duration))
    }
    static func easeOut(_ value: Double) -> Double { 1 - pow(1 - value, 4) }
    static func easeInOut(_ value: Double) -> Double { value * value * (3 - 2 * value) }
    static func spring(_ time: TimeInterval, delay: Double = 0, duration: Double = 0.7, bounce: Double = 0.2) -> Double {
        let elapsed = time - delay
        guard elapsed > 0 else { return 0 }
        guard elapsed < duration * 4 else { return 1 }
        return Spring(duration: duration, bounce: bounce).value(target: 1.0, time: elapsed)
    }
}

private struct RecapRise: ViewModifier {
    let delay: Double
    @Environment(\.recapTime) private var time
    func body(content: Content) -> some View {
        content
            .opacity(RecapCurve.linear(time, delay: delay, duration: 0.35))
            .offset(y: 26 * (1 - RecapCurve.spring(time, delay: delay)))
    }
}

extension View {
    /// Springs up into place `delay` seconds into the card.
    func recapRise(_ delay: Double = 0) -> some View { modifier(RecapRise(delay: delay)) }
}

/// A total that counts up; VoiceOver always reads the final value.
struct RecapCountUp: View {
    let value: Double
    let metric: StatsMetric
    /// Text that wraps together with the number.
    var suffix = ""
    @Environment(\.recapTime) private var time
    @Environment(\.locale) private var locale
    @Environment(DisplayPreferences.self) private var preferences

    private func text(_ shown: Double) -> String {
        // Above 10 hours the unit drops its decimal; keep that while counting.
        if metric == .time, value >= 10 { return StatsDisplay.number(shown, locale: locale) }
        return StatsDisplay.value(shown, metric: metric, units: preferences.units, locale: locale)
    }
    var body: some View {
        Text(verbatim: text(value * RecapCurve.easeOut(RecapCurve.linear(time, duration: 1.8))) + suffix)
            .monospacedDigit()
            .accessibilityLabel(text(value) + suffix)
    }
}

enum RecapStyle {
    static let stage = Color(hex: SharedStatsRecap.stageColor)
    static let accent = Color(hex: SharedStatsRecap.accentColor)
    static let ridge = Color(hex: SharedStatsRecap.ridgeColor)
    static let secondary = Color.white.opacity(0.7)

    /// The app's sport colors, with dark ones lifted for the dark stage.
    static func color(_ sport: ActivityCategory) -> Color {
        SharedStatsRecap.sportColors[sport.rawValue].map(Color.init(hex:)) ?? sport.color
    }
    static func month(_ day: Int, _ width: Date.FormatStyle.Symbol.Month = .wide, locale: Locale) -> String {
        StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(width))
    }
    /// A no-break space keeps the unit on the number's line.
    static func height(_ metres: Double, units: UnitSystem, locale: Locale) -> String {
        StatsDisplay.measurement(metres, metric: .elevation, units: units, locale: locale).replacing(" ", with: "\u{a0}")
    }
    static func dayMonth(_ day: Int, locale: Locale) -> String {
        StatsDates.date(day).formatted(Date.FormatStyle(locale: locale, calendar: StatsDates.calendar, timeZone: .gmt).month(.wide).day())
    }
}
