// Code preview of the HUD: the code a link on an explainer page points at, in a panel of its own
// beside the explainer. It shows while the pointer rests on the link and stays once it is pinned.
// Which link, when, which rows, how large and where are plain functions in CodePreviewRules.swift;
// the panels here hold none of those rules.
import AppKit
import UniformTypeIdentifiers
import WebKit

/// The preview's page (from `explainer/code.html`), beside the explainer's `vendor/` libraries.
let codePagePath = "\(explainDir)/code.html"
/// What `dw explain` kept of the files its pages link to:
/// `{"v": 1, "files": {"<owner>/<repo>@<ref>:<path>": {"status": "ok", "file": "0007.txt", …}}}`.
let codeIndexPath = "\(explainDir)/code/index.json"
/// The kept files themselves, `NNNN.txt`.
let codeFilesDir = "\(explainDir)/code/files"
/// The size the reader gave a preview last, by a drag of its border: `<width>,<height>` in points ({@link codePreviewSavedSize}).
let codePreviewSizePath = "\(stateDir)/code-preview-size"
/// The largest file `dw explain` keeps, in bytes. A larger file under one of its names is not its work.
private let codeFileLimit = 1_048_576

/// What one preview shows: a file opened at its linked lines, or two rows that say why there is no code.
///
/// Why it exists: the panel's size and place follow from the rows it shows, and both are decided
/// before the page has drawn anything. Made by {@link CodePreviews.content} from the code index,
/// handed to {@link CodePreviewPanel.present}.
struct CodePreviewContent {
    let link: CodeLink
    /// Where the link was on screen when the preview was asked for: the preview sits level with it.
    let anchor: CGRect
    /// The file's text as the page draws it; empty for a notice.
    let text: String
    /// The text `dw` kept for the file, also when it is too long to draw; nil when it kept none. The linked rows are looked
    /// for in the file on this Mac with it ({@link codeEditorPlace}).
    var kept: String?
    /// The rows in view when the preview opens.
    var open: ClosedRange<Int>
    /// The rows marked as linked; nil when none is.
    let marked: ClosedRange<Int>?
    /// The two rows shown in place of the code, when there is no code to show.
    let notice: [String]?
    /// One row over the code that stays in place: past-end warning or values source label.
    let note: String?
    /// True when `note` is the values source label (`値：…`), false for a past-end warning or none.
    let isValuesNote: Bool
    /// Debugger-style values within the file's lines (empty for a notice or when linked lines are past end).
    let values: [Int: String]
    /// Where `values` came from; nil when `values` is empty.
    let valueSource: CodeValueSource?

    /// Rows the panel is tall enough for.
    var rows: Int { codePreviewTotalRows(open: open, isNotice: notice != nil, hasNote: note != nil) }
    /// The fewest rows the panel is tall enough for.
    var minRows: Int { notice == nil ? CodePreviewLayout.minRows : 2 }
    /// Rows of the page above the first linked row when the preview opens: that row sits level with the link.
    var rowsAboveLinked: Int { (note == nil ? 0 : 1) + (marked.map { $0.lowerBound - open.lowerBound } ?? 0) }
}

/// A text in a preview's header that acts when it is clicked and moves the window when it is dragged.
///
/// Why it exists: the header is the preview's Grip from edge to edge, and the path and the
/// lines in it are controls too. A view takes a mouse-down either as a drag ({@link Grip}) or
/// as a press, so this one waits: a pointer that moves 3 pt with the button down drags the window,
/// one that is released in place presses. Used by {@link CodePreviewPanel} for the path (opens the
/// link) and for the lines (returns to them).
final class CodeHeaderControl: HoverCursorView {
    /// Points the pointer moves with the button down before a press becomes a drag of the window.
    private static let dragDistance: CGFloat = 3

    /// Called for a press: a click, or VoiceOver's press.
    var onPress: (() -> Void)?
    /// False when there is nothing to act on (e.g. header lines for a notice): acts as a plain label and Grip.
    var isInteractive = true {
        didSet {
            if oldValue != isInteractive {
                isHovered = false
                isPressed = false
                render()
            }
        }
    }
    /// What the control reads.
    var text = "" { didSet { if oldValue != text { render() } } }
    var colour: NSColor { didSet { render() } }
    /// What VoiceOver says the press does, after the text.
    var help = ""
    private let label = NSTextField(labelWithString: "")
    private let font: NSFont
    private let breakMode: NSLineBreakMode
    /// The mouse-down a press or a drag may come of; nil once it became a drag or the button was released.
    private var pressed: NSEvent?
    /// The text is underlined while the pointer is on it: it is a control, not a title.
    private var isHovered = false { didSet { if oldValue != isHovered { render() } } }
    /// True while the mouse button is held down on an interactive control, dimming its text as pressed feedback.
    private(set) var isPressed = false { didSet { if oldValue != isPressed { render() } } }

    /// - Parameters:
    ///   - breakMode: How a text too long for its room is cut.
    ///   - yields: True when the control gives way to its neighbours and is cut; false when it keeps its width.
    init(font: NSFont, colour: NSColor, breakMode: NSLineBreakMode, yields: Bool) {
        self.font = font
        self.colour = colour
        self.breakMode = breakMode
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        label.translatesAutoresizingMaskIntoConstraints = false
        label.lineBreakMode = breakMode
        // As wide as its text and no wider: the header beside it is the Grip
        label.setContentHuggingPriority(.required, for: .horizontal)
        label.setContentCompressionResistancePriority(yields ? .defaultLow : .required, for: .horizontal)
        addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: leadingAnchor),
            label.trailingAnchor.constraint(equalTo: trailingAnchor),
            label.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
        render()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override var hoverCursor: NSCursor { isInteractive ? .pointingHand : .arrow }
    /// One click must act even though the panel is never the key window.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    /// The whole control takes the mouse, its label included.
    override func hitTest(_ point: NSPoint) -> NSView? { super.hitTest(point) == nil ? nil : self }

    override func mouseEntered(with event: NSEvent) {
        super.mouseEntered(with: event)
        if isInteractive { isHovered = true }
    }

    override func mouseExited(with event: NSEvent) {
        super.mouseExited(with: event)
        isHovered = false
        if pressed == nil { isPressed = false }
    }

    override func mouseDown(with event: NSEvent) {
        guard isInteractive else {
            window?.performDrag(with: event)
            return
        }
        pressed = event
        isPressed = true
    }

    override func mouseDragged(with event: NSEvent) {
        guard let down = pressed else { return }
        let moved = hypot(event.locationInWindow.x - down.locationInWindow.x, event.locationInWindow.y - down.locationInWindow.y)
        guard moved >= Self.dragDistance else { return }
        // A drag: the window follows the pointer from here, and the release presses nothing
        pressed = nil
        isPressed = false
        window?.performDrag(with: down)
    }

    override func mouseUp(with event: NSEvent) {
        super.mouseUp(with: event)
        isPressed = false
        guard pressed != nil else { return }
        pressed = nil
        if isInteractive, bounds.contains(convert(event.locationInWindow, from: nil)) { onPress?() }
    }

    override func isAccessibilityElement() -> Bool { !text.isEmpty }
    override func accessibilityRole() -> NSAccessibility.Role? { isInteractive ? .button : .staticText }
    override func accessibilityLabel() -> String? { (isInteractive && !help.isEmpty) ? "\(text)、\(help)" : text }
    override func accessibilityPerformPress() -> Bool {
        guard isInteractive else { return false }
        onPress?()
        return true
    }

    private func render() {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = breakMode
        let foreground = isPressed ? colour.withAlphaComponent(0.65) : colour
        var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: foreground, .paragraphStyle: paragraph]
        if isInteractive && isHovered { attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue }
        label.attributedStringValue = NSAttributedString(string: text, attributes: attributes)
    }
}

/// A release that ended a selection drag in a preview's page, as the page's end message says it.
///
/// Why it exists: the HUD decides from the release itself, not from the pointer and the selection
/// report when the message arrives (issue 12, decision from the review of the pull request). Made by
/// {@link CodePreviewPanel} from the message; read by {@link CodePreviews}.
struct CodePreviewRelease {
    /// True when text was selected at the release.
    let selected: Bool
    /// Where the button was let go, on screen; nil when the message held no place a page can hold.
    let place: NSPoint?
    /// The text the release left selected; nil when the message held no text.
    let text: String?
}

/// The panel never needs a first click to activate it.
private final class EditorButton: NSButton {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// One code preview: a file's code in a small panel, opened at the lines its link names.
///
/// Why it exists: a page of the explainer names code by a link to its lines, and reading those lines
/// meant leaving the page for the browser. The panel shows them beside the page while the pointer
/// rests on the link. It is built like the note ({@link NotePanel}): a panel that never takes the
/// keyboard, a header to drag it by, a page in a web view. Created, placed and closed by
/// {@link CodePreviews}; it decides nothing about when or where it shows.
final class CodePreviewPanel: NSObject, WKNavigationDelegate, WKScriptMessageHandler, NSWindowDelegate {
    private static let pinLabel = "Code preview をピン留め"
    private static let unpinLabel = "ピン留めを外す"
    /// Side of the pin and close buttons' squares, in the 32 pt header.
    private static let buttonSide: CGFloat = 26
    /// Seconds a page is given to paint before its rows are shown anyway (its window is covered, the display sleeps).
    private static let paintWait = 0.25
    /// Schedule the watchdog when a preview waits for its shown receipt. The acting check can
    /// deliver that same timeout after observing the spinner, even on a busy main queue.
    var scheduleShownTimeout: (TimeInterval, DispatchWorkItem) -> Void = { delay, item in
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: item)
    }

    private let loading = NavigationLoad()
    private var loadingNavigation: WKNavigation?
    private var failureTimer: DispatchWorkItem?
    var isShowingFailure: Bool { page == .failed }

