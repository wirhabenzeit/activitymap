import SwiftUI

/// The recap's full-screen story. It covers the whole library, whatever the
/// Stats filters say, and never plays a half-loaded one: its totals would be wrong.
struct RecapScreen: View {
    let store: ActivityStore
    let sync: SyncController?
    let preparing: Bool
    @State var year: Int
    var showOnMap: (Int) -> Void = { _ in }
    @State private var story: RecapStory?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @Environment(\.locale) private var locale

    private struct Request: Hashable { let year: Int, today: Int, revision: Int, ready: Bool }
    private var ready: Bool { sync.map(\.hasCompletedCache) ?? !preparing }
    private var request: Request {
        .init(year: year, today: store.stats.reportingDay, revision: store.activitiesRevision, ready: ready)
    }

    var body: some View {
        ZStack {
            RecapStyle.stage.ignoresSafeArea()
            Group {
                if ready, let story, story.recap.year == year, story.recap.totals.count > 0 {
                    RecapPlayer(story: story, year: $year, store: store, close: { dismiss() }, showOnMap: { id in
                        showOnMap(id)
                        dismiss()
                    }).id(year)
                } else {
                    VStack(spacing: 0) {
                        RecapHeader(years: story?.years ?? [], year: $year, close: { dismiss() }).padding(.horizontal, 16)
                        Spacer()
                        status.padding(24).multilineTextAlignment(.center)
                        Spacer()
                    }
                }
            }
            // A story keeps a phone's shape on iPad, centred on its stage, and
            // spreads sideways on an iPhone in landscape.
            .frame(maxWidth: verticalSizeClass == .compact ? 780 : 500, maxHeight: 960)
        }
        .foregroundStyle(.white)
        .tint(.white)
        .environment(\.colorScheme, .dark)
        .preferredColorScheme(.dark)
        .accessibilityAction(.escape) { dismiss() }
        .task(id: request) {
            guard ready else { return }
            if let next = await RecapStory.load(RecapStory.sources(store.activities), year: year, today: store.stats.reportingDay) {
                story = next
            }
        }
    }

    @ViewBuilder private var status: some View {
        if ready, let story, story.recap.year == year {
            Text(AppMessages.statsRecapStateEmpty(String(year), locale: locale))
            if !story.years.isEmpty { Text(AppMessages.statsRecapStatePickYear(locale: locale)) }
        } else if !ready, let sync, sync.status != .syncing {
            Text(AppMessages.statsRecapStateFailed(locale: locale))
            if sync.canRefresh {
                Button { Task { await sync.refresh() } } label: { Text(AppMessages.actionRetry(locale: locale)).underline() }
                    .frame(minHeight: AppTheme.minimumTarget)
            }
        } else {
            ProgressView().padding(.bottom, 12)
            Text(AppMessages.statsRecapStateLoading(locale: locale))
        }
    }
}

private struct RecapHeader: View {
    let years: [Int]
    @Binding var year: Int
    let close: () -> Void
    @Environment(\.locale) private var locale

    var body: some View {
        HStack {
            Menu {
                Picker(selection: $year) {
                    ForEach(Set(years + [year]).sorted(by: >), id: \.self) { Text(verbatim: String($0)).tag($0) }
                } label: { Text(AppMessages.statsRecapControlYear(locale: locale)) }
            } label: {
                HStack(spacing: 5) {
                    Text(verbatim: String(year)).font(.subheadline.weight(.semibold))
                    Image(systemName: "chevron.down").font(.caption2.weight(.bold)).foregroundStyle(RecapStyle.secondary)
                }
                .frame(minWidth: AppTheme.minimumTarget, minHeight: AppTheme.minimumTarget, alignment: .leading)
                .contentShape(Rectangle())
            }
            .accessibilityLabel(Text(AppMessages.statsRecapControlYear(locale: locale)))
            .accessibilityValue(String(year))
            .accessibilityIdentifier("recap-year")
            Spacer()
            Button(action: close) {
                Image(systemName: "xmark").font(.body.weight(.semibold))
                    .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget, alignment: .trailing)
                    .contentShape(Rectangle())
            }
            .keyboardShortcut(.cancelAction)
            .accessibilityLabel(Text(AppMessages.statsRecapControlClose(locale: locale)))
            .accessibilityIdentifier("recap-close")
        }
        // The header keeps one line beside the story at every text size.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }
}

