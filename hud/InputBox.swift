// The Mirror's Input box (issue 98): a native multi-line text box at the foot of the Mirror, in the HUD's own
// process, with the row of its hint and its send button, the grip that sets its height, and the Draft kept on
// disk. What a key does, which hint shows, how many lines the box has and when the Draft is written are the
// rules of InputBoxRules.swift; this file is their AppKit side. Built by HUD.buildMirror (Mirror.swift).
import AppKit
import Carbon.HIToolbox

/// The Draft of the Input box: the text the user has typed and not sent, kept across a restart of the HUD
/// (0600, UTF-8). Only the user's own editing and sending change it; `dw` never touches it.
let mirrorDraftPath = "\(stateDir)/mirror-draft.txt"
/// The least number of lines the user gave the Input box with its grip (3 to 12); absent while the box
/// follows its text alone.
let mirrorInputHeightPath = "\(stateDir)/mirror-input-height"

/// The text view of the Input box.
///
/// Why it exists: Return, Esc, Up and Down mean something else in the Input box than in a plain text view,
/// and what they mean depends on whether the input method was composing when the key went down. This view
/// asks its box for those keys and leaves every other key to `NSTextView`. Created and owned by {@link InputBox}.
final class InputTextView: NSTextView {
    /// The box that decides about the keys.
    weak var box: (any InputTextOwner)?
    /// What an empty box says.
    var placeholder = ""
    /// The key now handled, nil between two keys.
    private var keyEvent: NSEvent?
    /// True while the key now handled went down with a composition open.
    private var composingAtKeyDown = false

    /// Plain text and nothing that changes it on its own: no quotes, dashes, corrections or predictions. The same for the
    /// Input box and the Question field.
    static func makePlain(_ textView: InputTextView) {
        textView.isRichText = false
        textView.importsGraphics = false
        textView.allowsUndo = true
        textView.usesFontPanel = false
        textView.usesFindBar = false
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.isAutomaticTextReplacementEnabled = false
        textView.isAutomaticSpellingCorrectionEnabled = false
        textView.isAutomaticLinkDetectionEnabled = false
        textView.isAutomaticDataDetectionEnabled = false
        textView.isAutomaticTextCompletionEnabled = false
        textView.isContinuousSpellCheckingEnabled = false
        textView.isGrammarCheckingEnabled = false
        textView.smartInsertDeleteEnabled = false
        textView.inlinePredictionType = .no
    }

    /// A click puts the caret where it lands, also while another app is in front and the Mirror is not key.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func becomeFirstResponder() -> Bool {
        let accepted = super.becomeFirstResponder()
        if accepted { box?.keyboardChanged(isFirstResponder: true) }
        return accepted
    }

    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { box?.keyboardChanged(isFirstResponder: false) }
        return resigned
    }

    /// Note what the box must know about the key before the input method gets it: an input method that
    /// confirms a conversion and then hands the same Return on leaves no composition behind to ask about.
    override func keyDown(with event: NSEvent) {
        box?.beginInput(isEscape: event.keyCode == UInt16(kVK_Escape))
        if event.keyCode == UInt16(kVK_Tab), event.modifierFlags.contains(.shift),
           !hasMarkedText(), box?.focusAnswers() == true { return }
        composingAtKeyDown = hasMarkedText()
        keyEvent = event
        super.keyDown(with: event)
        keyEvent = nil
        composingAtKeyDown = false
    }

    /// A click in the box ends the wait for the second Esc.
    override func mouseDown(with event: NSEvent) {
        box?.beginInput(isEscape: false)
        super.mouseDown(with: event)
    }

    /// A key equivalent (Command-A, Command-C) is a key too: it ends the wait for the second Esc. Such a key
    /// goes to the menu and never comes through {@link keyDown}, so Esc, Command-A, Esc cleared the Draft.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard window?.firstResponder === self else { return super.performKeyEquivalent(with: event) }
        box?.beginInput(isEscape: event.keyCode == UInt16(kVK_Escape))
        // Command+Return asks beside the work. A Return that confirms a conversion is the input method's
        if event.type == .keyDown, [UInt16(kVK_Return), UInt16(kVK_ANSI_KeypadEnter)].contains(event.keyCode), !event.isARepeat, !hasMarkedText(),
           event.modifierFlags.intersection([.command, .shift, .option, .control]) == .command, box?.sendAside() == true { return true }
        return super.performKeyEquivalent(with: event)
    }

    /// Let AppKit enable Paste for screenshots and Finder files in this plain text view.
    override var readablePasteboardTypes: [NSPasteboard.PasteboardType] {
        // A file can include its display name and a text selection can include a picture preview.
        [.fileURL, .string] + InputAttachments.pictureTypes + super.readablePasteboardTypes.filter { $0 != .string }
    }

    /// AppKit supplies the insertion point and reads a dropped file through readSelection.
    override var acceptableDragTypes: [NSPasteboard.PasteboardType] { [.fileURL] + super.acceptableDragTypes }

    /// Keep the usual text editing path for a paste or drop. All paths form one step of undo.
    override func readSelection(from board: NSPasteboard, type: NSPasteboard.PasteboardType) -> Bool {
        guard let box, box.takesAttachments, type == .fileURL || InputAttachments.pictureTypes.contains(type) else {
            return super.readSelection(from: board, type: type)
        }
        do {
            let text = try InputAttachments.text(from: board, type: type)
            let selection = selectedRange()
            let edit = AttachmentRule.insertion(text, replacing: selection, in: string)
            breakUndoCoalescing()
            insertText(edit, replacementRange: selection)
            breakUndoCoalescing()
            box.didReadAttachment(nil)
            return true
        } catch {
            // Consume the paste even on failure. Returning false asks AppKit to try the same
            // picture again as TIFF, bypassing the PNG limit and clearing the failure hint.
            box.didReadAttachment(error as? AttachmentRule.Failure ?? .notSaved)
            return true
        }
    }

    /// Tell the box when text went in and no composition is left open: that text is settled.
    ///
    /// Why it exists: the Draft file holds the text as it was the last time it was settled. The box looks at
    /// its text a moment after each edit, and the Japanese input method confirms one phrase and opens the next
    /// in the same key: by that look a composition is open again, and the confirmed phrase was never seen
    /// settled, so a sentence stayed off the file until its end ({@link DraftSaveRule.committed}). Here the
    /// confirmed text is seen at once. Called for every text that goes in: by the input method through
    /// `NSTextInputClient` (a letter, a confirmed phrase), by a dictation tool, and by the box's own line break.
    override func insertText(_ string: Any, replacementRange: NSRange) {
        super.insertText(string, replacementRange: replacementRange)
        if !hasMarkedText() { box?.textSettled() }
    }

    /// A composition confirmed as it stands (the input method unmarks its text): settled as well, for the same
    /// reason as {@link insertText}.
    override func unmarkText() {
        super.unmarkText()
        box?.textSettled()
    }

    /// The commands of Return, Esc, Up and Down go to the box; the rest is the text view's own.
    override func doCommand(by selector: Selector) {
        guard let box, let key = inputKey(for: selector) else {
            super.doCommand(by: selector)
            return
        }
        if !box.press(key, composing: composingAtKeyDown || hasMarkedText()) { super.doCommand(by: selector) }
    }

    /// The key a command stands for, nil for a command the box has no say in.
    ///
    /// @param selector - The command the key bindings made of the key.
    private func inputKey(for selector: Selector) -> InputKey? {
        let flags = keyEvent?.modifierFlags.intersection(.deviceIndependentFlagsMask) ?? []
        switch selector {
        case #selector(NSResponder.insertNewline(_:)):
            // Return itself, or Enter of the keypad: nothing else sends. A new line asked for without that key (a
            // dictation tool, accessibility) is a line break, as with Shift
            guard let keyEvent, keyEvent.keyCode == UInt16(kVK_Return) || keyEvent.keyCode == UInt16(kVK_ANSI_KeypadEnter) else {
                return .enter(shift: true, option: false)
            }
            return .enter(shift: flags.contains(.shift), option: flags.contains(.option), isRepeat: keyEvent.isARepeat)
        case #selector(NSResponder.insertLineBreak(_:)):
            // Control+Return: a line break, like Shift+Return
            return .enter(shift: true, option: false)
        case #selector(NSResponder.insertNewlineIgnoringFieldEditor(_:)):
            // Option+Return
            return .enter(shift: false, option: true)
        case #selector(NSResponder.cancelOperation(_:)):
            return .escape(isRepeat: keyEvent?.isARepeat ?? false)
        case #selector(NSResponder.complete(_:)):
            // A text view's Esc may come as "complete": only the Esc key itself is the box's
            guard let keyEvent, keyEvent.keyCode == UInt16(kVK_Escape), !flags.contains(.option) else { return nil }
            return .escape(isRepeat: keyEvent.isARepeat)
        case #selector(NSResponder.moveUp(_:)), #selector(NSResponder.moveDown(_:)):
            let isUp = selector == #selector(NSResponder.moveUp(_:))
            // The arrow keys alone: Control+P and Control+N move the caret as everywhere
            if let keyEvent {
                guard keyEvent.keyCode == UInt16(isUp ? kVK_UpArrow : kVK_DownArrow),
                      flags.isDisjoint(with: [.shift, .control, .option, .command]) else { return nil }
            }
            return isUp ? .up : .down
        default:
            return nil
        }
    }

    /// The placeholder, drawn where the first line will be.
    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        guard string.isEmpty, !hasMarkedText(), !placeholder.isEmpty else { return }
        var attributes = typingAttributes
        attributes[.foregroundColor] = NSColor.placeholderTextColor
        let origin = textContainerOrigin
        let padding = textContainer?.lineFragmentPadding ?? 0
        let room = NSRect(x: origin.x + padding, y: origin.y, width: max(0, bounds.width - 2 * (origin.x + padding)),
                          height: max(0, bounds.height - origin.y))
        (placeholder as NSString).draw(with: room, options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: attributes)
    }
}

