// Note panel of the HUD: short explanations shown right next to the thing they explain (the selected
// lines of code, a button, a table row). The one-line bar is too short for them and the explainer page
// is too far from the code; `dw note` puts a few sentences where the reader is already looking. A Note
// that answers a question stays until the reader closes it (`dw note --keep`, issue 78): the panel
// holds a row per Note, the open one with its page, every other one folded to its header.
import AppKit
import WebKit

/// `dw note` writes `{"id", "title", "width", "seq", "anchor": [x, y, width, height] | null}` here for the
/// Note without `--keep`, which the next such Note replaces. The anchor is the screen rectangle being
/// explained, in points from the top-left corner (what accessibility bounds and screenshots give).
/// `dw note --clear`, a new explainer page and `dw debug resume` remove the file.
let notePath = "\(explainDir)/note.json"
/// The Note without `--keep` rendered as a page (from `explainer/note.html`), beside the explainer's `vendor/` libraries.
let notePagePath = "\(explainDir)/note.html"
/// Where the HUD says the Note without `--keep` is on screen (`{"id", "frame", "whole"}`): `dw note` waits for it.
let noteShownPath = "\(explainDir)/note-shown.json"
/// The kept Notes (`dw note --keep`), each in files of its own so that `dw` and the HUD never write the
/// same one: `<id>.json` (as `note.json`, and `closed`: the title of the oldest Note a sixth one closed)
/// and `<id>.html` written by `dw`, `<id>-shown.json` written by the HUD. The HUD removes all three when
/// the reader closes the Note; `dw note --clear [<id>]`, `dw start` and `dw end` remove them too. The
/// HUD lists the folder only when its modification time changed.
let noteKeptDir = "\(explainDir)/kept"

/// One Note the panel holds, as its file says.
struct HeldNote: Equatable {
    var row: NoteRow
    var width: CGFloat
    /// What it explains, in Cocoa screen coordinates (nil = nothing in particular).
    var anchor: NSRect?
    /// The lines `dw note --code` marked (`L53-59`), and whether the IDE read them back.
    var lines: String?
    var linesChecked: Bool
    /// The title of the oldest kept Note this one closed (a sixth kept Note).
    var closed: String?
    var pagePath: String
    var shownPath: String

    /// Read a Note's file.
    ///
    /// @returns nil while the file is missing or is not a Note.
    static func read(_ path: String, pagePath: String, shownPath: String, kept: Bool) -> HeldNote? {
        guard let data = FileManager.default.contents(atPath: path),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = object["id"].map({ "\($0)" }), !id.isEmpty else { return nil }
        return HeldNote(row: NoteRow(id: id, title: object["title"] as? String ?? "", seq: (object["seq"] as? NSNumber)?.intValue ?? 0, kept: kept),
                        width: min(max(CGFloat((object["width"] as? NSNumber)?.doubleValue ?? 460), 280), 900),
                        anchor: cocoaRect(object["anchor"]), lines: object["lines"] as? String, linesChecked: object["linesChecked"] as? Bool ?? true,
                        closed: object["closed"] as? String, pagePath: pagePath, shownPath: shownPath)
    }
}

/// The panel's content: rows from the top down.
final class NoteRowsView: NSView {
    override var isFlipped: Bool { true }
}

