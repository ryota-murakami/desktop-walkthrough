// Explainer of the HUD: explanations too long for the one-line bar (Markdown text, tables,
// diagrams, code). `dw explain <file.md>` writes each one as a page; this panel shows the newest
// and lets the reader page back through the earlier ones.
import AppKit
import WebKit

/// Pages written by `dw explain`: `pages/NNN.html`, their list in `index.json`, the libraries in `vendor/`.
let explainDir = "\(stateDir)/explain"
/// `{"current": N, "pages": [{"n", "title", "step", "file"}]}`, rewritten by `dw explain` for every page. A stacked
/// page also has `over`, `asked` and `selection` ({@link ExplainPage}).
let explainIndexPath = "\(explainDir)/index.json"
/// Latest page render report: `{"page", "buildId"?, "diagrams", "errors"}` (kept for compatibility).
let explainRenderedPath = "\(explainDir)/rendered.json"
/// Per-build render reports (`<buildId>.json`) so parallel `dw explain` calls never erase or cross-consume confirmations.
let explainRenderedDir = "\(explainDir)/rendered"
/// The page the reader has before them and the one under every stacked page, `7 4`; `0 0` without a page. Written by the
/// HUD, read by `dw`: a page corrected elsewhere is drawn when the reader opens it, and 次へ is about the second one.
let explainOnScreenPath = "\(explainDir)/on-screen"
/// Written by `dw explain --clear`: a changed value means every page was cleared between two ticks.
let explainClearedPath = "\(explainDir)/.dw-cleared"

/// Path of the per-build rendered report for `buildId`, or nil when `buildId` is empty, too long,
/// or holds anything outside ASCII letters, digits, hyphens and underscores.
///
/// Why it exists: the page runs in WebKit and its `rendered` message is untrusted data, so `buildId`
/// is validated before it becomes a file name under {@link explainRenderedDir}. Called by
/// {@link Explainer.userContentController} on every `rendered` message.
///
/// @param buildId - The `buildId` echoed by `explainer/page.html` in its `rendered` report.
/// @param directory - Folder for per-build reports (defaults to {@link explainRenderedDir}).
/// @returns Absolute path `<directory>/<buildId>.json`, or nil when `buildId` is invalid.
func explainRenderedReportPath(forBuildId buildId: String, in directory: String = explainRenderedDir) -> String? {
    guard !buildId.isEmpty, buildId.utf8.count <= 128 else { return nil }
    for byte in buildId.utf8 {
        let isUpper = byte >= 65 && byte <= 90
        let isLower = byte >= 97 && byte <= 122
        let isDigit = byte >= 48 && byte <= 57
        let isPunct = byte == 45 || byte == 95
        if !(isUpper || isLower || isDigit || isPunct) { return nil }
    }
    return "\(directory)/\(buildId).json"
}
/// Explainer frame chosen by dragging ("x,y,width,height" in screen points).
let explainFramePath = "\(stateDir)/explain-frame"
/// `dw explain --hide` / `--show` / `--back` leave "hide", "show" or "back" here: the agent steps the
/// panel aside while the app is the thing to watch (hidden, or behind the app's window like any
/// other window), and brings it back. Applied once, then removed.
let explainVisibilityRequestPath = "\(explainDir)/visibility-request"
/// There while {@link Explainer.isAside}, for `dw` (`dialogIsForPage`, packages/dw/src/note/shown.ts).
let explainAsidePath = "\(explainDir)/aside"

/// Panel that never takes keyboard focus, and still comes forward when clicked.
///
/// Why it exists: the reader scrolls and clicks in the explainer while the agent drives another
/// app with shortcuts; a key window here would receive those keys instead of the app. A window
/// that cannot become key is not raised by a click, so the panel raises itself: it stacks with the
/// other apps' windows like an ordinary window (click it and it is in front, click the app and the
/// app is in front).
final class ReadingPanel: NSPanel {
    /// Called on every click in the panel, after it came forward. The HUD sends the Dialog
    /// behind the panel here ({@link HUD.tuckDialog}).
    var onMouseDown: (() -> Void)?

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown {
            orderFrontRegardless()
            onMouseDown?()
        }
        super.sendEvent(event)
    }
}

/// Web view whose first click acts even though its panel is never the key window.
final class ReadingWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    /// A rectangle of the page on screen.
    ///
    /// Why it exists: the explainer's code links and a code preview's release give places in CSS px
    /// of the page's view; the HUD needs them in screen points. One conversion for both. Called by
    /// Explainer.screenRect and {@link CodePreviewPanel} for a release's place.
    ///
    /// @param rect - In CSS px of the page's view, from its top-left corner.
    /// @returns The rectangle in screen points (bottom-left origin); nil when the view is in no window.
    func screenRect(ofPage rect: NSRect) -> NSRect? {
        guard let window else { return nil }
        // CSS pixels times the zoom are the web view's points, counted from its top-left corner
        let zoom = pageZoom
        let inView = NSRect(x: rect.minX * zoom, y: rect.minY * zoom, width: rect.width * zoom, height: rect.height * zoom)
        return window.convertToScreen(convert(inView, to: nil))
    }
}

/// Tells the page of the explainer where the pointer is, for its hover links (explainer/page.html).
///
/// Why it exists: WebKit follows the pointer only in the key window, which a reading panel never is
/// ({@link ReadingPanel}). Its own tracking area is off there, and a move handed to the web view all
/// the same does not reach the page: it hears clicks and no move (probe of 2026-11-30). An
/// always-active tracking area, as the handles have ({@link HoverCursorView}), reports each move
/// instead: `dwPointer(x, y)` in the page's own coordinates, `dwPointer()` once the pointer is gone. A
/// page built before its hover links has no such function and hears nothing.
final class PagePointer: NSResponder {
    private weak var webView: WKWebView?
    /// True from the first report of the pointer over the page until the page was told that it is gone.
    private var isOver = false
    /// Whether something of the HUD lies over the page at a point of its view (a stacked page, the Explain button): a
    /// tracking area hears the pointer there all the same.
    var isCovered: (NSPoint) -> Bool = { _ in false }
    /// The newest report, held while the page takes the one before: a fast pointer queues up none.
    private var waiting: String?
    private var isReporting = false

    init(webView: WKWebView) {
        self.webView = webView
        super.init()
        webView.addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect], owner: self))
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func mouseEntered(with event: NSEvent) { mouseMoved(with: event) }
    override func mouseMoved(with event: NSEvent) {
        guard let webView else { return }
        let place = webView.convert(event.locationInWindow, from: nil)
        guard !isCovered(place) else {
            if isOver { leave() }
            return
        }
        isOver = true
        report("\(place.x / webView.pageZoom), \(place.y / webView.pageZoom)")
    }
    override func mouseExited(with event: NSEvent) { leave() }

    /// Tell the page that the pointer is gone when no event said so: another window came over the
    /// panel, or the panel was hidden. Called by {@link Explainer.refresh} on every refresh tick.
    func checkPresence() {
        guard isOver, let panel = webView?.window else { return }
        let onTop = panel.isVisible && panel.alphaValue > 0
            && NSWindow.windowNumber(at: NSEvent.mouseLocation, belowWindowWithWindowNumber: 0) == panel.windowNumber
        if !onTop { leave() }
    }

    /// The pointer is gone from the page. Also called when a stacked page comes to lie over it.
    func leave() {
        isOver = false
        report("")
    }

    private func report(_ place: String) {
        guard !isReporting else { waiting = place; return }
        isReporting = true
        webView?.evaluateJavaScript("window.dwPointer && dwPointer(\(place))") { [weak self] _, _ in
            guard let self else { return }
            self.isReporting = false
            guard let next = self.waiting else { return }
            self.waiting = nil
            self.report(next)
        }
    }
}

/// Added to every page of a reading surface: the page says what is selected (`{type: "selection",
/// text}` on the `dw` channel) whenever that changes. Added by the HUD and not written in the page
/// templates, so pages rendered by an older version report it too.
private let selectionReportScript = """
(() => {
  let timer = 0;
  const SKIP = '.val, .val-source, .num, #note, .copy, .rd-mark, #rd-go';
  const touchesValues = (range) => {
    const anc = range.commonAncestorContainer;
    const el = anc && anc.nodeType === 1 ? anc : anc && anc.parentElement;
    if (el && el.closest && el.closest(SKIP)) return true;
    const nodes = (el || document).querySelectorAll('.val, .val-source');
    for (let j = 0; j < nodes.length; j++) {
      if (range.intersectsNode(nodes[j])) return true;
    }
    return false;
  };
  const cleanText = () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return '';
    let needsClean = false;
    for (let i = 0; i < sel.rangeCount; i++) {
      if (touchesValues(sel.getRangeAt(i))) { needsClean = true; break; }
    }
    if (!needsClean) return String(sel);
    let out = '';
    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      const anc = range.commonAncestorContainer;
      const el = anc && anc.nodeType === 1 ? anc : anc && anc.parentElement;
      if (el && el.closest && el.closest(SKIP)) continue;
      const box = document.createElement('div');
      box.appendChild(range.cloneContents());
      box.querySelectorAll(SKIP).forEach(node => node.remove());
      const rows = box.querySelectorAll('.row');
      out += rows.length > 0 ? Array.from(rows, row => row.textContent || '').join('\\n') : (box.textContent || '');
    }
    return out;
  };
  const report = () => {
    const text = cleanText();
    // A dragged area of a diagram is a selection of its own (startExplainSelection in explainer/page.html): that the text
    // selected before its press is gone is said late, and would take the area's names from Command-C
    if (!text && document.querySelector('.dw-area')) return;
    try { window.webkit.messageHandlers.dw.postMessage({ type: 'selection', text }); } catch (_) { /* no HUD */ }
  };
  document.addEventListener('selectionchange', () => { clearTimeout(timer); timer = setTimeout(report, 60); });
  // The Explain button takes the same text (startExplainSelection in explainer/page.html)
  window.dwSelectedText = cleanText;
})();
"""