/// The opaque ground of the Input box, with its border.
///
/// Why it exists: the box is the one opaque surface of the Mirror, and its border says whether typing goes
/// there. Both are the layer's own, so a change of the border never moves the text. The 6 pt between the border
/// and the text, above and below, are the surface's too: the text scrolls in whole lines between them, and a
/// press on them goes to the text. It also shows the I-beam over the text while the Mirror is not the key window,
/// which is most of the time: a text view's own cursor rects only work in the key window of the active app
/// ({@link HoverCursorView}), and without the I-beam nothing said that a press there starts typing. Owned by
/// {@link InputBox}.
final class InputSurface: HoverCursorView {
    /// True while the box has the keyboard: the border is 2 pt in the HUD's accent.
    var hasKeyboard = false { didSet { if oldValue != hasKeyboard { needsDisplay = true } } }
    /// The text view inside: a press on the padding around it is a press on the text.
    weak var textView: InputTextView?

    override var wantsUpdateLayer: Bool { true }

    /// The first press counts, also while the Mirror is not the key window.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    /// True for a point of the surface that belongs to the text: everything above the row of the hint and the
    /// send button.
    ///
    /// @param point - A point in the surface's own coordinates.
    func isOverText(_ point: NSPoint) -> Bool {
        point.y > CGFloat(InputBoxRule.hintRowHeight + InputBoxRule.border / 2)
    }

    /// True for a point where a press starts typing: over the text and its padding, but not over a scroller
    /// that shows beside the text.
    ///
    /// @param point - A point in the surface's own coordinates.
    func takesText(at point: NSPoint) -> Bool {
        guard isOverText(point), bounds.contains(point) else { return false }
        // A scroller that has its own strip beside the text (the system's "Always" style) keeps the arrow
        if let scroll = textView?.enclosingScrollView, scroll.scrollerStyle == .legacy,
           let scroller = scroll.verticalScroller, !scroller.isHidden, scroller.convert(scroller.bounds, to: self).contains(point) {
            return false
        }
        return true
    }

    /// The I-beam where a press starts typing, the arrow over the hint and the send button. Asked by the
    /// tracking area of {@link HoverCursorView}, which is active in every window state.
    override func cursor(at point: NSPoint) -> NSCursor { takesText(at: point) ? .iBeam : .arrow }

    /// The same shapes for AppKit's own cursor rects, which rule while the Mirror is the key window: the
    /// padding then shows the I-beam as the text does, and the two never disagree.
    override func resetCursorRects() {
        let text = NSRect(x: 0, y: CGFloat(InputBoxRule.hintRowHeight + InputBoxRule.border / 2), width: bounds.width,
                          height: max(0, bounds.height - CGFloat(InputBoxRule.hintRowHeight + InputBoxRule.border / 2)))
        var width = text.width
        if let scroll = textView?.enclosingScrollView, scroll.scrollerStyle == .legacy, let scroller = scroll.verticalScroller, !scroller.isHidden {
            width = max(0, scroller.convert(scroller.bounds, to: self).minX)
        }
        addCursorRect(NSRect(x: text.minX, y: text.minY, width: width, height: text.height), cursor: .iBeam)
    }

    /// A press on the padding above or below the text gives the box the keyboard and puts the caret at the
    /// nearest place on a line in view, as a press on the text does. The surface sets the caret itself: the text
    /// view's own tracking would take the release, which lies off the text, as the end of a drag, and select
    /// into a line that left the box.
    override func mouseDown(with event: NSEvent) {
        guard let textView, isOverText(convert(event.locationInWindow, from: nil)) else { return super.mouseDown(with: event) }
        textView.box?.beginInput(isEscape: false)
        window?.makeFirstResponder(textView)
        let visible = textView.visibleRect
        let point = textView.convert(event.locationInWindow, from: nil)
        let nearest = NSPoint(x: min(max(point.x, visible.minX + 1), visible.maxX - 1), y: min(max(point.y, visible.minY + 1), visible.maxY - 1))
        textView.setSelectedRange(NSRange(location: textView.characterIndexForInsertion(at: nearest), length: 0))
    }

    /// Colours are read here, where AppKit has set the view's appearance.
    override func updateLayer() {
        guard let layer else { return }
        layer.cornerRadius = 8
        layer.masksToBounds = true
        layer.backgroundColor = NSColor.textBackgroundColor.cgColor
        if hasKeyboard {
            layer.borderWidth = 2
            layer.borderColor = accent.cgColor
        } else {
            layer.borderWidth = 1
            layer.borderColor = NSColor.separatorColor.cgColor
        }
    }
}

/// The send button of the Input box: the one filled control at the Mirror's foot.
///
/// Why it exists: the box's bottom row is 24 pt at every zoom and on every system the HUD runs on, and a
/// system bezel has a height of its own that differs between them. The button draws its face itself, so it is
/// whole in that row whatever its title's size. Owned by {@link InputBox}.
final class SendButton: NSButton {
    /// The first click sends, also while the Mirror is not the key window.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    /// The title's look: white on the accent, and the secondary label colour on the muted face of a button
    /// that is off (the tertiary one had 1.9 : 1 against it: the words that name the key were hard to read in
    /// an empty box).
    private var titleAttributes: [NSAttributedString.Key: Any] {
        [.font: font ?? NSFont.systemFont(ofSize: 12, weight: .semibold),
         .foregroundColor: isEnabled ? NSColor.white : NSColor.secondaryLabelColor]
    }

    /// As wide as the title needs, 56 pt at least, and as high as the row.
    override var intrinsicContentSize: NSSize {
        let size = (title as NSString).size(withAttributes: titleAttributes)
        return NSSize(width: max(56, ceil(size.width) + 20), height: CGFloat(InputBoxRule.hintRowHeight))
    }

