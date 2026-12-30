// The Explain button of the Explainer (issue 239): the reader selects a text or a part of a diagram on a page, presses
// Explain beside it, and the agent answers with a page stacked over the one on screen. This file has the sheet a page is
// drawn in, with that button; the line at the panel's foot while a page is being written; and the press on its way to the
// session. What may be selected and what is sent are plain functions in ExplainRules.swift; the page's half is
// `startExplainSelection` in explainer/page.html.
import AppKit
import WebKit

/// One `<page>.<count>.json` for each selection the reader asked about: `{"page": 4, "asked": "…"}`. Written by the HUD
/// at a press, read by `dw explain --over 4.2`, removed with the pages.
let explainSelectionsDir = "\(explainDir)/selections"

/// One page of the Explainer in a web view of its own: the page of the panel, or one stacked over it.
///
/// Why it exists: a page under a stacked one stays as it is, so that closing the stacked one leaves the reader exactly
/// where they were. Each has its own selection, pointer and Explain button. Made by {@link Explainer}.
final class PageSheet: NSView {
    let webView: ReadingWebView
    /// What is selected on the page, for Command-C.
    let selection: PageSelection
    /// Where the pointer is on the page, for its hover links.
    let pointer: PagePointer
    let loading = NavigationLoad()
    /// Number of the page in it (0 = none).
    private(set) var page = 0
    /// The load under way, or the last one.
    private(set) var navigation: WKNavigation?
    /// True while a load is in flight: messages of the page it replaces are dropped.
    private(set) var isLoading = false
    /// Holds a stacked page a little lower until it is shown; nil once it is ({@link Explainer.stack}).
    var lowered: NSLayoutConstraint?
    /// Asks the agent about a selection; nil when the press could not be sent.
    var onExplain: ((ExplainSelection) -> ExplainRequest?)?

    private let explainButton = CapsuleButton(style: .primary)
    /// In the button's place once it was pressed: how far the press is.
    private let explainWait = ExplainWait()
    private var chosen: ExplainSelection?
    /// The end of the selection, from the top left of the view; nil while it is out of sight.
    private var end: (box: NSRect, before: Bool)?
    /// The name of the press for this selection, while its page is being written, and what is said of it.
    private var asked: String?
    private var words: String?
    private var isStopped = false
    /// When the file of the page was written that is drawn.
    private var written: Date?