/// What is selected in the page of a reading surface (explainer, note, code preview), and Command-C for it.
///
/// Why it exists: a reading panel never takes the keyboard ({@link ReadingPanel}), so Command-C goes
/// to the app in front and never reaches the page; only the page's context menu could copy. The
/// page reports its selection, and while that selection is what the reader is working with (their
/// last click was in this panel and the pointer is on it, or, in a code preview, they let a selection
/// drag go outside it moments ago), the HUD takes Command-C as a hot key and copies here
/// ({@link HUD.updateCopyHotKey}). Created by the surface that owns the web view, which passes on the
/// page's "selection" messages.
final class PageSelection {
    let panel: NSPanel
    private weak var webView: WKWebView?
    /// The selected text as the page last reported it ("" = nothing is selected).
    private var text = ""
    /// True for the names under a dragged area of a diagram: nothing is selected in the page itself, and its own Copy would
    /// empty the pasteboard.
    private var isArea = false
    /// False once the reader clicked anywhere else: the selection is still drawn, and Command-C
    /// belongs to the app they went to.
    private var isCurrent = false
    /// True after a click outside this panel until the next click inside, drag start, or page reset.
    private var clickedOutsideSinceInteraction = false
    /// When a selection drag was let go outside a code preview with text selected, on
    /// {@link PageSelection.clock}: the selection owns Command-C from then without the pointer on the
    /// panel ({@link ownsCopyAfterRelease}), until a click anywhere, another app coming to the front,
    /// another page, a copy or 10 s; and not at all when one of the first two came since the drag
    /// began. nil while no such release makes it own Command-C.
    private var releasedAt: TimeInterval?
    /// When the page last reported the start of a selection drag in a code preview, on
    /// {@link PageSelection.clock} (set by {@link PageSelection.dragBegan}); nil before any.
    private var dragBeganAt: TimeInterval?
    /// When another app last came to the front or a click last landed outside the panel, on
    /// {@link PageSelection.clock}; nil before either. A release after it takes no Command-C
    /// ({@link releaseTakesCopy}).
    private var wentElsewhereAt: TimeInterval?
    /// Called when {@link PageSelection.canCopy} may have changed.
    var onChange: (() -> Void)?
    /// The selected text, whoever Command-C belongs to now.
    var selected: String { text }
    /// Where the pointer is on screen. A property so that the preview check can say where it is for a
    /// code preview's selection without the user's pointer (hud-tests/preview, W33).
    var pointer: () -> NSPoint = { NSEvent.mouseLocation }
    /// The clock {@link PageSelection.releasedAt} is read on, in seconds. A code preview's selection
    /// reads the previews' own ({@link CodePreviews.clock}), which the preview check holds.
    var clock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    /// The pasteboard {@link PageSelection.copy} writes to. A property so preview checks can use a scratch pasteboard.
    var pasteboard: () -> NSPasteboard = { .general }
    /// Asks the page for its own Copy, as its context menu does it: formatted text and plain text. False when it was not
    /// asked: it writes NSPasteboard.general alone, which a check with a scratch pasteboard must leave as it is. A property
    /// so that a check can stand in for the page.
    var copyInPage: (WKWebView, NSPasteboard) -> Bool = { webView, board in
        guard board === NSPasteboard.general else { return false }
        NSApp.sendAction(#selector(NSText.copy(_:)), to: webView, from: nil)
        return true
    }

    /// Must be created before the web view loads its first page: the report script is added to pages loaded afterwards.
    init(panel: NSPanel, webView: WKWebView) {
        self.panel = panel
        self.webView = webView
        webView.configuration.userContentController.addUserScript(
            WKUserScript(source: selectionReportScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    }

    /// True while Command-C should copy from this page: text is selected, the panel is on the active
    /// desktop, the reader's last click was here, and the pointer is on the panel (not on a window
    /// lying over it), or the selection still owns Command-C after a selection drag let go outside
    /// the panel ({@link ownsCopyAfterRelease}).
    var canCopy: Bool {
        guard isCurrent, !text.isEmpty, panel.isVisible, panel.alphaValue > 0, panel.isOnActiveSpace else { return false }
        // Let go outside the panel moments ago: Command-C still means this selection, wherever the pointer is
        if ownsCopyAfterRelease(releasedAt: releasedAt, now: clock()) { return true }
        return NSWindow.windowNumber(at: pointer(), belowWindowWithWindowNumber: 0) == panel.windowNumber
    }

    /// The page reported its selection. A late debounced report after a click elsewhere must not reclaim Command-C.
    ///
    /// @param isArea - The text is what lies under a dragged area of a diagram.
    func update(text reported: String, isArea: Bool = false) {
        let previous = text
        let wasCurrent = isCurrent
        text = reported
        self.isArea = isArea
        isCurrent = selectionUpdateIsCurrent(reported: reported, previous: previous, wasCurrent: wasCurrent,
                                             clickedOutsideSinceInteraction: clickedOutsideSinceInteraction)
        onChange?()
    }

    /// Another page was loaded: nothing is selected in it.
    func reset() {
        text = ""
        isCurrent = false
        clickedOutsideSinceInteraction = false
        releasedAt = nil
        onChange?()
    }

    /// A click landed in this panel (the selection is being worked with) or anywhere else (it is left
    /// behind). Either ends the selection's ownership of Command-C after a release: from here the
    /// pointer decides.
    func clicked(inside: Bool) {
        isCurrent = inside
        clickedOutsideSinceInteraction = !inside
        releasedAt = nil
        // A click elsewhere, also one between a drag's press and its release's message: that release takes no key
        if !inside { wentElsewhereAt = clock() }
        onChange?()
    }

    /// Another app came to the front: the selection's ownership of Command-C after a release ends, and
    /// the pointer decides again. The selection itself stays what the reader works with. Noted even when
    /// no release owns the key yet: a release whose message comes after it takes none. Called by
    /// {@link HUD.anotherAppActivated}.
    func anotherAppActivated() {
        wentElsewhereAt = clock()
        guard releasedAt != nil else { return }
        releasedAt = nil
        onChange?()
    }

    /// The page of a code preview reported the start of a selection drag. Called by
    /// {@link CodePreviewPanel} at the page's `{type: "drag", active: true}`.
    func dragBegan() {
        clickedOutsideSinceInteraction = false
        dragBeganAt = clock()
    }

    /// A selection drag in this page was let go outside the panel with text selected: the selection owns
    /// Command-C for the next 10 s wherever the pointer is ({@link ownsCopyAfterRelease}), unless another
    /// app came to the front or a click landed elsewhere since the drag began ({@link releaseTakesCopy}).
    /// Called by {@link CodePreviews} for such a release in a code preview, the one that follows the
    /// pointer (which the release pins) or a pinned one.
    func ownCopyAfterRelease() {
        // The reader went elsewhere after the press: Command-C is theirs there, the preview only stays pinned
        guard releaseTakesCopy(dragBeganAt: dragBeganAt, wentElsewhereAt: wentElsewhereAt) else { return }
        releasedAt = clock()
        onChange?()
    }

    /// End the selection's ownership of Command-C after a release once its 10 s are over, and say so.
    /// Called on every tick of the previews ({@link CodePreviews.tick}).
    func expireCopyAfterRelease() {
        guard let since = releasedAt, !ownsCopyAfterRelease(releasedAt: since, now: clock()) else { return }
        releasedAt = nil
        onChange?()
    }

    /// Put the selection on the clipboard, and end its ownership of Command-C after a release. Called
    /// for Command-C while {@link PageSelection.canCopy}.
    func copy() {
        // A copy ends the ownership of Command-C after a release: the next Command-C goes where the pointer is
        if releasedAt != nil {
            releasedAt = nil
            onChange?()
        }
        guard !text.isEmpty, let webView else { return }
        let board = pasteboard()
        let plain = text
        func write() {
            board.clearContents()
            board.setString(plain, forType: .string)
        }
        let before = board.changeCount
        guard !isArea, copyInPage(webView, board) else { return write() }
        // The page copies in its own process and may refuse a view that has no focus: the text it reported is the fallback
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
            if board.changeCount == before { write() }
        }
    }
}

extension HUD {
    /// The surfaces Command-C can copy from. The code previews and the note first: they float over the explainer.
    private var pageSelections: [PageSelection] { codePreviews.selections + [notePanel.selection, explainer.selection] }

    /// Wire Command-C to the reading surfaces and watch where the reader clicks. Called once at launch.
    func startCopyShortcut() {
        copyHotKey.onPress = { [weak self] in self?.pageSelections.first { $0.canCopy }?.copy() }
        for selection in pageSelections { selection.onChange = { [weak self] in self?.updateCopyHotKey() } }
        // A stacked page gets a selection of its own when it comes
        explainer.onSelectionChange = { [weak self] in self?.updateCopyHotKey() }
        // A code preview is made when it is first needed: its selection reports through here
        codePreviews.onSelectionChange = { [weak self] in self?.updateCopyHotKey() }
        // Every click, in the HUD or in another app: only the surface under it keeps its selection for Command-C
        copyClickWatcher.start(isInside: { _ in false }, onOutside: { [weak self] in
            guard let self else { return }
            let clicked = NSWindow.windowNumber(at: NSEvent.mouseLocation, belowWindowWithWindowNumber: 0)
            for selection in self.pageSelections { selection.clicked(inside: selection.panel.windowNumber == clicked) }
        })
        // Another app coming to the front: Command-C is that app's, whatever a release outside a preview gave
        copyActivationWatcher.start { [weak self] in self?.anotherAppActivated() }
    }

    /// Another app came to the front: no selection owns Command-C after a release any more, and the
    /// pointer decides again. Called by {@link HUD.copyActivationWatcher}; the preview check calls it
    /// itself (W36).
    func anotherAppActivated() {
        for selection in pageSelections { selection.anotherAppActivated() }
    }

    /// Take Command-C from the other apps only while it would copy here.
    ///
    /// Why it exists: a registered hot key is swallowed whichever app has the keyboard, so it is on
    /// only while a reading surface has a selection the reader is working with, under the pointer or
    /// let go outside a code preview moments ago. Called as the pointer moves (every 30 ms) and when a
    /// selection, a click, or the start or end of a selection's ownership of Command-C after a release
    /// changes the answer (that ownership ends at a click anywhere, another app coming to the front,
    /// another file, a copy or 10 s).
    func updateCopyHotKey() {
        copyHotKey.setEnabled(pageSelections.contains { $0.canCopy })
    }
}

/// The count of blocks read on the page, in the explainer's header: "✓ 4/9", filled once all are read.
///
/// Why it exists: the page draws its own marks, but how far the reader is belongs where the page's
/// number and title are, in sight while the page scrolls. Owned by {@link Explainer}, which sets
/// it from what the page reports.
final class ReadCount: NSView {
    private let label = NSTextField(labelWithString: "")
    private var width: NSLayoutConstraint?
    private var lastRead = 0
    private var lastTotal = 0

    init() {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 10
        label.font = .monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
        label.translatesAutoresizingMaskIntoConstraints = false
        addSubview(label)
        let width = widthAnchor.constraint(equalToConstant: 0)
        self.width = width
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: centerXAnchor), label.centerYAnchor.constraint(equalTo: centerYAnchor),
            heightAnchor.constraint(equalToConstant: 20), width,
        ])
        isHidden = true
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// Show `read` of `total`; a page without blocks (or with the marks switched off) shows no chip.
    func set(read: Int, total: Int, animated: Bool) {
        lastRead = read
        lastTotal = total
        guard total > 0 else {
            isHidden = true
            width?.constant = 0
            return
        }
        label.stringValue = "✓ \(read)/\(total)"
        applyLook()
        isHidden = false
        width?.constant = ceil(label.intrinsicContentSize.width) + 18
        guard animated, let layer else { return }
        // A small bounce about the centre (a view's layer scales about its corner unless told otherwise)
        let centre = CGPoint(x: bounds.midX, y: bounds.midY)
        func scaled(_ scale: CGFloat) -> NSValue {
            var transform = CATransform3DMakeTranslation(centre.x, centre.y, 0)
            transform = CATransform3DScale(transform, scale, scale, 1)
            return NSValue(caTransform3D: CATransform3DTranslate(transform, -centre.x, -centre.y, 0))
        }
        let bounce = CAKeyframeAnimation(keyPath: "transform")
        bounce.values = [scaled(0.9), scaled(1.12), scaled(1)]
        bounce.keyTimes = [0, 0.55, 1]
        bounce.duration = 0.26
        layer.add(bounce, forKey: "bounce")
    }

