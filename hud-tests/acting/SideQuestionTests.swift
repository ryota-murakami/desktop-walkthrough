// The Question field and a Side answer (W420 to W431, W440 to W447, W464 and W465, issue 320): the real field and stage of the HUD, a clock of the check, and
// the Bridge's file written by the check in its place. The Bridge itself is tested in hooks/side.test.ts.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    private var side: SideQuestions { hud.side }
    private var field: QuestionField { hud.side.field }
    private var blocks: [AnnotationView] { views(AnnotationView.self, in: hud.annotations.panel.contentView).filter { !$0.isHidden && !$0.isLeaving } }
    private var words: [String] { blocks.map(\.written) }
    private var note: String? { views(AnnotationNote.self, in: hud.annotations.panel.contentView).last { !$0.isHidden }?.text }

    /// No window in front is read: how long a real app takes to answer is no part of what these cases ask. Gives the way back.
    func noWindow() -> () -> Void {
        let snapshot = hud.side.snapshot, before = (snapshot.read, snapshot.stamp)
        snapshot.read = { _, _ in nil }
        snapshot.stamp = { _ in nil }
        // One that is under way still reads the real one
        var isOver = false
        snapshot.refresh(NSRunningApplication.current) { _ in isOver = true }
        reach(within: 5) { isOver }
        return { (snapshot.read, snapshot.stamp) = before }
    }

    /// The lines of bridge/side-questions.jsonl.
    private func asked() -> [[String: Any]] {
        let text = (try? String(contentsOfFile: sideQuestionsPath, encoding: .utf8)) ?? ""
        return text.split(separator: "\n").compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] }
    }

    /// What the Bridge writes, by a rename as it does.
    private func bridgeWrites(_ id: String, attempt: Int = 1, rev: Int, _ state: String, _ text: String = "", looking: String? = nil, status: Int? = nil) {
        var answer: [String: Any] = ["v": 1, "id": id, "attempt": attempt, "rev": rev, "state": state, "text": text]
        answer["looking"] = looking
        answer["status"] = status
        try? JSONSerialization.data(withJSONObject: answer).write(to: URL(fileURLWithPath: sideAnswerPath), options: .atomic)
    }

    func phaseSideQuestion() {
        Session.stop(false)
        Session.endAct()
        Session.busy(false)
        clearNotes()
        try? FileManager.default.removeItem(atPath: dialogPath)
        try? FileManager.default.removeItem(atPath: sideQuestionsPath)
        hud.refresh()
        var now = 2000.0
        let clocks = (hud.actingClock, annotationClock, hud.annotations.world, side.readWindow), reader = noWindow()
        hud.actingClock = { now }
        annotationClock = { now }
        let pointer = CGPoint(x: 420, y: 360)
        hud.annotations.world.mouse = { pointer }
        hud.annotations.world.own = { _ in nil }
        hud.annotations.world.input = { (0, 0, 1) }
        side.readWindow = { _ in "retry.ts" }
        defer {
            field.close(keepsText: false)
            hud.annotations.clear(also: true)
            now += 5
            hud.annotations.step(now)
            (hud.actingClock, annotationClock, hud.annotations.world, side.readWindow) = clocks
            reader()
            try? FileManager.default.removeItem(atPath: dialogPath)
            Session.stop(false)
            Session.endAct()
            Session.busy(false)
            hud.refresh()
        }

        /// Let the clock run in frames of a sixtieth, with the HUD's fast timer at every one of them.
        func pass(_ seconds: Double, _ each: () -> Void = {}) {
            for _ in 0..<max(Int((seconds * 60).rounded()), 1) {
                now += 1.0 / 60
                hud.annotations.step(now)
                hud.updateSideQuestion()
                spin(0.001)
                each()
            }
        }
        /// Open the field, write a question and send it, as the user does. Gives the question's id.
        func ask(_ question: String) -> String {
            hud.toggleQuestionField()
            reach(within: 3) { self.field.hasKeyboard }
            field.setText(question)
            _ = field.press(.enter(shift: false, option: false), composing: false)
            let count = asked().count
            reach(within: 3) { pass(0.02); return self.asked().count > count || self.asked().last?["question"] as? String == question }
            return asked().last?["id"] as? String ?? "none"
        }
        func empty() {
            field.close(keepsText: false)
            hud.annotations.clear(also: true)
            side.sent = nil
            pass(1)
            spin(0.1)
        }

        // Value: protects=issue 320: a question is a quick thing, asked where the user looks; fails_when=the field opens
        //   elsewhere, the app in front loses its place, or the agent's keys may go into it;
        //   seam=the real field and lock; no_claim=the shortcut's own keys, and Japanese (the Mirror pointer check)
        report.test("W420", "the field opens at the pointer with the keyboard, and holds back what the agent does") { expect in
            let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
            // Act
            self.hud.toggleQuestionField()
            let hasKeyboard = reach(within: 3) { self.field.hasKeyboard }
            let height = NSScreen.main?.frame.maxY ?? 0, frame = self.field.panel.frame
            let corner = CGPoint(x: frame.minX, y: height - frame.maxY)
            let lock = InputLock()
            let isFree = lock.take()
            let typing = exists(sideTypingPath)
            self.hud.toggleQuestionField()
            let isFreeAfter = reach(within: 2) { lock.take() }
            lock.release()
            // Assert
            expect.equal(hasKeyboard, true, "the field has the keyboard")
            expect.equal(corner, CGPoint(x: 432, y: 372), "12 pt right of and under the pointer")
            expect.equal([typing, isFree], [true, false], "dw is told, and its lock is taken")
            expect.equal([exists(sideTypingPath), isFreeAfter, self.field.isOpen], [false, true, false], "after the shortcut again")
            expect.equal(NSWorkspace.shared.frontmostApplication?.processIdentifier, front, "the app in front")
            empty()
        }

        // Value: protects=the agent goes on when the user turns to something else with the field open, and what they wrote is not
        //   lost; fails_when=the open field holds every act of dw for 100 s, or a click takes back an answer on its way
        //   seam=another window of the HUD takes the keyboard; no_claim=a click into another app (P27)
        report.test("W440", "a click elsewhere closes the field, keeps its text and leaves the answer on its way alone") { expect in
            let id = ask("どの行？")
            hud.toggleQuestionField()
            reach(within: 3) { self.field.hasKeyboard }
            field.setText("書きかけ")
            let other = KeyablePanel(contentRect: NSRect(x: 0, y: 0, width: 80, height: 40), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            other.orderFront(nil)
            other.makeKey()
            reach(within: 3) { !self.field.isOpen }
            pass(0.2)
            expect.equal([field.isOpen, exists(sideTypingPath)], [false, false], "the field open, side-typing there")
            expect.equal(side.sent?.id ?? "none", id, "the question on its way")
            expect.equal(asked().filter { $0["kind"] as? String == "cancel" }.count, 0, "questions taken back")
            other.orderOut(nil)
            hud.toggleQuestionField()
            expect.equal(field.text, "書きかけ", "the text at the next opening")
            field.close(keepsText: false)
            hud.annotations.clear(also: true)
            side.sent = nil
            pass(0.2)
        }

        // Value: protects=no key of the agent lands in the question, and none of the question in the app; fails_when=the field
        //   takes the keyboard in the middle of an act; seam=the lock held by the check in dw's place
        report.test("W421", "while the agent acts the field waits for the end of that act, and says so") { expect in
            let act = InputLock()
            // A field that has just closed lets go of it a moment later
            expect.equal(reach(within: 2) { act.take() }, true, "the lock of the act")
            // Act
            self.hud.toggleQuestionField()
            spin(0.1)
            now += 0.3
            spin(0.1)
            let waits = (self.field.isOpen, self.field.hasKeyboard, self.field.waiting.isHidden)
            let letsClicksThrough = self.field.panel.ignoresMouseEvents
            act.release()
            let gets = reach(within: 2) { self.field.hasKeyboard }
            // Assert
            expect.equal([waits.0, waits.1, waits.2], [true, false, false], "open, without the keyboard, with the note")
            expect.equal(gets, true, "the keyboard once the act is over")
            expect.equal([letsClicksThrough, self.field.panel.ignoresMouseEvents], [true, false], "a click of the agent's goes through the field while it waits, and afterwards")
            expect.equal(self.field.waiting.isHidden, true, "the note is gone")
            empty()
        }

        // Value: protects=no key of the agent lands in a question when the lock cannot be had; fails_when=a file that cannot be opened
        //   counts as taken, and the field gets the keyboard beside an act; seam=a folder where the lock's file belongs
        report.test("W464", "without a lock file the field does not take the keyboard, and takes it once there is one") { expect in
            try? FileManager.default.removeItem(atPath: inputLockPath)
            try? FileManager.default.createDirectory(atPath: inputLockPath, withIntermediateDirectories: true)
            self.hud.toggleQuestionField()
            spin(0.1)
            now += 0.3
            spin(0.2)
            expect.equal([self.field.isOpen, self.field.panel.isKeyWindow, self.field.panel.ignoresMouseEvents], [true, false, true], "open, without the keyboard, and clicks go through")
            try? FileManager.default.removeItem(atPath: inputLockPath)
            expect.equal(reach(within: 2) { self.field.hasKeyboard }, true, "the keyboard once the lock can be had")
            empty()
        }

        // Value: protects=`dw timing` counts the wait for each Side question, also for one that is answered in one piece; fails_when=the
        //   mark needs a question that is still waited for, which an answer in one piece is not; seam=the timing folder
        report.test("W465", "the first word of an answer in one piece leaves its mark for dw timing") { expect in
            let folder = "\(stateDir)/timing", isThere = exists(folder)
            try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
            defer { if !isThere { try? FileManager.default.removeItem(atPath: folder) } }
            func marks(_ name: String) -> Int { ((try? String(contentsOfFile: "\(folder)/hud.tsv", encoding: .utf8)) ?? "").components(separatedBy: name).count - 1 }
            let before = (marks("side.sent"), marks("side.text"))
            let id = ask("合計は？")
            bridgeWrites(id, rev: 1, "done", "898 です")
            pass(0.6)
            expect.equal(words, ["898 です"], "the answer")
            expect.equal([marks("side.sent") - before.0, marks("side.text") - before.1], [1, 1], "marks of the question and of its first word")
            empty()
        }

        // Value: protects=the question reaches the Bridge with what the user sees, and never the inbox, for which a
        //   Demonstration began; fails_when=the text is lost, the inbox grows, or nothing shows that it was sent
        report.test("W422", "Return sends the question beside the inbox, and a dot waits where the field was") { expect in
            let inbox = (try? Data(contentsOf: URL(fileURLWithPath: inboxPath)))?.count ?? 0
            // Act
            let id = ask("なぜ400？")
            pass(0.3)
            let line = self.asked().last ?? [:]
            // Assert
            expect.equal(line["question"] as? String ?? "none", "なぜ400？", "the question")
            expect.equal(line["kind"] as? String ?? "none", "ask", "its kind")
            expect.isTrue((line["screen"] as? String ?? "").hasPrefix("On screen\nFront app: ") && (line["screen"] as? String ?? "").contains("window \"retry.ts\""),
                          found: "\(line["screen"] ?? "none")", expected: "the app in front and its window")
            expect.equal((try? Data(contentsOf: URL(fileURLWithPath: inboxPath)))?.count ?? 0, inbox, "the inbox")
            expect.equal([self.field.isOpen, exists(sideTypingPath), self.hud.annotations.isWaiting(for: id)], [false, false, true], "the field, the mark for dw, the dot")
            expect.equal(self.field.text, "", "the field for the next question")
            empty()
        }

        // Value: protects=the answer is read beside the screen as it is written, and kept in the Record; fails_when=it waits for
        //   the last word, or a journal line is missing
        report.test("W423", "an answer is written beside the dot while it arrives") { expect in
            let record = "\(stateDir)/side-record", journalFile = "\(record)/journal.md"
            let recordBefore = try? String(contentsOfFile: recordDirPath, encoding: .utf8)
            try? FileManager.default.createDirectory(atPath: record, withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: journalFile, contents: Data())
            try? record.write(toFile: recordDirPath, atomically: true, encoding: .utf8)
            defer {
                if let recordBefore { try? recordBefore.write(toFile: recordDirPath, atomically: true, encoding: .utf8) }
                else { try? FileManager.default.removeItem(atPath: recordDirPath) }
            }
            let id = ask("この印は？")
            bridgeWrites(id, rev: 1, "received")
            pass(0.4)
            bridgeWrites(id, rev: 2, "writing", "この緑の印は、読")
            pass(0.6)
            let part = self.words
            bridgeWrites(id, rev: 3, "done", "この緑の印は、読んだ印です")
            pass(0.6)
            // Assert
            expect.equal(part, ["この緑の印は、読"], "after the first piece")
            expect.equal(self.words, ["この緑の印は、読んだ印です"], "at the end")
            expect.isTrue(self.side.sent == nil, found: "a question", expected: "none on its way")
            let journal = (try? String(contentsOfFile: journalFile, encoding: .utf8)) ?? ""
            expect.isTrue(journal.contains("❔ この印は？ → この緑の印は、読んだ印です"), found: "\(journal.suffix(200))", expected: "question and answer in the journal")
            empty()
        }

        // Value: protects=a question does not cost the Demonstration that has just begun; fails_when=it ends while the
        //   user writes, on the HUD's side or on dw's; seam=the demonstration's file; no_claim=dw's own look at it (gate.spec.ts)
        report.test("W424", "a Demonstration goes on while the field is open for 35 s") { expect in
            Session.busy(true, turnId: "side")
            Session.act(turnId: "side")
            self.hud.refresh()
            let began = self.hud.demonstration != nil
            self.hud.toggleQuestionField()
            // Act: the user writes for 35 s. Each second the request stands as old as it may become, and must be renewed
            var oldest = 0.0, stays = true
            for _ in 1...35 {
                try? FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSinceNow: -29)], ofItemAtPath: demonstrationPath)
                now += 1
                self.hud.updateSideQuestion()
                oldest = max(oldest, -(mtime(demonstrationPath)?.timeIntervalSinceNow ?? -99))
                self.hud.refresh()
                stays = stays && self.hud.demonstration != nil
            }
            // Assert
            expect.equal([began, stays], [true, true], "the Demonstration before and while the field is open")
            expect.isTrue(oldest < 5, found: "\(oldest) s", expected: "renewed a moment ago, every second")
            Session.endAct()
            Session.busy(false)
            self.hud.refresh()
            empty()
        }

        // Value: protects=a question while a Dialog is read leaves the Dialog and its 次へ alone; fails_when=the Return that sends
        //   the question presses 次へ, or the Dialog is gone; seam=the real Dialog, the keys the HUD holds
        report.test("W425", "a question beside a Next dialog leaves the Dialog as it is and takes no Enter for it") { expect in
            settings.set("ask.enterNext", 1)
            defer { settings.set("ask.enterNext", 0) }
            let dialog: [String: Any] = ["id": "side-dialog", "text": "ここまでを読んでください", "ok": "次へ", "no": "", "icon": "📖", "buttons": [], "read": true]
            try? JSONSerialization.data(withJSONObject: dialog).write(to: URL(fileURLWithPath: dialogPath), options: .atomic)
            self.hud.refresh()
            self.hud.enterNext.take(true, now: now)
            // Act
            self.hud.toggleQuestionField()
            reach(within: 3) { self.field.hasKeyboard }
            self.hud.updateEnterNext()
            let held = self.hud.enterNext.hasKey
            self.field.close(keepsText: false)
            spin(0.1)
            let id = ask("この語は？")
            bridgeWrites(id, rev: 1, "done", "割引の前の合計です")
            pass(1)
            // Assert
            expect.equal([held, self.hud.dialog.id == "side-dialog", exists(dialogPath)], [false, true, true], "Enter while the field was open, the Dialog, its file")
            expect.equal(self.words, ["割引の前の合計です"], "the answer")
            try? FileManager.default.removeItem(atPath: dialogPath)
            self.hud.refresh()
            empty()
        }

        // Value: protects=only the last question is answered; fails_when=a late piece of the first is drawn; seam=late writes
        report.test("W426", "a second question takes the place of the first, whose late words are not drawn") { expect in
            let first = ask("一つ目")
            bridgeWrites(first, rev: 2, "writing", "一つ目の答え")
            pass(0.5)
            let second = ask("二つ目")
            bridgeWrites(first, rev: 9, "done", "一つ目の遅い答え")
            pass(0.5)
            let late = self.words
            bridgeWrites(second, rev: 1, "done", "二つ目の答え")
            pass(0.8)
            // Assert
            expect.isTrue(first != second, found: first, expected: "two ids")
            expect.equal(late.contains("一つ目の遅い答え"), false, "the late words of the first are drawn")
            expect.equal(self.words, ["二つ目の答え"], "what is out")
            empty()
        }

        // Value: protects=Stop stops this too; fails_when=words stay, or a later piece comes; and a user who asks while the agent
        //   stands still gets an answer; or the Bridge is not told which question was sent before Stop; seam=the switch's file
        report.test("W427", "Stop takes the answer away for good, and a question asked under Stop is answered") { expect in
            let id = ask("止める前の質問")
            bridgeWrites(id, rev: 2, "writing", "途中の答え")
            pass(0.5)
            // Act
            Session.stop(true)
            self.hud.refresh()
            self.hud.updateAnnotations()
            pass(0.2)
            bridgeWrites(id, rev: 3, "done", "途中の答えの続き")
            pass(0.5)
            let after = self.words
            let next = ask("止めたあとの質問")
            let marks = [id, next].map { id in self.asked().first { $0["id"] as? String == id && $0["kind"] as? String == "ask" }?["underStop"] as? Bool }
            self.hud.updateAnnotations()
            bridgeWrites(next, rev: 1, "done", "止まっています")
            pass(0.6)
            self.hud.updateAnnotations()
            // Assert
            expect.equal(after, [], "after Stop")
            expect.equal(marks, [false, true], "what the Bridge is told of Stop with each question")
            let underStop = self.words
            Session.stop(false)
            self.hud.refresh()
            self.hud.updateAnnotations()
            pass(0.1)
            Session.stop(true)
            self.hud.refresh()
            self.hud.updateAnnotations()
            pass(0.2)
            expect.equal(underStop, ["止まっています"], "the answer to a question asked under Stop")
            expect.equal(self.words, [], "after the next Stop")
            Session.stop(false)
            self.hud.refresh()
            empty()
        }

        // Value: protects=a failure is said and costs no text; fails_when=the dot waits for ever, or the user writes it again
        report.test("W428", "a failed question says its status, and its text is in the field again") { expect in
            let id = ask("なぜ緑？")
            bridgeWrites(id, rev: 2, "failed", status: 529)
            pass(0.3)
            let said = self.note
            pass(6.5)
            let later = self.note
            self.hud.toggleQuestionField()
            let text = self.field.text
            // Act: a Bridge that never answers
            self.field.close(keepsText: false)
            _ = ask("聞こえない質問")
            pass(1.7)
            let lines = self.asked().filter { $0["question"] as? String == "聞こえない質問" }.count
            pass(3.6)
            // Assert
            expect.equal(said ?? "none", "答えを取れませんでした（529）。もう一度質問してください", "beside the dot")
            expect.equal(later ?? "none", "none", "after six seconds")
            expect.equal(text, "なぜ緑？", "the field")
            expect.equal(lines, 2, "lines of a question that nobody took")
            expect.equal(self.asked().last?["kind"] as? String ?? "none", "cancel", "the last word to a Bridge that may come back")
            expect.equal(self.note ?? "none", "答えを取れませんでした。もう一度質問してください", "after 5 s without a receipt")
            empty()
        }

        // Value: protects=the user is told and gets the question back when the session dies while it answers; fails_when=the dot or
        //   half an answer stays on the screen for good; seam=the Bridge's file, which nobody writes any more
        report.test("W441", "an answer that stops coming is given up, and half of it leaves with it") { expect in
            let id = ask("途中で終わる質問")
            bridgeWrites(id, rev: 1, "received")
            pass(0.1)
            bridgeWrites(id, rev: 2, "writing", "答えの半分")
            pass(24)
            expect.equal(words, ["答えの半分"], "the words after 24 s")
            pass(2)
            expect.equal(field.text, "途中で終わる質問", "the question in the field")
            pass(8)
            expect.equal(words, [], "the words 8 s later")
            expect.isTrue(side.sent == nil, found: "a question on its way", expected: "none")
            field.setText("")
        }

        // Value: protects=a question about the Mirror, a Note or a Dialog is answered on the screen like every other; fails_when=no place
        //   is free of the HUD's surfaces near the dot, and the answer is dropped without a word; seam=a surface of the check's own
        report.test("W442", "an answer is written where the question was asked, also over a surface of the HUD") { expect in
            let surfaces = hud.annotations.surfaces
            hud.annotations.surfaces = { [CGRect(x: 0, y: 0, width: 1400, height: 1000)] }
            defer { hud.annotations.surfaces = surfaces }
            let id = ask("この行は？"), dot = side.sent?.point ?? .zero
            bridgeWrites(id, rev: 1, "writing", "いまの道具の")
            pass(0.6)
            let part = words, place = blocks.first?.block ?? .zero
            bridgeWrites(id, rev: 2, "done", "いまの道具の行です")
            pass(0.6)
            expect.equal(part, ["いまの道具の"], "after the first piece")
            expect.isTrue(place.contains(dot), found: "\(place)", expected: "a block round the dot at \(dot)")
            expect.equal(words, ["いまの道具の行です"], "at the end")
            empty()
        }

        // Value: protects=nobody takes half an answer for a whole one; fails_when=the request fails after the first words and nothing
        //   says so; seam=the Bridge's file
        report.test("W443", "a request that fails after the first words says so, and its words leave") { expect in
            let id = ask("途中で落ちる質問")
            bridgeWrites(id, rev: 1, "writing", "答えの半分")
            pass(0.6)
            let part = words
            bridgeWrites(id, rev: 2, "failed", "答えの半分", status: 529)
            pass(1)
            expect.equal(part, ["答えの半分"], "before it fails")
            expect.equal(words, [], "the words after it")
            expect.equal(note ?? "none", "答えを取れませんでした（529）。もう一度質問してください", "beside the dot")
            pass(7)
            expect.equal(note ?? "none", "none", "after its time")
            field.setText("")
            empty()
        }

        // Value: protects=the user reads the words while they ask about them; fails_when=the first letter of the next question wipes
        //   them, as a key in the app does; seam=the counts of the session's keys
        report.test("W444", "the words that a question is about stay while it is written") { expect in
            var keys: UInt32 = 0
            let input = hud.annotations.world.input
            hud.annotations.world.input = { (keys, 0, 1) }
            defer { hud.annotations.world.input = input }
            let id = ask("これは？")
            bridgeWrites(id, rev: 1, "done", "読んだ印です")
            pass(5)
            hud.toggleQuestionField()
            reach(within: 3) { self.field.hasKeyboard }
            pass(0.1)
            keys += 5
            pass(0.6)
            let whileWriting = words
            _ = field.press(.escape(isRepeat: false), composing: false)
            pass(0.2)
            keys += 1
            pass(0.6)
            expect.equal(whileWriting, ["読んだ印です"], "while the next question is written")
            expect.equal(words, [], "after a key in the app")
            empty()
        }

        // Value: protects=an answer in two parts can be read whole; fails_when=the second part is written over the first when neither
        //   place is found; seam=names that no app has
        report.test("W446", "two parts of an answer without their places stand side by side") { expect in
            let id = ask("どことどこ？")
            bridgeWrites(id, rev: 1, "done", "@\"ない所\"\n一つ目の説明です\n@\"ない所その二\"\n二つ目の説明です")
            reach(within: 8) { pass(0.05); return self.words.last == "二つ目の説明です" }
            let places = blocks.map(\.block)
            expect.equal(words, ["一つ目の説明です", "二つ目の説明です"], "both parts")
            expect.isTrue(places.count == 2 && !places[0].intersects(places[1]), found: "\(places)", expected: "two blocks apart")
            empty()
        }

        // Value: protects=a hidden HUD holds nobody back; fails_when=the field stays on the screen, or dw waits for a field that
        //   nobody sees; seam=the shortcut's function
        report.test("W445", "hiding the HUD closes the field and keeps its text") { expect in
            hud.toggleQuestionField()
            field.setText("あとで聞く")
            hud.toggleHidden()
            let hidden = (field.isOpen, exists(sideTypingPath))
            hud.toggleHidden()
            pass(0.2)
            expect.equal([hidden.0, hidden.1], [false, false], "the field open, side-typing there")
            expect.equal(field.text, "あとで聞く", "its text")
            field.setText("")
            empty()
        }

        // Value: protects=a wish is not lost behind a word that says it was handed over; fails_when=the inbox cannot be written, the note
        //   says メインに渡しました, and the text is gone; seam=an inbox that is a folder
        report.test("W447", "a wish that cannot be handed over has failed, and its text is in the field again") { expect in
            let inbox = try? Data(contentsOf: URL(fileURLWithPath: inboxPath))
            try? FileManager.default.removeItem(atPath: inboxPath)
            try? FileManager.default.createDirectory(atPath: inboxPath, withIntermediateDirectories: true)
            defer {
                try? FileManager.default.removeItem(atPath: inboxPath)
                if let inbox { try? inbox.write(to: URL(fileURLWithPath: inboxPath)) }
            }
            let id = ask("次は先にテストを見せて")
            bridgeWrites(id, rev: 1, "handed")
            pass(0.3)
            expect.equal(note?.hasPrefix("答えを取れませんでした") ?? false, true, "the note (\(note ?? "none"))")
            expect.equal(field.text, "次は先にテストを見せて", "the field")
            field.setText("")
            empty()
        }

        // Value: protects=a wish that changes the work reaches the main conversation as a Prompt does, with its receipts;
        //   fails_when=it is lost, or is sent though a copy answered
        report.test("W429", "a question that is a wish goes to the main conversation") { expect in
            let before = (try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? ""
            let id = ask("ページに書いて")
            bridgeWrites(id, rev: 2, "handed")
            pass(0.3)
            let said = self.note
            let added = ((try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? "").dropFirst(before.count)
            pass(2.5)
            // Assert
            expect.equal(said ?? "none", "メインに渡しました", "beside the dot")
            expect.equal(added.split(separator: "\n").count, 1, "lines added to the inbox")
            expect.isTrue(added.contains("ページに書いて"), found: String(added), expected: "the words of the question")
            expect.equal(self.hud.annotations.isEmpty, true, "the dot after two seconds")
            empty()
        }

        // Value: protects=a lookup says what it does, and an explanation that runs does not wait for it; fails_when=the screen
        //   stands still for ten seconds, or two texts are written at once
        report.test("W430", "during a lookup the script goes on, and its answer comes in its turn") { expect in
            let request: [String: Any] = ["v": 1, "id": "tour", "text": (0..<4).map { "@300,\(120 + $0 * 60),84,26\n\($0 + 1) つ目の場所です" }.joined(separator: "\n")]
            try? FileManager.default.createDirectory(atPath: annotateDir, withIntermediateDirectories: true)
            try? JSONSerialization.data(withJSONObject: request).write(to: URL(fileURLWithPath: "\(annotateDir)/1-tour.json"), options: .atomic)
            self.hud.updateAnnotations()
            pass(0.6)
            // Act
            let id = ask("何回再試行する？")
            bridgeWrites(id, attempt: 2, rev: 1, "looking", looking: "retry.ts")
            pass(0.5)
            let said = self.note, during = self.words
            pass(3.5)
            let on = self.words
            bridgeWrites(id, attempt: 2, rev: 2, "done", "5回です")
            pass(0.6)
            let answered = self.words.contains("5回です")
            pass(7)
            // Assert
            expect.equal(said ?? "none", "確認中：retry.ts", "beside the dot")
            expect.equal(during, ["1 つ目の場所です"], "while the user reads that")
            expect.isTrue(on.count > during.count, found: "\(on)", expected: "the script went on")
            expect.equal(answered, true, "the answer is written")
            let receipt = (try? JSONSerialization.jsonObject(with: FileManager.default.contents(atPath: "\(annotateShownDir)/tour.json") ?? Data())) as? [String: Any]
            expect.equal(receipt?["state"] as? String ?? "none", "done", "the script's receipt")
            empty()
        }

        // Value: protects=who writes in the Mirror can ask beside the work too; fails_when=Command and Return sends a Prompt, or
        //   leaves the text; seam=the box's own way for the key; no_claim=the key itself (the Mirror pointer check)
        report.test("W431", "Command and Return in the Input box asks beside the work") { expect in
            let inbox = (try? Data(contentsOf: URL(fileURLWithPath: inboxPath)))?.count ?? 0
            self.hud.inputBox.textView.insertText("この式は？", replacementRange: NSRange(location: 0, length: 0))
            // Act
            let took = self.hud.inputBox.sendAside()
            reach(within: 3) { pass(0.02); return self.asked().last?["question"] as? String == "この式は？" }
            // Assert
            expect.equal(took, true, "the key is taken")
            expect.equal(self.asked().last?["question"] as? String ?? "none", "この式は？", "the question")
            expect.equal((try? Data(contentsOf: URL(fileURLWithPath: inboxPath)))?.count ?? 0, inbox, "the inbox")
            expect.equal(self.hud.inputBox.text, "", "the box")
            empty()
        }
    }

    /// Play the answers of a real Claude into the field and the stage, each piece when it came, on the real clock.
    ///
    /// @param path - What scripts/side-live-check --pieces wrote.
    func playSideAnswers(_ path: String) {
        struct Piece: Decodable { let ms: Double, attempt: Int, state: String, text: String, looking: String? }
        struct Asked: Decodable { let state: String, question: String, pieces: [Piece] }
        guard let data = FileManager.default.contents(atPath: path), let all = try? JSONDecoder().decode([Asked].self, from: data), !all.isEmpty else {
            report.test("W432", "the answers to play can be read") { $0.equal(path, "a file of scripts/side-live-check --pieces", "the file") }
            return
        }
        Session.busy(false)
        try? FileManager.default.removeItem(atPath: dialogPath)
        hud.refresh()
        /// The blocks of the page as rectangles: a page of the check's own has no Markdown library, so it has no blocks to find.
        func placed(_ text: String) -> String {
            text.components(separatedBy: "\n").map { line in
                guard line.hasPrefix("@p2.b"), let block = Int(line.dropFirst(5)) else { return line }
                return "@900,\(120 + block * 110),320,60"
            }.joined(separator: "\n")
        }
        let states = all.map(\.state).reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
        // Value: protects=issue 320: the user reads the first character soon after Return, in every state; fails_when=the HUD adds
        //   more than a moment to what the model takes; seam=a real Claude's pieces played at their times;
        //   no_claim=a day when the model is slower
        for state in states {
            report.test("W\(432 + (states.firstIndex(of: state) ?? 0))", "from Return to the first character drawn, \(state)") { expect in
                // What the HUD itself takes of it: from the piece with the first word to that word's first character
                var waits: [Double] = [], added: [Double] = []
                for asked in all where asked.state == state {
                    self.hud.toggleQuestionField()
                    reach(within: 3) { self.field.hasKeyboard }
                    self.field.setText(asked.question)
                    let began = CFAbsoluteTimeGetCurrent()
                    _ = self.field.press(.enter(shift: false, option: false), composing: false)
                    guard let id = self.side.sent?.id else { continue }
                    var next = 0, first: Double?
                    while CFAbsoluteTimeGetCurrent() - began < 20, first == nil {
                        let passed = (CFAbsoluteTimeGetCurrent() - began) * 1000
                        while next < asked.pieces.count, asked.pieces[next].ms <= passed {
                            let piece = asked.pieces[next]
                            next += 1
                            self.bridgeWrites(id, attempt: piece.attempt, rev: next, piece.state, placed(piece.text), looking: piece.looking)
                        }
                        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.001))
                        let isSeen = self.words.contains { !$0.isEmpty } || self.note?.hasPrefix("確認中") == true || self.note == "メインに渡しました"
                        if isSeen { first = CFAbsoluteTimeGetCurrent() - began }
                    }
                    waits.append(first ?? 20)
                    let heard = asked.pieces.first { piece in
                        piece.state == "looking" || piece.state == "handed" || piece.text.split(separator: "\n").contains { !$0.hasPrefix("@") && !$0.hasPrefix(">") }
                    }
                    if let heard {
                        added.append((first ?? 20) - heard.ms / 1000)
                        if added.last! > 0.35 { print("  · \(String(format: "%.2f", added.last!)) s of the HUD's own: \(asked.question)") }
                    }
                    self.hud.annotations.clear(also: true)
                    self.side.sent = nil
                    reach(within: 2) { self.hud.annotations.isEmpty }
                }
                let sorted = waits.sorted(), median = sorted[sorted.count / 2], most = sorted[Int((Double(sorted.count) * 0.95).rounded(.up)) - 1]
                let said = String(format: "median %.2f s, 95 of 100 within %.2f s, worst %.2f s of %d", median, most, sorted.last ?? 0, sorted.count)
                print("  · \(state): \(said); the HUD's part \(added.sorted().map { String(format: "%.2f", $0) }.joined(separator: " "))")
                expect.isTrue(median <= 1.3 && most <= 2.5, found: said, expected: "a median of 1.3 s and 95 of 100 within 2.5 s at most")
            }
        }
    }
}