    init(panel: NSPanel) {
        let config = WKWebViewConfiguration()
        // Pages are local and self-contained: nothing is kept between launches
        config.websiteDataStore = .nonPersistent()
        webView = ReadingWebView(frame: .zero, configuration: config)
        // Before the first page loads: its script goes into the pages loaded after this
        selection = PageSelection(panel: panel, webView: webView)
        pointer = PagePointer(webView: webView)
        super.init(frame: .zero)
        wantsLayer = true
        // The page paints its own dark background; without this the view flashes white while loading
        if webView.responds(to: Selector(("_setDrawsBackground:"))) { webView.setValue(false, forKey: "drawsBackground") }
        webView.frame = bounds
        webView.autoresizingMask = [.width, .height]
        addSubview(webView)
        loading.install(over: webView)
        explainButton.target = self
        explainButton.action = #selector(explainTapped)
        explainButton.helpText = "選んだ所の説明を、このページの上に重ねて出します"
        explainButton.label = ExplainRule.label
        explainButton.uiTerm = .explainButton
        explainWait.uiTerm = .deliveryLine
        explainButton.isHidden = true
        addSubview(explainButton)
        addSubview(explainWait)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// Counted from the top left, as the page does.
    override var isFlipped: Bool { true }

    override func layout() {
        super.layout()
        placeButton()
    }

    /// Load page `n` from its file. What was selected in the page before is gone.
    ///
    /// @param writes - The page writes its text out, one character at a time ({@link WritingRule}).
    func load(_ n: Int, file: String, writes: Bool = false) {
        page = n
        isLoading = true
        written = mtime(file)
        selection.reset()
        select(nil, place: nil)
        loading.start()
        // Read access to the whole folder: pages load the shared libraries from `vendor/`
        navigation = webView.loadFileURL(WritingRule.address(of: file, writes: writes), allowingReadAccessTo: URL(fileURLWithPath: explainDir, isDirectory: true))
    }

    /// The pages were cleared.
    func empty() {
        page = 0
        endLoading()
        navigation = nil
        selection.reset()
        select(nil, place: nil)
        webView.loadHTMLString("", baseURL: nil)
    }

    func endLoading() {
        loading.end()
        isLoading = false
    }

    /// Whether the page's file was written again since it was drawn.
    func isOutdated(file: String) -> Bool { mtime(file) != written }

    /// The sheet goes: nothing the page still says is heard.
    func retire() {
        page = 0
        endLoading()
        selection.reset()
        webView.stopLoading()
        webView.configuration.userContentController.removeAllScriptMessageHandlers()
    }

    // MARK: the Explain button

    /// Take up what the page says is selected; nil when nothing is.
    func select(_ chosen: ExplainSelection?, place: Any?) {
        self.chosen = chosen
        asked = nil
        words = nil
        moveExplainButton(to: place)
    }

    /// The page moved under the button, or the button is new.
    ///
    /// @param place - `[x, top, height, before]` in CSS pixels, as the page sends it; anything else hides the button.
    func moveExplainButton(to place: Any?) {
        end = nil
        if let values = place as? [Any], values.count == 4, let before = values[3] as? Bool {
            let numbers = values.prefix(3).compactMap { ($0 as? NSNumber)?.doubleValue }.filter { $0.isFinite && abs($0) < 100_000 }
            if numbers.count == 3 {
                let zoom = webView.pageZoom
                end = (NSRect(x: numbers[0] * zoom, y: numbers[1] * zoom, width: 0, height: max(0, numbers[2]) * zoom), before)
            }
        }
        placeButton()
    }

    /// Say on the button how far the press is, and show it only where a press can go out.
    func update(_ requests: [ExplainRequest], isStopped: Bool) {
        self.isStopped = isStopped
        let request = requests.first { $0.id == asked }
        // Answered, or given up: the same selection can be asked about again
        if request == nil { asked = nil }
        words = request?.words
        placeButton()
    }

    /// True while the button lies over a point of the view: the page under it hears no pointer there.
    func explainButtonCovers(_ point: NSPoint) -> Bool { !explainButton.isHidden && explainButton.frame.contains(point) }

    /// The button, or the words that took its place, at the end of the selection.
    private func placeButton() {
        let isShown = chosen != nil && end != nil && !isStopped
        explainButton.isHidden = !isShown || words != nil
        explainWait.show(isShown ? words : nil)
        guard let end, isShown else { return }
        let view: NSView = words == nil ? explainButton : explainWait
        let size = words == nil ? explainButton.intrinsicContentSize : explainWait.fittingSize
        view.frame = ExplainRule.buttonFrame(size: size, end: end.box, before: end.before, in: bounds)
    }

    @objc private func explainTapped() {
        guard let chosen, asked == nil, let request = onExplain?(chosen) else { return }
        asked = request.id
        words = request.words
        placeButton()
    }
}

/// Says that a page is being written, with a spinner: in the place of the pressed button, and at the Explainer's foot.
///
/// Why it exists: the reader sees at once that the press counts, and the line at the foot stays while they read on and the
/// selection leaves the screen. Owned by {@link PageSheet} and by {@link Explainer}.
final class ExplainWait: NSView {
    private let spinner = NSProgressIndicator()
    private let label = NSTextField(labelWithString: "")
    /// What it says; "" while it is hidden.
    var words: String { isHidden ? "" : label.stringValue }