    /// The chip's colours: filled in the accent once every block is read.
    func applyLook() {
        guard lastTotal > 0 else { return }
        let complete = lastRead >= lastTotal
        label.textColor = complete
            ? NSColor(calibratedRed: 0.05, green: 0.10, blue: 0.08, alpha: 1)
            : NSColor(calibratedRed: 0.65, green: 0.90, blue: 0.79, alpha: 1)
        layer?.backgroundColor = (complete ? explainAccent : explainAccent.withAlphaComponent(0.16)).hudCG
    }
}

/// The line under the explainer's header that fills as the page is read.
final class ProgressLine: NSView {
    private let fill = CALayer()
    private var fraction: CGFloat = 0

    init() {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.masksToBounds = true
        fill.anchorPoint = .zero
        layer?.addSublayer(fill)
        layer?.backgroundColor = NSColor.white.withAlphaComponent(0.08).cgColor
        fill.backgroundColor = explainAccent.hudCG
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layout() {
        super.layout()
        // The panel was resized: the fill keeps its share of the new width, without animating
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        fill.frame = NSRect(x: 0, y: 0, width: bounds.width * fraction, height: bounds.height)
        CATransaction.commit()
    }

    /// Fill to `value` (0…1). Animated, the line goes a little too far and settles, with the mark that moved it.
    func set(_ value: CGFloat, animated: Bool) {
        fraction = max(0, min(1, value))
        fill.backgroundColor = explainAccent.hudCG
        CATransaction.begin()
        if animated {
            CATransaction.setAnimationDuration(0.5)
            CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(controlPoints: 0.3, 1.5, 0.5, 1))
        } else {
            CATransaction.setDisableActions(true)
        }
        fill.frame = NSRect(x: 0, y: 0, width: bounds.width * fraction, height: bounds.height)
        CATransaction.commit()
    }
}

/// The explainer: a page of Markdown, diagrams and code beside the app being demonstrated. It stacks
/// with other windows like an ordinary one, unless the "explain.floating" setting keeps it on top.
///
/// Why it exists: the status bar holds one line and the mirror shows the raw conversation; a design
/// decision, a table or a sequence diagram needs a page the reader can scroll and return to.
/// Created and owned by {@link HUD}; `dw explain` adds pages through `index.json`, and
/// {@link HUD.refresh} calls {@link Explainer.refresh} to pick them up.
final class Explainer: NSObject, WKNavigationDelegate, WKScriptMessageHandler, NSWindowDelegate {
    /// Schemes a link in a page may open in another app (a browser, an IDE).
    private static let externalSchemes: Set<String> = ["http", "https", "phpstorm", "jetbrains", "vscode", "cursor"]
    private static let headerHeight: CGFloat = 36
    /// Where a stacked page begins under the header: room for the way back.
    private static let sheetTop: CGFloat = 40