    let panel = ReadingPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    var fromNote = false
    /// Where the link this preview shows was read: the Note (`note-<id>`) or the Explainer's page (`page-<n>`). A
    /// pinned preview keeps it, so its editor button opens the `--local` file that Note or page gave (issue 176).
    var origin: String?
    let editorButtons = NSStackView()
    private lazy var pageBottom = webView.bottomAnchor.constraint(equalTo: root.bottomAnchor)
    /// The editors the row offers now, in its order.
    private(set) var editors: [CodeEditor] = []
    var editorHeight: CGFloat { editors.isEmpty ? 0 : CodePreviewLayout.header }
    var onEditorPress: ((CodeEditor, CodePreviewContent) -> Void)?
    private let root = NSView()
    private let strip = NSView()
    private let rule = NSView()
    /// The header is a Grip wherever it is not a control: left of the path, and right of the lines.
    private let leadGrip = Grip()
    private let grip = Grip()
    /// Displays `owner/repo@ref` quietly inside `grip`, yielding gracefully on narrow headers.
    private let repoRefLabel = NSTextField(labelWithString: "")
    private let icon = NSImageView()
    private let pathButton = CodeHeaderControl(font: .monospacedSystemFont(ofSize: 12, weight: .regular), colour: CodePreviewPalette.path,
                                                breakMode: .byTruncatingMiddle, yields: true)
    private let linesButton = CodeHeaderControl(font: .monospacedSystemFont(ofSize: 12, weight: .semibold), colour: explainAccent,
                                                 breakMode: .byClipping, yields: false)
    private lazy var pinButton = IconButton(symbol: "pin", label: Self.pinLabel, pointSize: 12, target: self, action: #selector(pinTapped))
    private lazy var closeButton = IconButton(symbol: "xmark", label: "Code preview を閉じる", pointSize: 12, target: self, action: #selector(closeTapped))
    /// Copies the code the link points at ({@link copyText}); hidden while there is none to copy. Its
    /// label says what it copies ({@link copyLabel}); `present` sets it. Read by the preview check.
    private(set) lazy var copyButton = IconButton(symbol: "doc.on.doc", label: "", pointSize: 12, target: self, action: #selector(copyTapped))
    /// The grip ends at the copy button, or at the pin while the copy button is hidden: a hidden button leaves no gap.
    private lazy var gripToCopy = grip.trailingAnchor.constraint(equalTo: copyButton.leadingAnchor, constant: -2)
    private lazy var gripToPin = grip.trailingAnchor.constraint(equalTo: pinButton.leadingAnchor, constant: -2)
    private let webView: ReadingWebView
    /// The code's selection, for Command-C (see {@link PageSelection}).
    private(set) lazy var selection = PageSelection(panel: panel, webView: webView)

    /// What the panel shows; nil while it is spare.
    private(set) var content: CodePreviewContent?
    /// What the copy button puts on the clipboard; nil while there is none to copy.
    private var copyable: String?
    /// Base label of the copy button for the current file (e.g. "L289–307 をコピー").
    private var copyBaseLabel = ""
    /// True once its page has drawn {@link CodePreviewPanel.content}: until then the panel shows its header over an empty page.
    private(set) var isDrawn = false
    private(set) var isPinned = false
    /// True from the page's `{type: "drag", active: true}` (a primary press on a row, right of its number) to its end.
    /// {@link CodePreviews.tick} reads it with the mouse buttons, so a lost end cannot hold a preview open,
    /// and ends it in the page once the button has been up 0.3 s ({@link CodePreviewPanel.endLostDrag}).
    private(set) var isDragging = false
    /// When the primary button was first seen up while this drag stayed open, on {@link CodePreviews.clock};
    /// nil while the button has stayed down since the drag began, or when no drag is running.
    private var dragButtonUpSince: TimeInterval?
    /// The size the reader gave this panel by a drag of its border, or gave one before it: its header and its editor buttons
    /// included. Nil for the computed size ({@link codePreviewSize}).
    var chosenSize: CGSize?
    /// True from the first step of a drag of the border until the button is up: {@link CodePreviews.tick} ends it.
    var isResizing = false
    /// The border: eight handles over the page, under the buttons.
    private let edges: [EdgeResizeHandle] = [
        EdgeResizeHandle([.left]), EdgeResizeHandle([.right]), EdgeResizeHandle([.top]), EdgeResizeHandle([.bottom]),
        EdgeResizeHandle([.left, .top]), EdgeResizeHandle([.right, .top]), EdgeResizeHandle([.left, .bottom]), EdgeResizeHandle([.right, .bottom]),
    ]
    /// True while this panel has an active drag whose button has not yet been seen up: a lost drag cannot
    /// be re-held by a second press elsewhere inside 0.3 s.
    var isDragHeld: Bool { isDragging && dragButtonUpSince == nil }
    private var page = CodePreviewPageState.none
    /// Number of the content sent to the page last: the page answers with it, and an answer for an older one is dropped.
    private var requestID = 0
    /// Number of web-process terminations seen while displaying the current request.
    private var terminationsForRequest = 0
    /// Cancels a wedged load when `{type: "shown"}` never arrives.
    private var shownWatchdog: DispatchWorkItem?
    /// The call that draws the content. Kept: a page that loads again (a reload, a new web process) draws it again.
    private var request: String?
    /// Origin the HUD last gave the panel: a different origin later means the reader dragged it.
    private var placedOrigin: NSPoint?

    /// The pin was pressed.
    var onPin: ((CodePreviewPanel) -> Void)?
    /// ✕ was pressed, or the page could not be loaded.
    var onClose: ((CodePreviewPanel) -> Void)?
    /// The reader dragged the panel.
    var onDragged: ((CodePreviewPanel) -> Void)?
    /// The reader drags an edge or a corner of the panel: the frame the pointer asks for.
    var onResize: ((CodePreviewPanel, NSRect) -> Void)?
    /// The path was pressed: the link to open.
    var onOpen: ((CodeLink) -> Void)?
    /// A selection drag in the code ended with the release of the button: what the page says of it.
    var onRelease: ((CodePreviewPanel, CodePreviewRelease) -> Void)?
    /// The copy button was pressed: puts the text on the clipboard and says whether that worked.
    var onCopy: ((String) -> Bool)?
    /// Says a line to VoiceOver.
    var onAnnounce: ((String) -> Void)?

    var link: CodeLink? { content?.link }
    /// The header's texts, as the reader sees them.
    var pathText: String { pathButton.text }
    var linesText: String { linesButton.text }

    override init() {
        let config = WKWebViewConfiguration()
        // The page is a local file that is handed its text: nothing is kept between launches
        config.websiteDataStore = .nonPersistent()
        webView = ReadingWebView(frame: .zero, configuration: config)
        super.init()
        build()
    }

    private func build() {
        panel.delegate = self
        // Like the note: above the app it lies beside, on that app's desktop only.
        panel.level = .floating
        panel.collectionBehavior = stageCollectionBehavior
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false

        root.wantsLayer = true
        root.layer?.cornerRadius = surfaceCornerRadius
        root.layer?.masksToBounds = true
        // The colour the page paints: while the page draws, the panel already looks as it will
        root.layer?.backgroundColor = CodePreviewPalette.page.cgColor
        // Outlined in the explainer's green, which stays legible over `#161b22`
        root.layer?.borderColor = explainAccent.hudCG
        root.layer?.borderWidth = surfaceBorderWidth
        strip.wantsLayer = true
        strip.layer?.backgroundColor = CodePreviewPalette.header.cgColor
        rule.wantsLayer = true
        rule.layer?.backgroundColor = CodePreviewPalette.rule.hudCG

        webView.navigationDelegate = self
        webView.configuration.userContentController.add(self, name: "dw")
        // Before the page loads: its script goes into the page loaded after this
        _ = selection
        // The page paints its own dark background; without this the view flashes white while loading
        if webView.responds(to: Selector(("_setDrawsBackground:"))) { webView.setValue(false, forKey: "drawsBackground") }
        webView.pageZoom = CGFloat(settings.value("explain.zoom"))

        icon.image = NSImage(systemSymbolName: "chevron.left.forwardslash.chevron.right", accessibilityDescription: nil)
        icon.symbolConfiguration = .init(pointSize: 12, weight: .semibold)
        icon.contentTintColor = explainAccent
        pinButton.activeTint = explainAccent
        repoRefLabel.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        repoRefLabel.textColor = CodePreviewPalette.muted
        repoRefLabel.lineBreakMode = .byTruncatingTail
        repoRefLabel.setContentHuggingPriority(.defaultLow, for: .horizontal)
        repoRefLabel.setContentCompressionResistancePriority(.init(1), for: .horizontal)
        leadGrip.helpText = "ドラッグで Code preview を移動"
        grip.helpText = "ドラッグで Code preview を移動"
        pathButton.help = "GitHub で開く"
        pathButton.onPress = { [weak self] in
            guard let self, let link = self.content?.link else { return }
            self.onOpen?(link)
        }
        linesButton.help = "リンクの行に戻る"
        linesButton.helpText = "リンクの行に戻る"
        linesButton.onPress = { [weak self] in self?.evaluate("window.dwToLines && dwToLines()") }
        pinButton.activeSymbol = "pin.fill"
        // The three squares are the size their constraints say, whatever their symbol
        pinButton.hasExactFrame = true
        closeButton.hasExactFrame = true
        copyButton.hasExactFrame = true
        // Hidden until a file with code to copy is shown
        copyButton.isHidden = true
        copyButton.setAccessibilityElement(false)

        editorButtons.spacing = 6
        editorButtons.orientation = .horizontal
        for view in [strip, leadGrip, grip, pathButton, linesButton, webView, copyButton, pinButton, closeButton, editorButtons] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        rule.translatesAutoresizingMaskIntoConstraints = false
        strip.addSubview(rule)
        // The symbol sits inside the grip, so a drag that starts on it moves the panel too
        icon.translatesAutoresizingMaskIntoConstraints = false
        leadGrip.addSubview(icon)
        repoRefLabel.translatesAutoresizingMaskIntoConstraints = false
        grip.addSubview(repoRefLabel)
        let header = CodePreviewLayout.header
        NSLayoutConstraint.activate([
            strip.topAnchor.constraint(equalTo: root.topAnchor),
            strip.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            strip.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            strip.heightAnchor.constraint(equalToConstant: header),
            rule.leadingAnchor.constraint(equalTo: strip.leadingAnchor),
            rule.trailingAnchor.constraint(equalTo: strip.trailingAnchor),
            rule.bottomAnchor.constraint(equalTo: strip.bottomAnchor),
            rule.heightAnchor.constraint(equalToConstant: 1),

            leadGrip.topAnchor.constraint(equalTo: root.topAnchor),
            leadGrip.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            leadGrip.heightAnchor.constraint(equalToConstant: header),
            icon.centerYAnchor.constraint(equalTo: leadGrip.centerYAnchor),
            icon.leadingAnchor.constraint(equalTo: leadGrip.leadingAnchor, constant: 12),
            icon.trailingAnchor.constraint(equalTo: leadGrip.trailingAnchor, constant: -7),

            pathButton.topAnchor.constraint(equalTo: root.topAnchor),
            pathButton.heightAnchor.constraint(equalToConstant: header),
            pathButton.leadingAnchor.constraint(equalTo: leadGrip.trailingAnchor),
            linesButton.topAnchor.constraint(equalTo: root.topAnchor),
            linesButton.heightAnchor.constraint(equalToConstant: header),
            linesButton.leadingAnchor.constraint(equalTo: pathButton.trailingAnchor, constant: 8),

            grip.topAnchor.constraint(equalTo: root.topAnchor),
            grip.heightAnchor.constraint(equalToConstant: header),
            grip.leadingAnchor.constraint(equalTo: linesButton.trailingAnchor),
            gripToPin,
            // Never so narrow that a long path leaves nothing to drag the panel by
            grip.widthAnchor.constraint(greaterThanOrEqualToConstant: 12),
            repoRefLabel.leadingAnchor.constraint(equalTo: grip.leadingAnchor, constant: 6),
            repoRefLabel.trailingAnchor.constraint(lessThanOrEqualTo: grip.trailingAnchor, constant: -4),
            repoRefLabel.centerYAnchor.constraint(equalTo: grip.centerYAnchor),

            // 26 pt squares, 3 pt inside the header's top and bottom and 4 pt inside the panel's
            // edge: clear of the outline, of its rounded corner and of the rule under the header
            copyButton.centerYAnchor.constraint(equalTo: strip.centerYAnchor),
            copyButton.trailingAnchor.constraint(equalTo: pinButton.leadingAnchor, constant: -2),
            copyButton.widthAnchor.constraint(equalToConstant: Self.buttonSide),
            copyButton.heightAnchor.constraint(equalToConstant: Self.buttonSide),
            pinButton.centerYAnchor.constraint(equalTo: strip.centerYAnchor),
            pinButton.trailingAnchor.constraint(equalTo: closeButton.leadingAnchor, constant: -2),
            pinButton.widthAnchor.constraint(equalToConstant: Self.buttonSide),
            pinButton.heightAnchor.constraint(equalToConstant: Self.buttonSide),
            closeButton.centerYAnchor.constraint(equalTo: strip.centerYAnchor),
            closeButton.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -4),
            closeButton.widthAnchor.constraint(equalToConstant: Self.buttonSide),
            closeButton.heightAnchor.constraint(equalToConstant: Self.buttonSide),

            // Reserve a row below the code only when a running editor can open it.
            webView.topAnchor.constraint(equalTo: strip.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            pageBottom,
            editorButtons.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -3),
            editorButtons.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 8),
        ])
        loading.install(over: webView)
        for edge in edges { edge.onResize = { [weak self] proposed in self.map { $0.onResize?($0, proposed) } } }
        // Under the header's buttons and the editors', which a press on them then reaches
        pinEdgeHandles(edges, to: root, below: copyButton)
        panel.contentView = root
        // The repository and commit lie on the grip and are no part of their own: over them the preview is named
        for (part, term) in [(root, .codePreview), (repoRefLabel, .codePreview), (pathButton, .pathButton), (linesButton, .linesButton), (copyButton, .copyButton),
                             (pinButton, .pinButton), (closeButton, .closeButton), (editorButtons, .editorButtons)] as [(NSView, UITerm)] { part.uiTerm = term }
    }

    /// Rebuild the row on reuse. Each editor gets its own icon and a VoiceOver action.
    func showEditors(_ choices: [(CodeEditor, NSImage)]) {
        for button in editorButtons.arrangedSubviews { button.removeFromSuperview() }
        editors = choices.map { $0.0 }
        pageBottom.constant = -editorHeight
        for (index, choice) in choices.enumerated() {
            let (editor, icon) = choice
            let button = EditorButton(image: icon, target: self, action: #selector(editorTapped(_:)))
            button.tag = index
            button.isBordered = false
            button.imageScaling = .scaleProportionallyDown
            button.helpText = "\(editor.name) で開く"
            button.setAccessibilityLabel(button.helpText)
            editorButtons.addArrangedSubview(button)
            button.widthAnchor.constraint(equalToConstant: Self.buttonSide).isActive = true
            button.heightAnchor.constraint(equalToConstant: Self.buttonSide).isActive = true
        }
    }

    @objc private func editorTapped(_ button: NSButton) {
        guard let content, editors.indices.contains(button.tag) else { return }
        onEditorPress?(editors[button.tag], content)
    }

    // MARK: showing

    /// Show `content` at `frame`: the header at once, the code as soon as the page has drawn it.
    ///
    /// The panel is on screen before its page has drawn: a page that is out of sight is not painted
    /// by WebKit and has no size to scroll in, so a panel that waited for its page would show the
    /// rows of the file it showed before for a moment. Until the page has painted, the code's place
    /// is the empty dark background the page paints itself.
    ///
    /// @param content - What to show.
    /// @param frame - Where, on screen.
    /// @param forward - True to come in front on the desktop the reader is looking at (a preview
    ///   that follows a link); false to stay where it is among the windows (a notice whose code arrived).
    func present(_ content: CodePreviewContent, at frame: NSRect, forward: Bool) {
        failureTimer?.cancel()
        loading.start()
        self.content = content
        // A drag in the file shown before ends with it (the page says so too, for the redraw)
        isDragging = false
        dragButtonUpSince = nil
        selection.reset()
        terminationsForRequest = 0
        shownWatchdog?.cancel()
        shownWatchdog = nil
        panel.title = content.link.path
        panel.setAccessibilityTitle(content.link.path)
        pathButton.text = content.link.path
        pathButton.helpText = "\(content.link.path) — GitHub で開く（\(content.link.owner)/\(content.link.repo) @ \(content.link.ref.prefix(12))）"
        repoRefLabel.stringValue = "\(content.link.owner)/\(content.link.repo)@\(content.link.ref.prefix(7))"
        let hasCode = content.notice == nil
        // A notice is two rows: a larger panel would show nothing more
        for edge in edges { edge.isHidden = !hasCode }
        linesButton.text = codeLinesLabel(content.link.lines)
        linesButton.isHidden = content.link.lines == nil
        linesButton.isInteractive = hasCode
        linesButton.help = hasCode ? "リンクの行に戻る" : ""
        linesButton.helpText = hasCode ? "リンクの行に戻る" : nil
        // The copy button: no feedback of the file shown before, what this one copies, and what it says it copies
        copyButton.endFlash()
        copyable = copyText(text: content.text, lines: content.link.lines, isNotice: content.notice != nil)
        let copyName = copyLabel(lines: content.link.lines, fileLines: codeLineCount(content.text))
        copyBaseLabel = copyName
        copyButton.helpText = copyToolTip(baseLabel: copyName, hasSelection: false)
        copyButton.setAccessibilityLabel(copyName)
        showCopyButton(copyable != nil)
        isDrawn = false
        webView.alphaValue = 0
        place(frame)

        requestID += 1
        let lines: Any = content.marked.map { [$0.lowerBound, $0.upperBound] } ?? NSNull()
        let valuesPayload: Any = content.values.isEmpty
            ? NSNull()
            : content.values.keys.sorted().map { [$0, content.values[$0] ?? ""] as [Any] }
        let noticeValue: Any = content.notice ?? NSNull()
        let noteValue: Any = (content.isValuesNote ? nil : content.note) ?? NSNull()
        let sourceValue: Any = content.valueSource?.rawValue ?? NSNull()
        let object: [String: Any] = [
            "id": requestID, "path": content.link.path, "text": content.text, "lines": lines,
            "open": [content.open.lowerBound, content.open.upperBound],
            "notice": noticeValue,
            "note": noteValue,
            "values": valuesPayload,
            "source": sourceValue,
        ]
        request = JSONSerialization.isValidJSONObject(object)
            ? (try? JSONSerialization.data(withJSONObject: object)).flatMap { String(data: $0, encoding: .utf8) }
                .map { "window.dwCode && dwCode(\($0))" }
            : nil

        // Concealed before it is ordered in: a preview that opens while the HUD is hidden never shows
        panel.setConcealed(exists(mirrorSuspendPath))
        if forward || !panel.isVisible { panel.orderFrontOnActiveSpace() }
        send()
    }

    /// Show the copy button, or hide it and let the grip reach the pin.
    ///
    /// @param shown - False when there is nothing to copy: the button is then neither on screen nor in
    ///   the accessibility tree.
    private func showCopyButton(_ shown: Bool) {
        copyButton.isHidden = !shown
        copyButton.setAccessibilityElement(shown)
        // The constraint that goes is let go first: the two together cannot both hold
        NSLayoutConstraint.deactivate(shown ? [gripToPin] : [gripToCopy])
        NSLayoutConstraint.activate(shown ? [gripToCopy] : [gripToPin])
    }

    /// Move or resize the panel without that counting as a drag by the reader.
    func place(_ frame: NSRect) {
        guard isValidPanelFrame(frame) else { return }
        placedOrigin = frame.origin
        panel.setFrame(frame, display: true)
        panel.invalidateShadow()
    }

    /// Hand the content to the page, loading the page first when it is not there.
    private func send() {
        guard let request else { return }
        armShownWatchdog(for: requestID)
        switch page {
        case .ready:
            webView.evaluateJavaScript(request)
        case .loading:
            // Sent when the page has loaded
            break
        case .none, .failed:
            page = .loading
            // Read access to the whole folder: the page loads highlight.js from `vendor/`
            loadingNavigation = webView.loadFileURL(URL(fileURLWithPath: codePagePath), allowingReadAccessTo: URL(fileURLWithPath: explainDir, isDirectory: true))
        }
    }

    /// Offer the GitHub link if the page has not sent its shown receipt within five seconds.
    private func armShownWatchdog(for id: Int) {
        shownWatchdog?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self, id == self.requestID, self.content != nil, !self.isDrawn else { return }
            self.pageFailed()
        }
        shownWatchdog = item
        scheduleShownTimeout(5, item)
    }

    /// The page has the content in its document: show the code once the page has painted it.
    private func reveal(_ id: Int) {
        shownWatchdog?.cancel()
        shownWatchdog = nil
        let lift = { [weak self] in
            guard let self, id == self.requestID, self.content != nil, !self.isDrawn else { return }
            guard !self.isShowingFailure else { return }
            self.loading.end()
            self.isDrawn = true
            self.webView.alphaValue = 1
        }
        // Two animation frames of the page: the first paints the new rows, by the second they are on screen
        webView.callAsyncJavaScript("await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))",
                                    arguments: [:], in: nil, in: .page) { _ in lift() }
        // A page that paints nothing now (its window is covered, the display sleeps) is not waited for
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.paintWait) { lift() }
    }

