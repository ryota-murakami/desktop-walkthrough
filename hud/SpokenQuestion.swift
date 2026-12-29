// A spoken Side question on its way (issue 323): its words stand grey where the Question field would and the Bridge is asked at
// once. When the user has said no more it is let go, and once the Bridge knows that it is a question, its answer comes as any
// Side answer does.
import AppKit
import Carbon.HIToolbox

/// The words of a question, grey while it may go on. They take no click and no key.
///
/// Why it exists: the user has to see what was understood before anything comes of it. Owned by {@link Listening}.
final class SpokenQuestionPanel {
    let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    let label = NSTextField(wrappingLabelWithString: "")
    static let padding = CGSize(width: 14, height: 11)

    init() {
        panel.level = .statusBar
        panel.collectionBehavior = stageCollectionBehavior
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.ignoresMouseEvents = true
        let root = NSView()
        root.wantsLayer = true
        root.layer?.cornerRadius = 12
        root.layer?.cornerCurve = .continuous
        root.layer?.backgroundColor = NSColor.textBackgroundColor.hudCG
        root.layer?.borderColor = NSColor.separatorColor.hudCG
        root.layer?.borderWidth = 1
        panel.contentView = root
        root.uiTerm = .spokenQuestion
        label.font = .systemFont(ofSize: 15)
        label.textColor = .secondaryLabelColor
        label.maximumNumberOfLines = QuestionFieldRule.mostLines
        label.lineBreakMode = .byTruncatingTail
        root.addSubview(label)
    }

    /// @param pointer - Where the user's pointer was as the question began, from the top left of the display.
    /// @param taken - The Annotations on the screen.
    /// @param mayGoOn - The user may say more: grey.
    func show(_ text: String, at pointer: CGPoint, in area: CGRect, clearOf taken: [CGRect], mayGoOn: Bool) {
        label.stringValue = "「\(text)」"
        label.textColor = mayGoOn ? .secondaryLabelColor : .labelColor
        let most = QuestionFieldRule.width - 2 * Self.padding.width
        let size = label.cell?.cellSize(forBounds: NSRect(x: 0, y: 0, width: most, height: 200)) ?? .zero
        label.frame = NSRect(x: Self.padding.width, y: Self.padding.height, width: min(most, size.width.rounded(.up)), height: size.height.rounded(.up))
        var place = QuestionFieldRule.frame(pointer: pointer, height: label.frame.height + 2 * Self.padding.height, area: area)
        place.size.width = label.frame.width + 2 * Self.padding.width
        place = VoiceRule.clear(place, of: taken, in: area)
        let top = NSScreen.main?.frame.maxY ?? 0
        panel.setFrame(NSRect(x: place.minX, y: top - place.maxY, width: place.width, height: place.height), display: true)
        panel.orderFrontRegardless()
    }

    func hide() { panel.orderOut(nil) }
}

/// What was there as the user began to speak: the words of a question can come after they went on.
struct SpokenBeginning {
    /// Where the pointer was.
    let point: CGPoint
    /// The Next dialog that was open.
    let dialog: String?
    /// The app in front, its window, and what was read of that app since.
    let app: String
    var stamp: WindowStamp?
    var lists: [ElementList] = []
    /// What the window from then showed: the user may go to another one before the words are there.
    var list: ElementList? { lists.last { $0.stamp.isSame(as: stamp) } }
}

/// A question on its way: said, asked of the Bridge, and not known yet to be one that gets an answer.
struct SpokenDraft {
    /// Its number in {@link VoiceTurn}.
    let turn: Int
    /// Its name between the HUD and the Bridge.
    let id: String
    let question: String
    /// Where the user's pointer was as they began to speak, from the top left of the display.
    let point: CGPoint
    /// Its line, once the screen was read; nil until then.
    var line: [String: Any]?
    /// Whether the Bridge has it in its file ({@link HUD.writeAsked}).
    var isWritten = false
    /// When the user had said no more, by the HUD's clock and by the wall's.
    var letGoAt: (clock: TimeInterval, date: Date)?
    /// When the Bridge said that it has it.
    var heardAt: TimeInterval?
    var hasWrittenAgain = false
}

