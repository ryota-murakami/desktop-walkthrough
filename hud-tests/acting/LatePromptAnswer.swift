// The acting check's Prompt card answered with no `dw` process waiting (issue 63): the press reaches
// `bridge/inbox.jsonl` as a message, and 中断 on a reading card (`dw wait-user --read`) carries the pause
// hint (W86); with a waiter the answer goes to `ask-answer.<id>` and the inbox gets nothing (W87); a reading
// card that `dw` withdraws, or replaces in place by a card whose `read` is not the boolean true, leaves no
// hint on the next card's late answer (W88 and W89, issue 65); a press on a card that `dw` has just replaced
// reaches the inbox and leaves the new card in place (W90, issue 68), and a press on the card `ask.json`
// still holds removes it (W91). Read from the HUD's own files. It runs before the layouts, which move the bar.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    // MARK: a Prompt card answered with no dw waiting

    /// The `text` of every line in `bridge/inbox.jsonl`, in order (none while the file is missing).
    private func inboxTexts() -> [String] {
        let body = (try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? ""
        return body.split(separator: "\n").compactMap { line in
            guard let data = line.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
            return object["text"] as? String
        }
    }

    /// Open a card from `ask.json`, press one of its two answers with the card's own button, and read
    /// what the press appended to the inbox.
    ///
    /// @param json - The card's `ask.json`, as `openCard` (packages/dw/src/ask/card.ts) writes it.
    /// @param id - The card's id, the same as in `json`.
    /// @param second - True to press the second answer, false to press the first.
    /// @returns Whether the card came up with both answers enabled, and the inbox lines the press appended.
    private func pressAnswer(json: String, id: String, second: Bool) -> (opened: Bool, appended: [String]) {
        try? json.write(toFile: askPath, atomically: true, encoding: .utf8)
        let opened = reach(within: 5) {
            self.hud.askID == id && self.hud.askPanel.isVisible && self.hud.askOK.isEnabled && self.hud.askNo.isEnabled
        }
        let before = inboxTexts().count
        (second ? hud.askNo : hud.askOK).performClick(nil)
        let appended = Array(inboxTexts().dropFirst(before))
        // One refresh tick (0.25 s) sees ask.json gone before the next card is written
        reach { !self.hud.askPanel.isVisible }
        spin(0.3)
        return (opened, appended)
    }

    /// The id in `ask.json` as it is on disk, or "(none)" while the file is missing or holds no id.
    private func idInAskJSON() -> String {
        guard let data = FileManager.default.contents(atPath: askPath),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return "(none)" }
        return (object["id"] as? String) ?? "(none)"
    }

    /// The route of the pending press the bar shows, as a word, or "(none)" while no press is pending.
    private func pendingRoute() -> String {
        switch hud.pendingInput?.route {
        case .answer?: return "answer"
        case .message?: return "message"
        case .stop?: return "stop"
        case nil: return "(none)"
        }
    }

    /// W86 to W91: where a press on a Prompt card goes, with and without a `dw` process waiting for it,
    /// after `dw` withdrew a reading card or replaced it in place, and just after `dw` replaced the card.
    func phaseLatePromptAnswer() {
        defer {
            // Leave no card, waiter, answer or pending press for the layouts
            for path in [askPath, askWaiterPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            hud.pendingInput = nil
            hud.pendingBar.removeFromSuperlayer()
            hud.refresh()
            reach { !self.hud.askPanel.isVisible }
        }

        // Value: protects=issue 63: with no dw process waiting, 中断 pressed on a reading card reaches bridge/inbox.jsonl
        //   with the pause hint; 次へ on a reading card, and the second answer of a card without "read" right after
        //   one, reach it as the plain message;
        //   fails_when=answerAsk keeps the plain message for 中断, passes the wrong answer or read flag to
        //   lateAnswerMessage, or a card without "read" inherits the flag of the reading card before it;
        //   seam=ask.json written as dw ask writes it, the card's own buttons pressed, inbox.jsonl read back;
        //   no_claim=how the agent reads the line (no bridge runs here); the words of each case (U268 to U270)
        report.test("W86", "with no dw waiting, 中断 on a reading card reaches the inbox with the pause hint and other presses with the plain message") { expect in
            // Arrange: no dw process waits for the answer
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            removeAnswerFiles()
            let reading = { (id: String) in
                "{\"buttons\":[\"読んでいます\"],\"icon\":\"🙋\",\"id\":\"\(id)\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"解説 2 を読んでください\"}"
            }
            let handOver = "{\"buttons\":[],\"icon\":\"🙋\",\"id\":\"late-3\",\"no\":\"できない・中断\",\"ok\":\"完了しました\",\"text\":\"設定を開いてください\"}"
            // Act
            let paused = pressAnswer(json: reading("late-1"), id: "late-1", second: true)
            let next = pressAnswer(json: reading("late-2"), id: "late-2", second: false)
            let cannot = pressAnswer(json: handOver, id: "late-3", second: true)
            // Assert
            expect.equal([paused.opened, next.opened, cannot.opened], [true, true, true], "each card came up with both answers enabled")
            expect.equal(paused.appended, ["[HUD] 🙋 解説 2 を読んでください → 「中断」を押しました（読むのを中断：何も聞かずに、続きの合図を待つ）"],
                         "inbox lines after 中断 on a reading card")
            expect.equal(next.appended, ["[HUD] 🙋 解説 2 を読んでください → 「次へ」を押しました"], "inbox lines after 次へ on a reading card")
            expect.equal(cannot.appended, ["[HUD] 🙋 設定を開いてください → 「できない・中断」を押しました"],
                         "inbox lines after できない・中断 on a card without read, right after a reading card")
            expect.equal(answerFiles(), [], "answer files written with no dw waiting")
        }

        // Value: protects=issue 63: with a dw process waiting, 中断 on a reading card goes to ask-answer.<id> and nothing
        //   reaches the inbox, as before the hint;
        //   fails_when=answerAsk appends the late message while a waiter lives, or stops writing ask-answer.<id>;
        //   seam=ask-waiter holds this process's own pid and the card, and kill(pid, 0) finds the pid alive;
        //   no_claim=the waiting dw process's reply to 中断 (packages/dw holds its ⏸ line)
        report.test("W87", "with dw waiting, 中断 on a reading card goes to ask-answer.<id> and nothing reaches the inbox") { expect in
            // Arrange: this process stands in for the dw process that waits for this card
            waitAsThisProcess(for: "late-4")
            removeAnswerFiles()
            let json = "{\"buttons\":[\"読んでいます\"],\"icon\":\"🙋\",\"id\":\"late-4\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"解説 2 を読んでください\"}"
            // Act
            let paused = pressAnswer(json: json, id: "late-4", second: true)
            let answer = answerFile("late-4")
            // As dw does: it takes the answer, then its line in ask-waiter goes
            removeAnswerFiles()
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            // Assert
            expect.equal(paused.opened, true, "the card came up with both answers enabled")
            expect.equal(paused.appended, [], "inbox lines after 中断 with dw waiting")
            expect.equal(answer, "late-4 no", "ask-answer.late-4 after 中断 with dw waiting")
        }

        // Value: protects=issue 65: a reading card that dw withdraws (ask.json removed, as dw focus-chat or a stop in
        //   dw ask does) leaves no read flag behind: the second answer of the card without "read" that comes next,
        //   pressed with no dw waiting, reaches the inbox as the plain message;
        //   fails_when=updateAsk never takes the card for a reading card, or keeps askIsReadingCard when ask.json goes away;
        //   why_new=W86 answers every card it opens, so answerAsk clears the flag before the next card arrives;
        //   seam=ask.json written and removed as dw does, the card's own buttons pressed, inbox.jsonl read back;
        //   no_claim=which dw command removed ask.json
        report.test("W88", "a reading card withdrawn by dw before any press leaves no pause hint on the late second answer of the next card") { expect in
            // Arrange: no dw process waits; a reading card opens, then dw removes ask.json before any press
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            removeAnswerFiles()
            let reading = "{\"buttons\":[\"読んでいます\"],\"icon\":\"🙋\",\"id\":\"late-5\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"解説 3 を読んでください\"}"
            try? reading.write(toFile: askPath, atomically: true, encoding: .utf8)
            let readingOpened = reach(within: 5) { self.hud.askID == "late-5" && self.hud.askPanel.isVisible }
            let readFlagWhileOpen = hud.askIsReadingCard
            try? FileManager.default.removeItem(atPath: askPath)
            let withdrawn = reach(within: 5) { self.hud.askID.isEmpty && !self.hud.askPanel.isVisible }
            let readFlagAfterWithdrawal = hud.askIsReadingCard
            let handOver = "{\"buttons\":[],\"icon\":\"🙋\",\"id\":\"late-6\",\"no\":\"できない・中断\",\"ok\":\"完了しました\",\"text\":\"設定を開いてください\"}"
            // Act
            let cannot = pressAnswer(json: handOver, id: "late-6", second: true)
            // Assert
            expect.equal([readingOpened, withdrawn, cannot.opened], [true, true, true],
                         "the reading card came up and went with ask.json, and the next card came up with both answers enabled")
            expect.equal([readFlagWhileOpen, readFlagAfterWithdrawal], [true, false],
                         "the read flag while the reading card was open, and after dw removed ask.json")
            expect.equal(cannot.appended, ["[HUD] 🙋 設定を開いてください → 「できない・中断」を押しました"],
                         "inbox lines after できない・中断 on the card that followed a withdrawn reading card")
            expect.equal(answerFiles(), [], "answer files written with no dw waiting")
        }

        // Value: protects=issue 65: a reading card that dw replaces in place (ask.json rewritten with another id, never
        //   removed) by a card whose "read" is the number 1 leaves no read flag behind: that card's second answer,
        //   pressed with no dw waiting, reaches the inbox as the plain message;
        //   fails_when=updateAsk only ever sets askIsReadingCard, so a card without a boolean true keeps the flag of the
        //   card before it, or its call goes back to a cast that reads the number 1 as true;
        //   why_new=W86 and W88 clear the flag by a press or by removing ask.json before the next card arrives, and
        //   U272 holds the rule for 1 but not its call in updateAsk;
        //   seam=ask.json rewritten in place as a second dw ask would, the card's own buttons pressed, inbox.jsonl read back;
        //   no_claim=a writer that emits a number (dw ask writes true or no key at all)
        report.test("W89", "a reading card replaced in place by a card whose read is the number 1 leaves no pause hint on that card's late second answer") { expect in
            // Arrange: no dw process waits; a reading card opens and stays until the next card overwrites ask.json
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            removeAnswerFiles()
            let reading = "{\"buttons\":[\"読んでいます\"],\"icon\":\"🙋\",\"id\":\"late-7\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"解説 4 を読んでください\"}"
            try? reading.write(toFile: askPath, atomically: true, encoding: .utf8)
            let readingOpened = reach(within: 5) { self.hud.askID == "late-7" && self.hud.askPanel.isVisible }
            let numbered = "{\"buttons\":[],\"icon\":\"🙋\",\"id\":\"late-8\",\"no\":\"できない・中断\",\"ok\":\"完了しました\",\"read\":1,\"text\":\"設定を開いてください\"}"
            // Act
            let cannot = pressAnswer(json: numbered, id: "late-8", second: true)
            // Assert
            expect.equal([readingOpened, cannot.opened], [true, true],
                         "the reading card came up, and the card that replaced it came up with both answers enabled")
            expect.equal(cannot.appended, ["[HUD] 🙋 設定を開いてください → 「できない・中断」を押しました"],
                         "inbox lines after できない・中断 on the card that replaced a reading card in place")
            expect.equal(answerFiles(), [], "answer files written with no dw waiting")
        }

        // Value: protects=issue 68: a press on a Prompt card that dw has replaced since the HUD last read ask.json (a second
        //   dw ask, its process waiting) reaches the inbox as a late answer to the card pressed, leaves the new card's
        //   ask.json in place and writes no answer file; the new card then comes up, and a press on it reaches the waiting dw;
        //   the pending press the bar shows follows the inbox after the first press and ask-answer.<id> after the second;
        //   a press right after the new card opened, as the rest of a double click, is no answer to it;
        //   fails_when=answerAsk answers with the id it read last without reading ask.json again, so it writes the old id
        //   to an answer file or removes the new card's ask.json; or the HUD never shows the new card after the press; or the
        //   pending press of a replaced card takes the answer route, which reads as delivered at once with no answer file;
        //   or the second click of a double click answers the new card, which opens under the pointer at once;
        //   why_new=W86 to W89 let the HUD read every card before they press it, so the id on screen always matches ask.json;
        //   seam=ask.json rewritten on this thread right before the press, so no 0.25 s refresh runs in between; ask-waiter
        //   holds this process's own pid and the new card; ask.json, the answer files and inbox.jsonl read back;
        //   no_claim=that the dw of the new card keeps waiting: an inbox line ends its wait with exit 76, as any message
        //   does, and dw ask --wait takes the wait up again (the waiter here is this process's own pid, which reads no
        //   inbox); a press through the card's system notification (it calls answerAsk too); a card dw withdrew
        //   (ask.json removed) before the press
        report.test("W90", "a press on a Prompt card that dw has just replaced reaches the inbox as a late answer and leaves the new card in place") { expect in
            // Arrange: this process stands in for the dw process that waits for the new card; the old card is on screen
            waitAsThisProcess(for: "late-10")
            removeAnswerFiles()
            let old = "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"late-9\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"このファイルを消しますか\"}"
            let new = "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"late-10\",\"no\":\"やめる\",\"ok\":\"送る\",\"text\":\"この変更を送りますか\"}"
            try? old.write(toFile: askPath, atomically: true, encoding: .utf8)
            let oldOpened = reach(within: 5) {
                self.hud.askID == "late-9" && self.hud.askPanel.isVisible && self.hud.askOK.isEnabled && self.hud.askNo.isEnabled
            }
            let before = inboxTexts().count
            // Act: dw replaces ask.json, and the user presses the old card before the HUD's next refresh
            try? new.write(toFile: askPath, atomically: true, encoding: .utf8)
            hud.askOK.performClick(nil)
            let routeAfterPress = pendingRoute()
            let appended = Array(inboxTexts().dropFirst(before))
            let idAfterPress = idInAskJSON()
            let answerAfterPress = answerFiles().joined(separator: ", ")
            let newOpened = reach(within: 5) {
                self.hud.askID == "late-10" && self.hud.askPanel.isVisible && self.hud.askOK.isEnabled && self.hud.askNo.isEnabled
            }
            // The rest of a double click lands on the new card, which opened where the old one was
            hud.askOK.performClick(nil)
            let answerAfterSecondClick = answerFiles().joined(separator: ", ")
            let newStillOpen = hud.askID == "late-10" && hud.askPanel.isVisible
            // One double-click interval later a press is the user's answer
            spin(NSEvent.doubleClickInterval + 0.1)
            hud.askOK.performClick(nil)
            let routeAfterPressOnNew = pendingRoute()
            let answerToNew = answerFile("late-10")
            // As dw does: it takes the answer, then its line in ask-waiter goes
            removeAnswerFiles()
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            // Assert
            expect.equal(oldOpened, true, "the old card came up with both answers enabled")
            expect.equal(idAfterPress, "late-10", "the id in ask.json right after the press on the old card")
            expect.equal(answerAfterPress, "", "answer files right after the press on the old card")
            expect.equal(appended, ["[HUD] ❓ このファイルを消しますか → 「続ける」を押しました"], "inbox lines after the press on the old card")
            expect.equal(newOpened, true, "the new card came up within 5 s with both answers enabled")
            expect.equal(answerAfterSecondClick, "", "answer files after a second click right after the press on the old card")
            expect.equal(newStillOpen, true, "the new card still open after that second click")
            expect.equal(answerToNew, "late-10 ok", "ask-answer.late-10 after the press on the new card")
            expect.equal([routeAfterPress, routeAfterPressOnNew], ["message", "answer"],
                         "the route of the pending press after the press on the old card, and after the press on the new card")
        }

        // Value: protects=a press on the card ask.json still holds removes ask.json and hides the card, with a dw
        //   process waiting (the answer in ask-answer.<id>) and with none (the answer in the inbox);
        //   fails_when=answerAsk keeps ask.json after a press on the card it holds (the route test of issue 68 turned
        //   round, or the removal dropped): dw never removes it on an answer, so dw ask --wait and dw wait-user --wait
        //   would read the answered question's id from it and wait for that question again;
        //   why_new=W86 to W90 read the inbox and the answer files, and each writes its next card over ask.json, so a file left
        //   behind goes unseen;
        //   seam=ask.json written as dw does, the card's own buttons pressed, ask.json and the panel read back right after
        //   the press;
        //   no_claim=what dw does with ask-answer.<id> once it has read it; that a card whose ask.json stayed would come back
        //   (updateAsk reads a file again only when its stamp changed)
        report.test("W91", "a press on the Prompt card that ask.json still holds removes ask.json and hides the card, with and without dw waiting") { expect in
            // Arrange: this process stands in for the dw process that waits for the first card
            waitAsThisProcess(for: "late-11")
            removeAnswerFiles()
            let waited = "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"late-11\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"このまま進めますか\"}"
            let late = "{\"buttons\":[],\"icon\":\"🙋\",\"id\":\"late-12\",\"no\":\"できない・中断\",\"ok\":\"完了しました\",\"text\":\"設定を開いてください\"}"
            // Act: the first answer of a card dw waits for
            try? waited.write(toFile: askPath, atomically: true, encoding: .utf8)
            let waitedOpened = reach(within: 5) { self.hud.askID == "late-11" && self.hud.askPanel.isVisible && self.hud.askOK.isEnabled }
            hud.askOK.performClick(nil)
            let fileAfterWaitedPress = FileManager.default.fileExists(atPath: askPath)
            let shownAfterWaitedPress = hud.askPanel.isVisible
            let answerToWaited = answerFile("late-11")
            // Act: the second answer of a card nobody waits for. As dw does: it takes the answer, then its line goes
            removeAnswerFiles()
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            try? late.write(toFile: askPath, atomically: true, encoding: .utf8)
            let lateOpened = reach(within: 5) { self.hud.askID == "late-12" && self.hud.askPanel.isVisible && self.hud.askNo.isEnabled }
            let before = inboxTexts().count
            hud.askNo.performClick(nil)
            let appended = Array(inboxTexts().dropFirst(before))
            let fileAfterLatePress = FileManager.default.fileExists(atPath: askPath)
            let shownAfterLatePress = hud.askPanel.isVisible
            // Assert
            expect.equal([waitedOpened, lateOpened], [true, true], "both cards came up with their answer enabled")
            expect.equal(answerToWaited, "late-11 ok", "ask-answer.late-11 after the first answer with dw waiting")
            expect.equal([fileAfterWaitedPress, shownAfterWaitedPress], [false, false],
                         "ask.json on disk, and the card on screen, right after the press with dw waiting")
            expect.equal(appended, ["[HUD] 🙋 設定を開いてください → 「できない・中断」を押しました"],
                         "inbox lines after the second answer with no dw waiting")
            expect.equal([fileAfterLatePress, shownAfterLatePress], [false, false],
                         "ask.json on disk, and the card on screen, right after the press with no dw waiting")
        }
        checkClaimedAnswers()
    }

    /// At the end of phaseLatePromptAnswer, discard the HUD's queue and reload it as a new HUD does.
    /// The inbox and claims survive each restart. No dw process polls for these answers.
    private func checkClaimedAnswers() {
        let files = FileManager.default
        let gen = "\(bridgeDir)/watch.gen"
        let saved = [gen, mirrorOwnerPath, askPlaygroundPath].map { ($0, files.contents(atPath: $0)) }
        defer {
            try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath)
            hud.askAnswersOut.removeAll()
            for (path, data) in saved {
                if let data { try? data.write(to: URL(fileURLWithPath: path), options: .atomic) }
                else { try? files.removeItem(atPath: path) }
            }
        }
        hud.pendingInput = nil
        try? "same-session".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
        try? "first".write(toFile: gen, atomically: true, encoding: .utf8)

        /// Leave a press as answerAsk does just as its waiter ends, then fail the first append.
        func leaveAnswer(_ id: String) {
            try? files.setAttributes([.posixPermissions: 0o444], ofItemAtPath: inboxPath)
            try? "\(id) 1765781100".write(toFile: askPlaygroundPath, atomically: true, encoding: .utf8)
            var out = AskAnswerOut(cardID: id, label: "次へ", lateMessage: "answer \(id)", journalLine: "次へ",
                                   playground: Date(timeIntervalSince1970: 1765781100))
            guard out.stage("ok", at: askAnswerPath(for: id)) else { return }
            hud.askAnswersOut.append(out)
            hud.followAskAnswer()
        }

        // Value: protects=the press between publication and the waiter's rename
        //   fails_when=a restart loses an unclaimed press or sends while its waiter still lives
        //   seam=the actual answer file and a replacement HUD queue; no_claim=dw's polling interval
        report.test("W290", "a restart still lets dw take a live answer and recovers one the waiter leaves") { expect in
            let before = inboxTexts().count
            for id in ["taken", "left"] {
                // Arrange
                waitAsThisProcess(for: id)
                try? #"{"id":"\#(id)","text":"進む？","ok":"次へ","no":"止める"}"#.write(toFile: askPath, atomically: true, encoding: .utf8)
                hud.refresh()
                hud.askOKTapped()
                // Act
                hud.askAnswersOut = AskAnswerOut.recovered()
                hud.followAskAnswer()
                expect.equal(hud.askAnswersOut.map(\.cardID), [id], "the recovered press waits for its own dw")
                expect.equal(answerFile(id), "\(id) ok", "dw still reads the original format")
                if id == "taken" { unlink(askAnswerPath(for: id)) }
                unlink(askWaiterPath)
                hud.followAskAnswer()
                hud.followAskAnswer()
            }
            // Assert
            expect.equal(inboxTexts().count - before, 1, "one message for the press dw left")
            expect.equal(answerFiles(), [], "both files were claimed")
        }

        // Value: protects=the final LF on a late answer after a short write
        //   fails_when=a restart drops the claim or appends the same JSON twice
        //   seam=the inbox ends just after the closing brace; no_claim=a real disk running out of space
        report.test("W291", "a restart completes a matching inbox fragment with exactly one newline") { expect in
            // Arrange
            leaveAnswer("w291")
            let restored = AskAnswerOut.recovered()
            let claim = restored.first?.claimID ?? ""
            let prefix = (try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? ""
            let fragment = prefix + #"{"text":"one press","claimID":"\#(claim)"}"#
            try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath)
            try? fragment.write(toFile: inboxPath, atomically: true, encoding: .utf8)
            // Act
            hud.askAnswersOut = restored
            hud.followAskAnswer()
            hud.followAskAnswer()
            // Assert
            expect.equal(claim.isEmpty, false, "recovered the right claim")
            expect.equal(try? String(contentsOfFile: inboxPath, encoding: .utf8), fragment + "\n", "one complete line")
            expect.equal(answerFiles(), [], "the claim is gone")
        }

        // Value: protects=the receipt after a long failed retry with no newer press
        //   fails_when=expiry erases ownership of the retry; seam=age the notice; no_claim=the Bridge's ack
        report.test("W292", "a late answer shows progress after its failure notice has expired") { expect in
            // Arrange
            hud.notePending("次へ", route: .answer, answerID: "w292")
            leaveAnswer("w292")
            expect.equal(hud.pendingInput?.notSent, true, "the first failed attempt is visible")
            hud.pendingInput = PendingInput(id: .answer("w292"), label: "次へ", route: .message,
                                            at: Date().addingTimeInterval(-7), notSent: true)
            // Act
            hud.updatePending()
            expect.equal(hud.pendingInput == nil, true, "the notice expired")
            try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath)
            hud.followAskAnswer()
            // Assert
            expect.equal(pendingRoute(), "message", "following the retry")
            expect.equal(hud.pendingInput?.notSent, false, "the new receipt follows delivery")
            expect.equal(hud.pendingInput?.inboxEnd != nil, true, "receipt names the appended line")
        }

        // Value: protects=issue 83, the only copy of a press after its dw ends and the HUD restarts
        //   fails_when=the claim cannot be read back or a restart just after the append sends it twice
        //   seam=real claims, an inbox with changed permissions and the queue the HUD loads at launch
        //   no_claim=the Bridge accepting the inbox line;
        //   detail=after a HUD restart, a claimed Prompt card answer and its Playground reminder reach the inbox once,
        //   even if the HUD exited just after writing the line
        report.test("W270", "a restart retries a claimed answer and its Playground reminder exactly once") { expect in
            // Arrange
            let before = inboxTexts().count
            let claim = askAnswerPath(for: "w270") + ".pending"
            let backup = "\(stateDir)/w270-copy"
            defer { try? files.removeItem(atPath: backup) }
            leaveAnswer("w270")
            let held = try? String(contentsOfFile: claim, encoding: .utf8)
            try? files.copyItem(atPath: claim, toPath: backup)
            // Act
            hud.askAnswersOut = AskAnswerOut.recovered()
            hud.followAskAnswer()
            let waiting = hud.askAnswersOut.map(\.cardID)
            try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath)
            hud.followAskAnswer()
            let cleared = !exists(claim) && !exists(askPlaygroundPath)
            // Simulate a crash after the append and before unlink, with the inbox unreadable at restart.
            try? files.moveItem(atPath: backup, toPath: claim)
            try? files.setAttributes([.posixPermissions: 0o000], ofItemAtPath: inboxPath)
            hud.askAnswersOut = AskAnswerOut.recovered()
            hud.followAskAnswer()
            let checking = hud.askAnswersOut.map(\.cardID)
            try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath)
            hud.followAskAnswer()
            // Assert
            expect.equal(held, "w270 ok", "claim contents")
            expect.equal(waiting, ["w270"], "claim retained while the inbox is read-only")
            expect.equal(cleared, true, "the answer used its Playground mark and removed its claim")
            expect.equal(checking, ["w270"], "a restart waits for a readable inbox before trying again")
            let since = AskNotificationRule.clock(Date(timeIntervalSince1970: 1765781100))
            expect.equal(Array(inboxTexts().dropFirst(before)), ["answer w270\n" + AskNotificationRule.playgroundReminder(since: since)], "one delivery")
            expect.equal(answerFiles(), [], "restart removed the claim for the existing line")
        }

        // Value: protects=walkthrough boundaries and Playground after a restart
        //   fails_when=a retry replays an approval, crosses a walkthrough or consumes a newer mark
        //   seam=two claims, watch.gen, owner, ask-playground and the inbox
        //   no_claim=dw act granting permission, which only a live waiter can do;
        //   detail=the restarted HUD skips demonstration approvals and claims from a different walkthrough or Session
        report.test("W271", "a restart leaves approvals, other walkthroughs and a later Playground press alone") { expect in
            // Arrange
            let before = inboxTexts().count
            leaveAnswer("act-w271")
            leaveAnswer("w271")
            let held = answerFiles()
            try? "later 1765782000".write(toFile: askPlaygroundPath, atomically: true, encoding: .utf8)
            // Act
            try? "second".write(toFile: gen, atomically: true, encoding: .utf8)
            let anotherWalkthrough = AskAnswerOut.recovered()
            try? "first".write(toFile: gen, atomically: true, encoding: .utf8)
            try? "another-session".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            let anotherOwner = AskAnswerOut.recovered()
            try? "same-session".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            hud.askAnswersOut = AskAnswerOut.recovered()
            try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath)
            hud.followAskAnswer()
            // Assert
            expect.equal(held, ["ask-answer.act-w271.pending", "ask-answer.w271.pending"], "both claims exist before restart")
            expect.equal([anotherWalkthrough.count, anotherOwner.count], [0, 0], "no recovery in another walkthrough or Session")
            expect.equal(Array(inboxTexts().dropFirst(before)), ["answer w271"], "only the ordinary answer, without a stale reminder")
            expect.equal(try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8), "later 1765782000", "the newer mark stays")
        }
    }
}