    /// Take the panel off the screen and empty it; it is spare from here.
    func dismiss() {
        failureTimer?.cancel()
        loading.end()
        content = nil
        copyable = nil
        copyBaseLabel = ""
        terminationsForRequest = 0
        shownWatchdog?.cancel()
        shownWatchdog = nil
        panel.title = ""
        panel.setAccessibilityTitle("")
        repoRefLabel.stringValue = ""
        // No timer of the copy button outlives what the panel showed
        copyButton.endFlash()
        request = nil
        // An answer of the page that is still on its way belongs to nothing now
        requestID += 1
        isDrawn = false
        isDragging = false
        dragButtonUpSince = nil
        chosenSize = nil
        isResizing = false
        setPinned(false)
        selection.reset()
        panel.orderOut(nil)
        // The page lets go of the file: a spare panel holds no megabyte of text
        if page == .ready {
            webView.evaluateJavaScript("window.dwCode && dwCode({ id: 0, path: '', text: '', lines: null, open: [1, 1], notice: ['', ''], note: null, values: null, source: null })")
        }
    }

    func setPinned(_ pinned: Bool) {
        isPinned = pinned
        pinButton.isActive = pinned
        pinButton.state = pinned ? .on : .off
        let label = pinned ? Self.unpinLabel : Self.pinLabel
        pinButton.helpText = label
        pinButton.setAccessibilityLabel(label)
        pinButton.setAccessibilityValue(NSNumber(value: pinned))
    }

