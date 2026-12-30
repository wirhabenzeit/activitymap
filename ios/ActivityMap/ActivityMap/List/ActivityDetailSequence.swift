import Foundation

/// Both browsing hosts use their visible order and stop at its boundaries.
struct ActivityDetailSequence {
    let ids: [Int]
    let currentID: Int
    private var index: Int? { ids.firstIndex(of: currentID) }
    var previousID: Int? {
        guard let index, index > 0 else { return nil }
        return ids[index - 1]
    }
    var nextID: Int? {
        guard let index, index + 1 < ids.count else { return nil }
        return ids[index + 1]
    }
    var position: String? {
        guard ids.count > 1, let index else { return nil }
        return String(localized: AppMessages.activityPosition(index + 1, ids.count))
    }
}
