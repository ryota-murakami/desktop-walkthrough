import AppKit
import WebKit
@testable import StatusHUD

extension ActingCheck {
    /// Run twelve independent checks under the usual acting time limit.
    func phaseNavigation() {
        hud.layoutNotice = nil
        Session.stop(false)
        Session.busy(false)
        hud.refresh()
        try? FileManager.default.createDirectory(atPath: explainDir, withIntermediateDirectories: true)
        barNavigation()
        explainerNavigation()
        noteNavigation()
        dialogNavigation()
        mirrorNavigation()
        previewNavigation()
        keyNavigation()
        menuNavigation()
        mainMenuKeys()
        aboutWindow()
        notifications()
    }

    /// Seconds a surface's web page has to load and to answer. The cases hold that a page shows, not how fast: WebKit took
    /// over 3 s on a slow CI runner (W227). No runner needs 20 s, and a page that never shows still fails its case.
    private var pageLimit: TimeInterval { 20 }

    /// Traverse actual visible views, including labels nested under the web view's siblings.
    private func views(_ root: NSView?) -> [NSView] {
        guard let root, !root.isHidden else { return [] }
        return [root] + root.subviews.flatMap { views($0) }
    }

    private func labels(_ window: NSWindow) -> [String] {
        views(window.contentView).compactMap { ($0 as? NSTextField)?.stringValue }
    }

    /// The HUD's own web view in a surface, nil while the surface shows none.
    private func webView(_ window: NSWindow) -> WKWebView? {
        views(window.contentView).lazy.compactMap { $0 as? WKWebView }.first
    }

    /// Read the DOM after WebKit has processed a page change, in the HUD's own WKWebView.
    private func page(_ window: NSWindow, _ expression: String) -> String {
        guard let view = webView(window) else { return "no page" }
        var answer: String?
        view.evaluateJavaScript("String(\(expression))") { value, _ in answer = value as? String ?? "script error" }
        reach(within: pageLimit) { answer != nil }
        return answer ?? "no reply"
    }

    private func publish(_ path: String, _ text: String) {
        try? text.write(toFile: path, atomically: true, encoding: .utf8)
    }