/// What the current touch has already been used for. Gestures read it as they
/// end, so it must not wait for a view update.
@MainActor private final class RecapTouch {
    /// Held or moved: letting go must not also tap or press a button.
    var used = false
    private(set) var beganAtTop = true
    static let hold = 0.25
    private var start: (point: CGPoint, time: Date)?
    private var lifted = false
    /// Only the first report of a touch counts; a card may scroll during it.
    /// The same point again after a lift is another touch, not that report.
    func begin(_ value: DragGesture.Value, atTop: Bool) {
        guard lifted || start?.point != value.startLocation else { return }
        lifted = false
        start = (value.startLocation, value.time)
        used = false
        beganAtTop = atTop
    }
    /// By the touch's own times: a busy device may see a hold only as it ends.
    func lift(_ value: DragGesture.Value) {
        if let start, value.time.timeIntervalSince(start.time) >= Self.hold { used = true }
        lifted = true
    }
    /// Whether the touch that just ended was a hold or a swipe, for the tap or
    /// button it also triggers. Asking uses the answer up: a quick tap can
    /// fire its button before its own first report, and within the half
    /// second before `end`, and must not be taken for the hold before it.
    func takeUsed() -> Bool {
        defer { used = false }
        return used
    }
    func end() { start = nil; used = false; lifted = false }
}

/// An activity opened from a card, above the paused story.
private struct RecapActivitySheet: View {
    let store: ActivityStore
    let activityID: Int
    let close: () -> Void
    let showOnMap: (Int) -> Void
    @Environment(\.locale) private var locale

    var body: some View {
        ActivityDetailPanel(store: store, activityID: activityID, headerTrailingInset: AppTheme.minimumTarget,
                            hostTab: .stats, showOnMap: showOnMap)
            .padding(.top, 8)
            .overlay(alignment: .topTrailing) {
                Button(action: close) {
                    Image(systemName: "xmark").font(.body.weight(.semibold))
                        .frame(width: AppTheme.minimumTarget, height: AppTheme.minimumTarget)
                        .contentShape(Rectangle())
                }
                .padding(8)
                .accessibilityLabel(Text(AppMessages.actionClose(locale: locale)))
                .accessibilityIdentifier("recap-activity-close")
            }
            .background(AppTheme.surface)
            .foregroundStyle(Color.primary)
            .tint(AppTheme.accent)
            .presentationDragIndicator(.visible)
    }
}

