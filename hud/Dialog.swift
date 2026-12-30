// The Dialog of the HUD: a short question with its answers, or 次へ alone (`dw ask`, `dw wait-user`), with optional feedback
// buttons that tell the agent something without answering.
//
// It explains nothing: `dw` keeps its text short, and text to read is the banner's (Note.swift) or the Explainer's, which the
// user can switch off (issue 354). A Dialog has no switch: without an answer the agent could not go on.
//
// `Dialog` holds the panel, its views and the state of the question that is open. The extension of `HUD` below places it
// beside the other surfaces and carries a press to the agent. It appears by the bar, never on the Explainer, and can be
// dragged anywhere; the place is remembered. It stays above every window, except that a click in the Explainer sends it
// behind. It shows on the desktop of the banner or page it belongs to; the Dialog button on the bar, lit while the Dialog is
// before the user, calls it elsewhere and puts it away.
import AppKit

/// Panel of the Dialog: reports a click anywhere on it, and turns a click on a collapsed
/// 44 pt parked strip into an open-in-full action (while still allowing a 3 pt+ drag to move it).
///
/// Why it exists: a Dialog that went behind the explainer ({@link HUD.tuckDialog}) comes back when the
/// part of it that still shows is clicked, and a Dialog parked at the left edge exposes only its
/// disabled button area; intercepting the strip click at the panel catches both left- and right-edge
/// strips without accidentally triggering an answer button.
final class DialogPanel: NSPanel {
    /// Called on every click in the Dialog, before the control under the pointer gets it.
    var onMouseDown: (() -> Void)?
    /// True while the Dialog is parked at a screen edge and collapsed to its 44 pt strip.
    var isCollapsedParkedStrip: () -> Bool = { false }
    /// Called when the user clicks (without dragging) the collapsed 44 pt strip.
    var onStripClick: (() -> Void)?

    private var stripPress: NSEvent?

    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown {
            onMouseDown?()
            if isCollapsedParkedStrip() {
                stripPress = event
                return
            }
        }
        if let down = stripPress {
            switch event.type {
            case .leftMouseDragged:
                let dx = event.locationInWindow.x - down.locationInWindow.x
                let dy = event.locationInWindow.y - down.locationInWindow.y
                if hypot(dx, dy) >= 3 {
                    stripPress = nil
                    performDrag(with: down)
                }
                return
            case .leftMouseUp:
                stripPress = nil
                if contentView?.bounds.contains(event.locationInWindow) == true {
                    onStripClick?()
                }
                return
            default:
                break
            }
        }
        super.sendEvent(event)
    }
}

/// Drag handle of the Dialog: drags the Dialog on movement, and pins a parked Dialog open on a
/// stationary click (showing a pointing-hand cursor over a parked strip).
final class DialogGrip: HoverCursorView {
    /// True while the Dialog is parked and not yet pinned open.
    var canPinParked: () -> Bool = { false }
    /// Called on a click (< 3 pt movement) while `canPinParked()` is true.
    var onPinClick: (() -> Void)?
    private var pressed: NSEvent?

    override var hoverCursor: NSCursor { canPinParked() ? .pointingHand : .openHand }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with event: NSEvent) {
        if canPinParked() {
            pressed = event
        } else {
            window?.performDrag(with: event)
        }
    }

    override func mouseDragged(with event: NSEvent) {
        guard let down = pressed else { return }
        let dx = event.locationInWindow.x - down.locationInWindow.x
        let dy = event.locationInWindow.y - down.locationInWindow.y
        if hypot(dx, dy) >= 3 {
            pressed = nil
            window?.performDrag(with: down)
        }
    }

    override func mouseUp(with event: NSEvent) {
        guard pressed != nil else { return }
        pressed = nil
        if bounds.contains(convert(event.locationInWindow, from: nil)) {
            onPinClick?()
        }
    }
}

/// A press on an answer of the Dialog, on file from before its question goes until `dw` or the inbox has it, with
/// what goes out if no `dw` takes it.
///
/// Why it exists: a `dw` that ends between the HUD's look at the waiter and its write never takes the
/// answer (issue 71, point 1); the HUD follows the file until it is gone ({@link HUD.followDialogAnswer}). And a HUD that
/// crashed at the press left neither the question nor the answer (issue 366). One file goes from name to name by rename,
/// so whoever finds it knows how far the press came: {@link pressedPath}, {@link path}, {@link claimedPath}.
/// Made by {@link HUD.answerDialog}, read back by {@link HUD.takeUpPresses}.
struct DialogAnswerOut: Codable {
    /// Only the winner of the rename can retry. A failed append keeps the claimed file on disk.
    var claimed = false
    /// True while the file is at {@link pressedPath}. The name says it, so it is not written.
    var isPressed = false
    /// The id of the Dialog answered.
    let dialogID: String
    /// `ask-answer.<id>`: for the waiting `dw`, which takes it by rename.
    var path: String { dialogAnswerPath(for: dialogID) }
    /// `ask-answer.<id>.pressed`: made, and handed over to nobody yet. A `dw` takes it from here only while no HUD runs
    /// (`answerThere` in packages/dw/src/ask/answer.ts).
    var pressedPath: String { path + ".pressed" }
    /// `ask-answer.<id>.pending`: the HUD sends it as a message. The inbox may have it already.
    var claimedPath: String { path + ".pending" }
    /// The words on the pressed answer, for the bar.
    let label: String
    /// The late answer's message, sent to the inbox if the answer is taken back.
    let lateMessage: String
    /// The journal line of that late answer.
    let journalLine: String
    /// `次` was spoken (issue 323). nil in the files of an earlier version.
    var byVoice: Bool?
    /// A restart between the inbox write and unlink must not send the same press twice.
    var claimID = UUID().uuidString
    var checkInbox = false
    var walkthrough = DialogAnswerOut.currentWalkthrough()
    var inboxStart: UInt64 = 0
    private static let attribute = "io.laststance.desktop-walkthrough.ask-answer"
    /// A press that an earlier version left is taken up too: it wrote `cardID`.
    private enum CodingKeys: String, CodingKey {
        case claimed, dialogID = "cardID", label, lateMessage, journalLine, byVoice, claimID, checkInbox, walkthrough, inboxStart
    }

    /// Bind a press to the walkthrough that owns its inbox, even when the same Session starts another.
    static func currentWalkthrough() -> String? {
        guard let gen = try? String(contentsOfFile: "\(bridgeDir)/watch.gen", encoding: .utf8),
              !gen.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let owner = try? String(contentsOfFile: mirrorOwnerPath, encoding: .utf8) else { return nil }
        return gen + "\n" + owner
    }

