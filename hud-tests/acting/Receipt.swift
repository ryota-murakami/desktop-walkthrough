// The acting check's receipt of a press (issue 80): what the HUD shows by itself, with no model, once the user pressed an
// answer of a Prompt card. On the card, the pressed button's ✓ for 0.8 s on the HUD's clock, every other control
// disabled (W130 to W134); on the bar, the press's line, also over the typing line and the Draft's notice for 4 s (W131,
// W132), the line that asks for a message after 中断 (W135), never the card's own line again (W136), and the bar's line
// alone for an answer from the system notification (W137). The Input box's keyboard and draft are the page's own messages
// handed to `MirrorPage.handlePageMessage`, the key window is the check's (`HUD.mirrorIsKey`), as in MirrorDraft.swift.
// The check steps the HUD's clock past the 0.8 s and the 4 s: it never waits them out. It runs after the Prompt card's
// cases (PromptCard.swift) and before the layouts, which move the bar.
import AppKit

extension ActingCheck {
    // MARK: the receipt of a press

    /// The bar's typing line, while the Input box has the keyboard.
    private var receiptTypingLine: String { "入力中のため、エージェントの画面操作は待機しています" }
    /// The bar's line while a Draft waits. The check runs with no shortcut that summons the Mirror (settings.json:
    /// mirror.summonKey 0), so the line names none.
    private var receiptDraftNotice: String { "ミラーの入力欄に書きかけがあります。画面操作は 30 秒待ちます" }
    /// The bar's line once 中断 of a reading card reached the session. With no shortcut set it names none.
    private var receiptPauseLine: String { "「中断」が \(hud.agentIdentity.app) に届きました。ミラーの入力欄からメッセージを送ってください" }

    /// A reading card as `dw wait-user --read` writes it: 次へ, 中断, and the feedback buttons 読んでいます and Playground.
    private func receiptReadingCard(_ id: String, page: Int) -> String {
        "{\"buttons\":[\"読んでいます\",\"Playground\"],\"icon\":\"🙋\",\"id\":\"\(id)\",\"no\":\"中断\",\"ok\":\"次へ\",\"read\":true,\"text\":\"解説 \(page) を読んでください\"}"
    }

    /// Open a card from `ask.json` and wait until both of its answers can be pressed.
    ///
    /// @param json - The card's `ask.json`, as `cmd_ask` in scripts/dw writes it.
    /// @param id - The card's id, the same as in `json`.
    /// @param waited - True when a `dw` waits for the card: this process stands in for it in `ask-waiter`.
    /// @returns Whether the card came up within 5 s.
    private func openReceiptCard(_ json: String, id: String, waited: Bool) -> Bool {
        if waited { waitAsThisProcess(for: id) } else { try? FileManager.default.removeItem(atPath: askWaiterPath) }
        try? json.write(toFile: askPath, atomically: true, encoding: .utf8)
        return reach(within: 5) {
            self.hud.askID == id && self.hud.askPanel.isVisible && self.hud.askOK.isEnabled && self.hud.askNo.isEnabled
        }
    }

    /// Take the answer as the waiting `dw` does: the answer file goes, then its line in `ask-waiter`.
    private func takeAnswerAsDW() {
        removeAnswerFiles()
        try? FileManager.default.removeItem(atPath: askWaiterPath)
    }