    override func draw(_ dirtyRect: NSRect) {
        // The face is 2 pt lower than the row above and below it
        let face = bounds.insetBy(dx: 0, dy: 2)
        let fill: NSColor
        if !isEnabled {
            fill = .quaternaryLabelColor
        } else if isHighlighted {
            fill = accent.blended(withFraction: 0.25, of: .black) ?? accent
        } else {
            fill = accent
        }
        fill.setFill()
        NSBezierPath(roundedRect: face, xRadius: 6, yRadius: 6).fill()
        let size = (title as NSString).size(withAttributes: titleAttributes)
        (title as NSString).draw(at: NSPoint(x: face.midX - size.width / 2, y: face.midY - size.height / 2), withAttributes: titleAttributes)
    }
}

/// The grip over the Input box: a drag makes the box taller or lower, a double click gives the height back
/// to the text.
///
/// Why it exists: the handles of the HUD's panels (`EdgeResizeHandle`) move a window's frame, and this one
/// sizes a box inside the Mirror. It shows a pill so that it is found, and it is a slider to VoiceOver.
/// Owned by {@link InputBox}.
final class InputBoxHeightGrip: HoverCursorView {
    /// The lines the box shows now.
    var linesShown: () -> Int = { InputBoxRule.leastLines }
    /// The least number of lines the user chose, 3 while there is no choice: what the slider says and steps from.
    var linesChosen: () -> Int = { InputBoxRule.leastLines }
    /// The height of one line, in points.
    var lineHeight: () -> CGFloat = { 20 }
    /// The least number of lines a drag asks for (it may lie outside 3 to 12: the box holds it).
    var onDrag: ((Int) -> Void)?
    /// A double click: the height follows the text again.
    var onReset: (() -> Void)?
    private var startY: CGFloat = 0
    private var startLines = 0
    private var isHovered = false { didSet { if oldValue != isHovered { needsDisplay = true } } }

    override var hoverCursor: NSCursor { .resizeUpDown }

    /// The first click starts the drag: the Mirror is often not the key window.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseEntered(with event: NSEvent) {
        super.mouseEntered(with: event)
        isHovered = true
    }

    override func mouseExited(with event: NSEvent) {
        super.mouseExited(with: event)
        isHovered = false
    }

    override func mouseDown(with event: NSEvent) {
        // A double click gives the height back to the text
        if event.clickCount == 2 {
            onReset?()
            return
        }
        startY = NSEvent.mouseLocation.y
        startLines = linesShown()
    }

    override func mouseDragged(with event: NSEvent) {
        hoverCursor.set()
        // A Mirror so low that the box shows fewer than its three lines leaves the grip nothing to do: a drag
        // there would only overwrite the user's choice with 3
        guard startLines >= InputBoxRule.leastLines else { return }
        // Upward is taller: the box is fixed to the Mirror's lower edge
        let moved = NSEvent.mouseLocation.y - startY
        onDrag?(startLines + Int((moved / max(1, lineHeight())).rounded()))
    }

    override func draw(_ dirtyRect: NSRect) {
        let pill = NSRect(x: bounds.midX - 14, y: bounds.midY - 1.5, width: 28, height: 3)
        (isHovered ? NSColor.secondaryLabelColor : NSColor.tertiaryLabelColor).setFill()
        NSBezierPath(roundedRect: pill, xRadius: 1.5, yRadius: 1.5).fill()
    }

    // MARK: a slider to VoiceOver

    // The slider's value is the user's choice (3 to 12), not the lines the box shows: in a low Mirror the box
    // shows fewer than 3, which is under the slider's least value, and a step from there never arrived anywhere
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .slider }
    override func accessibilityLabel() -> String? { "Input box の高さ" }
    override func accessibilityValue() -> Any? { linesChosen() }
    override func accessibilityValueDescription() -> String? { "最小 \(linesChosen()) 行、表示 \(linesShown()) 行" }
    override func accessibilityMinValue() -> Any? { InputBoxRule.leastLines }
    override func accessibilityMaxValue() -> Any? { InputBoxRule.mostLines }

    override func accessibilityPerformIncrement() -> Bool {
        onDrag?(linesChosen() + 1)
        return true
    }

    override func accessibilityPerformDecrement() -> Bool {
        onDrag?(linesChosen() - 1)
        return true
    }
}

/// The Mirror's Input box.
///
/// Why it exists: the box was a `<textarea>` in the Mirror's page, and each key had to cross into the page's
/// process and wait for its frame; on a busy Mac that took seconds, and text was lost (issue 98). Here the
/// text view is the HUD's own, so a key shows as fast as the HUD's main thread takes it, and the text is the
/// HUD's to keep: it is written to disk and is there again after a restart. The box is shown in both modes of
/// the Mirror (the page and the older feed).
///
/// Created by {@link HUD} as `inputBox`; {@link HUD.buildMirror} wires its closures and calls {@link build}.
/// The HUD tells it when the Mirror's key state, height, zoom or the display options change.
final class InputBox: NSView, NSTextViewDelegate, InputTextOwner {
    let textView: InputTextView
    let scrollView = NSScrollView()
    let surface = InputSurface()
    let heightGrip = InputBoxHeightGrip()
    let keyHintsLabel = NSTextField(labelWithString: "")
    let sendButton = SendButton(title: "送信 ⏎", target: nil, action: nil)
    /// The text view does not keep its storage: the box does.
    private let storage: NSTextStorage
    /// Undo of the box's own, emptied when a Prompt was sent.
    private let undo = UndoManager()
    /// The keys, the hints and the history ({@link InputBoxRule}).
    private(set) var rule = InputBoxRule()
    private var heightConstraint: NSLayoutConstraint!

    // MARK: what the HUD gives the box

    /// Hand a Prompt to the Bridge; false when it could not be written (`HUD.submitPrompt`).
    var onSend: (String) -> Bool = { _ in false }
    /// Stop the running turn (`HUD.requestStop`).
    var onInterrupt: () -> Void = {}
    var onFocusAnswers: () -> Bool = { false }
    /// Hand a text to a copy of the conversation (`HUD.askAside`); false when it could not be written.
    var onAskAside: (String) -> Bool = { _ in false }
    /// Only the latest Shift+Tab may transfer focus when WebKit answers.
    var pendingAnswerFocus: UUID?
    /// Give the keyboard back to the app the user came from (`HUD.returnMirrorFocus`).
    var onRelease: () -> Void = {}
    /// The text view took or lost the place of first responder.
    var onKeyboardChange: (Bool) -> Void = { _ in }
    /// The box went from empty to holding text or back.
    var onDraftChange: () -> Void = {}
    /// True while a turn runs (`HUD.modBusy`).
    var isBusy: () -> Bool = { false }
    /// The HUD's clock, in seconds (`HUD.actingClock`).
    var clock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    /// The Mirror's zoom (`mirror.zoom`).
    var zoom: () -> CGFloat = { 1 }
    /// True while the Mirror is the key window (`HUD.mirrorIsKey`).
    var windowIsKey: () -> Bool = { false }
    /// True when this HUD may keep the Draft on disk: it holds the lock of its state folder, so no other HUD
    /// writes there ({@link holdsStateFolder}). The acting check sets it to see a box without the lock.
    var keepsDraftOnDisk: () -> Bool = { holdsStateFolder }
    /// The Mirror's height, in points.
    var mirrorHeight: () -> CGFloat = { 0 }
    /// Say a line to VoiceOver (`HUD.announce`).
    var announce: (String) -> Void = { _ in }
    /// Called around a change of the box's height with the change itself, so that the Mirror can keep the
    /// conversation's place.
    var aroundHeightChange: (_ apply: () -> Void) -> Void = { $0() }

    // MARK: state