    /// Stage both the waiter's plain line and the recovery data before publishing either.
    /// A press without a walkthrough cannot be replayed.
    mutating func stage(_ answer: String, at file: String) -> Bool {
        guard (try? "\(dialogID) \(answer)".write(toFile: file, atomically: true, encoding: .utf8)) != nil else { return false }
        guard walkthrough != nil else { return true }
        // The inbox spans walkthroughs. A restart need only read lines written since this claim.
        var info = stat()
        if lstat(inboxPath, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG { inboxStart = UInt64(info.st_size) }
        guard let data = try? JSONEncoder().encode(self) else { return false }
        return data.withUnsafeBytes { setxattr(file, Self.attribute, $0.baseAddress, data.count, 0, XATTR_NOFOLLOW) } == 0
    }

    /// Put the press on file, whole or not at all. Before its question goes ({@link HUD.answerDialog}).
    ///
    /// @returns False when it could not be written: the press did not go then.
    mutating func keep(_ answer: String) -> Bool {
        // Under a name that nobody reads until its text and its attribute are both there
        let part = pressedPath + ".part"
        defer { unlink(part) }
        guard stage(answer, at: part), rename(part, pressedPath) == 0 else { return false }
        isPressed = true
        return true
    }

    /// Leave a kept press for the waiting `dw`.
    ///
    /// @returns False when it is not there for `dw`: the press is still kept, or somebody else took it.
    mutating func publish() -> Bool {
        guard rename(pressedPath, path) == 0 else { return false }
        isPressed = false
        return true
    }

    /// Recover this walkthrough's presses: kept, unanswered and claimed. Only a .pending file has won the rename.
    static func recovered() -> [DialogAnswerOut] {
        guard let current = currentWalkthrough(), let names = try? FileManager.default.contentsOfDirectory(atPath: stateDir) else { return [] }
        return names.sorted().compactMap { name in
            guard name.hasPrefix("ask-answer.") else { return nil }
            let path = "\(stateDir)/\(name)"
            let size = getxattr(path, attribute, nil, 0, 0, XATTR_NOFOLLOW)
            guard size > 0 else { return nil }
            var data = Data(count: size)
            guard data.withUnsafeMutableBytes({ getxattr(path, attribute, $0.baseAddress, size, 0, XATTR_NOFOLLOW) }) == size,
                  var out = try? JSONDecoder().decode(Self.self, from: data), out.walkthrough == current,
                  [out.pressedPath, out.path, out.claimedPath].contains(path) else { return nil }
            out.isPressed = path == out.pressedPath
            out.claimed = path == out.claimedPath
            out.checkInbox = out.claimed
            return out
        }
    }

    /// Check a recovered claim once. If the inbox is unreadable wait until we can tell.
    func alreadySent() -> Bool? {
        let fd = open(inboxPath, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { return errno == ENOENT ? false : nil }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG else { return nil }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: false)
        do {
            if inboxStart <= UInt64(info.st_size) { try file.seek(toOffset: inboxStart) }
            let data = try file.readToEnd() ?? Data()
            // The Bridge reads only complete lines. A short write can leave all but the final LF.
            func matches(_ line: Data) -> Bool {
                guard let entry = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { return false }
                return entry["claimID"] as? String == claimID
            }
            let end = data.lastIndex(of: 10).map { $0 + 1 } ?? data.startIndex
            if data[..<end].split(separator: 10).contains(where: matches) { return true }
            guard end < data.endIndex, matches(data[end...]) else { return false }
            // SharedFile prefixes a missing LF. Appending another copy here would deliver twice.
            return SharedFile.append("", to: inboxPath, create: false) ? true : nil
        } catch { return nil }
    }
}

/// The Dialog: its panel, its views and the question that is open.
///
/// Why it exists: a question and a text to read were one surface, and the user could not switch the text off without losing
/// the question (issue 354). Held by the HUD as {@link HUD.dialog}; {@link HUD.updateDialog} opens and closes it by what `dw`
/// wrote.
final class Dialog {
    /// Widest the Dialog gets: past this the question wraps and the buttons take a row of their own.
    static let maxWidth: CGFloat = 620

    let panel = DialogPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    /// The background: dragging moves the Dialog; clicking a parked strip opens it in full.
    let grip = DialogGrip()
    let gripMark = NSTextField(labelWithString: "⠿")
    /// Symbol before the question (a question mark, a raised hand); hidden when `dw` gave another icon.
    let icon = NSImageView()
    let label = NSTextField(wrappingLabelWithString: "")
    let okButton = CapsuleButton(style: .primary)
    let noButton = CapsuleButton(style: .secondary)
    /// Feedback buttons of the open question (`--button`): a press sends its label to the agent and leaves the question open.
    let extras = NSStackView()
    /// The line that opens an Answer that came while the Dialog waits.
    let answerLine = NSButton()
    /// Delivers a system notification when the Dialog is out of sight or unanswered for a while.
    let notifier = DialogNotifier()

    /// The id of the open question, empty while there is none.
    var id = ""
    /// The question as the session is told about it: its icon as text, then the words.
    var question = ""
    /// The icon `dw` gave the open question: "🙋" for a hand-over (read this, do this), "❓" for an approval.
    var iconText = "❓"
    /// True while the only answer is 次へ (`dw wait-user --next`, `"read": true` in ask.json). Read by {@link HUD.answerDialog}
    /// for the message of a late answer.
    var isNext = false
    /// True while the open 次へ is for the Explainer's page (`"page": true` in ask.json).
    var isForPage = false
    /// The Dialog whose page the HUD has brought in front, or found there: once a Dialog ({@link HUD.bringPageForDialog}). The
    /// page is lit from then on.
    var pageCameFor = ""
    /// The walkthrough whose question is whether the banner may show (`"grants": "note.on"` in ask.json, `dw ask --banner`);
    /// nil for every other question. Read when the Dialog opens: a yes counts for that walkthrough and no later one.
    var asksForBannerIn: String?
    /// The place of what the question is about (`dw ask --anchor`), nil when it names none.
    var anchor: NSRect?
    /// The Status bar's line for the open question, with its id. `refresh` reads it and does not read `ask.json` again.
    var barLine: (id: String, line: String, announced: Bool)?
    /// The time of the `ask.json` that was read last.
    var stamp: Date?
    var extraLabels: [String] = []
    /// Tags of the feedback buttons pressed less than 4 s ago: they stay disabled until their own timer
    /// re-enables them, whatever the parking does meanwhile.
    var feedbackCooling = Set<Int>()

    /// Size the open question needs ({@link Dialog.layout}).
    var size = NSSize(width: 420, height: 58)
    /// Origin the HUD last gave the panel: a different origin later means the user dragged it.
    var placedOrigin: NSPoint?
    /// Last saved `ask-position` that resolved to an unparked Dialog on screen: if a taller question arrives
    /// for that same saved origin and pushes its top edge above the screen, it grows downward under the
    /// usable top instead of suddenly parking at the top edge.
    var unparkedOrigin: NSPoint?
    /// True while the saved position is parked partly off-screen at an edge.
    var isParked = false
    /// True while a parked Dialog is shown in full because the pointer is on it.
    var isRevealed = false
    /// True while a parked Dialog was explicitly opened (strip click or Dialog button) and stays open.
    var isPinnedOpen = false
    /// False from the moment the user drags the Dialog until the pointer has left it once.
    var isRevealArmed = true
    /// True while the Dialog is behind the Explainer because the user clicked the Explainer ({@link HUD.tuckDialog}).
    var isTucked = false
    /// True while the Dialog is on a desktop the user called it to with the Dialog button, away from the
    /// page it belongs to ({@link HUD.showDialog}).
    var isSummoned = false
    /// True while the user has put the Dialog away with the Dialog button: it stays off every desktop
    /// until the button is pressed again or another question arrives ({@link HUD.showDialog}).
    var isPutAway = false
    /// When the open question arrived (for the notification of an unanswered one).
    var arrivedAt: Date?
    /// When the open question was first observed continuously out of sight (nil while in sight).
    var outOfSightSince: Date?
    /// Id of the question for which a system notification was already delivered (at most one per question).
    var notifiedID: String?
    /// When a Dialog that `dw` had replaced was last pressed (nil = the last press was on the open one):
    /// presses within one double-click interval of it are passed over ({@link DialogNotificationRule.ignoresPress}).
    var replacedPressedAt: Date?
    /// The presses still on file. A new Dialog may be answered while an earlier answer still waits for a writable inbox.
    var answersOut: [DialogAnswerOut] = []

    var isOpen: Bool { !id.isEmpty }

    /// Put the views into the panel. Frames are set by {@link Dialog.layout} because the Dialog has two shapes.
    /// Called once at launch by {@link HUD.buildDialog}, which connects them.
    func build() {
        panel.level = .statusBar
        panel.collectionBehavior = stageCollectionBehavior
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.becomesKeyOnlyIfNeeded = true
        let root = NSView()
        root.wantsLayer = true
        root.layer?.cornerRadius = surfaceCornerRadius
        panel.contentView = root
        // The question's text lies on the grip and is no part of its own: over it the Dialog is named
        for (part, term) in [(root, .dialog), (label, .dialog), (grip, .grip), (okButton, .okButton), (noButton, .noButton),
                             (extras, .feedbackButtons), (answerLine, .answerLine)] as [(NSView, UITerm)] { part.uiTerm = term }
        label.font = NSFont.systemFont(ofSize: 15, weight: .semibold)
        label.textColor = .labelColor
        // `dw` keeps the text to what two lines hold. Four, for one of wide letters: what the user agrees to is never cut
        label.maximumNumberOfLines = DialogLayoutRule.mostLines
        icon.imageScaling = .scaleNone
        icon.symbolConfiguration = .init(pointSize: 15, weight: .semibold)
        icon.contentTintColor = .systemOrange
        // The whole Dialog is a drag handle under the buttons: it can be moved off whatever it covers,
        // and clicking the parked strip (or the grip of a hover-revealed parked one) pins it open in full
        grip.helpText = "ドラッグで移動（端に寄っているときはクリックで開く）"
        gripMark.font = NSFont.systemFont(ofSize: 17, weight: .bold)
        gripMark.textColor = .secondaryLabelColor
        extras.orientation = .horizontal
        extras.spacing = 6
        answerLine.isBordered = false
        answerLine.isHidden = true
        answerLine.title = ""
        answerLine.font = NSFont.systemFont(ofSize: 12)
        answerLine.alignment = .left
        answerLine.lineBreakMode = .byTruncatingTail
        for v in [grip, extras, noButton, okButton, answerLine] as [NSView] { root.addSubview(v) }
        for v in [gripMark, icon, label] as [NSView] { grip.addSubview(v) }
    }

