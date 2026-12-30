// The Question field (issue 320): a small field at the pointer that takes a Side question, and what the HUD does with it. The
// Bridge's copy of the conversation answers (hooks/side.ts), and the answer is drawn as Annotations.
import AppKit
import Carbon.HIToolbox

let sideQuestionsPath = "\(bridgeDir)/side-questions.jsonl"
let sideAnswerPath = "\(bridgeDir)/side-answer.json"
/// What became of a spoken question that is let go, until the Bridge knows that it is one (issue 323).
let sideSpokenPath = "\(bridgeDir)/side-spoken.json"
/// There while the field is open: `dw` and the Bridge hold what acts on another app, and nothing ends the Demonstration.
let sideTypingPath = "\(stateDir)/side-typing"
/// The lock around every single act of `dw`, and around the field's time with the keyboard (`withInput` in packages/dw).
let inputLockPath = "\(bridgeDir)/input.lock"

/// Who decides about the keys of an {@link InputTextView}: the Mirror's Input box, or the Question field.
protocol InputTextOwner: AnyObject {
    func keyboardChanged(isFirstResponder: Bool?)
    func beginInput(isEscape: Bool)
    func focusAnswers() -> Bool
    /// Pictures and files go in as paths.
    var takesAttachments: Bool { get }
    func didReadAttachment(_ failure: AttachmentRule.Failure?)
    func textSettled()
    /// @returns False when the text view keeps the key.
    func press(_ key: InputKey, composing: Bool?) -> Bool
    /// Command+Return: send the text as a Side question.
    func sendAside() -> Bool
}

/// The file lock that `dw` holds around each act.
///
/// Why it exists: the agent's keys go to whatever has the keyboard. The field takes it only between two acts, and no act
/// begins while the field has it.
final class InputLock {
    private var descriptor: Int32 = -1
    var isHeld: Bool { descriptor >= 0 }

    /// Take it if nobody has it.
    func take() -> Bool {
        guard !isHeld else { return true }
        let file = open(inputLockPath, O_RDWR | O_CREAT | O_CLOEXEC, 0o600)
        // Not opened is not taken: a key of the agent could land in the question
        guard file >= 0 else { return false }
        guard flock(file, LOCK_EX | LOCK_NB) == 0 else { close(file); return false }
        descriptor = file
        return true
    }

    func release() {
        guard isHeld else { return }
        close(descriptor)
        descriptor = -1
    }

    deinit { release() }
}

/// The field itself: one line at the pointer that grows to four.
final class QuestionField: NSObject, InputTextOwner, NSTextViewDelegate {
    let panel = KeyablePanel(contentRect: NSRect(x: 0, y: 0, width: QuestionFieldRule.width, height: QuestionFieldRule.height),
                             styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    let textView: InputTextView
    let waiting = NSTextField(labelWithString: QuestionFieldRule.waitsForAct)
    private let storage = NSTextStorage()
    private let scroll = NSScrollView()
    private let lock = InputLock()
    private var lockTimer: Timer?
    /// The app that has the keyboard when the field opens.
    private var appBefore: NSRunningApplication?
    /// The corner the field keeps while it grows, from the top left of the display.
    private var pointer = CGPoint.zero
    /// When it opened: the note about the lock comes only after a moment.
    private var openedAt: TimeInterval = 0

    private(set) var isOpen = false
    /// It has the keyboard: the keys of the user go here, and none of the agent.
    var hasKeyboard: Bool { isOpen && lock.isHeld && panel.isKeyWindow }

    var area: () -> CGRect = { .zero }
    var clock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    /// The text goes out; false when it could not be written.
    var onSend: (String, CGPoint) -> Bool = { _, _ in false }
    /// Esc, or the shortcut again.
    var onClose: () -> Void = {}
    /// It closed, whatever became of the text.
    var onEnd: () -> Void = {}
    /// Called before the field takes the keyboard, and after it gave it back.
    var onKeyboard: (Bool) -> Void = { _ in }
    /// The acting check takes no keyboard from the desktop it runs on.
    var makeKey: (KeyablePanel) -> Void = { $0.makeKey() }

    override init() {
        let layout = NSLayoutManager(), container = NSTextContainer(size: NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        container.lineFragmentPadding = 0
        storage.addLayoutManager(layout)
        layout.addTextContainer(container)
        textView = InputTextView(frame: .zero, textContainer: container)
        super.init()
        panel.level = .statusBar
        panel.collectionBehavior = stageCollectionBehavior
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        let root = NSView()
        root.wantsLayer = true
        root.layer?.cornerRadius = 12
        root.layer?.cornerCurve = .continuous
        root.layer?.backgroundColor = NSColor.textBackgroundColor.hudCG
        root.layer?.borderColor = accent.hudCG
        root.layer?.borderWidth = 1.5
        panel.contentView = root
        root.uiTerm = .questionField
        textView.box = self
        textView.delegate = self
        textView.placeholder = QuestionFieldRule.placeholder
        InputTextView.makePlain(textView)
        textView.font = .systemFont(ofSize: 15)
        textView.typingAttributes = [.font: NSFont.systemFont(ofSize: 15), .foregroundColor: NSColor.textColor]
        textView.textContainerInset = NSSize(width: 0, height: 0)
        textView.setAccessibilityLabel("Question field")
        scroll.documentView = textView
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        root.addSubview(scroll)
        waiting.font = .systemFont(ofSize: 11)
        waiting.textColor = .secondaryLabelColor
        waiting.isHidden = true
        root.addSubview(waiting)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardLost), name: NSWindow.didResignKeyNotification, object: panel)
    }

