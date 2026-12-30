// Real Next dialog, native Input box and built Mirror page. Only the Bridge is a stand-in.
import AppKit
import Carbon.HIToolbox
import WebKit
@testable import StatusHUD

extension ActingCheck {
    /// Exercise the Input box's keyDown path in the Answers checks without posting a system key.
    private func shiftTabInInputBox() {
        guard let key = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .shift, timestamp: 0,
            windowNumber: hud.mirror.windowNumber, context: nil, characters: "\u{19}", charactersIgnoringModifiers: "\t",
            isARepeat: false, keyCode: UInt16(kVK_Tab)) else { return }
        hud.inputBox.textView.keyDown(with: key)
    }

    /// Inspect the rendered document in the HUD's own web view, after WebKit has painted twice.
    ///
    /// A call made just after the Mirror came back into view can go unanswered while the page is visible and ready:
    /// it is asked once more (issue 168: 2 of 30 runs on hosted Macs, each answered at once the second time).
    ///
    /// @param askAgain - Whether a call that gets no answer within 2 s, or an error, is asked once more. Pass false for an
    ///   expression that acts on the page, such as a click: a first call that was only late has acted already.
    func answerPage(_ expression: String, askAgain: Bool = true) -> String {
        let asks = askAgain ? 2 : 1
        var answer = "timed out"
        for ask in 1...asks {
            var value: String?
            hud.mirrorPage.webView.callAsyncJavaScript(
                "await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); return String(\(expression))",
                arguments: [:], in: nil, in: .page
            ) { result in value = (try? result.get()) as? String ?? "script error" }
            reach(within: 2) { value != nil }
            answer = value ?? "timed out"
            // Stop at an answer, or when no ask is left
            if (value != nil && value != "script error") || ask == asks { break }
            print("  · answerPage: the Mirror's page gave \(answer): asked once more")
            fflush(stdout)
        }
        return answer
    }

    /// Drive the Next dialog, the Input box and the local echo. This runs last, with its own owner generation.
    func phaseAnswers() {
        // Value: protects=the complete text on demand (#96); fails_when=a long section hides a
        // readable sentence or the button loses part of it; no_claim=the live display's exact width
        report.test("W211", "the section yields to the sentence and the Whole line opens only on request") { expect in
            let line = SentenceLabel(frame: NSRect(x: 0, y: 0, width: 1480, height: 35))
            let section = "【" + String(repeating: "章", count: 40) + "】 "
            let sentence = String(repeating: "文", count: 70)
            line.stringValue = section + sentence
            expect.equal(line.laidOutSentence, "【章章章章章章章章章章…】 " + sentence, "70 characters fit")
            expect.equal(line.sentenceWasCut, false, "the body of the sentence fits")
            let long = section + String(repeating: "文", count: 120)
            line.stringValue = long
            expect.equal(line.sentenceWasCut && line.laidOutSentence.hasSuffix("…"), true, "120 characters do not fit")
            let previous = hud.sentenceLabel.stringValue
            hud.sentenceLabel.stringValue = long
            hud.updateWholeLine()
            expect.equal(hud.wholeLineButton.isHidden || hud.wholeLine.isVisible, false, "closed before the press")
            hud.wholeLineButton.performClick(nil)
            expect.equal(hud.wholeLine.isVisible && !hud.wholeLine.ignoresMouseEvents, true, "open and takes clicks")
            expect.equal(hud.wholeLineLabel.stringValue, long, "complete section and sentence")
            hud.wholeLineButton.performClick(nil)

            // Leave the button, then hover long enough to read the Whole line before pressing.
            hud.box.layoutSubtreeIfNeeded()
            let button = hud.screenRect(of: hud.wholeLineButton)
            let outside = NSPoint(x: button.minX - 10, y: button.midY)
            let inside = NSPoint(x: button.midX, y: button.midY)
            let start = Date()
            hud.updateWholeLine(mouse: outside)
            hud.updateWholeLine(mouse: inside, now: start)
            hud.updateWholeLine(mouse: inside, now: start.addingTimeInterval(0.4))
            expect.equal(hud.wholeLine.isVisible, true, "hover opens the Whole line")
            hud.wholeLineButton.performClick(nil)
            hud.updateWholeLine(mouse: outside)
            expect.equal(hud.wholeLine.isVisible, true, "the first press keeps it open after the pointer leaves")
            // Keep the sentence pinned while the bar narrows and then moves without resizing.
            let saved = hud.panel.frame, savedMark = hud.sentenceLabel.mark, savedHole = hud.sentenceLabel.hole
            defer {
                hud.setBarFrameSilently(saved)
                hud.layoutBarForHeight()
                hud.sentenceLabel.mark = savedMark
                hud.sentenceLabel.hole = savedHole
                hud.sentenceLabel.stringValue = previous
                hud.updateWholeLine()
            }
            guard let screen = hud.panel.screen else {
                return expect.isTrue(false, found: "no Status bar screen", expected: "the screen for the Whole line")
            }
            let bar = NSRect(x: screen.frame.minX + 20, y: screen.frame.midY, width: 800, height: 35)
            hud.setBarFrameSilently(bar)
            hud.layoutBarForHeight()
            hud.box.layoutSubtreeIfNeeded()
            hud.updateWholeLine(mouse: outside)
            expect.equal(hud.wholeLine.isVisible, true, "the Whole line stays pinned on resize")
            expect.equal(hud.wholeLine.frame.width, 560, "the pinned Whole line follows the narrower bar")
            hud.setBarFrameSilently(bar.offsetBy(dx: 0, dy: 40))
            hud.updateWholeLine(mouse: outside)
            expect.near(Double(hud.wholeLine.frame.maxY), Double(hud.panel.frame.minY - 3), within: 1, "just below the moved bar")
            hud.wholeLineButton.performClick(nil)
            expect.equal(hud.wholeLine.isVisible, false, "the second press closes it")

            // A sentence about 13 points too wide beside the button fits when its 26 points and the gap of 6 return.
            hud.sentenceLabel.mark = ""
            hud.sentenceLabel.hole = nil
            let sample = String(repeating: "文", count: 100) as NSString
            let glyph = sample.size(withAttributes: [.font: hud.sentenceLabel.font]).width / 100
            let next = String(repeating: "文", count: Int(((hud.sentenceLabel.bounds.width + 13) / glyph).rounded()))
            hud.sentenceLabel.stringValue = next
            expect.equal(hud.sentenceLabel.sentenceWasCut, true, "the next sentence is cut beside the button")
            hud.updateWholeLine(mouse: outside)
            expect.equal(hud.wholeLineButton.isHidden, true, "the button yields to a sentence that fits")
            expect.equal(hud.sentenceLabel.laidOutSentence, next, "the complete next sentence")
        }

        let web = hud.mirrorPage
        Session.stop(false)
        Session.busy(true, tools: true, turnId: "questions")
        Session.toolRunning(true)
        let cursor = "\(bridgeDir)/inbox.offset"
        defer { try? FileManager.default.removeItem(atPath: cursor) }
        for path in [
            inboxPath, bridgeAckPath, bridgeInboxFailedPath, mirrorDraftPath, mirrorLivePath, feedPath,
            cursor, "\(bridgeDir)/answer-receipts.json", dialogPath,
        ] {
            try? FileManager.default.removeItem(atPath: path)
        }
        // dw start publishes zero before the owner when the inbox is empty.
        try? "0".write(toFile: cursor, atomically: true, encoding: .utf8)
        hud.refresh()
        try? FileManager.default.createDirectory(atPath: mirrorPageDir, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(atPath: mirrorPagePath)
        try? FileManager.default.copyItem(atPath: "packages/mirror/dist/index.html", toPath: mirrorPagePath)
        try? "questions".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
        let transcript =
            #"{"v":1,"sessionId":"questions","dropped":0,"rows":[{"kind":"tool","tool":"Bash","id":"running","input":{"command":"pwd"},"isRunning":true,"isErrored":false,"isInterrupted":false}]}"#
        // The first Transcript is late. A previous Session's file must not delay or accompany the local echo.
        try? transcript.replacingOccurrences(of: "questions", with: "previous").write(
            toFile: mirrorTranscriptPath, atomically: true, encoding: .utf8)
        try? #"{"v":1,"isBusy":true,"answers":[]}"#.write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
        try? "Membership".write(toFile: "\(stateDir)/step", atomically: true, encoding: .utf8)
        let reading =
            #"{"read":true,"text":"Membership を読んでください","id":"questions","ok":"次へ","no":"","buttons":["読んでいます"]}"#
        try? reading.write(toFile: dialogPath, atomically: true, encoding: .utf8)
        try? "\(getpid()) questions".write(toFile: dialogWaiterPath, atomically: true, encoding: .utf8)
        hud.refresh()
        settings.set("mirror.visible", 1)
        _ = hud.updateMirrorPage()
        let ready = reach(within: 10) { web.isReady && self.hud.updateMirrorPage() }
        spin(0.3)

        // Value: protects=the first question before an Answer exists (#96)
        //   fails_when=Shift+Tab blurs the box, changes the Draft or ends the wait of the Next dialog
        //   no_claim=the system dispatching the key to the Mirror
        report.test("W259", "Shift+Tab without an Answer keeps the Draft and the keyboard in the Input box") { expect in
            // Arrange
            let oldKey = hud.mirrorIsKey
            hud.mirrorIsKey = { true }
            let box = hud.inputBox
            defer {
                box.textView.insertText("", replacementRange: NSRange(location: 0, length: box.text.utf16.count))
                hud.mirror.makeFirstResponder(nil)
                hud.mirrorIsKey = oldKey
                hud.updateTypingFlag()
            }
            hud.showMirrorInput()
            box.textView.insertText("説明して", replacementRange: box.textView.selectedRange())
            expect.equal(answerPage("!!document.querySelector('.answers')"), "false", "no Answers area yet")
            expect.equal(hud.modBusy == true && exists(typingPath), true, "busy turn and active typing")

            // Act
            try? #"{"role":"agent","text":"回答中"}"#.write(toFile: feedPath, atomically: true, encoding: .utf8)
            expect.equal(hud.updateMirrorPage(), false, "the previous feed stays visible before a local Prompt")
            shiftTabInInputBox()
            expect.equal(box.text, "説明して", "Shift+Tab leaves the Draft alone with only a feed")
            try? FileManager.default.removeItem(atPath: feedPath)
            expect.equal(hud.updateMirrorPage(), true, "the waiting page replaces the empty feed")
            shiftTabInInputBox()
            let stayed = box.hasFirstResponder && exists(typingPath)
            _ = answerPage("document.readyState")

            // Assert
            expect.equal(stayed && box.hasFirstResponder && exists(typingPath), true, "no temporary focus loss")
            expect.equal(box.text, "説明して", "unchanged Draft")
            expect.equal(box.isBusy(), true, "Esc in the empty box stops the turn that runs")
            expect.equal(exists(dialogWaiterPath) && !exists(inboxPath), true, "wait stays open without sending")
        }

        let prompts = ["並べ替えのやり方は？", "/tmp/grid.png", "この画像を Issue に登録して /tmp/gold.png"]
        var items: [[String: Any]] = []
        // Value: protects=in-flight local sends (#99, #128); fails_when=three Prompts need the next
        // Bridge poll or are lost on redraw; no_claim=the real model (scripts/delivery-live-check);
        //   detail=three sends during a tool call each appear before the Bridge publishes them and survive the next
        //   Transcript redraw
        report.test("W209", "each Prompt appears before the Bridge publishes it and survives a tool redraw") { expect in
            expect.equal(ready, true, "the committed Mirror page is ready")
            expect.equal(web.webView.isHidden, false, "the page is visible before the first Transcript")
            for (index, text) in prompts.enumerated() {
                let start = Date()
                let id = (try? Data(contentsOf: URL(fileURLWithPath: inboxPath)))?.count ?? 0
                let sent = hud.submitPrompt(text)
                let visible = reach {
                    self.answerPage("Array.from(document.querySelectorAll('.prompt'), p => p.innerText).join(' ')").contains(text)
                }
                let took = Date().timeIntervalSince(start)
                print("Prompt \(index + 1) to local echo \(took) s")
                expect.equal(sent && visible, true, "the local Prompt appears without the Bridge")
                expect.equal(answerPage("document.querySelectorAll('.prompt').length"), String(index + 1), "Prompt count")
                if index == 0 {
                    expect.equal(web.webView.isHidden, false, "the first Prompt is visible without a Transcript")
                    expect.equal(answerPage("document.body.innerText.includes('pwd')"), "false", "no older Session")
                    // A Bridge that only publishes the feed must still be able to answer the first send.
                    _ = appendLine(feedPath, ["role": "agent", "text": "この列を選択します", "ts": 1])
                    hud.reloadFeed(force: false)
                    expect.equal(hud.scroll.isHidden, false, "the Bridge replied in the feed")
                    expect.equal(hud.textView.string.contains("この列を選択します"), true, "the reply stays readable")
                    try? transcript.write(toFile: mirrorTranscriptPath, atomically: true, encoding: .utf8)
                    expect.equal(hud.updateMirrorPage(), true, "the matching Transcript replaces the feed")
                    try? FileManager.default.removeItem(atPath: feedPath)
                    _ = reach(within: 10) { web.isReady }
                }
                items.append([
                    "kind": "prompt", "id": id, "text": text, "sentAt": start.timeIntervalSince1970 * 1000,
                    "deliveredAt": start.timeIntervalSince1970 * 1000, "readAt": start.timeIntervalSince1970 * 1000,
                ])
            }
            try? transcript.replacingOccurrences(of: "pwd", with: "date").write(
                toFile: mirrorTranscriptPath, atomically: true, encoding: .utf8)
            _ = hud.updateMirrorPage()
            let rows = answerPage("Array.from(document.querySelectorAll('.prompt'), p => p.innerText).join(' ')")
            expect.equal(prompts.allSatisfy { rows.contains($0) }, true, "all three stay after the tool changes (\(rows))")
        }
        // Value: protects=a press on the open Next dialog while an Answer is prepared (#96): the line about the Answer takes a
        //   row of its own under the buttons;
        //   fails_when=the line lies over 読んでいます or 次へ, on a Dialog of two rows or of one;
        //   seam=mirror-live.json as the Bridge writes it; the frames of the Dialog's own views; no_claim=how the line looks
        report.test("W208", "the line about an Answer leaves 読んでいます and 次へ clickable, also on a Dialog of one row") { expect in
            // Arrange: the session prepares the Answer to the three Prompts
            let live: [String: Any] = ["v": 1, "isBusy": true, "answers": [["id": 0, "items": items]]]
            try? JSONSerialization.data(withJSONObject: live).write(to: URL(fileURLWithPath: mirrorLivePath), options: .atomic)
            hud.refresh()
            let original = hud.dialog.label.stringValue
            defer {
                hud.dialog.label.stringValue = original
                _ = hud.dialog.layout()
            }
            // Act
            _ = hud.dialog.layout()
            let twoRows = (line: hud.dialog.answerLine.frame, extras: hud.dialog.extras.frame, ok: hud.dialog.okButton.frame)
            // A short label puts the buttons on the same row as the text
            hud.dialog.label.stringValue = "読む"
            let compact = hud.dialog.layout()
            let oneRow = (line: hud.dialog.answerLine.frame, extras: hud.dialog.extras.frame, ok: hud.dialog.okButton.frame)
            // Assert
            expect.equal(hud.dialog.extras.arrangedSubviews.compactMap { ($0 as? CapsuleButton)?.label }, ["読んでいます"], "the feedback buttons")
            expect.equal(hud.dialog.noButton.isHidden, true, "no second answer")
            expect.equal(hud.dialog.answerLine.title.hasPrefix("質問の回答を準備中"), true, "the line about the Answer (\(hud.dialog.answerLine.title))")
            expect.equal([twoRows.line.intersects(twoRows.extras), twoRows.line.intersects(twoRows.ok)], [false, false],
                         "the line over 読んでいます, and over 次へ, on the Dialog as it is")
            expect.equal(compact.height, 81, "one row plus the Answer")
            expect.equal([oneRow.line.intersects(oneRow.extras), oneRow.line.intersects(oneRow.ok)], [false, false],
                         "the line over 読んでいます, and over 次へ, on a Dialog of one row")
        }

        // Value: protects=one sound and a lasting link (#94, #96, #129); fails_when=answer steals focus,
        // forces a hidden Mirror open, omits the explanation or repeats the sound; no_claim=audio playback
        report.test("W210", "the reply stays unread while hidden and opens once with its reason, Issue title and link") {
            expect in
            var sounds: [String] = []
            hud.answers.sound = { sounds.append($0) }
            var answer: [String: Any] = ["id": 0, "items": items]
            func writeAnswer() {
                let live: [String: Any] = ["v": 1, "isBusy": true, "answers": [answer]]
                try? JSONSerialization.data(withJSONObject: live).write(
                    to: URL(fileURLWithPath: mirrorLivePath), options: .atomic)
                hud.refresh()
            }
            writeAnswer()
            expect.equal(hud.answerPreparingButton.isHidden, false, "preparing")
            expect.equal(hud.dialog.answerLine.title.hasPrefix("質問の回答を準備中"), true, "on the Dialog")
            expect.equal(hud.lastActivity, .other, "the open Next dialog no longer says waiting while a tool runs")
            settings.set("mirror.visible", 0)
            items.append([
                "kind": "reply",
                "text":
                    "同じ症状なので [Issue #127 Status bar](https://github.com/ryota-murakami/desktop-walkthrough/issues/127) に追加しました。",
                "at": Date().timeIntervalSince1970 * 1000,
            ])
            answer["items"] = items
            writeAnswer()
            expect.equal(sounds.isEmpty, true, "no sound until the Yield")
            // A failed receipt must keep the Answer visible without a signal a restart could repeat.
            let receiptPath = "\(bridgeDir)/answer-receipts.json"
            try? FileManager.default.removeItem(atPath: receiptPath)
            try? FileManager.default.createDirectory(atPath: receiptPath, withIntermediateDirectories: false)
            answer["end"] = ["reason": "wait", "at": Date().timeIntervalSince1970 * 1000]
            writeAnswer()
            expect.equal(hud.answers.unread, [0], "the Answer stays visible during the write failure")
            expect.equal(sounds, [], "quiet until the receipt can be saved")
            try? FileManager.default.removeItem(atPath: receiptPath)
            hud.refresh()
            expect.equal(hud.lastActivity, .waiting, "the Next dialog waits again after the Answer")
            spin(2)
            expect.equal(hud.mirror.isVisible, false, "Mirror stays off")
            expect.equal(sounds, ["answer"], "sound once")
            expect.equal(hud.answers.unread, [0], "unread")
            expect.equal(hud.answerArrivedButton.isHidden, false, "a lasting signal")
            // The unread Answer stays available while the bar has a more urgent failure.
            hud.showLayoutNotice(.restoreFailed(file: "hud-width", more: 0))
            hud.refresh()
            expect.equal(hud.sentenceLabel.stringValue.hasPrefix("前の配置に戻せませんでした（hud-width）"), true, "restore warning")
            hud.noteNotSent("新しい入力")
            expect.equal(hud.sentenceLabel.stringValue.hasPrefix("「新しい入力」を送れませんでした"), true, "delivery failure")
            hud.showMirrorInput()
            expect.equal(hud.answers.unread, [0], "asking again leaves the reply unread")
            // Esc in the empty box would stop the turn that runs here
            hud.mirror.makeFirstResponder(nil)
            // The chat still owns the keyboard on this Space. A reveal must survive the next refresh.
            let beforeReading = mirrorActivations
            let previousFront = hud.isClaudeInFront
            defer { hud.isClaudeInFront = previousFront }
            hud.isClaudeInFront = { true }
            hud.answerArrivedButton.performClick(nil)
            hud.refresh()
            expect.equal(hud.mirror.isVisible && hud.mirror.alphaValue > 0 && !hud.mirror.ignoresMouseEvents, true, "visible over the chat")
            hud.isClaudeInFront = { false }
            hud.refresh()
            hud.isClaudeInFront = { true }
            hud.refresh()
            expect.equal(hud.mirror.alphaValue, 0, "returning to the chat conceals it as usual")
            hud.isClaudeInFront = previousFront
            hud.refresh()
            let link = answerPage("document.querySelector('.answers a')?.href")
            expect.equal(link, "https://github.com/ryota-murakami/desktop-walkthrough/issues/127", "Issue link")
            let body = answerPage("document.querySelector('.answers')?.innerText")
            expect.equal(body.contains("同じ症状") && body.contains("Issue #127 Status bar"), true, "reason and title (\(body))")
            expect.equal(mirrorActivations, beforeReading, "no keyboard activation")
            expect.equal(hud.answers.unread.isEmpty, true, "the press read it")
            let restarted = Answers()
            restarted.sound = { sounds.append($0) }
            restarted.refresh(hud)
            expect.equal(sounds, ["answer"], "no second sound on restart")
            expect.equal(restarted.unread.isEmpty, true, "read after restart")
            // The restart probe sent its own document to this WebKit page. Restore the HUD's selection
            // now so the next refresh won't replace the focused Answers area during Shift+Tab.
            hud.answers.refresh(hud)
            expect.equal(answerPage("document.querySelector('.answers')?.dataset.open"), "true", "the HUD's selected Answer is open again")
        }

        // Value: protects=keyboard access to Answers over the frontmost chat (#96)
        //   fails_when=the focus transfer conceals the Mirror or a delayed request takes focus back
        //   no_claim=an OS activation or global shortcut
        report.test("W258", "Shift+Tab reaches the Answer over chat and respects a later request for the Input box") { expect in
            // Arrange
            let oldFront = hud.isClaudeInFront, oldKey = hud.mirrorIsKey
            hud.isClaudeInFront = { true }
            hud.mirrorIsKey = { true }
            defer {
                hud.mirror.makeFirstResponder(nil)
                hud.mirrorIsKey = oldKey
                hud.isClaudeInFront = oldFront
                hud.refresh()
            }
            hud.summonMirror()
            expect.equal(answerPage("!!document.querySelector('.answers')"), "true", "the reply is present")
            expect.equal(hud.inputBox.hasFirstResponder && exists(typingPath), true, "summoned over chat")

            // Act. A second summon while WebKit checks for an Answer wins.
            shiftTabInInputBox()
            hud.summonMirror()
            _ = answerPage("document.readyState")
            expect.equal(hud.inputBox.hasFirstResponder, true, "the later summon keeps the keyboard")
            shiftTabInInputBox()
            let moved = reach { !self.hud.inputBox.hasFirstResponder }
            hud.refresh()

            // Assert
            expect.equal(moved && !exists(typingPath), true, "the empty Input box released the keyboard")
            expect.equal(answerPage("document.activeElement?.matches('.answers')"), "true", "focused Answer")
            expect.equal(hud.mirror.alphaValue > 0 && !hud.mirror.ignoresMouseEvents, true, "visible after refresh")
            hud.isClaudeInFront = { false }
            hud.refresh()
            hud.isClaudeInFront = { true }
            hud.refresh()
            expect.equal(hud.mirror.alphaValue, 0, "returning to the chat conceals the Mirror as usual")
        }

        // Value: protects=issue 371: a long Answer stands whole in its box from the start, at its first line, and its last
        //   line comes into view by scrolling; the area keeps its share of the Mirror;
        //   fails_when=the text is folded again, the box grows with the text instead of scrolling, or it opens at its end;
        //   seam=mirror-live.json as the Bridge writes it, laid out by WebKit; no_claim=the wheel and the motion
        report.test("W524", "a long Answer shows its first line and scrolls to its last, with nothing folded") { expect in
            // Arrange: the Answer that was read gets 60 lines, more than the Mirror holds
            let before = try? Data(contentsOf: URL(fileURLWithPath: mirrorLivePath))
            defer {
                try? before?.write(to: URL(fileURLWithPath: mirrorLivePath), options: .atomic)
                hud.refresh()
            }
            let lines = (1...60).map { "- \($0) 行目" }.joined(separator: "\n")
            let now = Date().timeIntervalSince1970 * 1000
            let answer: [String: Any] = [
                "id": 0, "items": items.filter { $0["kind"] as? String == "prompt" } + [["kind": "reply", "text": lines, "at": now]],
                "end": ["reason": "wait", "at": now],
            ]
            try? JSONSerialization.data(withJSONObject: ["v": 1, "isBusy": true, "answers": [answer]]).write(
                to: URL(fileURLWithPath: mirrorLivePath), options: .atomic)
            hud.summonMirror()
            hud.refresh()
            let hasText = reach { self.answerPage("document.querySelector('.answer-content')?.innerText").contains("60 行目") }
            /// Whether the line that reads TEXT lies inside the box of the Answer.
            func isInView(_ text: String) -> String {
                answerPage("""
                    (() => {
                      const box = document.querySelector('.answer-content').getBoundingClientRect()
                      const line = [...document.querySelectorAll('.answer-text *')].findLast(e => e.innerText?.includes('\(text)'))
                      const at = line.getBoundingClientRect()
                      return at.top >= box.top - 1 && at.bottom <= box.bottom + 1
                    })()
                    """)
            }
            // Act
            let atStart = [answerPage("document.querySelector('.answer-content').scrollTop"), isInView("60 行目")]
            let folds = answerPage("[...document.querySelectorAll('.answers button')].filter(b => b.innerText.includes('続きを読む')).length")
            let scrolls = answerPage("(b => b.scrollHeight > b.clientHeight)(document.querySelector('.answer-content'))")
            let share = answerPage("document.querySelector('.answers').offsetHeight <= innerHeight * 0.75 + 1")
            _ = answerPage("(b => { b.scrollTop = b.scrollHeight })(document.querySelector('.answer-content'))")
            // Assert
            expect.equal(hasText, true, "the whole text is in the box")
            expect.equal(atStart, ["0", "false"], "the box starts at its top, with the last line below its edge")
            expect.equal(folds, "0", "no button stands for the rest")
            expect.equal([scrolls, share], ["true", "true"], "the box scrolls, and the area keeps to 75% of the Mirror")
            expect.equal(isInView("60 行目"), "true", "the last line after scrolling")
        }

        // Value: protects=delivery warnings for an unacknowledged Prompt after disconnection (#96);
        // fails_when=the eight-second warning cancels the two-minute deadline;
        // seam=the Bridge state file and the rendered Answers area;
        // no_claim=elapsed wall-clock time (the check advances the receipt clock)
        report.test("W212", "a missing ack takes the Prompt through the two delivery deadlines") { expect in
            // Arrange. Sending calls notePending, whose refresh reads bridge/state.json again.
            Session.noBridge()
            hud.syncModState()
            // The sixth offline send pushes the first out of the pager, without acknowledging it.
            for number in 1...5 {
                _ = appendLine(inboxPath, ["text": "未送信の質問\(number)", "at": Date().timeIntervalSince1970 * 1000])
            }
            let id = FileManager.default.contents(atPath: inboxPath)?.count ?? 0
            // Act
            expect.equal(hud.submitPrompt("まだ届いていない質問"), true, "published")
            let now = Date()
            expect.equal(hud.modBusy == nil, true, "the Bridge stays disconnected after the send refresh")
            hud.answers.refresh(hud, now: now.addingTimeInterval(10))
            // Assert
            let oldest = answerPage("Array.from(document.querySelectorAll('.prompt')).find(p => p.innerText.includes('未送信の質問1'))?.parentElement?.parentElement?.innerText")
            expect.equal(oldest.contains("まだ届いていません"), true, "off-pager Prompt still awaiting delivery (\(oldest))")
            let slow = answerPage("document.querySelector('.answer-status')?.innerText")
            expect.equal(slow.contains("まだ届いていません"), true, "after eight seconds (\(slow))")
            hud.answers.refresh(hud, now: now.addingTimeInterval(121))
            let lost = answerPage("document.querySelector('.answer-status')?.innerText")
            expect.equal(lost.contains("接続が切れました"), true, "after two minutes (\(lost))")
            expect.equal(hud.answers.unread, [], "no signal without delivery")
            expect.equal(hud.answers.preparing.isEmpty, true, "no progress for a lost send")

            // The Transcript still needs the delivery state after closing the lost Answer.
            hud.answers.receive(["action": "close", "id": id, "generation": receipt()["generation"] as? String ?? ""], hud: hud)
            hud.answers.refresh(hud, now: now.addingTimeInterval(121))
            expect.equal((receipt()["closed"] as? [Int])?.contains(id), true, "the lost Answer closed")
            let closed = answerPage("Array.from(document.querySelectorAll('.prompt')).find(p => p.innerText.includes('まだ届いていない質問'))?.parentElement?.parentElement?.innerText")
            expect.equal(closed.contains("接続が切れました"), true, "the closed Prompt stays lost (\(closed))")

            // A healthy Bridge can write an ack before its live document. Only a reload can
            // confirm it already passed this line and could not recover the corresponding Answer.
            try? "questions".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            let line = #"{"text":"最初"}"# + "\n"
            try? line.write(toFile: inboxPath, atomically: true, encoding: .utf8)
            try? #"{"kind":"inbox","offset":18}"#.write(toFile: bridgeAckPath, atomically: true, encoding: .utf8)
            try? #"{"v":1,"isBusy":true,"answers":[]}"#.write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
            Session.busy(true, tools: true, turnId: "reload")
            hud.syncModState()
            hud.answers.refresh(hud)
            hud.answers.refresh(hud, now: Date().addingTimeInterval(360))
            expect.equal(hud.answers.preparing, [0], "an ack alone does not end an Answer")
            try? #"{"v":1,"isBusy":true,"answers":[],"restoredInboxOffset":18}"#
                .write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
            hud.answers.refresh(hud)
            expect.equal(hud.answers.preparing, [], "the restored cursor passed the missing Answer")
            expect.equal(hud.answers.unread, [], "no arrival for an unrecovered Answer")
            let missing = answerPage("document.querySelector('.answer-status')?.innerText")
            expect.equal(missing.contains("回答を復元できませんでした") && missing.contains("入力欄に戻す"), true, "recovery (\(missing))")

            // A later delivery is beyond the restored offset and still awaits its own live update.
            try? (line + line).write(toFile: inboxPath, atomically: true, encoding: .utf8)
            try? #"{"kind":"inbox","offset":36}"#.write(toFile: bridgeAckPath, atomically: true, encoding: .utf8)
            hud.answers.refresh(hud)
            expect.equal(hud.answers.preparing, [18], "active delivery after reload")
            let active = #"{"id":18,"items":[{"kind":"prompt","id":18,"text":"最初","deliveredAt":1}]}"#
            try? #"{"v":1,"isBusy":true,"answers":[\#(active)],"restoredInboxOffset":18}"#
                .write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
            hud.answers.refresh(hud)
            expect.equal(hud.answers.preparing, [18], "the live Answer still waits for the reply")
            let count = answerPage("document.querySelector('.answer-controls')?.innerText")
            expect.equal(count.contains("2/2"), true, "the missing Answer stays reachable (\(count))")

            // Cursor commit precedes both the inbox ack and the live write. A later control ack
            // can also replace the inbox ack before the HUD reads it.
            defer { try? "0".write(toFile: cursor, atomically: true, encoding: .utf8) }
            try? "18".write(toFile: cursor, atomically: true, encoding: .utf8)
            for control in [false, true] {
                try? FileManager.default.removeItem(atPath: bridgeAckPath)
                if control {
                    try? #"{"kind":"control","offset":75}"#.write(toFile: bridgeAckPath, atomically: true, encoding: .utf8)
                }
                try? "questions".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
                try? #"{"v":1,"isBusy":true,"answers":[],"restoredInboxOffset":36}"#
                    .write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
                hud.answers.refresh(hud)
                let status = answerPage("document.querySelector('.answer-status')?.innerText")
                expect.equal(receipt()["startOffset"] as? Int, 18, "exclude the previous walkthrough")
                expect.equal(receipt()["acknowledged"] as? Int, 0, "no inbox ack")
                expect.equal(status.contains("回答を復元できませんでした") && status.contains("入力欄に戻す"), true,
                             "without inbox ack, control \(control) (\(status))")
            }

            // An ack for the first new Prompt must never bring back an earlier Walkthrough's Prompts.
            for raw: String? in [nil, "0junk", "+0", "999999"] {
                try? FileManager.default.removeItem(atPath: bridgeAckPath)
                try? line.write(toFile: inboxPath, atomically: true, encoding: .utf8)
                try? FileManager.default.removeItem(atPath: cursor)
                try? raw?.write(toFile: cursor, atomically: true, encoding: .utf8)
                try? "questions".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
                try? #"{"v":1,"isBusy":true,"answers":[]}"#.write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
                // Send before the first refresh for this owner.
                expect.equal(hud.submitPrompt("新しい質問"), true, "first send")
                let end = FileManager.default.contents(atPath: inboxPath)?.count ?? 0
                try? #"{"kind":"inbox","offset":\#(end)}"#.write(toFile: bridgeAckPath, atomically: true, encoding: .utf8)
                hud.answers.refresh(hud)
                let rows = answerPage("Array.from(document.querySelectorAll('.prompt'), p => p.innerText).join(' ')")
                expect.equal(receipt()["startOffset"] as? Int, 18, "inbox.offset \(raw ?? "missing")")
                expect.equal(hud.answers.preparing, [18], "only the new Answer")
                expect.equal(rows.contains("新しい質問") && !rows.contains("最初"), true, "Transcript (\(rows))")
            }

            // An unreadable offset must wait for a retry, even with an ack already on disk.
            try? FileManager.default.removeItem(atPath: cursor)
            try? FileManager.default.createDirectory(atPath: cursor, withIntermediateDirectories: false)
            try? "questions".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            hud.answers.refresh(hud)
            expect.equal(hud.answers.preparing, [], "no replay while inbox.offset cannot be read")
            try? FileManager.default.removeItem(atPath: cursor)
            try? "18".write(toFile: cursor, atomically: true, encoding: .utf8)
            hud.answers.refresh(hud)
            expect.equal(hud.answers.preparing, [18], "the next refresh reads the published offset")
        }

        // Value: protects=an older Bridge without Answers (#96); fails_when=the first idle refresh
        // erases the unread Answer or reopening repeats the signal; no_claim=the current Bridge, which supplies Answers directly
        report.test("W213", "legacy delivery waits for idle and the unread Answer survives another refresh") { expect in
            for path in [bridgeAckPath, inboxPath, toolClassPath, mirrorLivePath] {
                try? FileManager.default.removeItem(atPath: path)
            }
            try? "legacy".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            try? #"{"v":1,"isBusy":true}"#.write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
            Session.busy(true, tools: true, turnId: "legacy")
            hud.syncModState()
            // The HUD timer also publishes to this page while WebKit paints.
            let old = hud.answers
            let originalSound = old.sound
            defer { old.sound = originalSound }
            var sounds = [String]()
            old.sound = { sounds.append($0) }
            let line = #"{"text":"古い Bridge"}"# + "\n"
            try? line.write(toFile: inboxPath, atomically: true, encoding: .utf8)
            let ack = "{\"kind\":\"inbox\",\"offset\":\(line.utf8.count)}"
            try? ack.write(toFile: bridgeAckPath, atomically: true, encoding: .utf8)
            old.refresh(hud)
            expect.equal(old.preparing, [0], "waiting for idle")
            expect.equal(sounds.isEmpty, true, "ack alone has no sound")
            // Exercise the same owner check as the timer, which can run while WebKit paints.
            let owner = FileManager.default.contents(atPath: ownerPidPath)
            defer {
                if let owner { try? owner.write(to: URL(fileURLWithPath: ownerPidPath), options: .atomic) }
                else { try? FileManager.default.removeItem(atPath: ownerPidPath) }
                hud.housekeeping()
            }
            try? String(Int32.max).write(toFile: ownerPidPath, atomically: true, encoding: .utf8)
            hud.housekeeping()
            expect.equal(hud.ownerGoneSince != nil && hud.modBusy == true, true, "owner exited with busy state on disk")
            // End at wall-clock time so a regular refresh also sees the elapsed deadline.
            let now = Date().addingTimeInterval(-121)
            old.refresh(hud, now: now)
            old.refresh(hud, now: now.addingTimeInterval(119))
            expect.equal(old.preparing, [0], "before the connection deadline")
            old.refresh(hud, now: now.addingTimeInterval(121))
            expect.equal(old.preparing, [], "the stale busy state cannot keep the Answer preparing")
            let lost = answerPage("document.querySelector('.answer-status')?.innerText")
            expect.equal(lost.contains("接続が切れました"), true, "owner exited (\(lost))")
            expect.equal(lost.contains("入力欄に戻す"), true, "lost Answer can be restored")
            try? String(getpid()).write(toFile: ownerPidPath, atomically: true, encoding: .utf8)
            hud.housekeeping()
            old.refresh(hud)
            expect.equal(old.preparing, [0], "reconnected")
            Session.busy(false)
            hud.syncModState()
            old.refresh(hud)
            old.refresh(hud, now: Date().addingTimeInterval(2))
            expect.equal(sounds, ["answer"], "one signal")
            expect.equal(old.unread, [0], "unread until action")
            expect.equal(old.arrival, "Claude が答えました（ミラーの会話にあります）", "fallback")
            // A Bridge can advance its cursor independently of the start of this walkthrough.
            defer { try? "0".write(toFile: cursor, atomically: true, encoding: .utf8) }
            try? String(line.utf8.count).write(toFile: cursor, atomically: true, encoding: .utf8)
            expect.equal(try? String(contentsOfFile: cursor, encoding: .utf8), String(line.utf8.count), "cursor advanced")
            let restarted = Answers()
            restarted.sound = { sounds.append($0) }
            restarted.refresh(hud)
            expect.equal(restarted.unread, [0], "unread after restart")
            expect.equal(sounds, ["answer"], "no repeat")
        }

        // Value: protects=the Status bar after an Answer arrives (#96);
        //   fails_when=an unread Answer hides 次へ or the next Dialog;
        //   seam=the real buttons and Status bar; no_claim=delivery by a running dw
        report.test("W255", "an unread Answer leaves the Status bar to 次へ and the next Dialog") { expect in
            // Arrange. The Next dialog stays open while the Answer arrives.
            try? "progress".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            try? (#"{"text":"質問"}"# + "\n").write(toFile: inboxPath, atomically: true, encoding: .utf8)
            try? reading.write(toFile: dialogPath, atomically: true, encoding: .utf8)
            waitAsThisProcess(for: "questions")
            let now = Date().timeIntervalSince1970 * 1000
            let live = #"{"v":1,"isBusy":false,"answers":[{"id":0,"items":[{"kind":"prompt","id":0,"text":"質問","deliveredAt":1},{"kind":"reply","text":"回答","at":1}],"end":{"reason":"wait","at":\#(now)}}]}"#
            try? live.write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
            hud.refresh()
            expect.equal(hud.sentenceLabel.stringValue, "回答が届きました：ミラーの回答欄", "arrival")

            // Act. The waiter takes 次へ and publishes another Dialog.
            hud.dialog.okButton.performClick(nil)
            let sending = hud.sentenceLabel.stringValue
            try? FileManager.default.removeItem(atPath: dialogAnswerPath(for: "questions"))
            try? FileManager.default.removeItem(atPath: dialogWaiterPath)
            hud.refresh()
            hud.updatePending()
            let delivered = hud.sentenceLabel.stringValue
            let next = #"{"id":"next","text":"見えますか","line":"確認待ち：見えますか","ok":"見た"}"#
            try? next.write(toFile: dialogPath, atomically: true, encoding: .utf8)
            hud.refresh()
            hud.updatePending()
            let question = hud.sentenceLabel.stringValue
            // With no waiter the second press travels through the inbox.
            hud.dialog.okButton.performClick(nil)

            // Assert
            expect.equal(sending, "「次へ」を送信中…", "press")
            expect.equal(delivered, "「次へ」が Claude Code に届きました。応答を待っています…", "waiter took the press")
            expect.equal(question, "確認待ち：見えますか", "next Dialog")
            expect.equal(hud.sentenceLabel.stringValue, "「見た」を送信中…", "late press")
            expect.equal(hud.answers.unread, [0], "still unread")
            expect.equal(hud.answerArrivedButton.isHidden, false, "Answer still reachable")
        }

        // Value: protects=a second question while the first Answer is unread (#96);
        //   fails_when=the old arrival hides sending or preparing; seam=the Bridge publishes both Answers
        report.test("W256", "a new Prompt keeps its receipt and progress beside an unread Answer") { expect in
            // Arrange. A different owner starts with just one unread Answer.
            try? "another-question".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            let line = #"{"text":"質問"}"# + "\n"
            try? line.write(toFile: inboxPath, atomically: true, encoding: .utf8)
            try? reading.write(toFile: dialogPath, atomically: true, encoding: .utf8)
            let now = Date().timeIntervalSince1970 * 1000
            let first = #"{"id":0,"items":[{"kind":"prompt","id":0,"text":"質問","deliveredAt":1},{"kind":"reply","text":"回答","at":1}],"end":{"reason":"wait","at":\#(now)}}"#
            try? #"{"v":1,"isBusy":false,"answers":[\#(first)]}"#.write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
            hud.refresh()

            // Act in a later millisecond. The inbox truncates the HUD's full send time.
            spin(0.02)
            let sent = hud.submitPrompt("次の質問")
            let sending = hud.sentenceLabel.stringValue
            let at = Int((hud.pendingInput?.at.timeIntervalSince1970 ?? 0) * 1000)
            let prompt = #"{"kind":"prompt","id":\#(line.utf8.count),"text":"次の質問","sentAt":\#(at),"deliveredAt":\#(at)}"#
            let second = #"{"id":\#(line.utf8.count),"items":[\#(prompt)]}"#
            try? #"{"v":1,"isBusy":true,"answers":[\#(first),\#(second)]}"#.write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
            hud.refresh()

            // Assert
            expect.equal(sent, true, "sent")
            expect.equal(sending, "「メッセージ」を送信中…", "new receipt")
            expect.equal(hud.sentenceLabel.stringValue, "質問の回答を準備中：「次の質問」", "bar")
            expect.equal(hud.dialog.answerLine.title, "質問の回答を準備中：「次の質問」", "card")
            expect.equal(hud.answers.unread, [0], "earlier Answer still unread")
            expect.equal(hud.answerArrivedButton.isHidden, false, "earlier Answer still reachable")

            // The next arrival must also yield a new sentence while the first remains unread.
            let end = Date().timeIntervalSince1970 * 1000
            let reply = #"{"id":\#(line.utf8.count),"items":[\#(prompt),{"kind":"reply","text":"次の回答","at":\#(end)}],"end":{"reason":"wait","at":\#(end)}}"#
            try? #"{"v":1,"isBusy":false,"answers":[\#(first),\#(reply)]}"#.write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
            hud.refresh()
            expect.equal(hud.sentenceLabel.stringValue, "回答が届きました：ミラーの回答欄", "new arrival")
            expect.equal(hud.answers.unread, [0, line.utf8.count], "both stay unread")
            // A notification identifies its own Answer, even after the user reads it elsewhere.
            hud.dialog.notifier.onReveal?("answer:999999")
            expect.equal(hud.answers.unread, [0, line.utf8.count], "a missing Answer does not redirect")
            hud.dialog.notifier.onAnswer?("answer:\(line.utf8.count)", "ok")
            expect.equal(hud.answers.unread, [0], "the named Answer opens before the oldest unread one")
            hud.dialog.notifier.onReveal?("answer:\(line.utf8.count)")
            expect.equal(hud.answers.unread, [0], "reopening the read Answer leaves the other unread")
        }

        answerButtonsOnTheBar()

        // Value: protects=an Answer with more Prompts than the Transcript retains
        //   fails_when=the first local Prompt ages out and the reply or its actions disappear
        //   seam=one grouped Bridge snapshot; no_claim=the terminal's own scrollback
        report.test("W289", "the first of 401 grouped Prompts still identifies the Answer and its close action") { expect in
            // Arrange
            try? "group".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            let line = #"{"text":"質問"}"# + "\n"
            try? String(repeating: line, count: 401).write(toFile: inboxPath, atomically: true, encoding: .utf8)
            var group: [[String: Any]] = (0...400).map {
                ["kind": "prompt", "id": $0 * line.utf8.count, "text": "質問", "deliveredAt": 1]
            }
            group.append(["kind": "reply", "text": "回答", "at": 2])
            let answer: [String: Any] = ["id": 0, "items": group, "end": ["reason": "turn", "at": 3]]
            let live: [String: Any] = ["v": 1, "isBusy": false, "answers": [answer]]
            try? JSONSerialization.data(withJSONObject: live).write(to: URL(fileURLWithPath: mirrorLivePath), options: .atomic)
            // Act
            hud.refresh()
            let unread = hud.answers.unread
            hud.answers.receive(["action": "close", "id": 0, "generation": receipt()["generation"] as? String ?? ""], hud: hud)
            // Assert
            expect.equal(unread, [0], "the group survives Transcript truncation")
            expect.equal(receipt()["closed"] as? [Int], [0], "the group's close action persists")
        }

        // Value: protects=a failed delivery in the Transcript after closing the Answer;
        //   fails_when=the row claims the original Prompt arrived; no_claim=the cause of the Bridge failure
        report.test("W242", "closing a failed Answer keeps its failed delivery in the Transcript") { expect in
            // Arrange
            try? "failure".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            try? transcript.replacingOccurrences(of: "questions", with: "failure")
                .write(toFile: mirrorTranscriptPath, atomically: true, encoding: .utf8)
            let line = #"{"text":"失敗した質問"}"# + "\n"
            try? line.write(toFile: inboxPath, atomically: true, encoding: .utf8)
            try? #"{"v":1,"isBusy":true,"answers":[]}"#.write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
            try? "{\"failed\":[{\"offset\":\(line.utf8.count)}]}".write(toFile: bridgeInboxFailedPath, atomically: true, encoding: .utf8)
            hud.refresh()
            _ = hud.updateMirrorPage()
            expect.equal(reach(within: 10) { web.isReady }, true, "new Session page is ready")
            hud.refresh()
            let failed = answerPage("document.querySelector('.answer-status')?.innerText")
            // Act
            let clicked = answerPage("(() => {const b = document.querySelector('button[aria-label=この回答を閉じる]'); b?.click(); return !!b})()",
                                     askAgain: false)
            let closed = reach { self.answerPage("document.querySelector('.answer-status') === null") == "true" }
            let row = answerPage("document.querySelector('.prompt')?.parentElement?.parentElement?.innerText")
            // Assert
            expect.equal(failed.contains("渡せませんでした"), true, "failed before closing (\(failed))")
            expect.equal(clicked, "true", "found the close button")
            expect.equal(closed, true, "the failed Answer closed before checking the Transcript")
            expect.equal(row.contains("失敗した質問") && row.contains("渡せませんでした"), true, "original Prompt and failure (\(row))")
        }

        // The Mirror sends the generation published by the HUD with every Answer action.
        func receipt() -> [String: Any] {
            guard let data = FileManager.default.contents(atPath: "\(bridgeDir)/answer-receipts.json"),
                let fields = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
            return fields
        }

        // Value: protects=the Draft when restoring a failed Prompt; fails_when=restore replaces current text;
        // why_new=W242 only closes the Answer; seam=none; no_claim=IME composition
        report.test("W250", "入力欄に戻す fills an empty Input box and leaves a Draft intact") { expect in
            // Arrange
            let input = hud.inputBox.textView
            let restore: [String: Any] = ["action": "restore", "id": 0, "generation": receipt()["generation"] as? String ?? ""]
            hud.answers.receive(["action": "undo", "id": 0, "generation": receipt()["generation"] as? String ?? ""], hud: hud)
            input.string = "書きかけ"
            // Act
            hud.answers.receive(restore, hud: hud)
            let draft = input.string
            input.string = ""
            hud.answers.receive(restore, hud: hud)
            // Assert
            expect.equal(draft, "書きかけ", "Draft")
            expect.equal(input.string, "失敗した質問", "empty Input box")
        }

        // Value: protects=one retry per failed Prompt and the user's current Draft;
        // fails_when=a retry leaves the failure hint, appends twice or clears an edit;
        // seam=the Bridge's failed delivery record; no_claim=Bridge delivery
        report.test("W251", "two retry presses send once and clear only the automatically restored Draft") { expect in
            // Arrange. The Bridge gives up the Prompt from W242 while the Input box is empty.
            let generation = receipt()["generation"] as? String ?? ""
            let retry: [String: Any] = ["action": "retry", "id": 0, "generation": generation]
            let input = hud.inputBox
            input.textView.string = ""
            input.flushDraft()
            defer {
                input.textView.string = ""
                input.flushDraft()
            }
            let end = FileManager.default.contents(atPath: inboxPath)?.count ?? 0
            hud.rememberSent("メッセージ", inboxText: "失敗した質問", inboxEnd: end, userText: "失敗した質問", at: Date())

            // Let HUD.noteFailedDeliveries match the failure to the actual send.
            func failLastSend() {
                guard let sent = hud.sentInputs.last else { return }
                let record: [String: Any] = ["text": sent.inboxText, "offset": sent.inboxEnd,
                    "at": sent.at.addingTimeInterval(1).timeIntervalSince1970 * 1000]
                try? JSONSerialization.data(withJSONObject: ["failed": [record]])
                    .write(to: URL(fileURLWithPath: bridgeInboxFailedPath), options: .atomic)
                hud.updatePending()
                input.flushDraft()
            }
            failLastSend()
            expect.equal(input.shownHint, .notSent, "failure hint before retry")
            expect.equal(try? String(contentsOfFile: mirrorDraftPath, encoding: .utf8), "失敗した質問", "restored Draft")

            // Act
            hud.answers.receive(retry, hud: hud)
            hud.answers.receive(retry, hud: hud)
            // Assert
            let lines = (try? String(contentsOfFile: inboxPath, encoding: .utf8))?.split(separator: "\n") ?? []
            expect.equal(lines.count, 2, "original and retry")
            expect.equal(lines.last?.contains("失敗した質問"), true, "same Prompt")
            expect.equal(input.text, "", "the successful retry clears its restored text")
            expect.equal(input.shownHint, .sent, "the failure hint is gone")
            expect.equal(exists(mirrorDraftPath), false, "no duplicate Draft after restart")

            // If the next delivery also fails, editing that restoration makes it a new Draft.
            failLastSend()
            expect.equal(input.shownHint, .notSent, "the second failure restored the Prompt")
            boxText("書き直した質問")
            input.flushDraft()
            hud.answers.receive(["action": "retry", "id": end, "generation": generation], hud: hud)
            let afterEdit = (try? String(contentsOfFile: inboxPath, encoding: .utf8))?.split(separator: "\n")
            expect.equal(afterEdit?.count, 3, "retry after editing")
            expect.equal(afterEdit?.last?.contains("失敗した質問"), true, "retry sends the original")
            expect.equal(input.text, "書き直した質問", "kept the edit")
            expect.equal(try? String(contentsOfFile: mirrorDraftPath, encoding: .utf8), "書き直した質問", "saved the edit")
        }

        // Value: protects=the page an Answer linked; fails_when=a reused page number opens a different build;
        // why_new=W210 opens an Issue link only; seam=none; no_claim=concurrent publication during WebKit loading
        report.test("W252", "the Answer survives a rebuild but ignores a reused page number after dw explain --clear") { expect in
            // Arrange
            try? "pages".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
            try? (#"{"text":"図"}"# + "\n").write(toFile: inboxPath, atomically: true, encoding: .utf8)
            let live = #"{"v":1,"isBusy":true,"answers":[{"id":0,"readAt":1,"items":[{"kind":"prompt","id":0,"text":"図","deliveredAt":1}]}]}"#
            try? live.write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
            let folder = "\(explainDir)/pages"
            try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
            let index = #"{"current":1,"pages":[{"n":1,"file":"pages/001.html"},{"n":2,"file":"pages/002.html"}]}"#
            let html = #"<script id="dw-data" type="application/json">{"n":1,"buildId":"aaaa"}</script>"#
            try? "First".write(toFile: "\(folder)/001.md", atomically: true, encoding: .utf8)
            try? html.write(toFile: "\(folder)/001.html", atomically: true, encoding: .utf8)
            try? "other".write(toFile: "\(folder)/002.html", atomically: true, encoding: .utf8)
            try? index.write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
            hud.explainer.refresh()
            hud.explainer.show(1)
            hud.answers.refresh(hud)
            let shown = receipt()["shown"] as? [String: [String: String]]
            let key = shown?["0"]?.keys.first(where: { $0.hasPrefix("page:") }) ?? ""
            let action: [String: Any] = ["action": "surface", "id": 0, "generation": receipt()["generation"] as? String ?? "", "key": key]
            // Act
            hud.explainer.show(2)
            hud.answers.receive(action, hud: hud)
            let original = hud.explainer.shown
            // --rebuild writes new HTML without a buildId and leaves the Markdown in place.
            try? html.replacingOccurrences(of: #","buildId":"aaaa""#, with: "")
                .write(toFile: "\(folder)/001.html", atomically: true, encoding: .utf8)
            try? index.write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
            hud.explainer.refresh()
            hud.explainer.show(2)
            hud.answers.receive(action, hud: hud)
            let rebuilt = hud.explainer.shown
            // --clear archives the previous page. Even the same text now belongs to another page.
            try? FileManager.default.moveItem(atPath: "\(folder)/001.md", toPath: "\(folder)/original.md")
            try? "First".write(toFile: "\(folder)/001.md", atomically: true, encoding: .utf8)
            try? #"{"current":0,"pages":[]}"#.write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
            hud.explainer.refresh()
            try? html.replacingOccurrences(of: "aaaa", with: "bbbb")
                .write(toFile: "\(folder)/001.html", atomically: true, encoding: .utf8)
            try? index.write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
            hud.explainer.refresh()
            hud.explainer.show(2)
            hud.answers.receive(action, hud: hud)
            // Assert
            expect.equal(original, 1, "original page opened")
            expect.equal(rebuilt, 1, "the same Markdown opens after a template rebuild")
            expect.equal(hud.explainer.shown, 2, "stale press left the current page alone")
        }

        // Value: protects=the Stop button when a Bridge stalls under the lock;
        //   fails_when=the HUD waits for the stalled process, or holds its main thread for a second or more before it
        //   gives up the lock; no_claim=a particular lock owner, or a wait shorter than 1 s
        report.test("W243", "Stop reaches the switch and the control stream while a Bridge holds stop.lock") { expect in
            // Arrange. Release the lock independently so even the broken version finishes.
            let fd = open(stopLockPath, O_CREAT | O_RDWR, 0o600)
            guard fd >= 0, flock(fd, LOCK_EX | LOCK_NB) == 0 else {
                if fd >= 0 { close(fd) }
                expect.equal(false, true, "held stop.lock")
                return
            }
            Session.stop(false)
            // The holder lets go once Stop is back, or after 5 s when Stop waits for the lock, and says so before the
            // lock is free. Stop passes when it came back while the lock was still held, and within 1 s: setStop runs
            // on the main thread and tries the lock for 25 ms, and a hosted Mac once took 0.36 s with the lock still held
            // (issue 168), so 1 s leaves room for a late runner and still fails a freeze of a second
            let returned = DispatchSemaphore(value: 0)
            let lettingGo = DispatchSemaphore(value: 0)
            let unlock = DispatchSemaphore(value: 0)
            DispatchQueue.global().async {
                _ = returned.wait(timeout: .now() + 5)
                lettingGo.signal()
                close(fd)
                unlock.signal()
            }
            let at = Date()
            // Act
            setStop(true, at: at, turnId: "waiting")
            let elapsed = Date().timeIntervalSince(at)
            let heldOnReturn = lettingGo.wait(timeout: .now()) == .timedOut
            returned.signal()
            let control = (try? String(contentsOfFile: controlPath, encoding: .utf8))?.split(separator: "\n").last
            // Assert
            expect.isTrue(heldOnReturn, found: "the holder had let go of stop.lock when Stop came back, \(elapsed) s after the press",
                          expected: "Stop back while another process still holds stop.lock")
            expect.isTrue(elapsed < 1, found: "Stop came back \(elapsed) s after the press",
                          expected: "Stop back within 1 s while another process holds stop.lock")
            expect.equal(isStopOn(), true, "switch on")
            expect.equal(control?.contains("waiting"), true, "Stop sent to the waiting turn")
            expect.equal((try? String(contentsOfFile: stopAtPath, encoding: .utf8)), String(Int(at.timeIntervalSince1970 * 1000)), "press time")
            _ = unlock.wait(timeout: .now() + 6)
            Session.stop(false)
        }
    }
}