    /// Out of the way while `dw click-xy` clicks, and while the reader has hidden the HUD. Called on every refresh tick.
    func refresh() {
        guard content != nil else { return }
        panel.setConcealed(exists(mirrorSuspendPath))
    }

    func applyZoom(_ zoom: CGFloat) { webView.pageZoom = zoom }

    /// Run a script in the preview's page.
    ///
    /// @param completion - Called with the script's value (nil when it failed).
    func evaluate(_ script: String, completion: ((Any?) -> Void)? = nil) {
        webView.evaluateJavaScript(script) { value, _ in completion?(value) }
    }

    /// End the selection drag the page reports, whose release never reached the page: the page stops
    /// its drag loop (`dwEndDrag('nobutton')`) and says so, the panel forgets the drag at once, and the
    /// web view is handed a release at the pointer's place. WebKit still holds the reader's press, whose
    /// release it never got either: that release ends it as the reader's own would have. Its selection
    /// drag ends and the selection stays as dragged (in the VM on 2026-12-08 the selection had the same
    /// length at the release, right after it and 0.4 s later), and its selection autoscroll ends, which
    /// runs while the pointer is outside the view, and over the scroll bars' strips when they show
    /// always (a Mac with a mouse only, or the setting), and would scroll on until the next mouse event.
    /// Pins nothing: only a release the page hears while the panel still has the drag does. Called by
    /// {@link CodePreviews} once the primary button has been up 0.3 s ({@link dragReleaseLost}).
    ///
    /// @param point - Where the pointer is on screen ({@link CodePreviews.pointer}).
    /// Advance this drag's lost-release clock and say whether 0.3 s have passed since the primary button
    /// was first seen up. Called by {@link CodePreviews.endLostDrags} on every tick while dragging.
    func isDragLost(buttonDown: Bool, now: TimeInterval) -> Bool {
        guard isDragging else {
            dragButtonUpSince = nil
            return false
        }
        let wasButtonUp = dragButtonUpSince != nil
        let lost = stepLostDrag(buttonUpSince: &dragButtonUpSince, buttonDown: buttonDown, now: now)
        if !wasButtonUp && dragButtonUpSince != nil {
            // Stop scrolling on first sight of button-up while keeping the 0.3 s window for a real release
            pauseDragScroll()
        }
        return lost
    }

    func endLostDrag(at point: NSPoint) {
        guard isDragging else { return }
        // Forgotten before the page can answer: the end it reports for the release below ('up') finds no drag here, and pins nothing
        isDragging = false
        dragButtonUpSince = nil
        evaluate("window.dwEndDrag && dwEndDrag('nobutton')")
        // It ends the press WebKit still holds, as the reader's release would have; a click WebKit may send for it
        // does nothing, because the page listens for none, and the page's mouseup finds no drag of its own
        guard let release = NSEvent.mouseEvent(with: .leftMouseUp, location: panel.convertPoint(fromScreen: point), modifierFlags: [],
                                               timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: panel.windowNumber,
                                               context: nil, eventNumber: 0, clickCount: 1, pressure: 0) else { return }
        webView.mouseUp(with: release)
    }

    /// Stop the page's drag scroll loop immediately when the HUD first sees the primary button up.
    func pauseDragScroll() {
        guard isDragging else { return }
        evaluate("window.dwStopDragScroll && dwStopDragScroll()")
    }

    @objc private func pinTapped() { onPin?(self) }
    @objc private func closeTapped() { onClose?(self) }

    /// The copy button was pressed: the code goes on the clipboard, and for 1.2 s the button shows, and
    /// its tooltip says, whether it went there ({@link CopyFeedback}). A failure keeps its tooltip until
    /// the next press or another file so looking back later still shows it failed. Its accessibility label
    /// still names what a press copies, and VoiceOver is told the result once.
    @objc private func copyTapped() {
        guard let copyable else { return }
        let feedback = CopyFeedback(wrote: onCopy?(copyable) ?? false)
        // The checkmark in the explainer's dark accent; the triangle of a failure in the system's yellow
        copyButton.flash(symbol: feedback.symbol, tint: feedback == .copied ? explainAccent : .systemYellow, helpText: feedback.label,
                         seconds: CopyFeedback.seconds, keepHelpText: feedback == .failed)
        onAnnounce?(feedback.label)
    }

    // MARK: window and page

    /// A move the HUD did not make is the reader's drag: the preview stays where they put it.
    func windowDidMove(_ notification: Notification) {
        guard content != nil, let placed = placedOrigin else { return }
        guard abs(panel.frame.minX - placed.x) > 1 || abs(panel.frame.minY - placed.y) > 1 else { return }
        placedOrigin = panel.frame.origin
        onDragged?(self)
    }

    /// The preview's page is `code.html` alone: never navigate to another local page or remote URL.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        decisionHandler(isAllowedCodePreviewURL(url, codePagePath: codePagePath) ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard navigation === loadingNavigation, !isShowingFailure else { return }
        page = .ready
        send()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if navigation === loadingNavigation { pageFailed() }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if navigation === loadingNavigation { pageFailed() }
    }

    /// The page's process ended: reload up to the per-request cap, then close so a crashing file cannot loop forever.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard !isShowingFailure else { return }
        page = .none
        // The page that reported the drag and selection is gone and will never report their end
        isDragging = false
        dragButtonUpSince = nil
        selection.reset()
        shownWatchdog?.cancel()
        shownWatchdog = nil
        guard content != nil else { return }
        terminationsForRequest += 1
        if shouldReloadAfterTermination(count: terminationsForRequest) {
            send()
        } else {
            pageFailed()
        }
    }

    /// Leave the GitHub link usable for four seconds when WebKit fails or never reports shown.
    private func pageFailed() {
        guard !isShowingFailure else { return }
        shownWatchdog?.cancel()
        shownWatchdog = nil
        loadingNavigation = nil
        page = .failed
        guard content != nil else { return }
        webView.alphaValue = 0
        loading.end(failure: NavigationRule.codeFailure)
        let id = requestID
        let item = DispatchWorkItem { [weak self] in
            guard let self, self.requestID == id, self.isShowingFailure else { return }
            self.onClose?(self)
        }
        failureTimer = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: item)
    }

    /// The page reports that it has drawn a file (`{type: "shown", id}`), what is selected in it, and
    /// when a selection drag in its code starts and ends (`{type: "drag", active, …}`).
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "selection":
            let reported = body["text"] as? String ?? ""
            selection.update(text: reported)
            if copyable != nil, !copyButton.hasFlashHelpText {
                copyButton.helpText = copyToolTip(baseLabel: copyBaseLabel, hasSelection: !reported.isEmpty)
            }
        case "drag":
            // Drop any press or release still queued from a file drawn before the current one
            guard content != nil, codePreviewMessageID(body["id"]) == requestID else { return }
            // What the page says is data: anything but a true `active` ends the drag
            let wasDragging = isDragging
            isDragging = (body["active"] as? Bool) == true
            dragButtonUpSince = nil
            // A drag begins: an activation or a click elsewhere from now on keeps Command-C from its release
            if isDragging { selection.dragBegan() }
            // Only a release ends a drag the way a reader lets go of a selection; a redraw or a lost release does not
            guard wasDragging, !isDragging, body["reason"] as? String == "up" else { return }
            // Where the button was let go, on screen; a place no page can hold is none (the HUD then reads the pointer)
            let place = codePreviewReleasePlace(x: body["x"], y: body["y"])
                .flatMap { webView.screenRect(ofPage: NSRect(origin: $0, size: .zero))?.origin }
            onRelease?(self, CodePreviewRelease(selected: (body["selected"] as? Bool) == true, place: place, text: body["text"] as? String))
        case "shown":
            guard !isShowingFailure, content != nil, codePreviewMessageID(body["id"]) == requestID else { return }
            reveal(requestID)
        default:
            break
        }
    }
}

