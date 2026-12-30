// A spoken Side question (W410 to W419, W450, W451, W478, W484 to W486 and W488, issue 323): from the words to the lines the Bridge reads, and from its answer to the
// screen, a Dialog or nothing. The Bridge's part is tested in hooks/side.test.ts, the words themselves in VoiceTests.swift.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    /// The lines of bridge/side-questions.jsonl.
    private var lines: [[String: Any]] {
        let text = (try? String(contentsOfFile: sideQuestionsPath, encoding: .utf8)) ?? ""
        return text.split(separator: "\n").compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] }
    }

    /// Each line as its kind and its words.
    private var said: [String] {
        lines.map { "\($0["kind"] as? String ?? "?")\(($0["question"] as? String).map { " \($0)" } ?? "")" }
    }

    /// What the Bridge writes about an answer (`side-answer.json`).
    private func bridgeAnswers(_ state: String, of id: String, text: String = "", rev: Int = 1) {
        write(["v": 1, "id": id, "attempt": 1, "rev": rev, "state": state, "text": text], to: sideAnswerPath)
    }

    /// What it writes about a spoken question that is none, or not known to be one (`side-spoken.json`).
    private func bridgeSays(_ state: String, of id: String, dialog: String? = nil) {
        var verdict: [String: Any] = ["id": id, "state": state]
        verdict["card"] = dialog
        write(["v": 1, "verdicts": [["id": "an earlier one", "state": "none"], verdict]], to: sideSpokenPath)
    }

    private func write(_ value: [String: Any], to path: String) {
        try? JSONSerialization.data(withJSONObject: value).write(to: URL(fileURLWithPath: path), options: .atomic)
        hud.updateSideQuestion()
    }

    /// The Annotations on the screen, as text.
    private var written: [String] {
        views(AnnotationView.self, in: hud.annotations.panel.contentView).filter { !$0.isHidden && !$0.isLeaving }.map(\.written)
    }

    private var inboxSize: Int { (try? FileManager.default.attributesOfItem(atPath: inboxPath)[.size] as? Int) ?? 0 }

    func phaseSpokenQuestion() {
        Session.stop(false)
        Session.endAct()
        Session.busy(false)
        for path in [dialogPath, dialogWaiterPath, sideQuestionsPath, sideAnswerPath, sideSpokenPath] { try? FileManager.default.removeItem(atPath: path) }
        hud.refresh()
        let world = hud.annotations.world, readWindow = hud.side.readWindow
        hud.annotations.world.mouse = { CGPoint(x: 420, y: 360) }
        hud.side.readWindow = { _ in "retry.ts" }
        let reader = noWindow()
        defer {
            hud.annotations.clear(also: true)
            hud.annotations.world = world
            hud.side.readWindow = readWindow
            reader()
            hud.side.sent = nil
            for path in [dialogPath, dialogWaiterPath] { try? FileManager.default.removeItem(atPath: path) }
            hud.refresh()
        }
        /// Speak with an ear for each of these texts, and give the microphone.
        func speaking(_ texts: String?...) -> HandSound {
            try? FileManager.default.removeItem(atPath: sideQuestionsPath)
            hud.side.sent = nil
            let sound = HandSound()
            _ = listen(sound, texts.map { HandEar($0) }, asks: true)
            reach { sound.isOpen }
            spin(0.05)
            return sound
        }
        /// Speak one sentence and let the second of quiet pass. Gives the id of the question that was let go.
        func ask(_ text: String, on sound: HandSound) -> String {
            let before = lines.count
            sound.say()
            reach { self.lines.count > before }
            sound.play(ms: 760, level: -62)
            return lines.last { $0["kind"] as? String == "ask" }?["id"] as? String ?? "none"
        }

        // Value: protects=issue 323: the user sees what was understood at once, grey and where the question began, the Bridge is
        //   asked at once, and a second later the question is let go; fails_when=the words come only with the answer, the
        //   Bridge takes a half sentence for the question, or the dot does not come; seam=words by hand, the Bridge's file;
        //   no_claim=how the words look (film)
        report.test("W410", "spoken words stand grey at the pointer, are asked at once and let go a second later") { expect in
            let sound = speaking("これどこで変えるの ？")
            defer { stopListening() }
            sound.say()
            expect.equal(reach { self.said == ["ask これどこで変えるの？"] }, true, "the first line (\(said))")
            let words = hud.listening.words, top = NSScreen.main?.frame.maxY ?? 0
            expect.equal([words.panel.isVisible, words.label.stringValue == "「これどこで変えるの？」"], [true, true], "the words on the screen (\(words.label.stringValue))")
            expect.equal(CGPoint(x: words.panel.frame.minX, y: top - words.panel.frame.maxY), CGPoint(x: 432, y: 372), "12 pt right of and under the pointer")
            expect.equal(lines.first?["isSpoken"] as? Bool, true, "marked as spoken")
            expect.equal((lines.first?["screen"] as? String)?.contains("retry.ts"), true, "with what the user sees")
            expect.equal(hud.side.sent == nil, true, "no answer is waited for yet")
            expect.equal(words.label.textColor, .secondaryLabelColor, "grey while it may go on")
            sound.play(ms: 760, level: -62)
            expect.equal(said, ["ask これどこで変えるの？", "commit"], "the lines after a second of quiet")
            expect.equal([words.panel.isVisible, words.label.textColor == .labelColor, hud.listening.holds(hud.listening.escape)], [true, true, false], "the words stand, no longer grey, and esc is the apps' own")
            let id = lines.first?["id"] as? String ?? "none"
            self.bridgeSays("received", of: id)
            expect.equal([words.panel.isVisible, hud.side.sent == nil], [true, true], "the Bridge has it and does not know what it is")
            self.bridgeAnswers("writing", of: id, text: "設定の")
            expect.equal([words.panel.isVisible, hud.side.sent?.id == id, hud.annotations.isWaiting(for: id)], [false, true, true], "a question: the dot takes the words' place")
            expect.equal(reach { self.written.joined().contains("設定の") }, true, "and the answer is written there (\(written))")
        }

        // Value: protects=issue 323: a sentence with a pause is one question on the screen and for the Bridge; fails_when=its
        //   first half is let go, or its words stay beside the whole; seam=words by hand; no_claim=what a half costs
        report.test("W411", "a sentence with a pause of 0.8 s is asked again as a whole, in the same place, and let go once") { expect in
            let sound = speaking("この関数は。", "どこから呼ばれているの ？")
            defer { stopListening() }
            sound.say()
            expect.equal(reach { self.said.count == 1 }, true, "the first half is asked")
            let place = hud.listening.words.panel.frame.minX
            hud.annotations.world.mouse = { CGPoint(x: 900, y: 500) }
            sound.play(ms: 500, level: -62)
            sound.play(ms: 600, level: -25)
            expect.equal(said, ["ask この関数は。", "cancel"], "speech goes on: the half is taken back")
            sound.play(ms: 300, level: -62)
            expect.equal(reach { self.said.count == 3 }, true, "the whole is asked")
            expect.equal(hud.listening.words.label.stringValue, "「この関数は、どこから呼ばれているの？」", "its words")
            expect.equal(hud.listening.words.panel.frame.minX, place, "where the first half stood, though the pointer moved")
            sound.play(ms: 760, level: -62)
            expect.equal(said, ["ask この関数は。", "cancel", "ask この関数は、どこから呼ばれているの？", "commit"], "all lines")
            hud.annotations.world.mouse = { CGPoint(x: 420, y: 360) }
        }

        // Value: protects=issue 323: esc takes a spoken question back while it is grey, and the key is the apps' own otherwise;
        //   fails_when=the user cannot stop a question that was heard wrong, or esc does nothing in any app while the HUD
        //   listens; seam=the hot key's action called; no_claim=the key itself
        report.test("W412", "esc takes the grey words back, and is held only while they stand there") { expect in
            let sound = speaking("これは何。", "次の文")
            defer { stopListening() }
            expect.equal(hud.listening.holds(hud.listening.escape), false, "nothing said: esc belongs to the apps")
            sound.say()
            expect.equal(reach { self.said.count == 1 }, true, "asked")
            expect.equal(hud.listening.holds(hud.listening.escape), true, "grey: esc is the HUD's")
            hud.listening.escape.onPress?()
            expect.equal([hud.listening.holds(hud.listening.escape), hud.listening.words.panel.isVisible], [false, false], "taken back")
            sound.play(ms: 2000, level: -62)
            expect.equal(said, ["ask これは何。", "cancel"], "never let go")
        }

        // Value: protects=issue 323: words that were for nobody here leave nothing on the screen or in the inbox, and take nothing
        //   away; fails_when=「なるほど」 takes away the answer that the user reads, or a phone call puts a note beside the pointer;
        //   seam=the Bridge's files; no_claim=the model's judgment (scripts/side-live-check --only spoken)
        report.test("W413", "words that were not meant for the walkthrough leave nothing, and the answer on the screen stays") { expect in
            let sound = speaking("これは何。", "なるほど。")
            defer { stopListening(); hud.annotations.clear(also: true) }
            let inbox = inboxSize
            let question = ask("これは何。", on: sound)
            bridgeAnswers("done", of: question, text: "合計です")
            expect.equal(reach { self.written.joined().contains("合計です") }, true, "an answer is on the screen")
            let id = ask("なるほど。", on: sound)
            expect.equal([question == id, hud.listening.words.panel.isVisible], [false, true], "the words are on the screen too")
            let top = NSScreen.main?.frame.maxY ?? 0, words = hud.listening.words.panel.frame
            let spoken = CGRect(x: words.minX, y: top - words.maxY, width: words.width, height: words.height)
            expect.equal([hud.annotations.written.count, hud.annotations.written.filter { $0.intersects(spoken) }.count], [1, 0], "and not on the answer")
            bridgeSays("none", of: id)
            expect.equal([hud.listening.words.panel.isVisible, hud.side.sent == nil, hud.annotations.isWaiting(for: id)], [false, true, false], "they go, and no dot comes")
            expect.equal(written.joined().contains("合計です"), true, "the answer stays (\(written))")
            expect.equal(inboxSize, inbox, "the inbox")
        }

        // Value: protects=issue 323: a question that was let go is waited for although the user talks on while the model is slow;
        //   fails_when=「えーと」 after a question takes the question away; seam=the Bridge's files; no_claim=the Bridge's part
        //   (hooks/side.test.ts)
        report.test("W450", "words after a question that has no answer yet do not take the question away") { expect in
            let sound = speaking("これは何。", "えーと。")
            defer { stopListening(); hud.annotations.clear(also: true) }
            let question = ask("これは何。", on: sound), id = ask("えーと。", on: sound)
            let words = hud.listening.words
            expect.equal(words.label.stringValue, "「えーと。」", "the last words are shown")
            bridgeSays("none", of: id)
            expect.equal([words.panel.isVisible, words.label.stringValue == "「これは何。」"], [true, true], "the question is waited for (\(words.label.stringValue))")
            bridgeAnswers("done", of: question, text: "合計です")
            expect.equal(reach { self.written.joined().contains("合計です") }, true, "its answer comes (\(written))")
            expect.equal(words.panel.isVisible, false, "in place of its words")
        }

        // Value: protects=issue 323: a spoken question that reaches nobody is asked once more, and then says that it failed;
        //   fails_when=the words stand on the screen for ever, are asked again and again, or are answered by a Bridge that comes back
        //   after they were given up; seam=a clock of the check and no Bridge; no_claim=why a Bridge does not answer
        report.test("W451", "a question without a Bridge is written once more after 1.5 s, and has failed after 5 s") { expect in
            let sound = speaking("これは何。")
            let clock = hud.actingClock
            var ahead = 0.0
            hud.actingClock = { clock() + ahead }
            defer { hud.actingClock = clock; stopListening(); hud.annotations.clear(also: true); hud.side.sent = nil; hud.side.field.setText("") }
            _ = ask("これは何。", on: sound)
            ahead = 1.6
            hud.updateSideQuestion()
            ahead = 3
            hud.updateSideQuestion()
            expect.equal(said, ["ask これは何。", "commit", "ask これは何。", "commit"], "written once more")
            expect.equal(Set(lines.compactMap { $0["id"] as? String }).count, 1, "with the same id")
            ahead = 5.1
            hud.updateSideQuestion()
            expect.equal([hud.listening.words.panel.isVisible, hud.side.sent == nil], [false, true], "its words go, and it takes no answer's place")
            expect.equal(hud.listening.notice?.text, "Spoken question の答えを取れませんでした", "the bar says it")
            expect.equal(hud.side.field.text, "これは何。", "and its words are in the Question field")
            expect.equal(said.last ?? "none", "cancel", "the last word to a Bridge that may come back")
        }

        // Value: protects=issue 323: a wish by voice does not lift Stop, which only the user's hand does; fails_when=a word said in
        //   the room starts the work again that the user stopped; seam=the Bridge's file and Stop's; no_claim=what the Bridge
        //   does with a Prompt during Stop
        report.test("W414", "during Stop a spoken wish is not handed over, and the bar says where to go on") { expect in
            let sound = speaking("続きをやって。")
            defer { stopListening(); Session.stop(false) }
            Session.stop(true)
            hud.refresh()
            expect.equal(sound.isOpen, true, "it goes on listening")
            let inbox = inboxSize
            let id = ask("続きをやって。", on: sound)
            bridgeAnswers("handed", of: id)
            expect.equal([inboxSize == inbox, isStopOn(), hud.side.sent == nil], [true, true, true], "nothing in the inbox, Stop is on, the question is over")
            expect.equal(hud.listening.words.panel.isVisible, false, "the words are gone")
            expect.equal(hud.listening.notice?.text, "停止中です。再開は Mirror の Input box から", "what the bar says")
        }

        /// A Next dialog with a `dw` that waits for it, or with none.
        func nextDialog(_ id: String, ok: String = "次へ", waits: Bool = true, isRead: Bool = true) {
            try? #"{"id":"\#(id)","read":\#(isRead),"text":"読んでください","ok":"\#(ok)","no":"","buttons":["読んでいます"]}"#.write(toFile: dialogPath, atomically: true, encoding: .utf8)
            if waits { try? "\(getpid()) \(id)".write(toFile: dialogWaiterPath, atomically: true, encoding: .utf8) } else { try? FileManager.default.removeItem(atPath: dialogWaiterPath) }
            try? FileManager.default.removeItem(atPath: dialogAnswerPath(for: id))
            hud.refresh()
            reach { self.hud.dialog.id == id }
        }

        // Value: protects=issue 323: a voice presses 次へ on the Dialog that was open as it spoke, and nothing else: not a Dialog that
        //   came since, not another button, not during Stop, and never as a message; fails_when=a word in the room answers a
        //   question or skips a page the user has not seen; seam=the Dialog's files, the Bridge's file; no_claim=the
        //   prepared step behind it (the dw tests)
        report.test("W415", "次 by voice presses that very Next dialog, and no other Dialog, label or stopped one") { expect in
            defer { stopListening(); Session.stop(false) }
            // The Dialog that was open
            nextDialog("read-1")
            var sound = speaking("次。")
            var id = ask("次。", on: sound)
            expect.equal(lines.first?["card"] as? String, "read-1", "the question names the Dialog")
            let inbox = inboxSize
            bridgeSays("next", of: id, dialog: "read-1")
            expect.equal(try? String(contentsOfFile: dialogAnswerPath(for: "read-1"), encoding: .utf8).contains("ok"), true, "its answer")
            stopListening()
            // Another Dialog came, the Dialog is no longer waited for, its button has another name, it is no Next dialog, Stop is on
            for (what, dialog, ok, waits, isRead, stopped) in [("another Dialog", "read-3", "次へ", true, true, false), ("nobody waits", "read-2", "次へ", false, true, false),
                                                             ("another label", "read-2", "完了しました", true, true, false), ("a question's Dialog", "ask-2", "次へ", true, false, false),
                                                             ("Stop", "read-2", "次へ", true, true, true)] {
                try? FileManager.default.removeItem(atPath: dialogPath)
                hud.refresh()
                let spokenBeside = isRead ? "read-2" : dialog
                nextDialog(spokenBeside)
                sound = speaking("次。")
                id = ask("次。", on: sound)
                nextDialog(dialog, ok: ok, waits: waits, isRead: isRead)
                Session.stop(stopped)
                hud.listening.notice = nil
                bridgeSays("next", of: id, dialog: spokenBeside)
                expect.equal(exists(dialogAnswerPath(for: dialog)), false, "\(what): no answer")
                expect.equal(hud.listening.notice?.text, "次へを押せませんでした", "\(what): the bar")
                Session.stop(false)
                stopListening()
            }
            expect.equal(inboxSize, inbox, "nothing went into the inbox")
            // The Dialog came while the word was being written down
            nextDialog("read-6")
            sound = speaking("次。")
            sound.play(ms: 600, level: -25)
            nextDialog("read-7")
            sound.play(ms: 300, level: -62)
            expect.equal(reach { !self.lines.isEmpty }, true, "asked")
            expect.equal(lines.first?["card"] == nil, true, "the word was said beside another Dialog, so it names none")
        }

        // Value: protects=issue 323: a word that is written down late belongs to the Dialog and the place where it was said;
        //   fails_when=the user turned to the next Dialog and spoke again meanwhile, and 次 presses that Dialog unseen, or its words
        //   stand where the pointer is now, or what another window shows goes out with them; seam=an ear whose words are late, and
        //   windows made up; no_claim=how late Apple's words come
        report.test("W478", "words that come late name neither the next Dialog nor the next place, and carry the window they were said over") { expect in
            let snapshot = hud.side.snapshot, before = (snapshot.read, snapshot.stamp), lock = NSLock()
            var shown = "first.ts", isUnderWay = false
            func stamp() -> WindowStamp { WindowStamp(number: 7, title: lock.withLock { shown }, frame: CGRect(x: 100, y: 60, width: 1200, height: 800)) }
            snapshot.stamp = { _ in stamp() }
            snapshot.read = { app, _ in
                var now = stamp()
                if lock.withLock({ defer { isUnderWay = false }; return isUnderWay }) { now.title = "before.ts" }
                let window = ScreenTargets.Window(number: now.number, pid: app.processIdentifier, frame: now.frame, title: now.title)
                return ElementList(window: window, app: "com.example.editor", stamp: now, elements: [ListedElement(role: "button", name: "in \(now.title)", frame: CGRect(x: 200, y: 200, width: 60, height: 20))], behind: [], isCut: false)
            }
            defer { (snapshot.read, snapshot.stamp) = before }
            nextDialog("read-8")
            try? FileManager.default.removeItem(atPath: sideQuestionsPath)
            hud.side.sent = nil
            let sound = HandSound(), slow = HandEar("次。")
            slow.isSlow = true
            _ = listen(sound, [slow, HandEar("これは何。"), HandEar(nil)], asks: true)
            hud.listening.voice.answerLimit = 5
            defer { hud.annotations.world.mouse = { CGPoint(x: 420, y: 360) }; stopListening() }
            expect.equal(reach { sound.isOpen }, true, "it listens")
            spin(0.05)
            // Act: said beside one Dialog, and the next question beside another one, a second of quiet later. The first read still
            // finds the tab from before
            lock.withLock { isUnderWay = true }
            sound.say()
            expect.equal(reach { self.hud.listening.begun[1]?.list != nil }, true, "the window is read while the user speaks")
            // The user turns to another tab within the second of quiet, and it is read again
            lock.withLock { shown = "second.ts" }
            spin(0.8)
            sound.play(ms: 760, level: -62)
            nextDialog("read-9")
            hud.annotations.world.mouse = { CGPoint(x: 900, y: 500) }
            // The next ear is ready long before the next question
            spin(0.05)
            sound.say()
            spin(0.1)
            let early = said
            slow.isSlow = false
            expect.equal(reach { self.said.count == 3 }, true, "both are asked (\(said))")
            // Assert
            expect.equal(early, [], "nothing before the first words are there")
            expect.equal(said, ["ask 次。", "commit", "ask これは何。"], "each by itself, in their order")
            let asked = lines.filter { $0["kind"] as? String == "ask" }.map { $0["card"] as? String ?? "none" }
            expect.equal(asked, ["none", "read-9"], "the Dialogs they name")
            let windows = lines.filter { $0["kind"] as? String == "ask" }.map { line in ["before.ts", "first.ts", "second.ts"].filter { (line["elements"] as? String)?.contains("in \($0)") == true }.joined(separator: "+") }
            expect.equal(windows, ["first.ts", "second.ts"], "the windows whose lists go along")
            expect.equal(lines.filter { $0["kind"] as? String == "ask" }.map { $0["window"] != nil }, [false, true], "whose picture the Bridge may take: the first window shows another tab now")
            expect.equal([hud.listening.letGo.first?.point, hud.listening.draft?.point], [CGPoint(x: 420, y: 360), CGPoint(x: 900, y: 500)], "where each began")
        }

        // Value: protects=issue 323: a question over a terminal asked with the keys held can still be answered from its picture; fails_when=its
        //   words, which always come after the keys were let go, count as too late for one; seam=a window made up
        report.test("W484", "a question asked with the keys held brings the picture of its window along while that shows the same") { expect in
            let snapshot = hud.side.snapshot, before = (snapshot.read, snapshot.stamp)
            let stamp = WindowStamp(number: 7, title: "zsh", frame: CGRect(x: 100, y: 60, width: 1200, height: 800))
            snapshot.stamp = { _ in stamp }
            snapshot.read = { app, _ in
                ElementList(window: ScreenTargets.Window(number: 7, pid: app.processIdentifier, frame: stamp.frame, title: "zsh"), app: "com.example.terminal", stamp: stamp, elements: [], behind: [], isCut: false)
            }
            defer { (snapshot.read, snapshot.stamp) = before }
            try? FileManager.default.removeItem(atPath: sideQuestionsPath)
            hud.side.sent = nil
            let sound = HandSound()
            _ = listen(sound, [HandEar("どのテストが落ちた？"), HandEar(nil), HandEar(nil)], mode: .whileHeld, asks: true)
            defer { stopListening() }
            // Act
            hud.holdToSpeak(true)
            expect.equal(reach { sound.isOpen }, true, "it listens")
            spin(0.05)
            sound.play(ms: 400, level: -62)
            sound.play(ms: 700, level: -25)
            expect.equal(reach { self.hud.listening.begun.values.contains { $0.list != nil } }, true, "the window is read while the user speaks")
            hud.holdToSpeak(false)
            // Assert
            expect.equal(reach { self.said.count == 2 }, true, "asked (\(said))")
            expect.equal(said, ["ask どのテストが落ちた？", "commit"], "the lines")
            expect.equal((lines.first?["window"] as? [String: Any])?["number"] as? Int, 7, "the window to take")
        }

        // Value: protects=issue 323: a short question with the keys held still says what is on the screen; fails_when=the window is slow to
        //   read, the keys are let go before, and what comes then is thrown away; seam=a read that hangs until after the keys
        report.test("W488", "a read of the window that ends after the keys were let go still goes along") { expect in
            let snapshot = hud.side.snapshot, before = (snapshot.read, snapshot.stamp), hangs = DispatchSemaphore(value: 0)
            let stamp = WindowStamp(number: 7, title: "zsh", frame: CGRect(x: 100, y: 60, width: 1200, height: 800))
            snapshot.stamp = { _ in stamp }
            snapshot.read = { app, _ in
                hangs.wait()
                return ElementList(window: ScreenTargets.Window(number: 7, pid: app.processIdentifier, frame: stamp.frame, title: "zsh"), app: "com.example.terminal", stamp: stamp, elements: [], behind: [], isCut: false)
            }
            defer { for _ in 0..<20 { hangs.signal() }; (snapshot.read, snapshot.stamp) = before }
            try? FileManager.default.removeItem(atPath: sideQuestionsPath)
            hud.side.sent = nil
            let sound = HandSound(), slow = HandEar("これは何。")
            slow.isSlow = true
            _ = listen(sound, [slow, HandEar(nil), HandEar(nil)], mode: .whileHeld, asks: true)
            hud.listening.voice.answerLimit = 5
            defer { stopListening() }
            hud.holdToSpeak(true)
            expect.equal(reach { sound.isOpen }, true, "it listens")
            spin(0.05)
            sound.play(ms: 400, level: -62)
            sound.play(ms: 500, level: -25)
            spin(0.05)
            hud.holdToSpeak(false)
            // Act: the read ends, and then the words come
            for _ in 0..<20 { hangs.signal() }
            spin(0.2)
            slow.isSlow = false
            // Assert
            expect.equal(reach { self.said.count == 2 }, true, "asked (\(said))")
            expect.equal((lines.first?["window"] as? [String: Any])?["number"] as? Int, 7, "the window to take")
        }

        // Value: protects=issue 323: of two questions the later one is answered; fails_when=the screen of the first takes longer to read, its
        //   line comes second, and the Bridge takes it for the newer one; seam=a look at a window that hangs
        report.test("W485", "two late questions are written in their order also when the screen of the first takes longer") { expect in
            let snapshot = hud.side.snapshot, before = (snapshot.read, snapshot.stamp), lock = NSLock(), hangs = DispatchSemaphore(value: 0)
            var count = 1, isHeld = false
            let stamp = WindowStamp(number: 7, title: "zsh", frame: CGRect(x: 100, y: 60, width: 1200, height: 800))
            snapshot.stamp = { _ in
                if lock.withLock({ isHeld }) { hangs.wait() }
                return stamp
            }
            snapshot.read = { app, _ in
                let elements = (1...lock.withLock { count }).map { ListedElement(role: "button", name: "b\($0)", frame: CGRect(x: 30 * CGFloat($0), y: 100, width: 24, height: 20)) }
                return ElementList(window: ScreenTargets.Window(number: 7, pid: app.processIdentifier, frame: stamp.frame, title: "zsh"), app: "com.example.editor", stamp: stamp, elements: elements, behind: [], isCut: false)
            }
            defer { (snapshot.read, snapshot.stamp) = before }
            try? FileManager.default.removeItem(atPath: sideQuestionsPath)
            hud.side.sent = nil
            let sound = HandSound(), slow = HandEar("これは何。")
            slow.isSlow = true
            _ = listen(sound, [slow, HandEar("それは何。"), HandEar(nil)], asks: true)
            hud.listening.voice.answerLimit = 5
            defer { stopListening() }
            expect.equal(reach { sound.isOpen }, true, "it listens")
            spin(0.05)
            // The first over a window with one element, which gets a picture, and the second over one with twenty, which gets none
            sound.say()
            expect.equal(reach { self.hud.listening.begun[1]?.list != nil }, true, "the first window is read")
            sound.play(ms: 760, level: -62)
            lock.withLock { count = 20 }
            spin(0.05)
            sound.say()
            expect.equal(reach { self.hud.listening.begun[2]?.list != nil }, true, "the second window is read")
            sound.play(ms: 760, level: -62)
            // Act
            lock.withLock { isHeld = true }
            slow.isSlow = false
            let both = reach { self.said.count == 4 }
            lock.withLock { isHeld = false }
            for _ in 0..<8 { hangs.signal() }
            // Assert
            expect.equal(both, true, "both are asked, also when the app never answers (\(said))")
            expect.equal(said, ["ask これは何。", "commit", "ask それは何。", "commit"], "in their order")
        }

        // Value: protects=issue 323: a question is not lost with a line that could not be written; fails_when=it counts as asked, the Bridge
        //   hears only of its end, and a later one goes before it; seam=a folder in the place of the file
        report.test("W486", "a question whose line could not be written is written at the next look") { expect in
            let sound = speaking("これは何。")
            defer { try? FileManager.default.removeItem(atPath: sideQuestionsPath); stopListening() }
            try? FileManager.default.createDirectory(atPath: sideQuestionsPath, withIntermediateDirectories: true)
            sound.say()
            expect.equal(reach { self.hud.listening.draft?.line != nil }, true, "the screen was read")
            sound.play(ms: 760, level: -62)
            // Act
            try? FileManager.default.removeItem(atPath: sideQuestionsPath)
            hud.updateSideQuestion()
            // Assert
            expect.equal(said, ["ask これは何。", "commit"], "the lines")
        }

        // Value: protects=issue 323: a press by voice that no `dw` took is taken back and said, where a press by hand becomes a
        //   message; fails_when=a word in the room is told to the agent as the user's answer; seam=a waiter that ends before
        //   it looks; no_claim=how long a real dw takes
        report.test("W416", "when dw ends before it takes the press, the press is taken back and sends nothing") { expect in
            nextDialog("read-5")
            let sound = speaking("次。")
            defer { stopListening() }
            let id = ask("次。", on: sound), inbox = inboxSize
            bridgeSays("next", of: id, dialog: "read-5")
            expect.equal(exists(dialogAnswerPath(for: "read-5")), true, "the answer is written")
            hud.listening.notice = nil
            try? FileManager.default.removeItem(atPath: dialogWaiterPath)
            expect.equal(reach { !exists(dialogAnswerPath(for: "read-5")) }, true, "and taken back")
            expect.equal(reach { self.hud.listening.notice?.text == "次へを押せませんでした" }, true, "the bar says so")
            expect.equal(hud.pendingInput == nil, true, "and waits for nobody to take the press")
            expect.equal([inboxSize == inbox, exists(dialogAnswerPath(for: "read-5") + ".pending")], [true, false], "nothing in the inbox, nothing left")
        }

        // Value: protects=issue 323: Stop takes back a question that is not let go yet, as it takes an answer away;
        //   fails_when=an answer comes on the screen that the user has just cleared; seam=Stop's file; no_claim=a question that
        //   is let go (W427)
        report.test("W417", "Stop takes the grey words back, and what is said after it is asked") { expect in
            let sound = speaking("これは何。", "それは何。")
            defer { stopListening(); Session.stop(false) }
            sound.say()
            expect.equal(reach { self.said.count == 1 }, true, "asked")
            Session.stop(true)
            hud.refresh()
            expect.equal([hud.listening.words.panel.isVisible, hud.listening.holds(hud.listening.escape)], [false, false], "the words are gone")
            sound.play(ms: 1500, level: -62)
            expect.equal(said, ["ask これは何。", "cancel"], "never let go")
            _ = ask("それは何。", on: sound)
            expect.equal(said.suffix(2), ["ask それは何。", "commit"], "asked during Stop")
        }

        // Value: protects=issue 323: grey words and the esc that belongs to them never stay behind; fails_when=the headphones are
        //   pulled out in the middle of a sentence, and every app is without its esc from then on; seam=a source that breaks;
        //   no_claim=what macOS does with a device
        report.test("W418", "when the microphone breaks as the user goes on, the grey words go") { expect in
            let sound = speaking("この関数は。", "どこから")
            defer { stopListening() }
            sound.say()
            expect.equal(reach { self.said.count == 1 }, true, "the first half is asked")
            sound.play(ms: 500, level: -62)
            sound.play(ms: 600, level: -25)
            sound.onBroken?()
            hud.refresh()
            expect.equal([hud.listening.words.panel.isVisible, hud.listening.holds(hud.listening.escape)], [false, false], "the words and the esc")
        }

        // Value: protects=issue 323, criterion 12: the keys that open the Question field listen while they are held, and a hold
        //   opens no field; fails_when=the field opens over the question that was just spoken, or a short press opens the
        //   microphone; seam=the chord's events called with their times; no_claim=the keys themselves (the Mirror pointer check)
        report.test("W419", "the keys held for 0.4 s listen until they are let go, and a short press opens the field") { expect in
            // On a busy Mac the first ear is not made yet as the user speaks, and the second one hears the sentence
            let sound = HandSound(), ears = [HandEar("これは何。"), HandEar("これは何。"), HandEar(nil), HandEar(nil), HandEar(nil)]
            _ = listen(sound, ears, mode: .whileHeld, asks: true)
            defer { stopListening(); hud.side.field.close(keepsText: false) }
            try? FileManager.default.removeItem(atPath: sideQuestionsPath)
            let chord = hud.side.chord, keys = NSEvent.ModifierFlags(rawValue: UInt(ModifierKeys.rightOption | ModifierKeys.rightCommand))
            chord.setKeys(ModifierKeys.held(keys))
            defer { hud.applyAskKey() }
            func hold(_ held: () -> Void) {
                chord.modifiersChanged(keys, at: ProcessInfo.processInfo.systemUptime)
                spin(0.4)
                held()
                chord.modifiersChanged([], at: ProcessInfo.processInfo.systemUptime)
                spin(0.05)
            }
            expect.equal(sound.isOpen, false, "closed before the keys")
            hold {
                expect.equal(reach { sound.isOpen }, true, "open while they are held")
                sound.play(ms: 300, level: -62)
                sound.play(ms: 600, level: -25)
            }
            expect.equal(reach { self.said == ["ask これは何。", "commit"] }, true, "asked as they are let go (\(said))")
            expect.equal([sound.isOpen, hud.side.field.isOpen], [false, false], "closed again, and no field")
            // Short by the times of its events, with no wait between them: GitHub's runner stands still for a second at times,
            // and a wait of 0.1 s became a hold (issue 364)
            let down = ProcessInfo.processInfo.systemUptime
            chord.modifiersChanged(keys, at: down)
            chord.modifiersChanged([], at: down + 0.1)
            reach { hud.side.field.isOpen }
            expect.equal([sound.isOpen, hud.side.field.isOpen], [false, true], "a short press opens the field and no microphone")
            hud.side.field.close(keepsText: false)
            // Off while the keys are held, let go, and on again
            hold {
                expect.equal(reach { sound.isOpen }, true, "held once more")
                settings.set(VoiceRule.setting, 0)
                expect.equal(reach { !sound.isOpen }, true, "off closes it")
            }
            settings.set(VoiceRule.setting, Double(VoiceMode.whileHeld.rawValue))
            spin(0.1)
            expect.equal([sound.isOpen, hud.listening.isHeld], [false, false], "on again, with no key down: it listens to nobody")
        }
    }
}