    init() {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 15
        layer?.backgroundColor = NSColor(rgba: AppearanceRule.explainerBackground).cgColor
        layer?.borderColor = explainAccent.withAlphaComponent(0.6).hudCG
        layer?.borderWidth = 1
        spinner.style = .spinning
        spinner.controlSize = .small
        label.font = .systemFont(ofSize: 13)
        label.textColor = .labelColor
        label.lineBreakMode = .byTruncatingTail
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        for view in [spinner, label] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        NSLayoutConstraint.activate([
            heightAnchor.constraint(equalToConstant: 30),
            spinner.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12), spinner.centerYAnchor.constraint(equalTo: centerYAnchor),
            label.leadingAnchor.constraint(equalTo: spinner.trailingAnchor, constant: 8), label.centerYAnchor.constraint(equalTo: centerYAnchor),
            label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
        ])
        isHidden = true
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// The page under it keeps its clicks: the line is no control.
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func show(_ line: String?) {
        guard line != (isHidden ? nil : label.stringValue) else { return }
        isHidden = line == nil
        label.stringValue = line ?? ""
        if line == nil { spinner.stopAnimation(nil) } else { spinner.startAnimation(nil) }
    }
}

extension HUD {
    /// Take the presses on the Explain button. Called once at launch.
    func startExplaining() {
        explainer.onExplain = { [weak self] selection, page in self?.explainPressed(selection, page: page) }
        // The pages are gone, and what was asked about them
        let clearPreviews = explainer.onCleared
        explainer.onCleared = { [weak self] in
            clearPreviews?()
            self?.explainRequests = []
        }
    }

    /// The reader asks about a selection: the message goes to the session as a feedback button's does.
    ///
    /// Why it exists: a question about a word meant writing it into the Mirror and coming back to the page. An open
    /// Next dialog stays open, and its wait ends with 76, as for any message. Called by the button of a {@link PageSheet}.
    ///
    /// @returns What the panel waits for now; nil when nothing was sent: the button stays as it was, and the bar says why.
    func explainPressed(_ selection: ExplainSelection, page: Int) -> ExplainRequest? {
        guard !isStopOn() else { return nil }
        // Before the line is written, so that an ack of the press is never older than the press
        let sentAt = Date()
        let id = ExplainRule.nextID(page: page, files: (try? FileManager.default.contentsOfDirectory(atPath: explainSelectionsDir)) ?? [])
        let text = ExplainRule.message(selection, id: id, page: page, title: explainer.title(of: page), dialog: dialog.id.isEmpty ? nil : dialog.question)
        let file = "\(explainSelectionsDir)/\(id).json"
        try? FileManager.default.createDirectory(atPath: explainSelectionsDir, withIntermediateDirectories: true)
        // The file first: the command in the message reads it. Marked as a press: it does not lift a Stop
        guard let data = try? JSONSerialization.data(withJSONObject: ["page": page, "asked": selection.inOneLine(200)], options: [.sortedKeys]),
              (try? data.write(to: URL(fileURLWithPath: file), options: .atomic)) != nil,
              let lineEnd = appendedLineEnd(inboxPath, ["text": text, "card": true]) else {
            unlink(file)
            noteNotSent(ExplainRule.label)
            return nil
        }
        rememberSent(ExplainRule.label, inboxText: text, inboxEnd: lineEnd, at: sentAt)
        appendJournal("💬 \(ExplainRule.label)「\(selection.inOneLine(60))」（Explainer のページ \(page)）")
        sounds.play("tick")
        let request = ExplainRequest(id: id, label: selection.inOneLine(24), page: page, newest: explainer.pages.map(\.n).max() ?? 0,
                                     inboxEnd: lineEnd, at: sentAt)
        explainRequests.append(request)
        // Its refresh shows the request at the panel's foot
        notePending(ExplainRule.label, route: .message, at: sentAt)
        return request
    }

    /// Follow each press until its page is there or no longer comes. Called by {@link HUD.refresh} once the Explainer has
    /// taken up new pages.
    func updateExplaining() {
        let isStopped = isStopOn()
        if !explainRequests.isEmpty {
            let ack = readFileSnapshot(bridgeAckPath)
            explainRequests = explainRequests.compactMap { request in
                var request = request
                let taken = BridgeAckRule.matches(ackData: ack?.data, ackMtime: ack?.mtime, since: request.at, through: request.inboxEnd)
                let isOver = request.look(.init(now: Date(), isTaken: taken, isBusy: modBusy,
                                                isAnswered: request.isAnswered(by: explainer.pages), isStopped: isStopped))
                return isOver ? nil : request
            }
        }
        explainer.update(explainRequests, isStopped: isStopped)
    }
}