extension HUD {
    /// The user begins to speak.
    ///
    /// @param utterance - The first one of the question. The words of the question before may still be on their way.
    func beginSpoken(_ utterance: Int) {
        listening.begun[utterance] = SpokenBeginning(point: annotations.world.mouse(), dialog: dialog.isNext && !dialog.id.isEmpty ? dialog.id : nil,
                                                     app: questionApp?.localizedName ?? "none")
        // Noises begin questions too, and are never asked
        listening.begun[utterance - 100] = nil
        if let app = questionApp {
            let stamp = side.snapshot.stamp
            DispatchQueue.global(qos: .userInteractive).async { [weak self] in
                let now = stamp(app)
                DispatchQueue.main.async { self?.listening.begun[utterance]?.stamp = now }
            }
        }
        // The list of the window in front is there by the time the sentence is. Nobody speaks one for longer
        let began = actingClock()
        prepareSideQuestion(while: { [weak self] in
            guard let self else { return false }
            return self.listening.draft == nil && !self.listening.voice.isOver(utterance) && self.actingClock() - began < 10
        }, isSpoken: true, onList: { [weak self] in self?.listening.begun[utterance]?.lists.append($0) })
    }

    /// Do what {@link VoiceTurn} says: ask a question, let it go, take it back.
    func followVoice(_ step: VoiceTurn.Step) {
        switch step {
        case .ask(let turn, let text): askSpoken(turn, text)
        case .commit(let turn):
            guard var draft = listening.draft, draft.turn == turn else { return }
            draft.letGoAt = (actingClock(), Date())
            listening.draft = nil
            listening.letGo.append(draft)
            if draft.isWritten { writeAboutSpoken(draft, "commit") }
            showSpoken()
        case .cancel(let turn):
            guard let draft = listening.draft, draft.turn == turn else { return }
            // The words stay: the user goes on, and the whole question stands in their place
            listening.draft = nil
            if draft.isWritten { writeAboutSpoken(draft, "cancel") }
        }
    }

    /// Ask the Bridge at once, beside what it answers now, and show the words where the question began.
    private func askSpoken(_ turn: Int, _ text: String) {
        let date = Date(), id = "\(getpid())-voice-\(turn)-\(Int(date.timeIntervalSince1970 * 1000))"
        let first = listening.voice.firstUtterance(of: turn) ?? 0, begun = listening.begun[first]
        // The questions are asked in their order. This one stays: more may be said, and it is asked again
        listening.begun = listening.begun.filter { $0.key >= first }
        listening.draft = SpokenDraft(turn: turn, id: id, question: text, point: begun?.point ?? annotations.world.mouse())
        showSpoken()
        // 次 presses the Dialog beside which it was said, or none
        let asked = begun?.dialog.flatMap { $0 == dialog.id ? $0 : nil }
        // Words that came late are about the window from then, and never about the one in front now
        sideLine(id: id, question: text, at: date, beside: listening.voice.isLate(turn) ? begun : nil) { [weak self] line in
            guard let self else { return }
            let spoken = line.merging(["isSpoken": true]) { $1 }.merging(asked.map { ["card": $0] } ?? [:]) { $1 }
            if self.listening.draft?.id == id {
                self.listening.draft?.line = spoken
            } else if let at = self.listening.letGo.firstIndex(where: { $0.id == id }) {
                self.listening.letGo[at].line = spoken
            } else {
                // The user went on, or took it back
                return
            }
            self.writeAsked()
        }
    }

    /// Write the questions whose screen was read, in the order in which they were asked: the Bridge takes the later line for the newer
    /// question, and one screen takes longer to read than another.
    private func writeAsked() {
        for at in listening.letGo.indices where !listening.letGo[at].isWritten {
            // One that could not be written is tried again at the next tick
            guard let line = listening.letGo[at].line, appendedLineEnd(sideQuestionsPath, line) != nil else { return }
            listening.letGo[at].isWritten = true
            writeAboutSpoken(listening.letGo[at], "commit")
        }
        guard let draft = listening.draft, !draft.isWritten, let line = draft.line, appendedLineEnd(sideQuestionsPath, line) != nil else { return }
        listening.draft?.isWritten = true
    }

    /// Show the words of the last question that has no answer yet: grey while it may go on, and then until the Bridge knows
    /// what they are. Words for somebody in the room must not take away the answer that the user reads.
    private func showSpoken() {
        listening.take(listening.escape, listening.draft != nil)
        guard let shown = listening.draft ?? listening.letGo.last else { return listening.words.hide() }
        listening.words.show(shown.question, at: shown.point, in: annotations.area(), clearOf: annotations.written, mayGoOn: shown.letGoAt == nil)
    }