    /// The user clicked into another window: the field closes and keeps its text. An open field without the keyboard would
    /// hold the agent back while nobody writes. A question that is being answered goes on.
    @objc private func keyboardLost() {
        // A window that takes the keyboard for a moment and gives it back is no click elsewhere
        DispatchQueue.main.async { [weak self] in
            guard let self, self.isOpen, self.lock.isHeld, !self.panel.isKeyWindow else { return }
            self.close(keepsText: true)
        }
    }

    // MARK: opening and closing

    /// Open it at the pointer. It shows at once, and takes the keyboard as soon as no act of the agent is under way.
    func open(at pointer: CGPoint) {
        guard !isOpen else { return }
        isOpen = true
        openedAt = clock()
        self.pointer = pointer
        let front = NSWorkspace.shared.frontmostApplication
        appBefore = front?.processIdentifier == ProcessInfo.processInfo.processIdentifier ? nil : front
        // Before the lock is asked for: dw looks at it inside the lock
        FileManager.default.createFile(atPath: sideTypingPath, contents: Data())
        layout()
        // Until no act is under way a click of the agent's goes through to the app under it
        panel.ignoresMouseEvents = true
        panel.orderFrontOnActiveSpace()
        takeKeyboard()
        guard !lock.isHeld else { return }
        let timer = Timer(timeInterval: 0.01, repeats: true) { [weak self] _ in self?.takeKeyboard() }
        lockTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    private func takeKeyboard() {
        guard isOpen, !panel.isKeyWindow || !lock.isHeld else { return }
        guard lock.take() else {
            waiting.isHidden = clock() - openedAt < 0.15
            layout()
            return
        }
        lockTimer?.invalidate()
        lockTimer = nil
        waiting.isHidden = true
        layout()
        panel.ignoresMouseEvents = false
        onKeyboard(true)
        makeKey(panel)
        panel.makeFirstResponder(textView)
        textView.selectAll(nil)
    }

    /// Close it and give the keyboard back. The lock goes last, once the app has its keys again.
    ///
    /// @param keepsText - The text is there at the next opening.
    func close(keepsText: Bool) {
        guard isOpen else { return }
        isOpen = false
        lockTimer?.invalidate()
        lockTimer = nil
        if !keepsText { setText("") }
        // After a click into the Mirror the keyboard is where the user wants it
        let hadKeyboard = panel.isKeyWindow
        panel.orderOut(nil)
        // Only when the HUD itself came to the front: the app the user came from is in front all the while
        if hadKeyboard, NSApp.isActive, let app = appBefore, !app.isTerminated {
            NSApp.yieldActivation(to: app)
            app.activate()
        }
        appBefore = nil
        onEnd()
        try? FileManager.default.removeItem(atPath: sideTypingPath)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in
            guard let self, !self.isOpen else { return }
            self.lock.release()
            self.onKeyboard(false)
        }
    }

    /// Put a text in, as after a question that failed.
    func setText(_ text: String) {
        textView.string = text
        textView.needsDisplay = true
        if isOpen { layout() }
    }

    var text: String { textView.string }

    // MARK: size

    private func layout() {
        guard let root = panel.contentView, let screen = NSScreen.main, let manager = textView.layoutManager, let container = textView.textContainer else { return }
        let inset: CGFloat = 14, line = manager.defaultLineHeight(for: textView.font ?? .systemFont(ofSize: 15))
        container.containerSize = NSSize(width: QuestionFieldRule.width - inset * 2, height: .greatestFiniteMagnitude)
        manager.ensureLayout(for: container)
        let used = max(line, manager.usedRect(for: container).height)
        let text = min(used, line * CGFloat(QuestionFieldRule.mostLines)), note: CGFloat = waiting.isHidden ? 0 : 16
        let height = max(QuestionFieldRule.height, ceil(text) + QuestionFieldRule.height - ceil(line)) + note
        let frame = QuestionFieldRule.frame(pointer: pointer, height: height, area: area())
        panel.setFrame(NSRect(x: frame.minX, y: screen.frame.maxY - frame.maxY, width: frame.width, height: frame.height), display: true)
        root.frame = NSRect(origin: .zero, size: frame.size)
        let margin = (height - note - text) / 2
        scroll.frame = NSRect(x: inset, y: note + margin, width: frame.width - inset * 2, height: text)
        textView.frame = NSRect(x: 0, y: 0, width: scroll.frame.width, height: max(used, text))
        waiting.frame = NSRect(x: inset, y: 8, width: frame.width - inset * 2, height: 15)
    }

    func textDidChange(_ notification: Notification) { layout() }

    // MARK: keys

    func keyboardChanged(isFirstResponder: Bool?) {}
    func beginInput(isEscape: Bool) {}
    func focusAnswers() -> Bool { false }
    var takesAttachments: Bool { false }
    func didReadAttachment(_ failure: AttachmentRule.Failure?) {}
    func textSettled() {}
    func sendAside() -> Bool { press(.enter(shift: false, option: false), composing: textView.hasMarkedText()) }

    func press(_ key: InputKey, composing: Bool?) -> Bool {
        let selection = textView.selectedRange()
        let action = QuestionFieldRule.action(for: key, text: textView.string, caret: selection.location, selectionLength: selection.length, isComposing: composing ?? textView.hasMarkedText())
        switch action {
        case .passThrough: return false
        case .nothing: break
        case .newline(let removesBackslash):
            if removesBackslash { textView.deleteBackward(nil) }
            textView.insertText("\n", replacementRange: textView.selectedRange())
        case .close:
            close(keepsText: true)
            onClose()
        case .send(let question):
            let frame = panel.frame, height = NSScreen.main?.frame.maxY ?? 0
            // The dot of the answer begins where the field was
            guard onSend(question, CGPoint(x: frame.minX + 14, y: height - frame.midY)) else { break }
            close(keepsText: false)
        }
        return true
    }
}
