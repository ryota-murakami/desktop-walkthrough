// Approval prompt of the HUD: a compact card for one-click answers (`dw ask`, `dw wait-user`),
// with optional feedback buttons that tell the agent something without answering.
// It appears by the bar, never on the explainer, and can be dragged anywhere; the place is remembered.
// It stays above every window, except that a click in the explainer sends it behind the explainer.
// It shows on the desktop of the note or page it asks about; the hand button on the bar, lit while the
// card is before the user, calls it elsewhere and puts it away.
// Methods of the HUD class; its stored views are in HUD.swift.
import AppKit

/// Panel of the prompt card: reports a click anywhere on it, and turns a click on a collapsed
/// 44 pt parked strip into an open-in-full action (while still allowing a 3 pt+ drag to move it).
///
/// Why it exists: a card that went behind the explainer ({@link HUD.tuckAsk}) comes back when the
/// part of it that still shows is clicked, and a card parked at the left edge exposes only its
/// disabled button area; intercepting the strip click at the panel catches both left- and right-edge
/// strips without accidentally triggering an answer button.
final class AskPanel: NSPanel {
    /// Called on every click in the card, before the control under the pointer gets it.
    var onMouseDown: (() -> Void)?
    /// True while the card is parked at a screen edge and collapsed to its 44 pt strip.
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

/// Drag handle of the Prompt card: drags the card on movement, and pins a parked card open on a
/// stationary click (showing a pointing-hand cursor over a parked strip).
final class AskGrip: HoverCursorView {
    /// True while the card is parked and not yet pinned open.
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

/// An answer the HUD wrote to `ask-answer.<id>` for a waiting `dw`, with what goes out if the HUD has to
/// take it back.
///
/// Why it exists: a `dw` that ends between the HUD's look at the waiter and its write never takes the
/// answer (issue 71, point 1); the HUD follows the file until it is gone ({@link HUD.followAskAnswer}).
/// Made by {@link HUD.answerAsk}.
struct AskAnswerOut: Codable {
    /// Only the winner of the rename can retry. A failed append keeps the claimed file on disk.
    var claimed = false
    /// The id of the card answered.
    let cardID: String
    /// `ask-answer.<id>`.
    var path: String { askAnswerPath(for: cardID) }
    /// The words on the pressed answer, for the bar.
    let label: String
    /// The late answer's message, sent to the inbox if the answer is taken back.
    let lateMessage: String
    /// The journal line of that late answer.
    let journalLine: String
    /// Only this Playground press can go with the answer, and only if a Prompt has not used it.
    let playground: Date?
    /// A restart between the inbox write and unlink must not send the same press twice.
    var claimID = UUID().uuidString
    var checkInbox = false
    var walkthrough = AskAnswerOut.currentWalkthrough()
    var inboxStart: UInt64 = 0
    private static let attribute = "io.laststance.desktop-walkthrough.ask-answer"

    /// Bind a press to the walkthrough that owns its inbox, even when the same Session starts another.
    static func currentWalkthrough() -> String? {
        guard let gen = try? String(contentsOfFile: "\(bridgeDir)/watch.gen", encoding: .utf8),
              !gen.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let owner = try? String(contentsOfFile: mirrorOwnerPath, encoding: .utf8) else { return nil }
        return gen + "\n" + owner
    }