    private func barNavigation() {
        // Value: protects=the live Status bar; fails_when=an old answer or idle hint wins over new work or the next move vanishes; no_claim=Bridge latency
        report.test("W225", "the Status bar follows narration, answers, idle turns, drafts and Stop") { expect in
            // Arrange
            let receipt = "\(bridgeDir)/answered.json", owner = "\(bridgeDir)/status-card", idle = "\(bridgeDir)/idle-since"
            func checkLine(_ line: String) {
                hud.refresh()
                expect.equal(hud.sentenceLabel.stringValue, line, "Status bar")
            }
            // Act and Assert
            publish(statusPath, "古い説明")
            try? FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSinceNow: -240)], ofItemAtPath: statusPath)
            checkLine("古い説明")
            // Simulate the previous hint without registering a system-wide shortcut in this check.
            expect.equal(reach { !self.hud.stateBadge.isHidden && self.hud.lastBadgeActivity != nil }, true, "idle badge")
            hud.stateBadge.toolTip = "セッションの状態：待機中（⌃⌥⌘S でいつでも止められます）"
            hud.applySetting("stop.hotkey")
            expect.equal(hud.stateBadge.toolTip?.contains("⌃⌥⌘S"), false, "idle hint updates without a new status")
            expect.equal(hud.sentenceLabel.mark, "（4 分前）", "age without a section flow")
            publish(flowPath, "注文の検索 → 保存")
            checkLine("注文の検索 → 保存")
            unlink(flowPath)
            publish(statusPath, "準備中…")
            checkLine("準備中…")
            publish(statusPath, "注文履歴を開きます")
            checkLine("注文履歴を開きます")
            publish(owner, "order")
            publish(receipt, #"{"id":"order","label":"次へ","paused":false}"#)
            checkLine("✅ 「次へ」と答えました。エージェントが次を準備しています…")
            publish(receipt, #"{"id":"order","label":"中断","paused":true}"#)
            checkLine("⏸ 「中断」と答えました。エージェントは止まって待っています")
            publish(owner, "new")
            checkLine("注文履歴を開きます")
            publish(owner, "order")
            publish(statusPath, "注文履歴を確認しました")
            checkLine("注文履歴を確認しました")
            spin(0.02)
            publish(idle, "\(Int(Date().timeIntervalSince1970 * 1000))")
            checkLine("エージェントは待機中です。Mirror からメッセージを送れます")
            waitAsThisProcess(for: "new")
            checkLine("注文履歴を確認しました")
            unlink(dialogWaiterPath)
            publish(statusPath, "💬 チャットで質問しています。ターミナルで答えてください")
            checkLine("💬 チャットで質問しています。ターミナルで答えてください")
            publish(statusPath, String(repeating: "注文", count: 80))
            hud.refresh()
            expect.equal(hud.wholeLineButton.isHidden, false, "long narration")
            expect.equal(hud.wholeLineButton.accessibilityLabel(), "全文を表示", "Whole line")
            publish(statusPath, "注文履歴")
            hud.showLayoutNotice(.applied)
            checkLine("Default Layout を適用しました（Settings card → Layout）")
            hud.showLayoutNotice(.turnedOff)
            checkLine("Default Layout を解除しました（Settings card → Layout）")
            hud.layoutNotice = nil
            let key = KeyWindowStandIn()
            let saved = hud.mirrorIsKey
            settings.set("mirror.visible", 1)
            hud.mirrorIsKey = { key.isKey }
            boxKeyboard(true, window: key)
            boxText("注文の明細を確認")
            reach { exists(typingPath) }
            checkLine("入力中：Enter で送信。画面操作は待機中です")
            boxKeyboard(false, window: key)
            reach { self.hud.draftHold == .waiting }
            checkLine("Mirror の Input box に Draft があります。画面操作は 30 秒待ちます")
            clock.now += 31
            reach { self.hud.draftHold == .left }
            checkLine("注文履歴・Mirror に Draft があります")
            boxText("")
            hud.mirrorIsKey = saved
            settings.set("mirror.visible", 0)
            reach { self.hud.draftHold == .none }
            hud.notePending("次へ", route: .message)
            checkLine("「次へ」を送信中…")
            hud.pendingInput?.delivered = Date()
            checkLine("「次へ」が Claude Code に届きました。応答を待っています…")
            hud.notePending("次へ", route: .message, at: Date(timeIntervalSinceNow: -21))
            checkLine("「次へ」がまだ届いていません（セッションが別の処理中かもしれません。チャットも確認してください）")
            hud.noteNotSent("注文履歴の続きを確認します")
            checkLine("「注文履歴の続きを確認しま…」を送れませんでした。もう一度押してください")
            expect.equal(hud.sentenceLabel.sentenceWasCut, false, "the retry instruction fits")
            hud.pendingInput = nil
            Session.busy(true)
            Session.act()
            expect.equal(reach { !self.hud.actingLabel.isHidden }, true, "acting plate")
            expect.equal(hud.stopButton.accessibilityLabel(), "エージェントを停止", "take the Mac back")
            hud.stopButton.toolTip = "エージェントの処理を今すぐ止めます（⌃⌥⌘S でも止められます）"
            hud.applySetting("stop.hotkey")
            expect.equal(hud.stopButton.toolTip, "エージェントの処理を今すぐ止めます", "Stop hint updates during the same action")
            Session.endAct()
            Session.toolClass("other")
            expect.equal(reach { !self.hud.preparingLabel.isHidden }, true, "preparing plate")
            expect.equal(hud.preparingLabel.words, "Claude preparing", "shortcut disabled")
            // Exercise the enabled configuration without registering a system-wide shortcut.
            hud.preparingLabel.showPreparing(shortcut: "⌃⌥⌘S")
            expect.equal(hud.preparingLabel.words, "Claude preparing（⌃⌥⌘S で停止）", "shortcut enabled")
            hud.layoutBarForHeight()
            hud.toggleStop()
            checkLine("停止を送信中です。もう一度押すと再送します")
            expect.equal(hud.stopButton.accessibilityLabel(), "停止を再送", "retry")
            expect.equal(hud.stopButton.layer?.borderWidth ?? -1, 0, "resending keeps the solid Stop button")
            hud.applySetting("stop.hotkey")
            expect.equal(hud.stopButton.toolTip, "停止を再送", "shortcut changes keep the pending Stop action")
            expect.equal(hud.stopButton.isEnabled, true, "Stop stays available")
            Session.ack("stop")
            hud.updatePending()
            checkLine("停止しました。Mirror の Input box からメッセージを送ると再開します")
            expect.equal(hud.stopButton.accessibilityLabel(), "停止を解除", "resume")
            expect.equal(hud.stopButton.layer?.borderWidth ?? -1, 1, "only acknowledged Stop shows the outline")
            Session.busy(false)
            Session.stop(false)
            hud.clearPendingStop()
            settings.set("mirror.visible", 0)
            hud.refresh()
        }
    }

    private func explainerNavigation() {
        // Value: protects=number, title, next page and fallback explanations; fails_when=WebKit presents source without its reason; no_claim=real renderer availability
        report.test("W226", "the Explainer names its page, offers navigation and explains source text") { expect in
            // Arrange
            let panel = hud.explainer.panel
            let template = (try? String(contentsOfFile: "explainer/page.html", encoding: .utf8)) ?? ""
            let folder = "\(explainDir)/pages"
            try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
            let data = #"{"n":1,"title":"注文履歴","markdown":"注文番号"}"#
            let html = template.replacingOccurrences(of: "<!--DW_DATA-->", with: data)
            publish("\(folder)/1.html", html)
            let broken = "<script>window.marked={parse:()=>'<pre><code class=\"language-mermaid\">bad graph</code></pre>'}</script>"
            publish("\(folder)/2.html", html.replacingOccurrences(of: "</head>", with: broken + "</head>"))
            // Without its charset WebKit reads the page as windows-1252, and its text never matches
            publish("\(folder)/3.html", "<!doctype html><meta charset=\"utf-8\"><body>保存</body>")
            publish(explainIndexPath, #"{"current":1,"pages":[{"n":1,"title":"注文履歴","file":"pages/1.html"},{"n":2,"title":"処理の流れ","file":"pages/2.html"},{"n":3,"title":"保存","file":"pages/3.html"}]}"#)
            settings.set("explain.visible", 1)
            // Act and Assert
            hud.refresh()
            expect.equal(reach(within: pageLimit) { self.labels(panel).contains("1/3") }, true, "page number")
            expect.equal(labels(panel).contains("注文履歴"), true, "page title")
            expect.equal(reach(within: pageLimit) { self.page(panel, "document.body.innerText").contains("表示の部品が足りないため、文のまま表示しています") }, true, "raw Markdown explained")
            let next = views(panel.contentView).compactMap { $0 as? NSButton }.first { $0.accessibilityLabel() == "次のページ" }
            expect.equal(next?.isEnabled, true, "next page")
            next?.performClick(nil)
            expect.equal(reach(within: pageLimit) { self.page(panel, "document.body.innerText").contains("この図は描けませんでした。下は元の文です") }, true, "diagram source explained")
            expect.equal(labels(panel).contains("2/3"), true, "second page")
            hud.explainer.show(3)
            expect.equal(labels(panel).contains("3/3"), true, "last page")
            // Hold the real page hint longer than a local WebKit navigation. Its commit cannot be delayed.
            // The end of a navigation ends the hint, so page 3 finishes before the case starts a hint of its own
            expect.equal(reach(within: pageLimit) { self.page(panel, "document.body.innerText") == "保存" }, true, "last page's text")
            expect.equal(reach(within: pageLimit) { self.webView(panel)?.isLoading == false }, true, "last page finished")
            _ = page(panel, "document.body.innerText=''")
            hud.explainer.loading.start()
            // Due after 0.3 s, it came up to 1.1 s after the start on a hosted Mac, which runs the HUD's timers late
            expect.equal(reach(within: pageLimit) { self.labels(panel).contains("読み込み中…") }, true, "load state")
            hud.explainer.loading.end()
            expect.equal(next?.isEnabled, false, "no fourth page")
            hud.explainer.setProgress(read: 2, total: 2, animated: false)
            expect.equal(labels(panel).contains("✓ 2/2"), true, "all read")
            // The only page, which lacks its libraries: the next move the table names is a control the panel
            // offers there (issue 177)
            publish(explainIndexPath, #"{"current":1,"pages":[{"n":1,"title":"注文履歴","file":"pages/1.html"}]}"#)
            hud.refresh()
            hud.explainer.show(1)
            expect.equal(reach(within: pageLimit) { self.labels(panel).contains("1/1") }, true, "the only page")
            expect.equal(reach(within: pageLimit) { self.page(panel, "document.body.innerText").contains("表示の部品が足りないため、文のまま表示しています") }, true,
                         "the only page says why it shows the Markdown")
            expect.equal(next?.isEnabled, false, "no next page on the only page")
            var named: String?
            if let row = NavigationRule.states(.explainer).first(where: { $0.id == "librariesMissingLast" }),
               case let .control(_, name) = row.next { named = name }
            let control = views(panel.contentView).compactMap { $0 as? NSButton }.first { named != nil && $0.accessibilityLabel() == named }
            expect.equal(named, "Explainer を閉じる", "the move the table names for the only page")
            expect.equal(control?.isEnabled, true, "that control, on the panel and enabled")
            settings.set("explain.visible", 0)
            hud.refresh()
            expect.equal(panel.isVisible, false, "closed")
            hud.explainer.show(0)
            expect.equal(hud.explainer.shown, 0, "cleared")
        }
    }

    private func noteNavigation() {
        // Value: protects=the Note's current step, help and overflow; fails_when=folding, selecting or scrolling removes the way back; no_claim=pointer hit testing
        report.test("W227", "the Note names its folded row, current step and remaining text") { expect in
            // Arrange
            settings.set("reading.marks", 1)
            let panel = hud.notePanel.panel
            let template = (try? String(contentsOfFile: "explainer/note.html", encoding: .utf8)) ?? ""
            let text = (1...42).map { "注文 \($0) の明細" }.joined(separator: "\n\n")
            let rows: [[String: Any]] = (1...10).map { i in
                ["n": i, "name": "注文 \(i)", "place": "Order.swift:\(i)", "checked": false,
                 "state": i == 10 ? "current" : "explained", "markdown": i == 10 ? text : "注文 \(i) の説明"]
            }
            let steps: [String: Any] = ["current": 10, "view": 10, "total": 10, "selection": 1, "rows": rows]
            let object: [String: Any] = ["id": "order", "steps": steps, "markdown": text]
            let payload = (try? JSONSerialization.data(withJSONObject: object)).flatMap { String(data: $0, encoding: .utf8) } ?? ""
            keepNote("list", seq: 1, title: "注文一覧")
            hud.refresh()
            keepNote("order", seq: 2, title: "注文の詳細", page: template.replacingOccurrences(of: "<!--DW_DATA-->", with: payload))
            hud.refresh()
            // Act and Assert
            expect.equal(reach(within: pageLimit) { self.hud.notePanel.openID == "order" && panel.isVisible }, true, "current Note")
            let folded = hud.notePanel.headers["list"]
            expect.equal(folded?.accessibilityLabel()?.contains("注文一覧"), true, "title")
            expect.equal(folded?.accessibilityHelp(), "Note を開く", "folded row")
            expect.equal(folded?.toolTip, "Note を開く", "tooltip")
            expect.equal(folded?.titleLabel.toolTip, "注文一覧\nNote を開く", "the folded title's tooltip keeps the whole title")
            let body = "document.body.innerText"
            expect.equal(reach(within: pageLimit) { self.page(panel, body).contains("Stepper 10/10") }, true, "current step")
            expect.equal(page(panel, body).contains("エディタの選択はステップ 1 のまま"), true, "editor selection")
            expect.equal(page(panel, body).contains("未確認"), true, "unchecked lines")
            expect.equal(page(panel, body).contains("を表示"), true, "folded Stepper")
            _ = page(panel, "document.querySelector('.gap').click()")
            expect.equal(page(panel, body).contains("たたむ"), true, "expanded Stepper")
            _ = page(panel, "document.querySelector('[data-step=\"2\"]').click()")
            expect.equal(page(panel, body).contains("現在のステップ 10 に戻る"), true, "return to the current step")
            _ = page(panel, "document.querySelector('#viewing-back').click()")
            _ = page(panel, "window.scrollTo(0,0)")
            let more = "document.querySelector('#more:not([hidden])')?.innerText"
            expect.equal(reach(within: pageLimit) { self.page(panel, more) == "↓ 続きがあります" }, true, "more Note text")
            expect.equal(panel.accessibilityHelp(), "↓ 続きがあります", "overflow help")
            _ = page(panel, "window.scrollTo(0,document.documentElement.scrollHeight)")
            expect.equal(reach(within: pageLimit) { self.page(panel, more) == "undefined" && panel.accessibilityHelp() == nil }, true, "at bottom")
            expect.equal(page(panel, body).contains("理解した"), true, "mark understood")
            _ = page(panel, "window.scrollTo(0,0)")
            expect.equal(reach(within: pageLimit) { panel.accessibilityHelp() == "↓ 続きがあります" }, true, "scroll back up")
            clearNotes()
        }
    }

    private func dialogNavigation() {
        // Value: protects=the Dialog's own question and the choice on the bar; fails_when=a Dialog outlives its question or a dormant waiter hides the choice; no_claim=system notification delivery
        report.test("W228", "the Dialog names each handover and keeps the answer controls through a timeout") { expect in
            // Arrange
            let question = "注文を確認しますか"
            let line = "❓ 確認待ち：注文を確認しますか（HUDの 続ける／戻る で答えてください）"
            publishDialog(id: "order", text: question, ok: "続ける", no: "戻る", line: line)
            waitAsThisProcess(for: "order")
            // Act and Assert
            hud.refresh()
            expect.equal(hud.dialog.label.stringValue, question, "question")
            expect.equal([hud.dialog.okButton.label, hud.dialog.noButton.label], ["続ける", "戻る"], "two answers")
            expect.equal(hud.sentenceLabel.stringValue, line, "bar and Dialog agree")
            unlink(dialogWaiterPath)
            hud.refresh()
            expect.equal(hud.dialog.okButton.isEnabled, true, "gone waiter")
            expect.equal(hud.dialogButton.accessibilityLabel(), "Dialog を表示／隠す", "bring the Dialog back")
            let step = "🙋 あなたの番：注文を選んでください（終わったらHUDの「完了」）"
            publishDialog(id: "step", text: "注文を選んでください", ok: "完了", no: "戻る", line: step)
            hud.refresh()
            expect.equal(hud.dialog.okButton.label, "完了", "the user's step")
            expect.equal(hud.sentenceLabel.stringValue, step, "step and next move")
            publish(dialogPath, #"{"id":"reading","read":true,"text":"注文の説明を読んでください","ok":"次へ","no":"","buttons":["読んでいます"]}"#)
            hud.refresh()
            let extras = hud.dialog.extras.arrangedSubviews.compactMap { ($0 as? CapsuleButton)?.label }
            expect.equal(extras, ["読んでいます"], "reading actions")
            expect.equal(hud.dialog.okButton.label, "次へ", "Next dialog")
            Session.stop(true)
            hud.refresh()
            expect.equal(hud.dialog.panel.isVisible, false, "withdrawn by Stop")
            Session.stop(false)
            unlink(dialogPath)
            hud.refresh()
        }
    }

    private func mirrorNavigation() {
        // Value: protects=the latest Transcript row and the Answer controls; fails_when=an edit looks new or End and the pill fail to return; no_claim=network response time
        report.test("W229", "the Mirror shows new Rows, delivery, Answers and the way back to the latest Row") { expect in
            // Arrange
            let window = hud.mirror
            let web = hud.mirrorPage
            let scroll = "document.querySelector('.mirror-scroll')"
            let pill = "document.querySelector('.new-rows')"
            func rows(_ count: Int) {
                let list: [[String: String]] = (1...count).map {
                    ["id": "m\($0)", "kind": "prompt", "text": "注文 \($0) を確認します", "origin": "composer"]
                }
                // MirrorTranscriptHeader reads only the first 512 bytes. The Bridge writes the owner before Rows.
                if let data = try? JSONSerialization.data(withJSONObject: list), let json = String(data: data, encoding: .utf8) {
                    publish(mirrorTranscriptPath, #"{"v":1,"sessionId":"orders","dropped":0,"rows":\#(json)}"#)
                }
                _ = hud.updateMirrorPage()
            }
            try? FileManager.default.createDirectory(atPath: mirrorPageDir, withIntermediateDirectories: true)
            try? FileManager.default.removeItem(atPath: mirrorPagePath)
            try? FileManager.default.copyItem(atPath: "packages/mirror/dist/index.html", toPath: mirrorPagePath)
            publish(mirrorOwnerPath, "orders")
            publish(mirrorLivePath, #"{"v":1,"isBusy":true,"answers":[]}"#)
            Session.busy(true)
            settings.set("mirror.visible", 1)
            rows(60)
            hud.refresh()
            // Act and Assert
            expect.equal(reach(within: pageLimit) { web.isReady }, true, "Mirror ready")
            expect.equal(hud.mirrorStateLabel.stringValue, "● 作業中", "working")
            expect.equal(reach(within: pageLimit) { self.page(window, "document.body.innerText").contains("注文 60") }, true, "latest row")
            _ = page(window, "\(scroll).scrollTop=0")
            spin(0.2)
            rows(61)
            expect.equal(reach(within: pageLimit) { self.page(window, "\(pill)?.innerText") == "↓ 新しい行" }, true, "new row below")
            expect.equal(page(window, "\(pill)?.getAttribute('aria-label')"), "新しい行へ移動", "pill label")
            _ = page(window, "\(pill)?.click()")
            let bottom = "\(scroll).scrollHeight - \(scroll).clientHeight - \(scroll).scrollTop < 2 && !\(pill)"
            expect.equal(reach(within: pageLimit) { self.page(window, bottom) == "true" }, true, "press returns to the end")
            _ = page(window, "\(scroll).scrollTop=0")
            spin(0.2)
            rows(62)
            expect.equal(reach(within: pageLimit) { self.page(window, "\(pill)?.innerText") == "↓ 新しい行" }, true, "second arrival")
            _ = page(window, "document.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))")
            expect.equal(reach(within: pageLimit) { self.page(window, bottom) == "true" }, true, "End returns")
            // Use a real Prompt, then vary its live receipts to exercise the WebKit controls.
            let path = URL(fileURLWithPath: inboxPath)
            let question = "注文の保存先は？"
            let id = (try? Data(contentsOf: path))?.count ?? 0
            expect.equal(hud.submitPrompt(question), true, "send a question")
            let selector = "document.querySelector('.answer-status')"
            func status(_ expected: String, _ words: String) {
                let text = answerPage("\(selector)?.innerText")
                expect.equal(answerPage("\(selector)?.dataset.state"), expected, words)
                expect.equal(text.contains(words), true, "status \(text)")
            }
            status("sending", "送信中…")
            let time = Date().timeIntervalSince1970 * 1000
            var items: [[String: Any]] = [["id": id, "kind": "prompt", "deliveredAt": time, "text": question]]
            func reply(_ reason: String? = nil) {
                var answer: [String: Any] = ["id": id, "items": items]
                if let reason { answer["end"] = ["at": time + 10, "reason": reason] }
                let live: [String: Any] = ["v": 1, "isBusy": true, "answers": [answer]]
                try? JSONSerialization.data(withJSONObject: live).write(to: URL(fileURLWithPath: mirrorLivePath), options: .atomic)
                hud.refresh()
            }
            reply()
            status("preparing", "Answer を準備中")
            reply("turn")
            status("empty", "文章での返事はありません")
            expect.equal(answerPage("\(selector)?.innerText.includes('Input box に戻す')"), "true", "recover the question")
            items.append(["kind": "reply", "at": time + 1, "text": "注文履歴です"])
            reply()
            status("writing", "Answer を書いています…")
            reply("stop")
            status("stopped", "停止しました（返事は途中までです）")
            reply("turn")
            status("there", "Answer が届きました")
            expect.equal(answerPage("document.querySelector('.answer-unread')?.innerText"), "● 未読 1", "unread")
            _ = hud.submitPrompt("次の注文は？")
            let end = (try? Data(contentsOf: path))?.count ?? 0
            publish(bridgeInboxFailedPath, "{\"failed\":[{\"offset\":\(end)}]}")
            hud.refresh()
            status("failed", "もう一度送る")
            expect.equal(answerPage("document.querySelector('.answer-controls span')?.innerText"), "Answer 2/2", "pager")
            _ = page(window, "document.querySelector('[aria-label=\"この Answer を閉じる\"]').click()")
            expect.equal(answerPage("document.body.innerText.includes('元に戻す')"), "true", "undo close")
            _ = hud.submitPrompt("接続していますか？")
            Session.busy(false)
            hud.refresh()
            expect.equal(hud.mirrorStateLabel.stringValue, "○ 待機中（メッセージ待ち）", "waiting")
            Session.noBridge()
            hud.refresh()
            expect.equal(hud.mirrorStateLabel.stringValue, "（Bridge 未接続）", "no connection")
            hud.answers.refresh(hud, now: Date(timeIntervalSinceNow: 121))
            status("lost", "接続が切れました。チャットを確認してください")
            settings.set("mirror.visible", 0)
        }
    }

    private func previewNavigation() {
        // Value: protects=the Code preview's path and timeout; fails_when=the spinner, GitHub action or replacement vanishes
        //   seam=the panel schedules the real watchdog, the check fires it after observing the loading hint
        //   no_claim=GitHub availability or main queue timing
        report.test("W230", "Code preview leaves its GitHub action available on timeout and cancels closure on replacement") { expect in
            // Arrange
            let preview = CodePreviewPanel()
            let schedule = preview.scheduleShownTimeout
            var timeout: DispatchWorkItem?
            var delay: TimeInterval = 0
            preview.scheduleShownTimeout = { seconds, action in
                delay = seconds
                timeout = action
            }
            let window = preview.panel
            let frame = NSRect(x: 400, y: 330, width: 600, height: 230)
            let link = CodeLink(owner: "acme", repo: "shop", ref: "abc1234567890", path: "src/Order.swift", lines: 1...2)
            let code = CodePreviewContent(link: link, anchor: frame, text: "let total = 100\nprint(total)\n", open: 1...2,
                marked: 1...2, notice: nil, note: nil, isValuesNote: false, values: [:], valueSource: nil)
            var closed = 0
            preview.onClose = { panel in closed += 1; panel.dismiss() }
            publish(codePagePath, "<!doctype html><body></body>")
            // Act and Assert
            preview.present(code, at: frame, forward: true)
            expect.equal(labels(window).contains("読み込み中…"), false, "no loading flash")
            // A single run loop iteration can service the spinner and the timeout before the check sees either.
            expect.equal(reach(within: pageLimit) { self.labels(window).contains("読み込み中…") }, true, "slow load")
            expect.equal(delay, 5, "shown receipt deadline")
            expect.isTrue(timeout != nil, found: "no watchdog", expected: "a scheduled timeout")
            preview.scheduleShownTimeout = schedule
            timeout?.perform()
            expect.equal(labels(window).contains("読み込み中…"), false, "the timeout clears the loading hint")
            expect.equal(labels(window).contains("コードを読み込めませんでした。上のパスを押すと GitHub で開きます"), true, "GitHub recovery")
            expect.equal(views(window.contentView).contains { $0.accessibilityLabel() == "src/Order.swift、GitHub で開く" }, true, "actionable path")
            expect.equal(closed, 0, "still readable")
            publish(codePagePath, (try? String(contentsOfFile: "explainer/code.html", encoding: .utf8)) ?? "")
            preview.present(code, at: frame, forward: true)
            expect.equal(reach(within: pageLimit) { preview.isDrawn }, true, "code painted")
            expect.equal(views(window.contentView).contains { $0.accessibilityLabel() == "Code preview をピン留め" }, true, "pin")
            preview.setPinned(true)
            expect.equal(views(window.contentView).contains { $0.accessibilityLabel() == "ピン留めを外す" }, true, "unpin")
            spin(4.1)
            expect.equal(closed, 0, "old failure cannot close a replacement")
            let notice = CodePreviewContent(link: link, anchor: frame, text: "", open: 1...2, marked: nil,
                notice: [CodePreviewNotice.first(status: "missing"), CodePreviewNotice.second(editor: nil)], note: nil,
                isValuesNote: false, values: [:], valueSource: nil)
            preview.present(notice, at: frame, forward: true)
            expect.equal(reach(within: pageLimit) { preview.isDrawn }, true, "notice painted")
            expect.equal(page(window, "document.body.innerText").contains("このコミットに、このファイルはありません"), true, "missing file")
            expect.equal(page(window, "document.body.innerText").contains("リンクをクリックすると GitHub で開きます"), true, "GitHub link")
            preview.dismiss()
        }
    }

    private func keyNavigation() {
        // Value: protects=the visible Key display; fails_when=keys or automatic dismissal stop; no_claim=the app receiving the key
        report.test("W231", "the Key display shows the key combination and leaves without a press") { expect in
            // Arrange
            settings.set("keycast.show", 1)
            // Act
            publish(keyCastPath, "cmd+s\n")
            // Assert
            expect.equal(reach { self.labels(self.hud.keyDisplay.panel).contains("⌘S") }, true, "key display")
            // That it leaves, not how soon: a busy runner took longer than 4 s (CI, 2026-12-24)
            expect.equal(reach(within: 20) { !self.hud.keyDisplay.panel.isVisible }, true, "fades")
            settings.set("keycast.show", 0)
        }
    }

    private func menuNavigation() {
        // Value: protects=menu status and stop action; fails_when=the menu offers a different action from the bar; no_claim=system placement
        report.test("W232", "the menu names the current state and the available Stop or resume action") { expect in
            // Arrange
            Session.busy(false)
            hud.refresh()
            let menu = NSMenu()
            // Act and Assert
            hud.menuBarItem.menuNeedsUpdate(menu)
            expect.equal(menu.items.first?.title, "状態：待機中", "heading")
            expect.equal(menu.items.contains { $0.title == "エージェントを停止" }, true, "stop")
            expect.equal(menu.items.contains { $0.title == "Mirror を開く" }, true, "open Mirror")
            Session.stop(true)
            hud.refresh()
            hud.menuBarItem.menuNeedsUpdate(menu)
            expect.equal(menu.items.first?.title, "状態：停止中", "stopped")
            expect.equal(menu.items.contains { $0.title == "停止を解除" }, true, "resume")
            Session.stop(false)
        }
    }

    private func mainMenuKeys() {
        // Value: protects=the keys every Mac app has work while the user types in the Mirror, and lose nothing they typed
        //   fails_when=Command-Comma opens no settings, Command-W closes the Mirror under the open Dialog or clears the Draft,
        //   Command-H leaves the HUD in sight, or Command-Q ends it although the menu bar shows the app before it
        //   seam=key events handed to the main menu, as AppKit does; no_claim=which app the keyboard goes back to
        report.test("W491", "Command-Comma opens the settings, Command-W closes them and then the Mirror with the Draft kept, Command-H hides the HUD, and Command-Q does nothing") { expect in
            // Arrange
            let savedIsKey = hud.mirrorIsKey, visible = settings.value("mirror.visible"), draft = hud.inputBox.textView.string
            // The check runs without the shortcut that hides the HUD, and Command-H asks for a way back
            let menuBarItem = settings.value("bar.menuBarItem")
            settings.set("bar.menuBarItem", 1)
            settings.set("mirror.visible", 1)
            hud.mirrorIsKey = { true }
            hud.mirrorPreviousApp = nil
            hud.inputBox.textView.string = "書きかけ"
            defer {
                if hudHidden { hud.toggleHidden() }
                hud.settingsCard.dismiss()
                hud.mirrorIsKey = savedIsKey
                hud.inputBox.textView.string = draft
                settings.set("mirror.visible", visible)
                settings.set("bar.menuBarItem", menuBarItem)
            }
            func press(_ key: String) -> Bool {
                let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0, windowNumber: 0, context: nil,
                                             characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: 0)
                return event.map { NSApp.mainMenu?.performKeyEquivalent(with: $0) == true } ?? false
            }
            // Act
            _ = press(",")
            let opened = hud.settingsCard.isOpen
            _ = press("w")
            let afterFirst = (hud.settingsCard.isOpen, settings.isOn("mirror.visible"))
            _ = press("w")
            let afterSecond = (settings.isOn("mirror.visible"), hud.inputBox.textView.string)
            _ = press("h")
            let hidden = hudHidden
            let quits = press("q")
            // Assert
            expect.equal(opened, true, "the settings card after Command-Comma")
            expect.equal(afterFirst.0, false, "the settings card after Command-W")
            expect.equal(afterFirst.1, true, "the Mirror under it")
            expect.equal(afterSecond.0, false, "the Mirror after a second Command-W")
            expect.equal(afterSecond.1, "書きかけ", "the Draft")
            expect.equal(hidden, true, "the HUD after Command-H")
            expect.equal(quits, false, "Command-Q finds an item")
        }
    }

    private func aboutWindow() {
        // Value: protects=the user can see which version of the HUD is on the screen, from the settings
        //   fails_when=the row opens nothing, the window lies behind the app in front or takes the keyboard from it, or it shows
        //   no version or build; seam=the version set as dw hands it over; no_claim=the icon (the check runs outside the app)
        report.test("W492", "About window in the settings opens the About window with the version and the build, over the app in front") { expect in
            // Arrange
            setenv("DW_HUD_VERSION", "1.2.3 0123456789ab", 1)
            let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
            // Act
            settings.actions["hud.about"]?()
            reach(within: 2) { self.hud.aboutWindow != nil }
            // Assert
            let window = hud.aboutWindow
            let texts = window.map { labels($0) + views($0.contentView).compactMap { ($0 as? NSTextView)?.string } } ?? []
            expect.equal(texts.contains { $0.contains("1.2.3") && $0.contains("0123456789ab") }, true, "version and build in \(texts)")
            expect.equal(window?.level, .statusBar, "level")
            expect.equal(NSWorkspace.shared.frontmostApplication?.processIdentifier, front, "the app in front")
            window?.performClose(nil)
            expect.equal(reach(within: 2) { self.hud.aboutWindow == nil }, true, "closes")
            unsetenv("DW_HUD_VERSION")
        }

        // Value: protects=a hidden HUD leaves nothing on the screen, for a screenshot or a call
        //   fails_when=the About window stays over the app while dw is told that the HUD is hidden
        report.test("W493", "hiding the HUD takes the About window off the screen too") { expect in
            // Arrange
            hud.showAbout()
            let shown = reach(within: 2) { self.hud.aboutWindow != nil }
            // Act
            hud.toggleHidden()
            // Assert
            expect.equal(shown, true, "the About window before")
            expect.equal(hud.aboutWindow == nil, true, "gone with the HUD")
            hud.toggleHidden()
        }
    }

    private func notifications() {
        // Value: protects=every Dialog out of sight is notified once, whatever macOS says of the permission, and goes with its Dialog
        //   fails_when=a Dialog is not shown without the permission, macOS is asked at every Dialog, a Dialog that closed while macOS
        //   was asked still gets a notification, or one stays after its Dialog or the HUD
        //   seam=a stand-in for Notification Center; no_claim=what macOS shows (tried in the VM)
        report.test("W494", "a Dialog out of sight is notified without buttons until macOS allows them, macOS is asked once, and a notification goes with its Dialog") { expect in
            // Arrange
            let system = StandInNotifications()
            var plain: [String] = []
            let notifier = DialogNotifier(system: system) { plain.append($0.dialogID) }
            func dialog(_ id: String) -> DialogNotificationPayload {
                DialogNotificationPayload(dialogID: id, title: "確認", question: "読んでください", okLabel: "次へ", noLabel: "", urgency: .active)
            }
            // Act: before the question, after a refusal, then allowed
            for (id, permission) in [("1", DialogNotificationRule.Permission.notAsked), ("2", .refused), ("3", .allowed), ("4", .allowed)] {
                notifier.deliver(dialog(id))
                system.answer?(permission)
            }
            // Act: a Dialog that closes before macOS has answered, one that closes later, and the end of the HUD
            notifier.deliver(dialog("5"))
            notifier.cancel(dialogID: "5")
            system.answer?(.allowed)
            notifier.cancel(dialogID: "3")
            notifier.withdrawAll()
            // Assert
            expect.equal(plain, ["1", "2"], "without buttons")
            expect.equal(system.asked, 1, "times macOS was asked")
            expect.equal(system.shown, ["3", "4"], "with buttons")
            expect.equal(system.withdrawn, [["5"], ["3"], ["1", "2", "4"]], "taken away")
        }
    }
}

/// Notification Center as W494 plays it: it says what the test says, and keeps what it was asked.
private final class StandInNotifications: NotificationDelivery {
    var answer: ((DialogNotificationRule.Permission) -> Void)?
    private(set) var asked = 0
    private(set) var shown: [String] = []
    private(set) var withdrawn: [[String]] = []

    func permission(_ answer: @escaping (DialogNotificationRule.Permission) -> Void) { self.answer = answer }
    func askForPermission() { asked += 1 }
    func show(_ payload: DialogNotificationPayload, open: [DialogNotificationPayload]) { shown.append(payload.dialogID) }
    func withdraw(askIDs: [String]) { withdrawn.append(askIDs.sorted()) }
}