/// The code previews of the HUD: at most one that follows the pointer and four that are pinned.
///
/// Why it exists: one place decides which panel shows which link. The rules are
/// {@link CodePreviewHover} (when) and {@link codePreviewFrame} (where); this class feeds them what
/// the explainer's page says about the pointer and applies their answers to the panels. Created and
/// owned by {@link HUD}, which calls {@link CodePreviews.tick} on its fast timer and
/// {@link CodePreviews.refresh} on every refresh tick.
final class CodePreviews {
    /// Where the pointer is on screen.
    ///
    /// Why it is a property: the preview check (hud-tests/preview) replaces it and {@link CodePreviews.clock},
    /// as the acting check replaces {@link HUD.actingClock}, so a rest of 0.3 s is stepped exactly
    /// instead of timed on a busy machine, and the user's own pointer plays no part.
    var pointer: () -> NSPoint = { NSEvent.mouseLocation }
    /// The clock of the previews, in seconds.
    var clock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    /// The mouse buttons held down now, as `NSEvent.pressedMouseButtons` counts them (1 is the primary).
    ///
    /// Why it is a property: the preview check replaces it, as it replaces {@link CodePreviews.pointer},
    /// so that a selection drag it hands the web view holds the button without the user's mouse.
    /// Read by {@link CodePreviews.tick} beside the page's own report of a drag.
    var buttons: () -> Int = { NSEvent.pressedMouseButtons }
    /// Opens a link in the browser. A property so that a check opens nothing.
    var open: (URL) -> Void = { NSWorkspace.shared.open($0) }
    /// The apps that run, each with its bundle id and its icon, read only for an editor of the list: the editors a
    /// preview offers and the one a click on a code link opens come from them.
    ///
    /// Why it is a property: the preview check passes an editor of its own, as no editor runs where it runs
    /// (the Cua VM, CI). Read by {@link CodePreviews.editorChoices} whenever a preview asks for its buttons, and by
    /// {@link CodePreviews.clickEditor} at a click and for a notice.
    var runningApps: () -> [(bundleID: String, icon: () -> NSImage?)] = {
        NSWorkspace.shared.runningApplications.compactMap { app in app.bundleIdentifier.map { ($0, { app.icon }) } }
    }
    /// Starts an editor at a file and line, once a press on its button or a click on a code link found the file,
    /// and says whether its launcher started. False tells {@link CodePreviews.openEditor} to say on the Status bar
    /// that the editor did not open; a launcher that starts and then fails says so itself when it ends.
    ///
    /// Why it is a property: the preview check records the file a press or a click opens instead of starting an
    /// editor. Called by {@link CodePreviews.openEditor} on the main thread.
    ///
    /// @param editor - The editor; its app has to run and keeps its own launcher, inside its bundle.
    /// @param file - The absolute path of the file.
    /// @param line - The 1-based line to open it at.
    lazy var startEditor: (CodeEditor, String, Int) -> Bool = { [weak self] editor, file, line in
        self?.launch(editor, file: file, line: line) ?? false
    }
    /// The pasteboard the copy buttons write to: the system's clipboard.
    ///
    /// Why it is a property: the preview check passes a pasteboard of its own
    /// (`NSPasteboard.withUniqueName()`), so its copy cases never write the user's clipboard. Written
    /// by {@link CodePreviews.copyToClipboard} as the HUD ships it.
    var pasteboard: NSPasteboard = .general
    /// Puts a text on {@link CodePreviews.pasteboard} as plain text, and says whether it took it. Used by
    /// the copy button of every preview.
    ///
    /// Why it is a property: the preview check passes one that fails, to see what a refused write shows.
    lazy var copyToClipboard: (String) -> Bool = { [weak self] text in
        guard let board = self?.pasteboard else { return false }
        return replaceClipboard(
            prepare: {
                let item = NSPasteboardItem()
                return item.setString(text, forType: .string) ? [item] : nil
            },
            snapshot: {
                let items: [NSPasteboardItem] = (board.pasteboardItems ?? []).compactMap { existing in
                    let copy = NSPasteboardItem()
                    var kept = false
                    for type in existing.types {
                        // Skip file-promise flavors so copying code never triggers another app's file export
                        guard !type.rawValue.hasPrefix("com.apple.pasteboard.promised-"),
                              type.rawValue != "NSFilesPromisePboardType",
                              type.rawValue != "Apple files promise pasteboard type",
                              let data = existing.data(forType: type) else { continue }
                        copy.setData(data, forType: type)
                        kept = true
                    }
                    return kept ? copy : nil
                }
                return items.isEmpty ? nil : items
            },
            clear: { board.clearContents() },
            write: { board.writeObjects($0) }
        )
    }
    /// Says a line to VoiceOver (what a press of a copy button did). Set by the HUD to its own
    /// {@link HUD.announce}; says nothing until then.
    var announce: (String) -> Void = { _ in }
    /// False in the preview check, which presses the button itself ({@link CodePreviews.mouseDown}):
    /// a click the user makes in another app while the check runs then closes nothing.
    var hearsClicks = true
    /// A preview's selection changed what Command-C may copy (see {@link HUD.updateCopyHotKey}).
    var onSelectionChange: (() -> Void)?
    /// Topmost window number at a screen point: a point inside a covered preview does not count as on it.
    var topWindowAt: (NSPoint) -> Int = { NSWindow.windowNumber(at: $0, belowWindowWithWindowNumber: 0) }
    /// The area of a screen a preview may take: {@link HUD.usableFrame}, handed over by the HUD at
    /// launch. The whole screen until then.
    var usableFrame: (NSScreen) -> NSRect = { $0.frame }

    private weak var explainer: Explainer?
    private weak var note: NotePanel?
    private var linkFromNote = false
    /// Every panel made so far, in use or spare: five at most.
    private(set) var panels: [CodePreviewPanel] = []
    /// The previews' windows, shown or spare, for Dimming ({@link HUD.updateDimming}).
    var panelsOnScreen: [NSPanel] { panels.map(\.panel) }
    /// The preview that follows the pointer.
    private(set) var unpinned: CodePreviewPanel?
    /// The pinned previews, the one pinned first at the front.
    private(set) var pinned: [CodePreviewPanel] = []
    /// The last code link under the pointer on either reading surface, with its box on screen.
    private(set) var link: (CodeLink, CGRect)?
    private var hover = CodePreviewHover()
    /// Hears a mouse-down in any app while there is a preview that such a click closes.
    private let clickWatcher = OutsideClickWatcher()
    /// True while every surface is out of sight (`dw click-xy` clicks, or the reader hid the HUD).
    private var isConcealed = false
    /// The explainer's page and whether its panel was wanted, at the last change it reported.
    private var lastPage = 0
    private var wasWanted = false
    /// When `explain/code/local.tsv`, `worktrees.tsv`, `clones.tsv` and the folder `local/` last changed, at the last
    /// refresh: the tables the editor buttons come from.
    private var editorTables: [Date?] = []
    /// The size of the reader's last drag of a border: the next preview of code opens at it, also after the HUD starts again
    /// ({@link codePreviewSizePath}). Nil until there was one, and after a reset.
    private(set) var readerSize = (try? String(contentsOfFile: codePreviewSizePath, encoding: .utf8)).flatMap(codePreviewSavedSize)

    /// The selections of the previews, for Command-C.
    var selections: [PageSelection] { panels.map(\.selection) }

    /// Listen to the explainer: which link its page has under the pointer, and when its page or its panel changes.
    func attach(to explainer: Explainer) {
        self.explainer = explainer
        explainer.onCodeLink = { [weak self] href, rect, values, source, pressed in
            self?.linkChanged(href: href, rect: rect, values: values, source: source, pressed: pressed)
        }
        explainer.onChange = { [weak self] pageLoaded in self?.explainerChanged(pageLoaded: pageLoaded) }
        explainer.onCleared = { [weak self] in self?.clearPagePreviews() }
        explainer.openInEditor = { [weak self] url in self?.openLinkInEditor(url, fromNote: false) ?? false }
    }

    /// Listen to the open Note in the same hover loop as the page.
    func attach(to note: NotePanel) {
        self.note = note
        note.onCodeLink = { [weak self] href, rect, pressed in self?.linkChanged(href: href, rect: rect, fromNote: true, pressed: pressed) }
        note.openInEditor = { [weak self] url in self?.openLinkInEditor(url, fromNote: true) ?? false }
        note.onNoteChange = { [weak self] in
            guard let self else { return }
            // The link and the rest waited on it belong to the Note that went: a link of the next Note starts over, also
            // when its page reports it before the next tick (issue 176)
            if self.linkFromNote {
                self.link = nil
                self.hover = CodePreviewHover()
            }
            if self.unpinned?.fromNote == true { self.closeUnpinned() }
        }
    }