    /// Follow the questions that were let go until each is known to be one. Called by {@link HUD.updateSideQuestion} before it
    /// reads the answer's file.
    func updateSpokenQuestion(_ now: TimeInterval) {
        // One that was given up, or could not be written, held those after it back
        writeAsked()
        guard !listening.letGo.isEmpty else { return }
        if let answer = news(SideAnswer.self, at: sideAnswerPath, since: &listening.answerStamp), let question = listening.letGo.first(where: { $0.id == answer.id }) {
            // A Prompt lifts Stop, and a voice may not
            if answer.state == .handed, isStopOn() {
                endSpoken(question.id)
                showVoiceNotice(VoiceRule.stopped)
            } else {
                placeSpoken(question)
            }
        }
        if let told = news(SpokenVerdicts.self, at: sideSpokenPath, since: &listening.verdictStamp) {
            for verdict in told.verdicts {
                guard let at = listening.letGo.firstIndex(where: { $0.id == verdict.id }) else { continue }
                switch verdict.state {
                case .received: listening.letGo[at].heardAt = now
                case .none: endSpoken(verdict.id)
                case .next:
                    endSpoken(verdict.id)
                    pressByVoice(dialog: verdict.dialog ?? "")
                }
            }
        }
        for question in listening.letGo {
            guard let letGoAt = question.letGoAt?.clock else { continue }
            if QuestionFieldRule.isGivenUp(question.heardAt == nil ? nil : .received, silentFor: now - (question.heardAt ?? letGoAt)) {
                // Nobody knows whether it was a question, so it takes nothing away: the bar says it, and its words wait in the field
                if side.field.text.isEmpty { side.field.setText(question.question) }
                // A Bridge that comes back must not answer it any more
                writeAboutSpoken(question, "cancel")
                endSpoken(question.id)
                showVoiceNotice(VoiceRule.unanswered)
                continue
            }
            // A line can be lost with the Bridge itself
            guard question.heardAt == nil, now - letGoAt >= QuestionFieldRule.writesAgainAfter, question.isWritten, !question.hasWrittenAgain, let line = question.line,
                  let at = listening.letGo.firstIndex(where: { $0.id == question.id }) else { continue }
            listening.letGo[at].hasWrittenAgain = true
            _ = appendedLineEnd(sideQuestionsPath, line)
            writeAboutSpoken(question, "commit")
        }
    }

    /// What a file of the Bridge says, when it was written since the last look.
    private func news<Value: Decodable>(_ type: Value.Type, at path: String, since stamp: inout Date?) -> Value? {
        let written = mtime(path)
        guard written != nil, written != stamp, let data = FileManager.default.contents(atPath: path),
              let value = try? JSONDecoder().decode(type, from: data) else { return nil }
        // Only now: one that could not be read is looked at again
        stamp = written
        return value
    }

    /// It is a question: it takes the place of the one before, and the dot waits where its words stood. Of two questions the
    /// later one counts, so those that were let go before it go too, as in the Bridge (`promoteSpoken`).
    private func placeSpoken(_ question: SpokenDraft) {
        guard let at = listening.letGo.firstIndex(where: { $0.id == question.id }), let letGoAt = question.letGoAt else { return }
        listening.letGo.removeSubrange(...at)
        showSpoken()
        annotations.wait(id: question.id, at: question.point, underStop: isStopOn())
        side.sent = SideQuestions.Sent(id: question.id, question: question.question, line: question.line ?? [:], at: letGoAt.clock, point: question.point, hasWrittenAgain: true, isSpoken: true)
        // What the Bridge wrote so far was looked at for the spoken ones alone
        side.stamp = nil
        side.awaited = question.id
        timingMark(.sideSent, at: letGoAt.date)
    }

    private func writeAboutSpoken(_ question: SpokenDraft, _ kind: String) {
        _ = appendedLineEnd(sideQuestionsPath, ["at": Int(Date().timeIntervalSince1970 * 1000), "id": question.id, "kind": kind])
    }

    private func endSpoken(_ id: String) {
        listening.letGo.removeAll { $0.id == id }
        showSpoken()
    }

    /// Nothing said so far is asked: esc while the words are grey, the mute, Stop, or a written question.
    ///
    /// @param alsoLetGo - Also what was let go and has no word of an answer yet (Stop, a written question).
    func dropSpoken(alsoLetGo: Bool = false) {
        listening.voice.drop()
        for question in [listening.draft].compactMap({ $0 }) + (alsoLetGo ? listening.letGo : []) where question.isWritten { writeAboutSpoken(question, "cancel") }
        listening.draft = nil
        if alsoLetGo { listening.letGo = [] }
        showSpoken()
    }

    /// `次` was spoken beside a Next dialog. The one button a voice can press: 続ける and 完了しました need a hand.
    ///
    /// @param asked - The id of the Dialog that was open as the word was spoken.
    func pressByVoice(dialog asked: String) {
        guard !asked.isEmpty, dialog.id == asked, dialog.isNext, dialog.okButton.attributedTitle.string == "次へ", dialogWaiterAlive(for: asked),
              !isStopOn(), !dialogIgnoresPress() else { return showVoiceNotice(VoiceRule.notPressed) }
        answerDialog("ok", byVoice: true)
    }
}
