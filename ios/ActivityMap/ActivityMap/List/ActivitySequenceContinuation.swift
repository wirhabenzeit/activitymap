import SwiftUI

/// Moves between activities in the order of the list they were opened from:
/// the buttons, Up and Down on a hardware keyboard, and pulling past the end.
struct ActivitySequenceContinuation: ViewModifier {
    let store: ActivityStore
    let activityID: Int
    /// The visible tab's inspection; a retained List must not answer the keyboard.
    let isActive: Bool
    let isCurrent: () -> Bool
    /// Read live: a filter or sort change must never use a stale order.
    let ids: () -> [Int]
    let inspect: (Int) -> Void
    @State private var transitionTarget: (id: Int, direction: ActivityContinuationDirection)?
    private var sequence: ActivityDetailSequence {
        ActivityDetailSequence(ids: ids(), currentID: activityID)
    }

    func body(content: Content) -> some View {
        content
            .environment(\.activityDetailPaging, ActivityDetailPaging(position: { id in
                ActivityDetailSequence(ids: ids(), currentID: id).position
            }, previous: { if let id = sequence.previousID { step(to: id, direction: .previous) } },
               next: { if let id = sequence.nextID { step(to: id, direction: .next) } },
               canGoPrevious: { id in ActivityDetailSequence(ids: ids(), currentID: id).previousID != nil },
               canGoNext: { id in ActivityDetailSequence(ids: ids(), currentID: id).nextID != nil }))
            .environment(\.activityDetailContinuation, continuation)
            .environment(\.activityDetailTransitionDirection,
                         transitionTarget?.id == activityID ? transitionTarget?.direction : nil)
            // Outside the page transition, so one view owns the keys throughout.
            .background {
                if isActive {
                    ActivityStepKeys(activityID: activityID,
                                     previous: { if let id = sequence.previousID { step(to: id, direction: .previous) } },
                                     next: { if let id = sequence.nextID { step(to: id, direction: .next) } })
                        .accessibilityHidden(true)
                }
            }
    }

    private var continuation: ActivityDetailContinuation? {
        let previous = sequence.previousID.flatMap { store.activity(id: $0) }
            .map { ActivityDetailContinuation.Destination(id: $0.id, name: $0.name) }
        let next = sequence.nextID.flatMap { store.activity(id: $0) }
            .map { ActivityDetailContinuation.Destination(id: $0.id, name: $0.name) }
        guard previous != nil || next != nil else { return nil }
        return ActivityDetailContinuation(currentID: activityID, previous: previous, next: next,
            isEnabled: isActive) { direction in
                // Resolve again on release: a filter or sort change must never
                // continue to an activity from a stale sequence.
                let target = direction == .previous ? previous : next
                let liveID = direction == .previous ? sequence.previousID : sequence.nextID
                guard let target, liveID == target.id else { return }
                step(to: target.id, direction: direction)
            }
    }

    private func step(to id: Int, direction: ActivityContinuationDirection) {
        guard isActive, isCurrent() else { return }
        transitionTarget = (id, direction)
        inspect(id)
    }
}
