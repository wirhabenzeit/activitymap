import SwiftUI

/// How the dashboard offers the recap: a year-round button beside "This year",
/// and a banner while it is in season, which can be hidden for that year.
@MainActor @Observable final class RecapPresenter {
    enum Origin: String { case banner, button }
    struct Request: Identifiable { let year: Int; let origin: Origin; var id: Int { year } }
    var request: Request?
    /// Shown once the recap is gone, so the map and its hidden-by-filters
    /// question are not covered by it.
    var mapActivityID: Int?
}

private struct RecapSeason {
    let year: Int
    let promoted: Bool
    /// The offered year is still running.
    let current: Bool
    let count: Int

    init(_ store: ActivityStore) {
        let today = store.stats.reportingDay
        (year, promoted) = YearRecap.season(today: today)
        let first = StatsDates.start(year: year), last = min(today, StatsDates.start(year: year + 1) - 1)
        current = StatsDates.parts(today).year! == year
        count = store.activities.count { (first...last).contains(StatsDates.day($0.startDateLocal)) }
    }
}

struct RecapButton: View {
    let store: ActivityStore
    let presenter: RecapPresenter
    let zoom: Namespace.ID
    @Environment(\.locale) private var locale

    var body: some View {
        let season = RecapSeason(store)
        if season.count > 0 {
            Button { presenter.request = .init(year: season.year, origin: .button) } label: {
                Label { Text(AppMessages.statsRecapEntryTitle(String(season.year), locale: locale)) } icon: { Image(systemName: "play.fill") }
                    .font(.footnote.weight(.semibold))
            }
            .buttonStyle(.bordered).buttonBorderShape(.capsule)
            .matchedTransitionSource(id: RecapPresenter.Origin.button, in: zoom)
            .frame(minHeight: AppTheme.minimumTarget)
            .accessibilityIdentifier("recap-button")
        }
    }
}

struct RecapBanner: View {
    let store: ActivityStore
    let presenter: RecapPresenter
    let zoom: Namespace.ID
    static let hiddenKey = "stats.recap-hidden-year"
    @AppStorage(Self.hiddenKey) private var hiddenYear = 0
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let season = RecapSeason(store), year = String(season.year)
        if season.promoted, season.count > 0, hiddenYear != season.year {
            HStack(spacing: 0) {
                Button { presenter.request = .init(year: season.year, origin: .banner) } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "sparkles").font(.title3).foregroundStyle(RecapStyle.accent)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(season.current ? AppMessages.statsRecapEntrySoFar(year, locale: locale)
                                : AppMessages.statsRecapEntryReady(year, locale: locale)).font(.subheadline.weight(.semibold))
                            Text(AppMessages.statsRecapEntryDetail(season.count, locale: locale))
                                .font(.caption).foregroundStyle(RecapStyle.secondary)
                        }
                        .multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                        if !typeSize.isAccessibilitySize {
                            Label { Text(AppMessages.statsRecapEntryPlay(locale: locale)) } icon: { Image(systemName: "play.fill") }
                                .font(.footnote.weight(.semibold)).foregroundStyle(.black)
                                .padding(.horizontal, 12).padding(.vertical, 7)
                                .background(.white, in: .capsule)
                        }
                    }
                    .padding(.leading, 16).padding(.vertical, 14)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("recap-banner")
                Button { withAnimation { hiddenYear = season.year } } label: {
                    Image(systemName: "xmark").font(.footnote.weight(.semibold)).foregroundStyle(.white.opacity(0.6))
                        .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(AppMessages.statsRecapEntryHide(year, locale: locale)))
                .accessibilityIdentifier("recap-banner-hide")
            }
            .foregroundStyle(.white)
            .background(RecapStyle.stage, in: .rect(cornerRadius: 16))
            .matchedTransitionSource(id: RecapPresenter.Origin.banner, in: zoom)
        }
    }
}

/// Owns the presentation, so opening the recap does not rebuild the dashboard.
struct RecapHost: View {
    let store: ActivityStore
    let sync: SyncController?
    let preparing: Bool
    @Bindable var presenter: RecapPresenter
    let zoom: Namespace.ID
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Color.clear.fullScreenCover(item: $presenter.request, onDismiss: {
            guard let id = presenter.mapActivityID else { return }
            presenter.mapActivityID = nil
            store.showOnMap(id)
        }) { request in
            let screen = RecapScreen(store: store, sync: sync, preparing: preparing, year: request.year,
                                     showOnMap: { presenter.mapActivityID = $0 })
            if reduceMotion {
                if #available(iOS 27.0, *) { screen.navigationTransition(.crossFade) } else { screen }
            } else {
                screen.navigationTransition(.zoom(sourceID: request.origin, in: zoom))
            }
        }
    }
}
