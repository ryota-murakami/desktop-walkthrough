// A Side question on its way (issue 320): the HUD writes it into bridge/side-questions.jsonl, a copy of the conversation
// answers through bridge/side-answer.json, and the answer is written beside what it is about. Methods of the HUD class.
import AppKit
import ApplicationServices
import Carbon.HIToolbox

/// The question that was sent last, and what the HUD knows of its answer. Held by the HUD as {@link HUD.side}.
final class SideQuestions {
    struct Sent {
        let id: String
        let question: String
        let line: [String: Any]
        /// On the HUD's clock.
        let at: TimeInterval
        /// Where the dot waits, from the top left of the display.
        let point: CGPoint
        var answer: SideAnswer?
        /// When the Bridge last said something about it.
        var heardAt: TimeInterval?
        var hasWrittenAgain = false
        /// When it came to an end that a note tells of (handed over, failed).
        var endedAt: TimeInterval?
        var hasFirstWord = false, isLookedUp = false
        /// The user spoke it: a wish of it does not lift Stop (issue 323).
        var isSpoken = false
    }

    let field = QuestionField()
    let chord = ModifierChord()
    let hotKey = HotKey(id: 7, keyCode: kVK_ANSI_Slash, modifiers: controlKey | optionKey | cmdKey)
    var sent: Sent?
    /// `side-answer.json` as it was read last.
    var stamp: Date?
    /// When the Demonstration was renewed last while the field is open.
    var renewedAt: TimeInterval = 0
    /// The app in front, its window's title, the blocks of the page: what the copy is told. The acting check answers itself.
    var readWindow: (pid_t) -> String = { pid in
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.15)
        guard let window = axValue(app, kAXFocusedWindowAttribute), CFGetTypeID(window) == AXUIElementGetTypeID() else { return "" }
        return axValue(window as! AXUIElement, kAXTitleAttribute) as? String ?? ""
    }
}

extension HUD {
    /// Wire the field and its shortcut. Called once at launch.
    func startSideQuestions() {
        // What a HUD before this one left is no question of anybody's
        for path in [sideTypingPath, sideAnswerPath, sideSpokenPath] { try? FileManager.default.removeItem(atPath: path) }
        side.chord.onPress = { [weak self] in self?.toggleQuestionField() }
        side.hotKey.onPress = { [weak self] in self?.toggleQuestionField() }
        applyAskKey()
        side.field.area = { [weak self] in self?.annotations.area() ?? .zero }
        side.field.clock = { [weak self] in self?.actingClock() ?? 0 }
        side.field.onSend = { [weak self] question, point in self?.askAside(question, at: point) ?? false }
        side.field.onClose = { [weak self] in self?.cancelSideQuestion() }
        side.field.onKeyboard = { [weak self] takes in
            // An Enter that the HUD holds for a reading card would press 次へ out of the middle of the question
            if takes, let self { self.enterNext.take(false, now: self.actingClock()) }
        }
        // Its keys are no sign that the user went on in the app: the words out there are what the question is about
        annotations.isHeld = { [weak self] in self?.side.field.isOpen == true }
        annotations.onFirstWord = { [weak self] id in
            guard let self, self.side.sent?.id == id, self.side.sent?.hasFirstWord == false else { return }
            self.side.sent?.hasFirstWord = true
            timingMark(.sideText)
        }
    }

    /// Put the shortcut of the Question field to work (`side.askKey`), as {@link HUD.applySummonMirrorKey} does for its own.
    func applyAskKey() {
        let shortcut = Shortcut(packed: settings.value("side.askKey"))
        let chord = shortcut.flatMap { $0.isModifiersOnly ? $0 : nil }, key = shortcut.flatMap { $0.isModifiersOnly ? nil : $0 }
        side.chord.setKeys(chord?.modifiers ?? 0)
        side.chord.setEnabled(chord != nil)
        if let key { side.hotKey.setKeys(keyCode: key.keyCode, modifiers: key.modifiers) }
        side.hotKey.setEnabled(key != nil)
        // Keys the system refuses are not kept: the setting then says what is true, no shortcut
        if key != nil, !side.hotKey.isEnabled { settings.set("side.askKey", 0) }
    }

    /// Open the field at the pointer, or close it.
    func toggleQuestionField() {
        if side.field.isOpen {
            side.field.close(keepsText: true)
            cancelSideQuestion()
            return
        }
        guard !isRecordingShortcut else { return }
        if hudHidden { toggleHidden() }
        side.field.open(at: annotations.world.mouse())
    }