    /// The height of one line of the box's font, in points.
    private(set) var lineHeight: CGFloat = 21
    /// The lines the box shows now.
    private(set) var shownLines = InputBoxRule.leastLines
    /// The least number of lines the user chose with the grip, nil for none.
    private(set) var userLeastLines: Int?
    /// The hint that shows.
    private(set) var shownHint: InputHint?
    /// True while the text view is the Mirror's first responder.
    private(set) var hasFirstResponder = false
    /// The text the rule was last told of.
    private var syncedText = ""
    /// A retry can clear only the text restored for the failed line at this inbox offset.
    private var restoredFailureEnd: Int?
    /// The text as it was the last time it was settled ({@link DraftSaveRule.committed}): what the Draft file is
    /// to hold.
    private var committedText = ""
    /// What the Draft file holds; empty when there is none of the box's own.
    private var savedText = ""
    /// False after a write or a removal that failed: something else is at the Draft's path, so what the file holds
    /// is not known, and no text counts as on file until a write goes through.
    private var savedTextIsKnown = true
    /// When the committed text last changed, and when it first changed since the last write; nil when it is on file.
    private var lastCommittedChange: TimeInterval?
    private var firstUnsavedChange: TimeInterval?
    /// True while the whole text carries the mark of the first Esc.
    private var escMarkShown = false
    /// True while a look at the text after an edit is owed. Read by the acting check, which waits for that look
    /// before it reads the box (a fixed wait was over before the look when the run loop had other work first).
    private(set) var syncPending = false
    /// Where the caret goes once the edit now under way is over: set by a clear's own step of undo as it brings
    /// the cleared text back ({@link rememberCaret}), used and forgotten by the look after that edit.
    private var caretAfterUndo: NSRange?
    /// True when the edit now looked at was an undo.
    private var editWasUndo = false
    /// What the hint row was last told about a plain Return: true while it would break the line.
    private var returnBreaksLine = false
    /// The one timer of the box, set to the moment its hint or its Draft next needs a look.
    private var timer: Timer?
    private var lastWidth: CGFloat = 0
    private var editingObserver: NSObjectProtocol?

    /// The box's text, with what the input method still composes.
    var text: String { textView.string }