    let panel = ReadingPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    private let root = NSView()
    private let grip = Grip()
    private let heading = NSTextField(labelWithString: "⠿ Explainer")
    var loading: NavigationLoad { top.loading }
    private let pageLabel = NSTextField(labelWithString: "")
    private let titleLabel = NSTextField(labelWithString: "")
    private let zoomLabel = NSTextField(labelWithString: "")
    /// The page under every stacked one, always there; and the stacked pages, the top one last (see {@link PageSheet}).
    private let base: PageSheet
    private var stacked: [PageSheet] = []
    /// What lies between a stacked page and the one under it: darkness, and the way back.
    private let shade = NSView()
    private let backButton = CapsuleButton(style: .secondary)
    /// Says at the panel's foot that a page is being written ({@link ExplainWait}).
    private let explainWait = ExplainWait()
    /// The sheet the reader has before them.
    private var top: PageSheet { stacked.last ?? base }
    private var webView: ReadingWebView { top.webView }
    private lazy var pageListButton = IconButton(symbol: "list.bullet", label: "ページの一覧", pointSize: 12, target: self, action: #selector(listTapped))
    private lazy var previousPageButton = IconButton(symbol: "chevron.left", label: "前のページ", pointSize: 12, target: self, action: #selector(prevTapped))
    private lazy var nextPageButton = IconButton(symbol: "chevron.right", label: "次のページ", pointSize: 12, target: self, action: #selector(nextTapped))
    private lazy var zoomOut = IconButton(symbol: "minus", label: "文字を小さく", pointSize: 12, target: self, action: #selector(zoomOutTapped))
    private lazy var zoomIn = IconButton(symbol: "plus", label: "文字を大きく", pointSize: 12, target: self, action: #selector(zoomInTapped))
    private lazy var closeButton = IconButton(symbol: "xmark", label: NavigationRule.closeExplainer, pointSize: 12, target: self, action: #selector(closeTapped))
    private let handles: [EdgeResizeHandle] = [
        EdgeResizeHandle([.left]), EdgeResizeHandle([.right]), EdgeResizeHandle([.top]), EdgeResizeHandle([.bottom]),
        EdgeResizeHandle([.left, .top]), EdgeResizeHandle([.right, .top]), EdgeResizeHandle([.left, .bottom]), EdgeResizeHandle([.right, .bottom]),
    ]
    private(set) var pages: [ExplainPage] = []
    private var answerPageKeys = [Int: String]()
    /// Number of the page on screen, the top one (0 = none).
    var shown: Int { top.page }
    /// Number of the page under every stacked one: the page a Next dialog is about.
    var basePage: Int { base.page }
    /// `current` of the last index read: a change means `dw explain` added a page.
    private var announced = 0
    /// How many pages came on screen: a new one, or one rewritten in place. Two readings that differ say that a page came
    /// between them ({@link DimmingPage}).
    private(set) var arrivals = 0
    /// True while the agent has turned to an app since the page came: after `dw explain --back` or `--hide`, and from the
    /// start of a demonstration ({@link HUD.applyActivity}). A new page and `--show` end it; what the user does with the
    /// panel says nothing about the agent's next Dialog. The file says it alone, for `dw` writes it too, with a Note that has a
    /// place, and reads it: a Next dialog that comes meanwhile is not for the page (issue 243).
    var isAside: Bool {
        get { exists(explainAsidePath) }
        set {
            if newValue { try? Data().write(to: URL(fileURLWithPath: explainAsidePath)) } else { try? FileManager.default.removeItem(atPath: explainAsidePath) }
        }
    }
    private var indexStamp: Date?
    /// What {@link explainOnScreenPath} says.
    private var saidOnScreen = ""
    /// When `dw explain --back` was last asked for; nil once a page came after it.
    private var backAskedAt: TimeInterval?
    /// Last seen `.dw-cleared` stamp: detects `--clear` followed by a new page 1 between two ticks.
    private var clearedToken: String?
    /// The page's selection, for Command-C (see {@link PageSelection}).
    var selection: PageSelection { top.selection }
    /// The selection of a stacked page changed, or another page came to the top ({@link HUD.startCopyShortcut}).
    var onSelectionChange: (() -> Void)?
    /// The reader pressed the Explain button for a selection of a page. Returns nil when the press could not be sent. Set
    /// by {@link HUD.startExplaining}.
    var onExplain: ((ExplainSelection, Int) -> ExplainRequest?)?
    /// How much of the page is marked as read (see Reading.swift): the count in the header, the line under it.
    private let readCount = ReadCount()
    private let progressLine = ProgressLine()
    /// Opens an external link in another app; replaceable in checks so no browser opens.
    var open: (URL) -> Void = { NSWorkspace.shared.open($0) }
    /// Opens the code link a click came from in an editor, and says whether it did.
    ///
    /// Why it is a property: the Code previews know the link the page reported, its file on this Mac and the
    /// running editors, and this panel knows only the URL clicked. Set by {@link CodePreviews.attach}; asked
    /// first by `webView(_:decidePolicyFor:decisionHandler:)`. False, or nil before it is set, leaves the click
    /// to {@link Explainer.open}.
    var openInEditor: ((URL) -> Bool)?
    /// The page reported a change of its reading marks (`{type: "reading", …}`).
    var onReading: (([String: Any]) -> Void)?
    /// A page finished loading, or came back into sight: its number. A stacked page can cover it.
    var onPageLoaded: ((Int) -> Void)?
    /// The page said which code link is under the pointer: its `href` as the page wrote it, its
    /// box on screen, and any optional debugger-style `values` and `source` from the page, or nil
    /// when the pointer is on none; last, whether the reader pressed it (see {@link CodePreviews.linkChanged}).
    var onCodeLink: ((String?, NSRect, Any?, Any?, Bool) -> Void)?
    /// A page was loaded (true), or the panel was shown or put away (false): a code preview that
    /// follows a link of the page goes with it (see {@link CodePreviews.explainerChanged}).
    var onChange: ((Bool) -> Void)?
    /// `dw explain --clear` ran since the previous tick, even if a new page 1 replaced it before the next tick.
    var onCleared: (() -> Void)?
    /// The area of a screen the panel may take: {@link HUD.usableFrame}, handed over by the HUD
    /// before {@link Explainer.attach}. The whole screen until then.
    var usableFrame: (NSScreen) -> NSRect = { $0.frame }
    /// The Status bar's frame on screen, handed over by the HUD before {@link Explainer.attach}: the
    /// default frame and restored saved frames keep clear of it ({@link LayoutRule.cleared}).
    var barFrame: () -> NSRect = { .zero }
    /// True while the Status bar is in Default Layout, handed over by the HUD before {@link Explainer.attach}.
    var barInLayout: () -> Bool = { false }
    /// Suppresses `windowDidMove` persistence while the HUD or reset repositions the panel.
    var suppressMoveSave = false

    override init() {
        base = PageSheet(panel: panel)
        super.init()
    }

    /// Build the panel. Called once by the HUD at launch.
    func attach() {
        guard let screen = NSScreen.main else { return }
        suppressMoveSave = true
        panel.setFrame(savedFrame() ?? defaultFrame(on: screen), display: false)
        suppressMoveSave = false
        panel.delegate = self
        applyLevel()
        panel.collectionBehavior = stageCollectionBehavior
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false

        root.wantsLayer = true
        root.layer?.cornerRadius = surfaceCornerRadius
        root.layer?.masksToBounds = true
        // A page is read for minutes: opaque dark backing, outlined in the explainer's green
        root.layer?.backgroundColor = NSColor(rgba: AppearanceRule.explainerBackground).cgColor
        root.layer?.borderColor = explainAccent.hudCG
        root.layer?.borderWidth = surfaceBorderWidth

        wire(base)
        shade.wantsLayer = true
        shade.layer?.backgroundColor = NSColor(white: 0.02, alpha: 1).cgColor
        shade.isHidden = true
        backButton.target = self
        backButton.action = #selector(backTapped)
        backButton.cell?.lineBreakMode = .byTruncatingMiddle
        backButton.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        backButton.isHidden = true
        applyZoom()

        // The surface's name carries the weight; page number and zoom are quiet facts beside it
        heading.font = .systemFont(ofSize: 13, weight: .semibold)
        heading.textColor = .labelColor
        pageLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        pageLabel.textColor = .secondaryLabelColor
        titleLabel.font = .systemFont(ofSize: 13, weight: .regular)
        titleLabel.textColor = .labelColor
        titleLabel.lineBreakMode = .byTruncatingTail
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        zoomLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        zoomLabel.textColor = .secondaryLabelColor
        zoomLabel.alignment = .center
        grip.helpText = "ドラッグで Explainer を移動"
        grip.onDragEnd = { [weak self] in self?.handleDragged() }
        // Invisible borders on every side and corner: drag any of them to resize
        for h in handles { h.onResize = { [weak self] r in self?.resize(to: r) } }

        for v in [grip, base, shade, backButton, explainWait, readCount, progressLine, pageListButton, previousPageButton, nextPageButton, zoomOut, zoomLabel, zoomIn, closeButton] as [NSView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(v)
        }
        // The page's number and title lie on the grip and are no parts of their own: over them the panel is named
        for (part, term) in [(root, .explainer), (pageLabel, .explainer), (titleLabel, .explainer), (backButton, .backButton), (explainWait, .deliveryLine),
                             (readCount, .readCount), (progressLine, .progressLine), (pageListButton, .pageListButton),
                             (previousPageButton, .previousPageButton), (nextPageButton, .nextPageButton), (zoomOut, .zoomButtons),
                             (zoomLabel, .zoomButtons), (zoomIn, .zoomButtons), (closeButton, .closeButton)] as [(NSView, UITerm)] { part.uiTerm = term }
        // The labels sit inside the grip so a drag that starts on them moves the panel too
        for v in [heading, pageLabel, titleLabel] as [NSView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            grip.addSubview(v)
        }
        NSLayoutConstraint.activate([
            grip.topAnchor.constraint(equalTo: root.topAnchor),
            grip.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            grip.trailingAnchor.constraint(equalTo: readCount.leadingAnchor, constant: -6),
            readCount.centerYAnchor.constraint(equalTo: grip.centerYAnchor),
            readCount.trailingAnchor.constraint(equalTo: pageListButton.leadingAnchor, constant: -6),
            // In the two points between the header and the page
            progressLine.topAnchor.constraint(equalTo: grip.bottomAnchor),
            progressLine.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 1),
            progressLine.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -1),
            progressLine.heightAnchor.constraint(equalToConstant: 2),
            grip.heightAnchor.constraint(equalToConstant: Self.headerHeight),
            heading.centerYAnchor.constraint(equalTo: grip.centerYAnchor),
            heading.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 10),
            pageLabel.centerYAnchor.constraint(equalTo: heading.centerYAnchor),
            pageLabel.leadingAnchor.constraint(equalTo: heading.trailingAnchor, constant: 10),
            titleLabel.centerYAnchor.constraint(equalTo: heading.centerYAnchor),
            titleLabel.leadingAnchor.constraint(equalTo: pageLabel.trailingAnchor, constant: 8),
            titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: grip.trailingAnchor, constant: -4),

            closeButton.centerYAnchor.constraint(equalTo: grip.centerYAnchor),
            closeButton.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -8),
            zoomIn.centerYAnchor.constraint(equalTo: grip.centerYAnchor),
            zoomIn.trailingAnchor.constraint(equalTo: closeButton.leadingAnchor, constant: -12),
            zoomLabel.centerYAnchor.constraint(equalTo: grip.centerYAnchor),
            zoomLabel.trailingAnchor.constraint(equalTo: zoomIn.leadingAnchor, constant: -2),
            zoomLabel.widthAnchor.constraint(equalToConstant: 42),
            zoomOut.centerYAnchor.constraint(equalTo: grip.centerYAnchor),
            zoomOut.trailingAnchor.constraint(equalTo: zoomLabel.leadingAnchor, constant: -2),
            nextPageButton.centerYAnchor.constraint(equalTo: grip.centerYAnchor),
            nextPageButton.trailingAnchor.constraint(equalTo: zoomOut.leadingAnchor, constant: -12),
            previousPageButton.centerYAnchor.constraint(equalTo: grip.centerYAnchor),
            previousPageButton.trailingAnchor.constraint(equalTo: nextPageButton.leadingAnchor, constant: -2),
            pageListButton.centerYAnchor.constraint(equalTo: grip.centerYAnchor),
            pageListButton.trailingAnchor.constraint(equalTo: previousPageButton.leadingAnchor, constant: -6),

            // Clear of the 6-point edge handles: the web view sets its own cursor and would fight theirs
            base.topAnchor.constraint(equalTo: grip.bottomAnchor, constant: 2),
            base.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 6),
            base.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -6),
            base.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -6),
            shade.topAnchor.constraint(equalTo: grip.bottomAnchor, constant: 2),
            shade.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            shade.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            shade.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            backButton.topAnchor.constraint(equalTo: base.topAnchor, constant: 6),
            backButton.leadingAnchor.constraint(equalTo: base.leadingAnchor, constant: 8),
            backButton.trailingAnchor.constraint(lessThanOrEqualTo: base.trailingAnchor, constant: -8),
            explainWait.centerXAnchor.constraint(equalTo: base.centerXAnchor),
            explainWait.bottomAnchor.constraint(equalTo: base.bottomAnchor, constant: -10),
            explainWait.widthAnchor.constraint(lessThanOrEqualTo: base.widthAnchor, constant: -40),
        ])
        // 28 points square: the system's size for a control on the Mac; exact frame keeps every hover square uniform
        for button in [pageListButton, previousPageButton, nextPageButton, zoomOut, zoomIn, closeButton] {
            button.hasExactFrame = true
            button.widthAnchor.constraint(equalToConstant: 28).isActive = true
            button.heightAnchor.constraint(equalToConstant: 28).isActive = true
        }
        // Under the header's buttons: a corner handle over the close button would resize on a click meant to close
        pinEdgeHandles(handles, to: root, below: pageListButton)
        panel.contentView = root
        // Pages that were there before this launch (a new build, the agent restarted) are not news:
        // the newest one is loaded again, and the panel stays open or closed as the user left it
        clearedToken = (try? String(contentsOfFile: explainClearedPath, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
        indexStamp = mtime(explainIndexPath)
        announced = readIndex()
        if announced > 0 { show(announced) }
        updateHeader()
    }

    // MARK: pages

    /// Pick up pages added by `dw explain` and keep the panel's visibility in step with the settings.
    /// Called by the HUD on every refresh tick.
    func refresh() {
        // What `dw explain --hide / --show / --back` asked for
        var raise = false, lower = false
        if let request = try? String(contentsOfFile: explainVisibilityRequestPath, encoding: .utf8) {
            let action = ExplainerVisibilityRule.action(for: request, shown: shown) {
                guard let page = pages.first(where: { $0.n == shown }) else { return nil }
                return try? String(contentsOfFile: "\(explainDir)/\(page.file)", encoding: .utf8)
            }
            // Said before the request goes: dw reads the one, then the other
            if let action { isAside = action != .show }
            try? FileManager.default.removeItem(atPath: explainVisibilityRequestPath)
            switch action {
            case .hide: settings.set("explain.visible", 0)
            case .back:
                lower = true
                backAskedAt = ProcessInfo.processInfo.systemUptime
            case .show:
                guard isOn else { break }
                settings.set("explain.visible", 1)
                raise = true
            case nil: break
            }
        }
        let latestCleared = (try? String(contentsOfFile: explainClearedPath, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let latestCleared, !latestCleared.isEmpty, latestCleared != clearedToken {
            clearedToken = latestCleared
            // The numbers begin again: no page from before stays under a new one, and the next page 2 is news
            unstack(to: 0)
            base.empty()
            pages = []
            announced = 0
            indexStamp = nil
            saidOnScreen = ""
            onCleared?()
        }
        let stamp = mtime(explainIndexPath)
        if stamp != indexStamp {
            indexStamp = stamp
            let known = pages.map(\.n).max() ?? 0, count = pages.count
            let current = readIndex()
            if current != announced {
                // A new page: show it in front, even if the reader had closed the panel or was on an older page
                let came = ExplainStackRule.arrivals(after: known, upTo: current, in: pages)
                announced = current
                arrivals += 1
                // Switched off it stays as the reader left it, and its pages wait
                if current > 0, isOn { settings.set("explain.visible", 1) }
                // dw explain <file> --back asks first and lists its page a moment later: a tick between the two must not
                // bring that page in front
                if let backAskedAt, ProcessInfo.processInfo.systemUptime - backAskedAt < 3 { lower = true }
                // Text that comes in one character at a time is for a page the user sees arrive (issue 324)
                let writes = WritingRule.isWrittenOut(settingOn: settings.isOn(WritingRule.setting),
                                                      isNews: WritingRule.isNews(pagesBefore: count, after: pages.count),
                                                      goesInFront: !lower && !hudHidden)
                for n in came { show(n, writes: writes) }
                raise = true
            } else if let page = pages.first(where: { $0.n == shown }), top.isOutdated(file: "\(explainDir)/\(page.file)") {
                // The page on screen was rewritten in place (`dw explain --replace` or `--page`)
                arrivals += 1
                show(shown)
            }
            updateHeader()
        }
        updateVisibility()
        if raise {
            isAside = false
            bringToFront()
        }
        if lower {
            isAside = true
            sendBehind()
        }
        if raise { backAskedAt = nil }
        for sheet in [base] + stacked { sheet.pointer.checkPresence() }
    }

    /// Load `index.json` into {@link pages}.
    ///
    /// @returns Its `current` page number (0 when there is no page).
    private func readIndex() -> Int {
        // A new index can reuse any page number.
        answerPageKeys.removeAll()
        guard let data = FileManager.default.contents(atPath: explainIndexPath),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            pages = []
            return 0
        }
        pages = ((object["pages"] as? [[String: Any]]) ?? []).compactMap(ExplainPage.init)
        return (object["current"] as? NSNumber)?.intValue ?? 0
    }

    /// An Answer follows the saved Markdown through template rebuilds. A correction or a new
    /// page after --clear publishes a different file, even when the page number stays the same.
    func answerPageKey(_ n: Int, onPress: Bool = false) -> String? {
        // Each new index clears the cache. A press also checks for a replacement between refreshes.
        if !onPress, let key = answerPageKeys[n] { return key }
        guard let page = pages.first(where: { $0.n == n }) else { return nil }
        let html = URL(fileURLWithPath: "\(explainDir)/\(page.file)")
        let markdown = html.deletingPathExtension().appendingPathExtension("md")
        guard FileManager.default.fileExists(atPath: html.path),
            let attributes = try? FileManager.default.attributesOfItem(atPath: markdown.path),
            let inode = attributes[.systemFileNumber] as? NSNumber,
            let modified = attributes[.modificationDate] as? Date
        else { return nil }
        let key = "page:\(n):\(inode)-\(modified.timeIntervalSinceReferenceDate.bitPattern)"
        answerPageKeys[n] = key
        return key
    }

    /// Put page `n` on screen; an unknown number (the pages were cleared) empties the panel.
    ///
    /// A page of its own takes the place of the page on screen and of all that is stacked over it. A stacked one goes over
    /// what is on screen, whatever page that is: closed, it leaves the reader where they were, also when they had gone on
    /// while it was written.
    ///
    /// @param writes - The page has just come and writes its text out. A page put under it is whole.
    func show(_ n: Int, writes: Bool = false) {
        // Until the new page says what is read on it
        setProgress(read: 0, total: 0, animated: false)
        guard let page = pages.first(where: { $0.n == n }) else {
            unstack(to: 0)
            base.empty()
            updateHeader()
            onChange?(true)
            return
        }
        if !ExplainStackRule.isStacked(n, in: pages) {
            unstack(to: 0)
            load(page, in: base, writes: writes)
        } else if let level = stacked.firstIndex(where: { $0.page == n }) {
            // There already: corrected, or picked in the list
            unstack(to: level + 1)
            load(page, in: stacked[level])
        } else {
            // Nothing is on screen (a new launch, a resume): what it was written about comes first
            let under = base.page > 0 ? [] : ExplainStackRule.chain(to: n, in: pages).dropLast()
            for (level, source) in under.compactMap({ source in pages.first { $0.n == source } }).enumerated() {
                load(source, in: level == 0 ? base : stack())
            }
            load(page, in: stack(), writes: writes)
        }
        updateHeader()
        onChange?(true)
    }

    /// Give a page to a sheet's web view.
    private func load(_ page: ExplainPage, in sheet: PageSheet, writes: Bool = false) {
        let path = "\(explainDir)/\(page.file)"
        // The hand-over is this load, not the render that follows it. The build id is in the file dw explain wrote
        if timingLogIsOpen(), let html = try? String(contentsOfFile: path, encoding: .utf8) {
            timingPageHanded(TimingRule.buildId(inPage: html))
        }
        sheet.load(page.n, file: path, writes: writes)
    }

    // MARK: stacked pages

    /// Make a sheet the panel's own: its messages, its loads, its selection and its button come here.
    private func wire(_ sheet: PageSheet) {
        sheet.webView.navigationDelegate = self
        sheet.webView.configuration.userContentController.add(self, name: "dw")
        sheet.selection.onChange = { [weak self] in self?.onSelectionChange?() }
        sheet.pointer.isCovered = { [weak self, weak sheet] place in
            guard let self, let sheet else { return false }
            return sheet !== self.top || sheet.explainButtonCovers(place)
        }
        sheet.onExplain = { [weak self, weak sheet] selection in
            guard let self, let sheet else { return nil }
            return self.onExplain?(selection, sheet.page)
        }
    }

    /// Lay a new, empty sheet over the page on screen.
    private func stack() -> PageSheet {
        let sheet = PageSheet(panel: panel)
        wire(sheet)
        top.pointer.leave()
        sheet.translatesAutoresizingMaskIntoConstraints = false
        // Under the panel's edge handles, over the darkness and the sheet before
        root.addSubview(sheet, positioned: .above, relativeTo: stacked.last ?? shade)
        sheet.webView.pageZoom = CGFloat(settings.value("explain.zoom"))
        sheet.uiTerm = .stackedPage
        sheet.layer?.cornerRadius = surfaceCornerRadius
        sheet.layer?.masksToBounds = true
        sheet.layer?.backgroundColor = NSColor(rgba: AppearanceRule.explainerBackground).cgColor
        sheet.layer?.borderColor = explainAccent.withAlphaComponent(0.6).hudCG
        sheet.layer?.borderWidth = 1
        let offset = sheet.topAnchor.constraint(equalTo: base.topAnchor, constant: Self.sheetTop + 14)
        NSLayoutConstraint.activate([
            offset, sheet.leadingAnchor.constraint(equalTo: base.leadingAnchor, constant: 8),
            sheet.trailingAnchor.constraint(equalTo: base.trailingAnchor, constant: -8),
            sheet.bottomAnchor.constraint(equalTo: base.bottomAnchor, constant: -4),
        ])
        stacked.append(sheet)
        // Out of sight until its page is drawn: an empty sheet would black out the page being read for a moment
        sheet.alphaValue = 0
        sheet.lowered = offset
        if shade.isHidden { shade.alphaValue = 0; backButton.alphaValue = 0 }
        shade.isHidden = false
        root.layoutSubtreeIfNeeded()
        // A slow page shows itself with its loading hint
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self, weak sheet] in sheet.map { self?.reveal($0) } }
        return sheet
    }

    /// Bring a stacked page into sight, once: it comes up a little, so that the eye sees what lies over what.
    private func reveal(_ sheet: PageSheet) {
        guard let offset = sheet.lowered, stacked.contains(where: { $0 === sheet }) else { return }
        sheet.lowered = nil
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.2
            context.timingFunction = CAMediaTimingFunction(name: .easeOut)
            offset.animator().constant = Self.sheetTop
            sheet.animator().alphaValue = 1
            shade.animator().alphaValue = 1
            backButton.animator().alphaValue = 1
        }
    }

    /// Take stacked pages away until `count` are left.
    private func unstack(to count: Int) {
        while stacked.count > count {
            let sheet = stacked.removeLast()
            sheet.retire()
            NSAnimationContext.runAnimationGroup({ context in
                context.duration = 0.15
                sheet.animator().alphaValue = 0
                if stacked.isEmpty { shade.animator().alphaValue = 0 }
            }, completionHandler: { [weak self] in
                sheet.removeFromSuperview()
                // Another one may have come meanwhile
                if let self { self.shade.isHidden = self.stacked.isEmpty }
            })
        }
    }

    /// Close the top stacked page.
    @objc private func backTapped() { goBack(to: stacked.count - 1) }

    /// Close the stacked pages until `count` are left: the page that is on top then is as the reader left it.
    private func goBack(to count: Int) {
        guard stacked.indices.contains(count) else { return }
        unstack(to: count)
        // The reader is back in this page: Command-C is its selection's again
        selection.clicked(inside: true)
        if let page = pages.first(where: { $0.n == shown }), top.isOutdated(file: "\(explainDir)/\(page.file)") {
            // Corrected while it was covered
            setProgress(read: 0, total: 0, animated: false)
            load(page, in: top)
        } else {
            // It says again what is read on it, for the header
            onPageLoaded?(shown)
        }
        updateHeader()
        onSelectionChange?()
        onChange?(true)
    }

    /// Show what the presses on the Explain button wait for, on the button and at the panel's foot.
    ///
    /// Called by {@link HUD.updateExplaining} on every refresh and at a press.
    ///
    /// @param isStopped - Stop is on: a press would be dropped, so no button shows.
    func update(_ requests: [ExplainRequest], isStopped: Bool) {
        for sheet in [base] + stacked { sheet.update(requests, isStopped: isStopped) }
        explainWait.show(ExplainRule.waitingLine(requests))
    }

    private func updateHeader() {
        let onScreen = "\(shown) \(basePage)"
        if onScreen != saidOnScreen || !exists(explainOnScreenPath), (try? onScreen.write(toFile: explainOnScreenPath, atomically: true, encoding: .utf8)) != nil { saidOnScreen = onScreen }
        let position = pages.firstIndex { $0.n == shown }
        let page = position.map { pages[$0] }
        pageLabel.stringValue = position.map { "\($0 + 1)/\(pages.count)" } ?? ""
        titleLabel.stringValue = page.map { $0.step.isEmpty ? $0.title : "【\($0.step)】\($0.title)" } ?? ""
        // Past the stacked pages, from the page they lie over
        previousPageButton.isEnabled = ExplainStackRule.neighbour(of: basePage, by: -1, in: pages) != nil
        nextPageButton.isEnabled = ExplainStackRule.neighbour(of: basePage, by: 1, in: pages) != nil
        pageListButton.isEnabled = !pages.isEmpty
        backButton.isHidden = stacked.isEmpty
        if !stacked.isEmpty {
            let under = stacked.dropLast().last?.page ?? basePage
            backButton.label = NavigationRule.backToPage("\(under). \(title(of: under))")
            backButton.helpText = title(of: under)
        }
        // The cross closes what is in front: the stacked page first
        closeButton.helpText = stacked.isEmpty ? NavigationRule.closeExplainer : NavigationRule.closeStacked
        closeButton.setAccessibilityLabel(closeButton.helpText)
    }

    /// Whether the user lets the Explainer show at all: the switch in the settings. Open or closed is `explain.visible`.
    var isOn: Bool { settings.isOn("explain.on") }

    /// The switch moved: the panel goes at once, or comes back as the user left it, behind the app it was behind.
    /// Called by {@link HUD.applySetting}.
    func switched() {
        updateVisibility()
        if isOn, isAside { sendBehind() }
    }

    /// Show the panel when it is switched on and has a page; conceal it while `dw click-xy` needs it out of the way.
    func updateVisibility() {
        let wanted = isOn && settings.isOn("explain.visible") && shown > 0
        // Concealed before it is ordered in: a panel that opens while the HUD is hidden never shows
        panel.setConcealed(exists(mirrorSuspendPath))
        if wanted, !panel.isVisible { panel.orderFrontRegardless() }
        if !wanted, panel.isVisible { panel.orderOut(nil) }
        onChange?(false)
    }

    // MARK: stacking

    /// Ordinary window level, or above every app while "explain.floating" is on.
    func applyLevel() { panel.level = settings.isOn("explain.floating") ? .floating : .normal }

    /// In front of the other apps' windows on the desktop the user is looking at, without taking focus
    /// from them. A new page, `dw explain --show` and the Explainer button call it: a panel left open on
    /// another desktop comes here. Nothing else moves the panel between desktops: {@link HUD.bringPageForDialog}
    /// calls it only for a panel that is on this one.
    func bringToFront() {
        if panel.isVisible { panel.orderFrontOnActiveSpace() }
    }

    /// Hold the panel over the apps' windows while one of them comes to the front, and leave it in front of them.
    ///
    /// Why it exists: the HUD gives the keyboard back to an app by bringing it forward, and its window came over the page the
    /// user had asked about (issue 243). One level over the ordinary windows, under the Mirror and the Note. Called by
    /// {@link HUD.returnMirrorFocus}.
    func stayInFront() {
        guard panel.level == .normal else { return }
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.normal.rawValue + 1)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self else { return }
            self.applyLevel()
            if self.panel.isVisible, self.panel.isOnActiveSpace { self.panel.orderFrontRegardless() }
        }
    }

    /// True while the panel is open on a desktop other than the one the user is looking at.
    var isOnAnotherSpace: Bool { panel.isOnAnotherSpace }

    /// Panel bounds in the window server's coordinates. Only the main thread reads AppKit state.
    private var windowBounds: CGRect? {
        guard panel.isVisible, let primary = NSScreen.main else { return nil }
        let frame = panel.frame
        return CGRect(x: frame.minX, y: primary.frame.height - frame.maxY, width: frame.width, height: frame.height)
    }

    /// Other apps' ordinary windows overlapping the panel, front to back. Pass a window number
    /// to count only those above it. The preview check can hold the window server's reply.
    var overlappingWindows: @Sendable (CGRect, CGWindowID?) -> [Int] = { mine, above in
        let options: CGWindowListOption = [above == nil ? .optionOnScreenOnly : .optionOnScreenAboveWindow, .excludeDesktopElements]
        guard let list = CGWindowListCopyWindowInfo(options, above ?? kCGNullWindowID) as? [[String: Any]] else { return [] }
        let me = Int(ProcessInfo.processInfo.processIdentifier)
        return list.compactMap { info -> Int? in
            guard (info[kCGWindowLayer as String] as? NSNumber)?.intValue == 0,
                  (info[kCGWindowOwnerPID as String] as? NSNumber)?.intValue != me,
                  let number = (info[kCGWindowNumber as String] as? NSNumber)?.intValue,
                  let dict = info[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: dict), bounds.intersects(mine) else { return nil }
            return number
        }
    }

    /// True when a window of another app lies over part of the panel.
    var isCovered: Bool {
        guard let bounds = windowBounds else { return false }
        return !overlappingWindows(bounds, CGWindowID(panel.windowNumber)).isEmpty
    }

    /// True while the reader has the panel before them: open on the desktop they are looking at,
    /// with no window of another app over it. The Explainer button on the bar shows this, not the switch:
    /// a panel that an app has come in front of is not "shown" to the person looking for it.
    var isInSight: Bool { panel.isVisible && panel.isOnActiveSpace && !isCovered }

    private var checkingCoverage = false

    /// Keep the Explainer button current without blocking WebKit's render report on a window server query.
    /// HUD.refresh calls this on each tick. Clicks and Prompts still check isCovered synchronously.
    func refreshBookButton(_ button: IconButton) {
        guard let bounds = windowBounds, panel.isOnActiveSpace else {
            button.isActive = false
            return
        }
        // A slow server gets one request at a time. Only the window list runs off the main thread.
        guard !checkingCoverage else { return }
        checkingCoverage = true
        let number = CGWindowID(panel.windowNumber)
        let query = overlappingWindows
        DispatchQueue.global(qos: .userInitiated).async { [weak self, weak button] in
            let inSight = query(bounds, number).isEmpty
            DispatchQueue.main.async { [weak self, weak button] in
                guard let self else { return }
                self.checkingCoverage = false
                // Ignore a result for a panel the reader has since closed or moved.
                guard self.windowBounds == bounds, self.panel.isOnActiveSpace,
                      self.panel.windowNumber == Int(number) else { return }
                button?.isActive = inSight
            }
        }
    }

    /// Step behind the app the reader should look at: just below the frontmost window of another app
    /// that overlaps the panel. Where nothing overlaps there is nothing to step behind, and a panel
    /// on another desktop is out of the way already.
    func sendBehind() {
        guard panel.level == .normal, panel.isOnActiveSpace, let bounds = windowBounds,
              let front = overlappingWindows(bounds, nil).first else { return }
        panel.order(.below, relativeTo: front)
    }

    func applyZoom() {
        for sheet in [base] + stacked { sheet.webView.pageZoom = CGFloat(settings.value("explain.zoom")) }
        zoomLabel.stringValue = percentText(settings.value("explain.zoom"))
    }

    // MARK: header controls

    @objc private func prevTapped() { step(by: -1) }
    @objc private func nextTapped() { step(by: 1) }

    private func step(by offset: Int) {
        guard let next = ExplainStackRule.neighbour(of: basePage, by: offset, in: pages) else { return }
        show(next)
    }

    /// The list button: every page by number and title, the one on screen ticked, a stacked one set in.
    @objc private func listTapped() {
        let menu = NSMenu()
        for page in pages {
            let isStacked = ExplainStackRule.isStacked(page.n, in: pages)
            let title = (isStacked ? "↳ " : "") + "\(page.n). " + (page.step.isEmpty ? "" : "【\(page.step)】") + page.title
            let item = NSMenuItem(title: title, action: #selector(pagePicked(_:)), keyEquivalent: "")
            item.target = self
            item.tag = page.n
            item.indentationLevel = isStacked ? 1 : 0
            item.state = page.n == shown ? .on : .off
            menu.addItem(item)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: pageListButton.bounds.height + 4), in: pageListButton)
    }

    @objc private func pagePicked(_ item: NSMenuItem) {
        // A page that lies under the one on screen is there already
        if let level = ([base] + stacked).firstIndex(where: { $0.page == item.tag }), level < stacked.count { goBack(to: level) } else { show(item.tag) }
    }
    @objc private func zoomInTapped() { settings.set("explain.zoom", settings.value("explain.zoom") + 0.1) }
    @objc private func zoomOutTapped() { settings.set("explain.zoom", settings.value("explain.zoom") - 0.1) }
    @objc private func closeTapped() {
        if stacked.isEmpty { settings.set("explain.visible", 0) } else { backTapped() }
    }

    // MARK: frame

    /// Right-hand 42% of the screen, full height: beside the app being demonstrated. Under the Status
    /// bar where the bar lies over its top: in Default Layout ({@link HUD.usableFrame}), or left
    /// over its header by a drag ({@link LayoutRule.cleared}).
    private func defaultFrame(on screen: NSScreen) -> NSRect {
        defaultFrame(in: usableFrame(screen), bar: barFrame(), inLayout: barInLayout())
    }

    /// Use the destination strip while the HUD plans a layout change, before the bar moves.
    func defaultFrame(in visible: NSRect, bar: NSRect, inLayout: Bool) -> NSRect {
        let w = min(max(560, visible.width * 0.42), visible.width)
        return LayoutRule.cleared(NSRect(x: visible.maxX - w, y: visible.minY, width: w, height: visible.height),
                                  of: bar, minHeight: 240, inLayout: inLayout)
    }

    /// The frame saved by the last drag, if it still fits on screen, cleared of a Default
    /// Layout bar so a restored panel never starts with its header behind the bar.
    private func savedFrame() -> NSRect? {
        guard let s = try? String(contentsOfFile: explainFramePath, encoding: .utf8) else { return nil }
        let v = s.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        guard v.count == 4 else { return nil }
        let r = NSRect(x: v[0], y: v[1], width: v[2], height: v[3])
        guard NSScreen.main?.frame.intersects(r) == true else { return nil }
        return barInLayout() ? LayoutRule.cleared(r, of: barFrame(), minHeight: 240, inLayout: true) : r
    }

    /// Keep the panel's frame like a drag: in `explain-frame`, which the next launch reads. Called after
    /// every move and resize, and by the HUD once a layout has moved a saved panel.
    ///
    /// @returns True when the write succeeded.
    @discardableResult
    func saveFrame() -> Bool {
        let r = panel.frame
        do {
            try "\(r.minX),\(r.minY),\(r.width),\(r.height)".write(toFile: explainFramePath, atomically: true, encoding: .utf8)
            return true
        } catch {
            return false
        }
    }

    /// Edge or corner drag: apply the dragged frame with a usable minimum size, inside the HUD's usable
    /// frame of the screen ({@link HUD.usableFrame}).
    func resize(to proposed: NSRect) {
        var r = proposed
        let old = panel.frame
        if r.width < 380 { if r.minX != old.minX { r.origin.x = old.maxX - 380 }; r.size.width = 380 }
        if r.height < 240 { if r.minY != old.minY { r.origin.y = old.maxY - 240 }; r.size.height = 240 }
        if let f = (panel.screen ?? NSScreen.main).map(usableFrame) { r = r.intersection(f).isNull ? old : r.intersection(f) }
        suppressMoveSave = true
        panel.setFrame(r, display: true)
        suppressMoveSave = false
        saveFrame()
    }

    /// Settings → explainer → reset: back to the default place and size, without recreating `explain-frame`.
    func resetFrame() {
        guard let screen = NSScreen.main else { return }
        try? FileManager.default.removeItem(atPath: explainFramePath)
        suppressMoveSave = true
        panel.setFrame(defaultFrame(on: screen), display: true)
        suppressMoveSave = false
    }

    /// Re-apply the default frame after a display or Dock change when no custom frame is saved.
    func reapplyDefaultFrame() {
        guard let screen = panel.screen ?? NSScreen.main else { return }
        suppressMoveSave = true
        panel.setFrame(defaultFrame(on: screen), display: true)
        suppressMoveSave = false
    }

    /// Put the panel at a frame chosen by `dw stage` and remember it like a drag.
    func place(_ frame: NSRect) {
        suppressMoveSave = true
        panel.setFrame(frame, display: true)
        suppressMoveSave = false
        saveFrame()
    }

    /// Hold a dragged panel under a Default Layout bar at drag release, then save its frame.
    func handleDragged() {
        if let screen = panel.screen ?? NSScreen.main {
            let held = LayoutRule.heldUnderBar(panel.frame, bar: barFrame(), usable: usableFrame(screen),
                                               inLayout: barInLayout(), minHeight: 240)
            if held != panel.frame {
                suppressMoveSave = true
                panel.setFrame(held, display: true)
                suppressMoveSave = false
            }
        }
        saveFrame()
    }

    func windowDidMove(_ notification: Notification) {
        guard !suppressMoveSave else { return }
        // Wait for drag release before clamping under the bar so we never fight the user's drag
        if NSEvent.pressedMouseButtons & 1 == 1 { return }
        handleDragged()
    }

    // MARK: web view

    /// Pages are local files; a clicked link to anything else opens in the app that handles it.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.scheme == "about" || (url.isFileURL && url.path.hasPrefix(explainDir)) { decisionHandler(.allow); return }
        if navigationAction.navigationType == .linkActivated, isAllowedExplainerExternalScheme(url.scheme) {
            // A click the Code previews take to an editor opens the file there; any other click opens the link
            if openInEditor?(url) != true { open(url) }
        }
        decisionHandler(.cancel)
    }

    /// Messages from the page: its render report, the text of a code block's copy button, and what is
    /// selected (the panel never becomes key, so Command-C reaches the page through {@link PageSelection}).
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String,
              let sheet = ([base] + stacked).first(where: { $0.webView === message.webView }) else { return }
        // On resume WebKit draws even a closed Explainer. Confirm every build below, but time only the page on screen.
        if type == "rendered", body["page"] as? Int == shown,
           panel.isVisible, panel.alphaValue > 0, panel.isOnActiveSpace {
            timingPageRendered(body["buildId"] as? String)
        }
        switch type {
        case "rendered":
            if let data = sanitizeRenderedReport(body) {
                // Per-build confirmation first so parallel `dw explain` calls cannot erase or cross-consume acks.
                if let buildId = body["buildId"] as? String,
                   let reportPath = explainRenderedReportPath(forBuildId: buildId) {
                    try? FileManager.default.createDirectory(atPath: explainRenderedDir, withIntermediateDirectories: true)
                    try? data.write(to: URL(fileURLWithPath: reportPath), options: .atomic)
                }
                // Backwards-compatible latest report for any reader still checking rendered.json.
                try? data.write(to: URL(fileURLWithPath: explainRenderedPath), options: .atomic)
            }
        case "copy":
            guard let text = body["text"] as? String else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        case "selection":
            sheet.selection.update(text: body["text"] as? String ?? "", isArea: body["isArea"] as? Bool == true)
        case "reading":
            onReading?(body)
        case "codeLink":
            // Drop queued messages from a replaced or loading page, and from one that is covered
            guard sheet === top, !sheet.isLoading, shown > 0 else { return }
            if let senderURL = message.frameInfo.request.url, senderURL.isFileURL,
               let expectedFile = pages.first(where: { $0.n == shown })?.file,
               senderURL.lastPathComponent != URL(fileURLWithPath: expectedFile).lastPathComponent {
                return
            }
            // What the page says is data: a link without a box on screen is no link
            let box = screenRect(pageRect: body["rect"])
            onCodeLink?(box == nil ? nil : body["href"] as? String, box ?? .zero,
                        box == nil ? nil : body["values"], box == nil ? nil : body["source"], body["pressed"] as? Bool == true)
        case "explainSelection":
            guard !sheet.isLoading, sheet.page > 0 else { return }
            sheet.select(ExplainSelection(body), place: body["place"])
        case "explainPlace":
            sheet.moveExplainButton(to: body["place"])
        default:
            break
        }
    }

    /// A rectangle of the page on screen.
    ///
    /// @param value - `[left, top, width, height]` in CSS pixels of the page's viewport, as a message of the page holds it.
    /// @returns The rectangle in screen points (bottom-left origin); nil when the value is no box a
    ///   page can hold ({@link codeLinkPageBox}), or the panel is in no window.
    private func screenRect(pageRect value: Any?) -> NSRect? {
        guard let v = codeLinkPageBox(value) else { return nil }
        return webView.screenRect(ofPage: NSRect(x: v[0], y: v[1], width: v[2], height: v[3]))
    }

    /// The sheet a load belongs to; nil for one that a newer load of its web view replaced.
    private func sheet(loading navigation: WKNavigation?) -> PageSheet? {
        ([base] + stacked).first { navigation != nil && $0.navigation === navigation }
    }

    /// New document committed: the replaced page is gone, so messages from the new page may be accepted
    /// before `didFinish` fires (inline scripts run between `didCommit` and `didFinish`).
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { sheet(loading: navigation)?.endLoading() }

    /// A page finished loading: the HUD gives it back what is kept for it (see Reading.swift).
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let sheet = sheet(loading: navigation) else { return }
        sheet.endLoading()
        reveal(sheet)
        if sheet.page > 0 { onPageLoaded?(sheet.page) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { sheet(loading: navigation)?.endLoading() }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        sheet(loading: navigation)?.endLoading()
    }

    // MARK: reading marks

    /// Where a block of a page is (`@p2.b3` of an Annotation).
    ///
    /// Called by the HUD's {@link AnnotationStage}: with `scrolls` once before the pointer starts, then every 0.1 s while an
    /// Annotation stands beside it.
    ///
    /// @param scrolls - Turn to the page and scroll the block into view: the panel is the HUD's own, so it needs no demonstration.
    /// @param then - Gets the block's frame in points from the top left of the display, on the main thread.
    func block(_ n: Int, _ number: Int, scrolls: Bool, then: @escaping (AnnotationLookResult) -> Void) {
        guard isOn, pages.contains(where: { $0.n == n }) else { then(.gone); return }
        if scrolls {
            // Closed by the reader: what the words are about has to be there
            if !settings.isOn("explain.visible") { settings.set("explain.visible", 1) }
            if shown != n { show(n) }
            if !isInSight { bringToFront() }
        }
        guard scrolls else { askBlock("at(\(number))", page: n) { result, _ in then(result) }; return }
        // Until the page is there: one with diagrams takes some seconds to be drawn
        var tries = 0
        func again() {
            tries += 1
            askBlock("at(\(number))", page: n) { [weak self] result, isDrawn in
                guard let self else { return }
                if !isDrawn, tries < 100 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { again() }
                } else if result == .outOfView {
                    // It says at once where the block will stand
                    self.askBlock("show(\(number))", page: n) { result, _ in then(result) }
                } else {
                    then(result)
                }
            }
        }
        again()
    }

    /// The blocks of the page on screen, for a question about it; none while the panel is out of sight or the page is drawn.
    func blocks(_ then: @escaping ([QuestionFieldRule.Block]) -> Void) {
        guard isInSight, shown > 0, !top.isLoading else { then([]); return }
        top.webView.evaluateJavaScript("window.dwBlocks ? dwBlocks.list() : []") { value, _ in
            then((value as? [[String: Any]] ?? []).compactMap { block in
                guard let number = block["index"] as? Int, let kind = block["kind"] as? String, let text = block["text"] as? String else { return nil }
                return QuestionFieldRule.Block(number: number, kind: kind, text: text, inView: block["inView"] as? Bool ?? false)
            })
        }
    }

    /// Ask a page about a block (`window.dwBlocks` of explainer/page.html).
    ///
    /// @param answer - Its second value is false while the page is not drawn yet, with its diagrams.
    private func askBlock(_ question: String, page n: Int, _ answer: @escaping (AnnotationLookResult, Bool) -> Void) {
        let then: (AnnotationLookResult) -> Void = { answer($0, true) }
        guard let sheet = ([base] + stacked).last(where: { $0.page == n }), sheet === top else { then(.gone); return }
        guard panel.isVisible, panel.alphaValue > 0, panel.isOnActiveSpace, let height = NSScreen.main?.frame.height else { then(.covered); return }
        sheet.webView.evaluateJavaScript("window.dwBlocks ? dwBlocks.\(question) : 'later'") { [weak self, weak sheet] value, _ in
            guard value as? String != "later", sheet?.isLoading == false else { answer(.gone, false); return }
            // Another page may have come over it while it answered
            guard let self, sheet === self.top, sheet?.page == n else { then(.gone); return }
            guard let found = value as? [String: Any], let rect = found["rect"] as? [Double], rect.count == 4,
                  let place = sheet?.webView.screenRect(ofPage: NSRect(x: rect[0], y: rect[1], width: rect[2], height: rect[3])) else { then(.gone); return }
            guard found["inView"] as? Bool == true else { then(.outOfView); return }
            let frame = CGRect(x: place.minX, y: height - place.maxY, width: place.width, height: place.height)
            let rest = AnnotationRule.rest(on: frame)
            // Under the Mirror or a Dialog nobody sees it
            let isUnder = NSApp.windows.contains {
                $0 !== self.panel && $0.isVisible && $0.alphaValue > 0 && !$0.ignoresMouseEvents && $0.isOnActiveSpace && $0.level > self.panel.level
                    && $0.frame.contains(NSPoint(x: rest.x, y: height - rest.y))
            }
            guard !isUnder else { then(.covered); return }
            let above = self.overlappingWindows(CGRect(x: rest.x - 1, y: rest.y - 1, width: 2, height: 2), CGWindowID(self.panel.windowNumber))
            then(above.isEmpty ? .at(frame) : .covered)
        }
    }

    /// Run a script in the page on screen, or in page `n`, which a stacked one may cover.
    func evaluate(_ script: String, page n: Int? = nil) {
        ([base] + stacked).last { $0.page == n ?? shown }?.webView.evaluateJavaScript(script)
    }

    /// Show how much of the page is read: the count in the header and the line under it. `total` 0 hides both.
    func setProgress(read: Int, total: Int, animated: Bool) {
        readCount.set(read: read, total: total, animated: animated)
        progressLine.isHidden = total <= 0
        progressLine.set(total > 0 ? CGFloat(read) / CGFloat(total) : 0, animated: animated)
    }

    /// Where the count in the header is on screen, or nil while it is not shown.
    func chipCentre() -> NSPoint? {
        guard !readCount.isHidden, let window = readCount.window else { return nil }
        let frame = window.convertToScreen(readCount.convert(readCount.bounds, to: nil))
        return NSPoint(x: frame.midX, y: frame.midY)
    }

    /// The part of the panel under its header, on screen: where a page lies.
    var contentFrame: NSRect {
        let frame = panel.frame
        return NSRect(x: frame.minX, y: frame.minY, width: frame.width, height: frame.height - Self.headerHeight)
    }

    /// Title of page `n` ("" when there is no such page).
    func title(of n: Int) -> String { pages.first { $0.n == n }?.title ?? "" }
}
