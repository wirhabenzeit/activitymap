import SwiftUI
import UIKit

/// Up and Down on a hardware keyboard. SwiftUI shortcuts for bare arrow keys
/// compete with the system's focus and scroll handling and lose presses, so
/// this view holds the keyboard while no text is being edited.
struct ActivityStepKeys: UIViewRepresentable {
    let activityID: Int
    let previous: () -> Void
    let next: () -> Void

    func makeUIView(context: Context) -> KeyView { KeyView() }

    func updateUIView(_ view: KeyView, context: Context) {
        view.goPrevious = previous
        view.goNext = next
        if view.activityID != activityID {
            view.activityID = activityID
            view.claimKeyboard()
        }
    }

    final class KeyView: UIView {
        var activityID: Int?
        var goPrevious: () -> Void = {}
        var goNext: () -> Void = {}

        override init(frame: CGRect) {
            super.init(frame: frame)
            isUserInteractionEnabled = false
            // Take the keys back once a search or filter field is done.
            for name in [UITextField.textDidEndEditingNotification, UITextView.textDidEndEditingNotification] {
                NotificationCenter.default.addObserver(self, selector: #selector(claimKeyboard), name: name, object: nil)
            }
        }
        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override var canBecomeFirstResponder: Bool { true }
        override var keyCommands: [UIKeyCommand]? {
            [UIKeyCommand(title: String(localized: AppMessages.actionPreviousActivity()),
                          action: #selector(stepBack), input: UIKeyCommand.inputUpArrow),
             UIKeyCommand(title: String(localized: AppMessages.actionNextActivity()),
                          action: #selector(stepForward), input: UIKeyCommand.inputDownArrow)].map {
                $0.wantsPriorityOverSystemBehavior = true
                return $0
            }
        }

        @objc private func stepBack() { goPrevious() }
        @objc private func stepForward() { goNext() }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            claimKeyboard()
        }

        @objc func claimKeyboard() {
            // After the current update, when a field has finished resigning.
            Task { @MainActor [weak self] in
                guard let self, let window, !isFirstResponder, !Self.isEditingText(in: window) else { return }
                becomeFirstResponder()
            }
        }

        private static func isEditingText(in view: UIView) -> Bool {
            if view.isFirstResponder { return view is any UITextInput }
            return view.subviews.contains { isEditingText(in: $0) }
        }
    }
}