    /// The user switched the Note or the Explainer: the previews that a surface opened go with it, pinned ones too.
    /// Called by {@link HUD.applySetting}.
    func surfaceSwitched() {
        for panel in panels where panel.content != nil && !settings.isOn(panel.fromNote ? "note.on" : "explain.on") { close(panel) }
        // A link under the pointer that waits for its rest went with its surface
        if !settings.isOn(linkFromNote ? "note.on" : "explain.on") { forgetPageLink() }
    }

    /// Clearing pages leaves Notes and their pins on screen.
    private func clearPagePreviews() {
        if !linkFromNote { link = nil }
        for panel in panels where panel.content != nil && !panel.fromNote { close(panel) }
    }

    /// A page said which link is under the pointer, or which one the reader pressed.
    ///
    /// What the page says is data: the `href` is read by {@link parseCodeLink}, which refuses
    /// everything but a file on github.com, and any optional `values` / `source` are validated by
    /// {@link parseCodeLinkValues} before they reach a preview.
    ///
    /// @param href - The link's `href` as the page wrote it; nil when the pointer is on no link.
    /// @param rect - The link's box on screen.
    /// @param values - Optional `[[row, text], ...]` debugger-style values from the page.
    /// @param source - Optional `"run" | "test" | "example"` provenance string from the page.
    /// @param fromNote - True for a link of the open Note, false for one of the Explainer's page.
    /// @param pressed - True at a press on the link: no preview shows for it until the pointer has left it.
    func linkChanged(href: String?, rect: CGRect, values: Any? = nil, source: Any? = nil, fromNote: Bool = false, pressed: Bool = false) {
        // A delayed exit from the other surface must not clear a newer link.
        if fromNote != linkFromNote {
            guard href != nil else { return }
            // Even the same link needs a fresh placement beside its new surface.
            if unpinned?.fromNote != fromNote { closeUnpinned() }
            hover = CodePreviewHover()
            linkFromNote = fromNote
        }
        // Also what a page said just before the user switched its surface off
        guard settings.isOn("explain.codePreview"), settings.isOn(fromNote ? "note.on" : "explain.on"),
              let href, let parsed = parseCodeLink(href) else {
            link = nil
            return
        }
        let validated = parseCodeLinkValues(values: values, source: source)
        let reported = parsed.withValues(validated.values, source: validated.source)
        link = (reported, rect)
        if pressed { hover.press(reported) }
    }

    /// One step of the fast timer: show the code of the link the pointer rests on, close the preview it
    /// left, end a selection drag whose release never reached its page, and end a selection's
    /// ownership of Command-C 10 s after the release that gave it.
    func tick() {
        // A selection let go outside its preview owns Command-C for 10 s: the HUD hears when they are over
        for panel in panels { panel.selection.expireCopyAfterRelease() }
        if buttons() & 1 == 0 { for panel in panels { panel.isResizing = false } }
        endLostDrags()
        keepHeadersInSight()
        guard settings.isOn("explain.codePreview") else { return }
        // While the surfaces are out of sight nothing shows and nothing closes; the waits start over afterwards
        guard !isConcealed else {
            _ = hover.step(now: clock(), point: pointer(), link: nil, unpinned: nil, pinned: [])
            return
        }
        let pt = pointer()
        // A preview shows its link for the Note or page it was opened from only: the same link in another one opens a
        // preview of its own, whose editor button opens the file that Note or page gave (issue 176). A pinned one of
        // another Note or page is no copy of it, and on such a link the one that follows the pointer gives way to it
        let origin = linkOrigin
        let following = unpinned.flatMap { panel in
            link == nil || panel.origin == origin ? panel.link.map { (panel.panel.frame, $0) } : nil
        }
        let isCovered = unpinned.map { panel in
            panel.panel.frame.contains(pt) && topWindowAt(pt) != panel.panel.windowNumber
        } ?? false
        // A selection drag in any preview (unpinned or pinned), as its page reported it, while the primary
        // button has stayed down: a drag out of a pinned preview holds hover off, and a lost end cannot hold it. A drag
        // of a border holds it off too
        let held = panels.contains { $0.isDragHeld || $0.isResizing } && buttons() & 1 == 1
        switch hover.step(now: clock(), point: pt, link: link, unpinned: following,
                          pinned: pinned.filter { $0.origin == origin }.compactMap(\.link), held: held, isCovered: isCovered) {
        case .none: break
        case let .show(link, anchor): show(link, anchor: anchor)
        case .closeUnpinned:
            if unpinned?.isShowingFailure != true { closeUnpinned() }
        }
    }

    /// Move a pinned preview whose header lies above the top of the HUD's usable frame down to it.
    ///
    /// Why it exists: in Default Layout the Status bar lies under the menu bar, and a pinned preview
    /// dragged up, or pinned there before the layout was chosen, had its header (path, copy, pin,
    /// close) under the bar. Only the top edge moves, and only while no button is held: a drag the
    /// reader still holds is theirs, and the preview drops under the bar when it is let go. Called on
    /// every tick.
    private func keepHeadersInSight() {
        // A held button is a drag (or a selection) still going on
        guard buttons() & 1 == 0 else { return }
        for panel in pinned {
            let frame = panel.panel.frame
            guard let screen = panel.panel.screen ?? NSScreen.main else { continue }
            let top = usableFrame(screen).maxY
            // Only a header above the usable frame's top is moved: one inside it stays where the reader put it
            guard frame.maxY > top + CGFloat(LayoutRule.tolerance) else { continue }
            panel.place(NSRect(x: frame.minX, y: top - frame.height, width: frame.width, height: frame.height))
        }
    }

    /// End the selection drags whose release never reached their page: the primary button has been up
    /// 0.3 s ({@link dragReleaseLost}) while a page still reports a drag, which would scroll on toward
    /// the edge the pointer was last near, the page's loop and WebKit's own autoscroll both. Each panel
    /// ends its page's drag and hands its web view a release at the pointer's place
    /// ({@link CodePreviewPanel.endLostDrag}). Called on every tick.
    private func endLostDrags() {
        let dragging = panels.filter(\.isDragging)
        guard !dragging.isEmpty else { return }
        let down = buttons() & 1 == 1
        let now = clock()
        for panel in dragging where panel.isDragLost(buttonDown: down, now: now) {
            panel.endLostDrag(at: pointer())
        }
    }

    /// Conceal the previews with the other surfaces, give a notice its code once `dw` has read it, let a notice say
    /// what a click does now, and give each preview the editor buttons the tables name once they change. Called on
    /// every refresh tick.
    func refresh() {
        isConcealed = hudHidden || exists(mirrorSuspendPath)
        // dw writes its tables while the Note or page is on screen: a preview that opened before asks again (issues 176 and 216)
        let tables = ["local.tsv", "worktrees.tsv", "clones.tsv", "local"].map { mtime("\(explainDir)/code/\($0)") }
        let tablesChanged = tables != editorTables
        editorTables = tables
        for panel in panels {
            guard let content = panel.content else { continue }
            panel.refresh()
            if tablesChanged { askForEditors(panel, content: content) }
            // A notice is read again while it shows: `dw` may still have been reading when the reader came to the link, and
            // the file and the editor its second row speaks of come and go (issue 215)
            guard content.notice != nil else { continue }
            let next = self.content(for: content.link, anchor: content.anchor, origin: panel.origin)
            if next.notice != content.notice {
                panel.showEditors(editorChoices(content.link, origin: panel.origin))
                present(next, in: panel, forward: false)
            } else {
                // Another editor than the one the row names came or went: its icon with it
                askForEditors(panel, content: content)
            }
        }
    }

    /// Give a preview the editor buttons the tables and the running apps name now ({@link CodeEditor.buttonsChange}); one whose
    /// row appears or goes takes its new height.
    private func askForEditors(_ panel: CodePreviewPanel, content: CodePreviewContent) {
        let choices = editorChoices(content.link, origin: panel.origin)
        guard CodeEditor.buttonsChange(from: panel.editors.map(\.bundleID), to: choices.map(\.0.bundleID), underCode: content.notice == nil) else { return }
        panel.showEditors(choices)
        panel.place(frame(for: content, in: panel))
    }

    /// The explainer loaded a page, or its panel was shown or put away.
    ///
    /// @param pageLoaded - True when a page was loaded (another one, or the same one written again).
    func explainerChanged(pageLoaded: Bool) {
        guard let explainer else { return }
        let page = explainer.shown
        let wanted = page > 0 && explainer.isOn && settings.isOn("explain.visible")
        if page == 0 {
            // The pages were cleared: nothing of them stays
            if lastPage != 0 { clearPagePreviews() }
            // The panel says so on every tick: the rest a preview waits on does not start over here, or it never ends
            if !linkFromNote { link = nil }
        } else if pageLoaded || (wasWanted && !wanted) {
            // The link the pointer was on is gone with its page; what the reader pinned stays
            if !linkFromNote { forgetPageLink() }
            if unpinned?.fromNote == false { closeUnpinned() }
        }
        lastPage = page
        wasWanted = wanted
    }

    /// Forget the link and the rest waited on it: a link of the next page starts over, also when the page
    /// reports it before the next tick, as a Note's does (issue 176).
    private func forgetPageLink() {
        link = nil
        hover = CodePreviewHover()
    }

    /// The "explain.codePreview" setting changed: switched off, every preview closes; switched on, recheck the link under the pointer.
    func settingChanged() {
        if settings.isOn("explain.codePreview") {
            explainer?.evaluate("window.dwRecheckCodeLink && dwRecheckCodeLink()")
            note?.evaluate("window.dwRecheckCodeLink && dwRecheckCodeLink()")
            return
        }
        link = nil
        closeAll()
    }

    /// The zoom of the reading surfaces changed: pinned previews keep their top-left corner; an unpinned
    /// preview is re-placed so zooming never covers the link it follows.
    func applyZoom() {
        let zoom = CGFloat(settings.value("explain.zoom"))
        for panel in panels {
            panel.applyZoom(zoom)
            guard let content = panel.content else { continue }
            panel.place(frame(for: content, in: panel))
        }
    }