    /// The user takes back a question that is still being answered.
    private func cancelSideQuestion() {
        guard let sent = side.sent, sent.endedAt == nil else { return }
        _ = appendedLineEnd(sideQuestionsPath, ["at": Int(Date().timeIntervalSince1970 * 1000), "id": sent.id, "kind": "cancel"])
        side.sent = nil
        annotations.dismiss(sent.id)
    }

    /// Hand a question to the Bridge, with what the user sees.
    ///
    /// Called by the field's Return, and by Command+Return in the Mirror's Input box, which has no place of its own.
    ///
    /// @param point - Where the dot waits for the answer, from the top left of the display.
    @discardableResult
    func askAside(_ question: String, at point: CGPoint? = nil) -> Bool {
        let sentDate = Date(), id = "\(getpid())-\(Int(sentDate.timeIntervalSince1970 * 1000))", now = actingClock()
        let place = point ?? { let area = annotations.area(); return CGPoint(x: area.midX, y: area.minY + area.height * 5 / 6) }()
        // Of two questions the later one counts, however it was asked
        dropSpoken(alsoLetGo: true)
        annotations.wait(id: id, at: place, underStop: isStopOn())
        side.sent = SideQuestions.Sent(id: id, question: question, line: [:], at: now, point: place)
        timingMark(.sideSent, at: sentDate)
        sideLine(id: id, question: question, at: sentDate) { [weak self] line in
            guard let self, let waiting = self.side.sent, waiting.id == id, waiting.endedAt == nil else { return }
            self.side.sent = SideQuestions.Sent(id: id, question: question, line: line, at: now, point: place)
            if appendedLineEnd(sideQuestionsPath, line) == nil { self.endSideQuestion(.failed) }
        }
        return true
    }

    /// A question as the Bridge reads it, with what the user sees now.
    ///
    /// Called by {@link HUD.askAside} and for a spoken question (SpokenQuestion.swift).
    ///
    /// @param then - Gets the line on the main thread, once the app in front and the page have answered.
    func sideLine(id: String, question: String, at sentDate: Date, then: @escaping ([String: Any]) -> Void) {
        let front = NSWorkspace.shared.frontmostApplication, app = front?.processIdentifier == getpid() ? lastOtherApp : front
        let readWindow = side.readWindow, pid = app?.processIdentifier ?? 0, name = app?.localizedName ?? "none"
        // The app answers beside the main thread: a slow one must not hold the dot
        DispatchQueue.global(qos: .userInteractive).async { [weak self] in
            let title = pid == 0 ? "" : readWindow(pid)
            DispatchQueue.main.async {
                guard let self else { return }
                self.explainer.blocks { blocks in
                    let screen = self.screenWords(app: name, window: title, blocks: blocks)
                    then(["at": Int(sentDate.timeIntervalSince1970 * 1000), "id": id, "kind": "ask", "question": question, "screen": screen])
                }
            }
        }
    }

    /// What the copy is told of the screen ({@link QuestionFieldRule.screen}).
    private func screenWords(app: String, window: String, blocks: [QuestionFieldRule.Block]) -> String {
        var hud: [String] = []
        let page = explainer.isInSight ? explainer.shown : 0
        if page > 0 {
            let seen = QuestionFieldRule.inView(page: page, blocks: blocks)
            hud.append("Explainer page \(page) \"\(explainer.title(of: page))\"\(seen.isEmpty ? "" : " (in view: \(seen))")")
        }
        if notePopup.isOpenAndPlaced { hud.append("Note \"\(notePopup.title)\"") }
        if !askID.isEmpty { hud.append("\(askIsReadingCard ? "reading card" : "card") \"\(QuestionFieldRule.oneLine(askLabel.stringValue, 300))\"") }
        if !lastSentence.isEmpty { hud.append("bar \"\(QuestionFieldRule.oneLine(lastSentence, 200))\"") }
        return QuestionFieldRule.screen(app: app, window: window, hud: hud, page: page, blocks: page > 0 ? blocks : [],
                                        selection: page > 0 ? explainer.selection.selected : "")
    }

