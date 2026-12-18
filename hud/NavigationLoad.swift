import AppKit

/// Keep a slow page legible without flashing a spinner on a quick load.
/// Explainer and Code preview each install one above their own web view.
final class NavigationLoad {
    private let stack = NSStackView()
    private let spinner = NSProgressIndicator()
    private let label = NSTextField(wrappingLabelWithString: "")
    private var delay: DispatchWorkItem?

    /// Place the hint in the page area. The header stays available throughout.
    func install(over page: NSView) {
        guard let root = page.superview else { return }
        spinner.style = .spinning
        spinner.controlSize = .small
        label.font = .systemFont(ofSize: 13)
        label.textColor = .secondaryLabelColor
        label.alignment = .center
        stack.orientation = .horizontal
        stack.addArrangedSubview(spinner)
        stack.addArrangedSubview(label)
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.isHidden = true
        root.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: page.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: page.centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualTo: page.widthAnchor, constant: -20),
        ])
    }

    /// Schedule only once per request, including a Code preview waiting for its shown receipt.
    func start() {
        end()
        let item = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.label.stringValue = NavigationRule.loading
            self.spinner.isHidden = false
            self.spinner.startAnimation(nil)
            self.stack.isHidden = false
        }
        delay = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: item)
    }

    /// Cancel both a future indicator and one already visible. Keep a failure until dismissed.
    func end(failure: String? = nil) {
        delay?.cancel()
        delay = nil
        spinner.stopAnimation(nil)
        spinner.isHidden = true
        stack.isHidden = failure == nil
        label.stringValue = failure ?? ""
    }
}