    init() {
        // An explicit TextKit 1 stack: the lines are counted from the layout manager's used rectangle, and the
        // mark of the first Esc is a temporary attribute of the layout manager
        let storage = NSTextStorage()
        let layoutManager = NSLayoutManager()
        storage.addLayoutManager(layoutManager)
        let container = NSTextContainer(size: NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        container.lineFragmentPadding = 0
        layoutManager.addTextContainer(container)
        self.storage = storage
        textView = InputTextView(frame: .zero, textContainer: container)
        super.init(frame: .zero)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    deinit {
        timer?.invalidate()
        if let editingObserver { NotificationCenter.default.removeObserver(editingObserver) }
    }

    /// Build the views. Called once by {@link HUD.buildMirror}, after it set the closures above.
    func build() {
        textView.box = self
        textView.delegate = self
        textView.placeholder = "エージェントへのメッセージ"
        // Pictures and files go in as paths. All edits stay plain text.
        InputTextView.makePlain(textView)
        textView.drawsBackground = false
        textView.textColor = .textColor
        textView.insertionPointColor = accent
        // No inset above and below: the 6 pt there lie outside the scroll view, so the text scrolls in whole
        // lines and a line that left the box leaves no strip of itself under the border
        textView.textContainerInset = NSSize(width: 8, height: 0)
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        textView.setAccessibilityLabel("Input box")

        scrollView.documentView = textView
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        scrollView.drawsBackground = false
        scrollView.borderType = .noBorder
        // The box's own border says where typing goes: no focus ring besides
        scrollView.focusRingType = .none
        textView.focusRingType = .none

        surface.wantsLayer = true
        surface.textView = textView

        keyHintsLabel.lineBreakMode = .byTruncatingTail
        keyHintsLabel.maximumNumberOfLines = 1
        keyHintsLabel.helpText = "⏎ 送信 · ⌘⏎ Side question · ⇧⏎ / ⌥⏎ / \\⏎ 改行 · Esc 2 回で消去 · 空のとき ↑↓ で履歴"
        // The text view carries the hint as its help: VoiceOver does not meet the row a second time
        keyHintsLabel.setAccessibilityElement(false)
        keyHintsLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        keyHintsLabel.setContentHuggingPriority(.defaultLow, for: .horizontal)

        sendButton.isBordered = false
        sendButton.target = self
        sendButton.action = #selector(sendTapped)
        sendButton.helpText = "作業中でも送れます。次の手順の合間に届きます"
        sendButton.setAccessibilityLabel("送信")
        sendButton.setContentCompressionResistancePriority(.required, for: .horizontal)
        sendButton.setContentHuggingPriority(.required, for: .horizontal)

        heightGrip.helpText = "ドラッグで高さを変更・ダブルクリックで自動調整"
        heightGrip.linesShown = { [unowned self] in self.shownLines }
        heightGrip.linesChosen = { [unowned self] in self.userLeastLines ?? InputBoxRule.leastLines }
        heightGrip.lineHeight = { [unowned self] in self.lineHeight }
        heightGrip.onDrag = { [unowned self] lines in self.setUserLeast(lines) }
        heightGrip.onReset = { [unowned self] in self.setUserLeast(nil) }

        // VoiceOver meets the views in the order they were added: the text, the button, the grip
        for (part, term) in [(heightGrip, .heightGrip), (keyHintsLabel, .keyHints), (sendButton, .sendButton)] as [(NSView, UITerm)] { part.uiTerm = term }
        for view in [surface, heightGrip] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        for view in [scrollView, keyHintsLabel, sendButton] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            surface.addSubview(view)
        }
        heightConstraint = heightAnchor.constraint(equalToConstant: CGFloat(InputBoxRule.height(lines: shownLines, lineHeight: Double(lineHeight))))
        // The room between the border and the text, above and below
        let padding = CGFloat(InputBoxRule.textInsets / 2)
        NSLayoutConstraint.activate([
            heightConstraint,
            heightGrip.topAnchor.constraint(equalTo: topAnchor),
            heightGrip.leadingAnchor.constraint(equalTo: leadingAnchor),
            heightGrip.trailingAnchor.constraint(equalTo: trailingAnchor),
            heightGrip.heightAnchor.constraint(equalToConstant: CGFloat(InputBoxRule.gripHeight)),
            surface.topAnchor.constraint(equalTo: heightGrip.bottomAnchor),
            surface.leadingAnchor.constraint(equalTo: leadingAnchor),
            surface.trailingAnchor.constraint(equalTo: trailingAnchor),
            surface.bottomAnchor.constraint(equalTo: bottomAnchor),
            // Inside the border of 1 pt: 6 pt, the text's whole lines, 6 pt, and under them the row of the hint
            // and the button
            scrollView.topAnchor.constraint(equalTo: surface.topAnchor, constant: 1 + padding),
            scrollView.leadingAnchor.constraint(equalTo: surface.leadingAnchor, constant: 1),
            scrollView.trailingAnchor.constraint(equalTo: surface.trailingAnchor, constant: -1),
            scrollView.bottomAnchor.constraint(equalTo: sendButton.topAnchor, constant: -padding),
            sendButton.trailingAnchor.constraint(equalTo: surface.trailingAnchor, constant: -5),
            sendButton.bottomAnchor.constraint(equalTo: surface.bottomAnchor, constant: -1),
            sendButton.heightAnchor.constraint(equalToConstant: CGFloat(InputBoxRule.hintRowHeight)),
            keyHintsLabel.leadingAnchor.constraint(equalTo: surface.leadingAnchor, constant: 9),
            keyHintsLabel.trailingAnchor.constraint(equalTo: sendButton.leadingAnchor, constant: -8),
            keyHintsLabel.centerYAnchor.constraint(equalTo: sendButton.centerYAnchor),
        ])

        // Every change of the text counts, whoever made it: a key, a paste from the menu, a dictation tool,
        // accessibility. The look at the text waits for the edit to be over
        editingObserver = NotificationCenter.default.addObserver(forName: NSTextStorage.didProcessEditingNotification,
                                                                 object: storage, queue: nil) { [weak self] _ in
            guard let self else { return }
            // A character edit, even one undone before syncAfterEdit, makes this the user's own Draft.
            if self.restoredFailureEnd != nil, self.storage.editedMask.contains(.editedCharacters) {
                self.restoredFailureEnd = nil
            }
            if self.undo.isUndoing { self.editWasUndo = true }
            guard !self.syncPending else { return }
            self.syncPending = true
            DispatchQueue.main.async { [weak self] in self?.syncAfterEdit() }
        }
        // The box's own file of a few bytes: read as a plain file, never through a link and never from a pipe,
        // which would keep the HUD from starting ({@link readPlainFile})
        if let data = readPlainFile(atPath: mirrorInputHeightPath, maxBytes: 16), let stored = String(data: data, encoding: .utf8) {
            userLeastLines = InputBoxRule.userLeast(from: stored)
        }
        applyZoom()
    }

    // MARK: keys

    /// Do what a key of the box does ({@link InputBoxRule.action}).
    ///
    /// Called by {@link InputTextView.doCommand} for Return, Esc, Up and Down, and by the acting check in place
    /// of a real key.
    ///
    /// @param key - The key.
    /// @param composing - True when a composition was open as the key went down; nil asks the text view now.
    /// @returns False when the text view is to do what it always does with the key.
    @discardableResult
    func press(_ key: InputKey, composing: Bool? = nil) -> Bool {
        let selection = textView.selectedRange()
        let state = InputBoxState(text: textView.string, caret: selection.location, selectionLength: selection.length,
                                  isComposing: composing ?? textView.hasMarkedText(), isBusy: isBusy())
        switch rule.action(for: key, state: state, now: clock()) {
        case let .send(text):
            send(text)
        case let .newline(removingBackslash):
            // The backslash before the caret goes with the line break that takes its place
            let range = removingBackslash ? NSRange(location: selection.location - 1, length: 1) : selection
            textView.insertText("\n", replacementRange: range)
        case .armClear, .nothing:
            break
        case .clear:
            // Through the text view's own editing, asked and told as AppKit wants it for an edit that undo can
            // take back, and as a step of undo of its own, not joined to the typing before it: one Command-Z
            // brings back the text as it was at the second Esc
            textView.breakUndoCoalescing()
            // Registered with the clear, in its step of undo: the caret comes back with this clear's text
            rememberCaret(selection)
            let all = NSRange(location: 0, length: storage.length)
            if textView.shouldChangeText(in: all, replacementString: "") {
                textView.replaceCharacters(in: all, with: "")
                textView.didChangeText()
            }
        case .interrupt:
            onInterrupt()
        case .release:
            onRelease()
        case let .show(text):
            showRecalled(text)
        case .passThrough:
            // An arrow in the user's own text moves the caret. A Return or an Esc that began in a composition
            // is the input method's alone: when it is handed on after the conversion, the box does nothing with it
            if key == .up || key == .down { return false }
        }
        syncAfterEdit()
        return true
    }

    /// The Input box's next key or click supersedes Shift+Tab. Only Esc can finish a double Esc.
    func beginInput(isEscape: Bool = false) {
        pendingAnswerFocus = nil
        guard !isEscape, rule.awaitsSecondEsc(now: clock()) else { return }
        rule.endEscWait()
        refresh()
    }

    func focusAnswers() -> Bool { onFocusAnswers() }
    var takesAttachments: Bool { true }

    /// Command+Return: the text goes to a copy of the conversation, and the Demonstration, if one is on, has ended with the
    /// click into this box already.
    func sendAside() -> Bool {
        let text = textView.string.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, onAskAside(text) else { return !text.isEmpty }
        InputAttachments.sent(text)
        finishSend(text, now: clock())
        syncAfterEdit()
        onRelease()
        return true
    }

    /// The send button: it sends the trimmed text, also one that ends in a backslash.
    @objc private func sendTapped() {
        let text = textView.string.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !textView.hasMarkedText() else { return }
        send(text)
        syncAfterEdit()
    }

    /// Hand a Prompt to the Bridge. One that was written empties the box, enters the history, takes the Draft
    /// off the disk and gives the keyboard back; one that was not leaves the text, the selection, the keyboard
    /// and the Draft as they are.
    ///
    /// @param text - The trimmed text.
    private func send(_ text: String) {
        let now = clock()
        guard onSend(text) else {
            rule.didNotSend()
            return
        }
        InputAttachments.sent(text)
        finishSend(text, now: now)
        onRelease()
    }

    /// After Answers successfully retries a failed Prompt, retire its automatic restoration.
    /// Keep the keyboard where it is and preserve any other Draft or composition.
    func didRetry(_ text: String, inboxEnd: Int) {
        InputAttachments.sent(text)
        guard restoredFailureEnd == inboxEnd, rule.wasNotSent, !textView.hasMarkedText(),
            DraftSaveRule.sameBytes(textView.string, text) else { return }
        finishSend(text, now: clock())
        syncAfterEdit()
    }

    /// Clear the box, hint and saved Draft together after a send or matching retry succeeds.
    private func finishSend(_ text: String, now: TimeInterval) {
        rule.didSend(text, now: now)
        setText("")
        // The text is a Prompt now: nothing of it stays on file
        committedText = ""
        writeDraft()
    }

    /// Put a Prompt the Bridge could not hand to the session back into the box, and say under it that it was not
    /// sent (issue 126).
    ///
    /// Why it exists: a Prompt leaves the box once its line is in the inbox. When the Bridge then gave it up, the
    /// text was gone and nothing said so. An empty box gets the text back as an edit of its own (Command-Z takes
    /// it out again), caret at its end, with the hint of a Prompt that was not sent: Return sends it again. A box
    /// the user has written in since keeps what it holds, and the Prompt is one Up away in the history; no hint
    /// is shown then, since it would stand under another text. Called by {@link HUD.noteNotDelivered}.
    ///
    /// @param text - The Prompt as the user sent it.
    /// @param inboxEnd - Distinguishes two failures with the same Prompt.
    /// @returns True when the text is in the box now.
    @discardableResult
    func restoreUnsent(_ text: String, inboxEnd: Int) -> Bool {
        guard !text.isEmpty, textView.string.isEmpty, !textView.hasMarkedText() else { return false }
        showRecalled(text)
        syncAfterEdit()
        // After the look at the edit, which ends every notice about the text from before
        restoredFailureEnd = inboxEnd
        rule.didNotSend()
        refresh()
        return true
    }

    /// Put a Prompt of the history into the box (Up, Down), or the empty text its walk ends on, as an edit that
    /// undo can take back, caret at its end.
    ///
    /// Why not {@link setText}: that starts undo over, and the history is reached from an empty box, which is
    /// what the second Esc leaves. Up right after a clear took the way back to the cleared Draft away (the
    /// review before the pull request). As an edit of the text view's own, the clear stays one Command-Z
    /// further back. Called by {@link press} for Up and Down.
    private func showRecalled(_ text: String) {
        // A step of undo of its own, as the clear is
        textView.breakUndoCoalescing()
        let all = NSRange(location: 0, length: storage.length)
        guard textView.shouldChangeText(in: all, replacementString: text) else { return }
        textView.replaceCharacters(in: all, with: text)
        // Text put into an empty box has no attributes to take over
        storage.setAttributes(textAttributes, range: NSRange(location: 0, length: storage.length))
        textView.didChangeText()
        textView.typingAttributes = textAttributes
        textView.setSelectedRange(NSRange(location: storage.length, length: 0))
    }

    /// Make the selection a clear found a part of that clear's own step of undo.
    ///
    /// Why it exists: AppKit selects what an undo brought back, here the whole text, and the next letter would
    /// replace the Draft the user just got back; so an undo of a clear puts the caret where it was. The caret
    /// was kept beside the cleared text, and two clears of the same text (a Draft, then the same Prompt recalled
    /// and cleared at another place) shared one caret (CodeRabbit on the pull request). Registered in the undo
    /// manager, the caret belongs to the one step that cleared it, through any number of undo and redo. Called by
    /// {@link press} for a clear, before the text goes, and by its own redo.
    ///
    /// @param selection - The selection as it was when the second Esc cleared the box.
    private func rememberCaret(_ selection: NSRange) {
        undo.registerUndo(withTarget: self) { box in
            // Undo is bringing the cleared text back: the look after that edit puts the caret (syncAfterEdit)
            box.caretAfterUndo = selection
            // Registered while undoing, this is the step's redo: it makes the same promise for the undo after it
            box.undo.registerUndo(withTarget: box) { box in box.rememberCaret(selection) }
        }
    }

    /// Replace the whole text (a sent Prompt, a restored Draft), caret at its end.
    private func setText(_ text: String) {
        // Undo cannot bring this change back, and what it holds describes the text from before: it starts over
        textView.breakUndoCoalescing()
        undo.removeAllActions()
        caretAfterUndo = nil
        textView.string = text
        storage.setAttributes(textAttributes, range: NSRange(location: 0, length: storage.length))
        textView.typingAttributes = textAttributes
        textView.setSelectedRange(NSRange(location: storage.length, length: 0))
    }

    /// Put an unanswered Prompt back only in an empty Input box. Never replace a Draft or composition.
    func recallPrompt(_ text: String) {
        guard textView.string.isEmpty, !textView.hasMarkedText() else { return }
        showRecalled(text)
        syncAfterEdit()
    }

    // MARK: every change of the text

    /// Look at the text after an edit: tell the rule, note the Draft, size the box, show the hint.
    ///
    /// Called a moment after each edit of the text storage and at the end of the box's own edits. It is safe
    /// to call when nothing changed.
    private func syncAfterEdit() {
        syncPending = false
        let wasUndo = editWasUndo
        editWasUndo = false
        // What a clear's step of undo said about the caret counts for this look alone
        let caret = caretAfterUndo
        caretAfterUndo = nil
        let text = textView.string
        if text != syncedText {
            let wasEmpty = syncedText.isEmpty
            syncedText = text
            rule.textChanged(to: text)
            // Command-Z brought the cleared text back, at once or after other steps of undo and redo: AppKit
            // selects what an undo brought back, here the whole text, and the next letter would replace the
            // Draft the user just got back. The caret goes where it was at the clear
            if wasEmpty, wasUndo, let caret, caret.location + caret.length <= storage.length { textView.setSelectedRange(caret) }
            if text.isEmpty != wasEmpty {
                // The placeholder comes or goes, and so does the Draft that holds the agent back
                textView.needsDisplay = true
                onDraftChange()
            }
        }
        noteDraft(text: text, isComposing: textView.hasMarkedText(), now: clock())
        layoutLines()
        refresh()
    }

    /// Text went in and no composition is open: the Draft's text as of now. Called by
    /// {@link InputTextView.insertText} at once, ahead of the box's own look at the text, which by then may find
    /// the next composition open.
    func textSettled() {
        pendingAnswerFocus = nil
        noteDraft(text: textView.string, isComposing: false, now: clock())
    }

    /// Update the hint and its timer after InputTextView reads a picture or file URLs.
    func didReadAttachment(_ failure: AttachmentRule.Failure?) {
        rule.didReadAttachment(failure, now: clock())
        // A successful paste ends the previous sent/cleared notice before drawing the new hint.
        if failure == nil { syncAfterEdit() } else { refresh() }
    }

    /// Show what the rule says now: the hint, the send button, the mark of the first Esc; and set the timer to
    /// the moment that next changes. Called after every key and edit, by the timer, and by the HUD when a turn
    /// starts or ends.
    func refresh() {
        let now = clock()
        let text = textView.string
        let isComposing = textView.hasMarkedText()
        returnBreaksLine = returnWouldBreakLine
        show(rule.hint(text: text, isComposing: isComposing, isBusy: isBusy(), returnBreaksLine: returnBreaksLine, now: now))
        let canSend = !isComposing && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if sendButton.isEnabled != canSend {
            sendButton.isEnabled = canSend
            sendButton.needsDisplay = true
        }
        syncEscMark(now: now)
        armTimer(now: now)
    }

    /// Put a hint into the row: its words (the short ones when the long ones do not fit beside the button), its
    /// colour, and what VoiceOver gets.
    private func show(_ hint: InputHint) {
        let font = keyHintsLabel.font ?? NSFont.systemFont(ofSize: 12)
        let room = keyHintsLabel.frame.width
        func fits(_ words: String) -> Bool { ceil((words as NSString).size(withAttributes: [.font: font]).width) + 4 <= room }
        // Before the first layout the row has no width yet: the long words stand until it has
        let words = room <= 0 || fits(hint.longText) ? hint.longText : fits(hint.text) ? hint.text : hint.shortText
        if keyHintsLabel.stringValue != words { keyHintsLabel.stringValue = words }
        let colour: NSColor
        switch hint {
        case .notSent, .imageTooLarge, .imageNotSaved: colour = Self.notSentColour
        case .draftNotSaved: colour = Self.draftNotSavedColour
        default: colour = .secondaryLabelColor
        }
        keyHintsLabel.textColor = colour
        guard hint != shownHint else { return }
        shownHint = hint
        textView.setAccessibilityHelp(hint.longText)
        if let words = hint.announcement { announce(words) }
    }

    /// The colour of the words of a Prompt that was not sent, and of a Draft that was not saved: the system's red
    /// and orange, strong enough for 12 pt words on the box's dark ground.
    static let notSentColour = NSColor.systemRed
    static let draftNotSavedColour = NSColor.systemOrange

    /// Mark the whole text while the box waits for the second Esc, and take the mark off when the wait is over.
    /// The selection and the caret stay where they are: what the user types next goes there and replaces nothing.
    private func syncEscMark(now: TimeInterval) {
        let wanted = rule.awaitsSecondEsc(now: now)
        guard wanted != escMarkShown, let layoutManager = textView.layoutManager else { return }
        let all = NSRange(location: 0, length: storage.length)
        if wanted {
            layoutManager.addTemporaryAttribute(.backgroundColor, value: NSColor.systemOrange.withAlphaComponent(0.25), forCharacterRange: all)
        } else {
            layoutManager.removeTemporaryAttribute(.backgroundColor, forCharacterRange: all)
        }
        escMarkShown = wanted
    }

    /// True while the whole text carries the mark of the first Esc. Read by the checks.
    var showsEscMark: Bool { escMarkShown }

    /// Set the box's one timer to the next moment its hint changes by itself or its Draft is due.
    private func armTimer(now: TimeInterval) {
        timer?.invalidate()
        timer = nil
        let moments = [rule.nextChange(after: now), DraftSaveRule.due(lastChange: lastCommittedChange, firstUnsaved: firstUnsavedChange)]
        guard let next = moments.compactMap({ $0 }).min() else { return }
        let timer = Timer(timeInterval: max(0.02, next - now), repeats: false) { [weak self] _ in self?.tick() }
        // Also while a menu is open or the grip is dragged
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    /// The timer's moment came: write a Draft that is due, and show what holds now.
    func tick() {
        if let due = DraftSaveRule.due(lastChange: lastCommittedChange, firstUnsaved: firstUnsavedChange), clock() >= due {
            writeDraft()
        }
        refresh()
    }

    // MARK: the keyboard

    /// The box took or lost the keyboard: the border follows; a box that lost it ends the wait for the second
    /// Esc and writes its Draft at once.
    ///
    /// Called by {@link InputTextView} when it becomes or stops being the first responder, and by the HUD when
    /// the Mirror becomes or stops being the key window.
    ///
    /// @param isFirstResponder - The text view's new state, nil when only the Mirror's key state changed.
    func keyboardChanged(isFirstResponder: Bool? = nil) {
        pendingAnswerFocus = nil
        if let isFirstResponder {
            hasFirstResponder = isFirstResponder
            onKeyboardChange(isFirstResponder)
        }
        let hasKeyboard = hasFirstResponder && windowIsKey()
        surface.hasKeyboard = hasKeyboard
        if !hasKeyboard {
            rule.endEscWait()
            flushDraft()
        }
        refresh()
    }

    /// Put the Draft on file now, whatever its schedule says: the box lost the keyboard, or the HUD ends.
    ///
    /// Called by {@link keyboardChanged} and by {@link HUD.quitHUD}.
    func flushDraft() {
        // A composition the system closed a moment ago is committed text now: looked at before the write
        syncAfterEdit()
        writeDraft()
    }

    // MARK: the Draft on disk

    /// Note what the Draft file is to hold after a change, and when it is due. A write that is overdue (the
    /// user typed on past the two seconds without the timer getting its turn) happens here.
    ///
    /// @param text - The box's text now.
    /// @param isComposing - True while the input method holds a composition open.
    /// @param now - The HUD's clock, in seconds.
    private func noteDraft(text: String, isComposing: Bool, now: TimeInterval) {
        let committed = DraftSaveRule.committed(text: text, isComposing: isComposing, previous: committedText)
        // By bytes: the same letter written with other code points is another Draft (DraftSaveRule.sameBytes)
        if !DraftSaveRule.sameBytes(committed, committedText) {
            committedText = committed
            // Back to what is on file: nothing waits, and a write that failed before has nothing left to say
            if savedTextIsKnown, DraftSaveRule.sameBytes(committed, savedText) {
                lastCommittedChange = nil
                firstUnsavedChange = nil
                rule.draftNotSaved = false
                return
            }
            lastCommittedChange = now
            if firstUnsavedChange == nil { firstUnsavedChange = now }
            // An emptied box takes its file off the disk at once
            if committed.isEmpty { writeDraft() }
        }
        // Every edit sets the timer anew, so an edit that comes before each turn of the timer would put the
        // write off for good: a write whose time has come is done now
        if let due = DraftSaveRule.due(lastChange: lastCommittedChange, firstUnsaved: firstUnsavedChange), now >= due { writeDraft() }
    }

    /// Put the committed text on file now, or take the file away when the box is empty.
    ///
    /// Called when the Draft is due, when a Prompt was sent, and by {@link flushDraft}. A write that fails shows
    /// its hint and leaves one line in `hud.log` that names the error and never the text; the next change tries
    /// again. A Draft over 1 MB counts as such a failure ({@link DraftSaveRule.fits}): the file keeps the last
    /// text that fit.
    ///
    /// @returns False when the file could not be written or removed.
    @discardableResult
    func writeDraft() -> Bool {
        lastCommittedChange = nil
        firstUnsavedChange = nil
        // A HUD that started without the lock of its state folder may not be the only one on it, and the Draft
        // file is then another HUD's as much as its own: it writes and removes nothing, and its row says that a
        // Draft is not saved (the reviews of the pull request: one writer for one Draft)
        guard keepsDraftOnDisk() else {
            let unsaved = !committedText.isEmpty
            if rule.draftNotSaved != unsaved {
                rule.draftNotSaved = unsaved
                refresh()
            }
            return !unsaved
        }
        guard !savedTextIsKnown || !DraftSaveRule.sameBytes(committedText, savedText) else {
            // The file holds the text: a write that failed before has nothing left to say
            if rule.draftNotSaved {
                rule.draftNotSaved = false
                refresh()
            }
            return true
        }
        // False once the disk was asked for something: a failure after that says the path is not as the box left it
        var fileUntouched = true
        do {
            if committedText.isEmpty {
                fileUntouched = false
                try Self.removePlainFile(mirrorDraftPath)
                // A part file an earlier HUD left when it was ended in the middle of a write holds text too
                unlink(Self.partPath(of: mirrorDraftPath))
            } else {
                // A Draft the next start would not read back is not written: the file is not touched
                guard DraftSaveRule.fits(committedText) else { throw POSIXError(.EFBIG) }
                fileUntouched = false
                try Self.writePrivately(committedText, to: mirrorDraftPath)
            }
            savedText = committedText
            savedTextIsKnown = true
            if rule.draftNotSaved {
                rule.draftNotSaved = false
                refresh()
            }
            return true
        } catch {
            // Said once for a run of failures; the text itself never goes into the log
            if !rule.draftNotSaved {
                FileHandle.standardError.write(Data("desktop-walkthrough HUD: the Draft could not be written to \(mirrorDraftPath): \((error as NSError).localizedDescription)\n".utf8))
            }
            rule.draftNotSaved = true
            // The path holds something this box did not put there (a folder, a file it may not write): the text
            // it last wrote is not on file for sure. Undo back to that text then still counts as a change to write.
            // A Draft that was refused for its size never reached the disk: the file still holds what it held
            if !fileUntouched { savedTextIsKnown = false }
            refresh()
            return false
        }
    }

    /// The file a text is written into before it takes the place of `path`. One name: only the HUD that holds
    /// its state folder writes a Draft ({@link keepsDraftOnDisk}), and only one such HUD runs, so a part file an
    /// earlier HUD left when it was ended in the middle of a write is removed by the HUD that starts next
    /// ({@link restoreDraft}), by the next write and with the Draft. A name with the process id in it stayed for
    /// good, with the user's text in it (the review before the pull request).
    private static func partPath(of path: String) -> String { "\(path).part" }

    /// Take a file away without ever taking a folder's contents with it: `unlink` removes a file or a link and
    /// refuses a folder, where `FileManager.removeItem` empties one. A file that is not there is no failure.
    ///
    /// @throws The POSIX error of `unlink`, but for a missing file.
    private static func removePlainFile(_ path: String) throws {
        guard unlink(path) != 0 else { return }
        let code = errno
        // Not there: nothing to take away
        if code == ENOENT { return }
        throw POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
    }

    /// Write a text into a file nobody else may read (0600), whole or not at all: into a new file beside it,
    /// then moved over it.
    private static func writePrivately(_ text: String, to path: String) throws {
        let part = partPath(of: path)
        unlink(part)
        // A new file of the box's own: never through a link, never one that is already there
        let descriptor = open(part, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard descriptor >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        let bytes = Array(text.utf8)
        var written = 0
        while written < bytes.count {
            let count = bytes[written...].withUnsafeBufferPointer { write(descriptor, $0.baseAddress, $0.count) }
            if count < 0 {
                if errno == EINTR { continue }
                let code = errno
                close(descriptor)
                unlink(part)
                throw POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
            }
            written += count
        }
        close(descriptor)
        guard rename(part, path) == 0 else {
            let code = errno
            unlink(part)
            throw POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
        }
    }

    /// Put the Draft of an earlier run of the HUD into the box. The box takes no keyboard and selects nothing;
    /// its hint says where the text is from.
    ///
    /// Called once by {@link HUD.restoreMirrorDraft} when the HUD starts. A part file an earlier HUD left in the
    /// middle of a write is removed first ({@link partPath}). A file that is no plain file, is over
    /// 1 MB or is not UTF-8 stays on disk as it is and is named in `hud.log`. The file is opened without
    /// following a link and read only once it is seen to be a plain file of that size ({@link readPlainFile}),
    /// so nothing can put another file in its place between the look and the read.
    ///
    /// @returns True when a Draft is in the box now.
    func restoreDraft() -> Bool {
        // Without the lock of the state folder the Draft file may be another HUD's: left alone, part file and all
        guard keepsDraftOnDisk() else { return false }
        // A HUD that was ended in the middle of a write left its part file: text of the user's that no clear and
        // no sent Prompt would ever take away. This HUD has the state folder to itself, so the file is nobody's
        unlink(Self.partPath(of: mirrorDraftPath))
        var status = stat()
        // No file: nothing to restore
        guard lstat(mirrorDraftPath, &status) == 0 else {
            // An unreadable Draft could still name a picture. Only a missing file rules that out.
            if errno == ENOENT { InputAttachments.removeExpired(keeping: "") }
            return false
        }
        guard let data = readPlainFile(atPath: mirrorDraftPath, maxBytes: DraftSaveRule.largestFile),
              let text = String(data: data, encoding: .utf8) else {
            FileHandle.standardError.write(Data("desktop-walkthrough HUD: \(mirrorDraftPath) is not read as a Draft (not a plain file, over 1 MB, or not UTF-8): it stays as it is\n".utf8))
            return false
        }
        InputAttachments.removeExpired(keeping: text)
        guard !text.isEmpty else { return false }
        setText(text)
        // The file holds this text, and the rule hears of it as a restored Draft, not as typing
        syncedText = text
        committedText = text
        savedText = text
        rule.didRestoreDraft()
        textView.needsDisplay = true
        layoutLines()
        refresh()
        return true
    }

    // MARK: size and look

    /// The attributes of the box's text: its font, its colour and lines of one height.
    private var textAttributes: [NSAttributedString.Key: Any] = [:]

    /// Take the Mirror's zoom: the text is 15 pt times the zoom (the Explainer's body size) and 12 pt at least,
    /// the hint and the button's title 12 pt times the zoom, held between 11 and 14 pt ({@link
    /// InputBoxRule.textSize}, {@link InputBoxRule.hintSize}). The selection stays, and so does the first line in
    /// view; a caret that was in view stays in view, also when that moves the first line (larger letters wrap to
    /// more lines, and fewer of them fit).
    ///
    /// Called by {@link build} and by the HUD when `mirror.zoom` changes.
    func applyZoom() {
        guard let layoutManager = textView.layoutManager, let container = textView.textContainer else { return }
        let zoom = Double(max(0.1, self.zoom()))
        let font = NSFont.systemFont(ofSize: CGFloat(InputBoxRule.textSize(zoom: zoom)))
        // Every line has one height, whatever script it holds: a line of Japanese is otherwise taller than a
        // line of Latin letters, and the box could not be sized in whole lines
        lineHeight = ceil(layoutManager.defaultLineHeight(for: font)) + 3
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = lineHeight
        style.maximumLineHeight = lineHeight
        // The first character in view before the change is the first in view after it
        let clip = scrollView.contentView
        let top = storage.length > 0 ? textView.characterIndexForInsertion(at: NSPoint(x: textView.textContainerOrigin.x + 1, y: clip.bounds.minY + textView.textContainerOrigin.y + 1)) : 0
        let caretWasInView = caretIsInView
        textAttributes = [.font: font, .foregroundColor: NSColor.textColor, .paragraphStyle: style]
        textView.font = font
        textView.defaultParagraphStyle = style
        textView.typingAttributes = textAttributes
        storage.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: storage.length))
        let small = CGFloat(InputBoxRule.hintSize(zoom: zoom))
        keyHintsLabel.font = NSFont.systemFont(ofSize: small)
        sendButton.font = NSFont.systemFont(ofSize: small, weight: .semibold)
        sendButton.invalidateIntrinsicContentSize()
        sendButton.needsDisplay = true
        layoutLines()
        if storage.length > 0 {
            layoutManager.ensureLayout(for: container)
            let line = layoutManager.lineFragmentRect(forGlyphAt: layoutManager.glyphIndexForCharacter(at: min(top, storage.length - 1)), effectiveRange: nil)
            clip.scroll(to: NSPoint(x: 0, y: max(0, line.minY)))
            scrollView.reflectScrolledClipView(clip)
            // The caret the user was looking at stays in view: it wins over the first line where both do not fit
            if caretWasInView { textView.scrollRangeToVisible(textView.selectedRange()) }
        }
        refresh()
    }

    /// True while the line of the caret (of the selection's start) lies in the part of the text the box shows.
    /// True for an empty box.
    private var caretIsInView: Bool {
        guard storage.length > 0, let layoutManager = textView.layoutManager, let container = textView.textContainer else { return true }
        layoutManager.ensureLayout(for: container)
        let location = textView.selectedRange().location
        // A caret after the last character stands on the line of that character, or on the empty line a trailing line break opens
        let line: NSRect
        if location >= storage.length, layoutManager.extraLineFragmentTextContainer != nil {
            line = layoutManager.extraLineFragmentRect
        } else {
            line = layoutManager.lineFragmentRect(forGlyphAt: layoutManager.glyphIndexForCharacter(at: min(location, storage.length - 1)), effectiveRange: nil)
        }
        let origin = textView.textContainerOrigin
        return scrollView.contentView.bounds.intersects(line.offsetBy(dx: origin.x, dy: origin.y))
    }

    /// The lines the text wraps to, from the layout manager's used rectangle (a trailing empty line counts).
    private var wrappedLines: Int {
        // Before the first layout the text has no width to wrap in
        guard let layoutManager = textView.layoutManager, let container = textView.textContainer,
              scrollView.contentSize.width > 20, lineHeight > 0 else { return 1 }
        layoutManager.ensureLayout(for: container)
        return max(1, Int((layoutManager.usedRect(for: container).height / lineHeight).rounded()))
    }

    /// Give the box the height of its lines ({@link InputBoxRule.lines}). The box is fixed to the Mirror's lower
    /// edge, so it grows upward, and the caret stays in view.
    ///
    /// Called after every edit, when the box's width, the Mirror's height or the zoom changes, and by the grip.
    func layoutLines() {
        let lines = InputBoxRule.lines(wrapped: wrappedLines, userLeast: userLeastLines,
                                       mirrorHeight: Double(mirrorHeight()), lineHeight: Double(lineHeight), zoom: Double(zoom()))
        shownLines = lines
        let height = CGFloat(InputBoxRule.height(lines: lines, lineHeight: Double(lineHeight)))
        guard heightConstraint != nil, abs(heightConstraint.constant - height) > 0.01 else { return }
        aroundHeightChange { self.heightConstraint.constant = height }
        textView.scrollRangeToVisible(textView.selectedRange())
        announceGripValue()
    }

    /// How often VoiceOver was told that the grip's value changed; read by the acting check.
    private(set) var gripValueAnnouncements = 0

    /// Tell VoiceOver that the grip's value changed: the lines the user chose, or the lines the box shows (both
    /// are in what it reads out). Called when the box's height changes and when the choice changes without it.
    private func announceGripValue() {
        gripValueAnnouncements += 1
        NSAccessibility.post(element: heightGrip, notification: .valueChanged)
    }

    /// Take the least number of lines the user chose with the grip, keep it on file, and size the box.
    ///
    /// @param lines - The lines asked for (held to 3 to 12), nil for a height that follows the text alone.
    func setUserLeast(_ lines: Int?) {
        let least = lines.map { min(InputBoxRule.mostLines, max(InputBoxRule.leastLines, $0)) }
        guard least != userLeastLines else { return }
        userLeastLines = least
        if let least {
            try? "\(least)\n".write(toFile: mirrorInputHeightPath, atomically: true, encoding: .utf8)
        } else {
            try? Self.removePlainFile(mirrorInputHeightPath)
        }
        let shownBefore = shownLines
        layoutLines()
        // In a low Mirror the box shows as many lines as before: its height did not change, and nothing was said
        // of the choice, which is the slider's value
        if shownLines == shownBefore { announceGripValue() }
    }

    override func layout() {
        super.layout()
        // The text view fills the box, so a click below the last line lands in it
        let clip = scrollView.contentSize
        if textView.minSize.height != clip.height {
            textView.minSize = NSSize(width: 0, height: clip.height)
            textView.sizeToFit()
        }
        guard bounds.width != lastWidth else { return }
        lastWidth = bounds.width
        // Another width wraps the text anew and gives the hint another room: looked at once this pass is over
        DispatchQueue.main.async { [weak self] in
            self?.layoutLines()
            self?.refresh()
        }
    }

    /// True while a plain Return would break the line in place of the backslash before the caret
    /// ({@link InputBoxRule.returnBreaksLine}). Only for a box that has the keyboard: no Return reaches one
    /// that has not, and its row has other things to say (a Draft that came back, say).
    private var returnWouldBreakLine: Bool {
        guard hasFirstResponder, windowIsKey(), !textView.hasMarkedText() else { return false }
        let selection = textView.selectedRange()
        return InputBoxRule.returnBreaksLine(text: textView.string, caret: selection.location, selectionLength: selection.length)
    }

    // MARK: NSTextViewDelegate

    func undoManager(for view: NSTextView) -> UndoManager? { undo }

    /// The caret moved with no edit (an arrow, a click): the hint row follows when what Return does changed
    /// with it. An edit brings its own look at the text ({@link syncAfterEdit}).
    func textViewDidChangeSelection(_ notification: Notification) {
        if returnWouldBreakLine != returnBreaksLine { refresh() }
    }
}
