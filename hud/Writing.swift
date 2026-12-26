// Writes the sentence of a Caption or a Prompt card out, one character at a time (issue 324).
import AppKit

/// The clock of a text that is written out, in seconds. The acting check sets it.
var writingClock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }

/// Writes a label's text out while the label has its final size from the start.
///
/// Why it exists: with the setting on, the words of a Caption and of a reading card come in like those of a page. The rest
/// of the text is in the label already, without colour, so nothing around it moves. Owned by {@link Caption} and by the
/// {@link HUD} for its Prompt card.
final class LabelWriter {
    private let label: NSTextField
    /// The label's own look: an attributed text writes over both.
    private let font: NSFont
    private let colour: NSColor
    private var text = ""
    private var began: TimeInterval = 0
    private var timer: Timer?
    private var whenWritten: (() -> Void)?

    /// @param label - A label that has its font and its colour already.
    init(_ label: NSTextField) {
        self.label = label
        font = label.font ?? .systemFont(ofSize: NSFont.systemFontSize)
        colour = label.textColor ?? .labelColor
    }

    // The run loop keeps a timer that nobody ends
    deinit { timer?.invalidate() }

    var isWriting: Bool { timer != nil }

    /// Put a text into the label and write it out.
    ///
    /// @param text - The whole text. The caller has laid the label out for it.
    /// @param whenWritten - Called once, when the last character is there. Not called when {@link stop} came first.
    func write(_ text: String, whenWritten: (() -> Void)? = nil) {
        stop()
        self.text = text
        self.whenWritten = whenWritten
        began = writingClock()
        let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.step() }
        self.timer = timer
        // Also while the user holds a slider or a menu is open
        RunLoop.main.add(timer, forMode: .common)
        step()
    }

    /// Show the text up to where the clock is. Called by the timer; the acting check calls it after it has set the clock.
    func step() {
        guard isWriting else { return }
        guard let rest = WritingRule.unwritten(in: text, after: writingClock() - began) else {
            let done = whenWritten
            finish()
            done?()
            return
        }
        // The label's own look, so that the text breaks where the whole text will
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = label.lineBreakMode
        paragraph.alignment = label.alignment
        let shown = NSMutableAttributedString(string: text, attributes: [.font: font, .foregroundColor: colour, .paragraphStyle: paragraph])
        shown.addAttribute(.foregroundColor, value: NSColor.clear, range: rest)
        label.attributedStringValue = shown
    }

    /// Show the whole text at once.
    func finish() {
        guard isWriting else { return }
        stop()
        label.stringValue = text
    }

    /// Write no further: another text comes, or its panel goes. What the label shows next has its own look again.
    func stop() {
        guard isWriting else { return }
        timer?.invalidate()
        timer = nil
        whenWritten = nil
        label.font = font
        label.textColor = colour
    }
}