    /// Stage both the waiter's plain line and the recovery data before publishing either.
    /// Only the live waiter may approve a demonstration. A press without a walkthrough cannot be replayed.
    mutating func stage(_ answer: String, at file: String) -> Bool {
        guard (try? "\(cardID) \(answer)".write(toFile: file, atomically: true, encoding: .utf8)) != nil else { return false }
        guard walkthrough != nil, !cardID.hasPrefix("act-") else { return true }
        // The inbox spans walkthroughs. A restart need only read lines written since this claim.
        var info = stat()
        if lstat(inboxPath, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG { inboxStart = UInt64(info.st_size) }
        guard let data = try? JSONEncoder().encode(self) else { return false }
        return data.withUnsafeBytes { setxattr(file, Self.attribute, $0.baseAddress, data.count, 0, XATTR_NOFOLLOW) } == 0
    }

    /// Recover this walkthrough's unanswered files and claims. Only a .pending file has won the rename.
    static func recovered() -> [AskAnswerOut] {
        guard let current = currentWalkthrough(), let names = try? FileManager.default.contentsOfDirectory(atPath: stateDir) else { return [] }
        return names.sorted().compactMap { name in
            guard name.hasPrefix("ask-answer.") else { return nil }
            let path = "\(stateDir)/\(name)"
            let size = getxattr(path, attribute, nil, 0, 0, XATTR_NOFOLLOW)
            guard size > 0 else { return nil }
            var data = Data(count: size)
            guard data.withUnsafeMutableBytes({ getxattr(path, attribute, $0.baseAddress, size, 0, XATTR_NOFOLLOW) }) == size,
                  var out = try? JSONDecoder().decode(Self.self, from: data), out.walkthrough == current,
                  !out.cardID.hasPrefix("act-"), out.path == path || out.path + ".pending" == path else { return nil }
            out.claimed = out.path != path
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

extension HUD {
    // MARK: approval prompt

    /// Widest the card gets: past this the question wraps and the buttons take a row of their own.
    static let askMaxWidth: CGFloat = 620

    /// Build the card. Frames are set by {@link HUD.layoutAsk} because the card has two shapes.
    func buildAskPanel() {
        askPanel.level = .statusBar
        askPanel.collectionBehavior = stageCollectionBehavior
        askPanel.isOpaque = false
        askPanel.backgroundColor = .clear
        askPanel.hasShadow = true
        askPanel.becomesKeyOnlyIfNeeded = true
        askPanel.onMouseDown = { [weak self] in
            if self?.askTucked == true { self?.raiseAsk() }
        }
        askPanel.isCollapsedParkedStrip = { [weak self] in
            guard let self else { return false }
            return self.askParked && !ParkedPromptRule.isShownInFull(parked: self.askParked, hoverRevealed: self.askRevealed, pinnedOpen: self.askPinnedOpen)
        }
        askPanel.onStripClick = { [weak self] in self?.revealParkedAsk() }
        let root = NSView()
        root.wantsLayer = true
        root.layer?.cornerRadius = surfaceCornerRadius
        askPanel.contentView = root
        applyAskLook()
        askLabel.font = NSFont.systemFont(ofSize: 15, weight: .semibold)
        askLabel.textColor = .labelColor
        askLabel.maximumNumberOfLines = 4
        askIcon.imageScaling = .scaleNone
        askIcon.symbolConfiguration = .init(pointSize: 15, weight: .semibold)
        askIcon.contentTintColor = .systemOrange
        // Both answers and the feedback buttons are the same control (see CapsuleButton)
        askNo.target = self
        askNo.action = #selector(askNoTapped)
        askOK.target = self
        askOK.action = #selector(askOKTapped)
        // The whole card is a drag handle under the buttons: it can be moved off whatever it covers,
        // and clicking the parked strip (or grip of a hover-revealed parked card) pins it open in full
        askGrip.toolTip = "ドラッグで移動（端に寄っているときはクリックで開く）"
        askGrip.canPinParked = { [weak self] in
            guard let self else { return false }
            return self.askParked && !self.askPinnedOpen
        }
        askGrip.onPinClick = { [weak self] in self?.revealParkedAsk() }
        askGripMark.font = NSFont.systemFont(ofSize: 17, weight: .bold)
        askGripMark.textColor = .secondaryLabelColor
        askExtras.orientation = .horizontal
        askExtras.spacing = 6
        askAnswerLine.isBordered = false
        askAnswerLine.isHidden = true
        askAnswerLine.title = ""
        askAnswerLine.target = self
        askAnswerLine.action = #selector(showAnswer(_:))
        askAnswerLine.font = NSFont.systemFont(ofSize: 12)
        askAnswerLine.alignment = .left
        askAnswerLine.lineBreakMode = .byTruncatingTail
        for v in [askGrip, askExtras, askNo, askOK, askAnswerLine] as [NSView] { root.addSubview(v) }
        for v in [askGripMark, askIcon, askLabel] as [NSView] { askGrip.addSubview(v) }
    }

    /// Background and outline of the card: dark, opaque while "Reduce transparency" is on.
    func applyAskLook() {
        let bg = AppearanceRule.askBackground(reduceTransparency: DisplayOptions.reduceTransparency)
        // The Caption carries the Prompt card's frame, with no icon, controls or drag handle.
        for panel in [askPanel, caption.panel] {
            guard let layer = panel.contentView?.layer else { continue }
            layer.backgroundColor = NSColor(rgba: bg).cgColor
            layer.borderColor = NSColor.systemOrange.hudCG
            layer.borderWidth = surfaceBorderWidth
        }
    }

    /// The symbol for the icon `dw` gave a question (it writes an emoji): a question mark for a
    /// plain question, a raised hand when the agent hands the Mac over. Nil for any other icon,
    /// which is then shown as the text it is.
    private func askSymbol(for icon: String) -> String? {
        switch icon {
        case "❓", "": return "questionmark.circle.fill"
        case "🙋": return "hand.raised.fill"
        default: return nil
        }
    }

    /// The surface an open question is about: the note beside what it explains, else the explainer's
    /// page. Nil while neither is open: the question then stands alone.
    ///
    /// Why it exists: the card belongs with what the user is asked to read. Shown on whichever
    /// desktop was active when `dw` asked, it ended up over another app (the user's chat) while its
    /// page was on a different desktop. Read by {@link HUD.updateAsk} and {@link HUD.showAsk}.
    var askStage: NSWindow? {
        // The Note before the page ({@link AskStageRule.stage})
        switch AskStageRule.stage(noteOpen: notePopup.panel.isVisible, pageOpen: explainer.panel.isVisible, isForPage: askIsForPage) {
        case .note?: return notePopup.panel
        case .page?: return explainer.panel
        case nil: return nil
        }
    }

    /// The line of the card on screen, when that card carries one.
    ///
    /// Called by `refresh` just after `updateAsk`. A second read of `ask.json` could give the
    /// Status bar the instructions for a different card from the one whose buttons are visible.
    ///
    /// @returns The card's `line`, or nil when no card is open or the card has no line.
    func openCardLine() -> String? {
        guard !askID.isEmpty, let stored = askBarLine, stored.id == askID else { return nil }
        return stored.line
    }

    /// Show the pending question, or hide it once answered or withdrawn.
    ///
    /// Card actions call `refresh()` so a replacement updates the buttons, Status bar and
    /// VoiceOver announcement together, even between timer ticks.
    ///
    /// @returns True only when this call announced a question. HUD.refresh uses that fact to
    ///   keep a handoff in the same refresh from interrupting the question (issue 154).
    @discardableResult
    func updateAsk() -> Bool {
        let stopped = isStopOn()
        // Stop ends the question, as it ends dw's wait for it: the card goes with its ask.json
        if stopped, !askID.isEmpty { withdrawAskAtStop() }
        // While stopped no card shows: a press would answer a question asked before the Stop
        guard exists(askPath), !stopped else {
            let oldID = askID
            if !oldID.isEmpty { askNotifier.cancel(askID: oldID) }
            if askPanel.isVisible { askPanel.orderOut(nil) }
            askID = ""; askStamp = nil; askBarLine = nil
            askIsReadingCard = false
            askIsForPage = false
            askAnchor = nil
            askPlaygroundSince = nil
            askSummoned = false
            askPutAway = false
            // Keep askUnparkedOrigin across question dismissal (dw removes ask.json after each answer) so a
            // taller follow-up question at the same saved ask-position grows downward under the bar instead of
            // parking. Cleared only on user drag, reset, or when ask-position is absent / moved to a parked spot.
            askParked = false
            askPinnedOpen = false
            askRevealed = false
            askArrivedAt = nil
            askOutOfSightSince = nil
            askNotifiedID = nil
            raiseAsk()
            setAskButton(shown: false)
            return false
        }
        var announced = false
        let stamp = mtime(askPath)
        if stamp != askStamp {
            askStamp = stamp
            guard let data = FileManager.default.contents(atPath: askPath),
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let id = obj["id"] as? String, let text = obj["text"] as? String else { return false }
            // A new question is on top again, whatever the last one was sent behind or put away, and
            // no longer on the desktop the last one was called to
            if id != askID {
                if !askID.isEmpty { askNotifier.cancel(askID: askID) }
                // The chat hint belongs to the card whose 質問 button was pressed.
                answers.chatInFront = false
                // A Playground press the HUD noted for this card before (a HUD started again) keeps its time
                askPlaygroundSince = playgroundMark(for: id)
                raiseAsk()
                askPutAway = false
                askPinnedOpen = false
                askArrivedAt = Date()
                askOutOfSightSince = nil
                if askSummoned {
                    askSummoned = false
                    if askPanel.isVisible { askPanel.orderOut(nil) }
                }
            }
            askID = id
            // A card without a line (one written before this field) leaves the bar on status.txt
            if let line = obj["line"] as? String { askBarLine = (id, line, false) } else { askBarLine = nil }
            // A question that stands alone appears where the user is looking; a card still open on
            // another desktop comes along. One with a page goes where the page is (see below)
            if askStage == nil, askPanel.isOnAnotherSpace { askPanel.orderOut(nil) }
            // dw ask defaults to a verb for the outcome ("続ける" / "キャンセル", never bare "OK")
            askOK.label = AskNotificationRule.resolvedLabel(obj["ok"] as? String, fallback: AskNotificationRule.defaultOKLabel)
            askNo.label = AskNotificationRule.resolvedLabel(obj["no"] as? String, fallback: AskNotificationRule.defaultNoLabel)
            // dw writes "read" only for a reading card: any other card reads false, whatever came before it
            askIsReadingCard = AskNotificationRule.isReadingCard(read: obj["read"])
            askIsForPage = askIsReadingCard && obj["page"] as? Bool == true
            askAnchor = cocoaRect(obj["anchor"])
            askCode = obj["code"] as? String
            // Also with the option off: it can be turned on while the card is open
            askOK.hasRoomForKeyHint = askIsReadingCard
            askNo.isHidden = askIsReadingCard && obj["no"] as? String == ""
            let icon = (obj["icon"] as? String) ?? "❓"
            askIconText = icon
            // What the session is told about this question keeps the icon as text
            askQuestion = icon + " " + text
            if let symbol = askSymbol(for: icon) {
                askIcon.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
                askIcon.isHidden = false
                askLabel.stringValue = text
            } else {
                askIcon.isHidden = true
                askLabel.stringValue = askQuestion
            }
            rebuildAskExtras((obj["buttons"] as? [String]) ?? [])
            askSize = layoutAsk()
            // Laid out for the whole sentence first. A question or a step to do is there at once: it waits for the user
            askWriter.stop()
            if askIsReadingCard, !hudHidden, settings.isOn(WritingRule.setting) { askWriter.write(askLabel.stringValue) }
            if settings.isOn("ask.sound"), !hudMuted { NSSound(named: "Glass")?.play() }
            // A question arriving during the handoff delay replaces the pending announcement.
            pendingGiveBack = nil
            if !hudHidden {
                askBarLine?.announced = true
                announce("確認：" + text)
                announced = true
            }
        }
        updateCardAnswer()
        updateAskPlacement()
        return announced
    }

    /// Bring the Explainer in front for a reading card that is for its page, once a card. The page is lit from then on.
    ///
    /// Why it exists: while the agent prepares the user turns to something else, and then the card alone showed up over
    /// that, with the page it asks to read behind (issue 243). No app moves, and the keyboard, the pointer and the Space
    /// stay the user's. It waits while the page is on another desktop, while the HUD is hidden, and until the user's hands
    /// have rested for two seconds: a page over the text they write, or the dark over it, would come too soon. Between two
    /// pages the screen is dark already, and nothing waits. A page they closed stays closed, and one they cover again for
    /// the same card stays behind. Called by {@link HUD.refresh} right after {@link HUD.updateAsk}.
    func bringPageForCard() {
        if explainer.panel.isOnAnotherSpace { pageAwayAt = actingClock() }
        // A Space that comes back brings its app in front at its end, over a page that was raised meanwhile (seen in the VM)
        guard askIsForPage, !askID.isEmpty, askPageCameFor != askID, !askPutAway, !hudHidden, !explainer.isAside,
              explainer.panel.isVisible, actingClock() - pageAwayAt >= 1.5 else { return }
        let isCovered = explainer.isCovered
        guard secondsSinceInput() >= 2 || (!isCovered && dimming.showsPage) else { return }
        if isCovered { explainer.bringToFront() }
        askPageCameFor = askID
    }

    /// Follow the current page and desktop on each updateAsk call, even when the question has not changed.
    private func updateAskPlacement() {
        guard !askID.isEmpty else { return }
        // Never move the prompt while a mouse button is down: that would fight the user's drag
        if askPanel.isVisible, NSEvent.pressedMouseButtons & 1 == 1 { return }
        // Nor while a chosen layout moves it: a step of that move is no drag
        if isMovingSurfaces { return }
        // It is not where it was last placed: the user dragged it, so it stays there for later questions too
        if askPanel.isVisible, let placed = askPlacedOrigin,
           abs(askPanel.frame.origin.x - placed.x) > 1 || abs(askPanel.frame.origin.y - placed.y) > 1 {
            let o = askPanel.frame.origin
            try? "\(o.x),\(o.y)".write(toFile: askPositionPath, atomically: true, encoding: .utf8)
            askPinnedOpen = false
            askRevealed = false
            askRevealArmed = false
            askUnparkedOrigin = nil
        }
        let frame = askFrame()
        askPlacedOrigin = frame.origin
        if askPanel.frame != frame { askPanel.setFrame(frame, display: true) }
        // The card stays with what it asks about (see askStage)
        let stage = askStage
        if let stage, stage.isOnActiveSpace {
            // The user is at the page: a card called to another desktop, or left on one, comes along
            askSummoned = false
            if askPanel.isOnAnotherSpace { askPanel.orderOut(nil) }
        }
        // The page is open on another desktop: the card waits there with it and this desktop stays
        // clear of the walkthrough, unless the user called the card here ({@link AskStageRule.showing})
        let showing = AskStageRule.showing(putAway: askPutAway, summoned: askSummoned, stageOnAnotherSpace: stage?.isOnAnotherSpace ?? false)
        // Out of sight while the user has hidden the HUD (the question stays open): concealed before
        // the card is ordered in, so one that arrives meanwhile never shows
        askPanel.setConcealed(false)
        switch showing {
        case .putAway:
            // Put away with the hand button: off every desktop until it is pressed again
            if askPanel.isVisible { askPanel.orderOut(nil) }
        case .waitsWithStage:
            if askPanel.isVisible, askPanel.isOnActiveSpace { askPanel.orderOut(nil) }
        case .shown:
            if !askPanel.isVisible { askPanel.orderFrontRegardless() }
        }
        // Behind the explainer only while the explainer is what the user reads: it closed, moved off
        // the card, or an app's window came in front of it, so the card is on top again
        if askTucked, !explainer.panel.isVisible || explainer.isOnAnotherSpace || explainer.isCovered
            || !askPanel.frame.intersects(explainer.panel.frame) { raiseAsk() }
        setAskButton(shown: true)
        // Lit while the card is before the user in full, like the book and chat buttons. A dot
        // instead while the question waits out of sight: put away, behind the explainer, collapsed
        // to its parked strip, or on another desktop
        let look = AskStageRule.handButton(inSight: askInSight)
        askButton.isActive = look.lit
        askButton.badgeColor = look.dot ? .systemOrange : nil
        updateAskNotification()
        updateAskBreathing()
    }

    /// Remove the card on screen and its `ask.json` when the HUD sees Stop.
    ///
    /// Why it exists: a card answered after Stop could lift Stop through the Bridge, whichever answer was
    /// pressed, and its question was asked before the Stop (issue 71, point 2). `dw` removes `ask.json`
    /// at Stop too, but only while it waits. `ask.json` is taken by rename: a card that is not the one
    /// shown is put back, for after the Stop. Called by {@link HUD.updateAsk}.
    private func withdrawAskAtStop() {
        guard let held = AskHandover.take(askPath, holdingAt: askHeldPath) else { return }
        if held.id == askID { unlink(held.path) } else { AskHandover.putBack(held, to: askPath) }
    }

    /// Deliver at most one system notification when the open question sits out of sight (another
    /// desktop, behind the Explainer, HUD hidden) or stays unanswered for 30 s.
    private func updateAskNotification() {
        let now = Date()
        let outOfSight = !askPutAway && (!askPanel.isVisible || !askPanel.isOnActiveSpace || askTucked || hudHidden)
        if outOfSight {
            if askOutOfSightSince == nil { askOutOfSightSince = now }
        } else {
            askOutOfSightSince = nil
        }
        let outOfSightFor = askOutOfSightSince.map { now.timeIntervalSince($0) } ?? 0
        let unansweredFor = askArrivedAt.map { now.timeIntervalSince($0) } ?? 0
        guard AskNotificationRule.shouldNotify(
            askID: askID,
            alreadyNotifiedID: askNotifiedID,
            settingOn: settings.isOn("ask.notify"),
            outOfSightFor: outOfSightFor,
            unansweredFor: unansweredFor
        ) else { return }
        askNotifiedID = askID
        let payload = AskNotificationPayload(
            askID: askID,
            title: NavigationRule.notificationTitle,
            question: askLabel.stringValue,
            okLabel: askOK.label,
            noLabel: askNo.isHidden ? "" : askNo.label,
            urgency: AskNotificationRule.urgency(waiterAlive: askWaiterAlive(for: askID)),
            sound: settings.isOn("ask.sound") && !hudMuted
        )
        deliverAskNotification(payload)
    }

    /// True while the card of the open question is before the user in full: visible on the active
    /// desktop, not hidden with the HUD, above the explainer, and not collapsed to its parked strip.
    ///
    /// Why it exists: the hand button was lit while the card was out of sight or collapsed to a
    /// strip, the opposite of the book and chat buttons beside it. Read by {@link HUD.updateAsk}
    /// for the button's look and by {@link HUD.showAsk} for what a press does.
    var askInSight: Bool {
        AskStageRule.inSight(questionOpen: !askID.isEmpty, hudHidden: hudHidden, cardVisible: askPanel.isVisible,
                             cardOnActiveSpace: askPanel.isOnActiveSpace, tucked: askTucked,
                             shownInFull: ParkedPromptRule.isShownInFull(parked: askParked, hoverRevealed: askRevealed, pinnedOpen: askPinnedOpen))
    }

    /// Send the card behind the explainer, the way a click on a window puts it over its neighbours.
    ///
    /// Why it exists: the card stays above every window so that a question is never lost, which also
    /// kept it over the page the user was reading; the page had no room beside it for the card to
    /// step aside to. Called by the explainer's panel on every click in it; {@link HUD.raiseAsk}
    /// undoes it.
    func tuckAsk() {
        guard !askID.isEmpty, askPanel.isVisible, !askTucked, explainer.panel.isVisible,
              askPanel.frame.intersects(explainer.panel.frame) else { return }
        askTucked = true
        // Same level as the explainer, then right under it: above the app the explainer lies over
        askPanel.level = explainer.panel.level
        askPanel.order(.below, relativeTo: explainer.panel.windowNumber)
    }

    /// Put the card back above every window. Called when the card or its button on the bar is
    /// clicked, when a new question arrives, and when the explainer no longer covers the card.
    func raiseAsk() {
        guard askTucked else { return }
        askTucked = false
        askPanel.level = .statusBar
        if askPanel.isVisible { askPanel.orderFrontRegardless() }
    }

    /// Open a parked Prompt card in full and keep it open until collapsed, dismissed, dragged, or answered.
    func revealParkedAsk() {
        // A replacement resets the pin. Read it before applying this press.
        if askStamp != mtime(askPath) { refresh() }
        guard !askID.isEmpty else { return }
        askPutAway = false
        askPinnedOpen = true
        askRevealed = true
        askRevealArmed = true
        raiseAsk()
        refresh()
    }

    /// Bring the open Prompt card onto the user's current desktop (e.g. when clicking a system notification).
    func revealAskOnActiveSpace() {
        // A replacement resets the pin. Read it before applying this press.
        if askStamp != mtime(askPath) { refresh() }
        guard !askID.isEmpty else { return }
        if hudHidden { toggleHidden() }
        askPutAway = false
        let stageElsewhere = askStage?.isOnAnotherSpace ?? false
        askSummoned = stageElsewhere
        if askParked {
            askPinnedOpen = true
            askRevealed = true
            askRevealArmed = true
        }
        raiseAsk()
        askPanel.orderFrontOnActiveSpace()
        refresh()
    }

    /// The hand button on the bar, a toggle like the book and chat buttons. Not lit (the question
    /// waits out of sight: put away, behind the explainer, collapsed to a parked strip, or with its
    /// page on another desktop), a press opens the card in full on the active desktop. Lit, a press
    /// collapses a parked card back to its strip, returns a summoned card to its page, or puts it away.
    @objc func showAsk() {
        let previous = askID
        if askStamp != mtime(askPath) { refresh() }
        guard !askID.isEmpty else { return }
        // The button referred to the previous question. Always show its replacement.
        if askID != previous {
            revealAskOnActiveSpace()
            return
        }
        let stageElsewhere = askStage?.isOnAnotherSpace ?? false
        let shownInFull = ParkedPromptRule.isShownInFull(parked: askParked, hoverRevealed: askRevealed, pinnedOpen: askPinnedOpen)
        let action = ParkedPromptRule.handButtonAction(
            visibleOnActiveSpace: askPanel.isVisible && askPanel.isOnActiveSpace,
            tucked: askTucked,
            parked: askParked,
            shownInFull: shownInFull,
            summoned: askSummoned,
            stageElsewhere: stageElsewhere
        )
        switch action {
        case let .show(summon, pinOpen):
            askPutAway = false
            askSummoned = summon
            if pinOpen {
                askPinnedOpen = true
                askRevealed = true
                askRevealArmed = true
            }
            raiseAsk()
            askPanel.orderFrontOnActiveSpace()
        case .revealParked:
            askPinnedOpen = true
            askRevealed = true
            askRevealArmed = true
            raiseAsk()
        case .collapseParked:
            askPinnedOpen = false
            askRevealed = false
            askRevealArmed = false
        case .returnToStage:
            askSummoned = false
            askPinnedOpen = false
        case .putAway:
            askPutAway = true
            askPinnedOpen = false
        }
        refresh()
    }

    /// Lay the card out for the current question: one row when everything fits in
    /// {@link HUD.askMaxWidth}, else the question (wrapped) above a row of buttons, where the feedback
    /// buttons stand under the text's left edge and the answers at the right ({@link PromptCardLayoutRule}).
    ///
    /// @returns The size the card needs.
    func layoutAsk() -> NSSize {
        // The question starts after the grip mark, and after its symbol when it has one
        let pad: CGFloat = 14, gap: CGFloat = 8, iconX: CGFloat = 34
        let textX: CGFloat = askIcon.isHidden ? iconX : iconX + 24
        let font = askLabel.font ?? NSFont.systemFont(ofSize: 15, weight: .bold)
        let text = askLabel.stringValue as NSString
        let lineHeight = ceil(font.ascender - font.descender + font.leading) + 2
        let lineWidth = ceil(text.size(withAttributes: [.font: font]).width) + 8
        // The answers differ by style, not by size: one height for every button of the card
        let buttonHeight = CapsuleButton.height
        let noWidth: CGFloat = askNo.isHidden ? 0 : max(askNo.intrinsicContentSize.width, 96)
        let okWidth = max(askOK.intrinsicContentSize.width, 84)
        let extras = askExtras.arrangedSubviews.isEmpty ? NSSize.zero : askExtras.fittingSize
        let rowWidth = { (twoRows: Bool) in
            CGFloat(PromptCardLayoutRule.buttonRowWidth(feedbackWidth: Double(extras.width), noWidth: Double(noWidth),
                                                        okWidth: Double(okWidth), gap: Double(gap), twoRows: twoRows))
        }

        var size: NSSize
        var textFrame: NSRect
        var buttonsY: CGFloat
        let oneRow = textX + lineWidth + 12 + rowWidth(false) + pad
        let fitsOneRow = oneRow <= Self.askMaxWidth
        if fitsOneRow {
            size = NSSize(width: max(oneRow, 340), height: 58)
            textFrame = NSRect(x: textX, y: (58 - lineHeight) / 2, width: lineWidth, height: lineHeight)
            buttonsY = (58 - buttonHeight) / 2
        } else {
            // As wide as the text or the button row needs, up to the limit; the text wraps in what is left
            let width = max(min(Self.askMaxWidth, textX + lineWidth + pad), textX + rowWidth(true) + pad, 420)
            let textWidth = width - textX - pad
            let wrapped = text.boundingRect(with: NSSize(width: textWidth, height: 400),
                                            options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: font])
            let textHeight = min(ceil(wrapped.height) + 4, lineHeight * 4)
            size = NSSize(width: width, height: pad + textHeight + 10 + buttonHeight + pad - 2)
            textFrame = NSRect(x: textX, y: size.height - pad - textHeight, width: textWidth, height: textHeight)
            buttonsY = pad - 2
        }
        if !askAnswerLine.isHidden {
            let answerSpace: CGFloat = 23
            size.height += answerSpace
            textFrame.origin.y += answerSpace
            // Lift the entire single row. On a wrapped card the Answer sits above the buttons.
            if fitsOneRow { buttonsY += answerSpace }
            let answerY = fitsOneRow ? 3 : buttonsY + buttonHeight + 2
            askAnswerLine.frame = NSRect(x: textX, y: answerY, width: size.width - textX - pad, height: 20)
        }
        askGrip.frame = NSRect(origin: .zero, size: size)
        askLabel.frame = textFrame
        askGripMark.sizeToFit()
        askGripMark.frame.origin = NSPoint(x: 10, y: textFrame.maxY - lineHeight + (lineHeight - askGripMark.frame.height) / 2)
        askIcon.frame = NSRect(x: iconX, y: textFrame.maxY - lineHeight, width: 20, height: lineHeight)
        // The answers from the right; the feedback buttons before them on one row, under the text on two
        let xs = PromptCardLayoutRule.buttonXs(cardWidth: Double(size.width), textX: Double(textX), pad: Double(pad), gap: Double(gap),
                                               feedbackWidth: Double(extras.width), noWidth: Double(noWidth), okWidth: Double(okWidth),
                                               twoRows: !fitsOneRow)
        askOK.frame = NSRect(x: CGFloat(xs.ok), y: buttonsY, width: okWidth, height: buttonHeight)
        askNo.frame = NSRect(x: CGFloat(xs.no), y: buttonsY, width: noWidth, height: buttonHeight)
        if extras.width > 0 {
            askExtras.frame = NSRect(x: CGFloat(xs.feedback), y: buttonsY + (buttonHeight - extras.height) / 2, width: extras.width, height: extras.height)
        } else {
            askExtras.frame = .zero
        }
        return size
    }

    /// Where the card goes: at the place the user dragged it to, else by the status bar (above it, or
    /// below when there is no room).
    ///
    /// The user may park it mostly off-screen, out of the way: a strip stays visible, and the card
    /// slides back in while the pointer is on it. A card by the bar (never dragged) steps aside when
    /// it would cover the explainer; a card the user dropped stays where they put it, over the
    /// explainer too (a click in the page sends it behind: {@link HUD.tuckAsk}).
    ///
    /// @param restoring - The target geometry while 解除 moves all surfaces together. A nil origin
    ///   means the card follows the destination bar even if the current layout saved a position.
    func askFrame(restoring: (bar: NSRect, explainer: NSRect, origin: NSPoint?)? = nil) -> NSRect {
        let bar = restoring?.bar ?? panel.frame
        let w = ceil(askSize.width), h = ceil(askSize.height)
        var origin = NSPoint(x: bar.midX - w / 2, y: bar.maxY + 8)
        guard let display = panel.screen ?? NSScreen.main else { return NSRect(x: origin.x.rounded(), y: origin.y.rounded(), width: w, height: h) }
        // The card keeps to the usable frame: in Default Layout it hangs under the Status bar, not over it
        let screen = display.frame, visible = usableFrame(of: display, ignoringBar: restoring != nil)
        if origin.y + h > visible.maxY { origin.y = bar.minY - h - 8 }
        // True when the place is the user's own: they dragged the card there
        var userPlaced = false
        if let restoring {
            if let saved = restoring.origin {
                origin = saved
                userPlaced = true
            }
        } else if let saved = try? String(contentsOfFile: askPositionPath, encoding: .utf8) {
            let parts = saved.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
            if parts.count == 2 {
                origin = NSPoint(x: parts[0], y: parts[1])
                userPlaced = true
            }
        }
        // However far it was pushed out, this much of the card stays on screen to bring it back
        let strip: CGFloat = 44
        var frame: NSRect
        let parked: Bool
        let inside: NSRect
        if userPlaced {
            let grewFromUnparked = askUnparkedOrigin.map { abs($0.x - origin.x) <= 1 && abs($0.y - origin.y) <= 1 } ?? false
            let placement = LayoutRule.askPlacement(origin: origin, size: CGSize(width: w, height: h),
                                                    screen: screen, visible: visible,
                                                    strip: Double(strip), grewFromUnparked: grewFromUnparked)
            frame = placement.resting
            parked = placement.parked
            inside = placement.revealed
            if !parked {
                askUnparkedOrigin = origin
            } else if !grewFromUnparked {
                // Only drop unparked memory when this saved origin wasn't already established as unparked
                // (so an unparked card that grew wider off-edge stays stable across ticks until moved/reset)
                askUnparkedOrigin = nil
            }
        } else {
            frame = NSRect(x: min(max(screen.minX - w + strip, origin.x), screen.maxX - strip),
                           y: min(max(screen.minY - h + strip, origin.y), screen.maxY - strip), width: w, height: h)
            parked = !screen.contains(frame)
            inside = NSRect(x: min(max(visible.minX, frame.minX), visible.maxX - w),
                            y: min(max(visible.minY, frame.minY), visible.maxY - h), width: w, height: h)
            askUnparkedOrigin = nil
        }
        askParked = parked
        if parked {
            // Parked: show the whole card while pinned open (strip click / hand button) or while the
            // pointer hovers its strip or expanded card (including the bridge from strip down under the bar)
            let mouse = NSEvent.mouseLocation
            let stripRect = frame.intersection(screen)
            let onStrip = !stripRect.isNull && stripRect.insetBy(dx: -4, dy: -4).contains(mouse)
            // Keep revealed across the bridge from the parked strip down to the revealed card (e.g. under the bar)
            let hoverArea = (stripRect.isNull ? inside : inside.union(stripRect)).insetBy(dx: -14, dy: -14)
            let onCard = hoverArea.contains(mouse)
            let next = ParkedPromptRule.nextHoverState(
                parked: true,
                pinnedOpen: askPinnedOpen,
                hoverRevealed: askRevealed,
                revealArmed: askRevealArmed,
                onStrip: onStrip,
                onExpandedCard: onCard
            )
            askRevealed = next.hoverRevealed
            askRevealArmed = next.revealArmed
            if ParkedPromptRule.isShownInFull(parked: true, hoverRevealed: askRevealed, pinnedOpen: askPinnedOpen) {
                frame = inside
            }
        } else {
            askRevealed = false
            askPinnedOpen = false
            // The user reads in the explainer: step aside to the nearest side that has room. Only a
            // card that follows the bar does: moving one the user just dropped would undo their drag
            frame = LayoutRule.askStepAside(frame, reading: explainer.panel.isVisible ? (restoring?.explainer ?? explainer.panel.frame) : nil,
                                            visible: visible, userPlaced: userPlaced)
        }
        // A strip must not answer by accident: the buttons work only when the whole card is shown
        let usable = ParkedPromptRule.isShownInFull(parked: parked, hoverRevealed: askRevealed, pinnedOpen: askPinnedOpen)
        for button in [askOK, askNo] where button.isEnabled != usable { button.isEnabled = usable }
        for case let button as NSButton in askExtras.arrangedSubviews where button.isEnabled != usable {
            // A feedback button that was just pressed stays disabled until its own timer re-enables it. Asked by tag:
            // Playground keeps its ✓ title after that timer, until the card closes
            if usable, askFeedbackCooling.contains(button.tag) { continue }
            button.isEnabled = usable
        }
        // Whole points: a frame the window server would round could be mistaken for a drag
        return NSRect(x: frame.origin.x.rounded(), y: frame.origin.y.rounded(), width: w, height: h)
    }

    /// Settings → prompt → reset: follow the status bar again.
    func resetAskPosition() {
        try? FileManager.default.removeItem(atPath: askPositionPath)
        askPlacedOrigin = nil
        askUnparkedOrigin = nil
    }

    /// Replace the feedback buttons with those of the current question (`"buttons"` of ask.json).
    func rebuildAskExtras(_ labels: [String]) {
        for view in askExtras.arrangedSubviews {
            askExtras.removeArrangedSubview(view)
            view.removeFromSuperview()
        }
        askExtraLabels = labels
        askFeedbackCooling = []
        if askNo.isHidden {
            let question = CapsuleButton(style: .secondary)
            question.label = "質問"
            question.target = self
            question.action = #selector(askQuestionTapped)
            question.heightAnchor.constraint(equalToConstant: CapsuleButton.height).isActive = true
            question.toolTip = "ミラーで質問を書く（次へを押すまでこのカードは残ります）"
            askExtras.addArrangedSubview(question)
        }
        for (index, label) in labels.enumerated() {
            let button = CapsuleButton(style: .secondary)
            button.target = self
            button.action = #selector(askExtraTapped(_:))
            button.tag = index
            // Sized for the pressed title ("✓ …"), so pressing it does not shift its neighbours. Playground's
            // pressed title holds the time of the press: sized for the widest a time can be
            let pressedTitles = isPlaygroundButton(label) ? (0...9).map { AskNotificationRule.playgroundPressedTitle(since: "\($0)\($0):\($0)\($0)") } : ["✓ " + label]
            let width = pressedTitles.map { title -> CGFloat in
                button.label = title
                return button.intrinsicContentSize.width
            }.max() ?? 0
            button.widthAnchor.constraint(equalToConstant: width).isActive = true
            button.heightAnchor.constraint(equalToConstant: CapsuleButton.height).isActive = true
            button.toolTip = isPlaygroundButton(label) ? AskNotificationRule.playgroundToolTip : "押すとエージェントに伝わります（確認は開いたままです）"
            button.label = feedbackTitle(label)
            askExtras.addArrangedSubview(button)
        }
    }

    /// True for the reading card's own Playground button; a `--button "Playground"` on another card is a plain label.
    private func isPlaygroundButton(_ label: String) -> Bool {
        askIsReadingCard && label == AskNotificationRule.playgroundLabel
    }

    /// The title a feedback button shows at rest: its label, or `✓ Playground HH:MM` once Playground was
    /// pressed on the open card, until the card closes.
    private func feedbackTitle(_ label: String) -> String {
        guard isPlaygroundButton(label), let since = askPlaygroundSince else { return label }
        return AskNotificationRule.playgroundPressedTitle(since: AskNotificationRule.clock(since))
    }

    /// The time of a Playground press on a card, from `ask-playground`; nil without a mark for that card.
    func playgroundMark(for cardID: String) -> Date? {
        let contents = (try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8)) ?? ""
        return AskNotificationRule.playgroundMark(contents: contents, cardID: cardID)
    }

    /// The Playground press the next Prompt tells the agent about: the open card's, or, with no card on screen
    /// (a Stop took it away, and its mark stayed), the one the mark itself names.
    ///
    /// Called by `HUD.submitPrompt` (Mirror.swift).
    ///
    /// @returns When the press was; nil without a mark, or for the mark of another card than the open one.
    func playgroundMarkForPrompt() -> Date? {
        if !askID.isEmpty { return playgroundMark(for: askID) }
        let contents = (try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8)) ?? ""
        guard let card = contents.split(separator: " ").first else { return nil }
        return AskNotificationRule.playgroundMark(contents: contents, cardID: String(card))
    }

    /// Note a press on the reading card's Playground button: the time on the button, and the mark that the
    /// answer or the Prompt after it carries as a reminder (issue 74).
    ///
    /// The press compares the card on screen with `ask.json` first: a card `dw` has just replaced gets no
    /// mark. A mark already there for the card keeps the time of its press.
    ///
    /// @param cardID - The card whose button was pressed.
    /// @param now - The time of the press.
    private func notePlaygroundPress(on cardID: String, at now: Date) {
        guard cardID == askID, AskHandover.id(at: askPath) == cardID else { return }
        if askPlaygroundSince == nil { askPlaygroundSince = now }
        guard playgroundMark(for: cardID) == nil else { return }
        try? "\(cardID) \(Int(now.timeIntervalSince1970))".write(toFile: askPlaygroundPath, atomically: true, encoding: .utf8)
    }

    /// A feedback button: tells the agent what the user is doing without answering the question.
    ///
    /// Why it exists: the user watches the app, not the agent's terminal, and a wait gives the agent no
    /// sign of whether they are reading, stuck or away. The label goes to the session as a message (the
    /// path the mirror's message box uses); the question stays open for its real answer.
    @objc func askExtraTapped(_ sender: NSButton) {
        // While stopped the card's buttons do nothing: the card goes at the next refresh (updateAsk)
        guard !askID.isEmpty, askExtraLabels.indices.contains(sender.tag), !isStopOn() else { return }
        let label = askExtraLabels[sender.tag]
        // Capture send time before publishing so an immediate ack is not rejected as stale
        let sentAt = Date()
        // Not written: the button stays as it was, so the user can press it again, and the bar says why
        let text = AskNotificationRule.feedbackMessage(question: askQuestion, label: label, readingCard: askIsReadingCard,
                                                       code: askCode, again: askPlaygroundSince != nil)
        guard let lineEnd = appendedLineEnd(inboxPath, ["text": text, "card": true]) else {
            noteNotSent(label)
            return
        }
        rememberSent(label, inboxText: text, inboxEnd: lineEnd, at: sentAt)
        appendJournal("💬 フィードバック「\(label)」")
        // The mark is for the card that was pressed, and notePending below reads ask.json again: a card dw put there
        // a moment ago would be on screen by then, and would get the mark of a press it never had
        let pressedCard = askID
        if isPlaygroundButton(label) { notePlaygroundPress(on: pressedCard, at: sentAt) }
        notePending(label, route: .message, at: sentAt)
        // Another card took its place meanwhile: its buttons show nothing of this press
        guard askID == pressedCard else { return }
        feedbackPressed(sender)
        // Show that it was sent, then let it be pressed again later ("still reading"); Playground keeps its time
        (sender as? CapsuleButton)?.label = isPlaygroundButton(label) && askPlaygroundSince != nil ? feedbackTitle(label) : "✓ " + label
        sender.isEnabled = false
        askFeedbackCooling.insert(sender.tag)
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self, weak sender] in
            guard let self, let sender, self.askExtraLabels.indices.contains(sender.tag),
                  self.askExtraLabels[sender.tag] == label else { return }
            self.askFeedbackCooling.remove(sender.tag)
            (sender as? CapsuleButton)?.label = self.feedbackTitle(label)
            sender.isEnabled = true
        }
    }