    /// A mouse button went down somewhere, in any app: outside the preview that follows the pointer, that closes it.
    /// Concealed previews (`dw click-xy`, hidden HUD) are never closed by clicks performed while out of sight.
    func mouseDown() {
        guard !isConcealed, !hudHidden, !exists(mirrorSuspendPath),
              let panel = unpinned, !panel.panel.frame.contains(pointer()) else { return }
        close(panel)
    }

    func closeUnpinned() {
        if let panel = unpinned { close(panel) }
    }

    func closeAll() {
        for panel in panels where panel.content != nil { close(panel) }
    }

    // MARK: showing and pinning

    /// What the preview of a link read from `origin` shows now ({@link CodePreviews.content}), its notice with what a click on
    /// that link does.
    private func content(for link: CodeLink, anchor: CGRect, origin: String?) -> CodePreviewContent {
        Self.content(for: link, anchor: anchor) { self.clickEditor(url: link.url, link: link, file: Self.localFile(link, origin: origin)) }
    }

    /// Read what a link's preview shows from what `dw explain` kept: the file, or why there is none.
    ///
    /// The index and the file are read anew each time, both small. The file's name comes from the
    /// index and is taken only in the form `dw` gives it ({@link codeEntry}), so nothing outside
    /// `explain/code/files/` is read.
    ///
    /// @param link - The link the pointer rests on.
    /// @param anchor - Its box on screen.
    /// @param editor - The editor a click on the link opens now, asked for a notice alone; none without it.
    /// @returns The file opened at its linked lines, or the notice for its status.
    static func content(for link: CodeLink, anchor: CGRect, editor: () -> CodeEditor? = { nil }) -> CodePreviewContent {
        func notice(_ first: String, kept: String? = nil) -> CodePreviewContent {
            CodePreviewContent(link: link, anchor: anchor, text: "", kept: kept, open: 1...2, marked: nil,
                               notice: [first, CodePreviewNotice.second(editor: editor())], note: nil,
                               isValuesNote: false, values: [:], valueSource: nil)
        }
        switch codeEntry(key: link.key, index: readPlainFile(atPath: codeIndexPath, maxBytes: 4_194_304)) {
        case .absent:
            return notice(CodePreviewNotice.first(status: nil))
        case let .unreadable(status):
            return notice(CodePreviewNotice.first(status: status))
        case let .ok(file):
            // The index says the file was kept: one that is gone, non-regular, too large or no text reads as not read
            guard let data = readPlainFile(atPath: "\(codeFilesDir)/\(file)", maxBytes: codeFileLimit), !data.isEmpty,
                  let raw = String(data: data, encoding: .utf8) else { return notice(CodePreviewNotice.first(status: "unread")) }
            let fileLines = codeLineCount(raw)
            if fileLines > CodePreviewLayout.maxRows { return notice(CodePreviewNotice.tooManyRows(fileLines: fileLines), kept: raw) }
            let noteInfo = codePreviewNote(lines: link.lines, fileLines: fileLines, values: link.values, source: link.valueSource)
            let activeValues = (noteInfo?.isValues == true) ? link.values.filter { $0.key >= 1 && $0.key <= fileLines } : [:]
            let activeSource = activeValues.isEmpty ? nil : (link.valueSource ?? .example)
            return CodePreviewContent(link: link, anchor: anchor, text: raw, kept: raw,
                                      open: codePreviewRows(lines: link.lines, fileLines: fileLines),
                                      marked: codePreviewMarked(lines: link.lines, fileLines: fileLines), notice: nil,
                                      note: noteInfo?.text, isValuesNote: noteInfo?.isValues ?? false,
                                      values: activeValues, valueSource: activeSource)
        }
    }

    /// A page only supplies a code link. Resolve the editor destination from dw's
    /// private cache whenever the link opens, a button is pressed or the link is clicked: the table of the Note or
    /// page the link was read from first ({@link codeLocalTable}), then the last pair given, then the worktrees and
    /// the clones.
    private static func localFile(_ link: CodeLink, origin: String?) -> CodeLinkFile? {
        func table(_ name: String) -> String {
            guard let data = readPlainFile(atPath: "\(explainDir)/code/\(name).tsv", maxBytes: 4_194_304) else { return "" }
            return String(decoding: data, as: UTF8.self)
        }
        let own = origin.flatMap(codeLocalTable).map(table) ?? ""
        return link.localSource(clones: table("clones"), local: table("local"), worktrees: table("worktrees"), own: own)
    }

    /// Where the link under the pointer was read.
    private var linkOrigin: String? { origin(fromNote: linkFromNote) }

    /// What a surface shows now, as its `--local` table is named: the open Note or the Explainer's page on screen.
    private func origin(fromNote: Bool) -> String? {
        guard fromNote else { return explainer.map { "page-\($0.shown)" } }
        guard let id = note?.currentID, !id.isEmpty else { return nil }
        return "note-\(id)"
    }

    /// The editor a click on a URL opens now, or nil for GitHub: the one answer behind a click on a link and behind the
    /// second row of a notice, so the two cannot differ ({@link codeLinkClickEditor}).
    ///
    /// @param url - The URL clicked, or the link's own for a notice.
    /// @param link - The link the page reported.
    /// @param file - That link's file on this Mac now ({@link CodePreviews.localFile}); nil when it has none.
    private func clickEditor(url: String, link: CodeLink, file: CodeLinkFile?) -> CodeEditor? {
        codeLinkClickEditor(url: url, link: link, localFile: file?.path,
                            running: runningApps().map(\.bundleID), last: lastCodeEditor)
    }

    /// The editors a click or a press can open, first the one a click opens. A hover only reads the list
    /// and icons. No file goes to an editor until a press or a click.
    ///
    /// An editor whose app gives no icon keeps its button, with the generic application icon: the list is made as
    /// the one {@link codeLinkClickEditor} takes its first editor from is. The buttons are read when the preview
    /// opens and when a table changes, and under a notice at every refresh. They stay as they are under code when another
    /// editor comes to the front, starts or quits: a button that moves under the pointer gets the wrong press. A click reads the
    /// running editors anew, so it can open another one than the first button then.
    private func editorChoices(_ link: CodeLink, origin: String?) -> [(CodeEditor, NSImage)] {
        guard Self.localFile(link, origin: origin) != nil else { return [] }
        let apps = runningApps()
        return CodeEditor.running(apps.map(\.bundleID), last: lastCodeEditor).map { editor in
            (editor, apps.first(where: { $0.bundleID == editor.bundleID })?.icon() ?? NSWorkspace.shared.icon(for: .applicationBundle))
        }
    }

    /// What the Status bar says when an editor did not open.
    private static func openFailure(_ editor: CodeEditor) -> String { "\(editor.name) で開けませんでした" }