    /// Take over a question that `dw` wrote to `ask.json`: its words, its answers and what it is about.
    ///
    /// @param asked - The file's object.
    /// @returns False for a file that holds no question: the open one stays.
    func open(_ asked: [String: Any]) -> Bool {
        guard let id = asked["id"] as? String, let text = asked["text"] as? String else { return false }
        self.id = id
        // One without a line leaves the bar on status.txt
        barLine = (asked["line"] as? String).map { (id, $0, false) }
        // dw ask defaults to a verb for the outcome ("続ける" / "キャンセル", never bare "OK")
        okButton.label = DialogNotificationRule.resolvedLabel(asked["ok"] as? String, fallback: DialogNotificationRule.defaultOKLabel)
        noButton.label = DialogNotificationRule.resolvedLabel(asked["no"] as? String, fallback: DialogNotificationRule.defaultNoLabel)
        // dw writes "read" only for 次へ alone: any other question reads false, whatever came before it
        isNext = DialogNotificationRule.isNext(read: asked["read"])
        isForPage = isNext && asked["page"] as? Bool == true
        asksForBannerIn = asked["grants"] as? String == "note.on" ? (try? String(contentsOfFile: walkthroughPath, encoding: .utf8)) ?? "" : nil
        anchor = cocoaRect(asked["anchor"])
        // Also with the option off: it can be turned on while the Dialog is open
        okButton.hasRoomForKeyHint = isNext
        noButton.isHidden = isNext && asked["no"] as? String == ""
        iconText = (asked["icon"] as? String) ?? "❓"
        // What the session is told about this question keeps the icon as text
        question = iconText + " " + text
        if let symbol = Self.symbol(for: iconText) {
            icon.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
            icon.isHidden = false
            label.stringValue = text
        } else {
            icon.isHidden = true
            label.stringValue = question
        }
        return true
    }

    /// Forget the question: it was answered or withdrawn. The panel goes off the screen.
    func close() {
        if panel.isVisible { panel.orderOut(nil) }
        id = ""
        isNext = false
        isForPage = false
        asksForBannerIn = nil
        anchor = nil
        isParked = false
        isPinnedOpen = false
        isRevealed = false
        arrivedAt = nil
        outOfSightSince = nil
        notifiedID = nil
    }

    /// The symbol for the icon `dw` gave a question (it writes an emoji): a question mark for a
    /// plain question, a raised hand when the agent hands the Mac over. Nil for any other icon,
    /// which is then shown as the text it is.
    private static func symbol(for icon: String) -> String? {
        switch icon {
        case "❓", "": return "questionmark.circle.fill"
        case "🙋": return "hand.raised.fill"
        default: return nil
        }
    }

    /// Lay the Dialog out for the current question: one row when everything fits in
    /// {@link Dialog.maxWidth}, else the question (wrapped) above a row of buttons, where the feedback
    /// buttons stand under the text's left edge and the answers at the right ({@link DialogLayoutRule}).
    ///
    /// @returns The size the Dialog needs.
    func layout() -> NSSize {
        // The question starts after the grip mark, and after its symbol when it has one
        let pad: CGFloat = 14, gap: CGFloat = 8, iconX: CGFloat = 34
        let textX: CGFloat = icon.isHidden ? iconX : iconX + 24
        let font = label.font ?? NSFont.systemFont(ofSize: 15, weight: .bold)
        let text = label.stringValue as NSString
        let lineHeight = ceil(font.ascender - font.descender + font.leading) + 2
        let lineWidth = ceil(text.size(withAttributes: [.font: font]).width) + 8
        // The answers differ by style, not by size: one height for every button of the Dialog
        let buttonHeight = CapsuleButton.height
        let noWidth: CGFloat = noButton.isHidden ? 0 : max(noButton.intrinsicContentSize.width, 96)
        let okWidth = max(okButton.intrinsicContentSize.width, 84)
        let extrasSize = extras.arrangedSubviews.isEmpty ? NSSize.zero : extras.fittingSize
        let rowWidth = { (twoRows: Bool) in
            CGFloat(DialogLayoutRule.buttonRowWidth(feedbackWidth: Double(extrasSize.width), noWidth: Double(noWidth),
                                                        okWidth: Double(okWidth), gap: Double(gap), twoRows: twoRows))
        }

        var needed: NSSize
        var textFrame: NSRect
        var buttonsY: CGFloat
        let oneRow = textX + lineWidth + 12 + rowWidth(false) + pad
        let fitsOneRow = oneRow <= Self.maxWidth
        if fitsOneRow {
            needed = NSSize(width: max(oneRow, 340), height: 58)
            textFrame = NSRect(x: textX, y: (58 - lineHeight) / 2, width: lineWidth, height: lineHeight)
            buttonsY = (58 - buttonHeight) / 2
        } else {
            // As wide as the text or the button row needs, up to the limit; the text wraps in what is left
            let width = max(min(Self.maxWidth, textX + lineWidth + pad), textX + rowWidth(true) + pad, 420)
            let textWidth = width - textX - pad
            let wrapped = text.boundingRect(with: NSSize(width: textWidth, height: 400),
                                            options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: font])
            let textHeight = min(ceil(wrapped.height) + 4, lineHeight * CGFloat(DialogLayoutRule.mostLines))
            needed = NSSize(width: width, height: pad + textHeight + 10 + buttonHeight + pad - 2)
            textFrame = NSRect(x: textX, y: needed.height - pad - textHeight, width: textWidth, height: textHeight)
            buttonsY = pad - 2
        }
        if !answerLine.isHidden {
            let answerSpace: CGFloat = 23
            needed.height += answerSpace
            textFrame.origin.y += answerSpace
            // Lift the entire single row. On a wrapped Dialog the Answer sits above the buttons.
            if fitsOneRow { buttonsY += answerSpace }
            let answerY = fitsOneRow ? 3 : buttonsY + buttonHeight + 2
            answerLine.frame = NSRect(x: textX, y: answerY, width: needed.width - textX - pad, height: 20)
        }
        grip.frame = NSRect(origin: .zero, size: needed)
        label.frame = textFrame
        gripMark.sizeToFit()
        gripMark.frame.origin = NSPoint(x: 10, y: textFrame.maxY - lineHeight + (lineHeight - gripMark.frame.height) / 2)
        icon.frame = NSRect(x: iconX, y: textFrame.maxY - lineHeight, width: 20, height: lineHeight)
        // The answers from the right; the feedback buttons before them on one row, under the text on two
        let xs = DialogLayoutRule.buttonXs(dialogWidth: Double(needed.width), textX: Double(textX), pad: Double(pad), gap: Double(gap),
                                               feedbackWidth: Double(extrasSize.width), noWidth: Double(noWidth), okWidth: Double(okWidth),
                                               twoRows: !fitsOneRow)
        okButton.frame = NSRect(x: CGFloat(xs.ok), y: buttonsY, width: okWidth, height: buttonHeight)
        noButton.frame = NSRect(x: CGFloat(xs.no), y: buttonsY, width: noWidth, height: buttonHeight)
        if extrasSize.width > 0 {
            extras.frame = NSRect(x: CGFloat(xs.feedback), y: buttonsY + (buttonHeight - extrasSize.height) / 2, width: extrasSize.width, height: extrasSize.height)
        } else {
            extras.frame = .zero
        }
        return needed
    }

