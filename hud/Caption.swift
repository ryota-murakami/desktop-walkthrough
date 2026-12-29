// A demonstration's one-line explanation beside the element about to receive the action.
import AppKit

let captionPath = "\(bridgeDir)/caption.json"
let captionShownPath = "\(bridgeDir)/caption-shown"

/// A text-only panel that follows dw say --near without taking input from the target app.
/// HUD.confirmDemonstration updates it only while the demonstration's controls are on screen.
final class Caption {
    let panel = ReadingPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    let label = NSTextField(wrappingLabelWithString: "")
    private var displayed: String?
    /// Writes the sentence out while the setting is on.
    private(set) lazy var writer = LabelWriter(label)

    init() {
        panel.level = .statusBar
        panel.collectionBehavior = stageCollectionBehavior
        panel.ignoresMouseEvents = true
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        let root = NSView()
        root.wantsLayer = true
        root.layer?.cornerRadius = surfaceCornerRadius
        panel.contentView = root
        root.uiTerm = .caption
        label.font = NSFont.systemFont(ofSize: 15, weight: .semibold)
        label.textColor = .labelColor
        label.lineBreakMode = .byCharWrapping
        label.maximumNumberOfLines = 0
        root.addSubview(label)
    }

    /// Drop the previous receipt with the Caption on Stop, a handoff or plain dw say.
    func hide() {
        guard displayed != nil || panel.isVisible else { return }
        writer.stop()
        panel.orderOut(nil)
        displayed = nil
        try? FileManager.default.removeItem(atPath: captionShownPath)
    }

    /// Show a new target on its display. Acknowledge only after ordering the full sentence in.
    func refresh(_ hud: HUD, demonstration: String) {
        guard let data = FileManager.default.contents(atPath: captionPath),
              let request = try? JSONDecoder().decode(CaptionRequest.self, from: data),
              request.demonstration == demonstration.trimmingCharacters(in: .newlines),
              !request.text.isEmpty, !request.id.isEmpty else { hide(); return }
        guard displayed != request.id else { return }
        writer.stop()
        guard let screen = NSScreen.main, let target = request.target(primaryHeight: screen.frame.height),
              screen.frame.contains(NSPoint(x: target.midX, y: target.midY))
        else { hide(); return }

        let visible = hud.usableFrame(of: screen)
        label.stringValue = request.text
        // A wrapping label's intrinsic width can leave a final kana alone on a second line.
        // Measure the unwrapped sentence with its actual font and allow for the text cell's insets.
        guard let font = label.font, let cell = label.cell else { hide(); return }
        let line = (request.text as NSString).size(withAttributes: [.font: font])
        let width = min(420, visible.width - 44, ceil(line.width) + 12)
        guard width > 0 else { hide(); return }
        let bounds = NSRect(x: 0, y: 0, width: width, height: 1000)
        let height = ceil(cell.cellSize(forBounds: bounds).height)
        let size = NSSize(width: width + 28, height: height + 20)
        guard let frame = CaptionRequest.frame(for: size, beside: target, in: visible) else { hide(); return }
        panel.setFrame(frame, display: false)
        label.frame = NSRect(x: 14, y: 10, width: width, height: height)
        panel.orderFrontOnActiveSpace()
        panel.displayIfNeeded()
        guard panel.isVisible, panel.isOnActiveSpace else { hide(); return }
        displayed = request.id
        // The click comes after the receipt, so the sentence has to be there whole by then
        if settings.isOn(WritingRule.setting) {
            writer.write(request.text) { [weak self] in self?.confirm(request) }
        } else {
            confirm(request)
        }
    }

    /// Tell `dw say --near` that the whole sentence is on screen.
    private func confirm(_ request: CaptionRequest) {
        do {
            try request.id.write(toFile: captionShownPath, atomically: true, encoding: .utf8)
        } catch {
            // A failed acknowledgment leaves the CLI waiting. Retry the same request next tick.
            hide()
        }
    }
}
