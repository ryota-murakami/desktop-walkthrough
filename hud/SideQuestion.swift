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
        var isLookedUp = false
        /// The user spoke it: a wish of it does not lift Stop (issue 323).
        var isSpoken = false
    }

    let field = QuestionField()
    let chord = ModifierChord()
    let hotKey = HotKey(id: 7, keyCode: kVK_ANSI_Slash, modifiers: controlKey | optionKey | cmdKey)
    var sent: Sent?
    /// The elements of the window in front, and the lists that went with the last questions, each with its question's id: a
    /// spoken one may go out while the one before is still answered.
    let snapshot = ScreenSnapshot()
    private var lists: [(id: String, list: ElementList)] = []
    func keep(_ list: ElementList?, for id: String) {
        guard let list else { return }
        // Each spoken sentence brings one, and an answer that is looked up can take longer than some of them
        let answered = lists.filter { $0.id == sent?.id }
        lists = answered + lists.filter { $0.id != sent?.id }.suffix(3) + [(id, list)]
    }
    func list(of id: String) -> ElementList? { lists.last { $0.id == id }?.list }
    /// The question that is being written: the Bridge takes pictures for it while the list says too little.
    var draft: (id: String, window: Int?)?
    /// The question whose first word is still to be drawn: a short answer is whole before that.
    var awaited: String?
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
        side.field.onEnd = { [weak self] in self?.endDraft() }
        // Chrome and Electron say what is on their page only some seconds after somebody asked
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            guard let self, let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication, app.processIdentifier != getpid() else { return }
            self.side.snapshot.refresh(app)
        }
        side.field.onKeyboard = { [weak self] takes in
            // An Enter that the HUD holds for a Next dialog would press 次へ out of the middle of the question
            if takes, let self { self.enterNext.take(false, now: self.actingClock()) }
        }
        // Its keys are no sign that the user went on in the app: the words out there are what the question is about
        annotations.isHeld = { [weak self] in self?.side.field.isOpen == true }
        annotations.onFirstWord = { [weak self] id in
            guard let self, self.side.awaited == id else { return }
            self.side.awaited = nil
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
        prepareSideQuestion(while: { [weak self] in self?.side.field.isOpen == true })
    }

    /// The app that a question is about: the one in front, or the one before when the HUD itself is.
    var questionApp: NSRunningApplication? {
        let front = NSWorkspace.shared.frontmostApplication
        return front?.processIdentifier == getpid() ? lastOtherApp : front
    }

    /// Read the window in front while the user writes or speaks a question, so that its list is there when it goes out.
    ///
    /// Called as the Question field opens and as speech begins ({@link HUD.beginSpoken}).
    ///
    /// @param isNeeded - Asked before each read: whether they still do.
    /// @param isSpoken - The Bridge is asked for no picture meanwhile: the microphone hears more than questions. It takes one as the
    ///   question comes, and sends it only when the copy asks to see the window.
    /// @param onList - Gets each list.
    func prepareSideQuestion(while isNeeded: @escaping () -> Bool, isSpoken: Bool = false, onList: @escaping (ElementList) -> Void = { _ in }) {
        side.snapshot.keepFresh({ [weak self] in self?.questionApp }, while: isNeeded, { [weak self] list in
            // Also a read that ends after the question did: it began before
            onList(list)
            guard let self, isNeeded() else { return }
            guard list.needsPicture, !isSpoken, self.side.draft?.window != list.window.number else { return }
            // The Bridge takes a picture now and then until the question comes, or its end
            let id = self.side.draft?.id ?? "draft-\(getpid())-\(Int(Date().timeIntervalSince1970 * 1000))"
            self.side.draft = (id, list.window.number)
            _ = appendedLineEnd(sideQuestionsPath, ["at": Int(Date().timeIntervalSince1970 * 1000), "id": id, "kind": "prepare", "window": Self.told(list)])
        }, isOver: { [weak self] in self?.endDraft() })
    }

    /// The question was sent or given up: no more pictures.
    func endDraft() {
        guard let draft = side.draft else { return }
        side.draft = nil
        _ = appendedLineEnd(sideQuestionsPath, ["at": Int(Date().timeIntervalSince1970 * 1000), "id": draft.id, "kind": "end"])
    }

    /// A window as the Bridge is told of it.
    private static func told(_ list: ElementList) -> [String: Any] {
        let frame = list.stamp.frame
        return ["number": list.stamp.number, "title": list.stamp.title, "frame": [frame.minX, frame.minY, frame.width, frame.height].map { Double($0) }]
    }

    /// The user takes back a question that is still being answered.
    private func cancelSideQuestion() {
        guard let sent = side.sent, sent.endedAt == nil else { return }
        writeCancel(sent.id)
        side.sent = nil
        annotations.dismiss(sent.id)
    }

    private func writeCancel(_ id: String) {
        _ = appendedLineEnd(sideQuestionsPath, ["at": Int(Date().timeIntervalSince1970 * 1000), "id": id, "kind": "cancel"])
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
        side.awaited = id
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
    /// @param beginning - Of a question that was over before its words came: its window goes along, and no other one.
    /// @param then - Gets the line on the main thread, once the app in front and the page have answered.
    func sideLine(id: String, question: String, at sentDate: Date, beside beginning: SpokenBeginning? = nil, then told: @escaping ([String: Any]) -> Void) {
        // The Bridge reads the line up to a tenth of a second later: Stop may be pressed by then, and ends this question too
        let underStop = isStopOn()
        let app = questionApp, readWindow = side.readWindow, pid = app?.processIdentifier ?? 0, name = beginning?.app ?? app?.localizedName ?? "none"
        // The app answers beside the main thread: a slow one must not hold the dot
        let then: (ElementList?, String, Bool) -> Void = { [weak self] list, title, isShown in
            guard let self else { return }
            self.side.keep(list, for: id)
            self.explainer.blocks { blocks in
                let screen = self.screenWords(app: name, window: title, blocks: blocks)
                var line: [String: Any] = ["at": Int(sentDate.timeIntervalSince1970 * 1000), "id": id, "kind": "ask", "question": question, "screen": screen,
                                           "underStop": underStop,
                                           "elements": list?.words ?? ScreenElementsRule.words(elements: nil, isCut: false, menus: [])]
                if let list, list.needsPicture, isShown { line["window"] = Self.told(list) }
                told(line)
            }
        }
        if let beginning {
            let list = beginning.list, title = list?.stamp.title ?? ""
            guard let list, list.needsPicture, let app = NSRunningApplication(processIdentifier: list.window.pid) else { return then(list, title, false) }
            // The Bridge takes the picture now: the window may show another tab than the one the question is about
            let stamp = side.snapshot.stamp
            var isTold = false
            func tell(_ isShown: Bool) {
                guard !isTold else { return }
                isTold = true
                then(list, title, isShown)
            }
            // An app that does not answer must not hold the question
            DispatchQueue.main.asyncAfter(deadline: .now() + ScreenElementsRule.longestWait) { tell(false) }
            DispatchQueue.global(qos: .userInteractive).async {
                let isShown = list.stamp.isSame(as: stamp(app))
                DispatchQueue.main.async { tell(isShown) }
            }
            return
        }
        guard let app else { then(nil, "", true); return }
        side.snapshot.forQuestion(app) { list in
            if let list { then(list, list.stamp.title, true); return }
            DispatchQueue.global(qos: .userInteractive).async {
                let title = readWindow(pid)
                DispatchQueue.main.async { then(nil, title, true) }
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
        if notePanel.isOpenAndPlaced { hud.append("Note \"\(notePanel.title)\"") }
        if !dialog.id.isEmpty { hud.append("\(dialog.isNext ? "Next dialog" : "dialog") \"\(QuestionFieldRule.oneLine(dialog.label.stringValue, 300))\"") }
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
        if QuestionFieldRule.isGivenUp(sent.answer?.state, silentFor: now - (sent.heardAt ?? sent.at)) {
            // A Bridge that comes back must not answer it any more: the user has the question again and may send it anew
            writeCancel(sent.id)
            return endSideQuestion(.failed)
        }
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
            annotations.answer(id: answer.id, attempt: answer.attempt, text: answer.text, isWhole: false, window: side.list(of: answer.id)?.window.number, shot: answer.picture)
            return false
        case .done:
            annotations.answer(id: answer.id, attempt: answer.attempt, text: answer.text, isWhole: true, window: side.list(of: answer.id)?.window.number, shot: answer.picture)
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
        // As if it had been written in the Input box: its receipts, its Answer and its way back are those of a Prompt
        if state == .handed, submitPrompt(sent.question) {
            annotations.note(sent.id, QuestionFieldRule.note(for: sent.answer, waited: 0, keys: askKeys))
        } else {
            if side.field.text.isEmpty { side.field.setText(sent.question) }
            annotations.fail(sent.id, QuestionFieldRule.failure(status: sent.answer?.status, keys: askKeys), at: sent.point)
            // Also a hand-over that failed stays as long as every failure does
            side.sent?.answer = nil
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