/// The header of one row of the Note panel: chevron, title, the marked lines, the place, ×.
///
/// Why it exists: a press on it opens its row, and a press that moves 3 pt or more drags the panel. The
/// window server's drag (`performDrag`) returns at once and may send no release, so a press could not be
/// told from a drag after it: the header moves the panel itself and knows when the button goes up.
/// Made by {@link NotePanel} for each Note.
final class NoteHeader: HoverCursorView {
    /// Where the pointer is on screen. A property so that the acting check can hold it (W108).
    static var pointer: () -> NSPoint = { NSEvent.mouseLocation }
    let id: String
    /// The reader opened this row (a press that did not drag, or VoiceOver's press).
    var onOpen: (() -> Void)?
    var onClose: (() -> Void)?
    /// A drag of the panel by this header ended.
    var onDragEnd: (() -> Void)?
    /// A line in the accent between this row and the one above it.
    var showsLine = false { didSet { needsDisplay = true } }
    private let chevron = NSImageView()
    let titleLabel = NSTextField(labelWithString: "")
    let linesLabel = NSTextField(labelWithString: "")
    let placeLabel = NSTextField(labelWithString: "")
    /// Shown once the reader pressed "理解した" in the open row (see Reading.swift).
    let readingMark = NSTextField(labelWithString: "✓ 理解")
    private var readingMarkWidth: NSLayoutConstraint?
    private(set) lazy var closeButton = IconButton(symbol: "xmark", label: "説明バナーを閉じる", pointSize: 12, target: self, action: #selector(closeTapped))
    private(set) var isOpen = false
    /// Where the press began and where the panel was then; nil while no press is held.
    private var press: (pointer: NSPoint, origin: NSPoint)?
    /// True once the held press moved 3 pt or more: it drags, and its release opens nothing.
    private(set) var isDragging = false

    override var hoverCursor: NSCursor { .openHand }
    /// The first click opens or drags: the panel is never the key window.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    init(id: String) {
        self.id = id
        super.init(frame: .zero)
        chevron.symbolConfiguration = .init(pointSize: 10, weight: .semibold)
        titleLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        titleLabel.lineBreakMode = .byTruncatingTail
        // Only the title is cut: the lines and the place keep their width
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        for label in [linesLabel, placeLabel] {
            label.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
            label.textColor = .secondaryLabelColor
            label.setContentCompressionResistancePriority(.required, for: .horizontal)
            label.setContentHuggingPriority(.required, for: .horizontal)
        }
        readingMark.font = .systemFont(ofSize: 11, weight: .semibold)
        readingMark.textColor = NSColor(calibratedRed: 0.16, green: 0.11, blue: 0, alpha: 1)
        readingMark.alignment = .center
        readingMark.wantsLayer = true
        readingMark.layer?.cornerRadius = 8
        readingMark.isHidden = true
        closeButton.hasExactFrame = true
        uiTerm = .noteHeader
        closeButton.uiTerm = .closeButton
        readingMark.uiTerm = .readingMark
        for v in [chevron, titleLabel, linesLabel, placeLabel, readingMark, closeButton] as [NSView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            addSubview(v)
        }
        let badgeWidth = readingMark.widthAnchor.constraint(equalToConstant: 0)
        readingMarkWidth = badgeWidth
        NSLayoutConstraint.activate([
            chevron.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
            chevron.centerYAnchor.constraint(equalTo: centerYAnchor),
            chevron.widthAnchor.constraint(equalToConstant: 12),
            titleLabel.leadingAnchor.constraint(equalTo: chevron.trailingAnchor, constant: 6),
            titleLabel.centerYAnchor.constraint(equalTo: centerYAnchor),
            linesLabel.leadingAnchor.constraint(equalTo: titleLabel.trailingAnchor, constant: 8),
            linesLabel.firstBaselineAnchor.constraint(equalTo: titleLabel.firstBaselineAnchor),
            placeLabel.leadingAnchor.constraint(greaterThanOrEqualTo: linesLabel.trailingAnchor, constant: 8),
            placeLabel.firstBaselineAnchor.constraint(equalTo: titleLabel.firstBaselineAnchor),
            readingMark.leadingAnchor.constraint(equalTo: placeLabel.trailingAnchor, constant: 6),
            readingMark.centerYAnchor.constraint(equalTo: centerYAnchor),
            readingMark.heightAnchor.constraint(equalToConstant: 17),
            badgeWidth,
            closeButton.leadingAnchor.constraint(equalTo: readingMark.trailingAnchor, constant: 2),
            closeButton.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -4),
            closeButton.centerYAnchor.constraint(equalTo: centerYAnchor),
            closeButton.widthAnchor.constraint(equalToConstant: 28),
            closeButton.heightAnchor.constraint(equalToConstant: 28),
        ])
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
    }
    required init?(coder: NSCoder) { fatalError("not used") }

    /// Show what the row is: its title (cut, with the whole title as the tooltip), its lines (never
    /// cut), its place among the kept Notes, and whether it is the open row.
    func show(_ note: HeldNote, place: String?, label: String, open: Bool) {
        isOpen = open
        titleLabel.stringValue = NoteRule.shownTitle(note.row.title)
        helpText = open ? nil : NavigationRule.openNote
        // A folded row's title can be cut too: its tooltip keeps the whole title, with how to open the Note under it
        titleLabel.helpText = open ? titleLabel.stringValue : "\(titleLabel.stringValue)\n\(NavigationRule.openNote)"
        setAccessibilityHelp(helpText)
        linesLabel.stringValue = note.lines.map { NoteRule.linesText($0, checked: note.linesChecked) } ?? ""
        placeLabel.stringValue = place ?? ""
        chevron.image = NSImage(systemSymbolName: open ? "chevron.down" : "chevron.right", accessibilityDescription: nil)
        setAccessibilityLabel(label)
        setAccessibilityExpanded(open)
        if !open { showDone(false) }
        applyLook()
    }

    /// The badge "✓ 理解" in the header of the open row.
    func showDone(_ shown: Bool) {
        readingMark.isHidden = !shown
        readingMarkWidth?.constant = shown ? 50 : 0
    }

    /// Colours: the open row's title in the Note's yellow, a folded one's dimmer. Called by {@link show}.
    func applyLook() {
        let colour = isOpen ? noteHeadingColor : NSColor.secondaryLabelColor
        titleLabel.textColor = colour
        chevron.contentTintColor = colour
        readingMark.layer?.backgroundColor = noteAccent.hudCG
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard showsLine else { return }
        // One line between rows, in the accent at 40 %
        noteAccent.withAlphaComponent(0.4).setFill()
        NSRect(x: 0, y: bounds.height - 1, width: bounds.width, height: 1).fill()
    }

    override func accessibilityPerformPress() -> Bool {
        onOpen?()
        return true
    }

    @objc private func closeTapped() { onClose?() }

    override func mouseDown(with event: NSEvent) {
        press = (Self.pointer(), window?.frame.origin ?? .zero)
        isDragging = false
    }

    override func mouseDragged(with event: NSEvent) {
        guard let press, let window else { return }
        let now = Self.pointer()
        let dx = Double(now.x - press.pointer.x), dy = Double(now.y - press.pointer.y)
        if !isDragging, NoteRule.startsDrag(dx: dx, dy: dy) {
            isDragging = true
            NSCursor.closedHand.set()
        }
        guard isDragging else { return }
        window.setFrameOrigin(NSPoint(x: press.origin.x + CGFloat(dx), y: press.origin.y + CGFloat(dy)))
    }

    override func mouseUp(with event: NSEvent) {
        super.mouseUp(with: event)
        guard press != nil else { return }
        press = nil
        if isDragging {
            isDragging = false
            onDragEnd?()
        } else {
            onOpen?()
        }
    }
}

