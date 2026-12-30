// The acting check's Dialog and the files it shares with `dw` (issue 71): presses and a Prompt that
// could not be written to the inbox (W92); a press on a Dialog whose `ask.json` is missing or empty (W93); an answer whose `dw` ended before taking it, one `dw` took, and a
// waiter of another Dialog (W94); presses while Stop is set, the Dialog going at Stop, and the mark of a Dialog's
// record (W95). A feedback button's press (W96, and W113 on a Dialog dw has just replaced), and a Dialog of two rows (W98). A
// press on its way and arrived (W122), and the Dialog button's look (W125, issue 84). The longest question (W509). Read from the HUD's own files and views. It runs after the late answers
// (LatePromptAnswer.swift) and before the layouts, which move the bar.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    // MARK: the Dialog's files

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

    /// Remove every `ask-answer.<id>`, as the `dw` of each Dialog would take it.
    func removeAnswerFiles() {
        for name in answerFiles() { try? FileManager.default.removeItem(atPath: "\(stateDir)/\(name)") }
    }

    /// What `ask-answer.<id>` of a Dialog holds, or "(none)" while it is missing.
    func answerFile(_ dialogID: String) -> String {
        (try? String(contentsOfFile: dialogAnswerPath(for: dialogID), encoding: .utf8)) ?? "(none)"
    }

    /// Write `ask-waiter` as `publishWaiter` (packages/dw/src/ask/waiter.ts) does, with this process standing in for the `dw` that waits for a Dialog.
    func waitAsThisProcess(for dialogID: String) {
        try? "\(ProcessInfo.processInfo.processIdentifier) \(dialogID)".write(toFile: dialogWaiterPath, atomically: true, encoding: .utf8)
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

    /// Draw the Dialog from its layers into a PNG in the scratch folder, for a person to look at.
    ///
    /// Why it exists: `screencapture` needs Screen Recording, which a CI runner may not give; the layers the
    /// window server would show are drawn here without it.
    ///
    /// @param name - File name of the picture in the scratch folder, without extension.
    private func drawDialog(as name: String) {
        guard let view = hud.dialog.panel.contentView, let layer = view.layer else { return }
        let scale = hud.dialog.panel.backingScaleFactor
        let width = Int(view.bounds.width * scale), height = Int(view.bounds.height * scale)
        guard width > 0, height > 0,
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
        // A dark backdrop, as the Dialog stands over the user's apps
        context.setFillColor(CGColor(gray: 0.2, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.scaleBy(x: scale, y: scale)
        layer.render(in: context)
        guard let image = context.makeImage() else { return }
        try? NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?
            .write(to: URL(fileURLWithPath: "\(scratch)/\(name).png"))
    }

    /// Open a Dialog from `ask.json` and wait until both of its answers can be pressed.
    ///
    /// @param json - The Dialog's `ask.json`, as `openDialog` (packages/dw/src/ask/dialog.ts) writes it.
    /// @param id - The Dialog's id, the same as in `json`.
    /// @returns Whether the Dialog came up within 5 s.
    private func openDialog(_ json: String, id: String) -> Bool {
        try? json.write(toFile: dialogPath, atomically: true, encoding: .utf8)
        return reach(within: 5) {
            self.hud.dialog.id == id && self.hud.dialog.panel.isVisible && self.hud.dialog.okButton.isEnabled && self.hud.dialog.noButton.isEnabled
        }
    }

    /// W92 to W98: presses on Dialogs, the files they share with `dw`, and the row of buttons.
    func phaseDialog() {
        defer {
            // Leave no Dialog, waiter, answer or pending press for the layouts
            for path in [dialogPath, dialogHeldPath, dialogWaiterPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            hud.dialog.answersOut.removeAll()
            try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: inboxPath)
            try? FileManager.default.removeItem(atPath: recordDirPath)
            hud.pendingInput = nil
            hud.pendingBar.removeFromSuperlayer()
            hud.refresh()
            reach { !self.hud.dialog.panel.isVisible }
        }

        // Value: protects=issue 71, point 4: with the inbox not writable, a late answer on a Dialog leaves the Dialog on
        //   screen with its ask.json, a feedback press leaves its button as it was, and a Prompt from the Mirror's Input
        //   box keeps its text; each time the bar says the press was not sent, and VoiceOver hears it; once the inbox is
        //   writable again the same answer goes through and the Dialog closes;
        //   fails_when=appendLine returns nothing (the press counts as sent and the Dialog goes, the answer lost), or a
        //   caller ignores what it returns (answerDialog, dialogExtraTapped, sendMessage);
        //   seam=bridge/inbox.jsonl made read-only (0444) for the presses; the Dialog's own buttons and the Input box's
        //   action; the bar's line, its pending line, what VoiceOver would hear and inbox.jsonl read back;
        //   no_claim=a stop whose control line could not be written (it goes by bridge/stop alone, logged)
        report.test("W92", "with the inbox not writable, a press leaves the Dialog on screen and the bar says the press was not sent") { expect in
            // Arrange: no dw process waits, and the inbox exists and cannot be written
            for path in [dialogWaiterPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            if !FileManager.default.fileExists(atPath: inboxPath) { FileManager.default.createFile(atPath: inboxPath, contents: nil) }
            let reading = "{\"buttons\":[\"読んでいます\"],\"icon\":\"🙋\",\"id\":\"w92-1\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"ページ 5 を読んでください\"}"
            let opened = openDialog(reading, id: "w92-1")
            let beforeAll = inboxLines().count
            try? FileManager.default.setAttributes([.posixPermissions: 0o444], ofItemAtPath: inboxPath)
            spoken.removeAll()
            // Act: the first answer, with no dw waiting
            hud.dialog.okButton.performClick(nil)
            let answerLine = hud.sentenceLabel.stringValue
            let dialogAfterAnswer = (hud.dialog.id, hud.dialog.panel.isVisible, (try? String(contentsOfFile: dialogPath, encoding: .utf8))?.contains("w92-1") ?? false)
            // Act: the feedback button
            let feedback = hud.dialog.extras.arrangedSubviews.compactMap { $0 as? CapsuleButton }.first
            feedback?.performClick(nil)
            let feedbackLine = hud.sentenceLabel.stringValue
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
            hud.dialog.okButton.performClick(nil)
            let appendedAfter = Array(inboxLines().dropFirst(beforeAll))
            let closedAfter = reach { !self.hud.dialog.panel.isVisible }
            // Assert
            expect.equal(opened, true, "the Next dialog came up with both answers enabled")
            expect.equal(answerLine, "「次へ」を送れませんでした。もう一度押してください", "the bar's line after 次へ with the inbox not writable")
            expect.equal("\(dialogAfterAnswer.0) \(dialogAfterAnswer.1) \(dialogAfterAnswer.2)", "w92-1 true true",
                         "the Dialog's id, the Dialog on screen, and ask.json holding it, after 次へ with the inbox not writable")
            expect.equal(feedbackLine, "「読んでいます」を送れませんでした。もう一度押してください", "the bar's line after 読んでいます with the inbox not writable")
            expect.equal("\(feedbackAfterPress.0) \(feedbackAfterPress.1)", "読んでいます true", "the feedback button's label and state after its press with the inbox not writable")
            expect.equal(promptLine, "「メッセージ」を送れませんでした。もう一度押してください", "the bar's pending line after a Prompt with the inbox not writable")
            expect.equal(draftAfterSend, "この関数は何を返しますか", "the Input box after a Prompt with the inbox not writable")
            expect.equal(heard.filter { $0.hasSuffix("もう一度押してください") }.count, 3, "lines VoiceOver would hear that say a press was not sent")
            expect.equal(appendedWhileReadOnly, 0, "inbox lines added while it was not writable")
            expect.equal(appendedAfter, ["[HUD] 🙋 ページ 5 を読んでください → 「次へ」を押しました"], "inbox lines after 次へ once the inbox is writable again")
            expect.equal(closedAfter, true, "the Dialog closed after 次へ once the inbox is writable again")
        }

        // Value: protects=issue 71, point 8: a press on a Dialog whose ask.json dw has removed reaches the inbox as a late
        //   answer and makes no ask.json; a press on a Dialog whose ask.json is empty (a writer cut short) reaches the inbox
        //   and leaves the empty file where it was, and the HUD keeps no copy under its held name;
        //   fails_when=answerDialog takes a missing or an empty ask.json for the Dialog pressed (the empty file goes, or an
        //   answer is written), makes a file, or leaves its held copy behind (the take by rename without its put-back);
        //   why_new=W90 and W91 press with ask.json holding a Dialog (another one, or the one pressed); U274 holds the route
        //   of a missing ask.json but not the read of the file in answerDialog;
        //   seam=ask.json removed or emptied on this thread right before the press, so no 0.25 s refresh runs in between;
        //   inbox.jsonl, ask.json and the held name read back;
        //   no_claim=who empties ask.json (dw writes it by rename since issue 71); a Dialog the HUD shows for an empty file
        //   (it shows none: the file does not parse)
        report.test("W93", "a press on a Dialog whose ask.json is missing or empty reaches the inbox and leaves the file as it was") { expect in
            // Arrange: no dw process waits
            for path in [dialogWaiterPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            let dialog = { (id: String, text: String) in
                "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"\(id)\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"\(text)\"}"
            }
            // Act: dw removes ask.json, and the user presses the Dialog before the HUD's next refresh
            let missingOpened = openDialog(dialog("w93-1", "このまま進めますか"), id: "w93-1")
            let beforeMissing = inboxLines().count
            try? FileManager.default.removeItem(atPath: dialogPath)
            hud.dialog.okButton.performClick(nil)
            let missingAppended = Array(inboxLines().dropFirst(beforeMissing))
            let fileAfterMissing = FileManager.default.fileExists(atPath: dialogPath)
            let heldAfterMissing = FileManager.default.fileExists(atPath: dialogHeldPath)
            let missingClosed = reach { !self.hud.dialog.panel.isVisible }
            // Act: ask.json is emptied, and the user presses the Dialog before the HUD's next refresh. One double-click
            // interval first: the press on the withdrawn Dialog passes the presses within it over
            spin(NSEvent.doubleClickInterval + 0.1)
            let emptyOpened = openDialog(dialog("w93-2", "この変更を送りますか"), id: "w93-2")
            let beforeEmpty = inboxLines().count
            FileManager.default.createFile(atPath: dialogPath, contents: Data())
            hud.dialog.noButton.performClick(nil)
            let emptyAppended = Array(inboxLines().dropFirst(beforeEmpty))
            let sizeAfterEmpty = (try? FileManager.default.attributesOfItem(atPath: dialogPath))?[.size] as? NSNumber
            let heldAfterEmpty = FileManager.default.fileExists(atPath: dialogHeldPath)
            let answerWritten = !answerFiles().isEmpty
            // Assert
            expect.equal([missingOpened, emptyOpened], [true, true], "both Dialogs came up with both answers enabled")
            expect.equal(missingAppended, ["[HUD] ❓ このまま進めますか → 「続ける」を押しました"], "inbox lines after the press with ask.json missing")
            expect.equal([fileAfterMissing, heldAfterMissing], [false, false], "ask.json, and the held copy, after the press with ask.json missing")
            expect.equal(missingClosed, true, "the Dialog closed after the press with ask.json missing")
            expect.equal(emptyAppended, ["[HUD] ❓ この変更を送りますか → 「キャンセル」を押しました"], "inbox lines after the press with ask.json empty")
            expect.equal(sizeAfterEmpty?.intValue, 0, "the size of ask.json after the press with ask.json empty")
            expect.equal([heldAfterEmpty, answerWritten], [false, false], "the held copy, and an answer file, after the press with ask.json empty")
        }

        // Value: protects=issue 71, point 1: an answer written for a waiting dw that ends without taking it (killed, or
        //   out of its wait because a message arrived) reaches the inbox once, as a late answer, at a later refresh, and
        //   its file goes; while that dw lives the answer stays for it; an answer dw takes sends nothing more; a waiter
        //   that names another Dialog does not count, and the press goes to the inbox at once;
        //   fails_when=the HUD looks at the waiter only before it writes (the answer of a dw that ended stays for good),
        //   takes back an answer dw took or still waits for (sent twice), or counts a waiter of any Dialog (the answer is
        //   written for a dw that waits for another Dialog);
        //   why_new=W87, W90 and W91 hand the answer to a waiter that never ends, and remove the file themselves;
        //   seam=/bin/sleep stands in for dw: its pid and the Dialog in ask-waiter, ended with SIGTERM; the Dialog's own
        //   buttons pressed; inbox.jsonl and the answer files read back;
        //   no_claim=dw's side of the race between its rename and the HUD's removal (packages/dw)
        report.test("W94", "an answer whose dw ended before taking it reaches the inbox once, one dw took sends nothing more, and a waiter of another Dialog does not count") { expect in
            // Arrange: W93's last press was on a Dialog it had emptied, which passes presses over for one double-click interval
            for path in [dialogWaiterPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let dialog = { (id: String, text: String) in
                "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"\(id)\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"\(text)\"}"
            }
            // Act: dw waits for w94-1, the user presses, and dw ends before it takes the answer
            let firstDW = standInForDW()
            try? "\(firstDW?.processIdentifier ?? 0) w94-1".write(toFile: dialogWaiterPath, atomically: true, encoding: .utf8)
            let firstOpened = openDialog(dialog("w94-1", "このファイルを消しますか"), id: "w94-1")
            let beforeFirst = inboxLines().count
            hud.dialog.okButton.performClick(nil)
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
            try? FileManager.default.removeItem(atPath: dialogWaiterPath)
            // Act: dw waits for w94-2 and takes the answer, then ends as dw does (its line in ask-waiter goes)
            let secondDW = standInForDW()
            try? "\(secondDW?.processIdentifier ?? 0) w94-2".write(toFile: dialogWaiterPath, atomically: true, encoding: .utf8)
            let secondOpened = openDialog(dialog("w94-2", "この変更を送りますか"), id: "w94-2")
            let beforeSecond = inboxLines().count
            hud.dialog.okButton.performClick(nil)
            let secondWritten = answerFile("w94-2")
            removeAnswerFiles()
            try? FileManager.default.removeItem(atPath: dialogWaiterPath)
            secondDW?.terminate()
            secondDW?.waitUntilExit()
            spin(0.6)
            let secondAppended = Array(inboxLines().dropFirst(beforeSecond))
            // Act: the dw that waits names another Dialog than the one on screen
            let otherDW = standInForDW()
            try? "\(otherDW?.processIdentifier ?? 0) w94-other".write(toFile: dialogWaiterPath, atomically: true, encoding: .utf8)
            let thirdOpened = openDialog(dialog("w94-3", "このまま進めますか"), id: "w94-3")
            let beforeThird = inboxLines().count
            hud.dialog.okButton.performClick(nil)
            let thirdAppended = Array(inboxLines().dropFirst(beforeThird))
            let thirdFiles = answerFiles()
            otherDW?.terminate()
            otherDW?.waitUntilExit()
            try? FileManager.default.removeItem(atPath: dialogWaiterPath)
            // Assert
            expect.equal([firstOpened, secondOpened, thirdOpened], [true, true, true], "the three Dialogs came up with both answers enabled")
            expect.equal([routeAfterPress, answerAfterPress], ["answer", "w94-1 ok"], "the pending route, and ask-answer.w94-1, right after the press with dw waiting")
            expect.equal("\(whileDWLives.0) / \(whileDWLives.1)", "w94-1 ok / 0", "ask-answer.w94-1, and the inbox lines added, 0.6 s later with dw still alive")
            expect.equal(takenBack, true, "ask-answer.w94-1 gone and an inbox line added within 3 s of dw's end")
            expect.equal(firstAppended, ["[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"], "inbox lines after dw ended without taking the answer")
            expect.equal(routeAfterTakeBack, "message", "the pending route after the answer was taken back")
            expect.equal(secondWritten, "w94-2 ok", "ask-answer.w94-2 right after the press with dw waiting")
            expect.equal(secondAppended, [], "inbox lines after dw took the answer and ended")
            expect.equal(thirdAppended, ["[HUD] ❓ このまま進めますか → 「続ける」を押しました"], "inbox lines after a press with the waiter of another Dialog")
            expect.equal(thirdFiles, [], "answer files after a press with the waiter of another Dialog")
        }

        // Value: protects=issue 83, a pressed answer whose waiter ends while the inbox is read-only
        //   fails_when=the press vanishes, repeats or replaces a newer Prompt's failure on the bar
        //   seam=the Dialog button, an actual 0444 inbox, the pending input and the files after refresh
        //   no_claim=the Bridge accepting the line after it reaches the inbox;
        //   detail=a failed inbox append keeps the answer in `ask-answer.<id>.pending`; The next refresh after the
        //   inbox becomes writable sends it once and preserves a newer Prompt's failure
        report.test("W217", "an answer waits for a writable inbox, goes out once and leaves a newer Prompt's not-sent line") { expect in
            // Arrange
            spin(NSEvent.doubleClickInterval + 0.1)
            waitAsThisProcess(for: "w217")
            let opened = openDialog(#"{"buttons":[],"icon":"❓","id":"w217","no":"中断","ok":"続ける","text":"先に進みますか"}"#, id: "w217")
            let before = inboxLines().count
            hud.dialog.okButton.performClick(nil)
            let answer = answerFile("w217")
            let files = FileManager.default
            try? files.setAttributes([.posixPermissions: 0o444], ofItemAtPath: inboxPath)
            defer { try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath) }

            // Act: dw leaves its answer. Two refreshes fail, then the user tries a different Prompt.
            try? files.removeItem(atPath: dialogWaiterPath)
            hud.refresh()
            hud.refresh()
            let retained = answerFiles().map { (try? String(contentsOfFile: "\(stateDir)/\($0)", encoding: .utf8)) ?? "" }
            let failed = hud.pendingInput?.notSent == true && hud.pendingInput?.label == "続ける"
            let recovery = hud.sentenceLabel.stringValue
            let early = inboxLines().count - before
            hud.noteNotSent("新しい入力")
            let newer = hud.pendingInput?.at
            hud.refresh()
            let stillNewer = hud.pendingInput?.at == newer && hud.pendingInput?.label == "新しい入力"
            try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath)
            hud.refresh()
            hud.refresh()

            // Assert
            expect.equal(opened, true, "the Dialog opened")
            expect.equal(answer, "w217 ok", "the waiting dw had an answer")
            expect.equal(retained, ["w217 ok"], "the answer file survives failed appends")
            expect.equal(early, 0, "no early delivery")
            expect.equal(failed, true, "the bar reports the failed answer")
            expect.equal(recovery, "「続ける」を送れませんでした。自動で再送します", "a saved answer needs no second press")
            expect.equal(stillNewer, true, "the failed retry keeps the newer status")
            expect.equal(hud.sentenceLabel.stringValue.hasPrefix("「新しい入力」を送れませんでした"), true, "the visible failure after retry")
            expect.equal(hud.lastSymbol, "exclamationmark.triangle.fill", "warning symbol")
            expect.equal(hud.pendingInput?.at == newer && hud.pendingInput?.notSent == true, true, "the successful retry keeps the newer status")
            expect.equal(Array(inboxLines().dropFirst(before)), ["[HUD] ❓ 先に進みますか → 「続ける」を押しました"], "one late answer")
            expect.equal(answerFiles(), [], "the answer file is gone after delivery")
        }

        // Value: protects=issue 126: every control of the Dialog whose press goes into the Bridge's inbox is remembered
        //   with the text of its line and where the line ends, so that a delivery the Bridge gives up is said with that
        //   control's words: a feedback button, an answer nobody waited for, and an answer taken back from a dw that ended;
        //   and the line of a failure stays on the bar when the HUD takes an answer back on its own;
        //   fails_when=a control writes its line without remembering it (its failure is never said: the outside review
        //   of the fix took the three calls out and every case stayed green), remembers another place than its
        //   line's end (the Bridge's record names the line by it), or the answer the HUD takes back takes the line of
        //   another input's failure off the bar before the user saw it (CodeRabbit on pull request 138);
        //   why_new=W177 sends from the Input box, and stands in for a button by calling what the button calls;
        //   seam=the Dialog's own buttons; bridge/inbox-failed.json written as the Bridge writes it; HUD.updatePending
        //   called as the 30 Hz timer calls it;
        //   no_claim=that the Bridge writes the record (hooks/register.test.ts);
        //   detail=a feedback button, a late answer and an answer taken back are remembered with their line's text and
        //   end (`HUD.rememberSent`), and a failure of each is said on the bar with its own words; CodeRabbit on #138:
        //   the answer taken back took the line off the bar
        report.test("W178", "a feedback button, a late answer and an answer taken back are remembered with their line's end, and a failure of each is said with its words") { expect in
            // Arrange: no dw waits, and nothing is remembered
            for path in [dialogWaiterPath, dialogHeldPath, bridgeInboxFailedPath] { try? FileManager.default.removeItem(atPath: path) }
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
            let reading = "{\"buttons\":[\"読んでいます\"],\"icon\":\"🙋\",\"id\":\"w178-1\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"ページ 7 を読んでください\"}"
            let opened = openDialog(reading, id: "w178-1")
            // Act: the feedback button
            hud.dialog.extras.arrangedSubviews.compactMap { $0 as? CapsuleButton }.first?.performClick(nil)
            let feedbackLine = inboxLines().last ?? "(none)"
            let feedbackEnd = inboxSize()
            let feedbackRemembered = remembered()
            // Act: the first answer with no dw waiting: a late answer
            hud.dialog.okButton.performClick(nil)
            let lateLine = inboxLines().last ?? "(none)"
            let lateEnd = inboxSize()
            let lateRemembered = remembered()
            // Arrange: a dw waits for the next Dialog
            spin(NSEvent.doubleClickInterval + 0.1)
            let dw = standInForDW()
            try? "\(dw?.processIdentifier ?? 0) w178-2".write(toFile: dialogWaiterPath, atomically: true, encoding: .utf8)
            let question = "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"w178-2\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"このファイルを消しますか\"}"
            let openedSecond = openDialog(question, id: "w178-2")
            let beforeTakeBack = inboxLines().count
            // Act: the press goes to the waiting dw, and the Bridge gives the button's line up
            hud.dialog.okButton.performClick(nil)
            bridgeGaveUp(text: feedbackLine, lineEnd: feedbackEnd)
            let afterFeedbackFailed = [hud.sentenceLabel.stringValue, hud.pendingInput?.label ?? "(none)"]
            // Act: dw ends before it takes the answer, and the HUD takes the answer back into the inbox on its own
            dw?.terminate()
            dw?.waitUntilExit()
            let takenBack = reach { self.inboxLines().count > beforeTakeBack }
            let takeBackLine = inboxLines().last ?? "(none)"
            let takeBackEnd = inboxSize()
            let takeBackRemembered = remembered()
            let afterTakeBack = [hud.sentenceLabel.stringValue, hud.pendingInput?.label ?? "(none)", pendingWay()]
            try? FileManager.default.removeItem(atPath: dialogWaiterPath)
            // Act: the Bridge gives the late answer's line up, then the line of the answer taken back
            bridgeGaveUp(text: lateLine, lineEnd: lateEnd)
            let afterLateFailed = [hud.sentenceLabel.stringValue, hud.pendingInput?.label ?? "(none)"]
            bridgeGaveUp(text: takeBackLine, lineEnd: takeBackEnd)
            let afterTakeBackFailed = [hud.sentenceLabel.stringValue, hud.pendingInput?.label ?? "(none)"]
            hud.sentInputs = []
            hud.notDeliveredNotice = nil
            try? FileManager.default.removeItem(atPath: bridgeInboxFailedPath)
            // Assert
            /// The bar's line for an input that did not arrive.
            func notArrived(_ label: String) -> String { "「\(label)」を送れませんでした。Mirror から伝えてください" }
            expect.equal([opened, openedSecond, takenBack], [true, true, true], "the two Dialogs came up, and the answer was taken back into the inbox")
            expect.equal(feedbackRemembered, "読んでいます | \(feedbackLine) | \(feedbackEnd)", "what is remembered of the feedback button's press: its words, its line and the line's end")
            expect.equal(lateRemembered, "次へ | \(lateLine) | \(lateEnd)", "what is remembered of the late answer")
            expect.equal(takeBackRemembered, "続ける | \(takeBackLine) | \(takeBackEnd)", "what is remembered of the answer taken back")
            expect.equal([feedbackLine, lateLine, takeBackLine],
                         ["[HUD] フィードバック「読んでいます」（Dialog「🙋 ページ 7 を読んでください」は開いたままです）",
                          "[HUD] 🙋 ページ 7 を読んでください → 「次へ」を押しました", "[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"],
                         "the three lines the controls wrote into the inbox")
            expect.equal(afterFeedbackFailed, [notArrived("読んでいます"), "続ける"],
                         "the bar's line and the input it follows after the button's line was given up: the answer pressed since keeps its progress")
            expect.equal(afterTakeBack, [notArrived("読んでいます"), "続ける", "message"],
                         "the bar's line, the input it follows and its way after the HUD took the answer back on its own: the line of the failure stays")
            expect.equal(afterLateFailed, [notArrived("次へ"), "続ける"], "the bar's line and the input it follows after the late answer's line was given up")
            expect.equal(afterTakeBackFailed, [notArrived("続ける"), "(none)"], "the bar's line and the input it follows after the line of the answer taken back was given up")
        }

        // Value: protects=issue 71, point 2: while Stop is set, a press on the Dialog's answers or on a feedback button
        //   sends nothing and writes nothing, and the Dialog goes at the HUD's next look, its ask.json with it, so no press
        //   of a question asked before the Stop reaches the agent; a Dialog the HUD had not shown is left for after the
        //   Stop; the inbox line of a Dialog's press carries "Dialog": true for the Bridge, and a Prompt's does not;
        //   fails_when=answerDialog or dialogExtraTapped do not look at bridge/stop (the press goes to the inbox, and a Bridge
        //   that does not drop it lifts Stop), updateDialog keeps the Dialog on screen while stopped or removes a Dialog it never
        //   showed, or the Dialog's record lacks the mark;
        //   seam=bridge/stop written as the Stop button does, the buttons pressed before the HUD's next refresh;
        //   inbox.jsonl read back as records;
        //   no_claim=how the Bridge handles the mark (hooks/register.test.ts)
        report.test("W95", "while Stop is set the Dialog's buttons send nothing, and the Dialog goes with its ask.json") { expect in
            // Arrange: no dw process waits; a Next dialog is on screen
            for path in [dialogWaiterPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let reading = { (id: String) in
                "{\"buttons\":[\"読んでいます\"],\"icon\":\"🙋\",\"id\":\"\(id)\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"ページ 6 を読んでください\"}"
            }
            let opened = openDialog(reading("w95-1"), id: "w95-1")
            let before = inboxRecords().count
            // Act: Stop, and presses before the HUD's next refresh
            Session.stop(true)
            hud.dialog.okButton.performClick(nil)
            (hud.dialog.extras.arrangedSubviews.first as? NSButton)?.performClick(nil)
            let addedWhileStopped = inboxRecords().count - before
            let filesWhileStopped = answerFiles()
            let dialogGone = reach { !self.hud.dialog.panel.isVisible && !FileManager.default.fileExists(atPath: dialogPath) }
            // Act: a Dialog the HUD has not shown, written while stopped
            try? reading("w95-2").write(toFile: dialogPath, atomically: true, encoding: .utf8)
            spin(0.6)
            let unshownWhileStopped = (FileManager.default.fileExists(atPath: dialogPath), hud.dialog.panel.isVisible)
            // Act: Stop lifted, the Dialog shows; its answer and a Prompt go to the inbox
            Session.stop(false)
            let shownAfter = openDialog(reading("w95-2"), id: "w95-2")
            hud.dialog.okButton.performClick(nil)
            hud.submitPrompt("この行は何をしますか")
            let records = Array(inboxRecords().dropFirst(before))
            // Assert
            expect.equal(opened, true, "the Next dialog came up with both answers enabled")
            expect.equal(addedWhileStopped, 0, "inbox lines added by presses while Stop was set")
            expect.equal(filesWhileStopped, [], "answer files written by presses while Stop was set")
            expect.equal(dialogGone, true, "the Dialog off screen and its ask.json gone within 3 s of Stop")
            expect.equal("\(unshownWhileStopped.0) \(unshownWhileStopped.1)", "true false", "ask.json there, and a Dialog on screen, for a Dialog written while stopped")
            expect.equal(shownAfter, true, "that Dialog came up once Stop was lifted")
            expect.equal(records.map { ($0["text"] as? String) ?? "" },
                         ["[HUD] 🙋 ページ 6 を読んでください → 「次へ」を押しました", "この行は何をしますか"],
                         "inbox lines after Stop was lifted")
            expect.equal(records.map { ($0["card"] as? Bool).map(String.init) ?? "(none)" }, ["true", "(none)"],
                         "the Dialog mark of the answer's record and of the Prompt's")
        }

        let nextDialog = { (id: String, page: Int, buttons: [String]) in
            let labels = buttons.map { "\"\($0)\"" }.joined(separator: ",")
            return "{\"buttons\":[\(labels)],\"icon\":\"🙋\",\"id\":\"\(id)\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"ページ \(page) を読んでください\"}"
        }

        // Value: protects=a press on 読んでいます tells the agent and answers nothing: the Dialog stays open, one line goes to the inbox
        //   and one to the journal, and the button reads ✓ 読んでいます for its 4 s, then 読んでいます again, to be pressed anew;
        //   fails_when=dialogExtraTapped takes the press for an answer, sends more than its one line, writes no journal line, the
        //   button keeps its ✓ or stays disabled, or the timer of a press on the Dialog before lets it be pressed again too early;
        //   seam=a scratch record folder in record_dir for the journal; the Dialog's own button pressed; inbox.jsonl and
        //   journal.md read back;
        //   no_claim=what the agent does with the message
        report.test("W96", "読んでいます on a Next dialog leaves the Dialog open, sends one line and a journal line, and shows ✓ until its timer lets it be pressed again") { expect in
            // Arrange: no dw process waits; the walkthrough records into a scratch folder
            for path in [dialogWaiterPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            let record = "\(scratch)/record-w96"
            try? FileManager.default.createDirectory(atPath: record, withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: "\(record)/journal.md", contents: Data())
            try? record.write(toFile: recordDirPath, atomically: true, encoding: .utf8)
            spin(NSEvent.doubleClickInterval + 0.1)
            let opened = openDialog(nextDialog("w96-1", 7, ["読んでいます"]), id: "w96-1")
            let buttons = hud.dialog.extras.arrangedSubviews.compactMap { $0 as? CapsuleButton }
            let labelsBefore = buttons.map(\.label)
            let before = inboxRecords().count
            // Act: the press
            let pressedAt = Date()
            buttons.first?.performClick(nil)
            let texts = Array(inboxRecords().dropFirst(before)).map { ($0["text"] as? String) ?? "" }
            let afterPress = "\(buttons.first?.label ?? "(none)") \(buttons.first?.isEnabled == true)"
            let dialogAfterPress = "\(hud.dialog.id) \(hud.dialog.panel.isVisible) \(FileManager.default.fileExists(atPath: dialogPath))"
            // Act: its timer runs out
            let enabledAgain = reach(within: 10) { buttons.first?.isEnabled == true }
            let took = Date().timeIntervalSince(pressedAt)
            let titleAfterTimer = buttons.first?.label ?? "(none)"
            let journal = (try? String(contentsOfFile: "\(record)/journal.md", encoding: .utf8)) ?? ""
            try? FileManager.default.removeItem(atPath: recordDirPath)
            // Act: pressed again, and 2 s later the next Dialog's own button, which the first press's timer must leave alone
            let pressedAgainAt = Date()
            buttons.first?.performClick(nil)
            spin(2)
            let openedNext = openDialog(nextDialog("w96-2", 8, ["読んでいます"]), id: "w96-2")
            let next = hud.dialog.extras.arrangedSubviews.first as? CapsuleButton
            let nextPressedAt = Date()
            next?.performClick(nil)
            spin(max(0.1, 4.5 - Date().timeIntervalSince(pressedAgainAt)))
            let nextStillWaits = next?.isEnabled == false
            let nextWaited = Date().timeIntervalSince(nextPressedAt)
            // Assert
            expect.equal([opened, openedNext], [true, true], "both Dialogs came up with both answers enabled")
            expect.isTrue(nextStillWaits || nextWaited >= 4, found: "the next Dialog's button could be pressed again after \(nextWaited) s",
                          expected: "not before its own 4 s, though the timer of the press before it ran out")
            expect.equal(labelsBefore, ["読んでいます"], "the Next dialog's feedback buttons before the press")
            expect.equal(texts, ["[HUD] フィードバック「読んでいます」（Dialog「🙋 ページ 7 を読んでください」は開いたままです）"], "inbox lines after the press")
            expect.equal(afterPress, "✓ 読んでいます false", "the button's title, and whether it can be pressed, right after the press")
            expect.equal(dialogAfterPress, "w96-1 true true", "the Dialog's id, the Dialog on screen and ask.json there, after the press")
            expect.isTrue(enabledAgain && took >= 3.9, found: "enabled \(enabledAgain) after \(took) s", expected: "enabled again after 4 s")
            expect.equal(titleAfterTimer, "読んでいます", "the button's title once its timer enabled it")
            expect.equal(journal.components(separatedBy: "\n").filter { $0.hasSuffix("💬 フィードバック「読んでいます」") }.count, 1, "journal lines of the press")
        }

        // Value: protects=issue 74: a feedback press on a Next dialog that dw replaced a moment before (ask.json holds the
        //   next Dialog, the HUD still shows this one) names the Dialog that was pressed, and the next Dialog shows nothing of it;
        //   fails_when=the press takes its question from ask.json, or the next Dialog's button reads ✓ or cannot be pressed;
        //   seam=ask.json written for the next Dialog and the button pressed in the same turn of the run loop, before any
        //   refresh; inbox.jsonl and the next Dialog's button read back;
        //   no_claim=the Dialog dw replaced in place under one id (W90)
        report.test("W113", "読んでいます pressed on a Dialog dw has just replaced names that Dialog, and the next Dialog's button shows nothing of the press") { expect in
            // Arrange: no dw process waits; the first Dialog is up
            for path in [dialogWaiterPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let opened = openDialog(nextDialog("w113-1", 10, ["読んでいます"]), id: "w113-1")
            let before = inboxRecords().count
            // Act: dw's next Dialog lands, and the press comes before the HUD has looked
            let pressed = hud.dialog.extras.arrangedSubviews.last as? NSButton
            try? nextDialog("w113-2", 11, ["読んでいます"]).write(toFile: dialogPath, atomically: true, encoding: .utf8)
            pressed?.performClick(nil)
            let texts = Array(inboxRecords().dropFirst(before)).map { ($0["text"] as? String) ?? "" }
            let nextShown = reach { self.hud.dialog.id == "w113-2" && self.hud.dialog.panel.isVisible && self.hud.dialog.okButton.isEnabled }
            let next = hud.dialog.extras.arrangedSubviews.last as? CapsuleButton
            // Assert
            expect.equal(opened, true, "the first Next dialog came up")
            expect.equal(texts, ["[HUD] フィードバック「読んでいます」（Dialog「🙋 ページ 10 を読んでください」は開いたままです）"], "the press's message")
            expect.equal(nextShown, true, "the next Dialog on screen")
            expect.equal("\(next?.label ?? "(none)") \(next?.isEnabled == true)", "読んでいます true", "the next Dialog's button, and whether it can be pressed")
        }

        // Value: protects=issue 74: a Next dialog with its two answers and two feedback buttons takes two rows for a
        //   question of everyday length; there the feedback buttons stand at the left edge of the text and the answers at
        //   the right edge, at least 20 pt apart, all four on one line under the question; a short question without
        //   feedback buttons keeps one row of 58 pt; the Dialog of two rows is captured (two-row-dialog.png by screencapture
        //   when the window server allows it, two-row-dialog-layers.png drawn from its layers) for a person to look at;
        //   fails_when=Dialog.layout keeps the feedback buttons beside the answers on two rows, or makes the Dialog narrower than
        //   its row of buttons needs;
        //   seam=ask.json written as dw ask writes it; the frames of the Dialog's own views read back;
        //   no_claim=how the Dialog looks: the captures are for a person, and nothing compares them here
        report.test("W98", "a Next dialog on two rows has its feedback buttons under the text's left edge and its answers at the right, 20 pt apart or more") { expect in
            // Arrange
            for path in [dialogWaiterPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            // Act: a Next dialog
            let readingOpened = openDialog(nextDialog("w98-1", 3, ["読んでいます", "もう一度説明"]), id: "w98-1")
            let size = hud.dialog.size
            let label = hud.dialog.label.frame, extras = hud.dialog.extras.frame, no = hud.dialog.noButton.frame, ok = hud.dialog.okButton.frame
            _ = capture(hud.dialog.panel, as: "two-row-dialog")
            drawDialog(as: "two-row-dialog-layers")
            // Act: a short question without feedback buttons
            let short = "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"w98-2\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"消しますか\"}"
            let shortOpened = openDialog(short, id: "w98-2")
            let shortHeight = hud.dialog.size.height
            try? FileManager.default.removeItem(atPath: dialogPath)
            reach { !self.hud.dialog.panel.isVisible }
            // Assert
            expect.equal([readingOpened, shortOpened], [true, true], "both Dialogs came up with both answers enabled")
            expect.isTrue(size.height > 58 && extras.maxY <= label.minY, found: "a Dialog \(size.width) × \(size.height), buttons up to \(extras.maxY), text from \(label.minY)",
                          expected: "two rows: the buttons under the question")
            expect.equal(extras.minX, label.minX, "x of the feedback buttons and of the question's text")
            expect.isTrue(no.minX - extras.maxX >= 20, found: "\(no.minX - extras.maxX) pt between the feedback buttons and 中断", expected: "20 pt or more")
            expect.near(Double(ok.maxX), Double(size.width - 14), within: 0.01, "the right edge of 次へ")
            expect.near(Double(extras.midY), Double(ok.midY), within: 0.01, "the middle of the feedback buttons, against 次へ's")
            expect.near(Double(no.midY), Double(ok.midY), within: 0.01, "the middle of 中断, against 次へ's")
            expect.equal(shortHeight, 58, "the height of a short Dialog without feedback buttons")
        }

        // Value: protects=issue 84, the user could not tell whether a press had registered (nothing changed for three to
        //   five seconds): right after 次へ on a Next dialog, with no dw waiting and then with one, the bar says 「次へ」を送信中…; once the
        //   session took it (bridge/ack), that it arrived and the HUD waits for the agent; at the agent's first reaction
        //   (bridge/tool-at) the line goes and the bar says the agent's own line again;
        //   fails_when=pendingStatus says nothing for a press of an answer or a message, keeps saying 送信中 after the
        //   ack (a message) or after dw took the answer file (an answer), or keeps its line after the agent reacted;
        //   why_new=only Stop's delivery was read (W70, W71);
        //   seam=bridge/ack and bridge/tool-at written as the Bridge writes them; the Dialog's own button; the bar's line read back;
        //   no_claim=the progress line's width and colour, or rejection of a control ack for a message (U141)
        report.test("W122", "after 次へ the bar says the press is on its way, then that it arrived, and the line goes at the agent's first reaction") { expect in
            // Arrange: no dw waits for the Dialog
            for path in [dialogWaiterPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let opened = openDialog(nextDialog("w122-1", 21, ["読んでいます"]), id: "w122-1")
            // Act: 次へ
            hud.dialog.okButton.performClick(nil)
            let way = pendingWay()
            let sending = hud.sentenceLabel.stringValue
            // Act: the Bridge handed it to the session
            spin(0.05)
            Session.ack("inbox")
            reach { self.hud.pendingInput?.delivered != nil && self.hud.sentenceLabel.stringValue != sending }
            let arrived = hud.sentenceLabel.stringValue
            // Act: the agent's first tool call
            spin(0.05)
            try? "\(Int(Date().timeIntervalSince1970 * 1000))\n".write(toFile: toolAtPath, atomically: true, encoding: .utf8)
            let gone = reach { self.hud.pendingInput == nil }
            let after = hud.sentenceLabel.stringValue
            try? FileManager.default.removeItem(atPath: toolAtPath)
            // Arrange: now a dw waits for the next Dialog (this process stands in for it)
            waitAsThisProcess(for: "w122-2")
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let openedWaited = openDialog(nextDialog("w122-2", 21, ["読んでいます"]), id: "w122-2")
            // Act: 次へ, then dw takes the answer, then the agent's first tool call
            hud.dialog.okButton.performClick(nil)
            let wayWaited = pendingWay()
            let sendingWaited = hud.sentenceLabel.stringValue
            spin(0.05)
            removeAnswerFiles()
            try? FileManager.default.removeItem(atPath: dialogWaiterPath)
            reach { self.hud.pendingInput?.delivered != nil && self.hud.sentenceLabel.stringValue != sendingWaited }
            let arrivedWaited = hud.sentenceLabel.stringValue
            spin(0.05)
            try? "\(Int(Date().timeIntervalSince1970 * 1000))\n".write(toFile: toolAtPath, atomically: true, encoding: .utf8)
            let goneWaited = reach { self.hud.pendingInput == nil }
            try? FileManager.default.removeItem(atPath: toolAtPath)
            // Assert
            expect.equal(opened, true, "the Next dialog came up with both answers enabled")
            expect.equal(way, "message", "how 次へ travels with no dw waiting")
            expect.equal(sending, "「次へ」を送信中…", "the bar's line right after 次へ")
            expect.equal(arrived, "「次へ」が Claude Code に届きました。応答を待っています…", "the bar's line once the session took the press")
            expect.equal(gone, true, "the press is done once the agent called a tool")
            expect.isTrue(!after.hasPrefix("「次へ」"), found: "the bar's line after the agent's first tool call: \(after)", expected: "the agent's own line again")
            expect.equal(openedWaited, true, "the second Next dialog came up with both answers enabled")
            expect.equal(wayWaited, "answer", "how 次へ travels with a dw waiting")
            expect.equal(sendingWaited, "「次へ」を送信中…", "the bar's line right after 次へ with a dw waiting")
            expect.equal(arrivedWaited, "「次へ」が Claude Code に届きました。応答を待っています…", "the bar's line once dw took the answer")
            expect.equal(goneWaited, true, "the answer is done once the agent called a tool")
        }

        // Value: protects=issue 84, the Dialog button orange on the desktop where the Dialog was not, grey where it was: the
        //   running bar's Dialog button is lit with no dot while the Dialog is on screen; once a press put the Dialog away it is
        //   unlit and carries the dot of a question that waits; pressed again, the Dialog comes back and the button is lit;
        //   fails_when=updateDialog sets the button's look from anything but the Dialog being before the user (the look
        //   inverted, or lit while the Dialog is out of sight);
        //   why_new=U262 and U264 hold the parked strip and the button's action, not its look;
        //   seam=the Dialog button's own action (performClick), as a click on it; the button's isActive and badgeColor;
        //   no_claim=another desktop (no case switches desktops: U327 holds that rule) and the dot's drawing
        report.test("W125", "the Dialog button is lit while its Dialog is on screen, carries a dot once the Dialog is put away, and a press brings the Dialog back lit") { expect in
            // Arrange
            for path in [dialogWaiterPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            spin(NSEvent.doubleClickInterval + 0.1)
            let opened = openDialog("{\"buttons\":[],\"icon\":\"❓\",\"id\":\"w125-1\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"この設定で続けますか\"}", id: "w125-1")
            reach { self.hud.dialogButton.isActive }
            let shown = (lit: hud.dialogButton.isActive, dot: hud.dialogButton.badgeColor != nil)
            // Act: the lit button pressed puts the Dialog away
            hud.dialogButton.performClick(nil)
            let away = reach { !self.hud.dialog.panel.isVisible && !self.hud.dialogButton.isActive }
            let putAway = (lit: hud.dialogButton.isActive, dot: hud.dialogButton.badgeColor != nil)
            // Act: pressed again, the Dialog comes back
            hud.dialogButton.performClick(nil)
            let back = reach { self.hud.dialog.panel.isVisible && self.hud.dialogButton.isActive }
            let again = (lit: hud.dialogButton.isActive, dot: hud.dialogButton.badgeColor != nil)
            try? FileManager.default.removeItem(atPath: dialogPath)
            reach { !self.hud.dialog.panel.isVisible }
            // Assert
            expect.equal([opened, away, back], [true, true, true], "the Dialog came up, went with the first press and came back with the second")
            expect.equal("\(shown.lit) \(shown.dot)", "true false", "lit and dot of the Dialog button with the Dialog on screen")
            expect.equal("\(putAway.lit) \(putAway.dot)", "false true", "lit and dot of the Dialog button with the Dialog put away")
            expect.equal("\(again.lit) \(again.dot)", "true false", "lit and dot of the Dialog button with the Dialog back on screen")
        }

        // Value: protects=issue 354: what the user agrees to stands in the Dialog whole, however wide its letters are, and the
        //   Dialog shows with the banner and the Explainer switched off;
        //   fails_when=the longest text dw lets through is cut (60 full-width characters, 120 of the widest Latin letter), or a
        //   switch of the text surfaces takes the question away;
        //   seam=ask.json as dw writes it; no_claim=dw's own limit (packages/dw/src/ask/ask.spec.ts)
        report.test("W509", "the longest question stands in the Dialog whole, with the Explainer and the banner switched off") { expect in
            // Arrange
            let label = hud.dialog.label
            settings.set("explain.on", 0)
            settings.set("note.on", 0)
            defer {
                settings.set("explain.on", 1)
                settings.set("note.on", 1)
            }
            for (id, text) in [("w509-1", String(repeating: "国", count: 60)), ("w509-2", String(repeating: "W", count: 120))] {
                // Act
                let opened = openDialog("{\"buttons\":[],\"icon\":\"❓\",\"id\":\"\(id)\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"\(text)\"}", id: id)
                let needed = NSAttributedString(string: label.stringValue, attributes: [.font: label.font ?? NSFont.systemFont(ofSize: 15)])
                    .boundingRect(with: NSSize(width: label.frame.width - 4, height: 1000), options: [.usesLineFragmentOrigin, .usesFontLeading]).height
                // Assert
                expect.equal(opened, true, "\(id) on the screen")
                expect.equal(label.stringValue, text, "\(id)'s words")
                expect.isTrue(needed <= label.frame.height + 1, found: "\(id): text \(needed) pt high in \(label.frame.height)", expected: "all of it in the label")
                expect.isTrue(hud.dialog.panel.frame.width <= Dialog.maxWidth, found: "\(hud.dialog.panel.frame.width) pt wide", expected: "\(Dialog.maxWidth) at most")
            }
            try? FileManager.default.removeItem(atPath: dialogPath)
            reach { !self.hud.dialog.panel.isVisible }
        }
    }
}
