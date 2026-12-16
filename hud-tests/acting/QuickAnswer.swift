// Phase Q of the acting check (issue 80, the Quick answer): what the HUD sends and shows for a question from the
// Mirror. W140: the inbox line names the Explainer's page and the open Note while they are on screen; W141: the HUD
// hands the live document's Quick answers to the Mirror's page and marks each `quick.shown` once in the timing log;
// W142: the line under the page's Input box follows a send in the bar's words. The Mirror's page is the check's own:
// it says it is ready and keeps what the HUD hands it, where the check reads it back.
import AppKit

extension ActingCheck {
    // MARK: Q, the Quick answer

    /// A Mirror page of the check's own: it posts `ready` as the real page does and keeps every call of the HUD.
    private var recordingPage: String {
        """
        <!doctype html><meta charset="utf-8"><body><script>
        window.dwHanded = { live: [], sendLines: [] };
        window.dwMirror = {
          receiveTranscript: function () { return true },
          receiveLive: function (d) { window.dwHanded.live.push(d); return true },
          receiveSendLine: function (t) { window.dwHanded.sendLines.push(t); return true },
          focusInput: function () {},
          scrollToBottom: function () {}
        };
        window.webkit.messageHandlers.dw.postMessage({ type: 'ready' });
        </script></body>
        """
    }

    /// Run script in the Mirror's page and wait for its answer: nil when none came within 5 s.
    private func pageValue(_ code: String) -> Any? {
        var answer: Any?
        var done = false
        hud.mirrorPage.webView.evaluateJavaScript(code) { value, _ in
            answer = value
            done = true
        }
        reach(within: 5) { done }
        return answer
    }

    /// The Quick answers of the last live document the page was handed, as JSON: each id, with `*` once the Session
    /// answered (`["a1*","a2"]`); "" before the page had any.
    private var handedQuick: String {
        let code = "window.dwHanded.live.length ? JSON.stringify((window.dwHanded.live[window.dwHanded.live.length - 1].quick || [])"
            + ".map(function (e) { return e.id + (e.hasReply ? '*' : '') })) : ''"
        return pageValue(code) as? String ?? ""
    }

    /// The last line the page was handed for under its Input box, as JSON (`"送信中…"`, `null`), or "" for none yet.
    private var handedSendLine: String {
        pageValue("window.dwHanded.sendLines.length ? JSON.stringify(window.dwHanded.sendLines[window.dwHanded.sendLines.length - 1]) : ''")
            as? String ?? ""
    }