    /// Follow the question that was sent last. Called by the 0.03 s timer.
    func updateSideQuestion() {
        let now = actingClock()
        keepDemonstration(now)
        updateSpokenQuestion(now)
        guard var sent = side.sent else { return }
        // Stop takes the answer away with everything else (AnnotationStage.poll)
        guard annotations.isWaiting(for: sent.id) || sent.endedAt != nil else { side.sent = nil; return }
        if let endedAt = sent.endedAt {
            let stays = sent.answer?.state == .handed ? QuestionFieldRule.handedFor : QuestionFieldRule.failedFor
            if now - endedAt > stays { side.sent = nil; annotations.dismiss(sent.id) }
            return
        }
        let stamp = mtime(sideAnswerPath)
        if stamp != side.stamp, let data = FileManager.default.contents(atPath: sideAnswerPath) {
            // Half a file is read again at the next tick
            if let answer = try? JSONDecoder().decode(SideAnswer.self, from: data) {
                side.stamp = stamp
                if QuestionFieldRule.isNews(answer, question: sent.id, seen: sent.answer.map { ($0.attempt, $0.rev) }) {
                    sent.answer = answer
                    sent.heardAt = now
                    side.sent = sent
                    if take(answer) { return }
                }
            }
        }
        let waited = now - sent.at
        // Also when the page never said its blocks, so that no line went out
        if QuestionFieldRule.isGivenUp(sent.answer?.state, silentFor: now - (sent.heardAt ?? sent.at)) { return endSideQuestion(.failed) }
        // The Bridge finds the walkthrough only every 600 ms, and a line can be lost with the Bridge itself
        if sent.answer == nil, !sent.line.isEmpty, waited >= QuestionFieldRule.writesAgainAfter, !sent.hasWrittenAgain {
            side.sent?.hasWrittenAgain = true
            _ = appendedLineEnd(sideQuestionsPath, sent.line)
        }
        annotations.note(sent.id, QuestionFieldRule.note(for: sent.answer, waited: waited, keys: askKeys))
    }

    /// Take in what the Bridge wrote. True when the question is over.
    private func take(_ answer: SideAnswer) -> Bool {
        switch answer.state {
        case .received: return false
        case .writing, .looking:
            if answer.state == .looking, side.sent?.isLookedUp == false {
                side.sent?.isLookedUp = true
                timingMark(.sideLook)
            }
            annotations.answer(id: answer.id, attempt: answer.attempt, text: answer.text, isWhole: false)
            return false
        case .done:
            annotations.answer(id: answer.id, attempt: answer.attempt, text: answer.text, isWhole: true)
            let words = answer.text.components(separatedBy: "\n").first { !$0.hasPrefix("@") && !$0.isEmpty } ?? ""
            _ = appendJournal("❔ \(QuestionFieldRule.oneLine(side.sent?.question ?? "", 120)) → \(QuestionFieldRule.oneLine(words, 200))")
            side.sent = nil
            return true
        case .handed, .failed:
            // A Prompt lifts Stop, and a voice may not
            if answer.state == .handed, side.sent?.isSpoken == true, isStopOn() {
                annotations.dismiss(answer.id)
                side.sent = nil
                showVoiceNotice(VoiceRule.stopped)
                return true
            }
            endSideQuestion(answer.state)
            return true
        }
    }

    /// The question ended without an answer beside the screen: the main conversation has it now, or nobody could answer.
    private func endSideQuestion(_ state: SideAnswer.State) {
        guard let sent = side.sent else { return }
        side.sent?.endedAt = actingClock()
        if state == .handed {
            // As if it had been written in the Input box: its receipts, its Answer and its way back are those of a Prompt
            _ = submitPrompt(sent.question)
            annotations.note(sent.id, QuestionFieldRule.note(for: sent.answer, waited: 0, keys: askKeys))
        } else {
            if side.field.text.isEmpty { side.field.setText(sent.question) }
            annotations.fail(sent.id, QuestionFieldRule.failure(status: sent.answer?.status, keys: askKeys), at: sent.point)
        }
    }

    private var askKeys: String { Shortcut(packed: settings.value("side.askKey"))?.display ?? "" }

    /// While the field is open the Demonstration waits and does not end: nothing else renews it then, and 30 s without that end
    /// it on both sides.
    private func keepDemonstration(_ now: TimeInterval) {
        guard side.field.isOpen, now - side.renewedAt >= 1 else { return }
        side.renewedAt = now
        try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: demonstrationPath)
    }
}