    /// Answer the card on screen and close it.
    ///
    /// Why it exists: a press must reach the agent exactly once. A waiting `dw ask` / `dw wait-user`
    /// takes it from `ask-answer.<id>`; with none waiting, or when `dw` has replaced the card since the HUD
    /// last read `ask.json` (issue 68), it goes to `bridge/inbox.jsonl` as the message
    /// {@link AskNotificationRule.lateAnswerMessage} builds ({@link AskNotificationRule.answerRoute}
    /// decides). Called by the card's two answers and by the actions of its system notification.
    ///
    /// `ask.json` is taken by rename before anything is decided ({@link AskHandover}): the card held is
    /// the one that was there at that instant, a card that is not the one pressed goes back with an
    /// exclusive rename, and a card `dw` writes meanwhile lands at `ask.json` beside it (issue 71).
    ///
    /// After a press on a card `dw` had replaced, the new card opens under the pointer at once, so
    /// presses are passed over for one double-click interval: the second click of a double click
    /// is no answer to a question the user has not read ({@link AskNotificationRule.ignoresPress}).
    ///
    /// @param answer - "ok" for the first answer, "no" for the second.
    func answerAsk(_ answer: String) {
        // While stopped the card's answers do nothing: only a typed Prompt goes on after a Stop, and the
        // card goes at the next refresh (updateAsk)
        guard !askID.isEmpty, !isStopOn() else { return }
        // Taken before any write, so that an ack of the press is never older than the press
        let pressedAt = Date()
        // The card that took a pressed card's place: the rest of a double click is not its answer
        guard !askIgnoresPress(at: pressedAt) else { return }
        guard answer != "no" || !askNo.isHidden else { return }
        let cardID = askID
        let label = answer == "ok" ? askOK.attributedTitle.string : askNo.title
        // dw may have rewritten or removed ask.json since the last refresh: the card it holds now decides.
        // Taken whole, so that dw cannot write a card between the read and the removal
        let held = AskHandover.take(askPath, holdingAt: askHeldPath)
        // Another card, or one that does not parse, goes back where it was: the press answers the card on screen only
        if let held, held.id != cardID { AskHandover.putBack(held, to: askPath) }
        let route = AskNotificationRule.answerRoute(cardID: cardID, idInAskJSON: held?.id, waiterAlive: askWaiterAlive(for: cardID))
        // The card that opens in a replaced card's place is under the pointer whether this press went or not
        askReplacedCardPressedAt = route == .lateAnswerToReplacedCard ? pressedAt : nil
        // One click gets strictly one delivery route: ask-answer.<id> or inbox.jsonl, never both
        // A reading card's second answer is a pause: the message says so, as the CLI tells a live waiter. After a
        // Playground press on this card, its last line reminds the agent to check the state first
        let playground = playgroundMark(for: cardID)
        let playgroundSince = playground.map { AskNotificationRule.clock($0) }
        let lateMessage = AskNotificationRule.lateAnswerMessage(question: askQuestion, label: label, secondAnswer: answer != "ok",
                                                                readingCard: askIsReadingCard, playgroundSince: route == .answer ? nil : playgroundSince)
        let sent: Bool
        switch route {
        case .answer:
            let line = AskNotificationRule.lateAnswerJournalLine(question: askQuestion, label: label,
                                                                route: .lateAnswer, replacedByAnotherCard: false)
            var out = AskAnswerOut(cardID: cardID, label: label, lateMessage: lateMessage, journalLine: line, playground: playground)
            sent = publishAnswer(answer, out: &out)
            if sent { askAnswersOut.append(out) }
        case .lateAnswer, .lateAnswerToReplacedCard:
            // Deliver the answer as a message, the same way the mirror's message box does, so the click
            // is never lost. Leave bridge/stop intact so the Bridge clears it only after accepting the message.
            // The mark the line uses up: put back when the Bridge gives the line up
            let usedMark = playgroundSince == nil ? nil : (try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8))
            let lineEnd = appendedLineEnd(inboxPath, ["text": lateMessage, "card": true])
            sent = lineEnd != nil
            // A card that was there held another id, or none: replaced, not withdrawn
            if let lineEnd {
                rememberSent(label, inboxText: lateMessage, inboxEnd: lineEnd, playgroundMark: usedMark, at: pressedAt)
                appendJournal(AskNotificationRule.lateAnswerJournalLine(question: askQuestion, label: label, route: route,
                                                                        replacedByAnotherCard: held != nil))
                // The reminder is used up once the line that carries it is written
                if playgroundSince != nil { try? FileManager.default.removeItem(atPath: askPlaygroundPath) }
            }
        }
        // Not written: the card stays as it was, its ask.json back in place, and the bar says the press did not go
        guard sent else {
            if let held, held.id == cardID { AskHandover.putBack(held, to: askPath) }
            noteNotSent(label)
            return
        }
        // The press, at the time it was made, once its answer is written (issue 80: 次へ → the next Note is measured from here)
        timingMark(.cardPress, .press(isFirstAnswer: answer == "ok", isReadingCard: askIsReadingCard), at: pressedAt)
        // While the card and what it was about are still on screen; not for a card dw replaced, whose
        // page may no longer be the one in front
        if AskNotificationRule.celebratesClear(firstAnswer: answer == "ok", route: route) { celebrateClear() }
        askOK.isBreathing = false
        // The card pressed goes with its answer; a card dw put in place of this one was put back above
        if let held, held.id == cardID { unlink(held.path) }
        askNotifier.cancel(askID: cardID)
        askPanel.orderOut(nil)
        askID = ""
        askIsReadingCard = false
        askIsForPage = false
        askAnchor = nil
        askPlaygroundSince = nil
        askParked = false
        askPinnedOpen = false
        askRevealed = false
        askArrivedAt = nil
        askOutOfSightSince = nil
        askNotifiedID = nil
        raiseAsk()
        setAskButton(shown: false)
        // Until the agent reacts, the bar shows that the press is on its way and when it arrived. Last,
        // because its refresh reads ask.json: a card dw put in place of this one shows at once. That refresh
        // also looks at the waiter once more, now that the answer is written ({@link HUD.followAskAnswer})
        notePending(label, route: route == .answer ? .answer : .message, at: pressedAt,
                    answerID: route == .answer ? cardID : nil)
    }