    /// The fields of the last line of `bridge/inbox.jsonl`.
    private func lastInboxLine() -> [String: Any] {
        let body = (try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? ""
        let last = body.split(separator: "\n").last.map(String.init) ?? ""
        return (try? JSONSerialization.jsonObject(with: Data(last.utf8))) as? [String: Any] ?? [:]
    }

    /// The page number, the Note id and the text of the last inbox line, in words for a line of the report.
    private func lookedAtFields() -> String {
        let line = lastInboxLine()
        return "page \((line["page"] as? Int).map(String.init) ?? "-"), note \(line["note"] as? String ?? "-"), text \(line["text"] as? String ?? "-")"
    }

    /// The `quick.shown` lines of the walkthrough's timing log.
    private var quickShownMarks: Int {
        let log = (try? String(contentsOfFile: "\(stateDir)/timing/hud.tsv", encoding: .utf8)) ?? ""
        return log.split(separator: "\n").filter { $0.split(separator: "\t", omittingEmptySubsequences: false).dropFirst().first == "quick.shown" }.count
    }

    /// Write the live document as the Bridge writes it, with these Quick answers (id, and whether the Session answered).
    private func writeLive(_ entries: [(id: String, hasReply: Bool)]) {
        let quick = entries.map {
            "{\"id\":\"\($0.id)\",\"question\":\"この表は何ですか\",\"answer\":\"注文の一覧です。\",\"page\":3,\"fromNote\":false,\"hasReply\":\($0.hasReply)}"
        }
        try? "{\"v\":1,\"isBusy\":false,\"quick\":[\(quick.joined(separator: ","))]}".write(toFile: mirrorLivePath, atomically: true, encoding: .utf8)
    }

    /// W140 to W142.
    func phaseQuickAnswer() {
        defer {
            settings.set("mirror.visible", 0)
            settings.set("explain.visible", 0)
            try? FileManager.default.removeItem(atPath: noteKeptDir)
            try? FileManager.default.removeItem(atPath: explainIndexPath)
            try? FileManager.default.removeItem(atPath: "\(explainDir)/pages")
            try? FileManager.default.removeItem(atPath: mirrorPageDir)
            try? FileManager.default.removeItem(atPath: mirrorTranscriptPath)
            try? FileManager.default.removeItem(atPath: mirrorLivePath)
            try? FileManager.default.removeItem(atPath: mirrorOwnerPath)
            try? FileManager.default.removeItem(atPath: "\(stateDir)/timing")
            try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: inboxPath)
            hud.mirrorPage.send = nil
            hud.pendingInput = nil
            hud.pendingBar.removeFromSuperlayer()
            hud.reloadFeed(force: true)
            reach { !self.hud.notePopup.panel.isVisible && !self.hud.explainer.panel.isVisible }
        }

        // W140. Value: protects=issue 80: a Prompt sent from the Mirror names what the user looks at as they send it:
        //   the number of the Explainer's page while its panel is on screen, and the open Note's id while the Note panel
        //   is on screen; neither once it is closed, though `index.json` still names its page;
        //   fails_when=submitPrompt writes neither (the Bridge would have nothing to answer from), names the index's page
        //   while the panel is closed, or names a Note that is not on screen;
        //   seam=the Explainer and the Note panel fed as dw explain and dw note --keep feed them (pages of the check's
        //   own), HUD.submitPrompt, inbox.jsonl read back; no_claim=the Bridge's use of the fields (hooks/register.test.ts)
        report.test("W140", "the inbox line names the Explainer's page and the open Note while they are on screen, and neither once closed") { expect in
            // Arrange: page 3 in front, and a kept Note open
            try? FileManager.default.createDirectory(atPath: "\(explainDir)/pages", withIntermediateDirectories: true)
            try? "<!doctype html><meta charset=\"utf-8\"><body>3</body>".write(toFile: "\(explainDir)/pages/003.html", atomically: true, encoding: .utf8)
            try? "{\"current\":3,\"pages\":[{\"n\":3,\"title\":\"注文\",\"step\":\"\",\"file\":\"pages/003.html\"}]}"
                .write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
            try? FileManager.default.createDirectory(atPath: noteKeptDir, withIntermediateDirectories: true)
            try? """
            <!doctype html><meta charset="utf-8"><body style="margin:0;background:#222"><div style="height:90px"></div>
            <script>window.webkit.messageHandlers.dw.postMessage({type: 'size', id: 'q1', height: 90});</script>
            """.write(toFile: "\(noteKeptDir)/q1.html", atomically: true, encoding: .utf8)
            try? "{\"id\": \"q1\", \"title\": \"質問\", \"width\": 460, \"seq\": 1, \"anchor\": [200, 200, 300, 40]}"
                .write(toFile: "\(noteKeptDir)/q1.json", atomically: true, encoding: .utf8)
            let pageShown = reach(within: 10) { self.hud.explainer.shown == 3 && self.hud.explainer.panel.isVisible }
            let noteShown = reach(within: 10) { self.hud.notePopup.currentID == "q1" && self.hud.notePopup.panel.isVisible }
            // Act: a question with both on screen, with the Explainer closed, and with the Note gone too
            hud.submitPrompt("この表の 3 列目は何ですか")
            let both = lookedAtFields()
            settings.set("explain.visible", 0)
            let pageClosed = reach { !self.hud.explainer.panel.isVisible }
            hud.submitPrompt("このメモの意味は")
            let noteOnly = lookedAtFields()
            try? FileManager.default.removeItem(atPath: noteKeptDir)
            let noteClosed = reach(within: 5) { !self.hud.notePopup.panel.isVisible }
            hud.submitPrompt("続けてください")
            let neither = lookedAtFields()
            // Assert
            expect.equal([pageShown, noteShown, pageClosed, noteClosed], [true, true, true, true],
                         "page 3 shown, the Note shown, the Explainer closed, the Note gone")
            expect.equal(both, "page 3, note q1, text この表の 3 列目は何ですか", "the line sent with both on screen")
            expect.equal(noteOnly, "page -, note q1, text このメモの意味は", "the line sent with the Note alone on screen")
            expect.equal(neither, "page -, note -, text 続けてください", "the line sent with neither on screen")
        }

        // The Mirror open with the check's recording page, as when a user writes in it, and the timing log dw start makes
        hud.pendingInput = nil
        settings.set("mirror.visible", 1)
        try? FileManager.default.createDirectory(atPath: mirrorPageDir, withIntermediateDirectories: true)
        try? recordingPage.write(toFile: mirrorPagePath, atomically: true, encoding: .utf8)
        try? "issue-80-session\n".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
        try? "{\"sessionId\":\"issue-80-session\",\"rows\":[]}\n".write(toFile: mirrorTranscriptPath, atomically: true, encoding: .utf8)
        try? FileManager.default.createDirectory(atPath: "\(stateDir)/timing", withIntermediateDirectories: true)
        let pageReady = reach(within: 10) { !self.hud.mirrorPage.webView.isHidden && self.hud.mirrorPage.isReady }

        // W141. Value: protects=issue 80: the HUD hands the live document's Quick answers to the Mirror's page, and marks
        //   quick.shown in the timing log once for each answer, at the moment it first hands it over: a later document
        //   with the same answer (dimmed once the Session answered) adds no mark;
        //   fails_when=the page is not handed the list, an answer is marked at every write of the live document (dw
        //   timing would end the row at the wrong answer), or a new answer is not marked;
        //   seam=bridge/mirror-live.json written as the Bridge writes it, the check's recording page, timing/hud.tsv read
        //   back; no_claim=the page's drawing (packages/mirror) and dw timing's row (scripts/dw-check)
        report.test("W141", "the HUD hands the live document's Quick answers to the page and marks quick.shown once for each") { expect in
            // Act: an answer, the same answer dimmed, then a second answer, each once the page has the one before
            writeLive([("a1", false)])
            let first = reach(within: 5) { self.handedQuick == "[\"a1\"]" }
            spin(0.1)
            writeLive([("a1", true)])
            let second = reach(within: 5) { self.handedQuick == "[\"a1*\"]" }
            let marksAfterTheSame = quickShownMarks
            spin(0.1)
            writeLive([("a1", true), ("a2", false)])
            let third = reach(within: 5) { self.handedQuick == "[\"a1*\",\"a2\"]" }
            // Assert
            expect.equal([pageReady, first, second, third], [true, true, true, true],
                         "the page ready, and handed the first, the dimmed and the second live document (last: \(handedQuick))")
            expect.equal(marksAfterTheSame, 1, "quick.shown lines after the same answer was handed twice")
            expect.equal(quickShownMarks, 2, "quick.shown lines after a second answer")
        }

        // W142. Value: protects=issue 80: the line under the page's Input box follows a Prompt sent from the Mirror in the
        //   bar's words: 送信中… at once, then that it reached the agent's app once the Bridge acknowledged it, for 4 s on
        //   the HUD's clock, then nothing; a Prompt whose line could not be written shows nothing there (the bar says it);
        //   fails_when=the page is not handed the line, the words differ from the bar's, the arrival stays past 4 s or
        //   goes before, or a failed send says 送信中…;
        //   seam=HUD.submitPrompt, bridge/ack as the Bridge writes it, the check's clock, inbox.jsonl made read-only;
        //   no_claim=a send the bar calls late (after 20 s of the wall clock), and the page's drawing (packages/mirror)
        report.test("W142", "the line under the page's Input box says 送信中…, then that the Prompt arrived for 4 s, and nothing for a failed send") { expect in
            // Act: a Prompt sent, acknowledged, then 3.9 s and 4.1 s on the HUD's clock
            hud.submitPrompt("この表は何ですか")
            let sending = reach(within: 5) { self.handedSendLine == "\"送信中…\"" }
            Session.ack("inbox")
            let arrivedLine = "\"\(hud.agentIdentity.app) に届きました\""
            let arrived = reach(within: 5) { self.handedSendLine == arrivedLine }
            clock.now += 3.9
            spin(0.9)
            let stillThere = handedSendLine
            clock.now += 0.2
            let gone = reach(within: 5) { self.handedSendLine == "null" }
            // A Prompt that cannot be written: the inbox read-only
            try? FileManager.default.setAttributes([.posixPermissions: 0o444], ofItemAtPath: inboxPath)
            let written = hud.submitPrompt("書けない質問")
            spin(0.9)
            let afterFailure = handedSendLine
            try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: inboxPath)
            // Assert
            expect.equal([sending, arrived, gone], [true, true, true], "送信中…, then the arrival, then nothing (\(handedSendLine))")
            expect.equal(stillThere, arrivedLine, "the line 3.9 s after the arrival")
            expect.equal(written, false, "the Prompt written into the read-only inbox")
            expect.equal(afterFailure, "null", "the line after a send that failed")
        }
    }
}