    /// Replace the feedback buttons with those of the current question (`"buttons"` of ask.json).
    func rebuildExtras(_ labels: [String], target: AnyObject, action: Selector) {
        for view in extras.arrangedSubviews {
            extras.removeArrangedSubview(view)
            view.removeFromSuperview()
        }
        extraLabels = labels
        feedbackCooling = []
        for (index, label) in labels.enumerated() {
            let button = CapsuleButton(style: .secondary)
            button.target = target
            button.action = action
            button.tag = index
            // Sized for the pressed title, so pressing it does not shift its neighbours
            button.label = "✓ " + label
            button.widthAnchor.constraint(equalToConstant: button.intrinsicContentSize.width).isActive = true
            button.heightAnchor.constraint(equalToConstant: CapsuleButton.height).isActive = true
            button.helpText = "押すとエージェントに伝わります（確認は開いたままです）"
            button.label = label
            extras.addArrangedSubview(button)
        }
    }
}

extension HUD {
    // MARK: the Dialog

    /// Build the Dialog and connect it: a press goes to the methods below.
    func buildDialog() {
        dialog.build()
        applyDialogLook()
        dialog.panel.onMouseDown = { [weak self] in
            if self?.dialog.isTucked == true { self?.raiseDialog() }
        }
        dialog.panel.isCollapsedParkedStrip = { [weak self] in
            guard let self else { return false }
            return self.dialog.isParked && !ParkedDialogRule.isShownInFull(parked: self.dialog.isParked, hoverRevealed: self.dialog.isRevealed, pinnedOpen: self.dialog.isPinnedOpen)
        }
        dialog.panel.onStripClick = { [weak self] in self?.revealParkedDialog() }
        // Both answers and the feedback buttons are the same control (see CapsuleButton)
        dialog.noButton.target = self
        dialog.noButton.action = #selector(dialogNoTapped)
        dialog.okButton.target = self
        dialog.okButton.action = #selector(dialogOKTapped)
        dialog.grip.canPinParked = { [weak self] in
            guard let self else { return false }
            return self.dialog.isParked && !self.dialog.isPinnedOpen
        }
        dialog.grip.onPinClick = { [weak self] in self?.revealParkedDialog() }
        dialog.answerLine.target = self
        dialog.answerLine.action = #selector(showAnswer(_:))
    }

    /// Background and outline of the Dialog: dark, opaque while "Reduce transparency" is on.
    func applyDialogLook() {
        let bg = AppearanceRule.dialogBackground(reduceTransparency: DisplayOptions.reduceTransparency)
        // The Caption carries the Dialog's frame, with no icon, controls or drag handle.
        for panel in [dialog.panel, caption.panel] {
            guard let layer = panel.contentView?.layer else { continue }
            layer.backgroundColor = NSColor(rgba: bg).cgColor
            layer.borderColor = NSColor.systemOrange.hudCG
            layer.borderWidth = surfaceBorderWidth
        }
    }

    /// The surface an open question is about: the note beside what it explains, else the explainer's
    /// page. Nil while neither is open: the question then stands alone.
    ///
    /// Why it exists: the Dialog belongs with what the user is asked to read. Shown on whichever
    /// desktop was active when `dw` asked, it ended up over another app (the user's chat) while its
    /// page was on a different desktop. Read by {@link HUD.updateDialog} and {@link HUD.showDialog}.
    var dialogStage: NSWindow? {
        // The Note before the page ({@link DialogStageRule.stage})
        switch DialogStageRule.stage(noteOpen: notePanel.panel.isVisible, pageOpen: explainer.panel.isVisible, isForPage: dialog.isForPage) {
        case .note?: return notePanel.panel
        case .page?: return explainer.panel
        case nil: return nil
        }
    }

    /// The line of the Dialog on screen, when that Dialog carries one.
    ///
    /// Called by `refresh` just after `updateDialog`. A second read of `ask.json` could give the
    /// Status bar the instructions for a different Dialog from the one whose buttons are visible.
    ///
    /// @returns The Dialog's `line`, or nil when no Dialog is open or the Dialog has no line.
    func openDialogLine() -> String? {
        guard !dialog.id.isEmpty, let stored = dialog.barLine, stored.id == dialog.id else { return nil }
        return stored.line
    }