    /// Read the file and look for the linked code off the HUD thread, then hand the absolute path and the place
    /// ({@link codeEditorPlace}) to the selected running app ({@link CodePreviews.startEditor}). A stale button or a failed
    /// launcher gets a notice. Called for a press on an editor button and for a click on a code link.
    ///
    /// @param file - The link's file as the press or the click found it; nil when a button outlived its file. It is not looked up
    ///   again: `dw` can write its tables in between, and the file that made the click an editor's is the one to open.
    private func openEditor(_ editor: CodeEditor, content: CodePreviewContent, file: CodeLinkFile?) {
        let failure = Self.openFailure(editor)
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let file, FileManager.default.isReadableFile(atPath: file.path) else {
                DispatchQueue.main.async { [weak self] in self?.note?.showNotice(failure) }
                return
            }
            let local = readPlainFile(atPath: file.path, maxBytes: codeFileLimit).flatMap { String(data: $0, encoding: .utf8) }
            let place = codeEditorPlace(kept: content.kept, lines: content.link.lines, local: local,
                                        isAtTheLinksCommit: file.hasCheckedOut(content.link.ref),
                                        mayBeAnotherBranch: file.folder != nil && !file.isOnTheLinksBranch)
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                guard startEditor(editor, file.path, place.line) else { note?.showNotice(failure); return }
                if let notice = place.notice { note?.showNotice(notice) }
            }
        }
    }

    /// A click on a link of the Explainer's page or of a Note: open the file in the editor the click names,
    /// the way that editor's button does.
    ///
    /// Why it exists: a click on a code link opened GitHub, and the editor was two steps away: a hover, a
    /// wait and a press on a small icon. The surface asks first ({@link Explainer.openInEditor},
    /// {@link NotePanel.openInEditor}); whether it is a click for an editor is {@link CodePreviews.clickEditor}'s
    /// decision, from the link the page reported last ({@link CodePreviews.link}, which is none while
    /// "explain.codePreview" is off). The page reports the link at the press, before WebKit asks about the click, so that
    /// is the link clicked also right after a scroll, a page load or a Note change (issue 218). The file is looked up
    /// for the surface that was clicked: a page and a Note can hold the same link, each with a `--local` file of its
    /// own. The file and its rows are read anew, as for a press.
    ///
    /// @param url - The URL clicked, as WebKit hands it over.
    /// @param fromNote - True for a click in the open Note, false for one in the Explainer's page.
    /// @returns True when the click went to an editor, or failed to and said so on the Status bar: the
    ///   surface then opens nothing. False when the surface opens the URL.
    func openLinkInEditor(_ url: URL, fromNote: Bool) -> Bool {
        guard let (clicked, anchor) = link else { return false }
        let file = Self.localFile(clicked, origin: origin(fromNote: fromNote))
        guard let editor = clickEditor(url: url.absoluteString, link: clicked, file: file) else { return false }
        openEditor(editor, content: Self.content(for: clicked, anchor: anchor), file: file)
        return true
    }

    /// Start the editor's own launcher at the file and line, and bring the editor forward.
    ///
    /// @returns False when the editor does not run or its launcher did not start. A launcher that starts and then
    ///   fails gets its notice here, when it ends.
    private func launch(_ editor: CodeEditor, file: String, line: Int) -> Bool {
        guard let app = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == editor.bundleID }),
              !app.isTerminated, let bundle = app.bundleURL else { return false }
        let task = Process()
        task.executableURL = bundle.appendingPathComponent(editor.launcher.path)
        task.arguments = editor.arguments(file: file, line: line)
        // An editor terminal can set this to route any CLI to its own remote window.
        var environment = ProcessInfo.processInfo.environment
        environment.removeValue(forKey: "VSCODE_IPC_HOOK_CLI")
        task.environment = environment
        task.standardInput = FileHandle.nullDevice
        task.standardOutput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        task.terminationHandler = { [weak self] process in
            if process.terminationStatus != 0 {
                DispatchQueue.main.async { [weak self] in self?.note?.showNotice(Self.openFailure(editor)) }
            }
        }
        do {
            try task.run()
            // Some launchers reuse a hidden window without activating its app.
            app.activate(options: [])
            return true
        } catch {
            return false
        }
    }

    /// Show a link's code in the preview that follows the pointer, in place of what it showed.
    private func show(_ link: CodeLink, anchor: CGRect) {
        // A state folder written by an older `dw` has no page for the preview
        guard exists(codePagePath) else { return }
        let content = self.content(for: link, anchor: anchor, origin: linkOrigin)
        let panel = unpinned ?? sparePanel()
        unpinned = panel
        panel.fromNote = linkFromNote
        panel.origin = linkOrigin
        panel.showEditors(editorChoices(link, origin: panel.origin))
        present(content, in: panel, forward: true)
        hearClicks()
    }

    /// Show `content` in a panel, code at the size the reader chose last. Called for a link's preview, and for a notice whose
    /// code arrived.
    private func present(_ content: CodePreviewContent, in panel: CodePreviewPanel, forward: Bool) {
        panel.chosenSize = content.notice == nil ? readerSize : nil
        var content = content
        if panel.chosenSize != nil {
            let zoom = CGFloat(settings.value("explain.zoom"))
            let aroundTheCode = CodePreviewLayout.header + panel.editorHeight + (content.note == nil ? 0 : CodePreviewLayout.row * zoom)
            content.open = codePreviewOpened(content.open, marked: content.marked,
                                             height: frame(for: content, in: panel).height - aroundTheCode, zoom: zoom)
        }
        panel.present(content, at: frame(for: content, in: panel), forward: forward)
    }

    /// The reader drags an edge or a corner of a preview: only that side moves, the preview is pinned as by a drag of its
    /// header, and its size is kept for the next ones.
    private func resize(_ panel: CodePreviewPanel, to proposed: NSRect) {
        guard let content = panel.content, content.notice == nil, let screen = panel.panel.screen ?? NSScreen.main else { return }
        let least = CGSize(width: CodePreviewLayout.minWidth, height: leastHeight(of: content, in: panel))
        let frame = codePreviewDragged(proposed, from: panel.panel.frame, least: least, usable: usableFrame(screen))
        panel.place(frame)
        panel.isResizing = true
        panel.chosenSize = frame.size
        readerSize = frame.size
        try? "\(frame.width),\(frame.height)".write(toFile: codePreviewSizePath, atomically: true, encoding: .utf8)
        pin(panel)
    }

    /// Settings → explainer → reset: the next preview has its computed size again. One on screen keeps the size it has.
    func forgetReaderSize() {
        readerSize = nil
        try? FileManager.default.removeItem(atPath: codePreviewSizePath)
    }

    /// The least height of a preview: 3 rows of code or the 2 of a notice, and the row of editor buttons when there is one.
    private func leastHeight(of content: CodePreviewContent, in panel: CodePreviewPanel) -> CGFloat {
        codePreviewHeight(rows: content.minRows, zoom: CGFloat(settings.value("explain.zoom"))) + panel.editorHeight
    }

    /// Hear every mouse-down from here on, in any app: one outside the preview that follows the pointer closes it.
    private func hearClicks() {
        guard hearsClicks else { return }
        clickWatcher.start(isInside: { [weak self] in self?.unpinned?.panel.frame.contains($0) == true },
                           onOutside: { [weak self] in self?.mouseDown() })
    }

    /// Where a preview goes: beside the explainer when it follows a link, where the reader has it when it is pinned.
    private func frame(for content: CodePreviewContent, in panel: CodePreviewPanel) -> NSRect {
        let zoom = CGFloat(settings.value("explain.zoom"))
        let current = panel.panel.frame
        let owner = panel.fromNote ? note?.panel : explainer?.panel
        let least = leastHeight(of: content, in: panel)
        // The size the reader chose, as far as there is room for it, else the computed one
        func size(room: CGFloat, visible: CGRect, most: CGSize) -> CGSize {
            if let chosen = panel.chosenSize { return codePreviewChosenSize(chosen, most: most, minHeight: least) }
            var size = codePreviewSize(rows: content.rows, zoom: zoom, visible: visible, room: room, minRows: content.minRows)
            size.height += panel.editorHeight
            return size
        }
        guard !panel.isPinned, let owner, let visible = (owner.screen ?? NSScreen.main).map(usableFrame) else {
            let visible = (panel.panel.screen ?? NSScreen.main).map(usableFrame) ?? current
            return codePreviewResized(current, to: size(room: current.width, visible: visible, most: visible.size), visible: visible)
        }
        let beside = owner.frame
        let room = codePreviewRoom(explainer: beside, visible: visible).room
        let size = size(room: room, visible: visible, most: CGSize(width: room, height: visible.height - 2 * CodePreviewLayout.gap))
        // The page's fallback can cover its other rows. Leave every row of a Note clear.
        if panel.fromNote, codePreviewRoom(explainer: beside, visible: visible).side == nil {
            return popupFrame(size: size, anchor: beside, visible: visible, sides: [.below, .above],
                              gap: CodePreviewLayout.gap, minHeight: 0)
        }
        return codePreviewFrame(size: size, link: content.anchor,
                                firstLinkedRowOffset: codePreviewRowOffset(rowsAbove: content.rowsAboveLinked, zoom: zoom),
                                explainer: beside, visible: visible, taken: pinned.map(\.panel.frame), minHeight: least)
    }

    /// A panel that shows nothing: one made before, or a new one.
    private func sparePanel() -> CodePreviewPanel {
        if let spare = panels.first(where: { $0.content == nil }) { return spare }
        let panel = CodePreviewPanel()
        panel.onPin = { [weak self] in self?.pinPressed($0) }
        panel.onEditorPress = { [weak self, weak panel] in
            self?.openEditor($0, content: $1, file: Self.localFile($1.link, origin: panel?.origin))
        }
        panel.onClose = { [weak self] in self?.close($0) }
        panel.onDragged = { [weak self] in self?.pin($0) }
        panel.onResize = { [weak self] in self?.resize($0, to: $1) }
        panel.onOpen = { [weak self] link in
            // Rebuilt from the link's parts: never the text the page handed over
            if let url = URL(string: link.url) { self?.open(url) }
        }
        panel.onRelease = { [weak self] panel, release in self?.released(panel, release) }
        panel.onCopy = { [weak self] text in self?.copyToClipboard(text) ?? false }
        panel.onAnnounce = { [weak self] line in self?.announce(line) }
        panel.selection.onChange = { [weak self] in self?.onSelectionChange?() }
        // A selection's ownership of Command-C after a release is timed on the previews' clock, which the check holds
        panel.selection.clock = { [weak self] in self?.clock() ?? ProcessInfo.processInfo.systemUptime }
        panel.selection.pasteboard = { [weak self] in self?.pasteboard ?? .general }
        panels.append(panel)
        return panel
    }

    /// The pin of a preview was pressed: an unpinned one stays, a pinned one follows the pointer again.
    private func pinPressed(_ panel: CodePreviewPanel) {
        guard panel.isPinned else { pin(panel); return }
        // The preview that followed the pointer goes: there is one such preview at most
        closeUnpinned()
        pinned.removeAll { $0 === panel }
        panel.setPinned(false)
        unpinned = panel
        hearClicks()
    }

    /// A selection drag in a preview ended with the release of the button: let go outside the preview
    /// with text selected ({@link pinsOnRelease}), the preview that follows the pointer is pinned, and
    /// the selection owns Command-C for 10 s with the pointer where it is, in a pinned preview too
    /// ({@link PageSelection.ownCopyAfterRelease}). A release inside, or with nothing selected, changes nothing.
    /// Inside or outside is where the button was let go, as the page says, and the text the release
    /// left is the selection's at once, before the page's own report of it 60 ms later.
    ///
    /// @param release - What the page's end message says of the release.
    private func released(_ panel: CodePreviewPanel, _ release: CodePreviewRelease) {
        // Where the button was let go; the pointer only when the page gave no place it can hold
        let place = release.place ?? pointer()
        guard pinsOnRelease(inside: panel.panel.frame.contains(place), selectionEmpty: !release.selected) else { return }
        // The preview that follows the pointer is kept without evicting explicitly pinned previews
        if unpinned === panel { pin(panel, fromRelease: true) }
        // The text the release left: Command-C can copy it before the page's own report of the selection
        if let text = release.text, !text.isEmpty { panel.selection.update(text: text) }
        // Copying is why the selection is kept: Command-C reaches it before the pointer is back on the preview
        panel.selection.ownCopyAfterRelease()
    }

    /// Keep the preview that follows the pointer: it stays until its ✕ is pressed.
    private func pin(_ panel: CodePreviewPanel, fromRelease: Bool = false) {
        guard unpinned === panel else { return }
        unpinned = nil
        clickWatcher.stop()
        panel.setPinned(true)
        pinned.append(panel)
        // One more than the limit: the one pinned first goes (never evicted by a selection release)
        while shouldEvictOldestPin(pinnedCount: pinned.count, fromRelease: fromRelease) { close(pinned[0]) }
    }

    private func close(_ panel: CodePreviewPanel) {
        if unpinned === panel {
            unpinned = nil
            clickWatcher.stop()
        }
        pinned.removeAll { $0 === panel }
        panel.dismiss()
    }
}