/// The Note panel: one panel, a row per Note, placed like a tooltip beside the Note that arrived.
///
/// Why it exists: explaining selected code in the status bar meant one or two truncated lines, and
/// the explainer page hides behind the app while the code is read; and a second question removed the
/// answer to the first (issue 78). The rows stay in their order from top to bottom (kept Notes oldest
/// first, the Note without `--keep` last); a Note that arrives opens and the one before it folds; a
/// press on a folded header opens that Note in its place. Created and owned by {@link HUD};
/// {@link HUD.refresh} calls {@link NotePanel.refresh} on every tick to pick up what `dw note` wrote.
final class NotePanel: NSObject, WKNavigationDelegate, WKScriptMessageHandler, NSWindowDelegate {
    private static let headerHeight = CGFloat(NoteRule.headerHeight)

    let panel = ReadingPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    private let root = NoteRowsView()
    private let webView: ReadingWebView
    /// Only the hidden navigation logs a warmup. The first real Note may supersede it at any time.
    private var preload: WKNavigation?
    /// Modification times of `note.json` and of the kept Notes' folder when last read (nil = absent).
    private var unkeptStamp: Date?
    private var keptStamp: Date?
    /// The Notes as their files said at the last read.
    private var unkept: HeldNote?
    private var kept: [String: HeldNote] = [:]
    /// The Note without `--keep` the reader closed: it stays closed until the next one.
    private var dismissedUnkept: String?
    /// Every id seen since launch: a Note not among them has arrived.
    private var known: Set<String> = []
    private var hasRead = false
    /// The rows from top to bottom, and the Note that is open.
    private(set) var rows: [NoteRow] = []
    private(set) var openID: String? {
        didSet { if oldValue != openID { onNoteChange?() } }
    }
    private(set) lazy var pointer = PagePointer(webView: webView)
    var onNoteChange: (() -> Void)?
    /// The open Note's page said which code link is under the pointer, or nil for none, its box on screen, and whether
    /// the reader pressed it, as {@link Explainer.onCodeLink}.
    var onCodeLink: ((String?, NSRect, Bool) -> Void)?
    /// Opens a link of the Note in another app; replaceable in checks so no browser opens, as {@link Explainer.open} is.
    var openLink: (URL) -> Void = { NSWorkspace.shared.open($0) }
    /// Opens the code link a click came from in an editor, and says whether it did: false, or nil before it
    /// is set, leaves the click to {@link NotePanel.openLink}. Set by {@link CodePreviews.attach}; asked first by
    /// `webView(_:decidePolicyFor:decisionHandler:)`, as {@link Explainer.openInEditor} is.
    var openInEditor: ((URL) -> Bool)?
    private(set) var headers: [String: NoteHeader] = [:]
    /// Height of each Note's page in points, once its page reported it.
    private var heights: [String: CGFloat] = [:]
    /// The report last written to each Note's shown file ({@link NoteShownLog}).
    private var shownLog = NoteShownLog()
    /// True from a Note's arrival until it is placed beside its anchor.
    private var placesBesideAnchor = false
    /// The Note that arrived and is not on screen yet: its first moment on screen goes into the timing log.
    private var awaitsFirstShow: String?
    /// The anchor the panel was last placed beside: Default Layout places it there again ({@link placeAgain}).
    private var placementAnchor: NSRect?
    /// What the status bar says for 4 s after a sixth kept Note closed the oldest, from when, on
    /// {@link NotePanel.clock}, and the time `status.txt` was last written then.
    private var notice: (text: String, since: TimeInterval, statusStamp: Date?, dialogStamp: Date?)?
    /// The open Note's selection, for Command-C (see {@link PageSelection}).
    private(set) lazy var selection = PageSelection(panel: panel, webView: webView)
    /// "理解した" was pressed in the open Note: its id and title.
    var onUnderstood: ((String, String) -> Void)?
    /// The open Note's page finished loading: its id.
    var onLoaded: ((String) -> Void)?
    /// Says a line to VoiceOver ({@link HUD.announce}), handed over at launch (Reading.swift).
    var announce: (String) -> Void = { _ in }
    /// The HUD's clock ({@link HUD.actingClock}), handed over at launch: the acting check holds it.
    var clock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    /// Id of the open Note ("" when none).
    var currentID: String { openID ?? "" }
    /// Title of the open Note.
    var title: String { openID.flatMap { note($0) }.map { NoteRule.shownTitle($0.row.title) } ?? "" }
    /// The open Note's page on screen (the panel's frame while no row is open).
    var openPageFrame: NSRect {
        guard openID != nil, !webView.isHidden else { return panel.frame }
        return panel.convertToScreen(webView.convert(webView.bounds, to: nil))
    }
    /// The area of a screen the panel may take: {@link HUD.usableFrame}, handed over by the HUD at
    /// launch. The whole screen until then.
    var usableFrame: (NSScreen) -> NSRect = { $0.frame }
    /// Where words of Annotations stand, handed over by the HUD at launch: they lie in front of the panel, often beside
    /// the same lines.
    var writtenWords: () -> [NSRect] = { [] }
    /// The Status bar's frame and whether it is in Default Layout, handed over by the HUD at launch.
    var barFrame: () -> NSRect = { .zero }
    var barInLayout: () -> Bool = { false }
    /// Suppresses `windowDidMove` drag handling while the panel's frame is set here.
    private var isPlacing = false
    // A fold can finish after the next one has started. The headers can already have their final
    // widths while AppKit is still moving the panel (issue 110).
    private var foldsInFlight = 0
    /// The open Note and what it explains, for Dimming ({@link HUD.explainedNote}); nil without one, and on another Space.
    /// A Note that has just arrived counts before its page is drawn.
    var explained: (id: String, anchor: NSRect?)? {
        guard let id = openID, let held = note(id), !panel.isOnAnotherSpace else { return nil }
        return (id, held.anchor)
    }
    /// The reader opened a folded Note: it explains again.
    var onReopen: ((String) -> Void)?
    var isOpenAndPlaced: Bool {
        guard let openID else { return false }
        return (heights[openID] ?? 0) > 0 && !placesBesideAnchor && foldsInFlight == 0 && !isPlacing
    }

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        webView = ReadingWebView(frame: .zero, configuration: config)
        super.init()
    }

    /// Build the panel. Called once by the HUD at launch.
    func attach() {
        panel.delegate = self
        // A tooltip: above the app it points into, whichever app that is, on that app's desktop only
        panel.level = .floating
        panel.collectionBehavior = stageCollectionBehavior
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false

        // One outline and one shadow for every row: the outer corners only
        root.wantsLayer = true
        root.layer?.cornerRadius = surfaceCornerRadius
        root.layer?.masksToBounds = true
        // Opaque: the note lies over code, and code under text makes both hard to read
        root.layer?.backgroundColor = NSColor(rgba: AppearanceRule.noteBackground).cgColor
        root.layer?.borderColor = noteAccent.hudCG
        root.layer?.borderWidth = surfaceBorderWidth

        webView.navigationDelegate = self
        webView.configuration.userContentController.add(self, name: "dw")
        // Before the first note loads: its script goes into the pages loaded after this
        _ = selection
        _ = pointer
        if webView.responds(to: Selector(("_setDrawsBackground:"))) { webView.setValue(false, forKey: "drawsBackground") }
        webView.isHidden = true
        root.addSubview(webView)
        panel.contentView = root
        root.uiTerm = .note
        // Start WebKit while the panel is hidden. No Note or frame file belongs to this page.
        let page = "\(explainDir)/note-preload.html"
        if exists(page) {
            preload = webView.loadFileURL(URL(fileURLWithPath: page), allowingReadAccessTo: URL(fileURLWithPath: explainDir, isDirectory: true))
        }
    }

    /// The Note with this id, kept or not.
    private func note(_ id: String) -> HeldNote? { kept[id] ?? (unkept?.row.id == id ? unkept : nil) }

    /// Pick up what `dw note` wrote and show it, or hide the panel when no Note is left. Called on every refresh tick.
    func refresh() {
        let unkeptNow = mtime(notePath), keptNow = mtime(noteKeptDir)
        if !hasRead || unkeptNow != unkeptStamp || keptNow != keptStamp {
            unkeptStamp = unkeptNow
            keptStamp = keptNow
            readNotes()
        }
        showOrHide()
        pointer.checkPresence()
        // A report whose write failed goes again: dw pause reads the fit from the file
        if let open = openID, let report = shownLog.pending(of: open) { reportShown(report.frame) }
    }

    /// The switch moved: the panel goes at once, or comes back with the Notes that are still there. Called by
    /// {@link HUD.applySetting}.
    func switched() {
        showOrHide()
        // The bar may have moved over its place meanwhile: a layout places only the surfaces it sees
        placeAgain()
    }

    /// Order the panel in or out for the Note that is open, and write the moment an arrived Note is on screen.
    ///
    /// Called on every refresh tick, and at once when the open Note's page said how high it is: the Note then
    /// shows without waiting for the next tick.
    private func showOrHide() {
        // A new Note is ordered out until its page reports a height, so it appears on the desktop the
        // user is looking at when `dw note` runs: the one of the app it points into
        // A row the reader opens in a panel on screen keeps the panel there while its page loads: only a Note that
        // arrives waits out of sight for its height
        // Never while the user has the banner switched off, whatever dw wrote (issue 354)
        let wanted = settings.isOn("note.on")
            && (openID.map { (heights[$0] ?? 0) > 0 || (panel.isVisible && !placesBesideAnchor) } ?? false)
        // Out of the way while `dw click-xy` clicks: a floating panel would swallow a click that lands on it.
        // Concealed before it is ordered in: a note that opens while the HUD is hidden never shows
        panel.setConcealed(exists(mirrorSuspendPath))
        if wanted, !panel.isVisible { panel.orderFrontRegardless() }
        if !wanted, panel.isVisible { panel.orderOut(nil) }
        // For dw timing: the Note that arrived is on screen from here (another row the reader opened ends the wait).
        // The panel's alpha says whether it is drawn: it is 0 while the HUD is hidden or a click goes under it
        guard let awaited = awaitsFirstShow else { return }
        if awaited != openID {
            awaitsFirstShow = nil
        } else if TimingRule.isNoteOnScreen(awaiting: awaited, open: openID, height: heights[awaited] ?? 0,
                                            isOrderedIn: panel.isVisible, alpha: panel.alphaValue) {
            timingMark(.noteShown, note(awaited)?.row.kept == true ? .keep : .none)
            awaitsFirstShow = nil
        }
    }

    /// Read `note.json` and the kept Notes' folder, and take in what changed.
    private func readNotes() {
        unkept = unkeptStamp == nil ? nil : HeldNote.read(notePath, pagePath: notePagePath, shownPath: noteShownPath, kept: false)
        var found: [String: HeldNote] = [:]
        if keptStamp != nil {
            for name in (try? FileManager.default.contentsOfDirectory(atPath: noteKeptDir)) ?? [] {
                // <id>.json alone: not the frames the HUD writes, nor dw's files on their way (<id>.json.part)
                guard name.hasSuffix(".json"), !name.hasSuffix("-shown.json"), !name.hasPrefix(".") else { continue }
                let id = String(name.dropLast(5))
                if let note = HeldNote.read("\(noteKeptDir)/\(name)", pagePath: "\(noteKeptDir)/\(id).html",
                                            shownPath: "\(noteKeptDir)/\(id)-shown.json", kept: true), note.row.id == id {
                    found[id] = note
                }
            }
        }
        kept = found
        // The Notes present at launch did not arrive now: nothing is announced for them
        let ids = Set(kept.keys).union(unkept.map { [$0.row.id] } ?? [])
        let arrived = hasRead ? ids.subtracting(known) : []
        known.formUnion(ids)
        hasRead = true
        // The Note without --keep the reader closed stays closed until another one replaces it
        if let dismissed = dismissedUnkept, unkept?.row.id != dismissed { dismissedUnkept = nil }
        update(arrived: arrived)
        for id in arrived.sorted() {
            guard let arrival = note(id), rows.contains(where: { $0.id == id }) else { continue }
            announce(NoteRule.arrivalAnnouncement(of: arrival.row, in: rows))
            if let closed = arrival.closed {
                showNotice(NoteRule.oldestClosedLine(title: closed))
            }
        }
    }

    /// Lay out the rows the Notes make now, open the Note the rules choose, and load its page when it changed.
    ///
    /// @param arrived - Ids of the Notes that came since the last read.
    /// @param chosen - The Note the reader opened, in place of the rules' choice.
    private func update(arrived: Set<String>, opening chosen: String? = nil) {
        let rowsBefore = rows
        var notes = Array(kept.values.map(\.row))
        if let unkept, unkept.row.id != dismissedUnkept { notes.append(unkept.row) }
        rows = NoteRule.rows(notes)
        let opened = chosen.flatMap { id in rows.contains { $0.id == id } ? id : nil }
            ?? NoteRule.opened(current: openID, rows: rows, arrived: arrived)
        let changedOpen = opened != openID
        openID = opened
        // Headers for the rows there are, made once per Note
        for id in headers.keys where !rows.contains(where: { $0.id == id }) {
            headers[id]?.removeFromSuperview()
            headers[id] = nil
            heights[id] = nil
            shownLog.forget(id)
        }
        for (index, row) in rows.enumerated() {
            let header = headers[row.id] ?? makeHeader(row.id)
            if let held = note(row.id) {
                header.show(held, place: NoteRule.place(of: row.id, in: rows),
                            label: NoteRule.accessibilityLabel(of: row, in: rows), open: row.id == openID)
            }
            header.showsLine = index > 0
        }
        guard let open = openID else {
            webView.isHidden = true
            if panel.isVisible { panel.orderOut(nil) }
            return
        }
        if changedOpen {
            // An arrival is placed beside its own anchor; another row that opens leaves the panel where it is
            placesBesideAnchor = arrived.contains(open) || !panel.isVisible
            if arrived.contains(open) { awaitsFirstShow = open }
            load(open, isNews: arrived.contains(open))
        }
        // A folder read again for a frame the HUD wrote itself changes nothing
        guard changedOpen || rows != rowsBefore else { return }
        // The height is known already (a row opened again, or a row went): the panel follows at once
        if (heights[open] ?? 0) > 0, !placesBesideAnchor { reframe(animated: panel.isVisible) } else { layoutRows() }
    }

    private func makeHeader(_ id: String) -> NoteHeader {
        let header = NoteHeader(id: id)
        header.helpText = nil
        header.onOpen = { [weak self] in self?.open(id) }
        header.onClose = { [weak self] in self?.close(id) }
        header.onDragEnd = { [weak self] in self?.handleDragged() }
        root.addSubview(header)
        headers[id] = header
        return header
    }

    /// Open the row of Note `id` in its place, folding the open one. Called by a press on its header.
    func open(_ id: String) {
        guard id != openID, rows.contains(where: { $0.id == id }) else { return }
        onReopen?(id)
        update(arrived: [], opening: id)
    }

    /// Close Note `id` alone: a kept Note's files go, the Note without `--keep` stays closed until the
    /// next one and its `note-shown.json` goes (the file says that this Note is on screen: `dw wait-user
    /// --read --step` asks for no reading of a Note the user closed); the newest Note left opens. Called
    /// by × in its header and once it was understood.
    func close(_ id: String) {
        guard let held = note(id) else { return }
        if held.row.kept {
            for path in ["\(noteKeptDir)/\(id).json", held.pagePath, held.shownPath] { try? FileManager.default.removeItem(atPath: path) }
            kept[id] = nil
        } else {
            dismissedUnkept = id
            try? FileManager.default.removeItem(atPath: held.shownPath)
        }
        update(arrived: [])
    }

    /// Load the page of Note `id`; the panel takes its height once the page reported it.
    ///
    /// @param isNews - The Note has just arrived: with the setting on it writes its text out (issue 324).
    private func load(_ id: String, isNews: Bool) {
        guard let held = note(id) else { return }
        selection.reset()
        webView.pageZoom = CGFloat(settings.value("explain.zoom"))
        // The page is laid out at the Note's width before it is shown, so the height it reports is the real one.
        // A panel on screen keeps its rows where they are: they move with the fold once the height is known
        if !panel.isVisible {
            isPlacing = true
            panel.setFrame(NSRect(origin: panel.frame.origin, size: NSSize(width: held.width, height: 240)), display: false)
            isPlacing = false
            layoutRows()
        }
        panel.setAccessibilityHelp(nil)
        let writes = WritingRule.isWrittenOut(settingOn: settings.isOn(WritingRule.setting), isNews: isNews, goesInFront: !hudHidden)
        webView.loadFileURL(WritingRule.address(of: held.pagePath, writes: writes), allowingReadAccessTo: URL(fileURLWithPath: explainDir, isDirectory: true))
    }

    /// The frames of the headers and of the open Note's page in a panel of `size`.
    private func rowFrames(in size: NSSize) -> (headers: [(NoteHeader, NSRect)], page: NSRect?) {
        let page = max(0, size.height - Self.headerHeight * CGFloat(rows.count) - 2)
        var y: CGFloat = 0, frames: [(NoteHeader, NSRect)] = [], pageFrame: NSRect?
        for row in rows {
            guard let header = headers[row.id] else { continue }
            frames.append((header, NSRect(x: 0, y: y, width: size.width, height: Self.headerHeight)))
            y += Self.headerHeight
            if row.id == openID {
                pageFrame = NSRect(x: 2, y: y, width: size.width - 4, height: page)
                y += page
            }
        }
        return (frames, pageFrame)
    }

    /// Put the headers and the page where a panel of the current size has them.
    private func layoutRows() {
        let frames = rowFrames(in: panel.frame.size)
        for (header, frame) in frames.headers { header.frame = frame }
        if let page = frames.page { webView.frame = page }
        webView.isHidden = frames.page == nil
    }

    /// Set the panel's frame and its rows', in one fold of 0.2 s.
    private func setFrame(_ frame: NSRect, animated: Bool) {
        let frames = rowFrames(in: frame.size)
        webView.isHidden = frames.page == nil
        guard animated, panel.isVisible else {
            isPlacing = true
            panel.setFrame(frame, display: true)
            isPlacing = false
            for (header, f) in frames.headers { header.frame = f }
            if let page = frames.page { webView.frame = page }
            return
        }
        let finishFold = beginFold()
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = NoteRule.foldSeconds
            context.timingFunction = CAMediaTimingFunction(name: .easeOut)
            context.allowsImplicitAnimation = true
            panel.animator().setFrame(frame, display: true)
            for (header, f) in frames.headers { header.animator().frame = f }
            if let page = frames.page { webView.animator().frame = page }
        }, completionHandler: finishFold)
    }

    /// Called by setFrame before each animated fold. AppKit calls the returned handler once,
    /// so a previous fold finishing cannot mark the panel as ready for a drag.
    func beginFold() -> () -> Void {
        foldsInFlight += 1
        return { [weak self] in self?.foldsInFlight -= 1 }
    }

    /// Size the panel to the open Note and its folded rows, and put it beside the anchor of the Note
    /// that arrived, on the first side with room.
    private func placeBesideAnchor() {
        guard let id = openID, let held = note(id) else { return }
        placementAnchor = held.anchor
        guard let screen = NSScreen.main else { return }
        let visible = usableFrame(screen)
        let height = NoteRule.panelHeight(content: Double(heights[id] ?? 0), rows: rows.count, usableHeight: Double(visible.height))
        let size = NSSize(width: held.width, height: height)
        let frame: NSRect
        if let anchor = held.anchor {
            // Beside the code first (nothing is covered), else under it, else over it
            frame = popupFrame(size: size, anchor: anchor, visible: visible, sides: [.right, .below, .above, .left], gap: 10,
                               minHeight: CGFloat(NoteRule.leastHeight(rows: rows.count, panelHeight: height)), avoiding: writtenWords())
        } else {
            frame = NSRect(x: visible.maxX - size.width - 24, y: visible.minY + 24, width: size.width, height: size.height)
        }
        setFrame(frame, animated: false)
    }

    /// Give the panel the height of the open Note and its folded rows, keeping its top-left corner where
    /// it is (an earlier Note's anchor is a rectangle on a screen that has moved on), inside the usable
    /// frame of its own display and clear of a Default Layout bar.
    private func reframe(animated: Bool) {
        guard let id = openID, let held = note(id), let screen = panel.screen ?? NSScreen.main else { return }
        let visible = usableFrame(screen)
        let height = NoteRule.panelHeight(content: Double(heights[id] ?? 0), rows: rows.count, usableHeight: Double(visible.height))
        let current = NSRect(x: panel.frame.minX, y: panel.frame.minY, width: held.width, height: panel.frame.height)
        let frame = LayoutRule.heldUnderBar(NoteRule.reopenedFrame(current, height: height, usable: visible), bar: barFrame(), usable: visible,
                                            inLayout: barInLayout(), minHeight: height)
        setFrame(frame, animated: animated)
        reportShown(frame)
    }

    /// Hold a dragged panel under a Default Layout bar at drag release on its own display.
    func handleDragged() {
        guard panel.isVisible, let screen = panel.screen ?? NSScreen.main else { return }
        let held = LayoutRule.heldUnderBar(panel.frame, bar: barFrame(), usable: usableFrame(screen),
                                           inLayout: barInLayout(), minHeight: Double(panel.frame.height))
        if held != panel.frame { setFrame(held, animated: false) }
    }

    func windowDidMove(_ notification: Notification) {
        guard !isPlacing, foldsInFlight == 0 else { return }
        if NSEvent.pressedMouseButtons & 1 == 1 { return }
        handleDragged()
    }

    /// Place a shown panel again in the usable frame of its own display as it is now.
    ///
    /// Why it exists: the panel is placed when a Note arrives; when Default Layout is chosen or the bar
    /// is reset into it, an open panel could keep its headers and close buttons under the bar's strip.
    /// Called by {@link HUD.clearSurfaces} once the other surfaces have moved.
    func placeAgain() {
        guard panel.isVisible, let id = openID, (heights[id] ?? 0) > 0, let screen = panel.screen ?? NSScreen.main else { return }
        // A panel already inside its own display's usable frame (and clear of a layout bar) keeps its place and height
        if usableFrame(screen).contains(panel.frame), !(barInLayout() && panel.frame.intersects(barFrame())) { return }
        let open = note(id)
        if placementAnchor != nil, open?.anchor == placementAnchor { placeBesideAnchor() } else { reframe(animated: false) }
    }

    /// Put a closed Note or a failed editor jump on the Status bar until the next narration.
    func showNotice(_ line: String) {
        notice = (line, clock(), mtime(statusPath), mtime(dialogPath))
    }

    /// The latest editor warning or the notice that a sixth kept Note closed the oldest.
    ///
    /// Called by {@link HUD.noteNoticeLine} (Reading.swift) for the line of the running mode.
    ///
    /// @returns The notice for 4 s on the HUD's clock, nil after that and once a narration
    ///   rewrote `status.txt`.
    func noticeLine() -> String? {
        guard let notice else { return nil }
        // A narration replaces it sooner; the time is up otherwise
        // A narration, or a Dialog that opens, replaces the notice. The Dialog's time is the file's, not the HUD clock.
        guard mtime(statusPath) == notice.statusStamp, mtime(dialogPath) == notice.dialogStamp,
              clock() - notice.since < NoteRule.noticeSeconds else {
            self.notice = nil
            return nil
        }
        return notice.text
    }

    /// Links in a note open in the app that handles them; the page itself is a local file.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.scheme == "about" || (url.isFileURL && url.path.hasPrefix(explainDir)) { decisionHandler(.allow); return }
        if navigationAction.navigationType == .linkActivated, let scheme = url.scheme, ["http", "https"].contains(scheme) {
            // A click the Code previews take to an editor opens the file there; any other click opens the link
            if openInEditor?(url) != true { openLink(url) }
        }
        decisionHandler(.cancel)
    }

    /// The page reports the height of its text (CSS pixels) whenever it changes, and what is selected in it.
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let open = openID else { return }
        // Ignore events queued before this Note replaced the previous one.
        if body["type"] as? String == "codeLink", "\(body["id"] ?? "")" == open {
            let box = codeLinkPageBox(body["rect"]).flatMap {
                webView.screenRect(ofPage: NSRect(x: $0[0], y: $0[1], width: $0[2], height: $0[3]))
            }
            onCodeLink?(box == nil ? nil : body["href"] as? String, box ?? .zero, body["pressed"] as? Bool == true)
        }
        if body["type"] as? String == "selection" { selection.update(text: body["text"] as? String ?? "") }
        if body["type"] as? String == "overflow", body["id"] as? String == open {
            panel.setAccessibilityHelp(body["visible"] as? Bool == true ? NavigationRule.moreNote : nil)
        }
        if body["type"] as? String == "understood", "\(body["id"] ?? "")" == open { onUnderstood?(open, title) }
        guard body["type"] as? String == "size",
              "\(body["id"] ?? "")" == open, let height = (body["height"] as? NSNumber)?.doubleValue else { return }
        let first = (heights[open] ?? 0) == 0 || placesBesideAnchor
        apply(cssHeight: CGFloat(height))
        // A page measured before the panel was on screen can report too little (it is laid out again
        // once the zoom applies, and a hidden page does not always say so): ask again when it shows
        if first {
            for delay in [0.25, 0.8] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in self?.remeasure(open) }
            }
        }
    }

    /// The open Note finished loading: the HUD gives it back whether it was understood (see Reading.swift).
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // A hidden page must never restore the reading state of a newly arrived Note.
        if let preload, navigation === preload {
            self.preload = nil
            FileHandle.standardError.write(Data("desktop-walkthrough HUD: note page loaded\n".utf8))
            return
        }
        if let open = openID { onLoaded?(open) }
    }

    /// Tell the open Note's page whether it was understood before and whether its button shows at all.
    func restore(done: Bool, enabled: Bool) {
        guard let open = openID else { return }
        evaluate("window.dwNote && dwNote.restore({ done: \(done), enabled: \(enabled) })")
        headers[open]?.showDone(done && enabled)
    }

    /// Run a script in the open Note's page.
    ///
    /// @param script - The JavaScript to run.
    /// @param then - Called with the script's value once it ran (nil when it threw or gave none). The acting check
    ///   reads the page this way; the HUD itself needs no answer.
    func evaluate(_ script: String, then: ((Any?) -> Void)? = nil) {
        webView.evaluateJavaScript(script) { value, _ in then?(value) }
    }

    /// Mark the open Note as understood: a badge in its header, and (animated) the outline swelling once.
    func showUnderstood(animated: Bool) {
        if let open = openID { headers[open]?.showDone(true) }
        guard animated, let layer = root.layer else { return }
        let swell = CAKeyframeAnimation(keyPath: "borderWidth")
        swell.values = [surfaceBorderWidth, 4, surfaceBorderWidth]
        swell.keyTimes = [0, 0.3, 1]
        swell.duration = 0.7
        layer.add(swell, forKey: "understood")
    }

    /// Close the open Note once it was understood, after its light has played; the newest Note left
    /// opens, or the panel fades out with the last one.
    ///
    /// Why it exists: an understood note has done its job, and left open it covers the code the next
    /// note explains. Called by {@link HUD.noteUnderstood} (Reading.swift). Closing goes by the id that
    /// was open when "理解した" was pressed: a Note that arrived meanwhile stays.
    ///
    /// @param delay - Seconds to wait first, so that the swell of the outline and the ring are seen.
    func dismissUnderstood(after delay: TimeInterval) {
        guard let id = openID else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, self.note(id) != nil else { return }
            guard self.rows.count == 1, self.panel.isVisible else {
                self.close(id)
                return
            }
            NSAnimationContext.runAnimationGroup({ context in
                context.duration = 0.22
                self.panel.animator().alphaValue = 0
            }, completionHandler: {
                self.close(id)
                self.panel.alphaValue = 1
            })
        }
    }

    /// Ask the page for its height now that it is on screen; a Note no longer open is left alone.
    private func remeasure(_ id: String) {
        guard id == openID else { return }
        webView.evaluateJavaScript("Math.ceil(document.body.getBoundingClientRect().height)") { [weak self] value, _ in
            guard let self, id == self.openID, let height = (value as? NSNumber)?.doubleValue else { return }
            self.apply(cssHeight: CGFloat(height))
        }
    }

    /// Take a new text height: resize and place the panel, and tell `dw note` where it is.
    private func apply(cssHeight: CGFloat) {
        guard let open = openID else { return }
        let points = cssHeight * webView.pageZoom
        guard abs(points - (heights[open] ?? 0)) > 1 || placesBesideAnchor else { return }
        heights[open] = points
        if placesBesideAnchor {
            placesBesideAnchor = false
            placeBesideAnchor()
            reportShown(panel.frame)
        } else {
            reframe(animated: panel.isVisible)
        }
        // Measured: the Note shows now, not at the next refresh tick. Through refresh, which reads the Notes' files
        // first: a Note that was taken away while its page loaded is not shown for the moment until the next tick
        refresh()
    }

    /// Tell `dw note` where the open Note is: `{"id", "frame", "whole"}` in its own file.
    ///
    /// @param f - The panel's frame, the one a fold that runs ends at.
    private func reportShown(_ f: NSRect) {
        guard let open = openID, let held = note(open), let content = heights[open], content > 0,
              let page = rowFrames(in: f.size).page else { return }
        // The page reports its text height in points after zoom. Only vertical clipping matters.
        let whole = content <= page.height + 1
        shownLog.report(NoteShownReport(frame: f, whole: whole), of: open, fileExists: exists(held.shownPath)) {
            let report: [String: Any] = ["id": open, "frame": [f.minX, f.minY, f.width, f.height], "whole": whole]
            guard let data = try? JSONSerialization.data(withJSONObject: report) else { return false }
            return (try? data.write(to: URL(fileURLWithPath: held.shownPath), options: .atomic)) != nil
        }
    }
}
