// The acting check's Prompt card and the files it shares with `dw` (issue 71): presses and a Prompt that
// could not be written to the inbox (W92); a press on a card whose `ask.json` is missing or empty (W93); an answer whose `dw` ended before taking it, one `dw` took, and a
// waiter of another card (W94); presses while Stop is set, the card going at Stop, and the mark of a card's
// record (W95). The reading card's Playground button (issue 74): its press (W96, and W113 on a card dw has just replaced),
// the reminder after a Stop (W114), and the reminder that the
// answer or the Prompt after it carries (W97) and the mark that Prompt leaves for dw (W294, issue 185), and the card
// of two rows it makes (W98). A press on its way and
// arrived (W122), and the hand button's look (W125, issue 84). Read from the HUD's own
// files and views. It runs after the late answers
// (LatePromptAnswer.swift) and before the layouts, which move the bar.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    // MARK: the Prompt card's files

    /// The `text` of every line in `bridge/inbox.jsonl`, in order (none while the file is missing).
    private func inboxLines() -> [String] {
        let body = (try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? ""
        return body.split(separator: "\n").compactMap { line in
            guard let data = line.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
            return object["text"] as? String
        }
    }

    /// Every `ask-answer.<id>` in the state folder, by name.
    func answerFiles() -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: stateDir)) ?? []).filter { $0.hasPrefix("ask-answer.") }.sorted()
    }

    /// Remove every `ask-answer.<id>`, as the `dw` of each card would take it.
    func removeAnswerFiles() {
        for name in answerFiles() { try? FileManager.default.removeItem(atPath: "\(stateDir)/\(name)") }
    }

    /// What `ask-answer.<id>` of a card holds, or "(none)" while it is missing.
    func answerFile(_ cardID: String) -> String {
        (try? String(contentsOfFile: askAnswerPath(for: cardID), encoding: .utf8)) ?? "(none)"
    }

    /// Write `ask-waiter` as `publishWaiter` (packages/dw/src/ask/waiter.ts) does, with this process standing in for the `dw` that waits for a card.
    func waitAsThisProcess(for cardID: String) {
        try? "\(ProcessInfo.processInfo.processIdentifier) \(cardID)".write(toFile: askWaiterPath, atomically: true, encoding: .utf8)
    }

    /// The route of the pending press the bar shows, as a word, or "(none)" while no press is pending.
    private func pendingWay() -> String {
        switch hud.pendingInput?.route {
        case .answer?: return "answer"
        case .message?: return "message"
        case .stop?: return "stop"
        case nil: return "(none)"
        }
    }

    /// A process that stands in for a waiting `dw`: alive until it is ended.
    private func standInForDW() -> Process? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sleep")
        process.arguments = ["60"]
        return (try? process.run()) == nil ? nil : process
    }

    /// Every line of `bridge/inbox.jsonl` as the object it holds, in order.
    private func inboxRecords() -> [[String: Any]] {
        let body = (try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? ""
        return body.split(separator: "\n").compactMap { line in
            line.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        }
    }

    /// The time of the Playground press `ask-playground` holds for a card, as the HUD shows it, or "(none)".
    private func playgroundSinceOnDisk(_ cardID: String) -> String {
        let contents = (try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8)) ?? ""
        return AskNotificationRule.playgroundMark(contents: contents, cardID: cardID).map { AskNotificationRule.clock($0) } ?? "(none)"
    }

    /// Draw the Prompt card from its layers into a PNG in the scratch folder, for a person to look at.
    ///
    /// Why it exists: `screencapture` needs Screen Recording, which a CI runner may not give; the layers the
    /// window server would show are drawn here without it.
    ///
    /// @param name - File name of the picture in the scratch folder, without extension.
    private func drawCard(as name: String) {
        guard let view = hud.askPanel.contentView, let layer = view.layer else { return }
        let scale = hud.askPanel.backingScaleFactor
        let width = Int(view.bounds.width * scale), height = Int(view.bounds.height * scale)
        guard width > 0, height > 0,
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
        // A dark backdrop, as the card stands over the user's apps
        context.setFillColor(CGColor(gray: 0.2, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.scaleBy(x: scale, y: scale)
        layer.render(in: context)
        guard let image = context.makeImage() else { return }
        try? NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?
            .write(to: URL(fileURLWithPath: "\(scratch)/\(name).png"))
    }

    /// Open a card from `ask.json` and wait until both of its answers can be pressed.
    ///
    /// @param json - The card's `ask.json`, as `openCard` (packages/dw/src/ask/card.ts) writes it.
    /// @param id - The card's id, the same as in `json`.
    /// @returns Whether the card came up within 5 s.
    private func openCard(_ json: String, id: String) -> Bool {
        try? json.write(toFile: askPath, atomically: true, encoding: .utf8)
        return reach(within: 5) {
            self.hud.askID == id && self.hud.askPanel.isVisible && self.hud.askOK.isEnabled && self.hud.askNo.isEnabled
        }
    }

    /// W92 to W98: presses on Prompt cards, the files they share with `dw`, and the Playground button.
    func phasePromptCard() {
        defer {
            // Leave no card, waiter, answer or pending press for the layouts
            for path in [askPath, askHeldPath, askWaiterPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            hud.askAnswersOut.removeAll()
            try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: inboxPath)
            for path in [askPlaygroundPath, recordDirPath] { try? FileManager.default.removeItem(atPath: path) }
            hud.pendingInput = nil
            hud.pendingBar.removeFromSuperlayer()
            hud.refresh()
            reach { !self.hud.askPanel.isVisible }
        }

        // Value: protects=issue 71, point 4: with the inbox not writable, a late answer on a Prompt card leaves the card on
        //   screen with its ask.json, a feedback press leaves its button as it was, and a Prompt from the Mirror's Input
        //   box keeps its text; each time the bar says the press was not sent, and VoiceOver hears it; once the inbox is
        //   writable again the same answer goes through and the card closes;
        //   fails_when=appendLine returns nothing (the press counts as sent and the card goes, the answer lost), or a
        //   caller ignores what it returns (answerAsk, askExtraTapped, sendMessage);
        //   seam=bridge/inbox.jsonl made read-only (0444) for the presses; the card's own buttons and the Input box's
        //   action; the bar's line, its pending line, what VoiceOver would hear and inbox.jsonl read back;
        //   no_claim=a stop whose control line could not be written (it goes by bridge/stop alone, logged)
        report.test("W92", "with the inbox not writable, a press leaves the card on screen and the bar says the press was not sent") { expect in
            // Arrange: no dw process waits, and the inbox exists and cannot be written
            for path in [askWaiterPath, askHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            if !FileManager.default.fileExists(atPath: inboxPath) { FileManager.default.createFile(atPath: inboxPath, contents: nil) }
            let reading = "{\"buttons\":[\"読んでいます\"],\"icon\":\"🙋\",\"id\":\"w92-1\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"解説 5 を読んでください\"}"
            let opened = openCard(reading, id: "w92-1")
            let beforeAll = inboxLines().count
            try? FileManager.default.setAttributes([.posixPermissions: 0o444], ofItemAtPath: inboxPath)
            spoken.removeAll()
            // Act: the first answer, with no dw waiting
            hud.askOK.performClick(nil)
            let answerLine = hud.label.stringValue
            let cardAfterAnswer = (hud.askID, hud.askPanel.isVisible, (try? String(contentsOfFile: askPath, encoding: .utf8))?.contains("w92-1") ?? false)
            // Act: the feedback button
            let feedback = hud.askExtras.arrangedSubviews.compactMap { $0 as? CapsuleButton }.first
            feedback?.performClick(nil)
            let feedbackLine = hud.label.stringValue
            let feedbackAfterPress = (feedback?.label ?? "(none)", feedback?.isEnabled ?? false)
            // Act: a Prompt from the Input box
            boxText("この関数は何を返しますか")
            hud.inputBox.press(.enter(shift: false, option: false))
            let promptLine = hud.pendingStatus()?.text ?? "(none)"
            let draftAfterSend = hud.inputBox.text
            let heard = spoken
            let appendedWhileReadOnly = inboxLines().count - beforeAll
            // Act: the inbox writable again, the same answer
            try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: inboxPath)
            boxText("")
            hud.askOK.performClick(nil)
            let appendedAfter = Array(inboxLines().dropFirst(beforeAll))
            let closedAfter = reach { !self.hud.askPanel.isVisible }
            // Assert
            expect.equal(opened, true, "the reading card came up with both answers enabled")
            expect.equal(answerLine, "「次へ」を送れませんでした。もう一度押してください", "the bar's line after 次へ with the inbox not writable")
            expect.equal("\(cardAfterAnswer.0) \(cardAfterAnswer.1) \(cardAfterAnswer.2)", "w92-1 true true",
                         "the card's id, the card on screen, and ask.json holding it, after 次へ with the inbox not writable")
            expect.equal(feedbackLine, "「読んでいます」を送れませんでした。もう一度押してください", "the bar's line after 読んでいます with the inbox not writable")
            expect.equal("\(feedbackAfterPress.0) \(feedbackAfterPress.1)", "読んでいます true", "the feedback button's label and state after its press with the inbox not writable")
            expect.equal(promptLine, "「メッセージ」を送れませんでした。もう一度押してください", "the bar's pending line after a Prompt with the inbox not writable")
            expect.equal(draftAfterSend, "この関数は何を返しますか", "the Input box after a Prompt with the inbox not writable")
            expect.equal(heard.filter { $0.hasSuffix("もう一度押してください") }.count, 3, "lines VoiceOver would hear that say a press was not sent")
            expect.equal(appendedWhileReadOnly, 0, "inbox lines added while it was not writable")
            expect.equal(appendedAfter, ["[HUD] 🙋 解説 5 を読んでください → 「次へ」を押しました"], "inbox lines after 次へ once the inbox is writable again")
            expect.equal(closedAfter, true, "the card closed after 次へ once the inbox is writable again")
        }

        // Value: protects=issue 71, point 8: a press on a card whose ask.json dw has removed reaches the inbox as a late
        //   answer and makes no ask.json; a press on a card whose ask.json is empty (a writer cut short) reaches the inbox
        //   and leaves the empty file where it was, and the HUD keeps no copy under its held name;
        //   fails_when=answerAsk takes a missing or an empty ask.json for the card pressed (the empty file goes, or an
        //   answer is written), makes a file, or leaves its held copy behind (the take by rename without its put-back);
        //   why_new=W90 and W91 press with ask.json holding a card (another one, or the one pressed); U274 holds the route
        //   of a missing ask.json but not the read of the file in answerAsk;
        //   seam=ask.json removed or emptied on this thread right before the press, so no 0.25 s refresh runs in between;
        //   inbox.jsonl, ask.json and the held name read back;
        //   no_claim=who empties ask.json (dw writes it by rename since issue 71); a card the HUD shows for an empty file
        //   (it shows none: the file does not parse)
        report.test("W93", "a press on a Prompt card whose ask.json is missing or empty reaches the inbox and leaves the file as it was") { expect in
            // Arrange: no dw process waits
            for path in [askWaiterPath, askHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            let card = { (id: String, text: String) in
                "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"\(id)\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"\(text)\"}"
            }
            // Act: dw removes ask.json, and the user presses the card before the HUD's next refresh
            let missingOpened = openCard(card("w93-1", "このまま進めますか"), id: "w93-1")
            let beforeMissing = inboxLines().count
            try? FileManager.default.removeItem(atPath: askPath)
            hud.askOK.performClick(nil)
            let missingAppended = Array(inboxLines().dropFirst(beforeMissing))
            let fileAfterMissing = FileManager.default.fileExists(atPath: askPath)
            let heldAfterMissing = FileManager.default.fileExists(atPath: askHeldPath)
            let missingClosed = reach { !self.hud.askPanel.isVisible }
            // Act: ask.json is emptied, and the user presses the card before the HUD's next refresh. One double-click
            // interval first: the press on the withdrawn card passes the presses within it over
            spin(NSEvent.doubleClickInterval + 0.1)
            let emptyOpened = openCard(card("w93-2", "この変更を送りますか"), id: "w93-2")
            let beforeEmpty = inboxLines().count
            FileManager.default.createFile(atPath: askPath, contents: Data())
            hud.askNo.performClick(nil)
            let emptyAppended = Array(inboxLines().dropFirst(beforeEmpty))
            let sizeAfterEmpty = (try? FileManager.default.attributesOfItem(atPath: askPath))?[.size] as? NSNumber
            let heldAfterEmpty = FileManager.default.fileExists(atPath: askHeldPath)
            let answerWritten = !answerFiles().isEmpty
            // Assert
            expect.equal([missingOpened, emptyOpened], [true, true], "both cards came up with both answers enabled")
            expect.equal(missingAppended, ["[HUD] ❓ このまま進めますか → 「続ける」を押しました"], "inbox lines after the press with ask.json missing")
            expect.equal([fileAfterMissing, heldAfterMissing], [false, false], "ask.json, and the held copy, after the press with ask.json missing")
            expect.equal(missingClosed, true, "the card closed after the press with ask.json missing")
            expect.equal(emptyAppended, ["[HUD] ❓ この変更を送りますか → 「キャンセル」を押しました"], "inbox lines after the press with ask.json empty")
            expect.equal(sizeAfterEmpty?.intValue, 0, "the size of ask.json after the press with ask.json empty")
            expect.equal([heldAfterEmpty, answerWritten], [false, false], "the held copy, and an answer file, after the press with ask.json empty")
        }

        // Value: protects=issue 71, point 1: an answer written for a waiting dw that ends without taking it (killed, or
        //   out of its wait because a message arrived) reaches the inbox once, as a late answer, at a later refresh, and
        //   its file goes; while that dw lives the answer stays for it; an answer dw takes sends nothing more; a waiter
        //   that names another card does not count, and the press goes to the inbox at once;
        //   fails_when=the HUD looks at the waiter only before it writes (the answer of a dw that ended stays for good),
        //   takes back an answer dw took or still waits for (sent twice), or counts a waiter of any card (the answer is
        //   written for a dw that waits for another card);
        //   why_new=W87, W90 and W91 hand the answer to a waiter that never ends, and remove the file themselves;
        //   seam=/bin/sleep stands in for dw: its pid and the card in ask-waiter, ended with SIGTERM; the card's own
        //   buttons pressed; inbox.jsonl and the answer files read back;
        //   no_claim=dw's side of the race between its rename and the HUD's removal (packages/dw)
        report.test("W94", "an answer whose dw ended before taking it reaches the inbox once, one dw took sends nothing more, and a waiter of another card does not count") { expect in
            // Arrange: W93's last press was on a card it had emptied, which passes presses over for one double-click interval
            for path in [askWaiterPath, askHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let card = { (id: String, text: String) in
                "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"\(id)\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"\(text)\"}"
            }
            // Act: dw waits for w94-1, the user presses, and dw ends before it takes the answer
            let firstDW = standInForDW()
            try? "\(firstDW?.processIdentifier ?? 0) w94-1".write(toFile: askWaiterPath, atomically: true, encoding: .utf8)
            let firstOpened = openCard(card("w94-1", "このファイルを消しますか"), id: "w94-1")
            let beforeFirst = inboxLines().count
            hud.askOK.performClick(nil)
            let routeAfterPress = pendingWay()
            let answerAfterPress = answerFile("w94-1")
            spin(0.6)
            let whileDWLives = (answerFile("w94-1"), inboxLines().count - beforeFirst)
            firstDW?.terminate()
            firstDW?.waitUntilExit()
            let takenBack = reach { self.answerFile("w94-1") == "(none)" && self.inboxLines().count > beforeFirst }
            spin(0.6)
            let firstAppended = Array(inboxLines().dropFirst(beforeFirst))
            let routeAfterTakeBack = pendingWay()
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            // Act: dw waits for w94-2 and takes the answer, then ends as dw does (its line in ask-waiter goes)
            let secondDW = standInForDW()
            try? "\(secondDW?.processIdentifier ?? 0) w94-2".write(toFile: askWaiterPath, atomically: true, encoding: .utf8)
            let secondOpened = openCard(card("w94-2", "この変更を送りますか"), id: "w94-2")
            let beforeSecond = inboxLines().count
            hud.askOK.performClick(nil)
            let secondWritten = answerFile("w94-2")
            removeAnswerFiles()
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            secondDW?.terminate()
            secondDW?.waitUntilExit()
            spin(0.6)
            let secondAppended = Array(inboxLines().dropFirst(beforeSecond))
            // Act: the dw that waits names another card than the one on screen
            let otherDW = standInForDW()
            try? "\(otherDW?.processIdentifier ?? 0) w94-other".write(toFile: askWaiterPath, atomically: true, encoding: .utf8)
            let thirdOpened = openCard(card("w94-3", "このまま進めますか"), id: "w94-3")
            let beforeThird = inboxLines().count
            hud.askOK.performClick(nil)
            let thirdAppended = Array(inboxLines().dropFirst(beforeThird))
            let thirdFiles = answerFiles()
            otherDW?.terminate()
            otherDW?.waitUntilExit()
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            // Assert
            expect.equal([firstOpened, secondOpened, thirdOpened], [true, true, true], "the three cards came up with both answers enabled")
            expect.equal([routeAfterPress, answerAfterPress], ["answer", "w94-1 ok"], "the pending route, and ask-answer.w94-1, right after the press with dw waiting")
            expect.equal("\(whileDWLives.0) / \(whileDWLives.1)", "w94-1 ok / 0", "ask-answer.w94-1, and the inbox lines added, 0.6 s later with dw still alive")
            expect.equal(takenBack, true, "ask-answer.w94-1 gone and an inbox line added within 3 s of dw's end")
            expect.equal(firstAppended, ["[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"], "inbox lines after dw ended without taking the answer")
            expect.equal(routeAfterTakeBack, "message", "the pending route after the answer was taken back")
            expect.equal(secondWritten, "w94-2 ok", "ask-answer.w94-2 right after the press with dw waiting")
            expect.equal(secondAppended, [], "inbox lines after dw took the answer and ended")
            expect.equal(thirdAppended, ["[HUD] ❓ このまま進めますか → 「続ける」を押しました"], "inbox lines after a press with the waiter of another card")
            expect.equal(thirdFiles, [], "answer files after a press with the waiter of another card")
        }

        // Value: protects=issue 83, a pressed answer whose waiter ends while the inbox is read-only
        //   fails_when=the press vanishes, repeats or replaces a newer Prompt's failure on the bar
        //   seam=the Prompt card button, an actual 0444 inbox, the pending input and the files after refresh
        //   no_claim=the Bridge accepting the line after it reaches the inbox;
        //   detail=a failed inbox append keeps the answer in `ask-answer.<id>.pending`; The next refresh after the
        //   inbox becomes writable sends it once and preserves a newer Prompt's failure
        report.test("W217", "an answer waits for a writable inbox, goes out once and leaves a newer Prompt's not-sent line") { expect in
            // Arrange
            spin(NSEvent.doubleClickInterval + 0.1)
            waitAsThisProcess(for: "w217")
            let opened = openCard(#"{"buttons":[],"icon":"❓","id":"w217","no":"中断","ok":"続ける","text":"先に進みますか"}"#, id: "w217")
            let before = inboxLines().count
            hud.askOK.performClick(nil)
            let answer = answerFile("w217")
            let files = FileManager.default
            try? files.setAttributes([.posixPermissions: 0o444], ofItemAtPath: inboxPath)
            defer { try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath) }

            // Act: dw leaves its answer. Two refreshes fail, then the user tries a different Prompt.
            try? files.removeItem(atPath: askWaiterPath)
            hud.refresh()
            hud.refresh()
            let retained = answerFiles().map { (try? String(contentsOfFile: "\(stateDir)/\($0)", encoding: .utf8)) ?? "" }
            let failed = hud.pendingInput?.notSent == true && hud.pendingInput?.label == "続ける"
            let recovery = hud.label.stringValue
            let early = inboxLines().count - before
            hud.noteNotSent("新しい入力")
            let newer = hud.pendingInput?.at
            hud.refresh()
            let stillNewer = hud.pendingInput?.at == newer && hud.pendingInput?.label == "新しい入力"
            try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath)
            hud.refresh()
            hud.refresh()

            // Assert
            expect.equal(opened, true, "the Prompt card opened")
            expect.equal(answer, "w217 ok", "the waiting dw had an answer")
            expect.equal(retained, ["w217 ok"], "the answer file survives failed appends")
            expect.equal(early, 0, "no early delivery")
            expect.equal(failed, true, "the bar reports the failed answer")
            expect.equal(recovery, "「続ける」を送れませんでした。自動で再送します", "a saved answer needs no second press")
            expect.equal(stillNewer, true, "the failed retry keeps the newer status")
            expect.equal(hud.label.stringValue.hasPrefix("「新しい入力」を送れませんでした"), true, "the visible failure after retry")
            expect.equal(hud.lastSymbol, "exclamationmark.triangle.fill", "warning symbol")
            expect.equal(hud.pendingInput?.at == newer && hud.pendingInput?.notSent == true, true, "the successful retry keeps the newer status")
            expect.equal(Array(inboxLines().dropFirst(before)), ["[HUD] ❓ 先に進みますか → 「続ける」を押しました"], "one late answer")
            expect.equal(answerFiles(), [], "the answer file is gone after delivery")
        }

        // Value: protects=issue 126: every control of the card whose press goes into the Bridge's inbox is remembered
        //   with the text of its line and where the line ends, so that a delivery the Bridge gives up is said with that
        //   control's words: a feedback button, an answer nobody waited for, and an answer taken back from a dw that ended;
        //   and the line of a failure stays on the bar when the HUD takes an answer back on its own;
        //   fails_when=a control writes its line without remembering it (its failure is never said: the outside review
        //   of the fix took the three calls out and every case stayed green), remembers another place than its
        //   line's end (the Bridge's record names the line by it), or the answer the HUD takes back takes the line of
        //   another input's failure off the bar before the user saw it (CodeRabbit on pull request 138);
        //   why_new=W177 sends from the Input box, and stands in for a button by calling what the button calls;
        //   seam=the card's own buttons; bridge/inbox-failed.json written as the Bridge writes it; HUD.updatePending
        //   called as the 30 Hz timer calls it;
        //   no_claim=that the Bridge writes the record (hooks/register.test.ts);
        //   detail=a feedback button, a late answer and an answer taken back are remembered with their line's text and
        //   end (`HUD.rememberSent`), and a failure of each is said on the bar with its own words; CodeRabbit on #138:
        //   the answer taken back took the line off the bar
        report.test("W178", "a feedback button, a late answer and an answer taken back are remembered with their line's end, and a failure of each is said with its words") { expect in
            // Arrange: no dw waits, and nothing is remembered
            for path in [askWaiterPath, askHeldPath, askPlaygroundPath, bridgeInboxFailedPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            hud.sentInputs = []
            hud.failedRecordSeen = nil
            hud.notDeliveredNotice = nil
            spin(NSEvent.doubleClickInterval + 0.1)
            /// The inbox's size: where its last line ends.
            func inboxSize() -> Int { ((try? FileManager.default.attributesOfItem(atPath: inboxPath))?[.size] as? Int) ?? 0 }
            /// What the HUD remembers of the input sent last: its words, its line's text and its line's end.
            func remembered() -> String {
                guard let sent = hud.sentInputs.last else { return "(none)" }
                return "\(sent.label) | \(sent.inboxText) | \(sent.inboxEnd)"
            }
            /// The deliveries the Bridge has given up so far in this case, as its record lists them.
            var givenUp: [[String: Any]] = []
            /// Write the Bridge's record with one more delivery it gave up, and let the HUD look.
            func bridgeGaveUp(text: String, lineEnd: Int) {
                spin(0.05)
                givenUp.append(["at": Date().timeIntervalSince1970 * 1000, "startOffset": 0, "offset": lineEnd, "text": text, "card": true])
                try? JSONSerialization.data(withJSONObject: ["failed": givenUp]).write(to: URL(fileURLWithPath: bridgeInboxFailedPath))
                hud.updatePending()
            }
            let reading = "{\"buttons\":[\"読んでいます\"],\"icon\":\"🙋\",\"id\":\"w178-1\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"解説 7 を読んでください\"}"
            let opened = openCard(reading, id: "w178-1")
            // Act: the feedback button
            hud.askExtras.arrangedSubviews.compactMap { $0 as? CapsuleButton }.first?.performClick(nil)
            let feedbackLine = inboxLines().last ?? "(none)"
            let feedbackEnd = inboxSize()
            let feedbackRemembered = remembered()
            // Act: the first answer with no dw waiting: a late answer
            hud.askOK.performClick(nil)
            let lateLine = inboxLines().last ?? "(none)"
            let lateEnd = inboxSize()
            let lateRemembered = remembered()
            // Arrange: a dw waits for the next card
            spin(NSEvent.doubleClickInterval + 0.1)
            let dw = standInForDW()
            try? "\(dw?.processIdentifier ?? 0) w178-2".write(toFile: askWaiterPath, atomically: true, encoding: .utf8)
            let question = "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"w178-2\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"このファイルを消しますか\"}"
            let openedSecond = openCard(question, id: "w178-2")
            let beforeTakeBack = inboxLines().count
            // Act: the press goes to the waiting dw, and the Bridge gives the button's line up
            hud.askOK.performClick(nil)
            bridgeGaveUp(text: feedbackLine, lineEnd: feedbackEnd)
            let afterFeedbackFailed = [hud.label.stringValue, hud.pendingInput?.label ?? "(none)"]
            // Act: dw ends before it takes the answer, and the HUD takes the answer back into the inbox on its own
            dw?.terminate()
            dw?.waitUntilExit()
            let takenBack = reach { self.inboxLines().count > beforeTakeBack }
            let takeBackLine = inboxLines().last ?? "(none)"
            let takeBackEnd = inboxSize()
            let takeBackRemembered = remembered()
            let afterTakeBack = [hud.label.stringValue, hud.pendingInput?.label ?? "(none)", pendingWay()]
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            // Act: the Bridge gives the late answer's line up, then the line of the answer taken back
            bridgeGaveUp(text: lateLine, lineEnd: lateEnd)
            let afterLateFailed = [hud.label.stringValue, hud.pendingInput?.label ?? "(none)"]
            bridgeGaveUp(text: takeBackLine, lineEnd: takeBackEnd)
            let afterTakeBackFailed = [hud.label.stringValue, hud.pendingInput?.label ?? "(none)"]
            hud.sentInputs = []
            hud.notDeliveredNotice = nil
            try? FileManager.default.removeItem(atPath: bridgeInboxFailedPath)
            // Assert
            /// The bar's line for an input that did not arrive.
            func notArrived(_ label: String) -> String { "「\(label)」を送れませんでした。ミラーから伝えてください" }
            expect.equal([opened, openedSecond, takenBack], [true, true, true], "the two cards came up, and the answer was taken back into the inbox")
            expect.equal(feedbackRemembered, "読んでいます | \(feedbackLine) | \(feedbackEnd)", "what is remembered of the feedback button's press: its words, its line and the line's end")
            expect.equal(lateRemembered, "次へ | \(lateLine) | \(lateEnd)", "what is remembered of the late answer")
            expect.equal(takeBackRemembered, "続ける | \(takeBackLine) | \(takeBackEnd)", "what is remembered of the answer taken back")
            expect.equal([feedbackLine, lateLine, takeBackLine],
                         ["[HUD] フィードバック「読んでいます」（確認「🙋 解説 7 を読んでください」は開いたままです）",
                          "[HUD] 🙋 解説 7 を読んでください → 「次へ」を押しました", "[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"],
                         "the three lines the controls wrote into the inbox")
            expect.equal(afterFeedbackFailed, [notArrived("読んでいます"), "続ける"],
                         "the bar's line and the input it follows after the button's line was given up: the answer pressed since keeps its progress")
            expect.equal(afterTakeBack, [notArrived("読んでいます"), "続ける", "message"],
                         "the bar's line, the input it follows and its way after the HUD took the answer back on its own: the line of the failure stays")
            expect.equal(afterLateFailed, [notArrived("次へ"), "続ける"], "the bar's line and the input it follows after the late answer's line was given up")
            expect.equal(afterTakeBackFailed, [notArrived("続ける"), "(none)"], "the bar's line and the input it follows after the line of the answer taken back was given up")
        }

        // Value: protects=issue 71, point 2: while Stop is set, a press on the card's answers or on a feedback button
        //   sends nothing and writes nothing, and the card goes at the HUD's next look, its ask.json with it, so no press
        //   of a question asked before the Stop reaches the agent; a card the HUD had not shown is left for after the
        //   Stop; the inbox line of a card's press carries "card": true for the Bridge, and a Prompt's does not;
        //   fails_when=answerAsk or askExtraTapped do not look at bridge/stop (the press goes to the inbox, and a Bridge
        //   that does not drop it lifts Stop), updateAsk keeps the card on screen while stopped or removes a card it never
        //   showed, or the card's record lacks the mark;
        //   seam=bridge/stop written as the Stop button does, the buttons pressed before the HUD's next refresh;
        //   inbox.jsonl read back as records;
        //   no_claim=how the Bridge handles the mark (hooks/register.test.ts)
        report.test("W95", "while Stop is set the Prompt card's buttons send nothing, and the card goes with its ask.json") { expect in
            // Arrange: no dw process waits; a reading card is on screen
            for path in [askWaiterPath, askHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let reading = { (id: String) in
                "{\"buttons\":[\"読んでいます\"],\"icon\":\"🙋\",\"id\":\"\(id)\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"解説 6 を読んでください\"}"
            }
            let opened = openCard(reading("w95-1"), id: "w95-1")
            let before = inboxRecords().count
            // Act: Stop, and presses before the HUD's next refresh
            Session.stop(true)
            hud.askOK.performClick(nil)
            (hud.askExtras.arrangedSubviews.first as? NSButton)?.performClick(nil)
            let addedWhileStopped = inboxRecords().count - before
            let filesWhileStopped = answerFiles()
            let cardGone = reach { !self.hud.askPanel.isVisible && !FileManager.default.fileExists(atPath: askPath) }
            // Act: a card the HUD has not shown, written while stopped
            try? reading("w95-2").write(toFile: askPath, atomically: true, encoding: .utf8)
            spin(0.6)
            let unshownWhileStopped = (FileManager.default.fileExists(atPath: askPath), hud.askPanel.isVisible)
            // Act: Stop lifted, the card shows; its answer and a Prompt go to the inbox
            Session.stop(false)
            let shownAfter = openCard(reading("w95-2"), id: "w95-2")
            hud.askOK.performClick(nil)
            hud.submitPrompt("この行は何をしますか")
            let records = Array(inboxRecords().dropFirst(before))
            // Assert
            expect.equal(opened, true, "the reading card came up with both answers enabled")
            expect.equal(addedWhileStopped, 0, "inbox lines added by presses while Stop was set")
            expect.equal(filesWhileStopped, [], "answer files written by presses while Stop was set")
            expect.equal(cardGone, true, "the card off screen and its ask.json gone within 3 s of Stop")
            expect.equal("\(unshownWhileStopped.0) \(unshownWhileStopped.1)", "true false", "ask.json there, and a card on screen, for a card written while stopped")
            expect.equal(shownAfter, true, "that card came up once Stop was lifted")
            expect.equal(records.map { ($0["text"] as? String) ?? "" },
                         ["[HUD] 🙋 解説 6 を読んでください → 「次へ」を押しました", "この行は何をしますか"],
                         "inbox lines after Stop was lifted")
            expect.equal(records.map { ($0["card"] as? Bool).map(String.init) ?? "(none)" }, ["true", "(none)"],
                         "the card mark of the answer's record and of the Prompt's")
        }

        // The reminder of a Playground press at a time, as the HUD sends it
        let reminder = { (since: String) in
            "↩ \(since) から Playground を使っていました。続ける前に、このウォークスルーが用意した状態（ブランチ、ファイル、起動したサービス、止めたデバッガ、データ、ウィンドウ）を確かめ直してください。"
        }
        let readingCard = { (id: String, page: Int) in
            "{\"buttons\":[\"読んでいます\",\"Playground\"],\"icon\":\"🙋\",\"id\":\"\(id)\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"解説 \(page) を読んでください\"}"
        }

        // Value: protects=issue 74: a press on Playground on a reading card leaves the card open, sends the two-line message
        //   to the inbox, writes 💬 フィードバック「Playground」 to the journal, and keeps the time of the first press in
        //   ask-playground and on its button (✓ Playground HH:MM, with its tooltip), also after its 4 s and a second press;
        //   a --button "Playground" on another card sends the plain line and leaves no mark;
        //   fails_when=askExtraTapped sends the plain line for Playground, writes no mark or a new one at every press, the
        //   button goes back to Playground after 4 s, or a Playground on another card is taken for the reading card's;
        //   seam=a scratch record folder in record_dir for the journal; the card's own button pressed, and pressed again
        //   once its timer enabled it; inbox.jsonl, journal.md and ask-playground read back;
        //   no_claim=what the agent does with the message (the manual's questions playground-press and playground-return)
        report.test("W96", "Playground on a reading card leaves the card open, sends its two lines and a journal line, and keeps the time of the first press") { expect in
            // Arrange: no dw process waits; the walkthrough records into a scratch folder
            for path in [askWaiterPath, askHeldPath, askPlaygroundPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            let record = "\(scratch)/record-w96"
            try? FileManager.default.createDirectory(atPath: record, withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: "\(record)/journal.md", contents: Data())
            try? record.write(toFile: recordDirPath, atomically: true, encoding: .utf8)
            spin(NSEvent.doubleClickInterval + 0.1)
            let opened = openCard(readingCard("w96-1", 7).replacingOccurrences(of: "{", with: "{\"code\":\"src/Cart.php:7-13\",", options: .anchored), id: "w96-1")
            let buttons = hud.askExtras.arrangedSubviews.compactMap { $0 as? CapsuleButton }
            let playground = buttons.count == 2 ? buttons[1] : nil
            let labelsBefore = buttons.map(\.label)
            let before = inboxRecords().count
            // Act: the first press
            playground?.performClick(nil)
            let records = Array(inboxRecords().dropFirst(before))
            let mark = (try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8)) ?? "(none)"
            let markParts = mark.split(separator: " ")
            let pressedAt = markParts.count == 2 ? Double(markParts[1]).map { Date(timeIntervalSince1970: $0) } : nil
            let since = pressedAt.map { AskNotificationRule.clock($0) } ?? "(none)"
            let titleAfterPress = playground?.label ?? "(none)"
            let cardAfterPress = "\(hud.askID) \(hud.askPanel.isVisible) \(FileManager.default.fileExists(atPath: askPath))"
            // Act: its timer enables it again, and a second press
            let enabledAgain = reach(within: 6) { playground?.isEnabled == true }
            let titleAfterTimer = playground?.label ?? "(none)"
            playground?.performClick(nil)
            let secondText = (inboxRecords().last?["text"] as? String) ?? "(none)"
            let markAfterSecond = (try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8)) ?? "(none)"
            let journal = (try? String(contentsOfFile: "\(record)/journal.md", encoding: .utf8)) ?? ""
            // Act: a --button "Playground" on a card that is not a reading card
            try? FileManager.default.removeItem(atPath: askPlaygroundPath)
            let other = "{\"buttons\":[\"Playground\"],\"icon\":\"🙋\",\"id\":\"w96-2\",\"no\":\"できない・中断\",\"ok\":\"完了しました\",\"text\":\"設定を開いてください\"}"
            let otherOpened = openCard(other, id: "w96-2")
            let beforeOther = inboxRecords().count
            (hud.askExtras.arrangedSubviews.first as? NSButton)?.performClick(nil)
            let otherTexts = Array(inboxRecords().dropFirst(beforeOther)).map { ($0["text"] as? String) ?? "" }
            let otherMark = FileManager.default.fileExists(atPath: askPlaygroundPath)
            try? FileManager.default.removeItem(atPath: recordDirPath)
            // Assert
            expect.equal([opened, otherOpened], [true, true], "both cards came up with both answers enabled")
            expect.equal(labelsBefore, ["読んでいます", "Playground"], "the reading card's feedback buttons, in order, before any press")
            expect.equal(playground?.toolTip, "説明中のコードを動かす環境を Claude に用意してもらいます。続けるときは「次へ」", "Playground's tooltip")
            expect.equal(records.map { ($0["text"] as? String) ?? "" },
                         ["[HUD] フィードバック「Playground」（確認「🙋 解説 7 を読んでください」は開いたままです）\n説明中のコード（`src/Cart.php:7-13`）を動かせる環境を用意してください。今あるテスト、新しいテスト、短い script のうち、いちばん小さいもので。自分で一度動かしてから、実行するコマンドと、変えて試せる値を見せてください。利用者のファイルと branch は変えないでください（dw playground）。"],
                         "inbox lines after the press on Playground")
            expect.equal(cardAfterPress, "w96-1 true true", "the card's id, the card on screen and ask.json there, after the press")
            expect.equal(markParts.first.map(String.init), "w96-1", "the card ask-playground names")
            expect.isTrue(pressedAt.map { abs($0.timeIntervalSinceNow) < 30 } ?? false, found: mark, expected: "ask-playground with the time of the press")
            expect.equal([titleAfterPress, titleAfterTimer], ["✓ Playground \(since)", "✓ Playground \(since)"], "the button's title after the press, and once its timer enabled it")
            expect.equal(enabledAgain, true, "the button enabled again within 6 s")
            expect.equal(markAfterSecond, mark, "ask-playground after a second press")
            expect.equal(secondText.components(separatedBy: "\n").last, "もう一度押されました。用意がどこまで進んだかを伝えるか、用意したものをもう一度見せてください。新しく作る必要はありません。", "the last line of the second press")
            expect.equal(journal.components(separatedBy: "\n").filter { $0.hasSuffix("💬 フィードバック「Playground」") }.count, 2, "journal lines of the two presses")
            expect.equal(otherTexts, ["[HUD] フィードバック「Playground」（確認「🙋 設定を開いてください」は開いたままです）"], "inbox lines after a --button Playground on another card")
            expect.equal(otherMark, false, "ask-playground after a --button Playground on another card")
        }

        // Value: protects=issue 74: after a Playground press, the late 次へ on that card carries the reminder as its last
        //   line and removes ask-playground; when the reader comes back by writing in the Mirror instead, the first Prompt
        //   carries it and removes ask-playground, and neither the second Prompt nor the 次へ after it carries it again;
        //   fails_when=answerAsk or submitPrompt do not read the mark, carry the reminder without one, or leave the mark
        //   (every later answer and Prompt would carry it);
        //   seam=the card's own buttons and HUD.submitPrompt, the path of the Mirror's Input box; inbox.jsonl and
        //   ask-playground read back;
        //   no_claim=dw's reminder for an answer a waiting dw takes (packages/dw)
        report.test("W97", "a late 次へ after Playground carries the reminder and removes the mark, and so does the first Prompt, once") { expect in
            // Arrange: no dw process waits
            for path in [askWaiterPath, askHeldPath, askPlaygroundPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            // Act: Playground, then 次へ on the same card
            let firstOpened = openCard(readingCard("w97-1", 8), id: "w97-1")
            (hud.askExtras.arrangedSubviews.last as? NSButton)?.performClick(nil)
            let firstSince = playgroundSinceOnDisk("w97-1")
            let beforeNext = inboxRecords().count
            hud.askOK.performClick(nil)
            let nextTexts = Array(inboxRecords().dropFirst(beforeNext)).map { ($0["text"] as? String) ?? "" }
            let markAfterNext = FileManager.default.fileExists(atPath: askPlaygroundPath)
            // Act: Playground, then two Prompts and 次へ
            let secondOpened = openCard(readingCard("w97-2", 9), id: "w97-2")
            (hud.askExtras.arrangedSubviews.last as? NSButton)?.performClick(nil)
            let secondSince = playgroundSinceOnDisk("w97-2")
            let beforePrompts = inboxRecords().count
            hud.submitPrompt("この関数は何を返しますか")
            let markAfterPrompt = FileManager.default.fileExists(atPath: askPlaygroundPath)
            hud.submitPrompt("ありがとう、続けて")
            hud.askOK.performClick(nil)
            let promptTexts = Array(inboxRecords().dropFirst(beforePrompts)).map { ($0["text"] as? String) ?? "" }
            // Assert
            expect.equal([firstOpened, secondOpened], [true, true], "both reading cards came up with both answers enabled")
            expect.equal(nextTexts, ["[HUD] 🙋 解説 8 を読んでください → 「次へ」を押しました\n" + reminder(firstSince)], "inbox lines after 次へ that follows Playground")
            expect.equal(markAfterNext, false, "ask-playground after that 次へ")
            expect.equal(promptTexts, ["この関数は何を返しますか\n" + reminder(secondSince), "ありがとう、続けて", "[HUD] 🙋 解説 9 を読んでください → 「次へ」を押しました"],
                         "inbox lines of the two Prompts and the 次へ after Playground")
            expect.equal(markAfterPrompt, false, "ask-playground after the first Prompt")
        }

        // Value: protects=issue 74: Playground pressed on a reading card that dw replaced a moment before (ask.json holds
        //   the next card, the HUD still shows this one) names the card that was pressed in its message and leaves no mark:
        //   the next card's answer carries no reminder of a press it never had;
        //   fails_when=the mark is written after the press read ask.json again (the next card is on screen by then and
        //   gets it), or the next card's button shows the press;
        //   seam=ask.json written for the next card and the button pressed in the same turn of the run loop, before any
        //   refresh; inbox.jsonl, ask-playground and the next card's button read back;
        //   no_claim=the card dw replaced in place under one id (W90)
        report.test("W113", "Playground pressed on a card dw has just replaced leaves no mark for the next card") { expect in
            // Arrange: no dw process waits; the first card is up
            for path in [askWaiterPath, askHeldPath, askPlaygroundPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let opened = openCard(readingCard("w113-1", 10), id: "w113-1")
            let playground = hud.askExtras.arrangedSubviews.last as? NSButton
            let before = inboxRecords().count
            // Act: dw's next card lands, and the press comes before the HUD has looked
            try? readingCard("w113-2", 11).write(toFile: askPath, atomically: true, encoding: .utf8)
            playground?.performClick(nil)
            let texts = Array(inboxRecords().dropFirst(before)).map { (($0["text"] as? String) ?? "").components(separatedBy: "\n").first ?? "" }
            let mark = (try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8)) ?? "(none)"
            let nextShown = reach { self.hud.askID == "w113-2" && self.hud.askPanel.isVisible }
            let nextTitle = (hud.askExtras.arrangedSubviews.last as? CapsuleButton)?.label ?? "(none)"
            // Assert
            expect.equal(opened, true, "the first reading card came up")
            expect.equal(texts, ["[HUD] フィードバック「Playground」（確認「🙋 解説 10 を読んでください」は開いたままです）"], "the first line of the press's message")
            expect.equal(mark, "(none)", "ask-playground after a press on the card that was replaced")
            expect.equal(nextShown, true, "the next card on screen")
            expect.equal(nextTitle, "Playground", "the next card's Playground button")
        }

        // Value: protects=issue 74: Stop takes a reading card away with its ask.json, and the Playground mark stays; the
        //   Prompt the user writes when they come back carries the reminder and removes the mark;
        //   fails_when=submitPrompt looks for the mark of the card on screen only: with no card there, the reminder is lost;
        //   seam=bridge/stop set by the check, HUD.submitPrompt; inbox.jsonl and ask-playground read back;
        //   no_claim=what lifts Stop (the Bridge, when it delivers the typed Prompt)
        report.test("W114", "after Stop took the card away, the first Prompt still carries the Playground reminder") { expect in
            // Arrange: Playground pressed on an open reading card
            for path in [askWaiterPath, askHeldPath, askPlaygroundPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let opened = openCard(readingCard("w114-1", 12), id: "w114-1")
            (hud.askExtras.arrangedSubviews.last as? NSButton)?.performClick(nil)
            let since = playgroundSinceOnDisk("w114-1")
            // Act: Stop, the card goes; then a Prompt
            Session.stop(true)
            let cardGone = reach { self.hud.askID.isEmpty && !FileManager.default.fileExists(atPath: askPath) }
            let markAfterStop = FileManager.default.fileExists(atPath: askPlaygroundPath)
            let before = inboxRecords().count
            hud.submitPrompt("戻りました。続けてください")
            let texts = Array(inboxRecords().dropFirst(before)).map { ($0["text"] as? String) ?? "" }
            let markAfterPrompt = FileManager.default.fileExists(atPath: askPlaygroundPath)
            Session.stop(false)
            // Assert
            expect.equal([opened, cardGone], [true, true], "the card came up, and went at Stop")
            expect.equal(markAfterStop, true, "ask-playground after Stop took the card away")
            expect.equal(texts, ["戻りました。続けてください\n" + reminder(since)], "the Prompt written after the Stop")
            expect.equal(markAfterPrompt, false, "ask-playground after that Prompt")
        }

        // Value: protects=issue 185: the first Prompt after a Playground press leaves the mark it used up in
        //   ask-playground-used, so that dw holds a Note or a Pause armed again on that card at 次へ, and the next Prompt
        //   carries no reminder; fails_when=submitPrompt removes the mark (dw then runs either whether or not the agent
        //   checked what the walkthrough set up), or leaves it in ask-playground (the next Prompt would carry the reminder again);
        //   seam=the card's own Playground button and HUD.submitPrompt, the path of the Mirror's Input box;
        //   ask-playground, ask-playground-used and inbox.jsonl read back;
        //   no_claim=dw's hold at 次へ (packages/dw), and a Prompt the Bridge gives up (W177)
        report.test("W294", "the first Prompt after Playground moves the card's mark to ask-playground-used, and the next Prompt carries no reminder") { expect in
            // Arrange: no dw process waits; Playground pressed on an open reading card
            for path in [askWaiterPath, askHeldPath, askPlaygroundPath, askPlaygroundUsedPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let opened = openCard(readingCard("w294-1", 13), id: "w294-1")
            (hud.askExtras.arrangedSubviews.last as? NSButton)?.performClick(nil)
            let mark = (try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8)) ?? "(none)"
            // Act: two Prompts
            let before = inboxRecords().count
            hud.submitPrompt("戻りました")
            let used = (try? String(contentsOfFile: askPlaygroundUsedPath, encoding: .utf8)) ?? "(none)"
            let markAfterPrompt = FileManager.default.fileExists(atPath: askPlaygroundPath)
            hud.submitPrompt("続けてください")
            let texts = Array(inboxRecords().dropFirst(before)).map { ($0["text"] as? String) ?? "" }
            try? FileManager.default.removeItem(atPath: askPlaygroundUsedPath)
            // Assert
            expect.equal(opened, true, "the reading card came up")
            expect.equal(mark.hasPrefix("w294-1 "), true, "ask-playground names the card after the press")
            expect.equal(used, mark, "ask-playground-used after the first Prompt")
            expect.equal(markAfterPrompt, false, "ask-playground after the first Prompt")
            expect.equal(texts.count, 2, "inbox lines of the two Prompts")
            expect.equal(texts.last ?? "(none)", "続けてください", "the second Prompt's line, with no reminder")
        }

        // Value: protects=issue 74: a reading card with its two answers and two feedback buttons takes two rows for a
        //   question of everyday length; there the feedback buttons stand at the left edge of the text and the answers at
        //   the right edge, at least 20 pt apart, all four on one line under the question; a short question without
        //   feedback buttons keeps one row of 58 pt; the card of two rows is captured (two-row-card.png by screencapture
        //   when the window server allows it, two-row-card-layers.png drawn from its layers) for a person to look at;
        //   fails_when=layoutAsk keeps the feedback buttons beside the answers on two rows, or makes the card narrower than
        //   its row of buttons needs;
        //   seam=ask.json written as dw ask writes it; the frames of the card's own views read back;
        //   no_claim=how the card looks: the captures are for a person, and nothing compares them here
        report.test("W98", "a reading card on two rows has its feedback buttons under the text's left edge and its answers at the right, 20 pt apart or more") { expect in
            // Arrange
            for path in [askWaiterPath, askHeldPath, askPlaygroundPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            // Act: a reading card
            let readingOpened = openCard(readingCard("w98-1", 3), id: "w98-1")
            let size = hud.askSize
            let label = hud.askLabel.frame, extras = hud.askExtras.frame, no = hud.askNo.frame, ok = hud.askOK.frame
            _ = capture(hud.askPanel, as: "two-row-card")
            drawCard(as: "two-row-card-layers")
            // Act: a short question without feedback buttons
            let short = "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"w98-2\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"消しますか\"}"
            let shortOpened = openCard(short, id: "w98-2")
            let shortHeight = hud.askSize.height
            try? FileManager.default.removeItem(atPath: askPath)
            reach { !self.hud.askPanel.isVisible }
            // Assert
            expect.equal([readingOpened, shortOpened], [true, true], "both cards came up with both answers enabled")
            expect.isTrue(size.height > 58 && extras.maxY <= label.minY, found: "a card \(size.width) × \(size.height), buttons up to \(extras.maxY), text from \(label.minY)",
                          expected: "two rows: the buttons under the question")
            expect.equal(extras.minX, label.minX, "x of the feedback buttons and of the question's text")
            expect.isTrue(no.minX - extras.maxX >= 20, found: "\(no.minX - extras.maxX) pt between the feedback buttons and 中断", expected: "20 pt or more")
            expect.near(Double(ok.maxX), Double(size.width - 14), within: 0.01, "the right edge of 次へ")
            expect.near(Double(extras.midY), Double(ok.midY), within: 0.01, "the middle of the feedback buttons, against 次へ's")
            expect.near(Double(no.midY), Double(ok.midY), within: 0.01, "the middle of 中断, against 次へ's")
            expect.equal(shortHeight, 58, "the height of a short card without feedback buttons")
        }

        // Value: protects=issue 84, the user could not tell whether a press had registered (nothing changed for three to
        //   five seconds): right after 次へ on a reading card, with no dw waiting and then with one, the bar says 「次へ」を送信中…; once the
        //   session took it (bridge/ack), that it arrived and the HUD waits for the agent; at the agent's first reaction
        //   (bridge/tool-at) the line goes and the bar says the agent's own line again;
        //   fails_when=pendingStatus says nothing for a press of an answer or a message, keeps saying 送信中 after the
        //   ack (a message) or after dw took the answer file (an answer), or keeps its line after the agent reacted;
        //   why_new=only Stop's delivery was read (W70, W71);
        //   seam=bridge/ack and bridge/tool-at written as the Bridge writes them; the card's own button; the bar's line read back;
        //   no_claim=the progress line's width and colour, or rejection of a control ack for a message (U141)
        report.test("W122", "after 次へ the bar says the press is on its way, then that it arrived, and the line goes at the agent's first reaction") { expect in
            // Arrange: no dw waits for the card
            for path in [askWaiterPath, askHeldPath, askPlaygroundPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let opened = openCard(readingCard("w122-1", 21), id: "w122-1")
            // Act: 次へ
            hud.askOK.performClick(nil)
            let way = pendingWay()
            let sending = hud.label.stringValue
            // Act: the Bridge handed it to the session
            spin(0.05)
            Session.ack("inbox")
            reach { self.hud.pendingInput?.delivered != nil && self.hud.label.stringValue != sending }
            let arrived = hud.label.stringValue
            // Act: the agent's first tool call
            spin(0.05)
            try? "\(Int(Date().timeIntervalSince1970 * 1000))\n".write(toFile: toolAtPath, atomically: true, encoding: .utf8)
            let gone = reach { self.hud.pendingInput == nil }
            let after = hud.label.stringValue
            try? FileManager.default.removeItem(atPath: toolAtPath)
            // Arrange: now a dw waits for the next card (this process stands in for it)
            waitAsThisProcess(for: "w122-2")
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let openedWaited = openCard(readingCard("w122-2", 21), id: "w122-2")
            // Act: 次へ, then dw takes the answer, then the agent's first tool call
            hud.askOK.performClick(nil)
            let wayWaited = pendingWay()
            let sendingWaited = hud.label.stringValue
            spin(0.05)
            removeAnswerFiles()
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            reach { self.hud.pendingInput?.delivered != nil && self.hud.label.stringValue != sendingWaited }
            let arrivedWaited = hud.label.stringValue
            spin(0.05)
            try? "\(Int(Date().timeIntervalSince1970 * 1000))\n".write(toFile: toolAtPath, atomically: true, encoding: .utf8)
            let goneWaited = reach { self.hud.pendingInput == nil }
            try? FileManager.default.removeItem(atPath: toolAtPath)
            // Assert
            expect.equal(opened, true, "the reading card came up with both answers enabled")
            expect.equal(way, "message", "how 次へ travels with no dw waiting")
            expect.equal(sending, "「次へ」を送信中…", "the bar's line right after 次へ")
            expect.equal(arrived, "「次へ」が Claude Code に届きました。応答を待っています…", "the bar's line once the session took the press")
            expect.equal(gone, true, "the press is done once the agent called a tool")
            expect.isTrue(!after.hasPrefix("「次へ」"), found: "the bar's line after the agent's first tool call: \(after)", expected: "the agent's own line again")
            expect.equal(openedWaited, true, "the second reading card came up with both answers enabled")
            expect.equal(wayWaited, "answer", "how 次へ travels with a dw waiting")
            expect.equal(sendingWaited, "「次へ」を送信中…", "the bar's line right after 次へ with a dw waiting")
            expect.equal(arrivedWaited, "「次へ」が Claude Code に届きました。応答を待っています…", "the bar's line once dw took the answer")
            expect.equal(goneWaited, true, "the answer is done once the agent called a tool")
        }

        // Value: protects=issue 84, the hand button orange on the desktop where the card was not, grey where it was: the
        //   running bar's hand button is lit with no dot while the card is on screen; once a press put the card away it is
        //   unlit and carries the dot of a question that waits; pressed again, the card comes back and the button is lit;
        //   fails_when=updateAsk sets the button's look from anything but the card being before the user (the look
        //   inverted, or lit while the card is out of sight);
        //   why_new=U262 and U264 hold the parked strip and the button's action, not its look;
        //   seam=the hand button's own action (performClick), as a click on it; the button's isActive and badgeColor;
        //   no_claim=another desktop (no case switches desktops: U327 holds that rule) and the dot's drawing
        report.test("W125", "the hand button is lit while its card is on screen, carries a dot once the card is put away, and a press brings the card back lit") { expect in
            // Arrange
            for path in [askWaiterPath, askHeldPath, askPlaygroundPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let opened = openCard("{\"buttons\":[],\"icon\":\"❓\",\"id\":\"w125-1\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"この設定で続けますか\"}", id: "w125-1")
            reach { self.hud.askButton.isActive }
            let shown = (lit: hud.askButton.isActive, dot: hud.askButton.badgeColor != nil)
            // Act: the lit button pressed puts the card away
            hud.askButton.performClick(nil)
            let away = reach { !self.hud.askPanel.isVisible && !self.hud.askButton.isActive }
            let putAway = (lit: hud.askButton.isActive, dot: hud.askButton.badgeColor != nil)
            // Act: pressed again, the card comes back
            hud.askButton.performClick(nil)
            let back = reach { self.hud.askPanel.isVisible && self.hud.askButton.isActive }
            let again = (lit: hud.askButton.isActive, dot: hud.askButton.badgeColor != nil)
            try? FileManager.default.removeItem(atPath: askPath)
            reach { !self.hud.askPanel.isVisible }
            // Assert
            expect.equal([opened, away, back], [true, true, true], "the card came up, went with the first press and came back with the second")
            expect.equal("\(shown.lit) \(shown.dot)", "true false", "lit and dot of the hand button with the card on screen")
            expect.equal("\(putAway.lit) \(putAway.dot)", "false true", "lit and dot of the hand button with the card put away")
            expect.equal("\(again.lit) \(again.dot)", "true false", "lit and dot of the hand button with the card back on screen")
        }
    }
}