    /// Show the pending question, or hide it once answered or withdrawn.
    ///
    /// Dialog actions call `refresh()` so a replacement updates the buttons, Status bar and
    /// VoiceOver announcement together, even between timer ticks.
    ///
    /// @returns True only when this call announced a question. HUD.refresh uses that fact to
    ///   keep a handoff in the same refresh from interrupting the question (issue 154).
    @discardableResult
    func updateDialog() -> Bool {
        let stopped = isStopOn()
        // Stop ends the question, as it ends dw's wait for it: the Dialog goes with its ask.json
        if stopped, !dialog.id.isEmpty { withdrawDialogAtStop() }
        // While stopped no Dialog shows: a press would answer a question asked before the Stop
        guard exists(dialogPath), !stopped else {
            if dialog.isOpen { dialog.notifier.cancel(dialogID: dialog.id) }
            // Keep unparkedOrigin across the end of a question (dw removes ask.json after each answer) so a
            // taller follow-up question at the same saved ask-position grows downward under the bar instead of
            // parking. Cleared only on user drag, reset, or when ask-position is absent / moved to a parked spot.
            dialog.close()
            dialog.stamp = nil
            dialog.barLine = nil
            dialog.isSummoned = false
            dialog.isPutAway = false
            raiseDialog()
            setDialogButton(shown: false)
            return false
        }
        var announced = false
        let stamp = mtime(dialogPath)
        if stamp != dialog.stamp {
            dialog.stamp = stamp
            let previous = dialog.id
            guard let data = FileManager.default.contents(atPath: dialogPath),
                  let asked = try? JSONSerialization.jsonObject(with: data) as? [String: Any], dialog.open(asked) else { return false }
            // A new question is on top again, whatever the last one was sent behind or put away, and
            // no longer on the desktop the last one was called to
            if dialog.id != previous {
                if !previous.isEmpty { dialog.notifier.cancel(dialogID: previous) }
                raiseDialog()
                dialog.isPutAway = false
                dialog.isPinnedOpen = false
                dialog.arrivedAt = Date()
                dialog.outOfSightSince = nil
                if dialog.isSummoned {
                    dialog.isSummoned = false
                    if dialog.panel.isVisible { dialog.panel.orderOut(nil) }
                }
            }
            // A question that stands alone appears where the user is looking; one still open on
            // another desktop comes along. One with a page goes where the page is (see below)
            if dialogStage == nil, dialog.panel.isOnAnotherSpace { dialog.panel.orderOut(nil) }
            dialog.rebuildExtras((asked["buttons"] as? [String]) ?? [], target: self, action: #selector(dialogExtraTapped(_:)))
            dialog.size = dialog.layout()
            if settings.isOn("ask.sound"), !hudMuted { NSSound(named: "Glass")?.play() }
            // A question arriving during the handoff delay replaces the pending announcement.
            pendingGiveBack = nil
            if !hudHidden {
                dialog.barLine?.announced = true
                announce("確認：" + ((asked["text"] as? String) ?? ""))
                announced = true
            }
        }
        updateDialogAnswer()
        updateDialogPlacement()
        return announced
    }

    /// Bring the Explainer in front for a Next dialog that is for its page, once a Dialog. The page is lit from then on.
    ///
    /// Why it exists: while the agent prepares the user turns to something else, and then the Dialog alone showed up over
    /// that, with the page it asks to read behind (issue 243). No app moves, and the keyboard, the pointer and the Space
    /// stay the user's. It waits while the page is on another desktop, while the HUD is hidden, and until the user's hands
    /// have rested for two seconds: a page over the text they write, or the dark over it, would come too soon. Between two
    /// pages the screen is dark already, and nothing waits. A page they closed stays closed, and one they cover again for
    /// the same Dialog stays behind. Called by {@link HUD.refresh} right after {@link HUD.updateDialog}.
    func bringPageForDialog() {
        if explainer.panel.isOnAnotherSpace { pageAwayAt = actingClock() }
        // A Space that comes back brings its app in front at its end, over a page that was raised meanwhile (seen in the VM)
        guard dialog.isForPage, !dialog.id.isEmpty, dialog.pageCameFor != dialog.id, !dialog.isPutAway, !hudHidden, !explainer.isAside,
              explainer.panel.isVisible, actingClock() - pageAwayAt >= 1.5 else { return }
        let isCovered = explainer.isCovered
        guard secondsSinceInput() >= 2 || (!isCovered && dimming.showsPage) else { return }
        if isCovered { explainer.bringToFront() }
        dialog.pageCameFor = dialog.id
    }

    /// Follow the current page and desktop on each updateDialog call, even when the question has not changed.
    private func updateDialogPlacement() {
        guard !dialog.id.isEmpty else { return }
        // Never move the prompt while a mouse button is down: that would fight the user's drag
        if dialog.panel.isVisible, NSEvent.pressedMouseButtons & 1 == 1 { return }
        // Nor while a chosen layout moves it: a step of that move is no drag
        if isMovingSurfaces { return }
        // It is not where it was last placed: the user dragged it, so it stays there for later questions too
        if dialog.panel.isVisible, let placed = dialog.placedOrigin,
           abs(dialog.panel.frame.origin.x - placed.x) > 1 || abs(dialog.panel.frame.origin.y - placed.y) > 1 {
            let o = dialog.panel.frame.origin
            try? "\(o.x),\(o.y)".write(toFile: dialogPositionPath, atomically: true, encoding: .utf8)
            dialog.isPinnedOpen = false
            dialog.isRevealed = false
            dialog.isRevealArmed = false
            dialog.unparkedOrigin = nil
        }
        let frame = dialogFrame()
        dialog.placedOrigin = frame.origin
        if dialog.panel.frame != frame { dialog.panel.setFrame(frame, display: true) }
        // The Dialog stays with what it asks about (see dialogStage)
        let stage = dialogStage
        if let stage, stage.isOnActiveSpace {
            // The user is at the page: a Dialog called to another desktop, or left on one, comes along
            dialog.isSummoned = false
            if dialog.panel.isOnAnotherSpace { dialog.panel.orderOut(nil) }
        }
        // The page is open on another desktop: the Dialog waits there with it and this desktop stays
        // clear of the walkthrough, unless the user called the Dialog here ({@link DialogStageRule.showing})
        let showing = DialogStageRule.showing(putAway: dialog.isPutAway, summoned: dialog.isSummoned, stageOnAnotherSpace: stage?.isOnAnotherSpace ?? false)
        // Out of sight while the user has hidden the HUD (the question stays open): concealed before
        // the Dialog is ordered in, so one that arrives meanwhile never shows
        dialog.panel.setConcealed(false)
        switch showing {
        case .putAway:
            // Put away with the Dialog button: off every desktop until it is pressed again
            if dialog.panel.isVisible { dialog.panel.orderOut(nil) }
        case .waitsWithStage:
            if dialog.panel.isVisible, dialog.panel.isOnActiveSpace { dialog.panel.orderOut(nil) }
        case .shown:
            if !dialog.panel.isVisible { dialog.panel.orderFrontRegardless() }
        }
        // Behind the explainer only while the explainer is what the user reads: it closed, moved off
        // the Dialog, or an app's window came in front of it, so the Dialog is on top again
        if dialog.isTucked, !explainer.panel.isVisible || explainer.isOnAnotherSpace || explainer.isCovered
            || !dialog.panel.frame.intersects(explainer.panel.frame) { raiseDialog() }
        setDialogButton(shown: true)
        // Lit while the Dialog is before the user in full, like the Explainer button and the Mirror button. A dot
        // instead while the question waits out of sight: put away, behind the explainer, collapsed
        // to its parked strip, or on another desktop
        let look = DialogStageRule.handButton(inSight: dialogInSight)
        dialogButton.isActive = look.lit
        dialogButton.badgeColor = look.dot ? .systemOrange : nil
        updateDialogNotification()
        updateDialogBreathing()
    }

    /// Remove the Dialog on screen and its `ask.json` when the HUD sees Stop.
    ///
    /// Why it exists: a Dialog answered after Stop could lift Stop through the Bridge, whichever answer was
    /// pressed, and its question was asked before the Stop (issue 71, point 2). `dw` removes `ask.json`
    /// at Stop too, but only while it waits. `ask.json` is taken by rename: a Dialog that is not the one
    /// shown is put back, for after the Stop. Called by {@link HUD.updateDialog}.
    private func withdrawDialogAtStop() {
        guard let held = DialogHandover.take(dialogPath, holdingAt: dialogHeldPath) else { return }
        if held.id == dialog.id { unlink(held.path) } else { DialogHandover.putBack(held, to: dialogPath) }
    }

    /// Deliver at most one system notification when the open question sits out of sight (another
    /// desktop, behind the Explainer, HUD hidden) or stays unanswered for 30 s.
    private func updateDialogNotification() {
        let now = Date()
        let outOfSight = !dialog.isPutAway && (!dialog.panel.isVisible || !dialog.panel.isOnActiveSpace || dialog.isTucked || hudHidden)
        if outOfSight {
            if dialog.outOfSightSince == nil { dialog.outOfSightSince = now }
        } else {
            dialog.outOfSightSince = nil
        }
        let outOfSightFor = dialog.outOfSightSince.map { now.timeIntervalSince($0) } ?? 0
        let unansweredFor = dialog.arrivedAt.map { now.timeIntervalSince($0) } ?? 0
        guard DialogNotificationRule.shouldNotify(
            dialogID: dialog.id,
            alreadyNotifiedID: dialog.notifiedID,
            settingOn: settings.isOn("ask.notify"),
            outOfSightFor: outOfSightFor,
            unansweredFor: unansweredFor
        ) else { return }
        dialog.notifiedID = dialog.id
        let payload = DialogNotificationPayload(
            dialogID: dialog.id,
            title: NavigationRule.notificationTitle,
            question: dialog.label.stringValue,
            okLabel: dialog.okButton.label,
            noLabel: dialog.noButton.isHidden ? "" : dialog.noButton.label,
            urgency: DialogNotificationRule.urgency(waiterAlive: dialogWaiterAlive(for: dialog.id))
        )
        deliverDialogNotification(payload)
    }

    /// True while the Dialog of the open question is before the user in full: visible on the active
    /// desktop, not hidden with the HUD, above the explainer, and not collapsed to its parked strip.
    ///
    /// Why it exists: the Dialog button was lit while the Dialog was out of sight or collapsed to a
    /// strip, the opposite of the Explainer button and the Mirror button beside it. Read by {@link HUD.updateDialog}
    /// for the button's look and by {@link HUD.showDialog} for what a press does.
    var dialogInSight: Bool {
        DialogStageRule.inSight(questionOpen: !dialog.id.isEmpty, hudHidden: hudHidden, dialogVisible: dialog.panel.isVisible,
                             dialogOnActiveSpace: dialog.panel.isOnActiveSpace, tucked: dialog.isTucked,
                             shownInFull: ParkedDialogRule.isShownInFull(parked: dialog.isParked, hoverRevealed: dialog.isRevealed, pinnedOpen: dialog.isPinnedOpen))
    }

    /// Send the Dialog behind the explainer, the way a click on a window puts it over its neighbours.
    ///
    /// Why it exists: the Dialog stays above every window so that a question is never lost, which also
    /// kept it over the page the user was reading; the page had no room beside it for the Dialog to
    /// step aside to. Called by the explainer's panel on every click in it; {@link HUD.raiseDialog}
    /// undoes it.
    func tuckDialog() {
        guard !dialog.id.isEmpty, dialog.panel.isVisible, !dialog.isTucked, explainer.panel.isVisible,
              dialog.panel.frame.intersects(explainer.panel.frame) else { return }
        dialog.isTucked = true
        // Same level as the explainer, then right under it: above the app the explainer lies over
        dialog.panel.level = explainer.panel.level
        dialog.panel.order(.below, relativeTo: explainer.panel.windowNumber)
    }

    /// Put the Dialog back above every window. Called when the Dialog or its button on the bar is
    /// clicked, when a new question arrives, and when the explainer no longer covers the Dialog.
    func raiseDialog() {
        guard dialog.isTucked else { return }
        dialog.isTucked = false
        dialog.panel.level = .statusBar
        if dialog.panel.isVisible { dialog.panel.orderFrontRegardless() }
    }

    /// Open a parked Dialog in full and keep it open until collapsed, dismissed, dragged, or answered.
    func revealParkedDialog() {
        // A replacement resets the pin. Read it before applying this press.
        if dialog.stamp != mtime(dialogPath) { refresh() }
        guard !dialog.id.isEmpty else { return }
        dialog.isPutAway = false
        dialog.isPinnedOpen = true
        dialog.isRevealed = true
        dialog.isRevealArmed = true
        raiseDialog()
        refresh()
    }

    /// Bring the open Dialog onto the user's current desktop (e.g. when clicking a system notification).
    func revealDialogOnActiveSpace() {
        // A replacement resets the pin. Read it before applying this press.
        if dialog.stamp != mtime(dialogPath) { refresh() }
        guard !dialog.id.isEmpty else { return }
        if hudHidden { toggleHidden() }
        dialog.isPutAway = false
        let stageElsewhere = dialogStage?.isOnAnotherSpace ?? false
        dialog.isSummoned = stageElsewhere
        if dialog.isParked {
            dialog.isPinnedOpen = true
            dialog.isRevealed = true
            dialog.isRevealArmed = true
        }
        raiseDialog()
        dialog.panel.orderFrontOnActiveSpace()
        refresh()
    }

    /// The Dialog button on the bar, a toggle like the Explainer button and the Mirror button. Not lit (the question
    /// waits out of sight: put away, behind the explainer, collapsed to a parked strip, or with its
    /// page on another desktop), a press opens the Dialog in full on the active desktop. Lit, a press
    /// collapses a parked Dialog back to its strip, returns a summoned Dialog to its page, or puts it away.
    @objc func showDialog() {
        let previous = dialog.id
        if dialog.stamp != mtime(dialogPath) { refresh() }
        guard !dialog.id.isEmpty else { return }
        // The button referred to the previous question. Always show its replacement.
        if dialog.id != previous {
            revealDialogOnActiveSpace()
            return
        }
        let stageElsewhere = dialogStage?.isOnAnotherSpace ?? false
        let shownInFull = ParkedDialogRule.isShownInFull(parked: dialog.isParked, hoverRevealed: dialog.isRevealed, pinnedOpen: dialog.isPinnedOpen)
        let action = ParkedDialogRule.handButtonAction(
            visibleOnActiveSpace: dialog.panel.isVisible && dialog.panel.isOnActiveSpace,
            tucked: dialog.isTucked,
            parked: dialog.isParked,
            shownInFull: shownInFull,
            summoned: dialog.isSummoned,
            stageElsewhere: stageElsewhere
        )
        switch action {
        case let .show(summon, pinOpen):
            dialog.isPutAway = false
            dialog.isSummoned = summon
            if pinOpen {
                dialog.isPinnedOpen = true
                dialog.isRevealed = true
                dialog.isRevealArmed = true
            }
            raiseDialog()
            dialog.panel.orderFrontOnActiveSpace()
        case .revealParked:
            dialog.isPinnedOpen = true
            dialog.isRevealed = true
            dialog.isRevealArmed = true
            raiseDialog()
        case .collapseParked:
            dialog.isPinnedOpen = false
            dialog.isRevealed = false
            dialog.isRevealArmed = false
        case .returnToStage:
            dialog.isSummoned = false
            dialog.isPinnedOpen = false
        case .putAway:
            dialog.isPutAway = true
            dialog.isPinnedOpen = false
        }
        refresh()
    }

    /// Where the Dialog goes: at the place the user dragged it to, else by the status bar (above it, or
    /// below when there is no room).
    ///
    /// The user may park it mostly off-screen, out of the way: a strip stays visible, and the Dialog
    /// slides back in while the pointer is on it. A Dialog by the bar (never dragged) steps aside when
    /// it would cover the explainer; a Dialog the user dropped stays where they put it, over the
    /// explainer too (a click in the page sends it behind: {@link HUD.tuckDialog}).
    ///
    /// @param restoring - The target geometry while 解除 moves all surfaces together. A nil origin
    ///   means the Dialog follows the destination bar even if the current layout saved a position.
    func dialogFrame(restoring: (bar: NSRect, explainer: NSRect, origin: NSPoint?)? = nil) -> NSRect {
        let bar = restoring?.bar ?? panel.frame
        let w = ceil(dialog.size.width), h = ceil(dialog.size.height)
        var origin = NSPoint(x: bar.midX - w / 2, y: bar.maxY + 8)
        guard let display = panel.screen ?? NSScreen.main else { return NSRect(x: origin.x.rounded(), y: origin.y.rounded(), width: w, height: h) }
        // The Dialog keeps to the usable frame: in Default Layout it hangs under the Status bar, not over it
        let screen = display.frame, visible = usableFrame(of: display, ignoringBar: restoring != nil)
        if origin.y + h > visible.maxY { origin.y = bar.minY - h - 8 }
        // True when the place is the user's own: they dragged the Dialog there
        var userPlaced = false
        if let restoring {
            if let saved = restoring.origin {
                origin = saved
                userPlaced = true
            }
        } else if let saved = try? String(contentsOfFile: dialogPositionPath, encoding: .utf8) {
            let parts = saved.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
            if parts.count == 2 {
                origin = NSPoint(x: parts[0], y: parts[1])
                userPlaced = true
            }
        }
        // However far it was pushed out, this much of the Dialog stays on screen to bring it back
        let strip: CGFloat = 44
        var frame: NSRect
        let parked: Bool
        let inside: NSRect
        if userPlaced {
            let grewFromUnparked = dialog.unparkedOrigin.map { abs($0.x - origin.x) <= 1 && abs($0.y - origin.y) <= 1 } ?? false
            let placement = LayoutRule.dialogPlacement(origin: origin, size: CGSize(width: w, height: h),
                                                    screen: screen, visible: visible,
                                                    strip: Double(strip), grewFromUnparked: grewFromUnparked)
            frame = placement.resting
            parked = placement.parked
            inside = placement.revealed
            if !parked {
                dialog.unparkedOrigin = origin
            } else if !grewFromUnparked {
                // Only drop unparked memory when this saved origin wasn't already established as unparked
                // (so an unparked Dialog that grew wider off-edge stays stable across ticks until moved/reset)
                dialog.unparkedOrigin = nil
            }
        } else {
            frame = NSRect(x: min(max(screen.minX - w + strip, origin.x), screen.maxX - strip),
                           y: min(max(screen.minY - h + strip, origin.y), screen.maxY - strip), width: w, height: h)
            parked = !screen.contains(frame)
            inside = NSRect(x: min(max(visible.minX, frame.minX), visible.maxX - w),
                            y: min(max(visible.minY, frame.minY), visible.maxY - h), width: w, height: h)
            dialog.unparkedOrigin = nil
        }
        dialog.isParked = parked
        if parked {
            // Parked: show the whole Dialog while pinned open (strip click / Dialog button) or while the
            // pointer hovers its strip or expanded Dialog (including the bridge from strip down under the bar)
            let mouse = NSEvent.mouseLocation
            let stripRect = frame.intersection(screen)
            let onStrip = !stripRect.isNull && stripRect.insetBy(dx: -4, dy: -4).contains(mouse)
            // Keep revealed across the bridge from the parked strip down to the revealed Dialog (e.g. under the bar)
            let hoverArea = (stripRect.isNull ? inside : inside.union(stripRect)).insetBy(dx: -14, dy: -14)
            let onDialog = hoverArea.contains(mouse)
            let next = ParkedDialogRule.nextHoverState(
                parked: true,
                pinnedOpen: dialog.isPinnedOpen,
                hoverRevealed: dialog.isRevealed,
                revealArmed: dialog.isRevealArmed,
                onStrip: onStrip,
                onExpandedDialog: onDialog
            )
            dialog.isRevealed = next.hoverRevealed
            dialog.isRevealArmed = next.revealArmed
            if ParkedDialogRule.isShownInFull(parked: true, hoverRevealed: dialog.isRevealed, pinnedOpen: dialog.isPinnedOpen) {
                frame = inside
            }
        } else {
            dialog.isRevealed = false
            dialog.isPinnedOpen = false
            // The user reads in the explainer: step aside to the nearest side that has room. Only a
            // Dialog that follows the bar does: moving one the user just dropped would undo their drag
            frame = LayoutRule.dialogStepAside(frame, reading: explainer.panel.isVisible ? (restoring?.explainer ?? explainer.panel.frame) : nil,
                                            visible: visible, userPlaced: userPlaced)
        }
        // A strip must not answer by accident: the buttons work only when the whole Dialog is shown
        let usable = ParkedDialogRule.isShownInFull(parked: parked, hoverRevealed: dialog.isRevealed, pinnedOpen: dialog.isPinnedOpen)
        for button in [dialog.okButton, dialog.noButton] where button.isEnabled != usable { button.isEnabled = usable }
        for case let button as NSButton in dialog.extras.arrangedSubviews where button.isEnabled != usable {
            // A feedback button that was just pressed stays disabled until its own timer re-enables it
            if usable, dialog.feedbackCooling.contains(button.tag) { continue }
            button.isEnabled = usable
        }
        // Whole points: a frame the window server would round could be mistaken for a drag
        return NSRect(x: frame.origin.x.rounded(), y: frame.origin.y.rounded(), width: w, height: h)
    }

    /// Settings → prompt → reset: follow the status bar again.
    func resetDialogPosition() {
        try? FileManager.default.removeItem(atPath: dialogPositionPath)
        dialog.placedOrigin = nil
        dialog.unparkedOrigin = nil
    }

    /// A feedback button: tells the agent what the user is doing without answering the question.
    ///
    /// Why it exists: the user watches the app, not the agent's terminal, and a wait gives the agent no
    /// sign of whether they are reading, stuck or away. The label goes to the session as a message (the
    /// path the mirror's message box uses); the question stays open for its real answer.
    @objc func dialogExtraTapped(_ sender: NSButton) {
        // While stopped the Dialog's buttons do nothing: the Dialog goes at the next refresh (updateDialog)
        guard !dialog.id.isEmpty, dialog.extraLabels.indices.contains(sender.tag), !isStopOn() else { return }
        let label = dialog.extraLabels[sender.tag]
        // Capture send time before publishing so an immediate ack is not rejected as stale
        let sentAt = Date()
        // Not written: the button stays as it was, so the user can press it again, and the bar says why
        let text = DialogNotificationRule.feedbackMessage(question: dialog.question, label: label)
        guard let lineEnd = appendedLineEnd(inboxPath, ["text": text, "card": true]) else {
            noteNotSent(label)
            return
        }
        rememberSent(label, inboxText: text, inboxEnd: lineEnd, at: sentAt)
        appendJournal("💬 フィードバック「\(label)」")
        // notePending reads ask.json again: a Dialog dw put there a moment ago is on screen by then
        let pressedDialog = dialog.id
        notePending(label, route: .message, at: sentAt)
        // Another Dialog took its place meanwhile: its buttons show nothing of this press
        guard dialog.id == pressedDialog else { return }
        feedbackPressed(sender)
        // Show that it was sent, then let it be pressed again later ("still reading")
        (sender as? CapsuleButton)?.label = "✓ " + label
        sender.isEnabled = false
        dialog.feedbackCooling.insert(sender.tag)
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self, weak sender] in
            // A Dialog that came meanwhile has buttons of its own, and their timers
            guard let self, let sender, self.dialog.extras.arrangedSubviews.contains(sender) else { return }
            self.dialog.feedbackCooling.remove(sender.tag)
            (sender as? CapsuleButton)?.label = label
            sender.isEnabled = true
        }
    }

    /// Answer the Dialog on screen and close it.
    ///
    /// Why it exists: a press must reach the agent exactly once. A waiting `dw ask` / `dw wait-user`
    /// takes it from `ask-answer.<id>`; with none waiting, or when `dw` has replaced the Dialog since the HUD
    /// last read `ask.json` (issue 68), it goes to `bridge/inbox.jsonl` as the message
    /// {@link DialogNotificationRule.lateAnswerMessage} builds ({@link DialogNotificationRule.answerRoute}
    /// decides). Called by the Dialog's two answers and by the actions of its system notification.
    ///
    /// The press is on file before its question goes, and the question goes before the press leaves that file: a HUD that
    /// crashes anywhere in between leaves the question on `ask.json` or the whole press, never neither (issue 366). The next
    /// HUD goes on from there ({@link HUD.takeUpPresses}), or the waiting `dw` takes it while no HUD runs.
    ///
    /// `ask.json` is taken by rename before anything is decided ({@link DialogHandover}): the Dialog held is
    /// the one that was there at that instant, a Dialog that is not the one pressed goes back with an
    /// exclusive rename, and a Dialog `dw` writes meanwhile lands at `ask.json` beside it (issue 71).
    ///
    /// After a press on a Dialog `dw` had replaced, the new Dialog opens under the pointer at once, so
    /// presses are passed over for one double-click interval: the second click of a double click
    /// is no answer to a question the user has not read ({@link DialogNotificationRule.ignoresPress}).
    ///
    /// @param answer - "ok" for the first answer, "no" for the second.
    ///
    /// @param byVoice - `次` was spoken: the press reaches the waiting `dw` or nobody, never the inbox ({@link HUD.pressByVoice}).
    func answerDialog(_ answer: String, byVoice: Bool = false) {
        // While stopped the Dialog's answers do nothing: only a typed Prompt goes on after a Stop, and the
        // Dialog goes at the next refresh (updateDialog)
        guard !dialog.id.isEmpty, !isStopOn() else { return }
        // Taken before any write, so that an ack of the press is never older than the press
        let pressedAt = Date()
        // The Dialog that took a pressed Dialog's place: the rest of a double click is not its answer
        guard !dialogIgnoresPress(at: pressedAt) else { return }
        guard answer != "no" || !dialog.noButton.isHidden else { return }
        let dialogID = dialog.id
        let label = answer == "ok" ? dialog.okButton.attributedTitle.string : dialog.noButton.title
        // A Next dialog's second answer is a pause: the message says so, as the CLI tells a live waiter
        let lateMessage = DialogNotificationRule.lateAnswerMessage(question: dialog.question, label: label, secondAnswer: answer != "ok",
                                                                isNext: dialog.isNext)
        let lateLine = DialogNotificationRule.lateAnswerJournalLine(question: dialog.question, label: label,
                                                                route: .lateAnswer, replacedByAnotherDialog: false)
        // Before the answer is there: the agent's next command reads the switch
        // Also for a Dialog that dw has replaced meanwhile: its answer goes out as a message
        if let walkthrough = dialog.asksForBannerIn {
            if answer != "ok" {
                // A yes whose HUD crashed before the press was on file: the user was asked again, and says no
                endBannerGrant()
            } else if !grantBanner(in: walkthrough) {
                // A yes that switched nothing on is no yes: the Dialog stays, and the bar says that the press did not go
                return noteNotSent(label)
            }
        }
        /// Not written: the Dialog stays as it was, and the bar says the press did not go.
        func pressDidNotGo() {
            if dialog.asksForBannerIn != nil { endBannerGrant() }
            noteNotSent(label)
        }
        var out = DialogAnswerOut(dialogID: dialogID, label: label, lateMessage: lateMessage, journalLine: lateLine, byVoice: byVoice ? true : nil)
        guard out.keep(answer) else { return pressDidNotGo() }
        // dw may have rewritten or removed ask.json since the last refresh: the Dialog it holds now decides.
        // Taken whole, so that dw cannot write a Dialog between the read and the removal
        let held = DialogHandover.take(dialogPath, holdingAt: dialogHeldPath)
        // Another Dialog, or one that does not parse, goes back where it was: the press answers the Dialog on screen only
        if let held, held.id != dialogID { DialogHandover.putBack(held, to: dialogPath) }
        let route = DialogNotificationRule.answerRoute(dialogID: dialogID, idInAskJSON: held?.id, waiterAlive: dialogWaiterAlive(for: dialogID))
        if byVoice, route != .answer {
            // The press first: a question with one beside it counts as answered
            unlink(out.pressedPath)
            if let held, held.id == dialogID { DialogHandover.putBack(held, to: dialogPath) }
            return showVoiceNotice(VoiceRule.notPressed)
        }
        // The Dialog that opens in a replaced Dialog's place is under the pointer whether this press went or not
        dialog.replacedPressedAt = route == .lateAnswerToReplacedDialog ? pressedAt : nil
        // One click gets strictly one delivery route: ask-answer.<id> or inbox.jsonl, never both
        switch route {
        case .answer:
            // The question pressed goes while the press is still on file; one that dw put in its place was put back above
            if let held, held.id == dialogID { unlink(held.path) }
            // Not published: the next refresh tries again
            _ = out.publish()
            dialog.answersOut.append(out)
        case .lateAnswer, .lateAnswerToReplacedDialog:
            // Deliver the answer as a message, the same way the mirror's message box does, so the click
            // is never lost. Leave bridge/stop intact so the Bridge clears it only after accepting the message.
            // Claimed before it is sent: the next HUD then looks for it in the inbox first, by its claimID
            guard rename(out.pressedPath, out.claimedPath) == 0,
                  let lineEnd = appendedLineEnd(inboxPath, ["text": lateMessage, "card": true, "claimID": out.claimID]) else {
                if let held, held.id == dialogID { DialogHandover.putBack(held, to: dialogPath) }
                for path in [out.pressedPath, out.claimedPath] { unlink(path) }
                return pressDidNotGo()
            }
            if let held, held.id == dialogID { unlink(held.path) }
            unlink(out.claimedPath)
            rememberSent(label, inboxText: lateMessage, inboxEnd: lineEnd, at: pressedAt)
            // A Dialog that was there held another id, or none: replaced, not withdrawn
            appendJournal(DialogNotificationRule.lateAnswerJournalLine(question: dialog.question, label: label, route: route,
                                                                    replacedByAnotherDialog: held != nil))
        }
        // The press, at the time it was made, once its answer is written (issue 80: 次へ → the next Note is measured from here)
        timingMark(.dialogPress, .press(isFirstAnswer: answer == "ok", isNext: dialog.isNext), at: pressedAt)
        // While the Dialog and what it was about are still on screen; not for a Dialog dw replaced, whose
        // page may no longer be the one in front
        if DialogNotificationRule.celebratesClear(firstAnswer: answer == "ok", route: route) { celebrateClear() }
        dialog.okButton.isBreathing = false
        dialog.notifier.cancel(dialogID: dialogID)
        dialog.close()
        raiseDialog()
        setDialogButton(shown: false)
        // Until the agent reacts, the bar shows that the press is on its way and when it arrived. Last,
        // because its refresh reads ask.json: a Dialog dw put in place of this one shows at once. That refresh
        // also looks at the waiter once more, now that the answer is written ({@link HUD.followDialogAnswer})
        notePending(label, route: route == .answer ? .answer : .message, at: pressedAt,
                    answerID: route == .answer ? dialogID : nil)
    }

    /// Go on with the presses that an earlier HUD left, and never ask an answered question again.
    ///
    /// Why it exists: a HUD that crashed at a press left the question held and nothing that anybody looked for: the user had
    /// answered, the agent never heard it, and the Dialog was gone (issue 366). Called once as the HUD starts, right
    /// before its first refresh, whose {@link HUD.followDialogAnswer} sends them.
    func takeUpPresses() {
        dialog.answersOut = DialogAnswerOut.recovered()
        // A press by voice is for a waiting dw or for nobody: without one its question stays open
        dialog.answersOut.removeAll { out in
            guard out.isPressed, out.byVoice == true, !dialogWaiterAlive(for: out.dialogID) else { return false }
            unlink(out.pressedPath)
            return true
        }
        let answered = Set(dialog.answersOut.map(\.dialogID))
        /// A question goes before its press leaves the file, so one without a press was not answered: it goes back.
        func settle(_ question: HeldDialog) {
            if let id = question.id, answered.contains(id) { unlink(question.path) } else { DialogHandover.putBack(question, to: dialogPath) }
        }
        if exists(dialogHeldPath) { settle(HeldDialog(path: dialogHeldPath, id: DialogHandover.id(at: dialogHeldPath))) }
        // A crash between the press on file and the look at ask.json leaves the question there
        if !answered.isEmpty, let open = DialogHandover.take(dialogPath, holdingAt: dialogHeldPath) { settle(open) }
    }

    /// Follow an answer written for a waiting `dw` until `dw` takes it, and take it back when no `dw`
    /// waits for that Dialog any more.
    ///
    /// Why it exists: `answerDialog` looks at the waiter before it writes. A `dw` that ends in between (killed,
    /// or out of its wait because a message arrived) never takes the answer, and the press was lost (issue
    /// 71, point 1). `dw` removes `ask-waiter` first and looks for the answer last, so a file still there
    /// with no waiter is left for good. Both sides claim the file by rename. Only the winner sends it.
    /// Called first by every {@link HUD.refresh}.
    func followDialogAnswer() {
        guard !dialog.answersOut.isEmpty else { return }
        let answers = dialog.answersOut
        dialog.answersOut.removeAll(keepingCapacity: true)
        for var out in answers {
            let claimedPath = out.claimedPath
            // Left by a crash, or its rename failed at the press
            if out.isPressed, !out.publish() {
                // One that is gone went to the waiting dw while no HUD ran
                if exists(out.pressedPath) { dialog.answersOut.append(out) }
                continue
            }
            if !out.claimed {
                switch DialogNotificationRule.answerFollowUp(answerFileExists: exists(out.path), waiterAliveForDialog: dialogWaiterAlive(for: out.dialogID)) {
                case .waiting:
                    dialog.answersOut.append(out)
                    continue
                case .taken:
                    continue
                case .takeBack:
                    // dw can still win its final poll between the waiter check and this rename.
                    guard rename(out.path, claimedPath) == 0 else {
                        if errno != ENOENT { dialog.answersOut.append(out) }
                        continue
                    }
                    out.claimed = true
                }
            }
            // A new walkthrough clears the previous walkthrough's answer files.
            guard exists(claimedPath), out.walkthrough == DialogAnswerOut.currentWalkthrough() else { continue }
            // A press by voice never becomes a message: the user did not touch the Dialog
            if out.byVoice == true {
                unlink(claimedPath)
                endPending(ofAnswer: out.dialogID)
                showVoiceNotice(VoiceRule.notPressed)
                continue
            }
            let ownsLine = latestPress?.belongsToAnswer(out.dialogID) == true
            let sentAt = Date()
            if out.checkInbox {
                guard let sent = out.alreadySent() else {
                    dialog.answersOut.append(out)
                    continue
                }
                if sent {
                    unlink(claimedPath)
                    continue
                }
                out.checkInbox = false
            }
            guard let lineEnd = appendedLineEnd(inboxPath, ["text": out.lateMessage, "card": true, "claimID": out.claimID]) else {
                // A short write may already have published all but the newline.
                out.checkInbox = true
                dialog.answersOut.append(out)
                // Announce the first failure only. Repeated refreshes leave the current status alone.
                if ownsLine && pendingInput?.notSent == false { noteNotSent(out.label, answerID: out.dialogID) }
                continue
            }
            rememberSent(out.label, inboxText: out.lateMessage, inboxEnd: lineEnd, at: sentAt)
            appendJournal(out.journalLine)
            unlink(claimedPath)
            if ownsLine { notePending(out.label, route: .message, at: sentAt, byUser: false, answerID: out.dialogID) }
        }
    }

    /// True while a `dw ask` / `dw wait-user` process polls for the answer to this Dialog: `ask-waiter`
    /// names its pid and the Dialog, and the pid lives ({@link DialogNotificationRule.waiter}).
    ///
    /// @param dialogID - The Dialog whose waiter is asked for.
    func dialogWaiterAlive(for dialogID: String) -> Bool {
        let text = (try? String(contentsOfFile: dialogWaiterPath, encoding: .utf8)) ?? ""
        guard let waiter = DialogNotificationRule.waiter(contents: text), waiter.dialogID == dialogID else { return false }
        return kill(waiter.pid, 0) == 0
    }

    @objc func dialogOKTapped() { answerDialog("ok") }
    /// True right after a press on a Dialog that this one replaced: a press now is the rest of that double click. Asked by
    /// {@link HUD.answerDialog} and by {@link HUD.updateEnterNext}, which shows no ⏎ meanwhile.
    func dialogIgnoresPress(at now: Date = Date()) -> Bool {
        DialogNotificationRule.ignoresPress(at: now, afterPressOnReplacedDialogAt: dialog.replacedPressedAt,
                                         doubleClickInterval: NSEvent.doubleClickInterval)
    }
    @objc func dialogNoTapped() { answerDialog("no") }
}