    /// The `text` of every line in `bridge/inbox.jsonl`, in order (none while the file is missing).
    private func receiptInboxTexts() -> [String] {
        let body = (try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? ""
        return body.split(separator: "\n").compactMap { line in
            line.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["text"] as? String
        }
    }

    /// The card and the bar read in one pass: the pressed answer's words, state and opacity, the same of every other
    /// control of the card, whether the card is on screen, and the bar's line.
    ///
    /// @param pressed - The answer that was pressed.
    private func receiptSeen(pressed: CapsuleButton) -> (pressed: String, others: [String], card: Bool, bar: String) {
        let look = { (button: CapsuleButton) in "\(button.label) \(button.isEnabled ? "enabled" : "disabled") \(button.alphaValue)" }
        let controls = [hud.askOK, hud.askNo] + hud.askExtras.arrangedSubviews.compactMap { $0 as? CapsuleButton }
        return (look(pressed), controls.filter { $0 !== pressed }.map(look), hud.askPanel.isVisible, hud.label.stringValue)
    }

    /// The Input box takes or loses the keyboard, as its page and the key window say.
    private func receiptKeyboard(_ has: Bool, window: KeyWindowStandIn) {
        window.isKey = has
        hud.mirrorPage.handlePageMessage(["type": "focus", "isFocused": has])
        // The box remembers the app the user came from: a scratch HUD gives the keyboard back to none
        hud.mirrorPreviousApp = nil
    }

    /// W130 to W137.
    func phaseReceipt() {
        let window = KeyWindowStandIn()
        let savedIsKey = hud.mirrorIsKey
        hud.mirrorIsKey = { window.isKey }
        defer {
            // Leave no card, waiter, answer, request, Draft or Mirror page for the layouts
            for path in [askPath, askHeldPath, askWaiterPath, askPlaygroundPath, toolAtPath] { try? FileManager.default.removeItem(atPath: path) }
            removeAnswerFiles()
            hud.askAnswerOut = nil
            finishReceipt()
            hud.pendingInput = nil
            hud.messageAsk = nil
            hud.retiredStatus = nil
            hud.pendingBar.removeFromSuperlayer()
            try? "The acting check is running".write(toFile: statusPath, atomically: true, encoding: .utf8)
            settings.set("mirror.visible", 0)
            hud.mirrorIsKey = savedIsKey
            hud.mirrorPage.handlePageMessage(["type": "ready"])
            for path in [mirrorPageDir, mirrorTranscriptPath, mirrorOwnerPath] { try? FileManager.default.removeItem(atPath: path) }
            hud.mirrorPreviousApp = nil
            hud.reloadFeed(force: true)
            hud.refresh()
            reach { !exists(typingPath) && !self.hud.askPanel.isVisible }
        }
        // No card, waiter or answer from the cases before; the Mirror open with its page shown, as when a user writes
        for path in [askPath, askHeldPath, askWaiterPath, askPlaygroundPath] { try? FileManager.default.removeItem(atPath: path) }
        removeAnswerFiles()
        settings.set("mirror.visible", 1)
        try? FileManager.default.createDirectory(atPath: mirrorPageDir, withIntermediateDirectories: true)
        try? "<!doctype html><html><body></body></html>\n".write(toFile: mirrorPagePath, atomically: true, encoding: .utf8)
        try? "issue-80-session\n".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
        try? "{\"sessionId\":\"issue-80-session\",\"rows\":[]}\n".write(toFile: mirrorTranscriptPath, atomically: true, encoding: .utf8)
        let paged = reach { !self.hud.mirrorPage.webView.isHidden }
        hud.mirrorPage.handlePageMessage(["type": "ready"])

        // Value: protects=issue 80: the owner pressed 中断 and nothing on screen changed for 64 s; now, the moment an answer
        //   is written, the pressed button reads ✓ 次へ or ✓ 中断 with its look kept, every other control of the card is
        //   disabled, the bar says the press is on its way and VoiceOver hears that line once; 0.8 s later on the HUD's
        //   clock the card goes; the same for an answer no dw waits for (the inbox's route);
        //   fails_when=answerAsk hides the card at the press, leaves a control enabled, dims the pressed button, or the bar
        //   or VoiceOver say nothing of the press;
        //   seam=ask-waiter holds this process's own pid; the card's own buttons pressed; the buttons' words, state and
        //   opacity, the panel, the bar's line and what VoiceOver would hear, read right after the press;
        //   no_claim=the pixels of the button (its opacity and state are read); the Input box with the keyboard or a Draft
        //   (W131, W132)
        report.test("W130", "a press on 次へ or 中断 reads ✓ on the button at once, disables the card's other controls, puts its line on the bar, and the card goes 0.8 s later") { expect in
            // Arrange: neither the keyboard nor a Draft in the Input box
            let typingOff = reach { !exists(typingPath) }
            // Act: 次へ on a card a dw waits for
            let nextOpened = openReceiptCard(receiptReadingCard("w130-1", page: 30), id: "w130-1", waited: true)
            spoken.removeAll()
            hud.askOK.performClick(nil)
            let next = receiptSeen(pressed: hud.askOK)
            let nextAnswer = answerFile("w130-1")
            finishReceipt()
            let nextGone = reach { !self.hud.askPanel.isVisible }
            takeAnswerAsDW()
            reach { self.hud.label.stringValue == "「次へ」が \(self.hud.agentIdentity.app) に届きました。応答を待っています…" }
            let nextHeard = spoken
            // Act: 中断 on a card a dw waits for
            let pauseOpened = openReceiptCard(receiptReadingCard("w130-2", page: 31), id: "w130-2", waited: true)
            spoken.removeAll()
            hud.askNo.performClick(nil)
            let pause = receiptSeen(pressed: hud.askNo)
            let pauseHeard = spoken
            let pauseAnswer = answerFile("w130-2")
            finishReceipt()
            let pauseGone = reach { !self.hud.askPanel.isVisible }
            takeAnswerAsDW()
            // Act: 次へ on a card no dw waits for: the answer goes to the inbox
            let lateOpened = openReceiptCard(receiptReadingCard("w130-3", page: 32), id: "w130-3", waited: false)
            let inboxBefore = receiptInboxTexts().count
            hud.askOK.performClick(nil)
            let late = receiptSeen(pressed: hud.askOK)
            let lateSent = Array(receiptInboxTexts().dropFirst(inboxBefore))
            finishReceipt()
            let lateGone = reach { !self.hud.askPanel.isVisible }
            // Assert
            expect.equal([paged, typingOff], [true, true], "the Mirror's page shown, and typing off")
            expect.equal([nextOpened, pauseOpened, lateOpened], [true, true, true], "the three cards came up with both answers enabled")
            expect.equal(next.pressed, "✓ 次へ disabled 1.0", "words, state and opacity of the pressed 次へ")
            expect.equal(next.others, ["中断 disabled 0.45", "読んでいます disabled 0.45", "Playground disabled 0.45"], "the card's other controls after 次へ")
            expect.equal("\(next.card) \(next.bar)", "true 「次へ」を送信中…", "the card on screen, and the bar's line, right after 次へ")
            expect.equal(nextAnswer, "w130-1 ok", "ask-answer.w130-1 right after 次へ")
            expect.equal(nextHeard, ["「次へ」を送信中…"], "what VoiceOver heard from 次へ until it arrived")
            expect.equal(pause.pressed, "✓ 中断 disabled 1.0", "words, state and opacity of the pressed 中断")
            expect.equal(pause.others, ["次へ disabled 0.45", "読んでいます disabled 0.45", "Playground disabled 0.45"], "the card's other controls after 中断")
            expect.equal("\(pause.card) \(pause.bar)", "true 「中断」を送信中…", "the card on screen, and the bar's line, right after 中断")
            expect.equal(pauseAnswer, "w130-2 no", "ask-answer.w130-2 right after 中断")
            expect.equal(pauseHeard, ["「中断」を送信中…"], "what VoiceOver heard at 中断")
            expect.equal(late.pressed, "✓ 次へ disabled 1.0", "words, state and opacity of 次へ pressed with no dw waiting")
            expect.equal("\(late.card) \(late.bar)", "true 「次へ」を送信中…", "the card on screen, and the bar's line, right after 次へ with no dw waiting")
            expect.equal(lateSent, ["[HUD] 🙋 解説 32 を読んでください → 「次へ」を押しました"], "inbox lines after 次へ with no dw waiting")
            expect.equal([nextGone, pauseGone, lateGone], [true, true, true], "each card off screen once the HUD's clock passed 0.8 s")
        }

        // Value: protects=issue 80: the owner pressed 中断 and began to type, and the bar showed the typing line alone; with
        //   the keyboard in the Mirror's Input box a press shows the same receipt on the card, and its line, then the line
        //   that asks for a message, stand over the typing line until 4 s after the press, when the typing line comes back;
        //   fails_when=HUD.refresh puts the typing line before a press's line, or never gives the typing line back;
        //   seam=the page's focus message and the check's key window (HUD.mirrorIsKey); the HUD's clock stepped by the check;
        //   no_claim=the exact 4 s boundary (U331); a real key window (the pointer checks)
        report.test("W131", "with the keyboard in the Mirror's Input box, a press shows the same receipt, and its line stands over the typing line until 4 s after the press") { expect in
            // Arrange: the presses before are 4 s old on the HUD's clock, and the Input box has the keyboard
            clock.now += BarLineRule.pressOverTypingSeconds
            receiptKeyboard(true, window: window)
            let typing = reach { exists(typingPath) && self.hud.label.stringValue == self.receiptTypingLine }
            // Act: 次へ, then the HUD's clock 4.1 s past the press
            let nextOpened = openReceiptCard(receiptReadingCard("w131-1", page: 33), id: "w131-1", waited: true)
            hud.askOK.performClick(nil)
            let next = receiptSeen(pressed: hud.askOK)
            finishReceipt()
            clock.now += 3.3
            let nextGaveWay = reach { self.hud.label.stringValue == self.receiptTypingLine }
            takeAnswerAsDW()
            // Act: 中断, the session takes it, then the clock 4.1 s past the press
            let pauseOpened = openReceiptCard(receiptReadingCard("w131-2", page: 34), id: "w131-2", waited: true)
            hud.askNo.performClick(nil)
            let pause = receiptSeen(pressed: hud.askNo)
            finishReceipt()
            takeAnswerAsDW()
            let asked = reach { self.hud.label.stringValue == self.receiptPauseLine }
            clock.now += 3.3
            let pauseGaveWay = reach { self.hud.label.stringValue == self.receiptTypingLine }
            let typingAfter = exists(typingPath)
            receiptKeyboard(false, window: window)
            // Assert
            expect.equal([typing, nextOpened, pauseOpened], [true, true, true], "typing with its line, and both cards up with their answers enabled")
            expect.equal(next.pressed, "✓ 次へ disabled 1.0", "words, state and opacity of the pressed 次へ")
            expect.equal(next.others, ["中断 disabled 0.45", "読んでいます disabled 0.45", "Playground disabled 0.45"], "the card's other controls after 次へ")
            expect.equal("\(next.card) \(next.bar)", "true 「次へ」を送信中…", "the card on screen, and the bar's line, right after 次へ while typing")
            expect.equal(nextGaveWay, true, "the typing line back 4.1 s after 次へ")
            expect.equal(pause.pressed, "✓ 中断 disabled 1.0", "words, state and opacity of the pressed 中断")
            expect.equal(pause.others, ["次へ disabled 0.45", "読んでいます disabled 0.45", "Playground disabled 0.45"], "the card's other controls after 中断")
            expect.equal("\(pause.card) \(pause.bar)", "true 「中断」を送信中…", "the card on screen, and the bar's line, right after 中断 while typing")
            expect.equal(asked, true, "the line that asks for a message over the typing line once 中断 arrived")
            expect.equal([pauseGaveWay, typingAfter], [true, true], "the typing line back 4.1 s after 中断, typing still on")
        }

        // Value: protects=issue 80: with a Draft left in the Input box, which no longer has the keyboard, a press shows the
        //   same receipt, and its line stands over the Draft's notice until 4 s after the press, when the notice comes back;
        //   fails_when=HUD.refresh puts the Draft's notice before a press's line, or never gives it back;
        //   seam=the page's draft and focus messages; the HUD's clock stepped by the check, 8.2 s in all, inside the Draft's 30 s;
        //   no_claim=the Draft's own 30 s (W100)
        report.test("W132", "with a Draft left in the Input box, a press shows the same receipt, and its line stands over the Draft's notice until 4 s after the press") { expect in
            // Arrange: the presses before are 4 s old on the HUD's clock; a Draft, and the box lost the keyboard
            clock.now += BarLineRule.pressOverTypingSeconds
            receiptKeyboard(true, window: window)
            hud.mirrorPage.handlePageMessage(["type": "draft", "hasDraft": true])
            receiptKeyboard(false, window: window)
            let drafted = reach { exists(typingPath) && self.hud.label.stringValue == self.receiptDraftNotice }
            // Act: 次へ, then the HUD's clock 4.1 s past the press
            let nextOpened = openReceiptCard(receiptReadingCard("w132-1", page: 35), id: "w132-1", waited: true)
            hud.askOK.performClick(nil)
            let next = receiptSeen(pressed: hud.askOK)
            finishReceipt()
            clock.now += 3.3
            let nextGaveWay = reach { self.hud.label.stringValue == self.receiptDraftNotice }
            takeAnswerAsDW()
            // Act: 中断, the session takes it, then the clock 4.1 s past the press
            let pauseOpened = openReceiptCard(receiptReadingCard("w132-2", page: 36), id: "w132-2", waited: true)
            hud.askNo.performClick(nil)
            let pause = receiptSeen(pressed: hud.askNo)
            finishReceipt()
            takeAnswerAsDW()
            let asked = reach { self.hud.label.stringValue == self.receiptPauseLine }
            clock.now += 3.3
            let pauseGaveWay = reach { self.hud.label.stringValue == self.receiptDraftNotice }
            hud.mirrorPage.handlePageMessage(["type": "draft", "hasDraft": false])
            // Assert
            expect.equal([drafted, nextOpened, pauseOpened], [true, true, true], "the Draft's notice, and both cards up with their answers enabled")
            expect.equal(next.pressed, "✓ 次へ disabled 1.0", "words, state and opacity of the pressed 次へ")
            expect.equal(next.others, ["中断 disabled 0.45", "読んでいます disabled 0.45", "Playground disabled 0.45"], "the card's other controls after 次へ")
            expect.equal("\(next.card) \(next.bar)", "true 「次へ」を送信中…", "the card on screen, and the bar's line, right after 次へ with a Draft")
            expect.equal(nextGaveWay, true, "the Draft's notice back 4.1 s after 次へ")
            expect.equal(pause.pressed, "✓ 中断 disabled 1.0", "words, state and opacity of the pressed 中断")
            expect.equal(pause.others, ["次へ disabled 0.45", "読んでいます disabled 0.45", "Playground disabled 0.45"], "the card's other controls after 中断")
            expect.equal("\(pause.card) \(pause.bar)", "true 「中断」を送信中…", "the card on screen, and the bar's line, right after 中断 with a Draft")
            expect.equal(asked, true, "the line that asks for a message over the Draft's notice once 中断 arrived")
            expect.equal(pauseGaveWay, true, "the Draft's notice back 4.1 s after 中断")
        }

        // Value: protects=issue 80: inside the 0.8 s of the receipt no press counts: the second click of a double click, the
        //   other answer, a feedback button and the notification's answer change neither the answer, the inbox, the card,
        //   the bar nor what VoiceOver hears;
        //   fails_when=the card goes at the press (the second click then lands on whatever is under it), or a control of the
        //   card or the notification still answers;
        //   seam=the card's own buttons, and the closure the notification's actions call (AskNotifier.onAnswer);
        //   no_claim=a double click by a real pointer (performClick stands in)
        report.test("W133", "a second press inside the 0.8 s changes nothing: the rest of a double click, the other answer, a feedback button, the notification's answer") { expect in
            // Arrange: 次へ pressed on a card a dw waits for
            let opened = openReceiptCard(receiptReadingCard("w133-1", page: 37), id: "w133-1", waited: true)
            let inboxBefore = receiptInboxTexts().count
            hud.askOK.performClick(nil)
            spoken.removeAll()
            // Act: inside the 0.8 s
            hud.askOK.performClick(nil)
            hud.askNo.performClick(nil)
            for case let button as NSButton in hud.askExtras.arrangedSubviews { button.performClick(nil) }
            hud.askNotifier.onAnswer?("w133-1", "no")
            let after = receiptSeen(pressed: hud.askOK)
            let answer = answerFile("w133-1")
            let added = receiptInboxTexts().count - inboxBefore
            let heard = spoken
            finishReceipt()
            takeAnswerAsDW()
            // Assert
            expect.equal(opened, true, "the card came up with both answers enabled")
            expect.equal(after.pressed, "✓ 次へ disabled 1.0", "words, state and opacity of the pressed 次へ after the second presses")
            expect.equal(after.others, ["中断 disabled 0.45", "読んでいます disabled 0.45", "Playground disabled 0.45"], "the card's other controls after the second presses")
            expect.equal("\(after.card) \(after.bar)", "true 「次へ」を送信中…", "the card on screen, and the bar's line, after the second presses")
            expect.equal(answer, "w133-1 ok", "ask-answer.w133-1 after the second presses")
            expect.equal(added, 0, "inbox lines added by the presses")
            expect.equal(heard, [], "what VoiceOver heard after the first press")
        }

        // Value: protects=issue 80: a card dw writes inside the 0.8 s opens only after them, so the second click of a double
        //   click cannot answer it; then it opens with its own words and its answers enabled;
        //   fails_when=updateAsk opens the new card during the receipt, or the new card keeps the ✓ or a disabled control;
        //   seam=ask.json written by the check while the HUD's clock stands, the HUD's refresh run on the real clock;
        //   no_claim=a card dw replaced before the press (W90)
        report.test("W134", "a card written inside the 0.8 s opens after them, with its own words and its answers enabled") { expect in
            // Arrange: 次へ pressed on a card a dw waits for, and that dw takes the answer
            let opened = openReceiptCard(receiptReadingCard("w134-1", page: 38), id: "w134-1", waited: true)
            hud.askOK.performClick(nil)
            takeAnswerAsDW()
            // Act: the next dw writes its card inside the 0.8 s; the HUD's refreshes run while its clock stands
            waitAsThisProcess(for: "w134-2")
            try? "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"w134-2\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"このまま進めますか\"}"
                .write(toFile: askPath, atomically: true, encoding: .utf8)
            spin(0.3)
            let during = "\(hud.askID.isEmpty) \(hud.askPanel.isVisible) \(hud.askOK.label)"
            finishReceipt()
            let nextOpened = reach { self.hud.askID == "w134-2" && self.hud.askPanel.isVisible && self.hud.askOK.isEnabled }
            let next = "\(hud.askOK.label) \(hud.askOK.isEnabled) \(hud.askOK.alphaValue) / \(hud.askNo.label) \(hud.askNo.isEnabled) \(hud.askNo.alphaValue)"
            try? FileManager.default.removeItem(atPath: askPath)
            try? FileManager.default.removeItem(atPath: askWaiterPath)
            reach { !self.hud.askPanel.isVisible }
            // Assert
            expect.equal(opened, true, "the first card came up with both answers enabled")
            expect.equal(during, "true true ✓ 次へ", "no card open, the answered card on screen, and its ✓ 次へ, inside the 0.8 s")
            expect.equal(nextOpened, true, "the next card open once the HUD's clock passed 0.8 s")
            expect.equal(next, "続ける true 1.0 / キャンセル true 1.0", "words, state and opacity of the next card's answers")
        }

        // Value: protects=issue 80: once 中断 of a reading card reached the session the bar asks for the user's message, and
        //   keeps asking past the agent's tool call and ten minutes on the HUD's clock (no time limit); a new card from dw, or
        //   a narration, ends the request and puts their own line on the bar;
        //   fails_when=the request never shows (the bar waits for the agent's reaction as for 次へ), goes at the agent's
        //   tool call or after a time, or stays over a new card's line or a narration;
        //   seam=the answer file taken as dw takes it; bridge/tool-at, activity-narration, ask.json and status.txt written as
        //   the Bridge and dw write them;
        //   no_claim=a time limit on the wall clock (the request has none; the press's 120 s ended at its delivery); the
        //   message that ends it (W136)
        report.test("W135", "after 中断 the bar asks for a message once the press arrived, past the agent's tool call and ten minutes; a new card or a narration ends the request") { expect in
            // Arrange
            let firstOpened = openReceiptCard(receiptReadingCard("w135-1", page: 39), id: "w135-1", waited: true)
            // Act: 中断, and dw takes it
            hud.askNo.performClick(nil)
            finishReceipt()
            takeAnswerAsDW()
            let asked = reach { self.hud.label.stringValue == self.receiptPauseLine }
            // Act: the agent's tool call, and ten minutes on the HUD's clock; a refresh or two runs on the real clock
            try? "\(Int(Date().timeIntervalSince1970 * 1000))\n".write(toFile: toolAtPath, atomically: true, encoding: .utf8)
            clock.now += 600
            spin(0.3)
            let afterToolAndTenMinutes = hud.label.stringValue
            try? FileManager.default.removeItem(atPath: toolAtPath)
            // Act: dw opens the next card, with its own line
            let nextLine = "🙋 あなたの番：解説 40 を読んでください（終わったらHUDの「次へ」）"
            waitAsThisProcess(for: "w135-2")
            try? receiptReadingCard("w135-2", page: 40).write(toFile: askPath, atomically: true, encoding: .utf8)
            try? nextLine.write(toFile: statusPath, atomically: true, encoding: .utf8)
            let nextOpened = reach { self.hud.askID == "w135-2" && self.hud.askPanel.isVisible && self.hud.askNo.isEnabled }
            let nextShown = reach { self.hud.label.stringValue == nextLine }
            // Act: 中断 on it, dw takes it, then the agent narrates
            hud.askNo.performClick(nil)
            finishReceipt()
            takeAnswerAsDW()
            let askedAgain = reach { self.hud.label.stringValue == self.receiptPauseLine }
            Session.narrate()
            try? "解説 40 の続きを話します".write(toFile: statusPath, atomically: true, encoding: .utf8)
            let narrated = reach { self.hud.label.stringValue == "解説 40 の続きを話します" }
            // Assert
            expect.equal([firstOpened, nextOpened], [true, true], "both cards came up with their answers enabled")
            expect.equal(asked, true, "the request for a message on the bar once 中断 arrived")
            expect.equal(afterToolAndTenMinutes, receiptPauseLine, "the bar's line after the agent's tool call and ten minutes on the HUD's clock")
            expect.equal(nextShown, true, "the next card's own line on the bar once dw opened it")
            expect.equal(askedAgain, true, "the request for a message on the bar after 中断 on the next card")
            expect.equal(narrated, true, "the agent's narration on the bar in place of the request")
        }

        // Value: protects=issue 80: dw wait-user writes the card's own line (あなたの番：…（終わったらHUDの「次へ」）) and the agent's
        //   next dw say used to replace it; once the agent stopped saying a receipt, that line came back and asked for a
        //   press on a card that was gone: after 中断 the bar never shows it again, while the press travels, while the user
        //   types and after, and once their message was sent, arrived and was taken up; the agent's next line takes over;
        //   fails_when=the bar falls back to status.txt's line when nothing else is to say (HUD.refresh before the change),
        //   or the request for a message or the message's line does not show;
        //   seam=status.txt, ask-waiter, bridge/ack and bridge/tool-at written as dw and the Bridge write them; the page's
        //   focus messages; HUD.submitPrompt, the path of the Input box; the HUD's clock stepped past 4 s;
        //   no_claim=the same after 次へ (W122 and U333)
        report.test("W136", "after 中断 the bar never shows the card's own line again, while the press travels, while the user types, or once their message arrived; the agent's next line takes over") { expect in
            // Arrange: dw wait-user wrote the card's own line
            let own = "🙋 あなたの番：解説 41 を読んでください（終わったらHUDの「次へ」）"
            try? own.write(toFile: statusPath, atomically: true, encoding: .utf8)
            let opened = openReceiptCard(receiptReadingCard("w136-1", page: 41), id: "w136-1", waited: true)
            let ownShown = reach { self.hud.label.stringValue == own }
            var lines: [String] = []
            // Act: 中断, and dw takes it
            hud.askNo.performClick(nil)
            lines.append(hud.label.stringValue)
            finishReceipt()
            takeAnswerAsDW()
            reach { self.hud.label.stringValue == self.receiptPauseLine }
            lines.append(hud.label.stringValue)
            // Act: the user types past 4 s after the press, then leaves the box empty
            receiptKeyboard(true, window: window)
            clock.now += 3.3
            reach { self.hud.label.stringValue == self.receiptTypingLine }
            lines.append(hud.label.stringValue)
            receiptKeyboard(false, window: window)
            reach { !exists(typingPath) && self.hud.label.stringValue != self.receiptTypingLine }
            lines.append(hud.label.stringValue)
            // Act: their message is sent, arrives, and the agent calls a tool
            hud.submitPrompt("この関数は何を返しますか")
            lines.append(hud.label.stringValue)
            spin(0.05)
            Session.ack("inbox")
            reach { self.hud.pendingInput?.delivered != nil && self.hud.label.stringValue != "「メッセージ」を送信中…" }
            lines.append(hud.label.stringValue)
            spin(0.05)
            try? "\(Int(Date().timeIntervalSince1970 * 1000))\n".write(toFile: toolAtPath, atomically: true, encoding: .utf8)
            reach { self.hud.pendingInput.map { $0.done != nil } ?? true }
            lines.append(hud.label.stringValue)
            try? FileManager.default.removeItem(atPath: toolAtPath)
            // Act: the agent's next line
            Session.narrate()
            try? "解説 42 を開きます".write(toFile: statusPath, atomically: true, encoding: .utf8)
            let narrated = reach { self.hud.label.stringValue == "解説 42 を開きます" }
            // Assert
            let app = hud.agentIdentity.app
            expect.equal([opened, ownShown], [true, true], "the card up, and its own line on the bar before the press")
            expect.equal(lines, ["「中断」を送信中…", receiptPauseLine, receiptTypingLine, receiptPauseLine,
                                 "「メッセージ」を送信中…", "「メッセージ」が \(app) に届きました。応答を待っています…", "「メッセージ」が \(app) に届きました。応答を待っています…"],
                         "the bar's line at the press, once it arrived, while typing, after typing, and as the message was sent, arrived and was taken up")
            expect.equal(narrated, true, "the agent's next line on the bar")
        }

        // Value: protects=issue 80: an answer from the card's system notification has no card in sight: the card goes at
        //   once, with no receipt, and the bar's line, which VoiceOver hears once, is the receipt;
        //   fails_when=answerAsk shows the card's receipt for an answer from the notification, or says nothing on the bar;
        //   seam=the closure the notification's actions call (AskNotifier.onAnswer); the panel, the bar's line and what
        //   VoiceOver would hear, read right after;
        //   no_claim=the system notification itself (Notification Center is not driven)
        report.test("W137", "an answer from the system notification takes the card away at once, and the bar's line is its receipt") { expect in
            // Arrange
            let opened = openReceiptCard(receiptReadingCard("w137-1", page: 43), id: "w137-1", waited: true)
            spoken.removeAll()
            // Act: 次へ from the notification's action
            hud.askNotifier.onAnswer?("w137-1", "ok")
            let card = hud.askPanel.isVisible
            let bar = hud.label.stringValue
            let heard = spoken
            let answer = answerFile("w137-1")
            takeAnswerAsDW()
            // Assert
            expect.equal(opened, true, "the card came up with both answers enabled")
            expect.equal(card, false, "the card on screen right after the notification's 次へ")
            expect.equal(bar, "「次へ」を送信中…", "the bar's line right after the notification's 次へ")
            expect.equal(heard, ["「次へ」を送信中…"], "what VoiceOver heard at the notification's 次へ")
            expect.equal(answer, "w137-1 ok", "ask-answer.w137-1 right after the notification's 次へ")
        }
    }
}