/// One progress bar per card, and the same moves on every input: tap or swipe
/// to step, hold to pause, pull down to close; arrow keys and Space.
private struct RecapPlayer: View {
    let story: RecapStory
    @Binding var year: Int
    let store: ActivityStore
    let close: () -> Void
    let showOnMap: (Int) -> Void
    @State private var index = 0
    /// Restarting the same card needs a new identity for its animations.
    @State private var run = 0
    @State private var clock = RecapClock()
    @State private var pausedByUser = false
    /// Set once the finger has rested: letting go then only resumes.
    @State private var holding = false
    @GestureState private var press: CGSize?
    @State private var touch = RecapTouch()
    /// The run whose card is scrolled away from its top.
    @State private var scrolledRun: Int?
    @State private var inspected: Inspection?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.locale) private var locale

    private var cards: [RecapCardID] { story.cards }
    private var card: RecapCardID { cards[min(index, cards.count - 1)] }
    private var isLast: Bool { index >= cards.count - 1 }
    private struct Inspection: Identifiable { let id: Int }
    private var paused: Bool { pausedByUser || press != nil || inspected != nil || scenePhase != .active }
    /// Nothing advances by itself while the card is being read aloud, or with Reduce Motion.
    private var advances: Bool { !reduceMotion && !voiceOver }
    private struct Playback: Hashable { let run: Int, paused: Bool, advances: Bool }

    var body: some View {
        GeometryReader { geometry in
            VStack(spacing: 0) {
                VStack(spacing: 2) {
                    progress
                    RecapHeader(years: story.years, year: $year, close: close)
                }
                .padding(.horizontal, 16).padding(.top, 8)
                .opacity(holding ? 0 : 1)
                stage
                controls.opacity(holding ? 0 : 1)
            }
            .environment(\.recapSize, CGSize(width: geometry.size.width, height: max(1, geometry.size.height - 110)))
        }
        .animation(.easeOut(duration: 0.2), value: holding)
        .sensoryFeedback(.impact(weight: .light), trigger: holding) { _, now in now }
        .sensoryFeedback(.selection, trigger: index)
        .task(id: Playback(run: run, paused: paused, advances: advances)) {
            clock.run(!paused && !reduceMotion)
            guard !paused, !reduceMotion else { return }
            try? await Task.sleep(for: .seconds(max(0, card.seconds - clock.time())))
            guard !Task.isCancelled else { return }
            if advances, !isLast { show(index + 1) } else { clock.run(false) }
        }
        .task(id: press == nil) {
            guard press != nil else {
                holding = false
                // A button under the finger fires just after this, later on a
                // busy device. VoiceOver and keyboard presses have no touch.
                try? await Task.sleep(for: .milliseconds(500))
                if !Task.isCancelled { touch.end() }
                return
            }
            try? await Task.sleep(for: .seconds(RecapTouch.hold))
            guard !Task.isCancelled, press != nil, !touch.used else { return }
            touch.used = true
            holding = true
        }
        .sheet(item: $inspected) { activity in
            RecapActivitySheet(store: store, activityID: activity.id, close: { inspected = nil }, showOnMap: showOnMap)
        }
        .onChange(of: run) {
            AccessibilityNotification.Announcement(String(localized: AppMessages.statsRecapCardPosition(
                String(localized: card.titleResource(locale: locale)), index + 1, cards.count, locale: locale))).post()
        }
    }

    private var stage: some View {
        ZStack {
            // Each card keeps its own clock, so a leaving one stays as it was.
            TimelineView(.animation(paused: !clock.isRunning)) { timeline in
                RecapCard(id: card, story: story, openActivity: { id in
                    if !touch.takeUsed() { inspected = Inspection(id: id) }
                })
                    .environment(\.recapTime, reduceMotion ? .infinity : clock.time(at: timeline.date))
            }
            .environment(\.recapScrolled) { [run] scrolled in
                if scrolled { scrolledRun = run } else if scrolledRun == run { scrolledRun = nil }
            }
            .id(run)
            .transition(.opacity)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { stageWidth = $0 }
        // Buttons on a card take their own taps before this one.
        .gesture(SpatialTapGesture().onEnded { value in
            if !touch.takeUsed() { show(index + (value.location.x < stageWidth / 3 ? -1 : 1)) }
        })
        .simultaneousGesture(gesture)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(card.titleResource(locale: locale)))
        .accessibilityIdentifier("recap-card-\(card.rawValue)")
    }
    @State private var stageWidth: CGFloat = 0

    private var gesture: some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($press) { value, press, _ in
                touch.begin(value, atTop: scrolledRun != run)
                press = value.translation
                // Moving off before the hold begins is a swipe, not a hold.
                if hypot(value.translation.width, value.translation.height) > 10 { touch.used = true }
            }
            .onEnded { value in
                touch.lift(value)
                guard !holding else { return }
                let x = value.translation.width, y = value.translation.height
                if abs(x) > 50, abs(x) > abs(y) { show(index + (x < 0 ? 1 : -1)) }
                // Pulling a scrolled card down brings back its top first.
                else if y > 90, y > abs(x), touch.beganAtTop { close() }
            }
    }

    private func show(_ next: Int) {
        guard next < cards.count else { return }
        // The old card's clock belongs to its last frame; a new one starts at zero.
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.3)) {
            clock = RecapClock()
            index = max(0, next)
            run += 1
            // A new card starts empty, so stepping always plays it.
            pausedByUser = false
        }
    }

    private var progress: some View {
        HStack(spacing: 5) {
            ForEach(cards.indices, id: \.self) { position in
                Capsule().fill(.white.opacity(0.25)).frame(height: 3)
                    .overlay {
                        if position < index || (position == index && reduceMotion) {
                            Capsule().fill(.white)
                        } else if position == index {
                            TimelineView(.animation(paused: !clock.isRunning)) { timeline in
                                GeometryReader { bar in
                                    Capsule().fill(.white)
                                        .frame(width: bar.size.width * RecapCurve.linear(clock.time(at: timeline.date), duration: card.seconds))
                                }
                            }
                        }
                    }
            }
        }
        .accessibilityHidden(true)
    }

    private var controls: some View {
        HStack(spacing: 12) {
            control("chevron.left", AppMessages.statsRecapControlPrevious(locale: locale), "recap-previous", .leftArrow,
                    disabled: index == 0) { show(index - 1) }
            if isLast {
                control("arrow.counterclockwise", AppMessages.statsRecapControlReplay(locale: locale), "recap-replay", .space) { show(0) }
            } else if advances {
                control(pausedByUser ? "play.fill" : "pause.fill",
                        pausedByUser ? AppMessages.statsRecapControlPlay(locale: locale) : AppMessages.statsRecapControlPause(locale: locale),
                        "recap-pause", .space) { pausedByUser.toggle() }
            }
            control("chevron.right", AppMessages.statsRecapControlNext(locale: locale), "recap-next", .rightArrow,
                    disabled: isLast) { show(index + 1) }
        }
        .frame(maxWidth: .infinity)
    }

    private func control(_ icon: String, _ label: LocalizedStringResource, _ identifier: String, _ key: KeyEquivalent,
                         disabled: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.body.weight(.semibold))
                .foregroundStyle(.white.opacity(disabled ? 0.3 : 0.8))
                .frame(width: 52, height: AppTheme.minimumTarget)
                .contentShape(Rectangle())
        }
        .disabled(disabled)
        .keyboardShortcut(key, modifiers: [])
        .accessibilityLabel(Text(label))
        .accessibilityIdentifier(identifier)
    }
}