    /// Publish a complete answer for the waiter. Only an approval releases typing, just before
    /// the waiter can see it. Restore the Input box if the final rename fails.
    private func publishAnswer(_ answer: String, out: inout AskAnswerOut) -> Bool {
        let staged = "\(stateDir)/.ask-answer-\(out.claimID)"
        defer { unlink(staged) }
        guard out.stage(answer, at: staged) else { return false }
        guard answer == "ok", out.cardID.hasPrefix("act-") else { return rename(staged, out.path) == 0 }
        let responder = mirror.firstResponder
        let previous = draftClock
        guard mirror.makeFirstResponder(nil) else { return false }
        draftClock = DraftClock(leftAt: actingClock())
        updateTypingFlag()
        if !exists(typingPath), rename(staged, out.path) == 0 { return true }
        mirror.makeFirstResponder(responder)
        draftClock = previous
        updateTypingFlag()
        return false
    }

    /// Follow an answer written for a waiting `dw` until `dw` takes it, and take it back when no `dw`
    /// waits for that card any more.
    ///
    /// Why it exists: `answerAsk` looks at the waiter before it writes. A `dw` that ends in between (killed,
    /// or out of its wait because a message arrived) never takes the answer, and the press was lost (issue
    /// 71, point 1). `dw` removes `ask-waiter` first and looks for the answer last, so a file still there
    /// with no waiter is left for good. Both sides claim the file by rename. Only the winner sends it.
    /// Called first by every {@link HUD.refresh}.
    func followAskAnswer() {
        guard !askAnswersOut.isEmpty else { return }
        let answers = askAnswersOut
        askAnswersOut.removeAll(keepingCapacity: true)
        for var out in answers {
            let claimedPath = out.path + ".pending"
            if !out.claimed {
                switch AskNotificationRule.answerFollowUp(answerFileExists: exists(out.path), waiterAliveForCard: askWaiterAlive(for: out.cardID)) {
                case .waiting:
                    askAnswersOut.append(out)
                    continue
                case .taken:
                    continue
                case .takeBack:
                    // dw can still win its final poll between the waiter check and this rename.
                    guard rename(out.path, claimedPath) == 0 else {
                        if errno != ENOENT { askAnswersOut.append(out) }
                        continue
                    }
                    out.claimed = true
                }
            }
            // A new walkthrough clears the previous walkthrough's answer files.
            guard exists(claimedPath), out.walkthrough == AskAnswerOut.currentWalkthrough() else { continue }
            let ownsLine = latestPress?.belongsToAnswer(out.cardID) == true
            let sentAt = Date()
            // A later card may already have its own Playground mark.
            let mark = out.playground == nil ? nil : (try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8))
            let usedMark = mark.flatMap { AskNotificationRule.playgroundMark(contents: $0, cardID: out.cardID) == out.playground ? $0 : nil }
            if out.checkInbox {
                guard let sent = out.alreadySent() else {
                    askAnswersOut.append(out)
                    continue
                }
                if sent {
                    if usedMark != nil { unlink(askPlaygroundPath) }
                    unlink(claimedPath)
                    continue
                }
                out.checkInbox = false
            }
            let since = usedMark == nil ? nil : out.playground.map { AskNotificationRule.clock($0) }
            let text = AskNotificationRule.promptCarryingPlayground(out.lateMessage, since: since)
            guard let lineEnd = appendedLineEnd(inboxPath, ["text": text, "card": true, "claimID": out.claimID]) else {
                // A short write may already have published all but the newline.
                out.checkInbox = true
                askAnswersOut.append(out)
                // Announce the first failure only. Repeated refreshes leave the current status alone.
                if ownsLine && pendingInput?.notSent == false { noteNotSent(out.label, answerID: out.cardID) }
                continue
            }
            rememberSent(out.label, inboxText: text, inboxEnd: lineEnd, playgroundMark: usedMark, at: sentAt)
            appendJournal(out.journalLine)
            if usedMark != nil { try? FileManager.default.removeItem(atPath: askPlaygroundPath) }
            unlink(claimedPath)
            if ownsLine { notePending(out.label, route: .message, at: sentAt, byUser: false, answerID: out.cardID) }
        }
    }

    /// True while a `dw ask` / `dw wait-user` process polls for the answer to this card: `ask-waiter`
    /// names its pid and the card, and the pid lives ({@link AskNotificationRule.waiter}).
    ///
    /// @param cardID - The card whose waiter is asked for.
    func askWaiterAlive(for cardID: String) -> Bool {
        let text = (try? String(contentsOfFile: askWaiterPath, encoding: .utf8)) ?? ""
        guard let waiter = AskNotificationRule.waiter(contents: text), waiter.cardID == cardID else { return false }
        return kill(waiter.pid, 0) == 0
    }

    @objc func askOKTapped() { answerAsk("ok") }
    /// True right after a press on a card that this one replaced: a press now is the rest of that double click. Asked by
    /// {@link HUD.answerAsk} and by {@link HUD.updateEnterNext}, which shows no ⏎ meanwhile.
    func askIgnoresPress(at now: Date = Date()) -> Bool {
        AskNotificationRule.ignoresPress(at: now, afterPressOnReplacedCardAt: askReplacedCardPressedAt,
                                         doubleClickInterval: NSEvent.doubleClickInterval)
    }
    @objc func askNoTapped() { answerAsk("no") }
}
