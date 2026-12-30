// Acting checks of the Explain button and the stacked pages (W320 to W325 and W327, issue 239): the real Explainer with real pages
// of explainer/page.html, whose selection the check makes by script. Real drags and presses are tried in the VM.
import AppKit
import WebKit
@testable import StatusHUD

extension ActingCheck {
    /// How long a page may take to be drawn: a hosted Mac draws one in up to ten seconds.
    private var pageLimit: TimeInterval { 20 }
    private var panel: NSWindow { hud.explainer.panel }

    /// The sheets of the panel, the page under every stacked one first, without one that is fading out (its page is 0).
    private var sheets: [PageSheet] { views(PageSheet.self, in: panel.contentView).filter { $0.page > 0 } }

    private func button(_ sheet: PageSheet?) -> NSButton? { views(CapsuleButton.self, in: sheet).first }
    private func back() -> NSButton? { views(CapsuleButton.self, in: panel.contentView).first { $0.title.hasPrefix("‹") && !$0.isHidden } }
    private func header(_ name: String) -> NSButton? { views(IconButton.self, in: panel.contentView).first { $0.accessibilityLabel() == name } }
    /// What the panel's foot says, and what stands in the place of the pressed button.
    private var wait: String { views(ExplainWait.self, in: panel.contentView).first { !($0.superview is PageSheet) }?.words ?? "none" }
    private func said(_ sheet: PageSheet?) -> String { views(ExplainWait.self, in: sheet).first?.words ?? "none" }

    /// The answer of page `sheet` to a script.
    private func ask(_ sheet: PageSheet?, _ script: String) -> String {
        var answer: String?
        sheet?.webView.evaluateJavaScript("String(\(script))") { value, _ in answer = value as? String ?? "script error" }
        reach(within: pageLimit) { answer != nil }
        return answer ?? "no reply"
    }

    /// Put pages into the panel as `dw explain` does: their HTML first, then the index.
    ///
    /// @param entries - Each page's entry in the index; its text is 200 lines, so that it can scroll.
    private func publish(_ entries: [[String: Any]], current: Int) {
        let template = (try? String(contentsOfFile: "explainer/page.html", encoding: .utf8)) ?? ""
        try? FileManager.default.createDirectory(atPath: "\(explainDir)/pages", withIntermediateDirectories: true)
        let pages = entries.map { entry -> [String: Any] in
            let n = entry["n"] as? Int ?? 0, path = "\(explainDir)/pages/00\(n).html"
            if !exists(path) {
                let text = "割引を部分適用した関数。\n" + (1...200).map { "\($0) 行目" }.joined(separator: "\n")
                let data: [String: Any] = ["n": n, "title": entry["title"] ?? "", "markdown": text, "buildId": "explain-\(n)"]
                let json = (try? JSONSerialization.data(withJSONObject: data)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
                try? template.replacingOccurrences(of: "<!--DW_DATA-->", with: json).write(toFile: path, atomically: true, encoding: .utf8)
            }
            return entry.merging(["file": "pages/00\(n).html"]) { mine, _ in mine }
        }
        try? JSONSerialization.data(withJSONObject: ["current": current, "pages": pages]).write(to: URL(fileURLWithPath: explainIndexPath), options: .atomic)
        hud.refresh()
    }

    /// True once the page on top is drawn and its script says what is selected.
    private func isDrawn(_ n: Int) -> Bool {
        reach(within: pageLimit) { self.hud.explainer.shown == n && self.sheets.last?.isLoading == false }
            && reach(within: pageLimit) { self.ask(self.sheets.last, "typeof dwPointer") == "function" }
    }

    /// Select 部分適用 on a page as a drag does, or let go of it.
    private func select(_ sheet: PageSheet?, _ on: Bool = true) -> Bool {
        _ = ask(sheet, """
        (() => { const text = document.querySelector('#content pre').firstChild, at = text.data.indexOf('部分適用');
          dispatchEvent(new MouseEvent('mousedown')); getSelection().\(on ? "setBaseAndExtent(text, at, text, at + 4)" : "removeAllRanges()"); dispatchEvent(new MouseEvent('mouseup')); })()
        """)
        return reach(within: pageLimit) { self.button(sheet)?.isHidden == !on }
    }

    private var twoPages: [[String: Any]] { [["n": 1, "title": "Cart の合計"], ["n": 2, "title": "送信"]] }

    func phaseExplain() {
        Session.stop(false)
        Session.endAct()
        Session.busy(false)
        clearNotes()
        try? FileManager.default.removeItem(atPath: dialogPath)
        for path in ["\(explainDir)/pages", explainSelectionsDir] { try? FileManager.default.removeItem(atPath: path) }
        // The cases before leave pages of their own: an index that names page 1 again would be no news to the panel
        publish([], current: 0)
        defer {
            try? FileManager.default.removeItem(atPath: dialogPath)
            publish([], current: 0)
            hud.explainRequests = []
            Session.stop(false)
            settings.set("explain.visible", 0)
            hud.refresh()
        }

        // Value: protects=issue 239: the button is there while something is selected, beside it, and never during Stop, when
        //   a press would be dropped; fails_when=it stays after the selection, stands elsewhere, or shows during Stop;
        //   seam=the selection made by script in the real page; no_claim=a real drag (the VM)
        report.test("W320", "Explain shows beside what is selected on the page and goes with it") { expect in
            // Arrange
            publish(twoPages, current: 1)
            expect.equal(isDrawn(1), true, "page 1 drawn")
            let page = sheets.first
            expect.equal(button(page)?.isHidden, true, "nothing selected")
            // Act
            let shown = select(page)
            let end = ask(page, "(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return [r.right, r.top, r.bottom] })()").split(separator: ",").compactMap { Double($0) }
            // Assert
            expect.equal([shown, button(page)?.isEnabled ?? false, button(page)?.title == "Explain"], [true, true, true], "selected")
            if end.count == 3, let page, let frame = button(page)?.frame {
                let zoom = page.webView.pageZoom
                expect.near(frame.minX, end[0] * zoom + 8, within: 2, "8 pt right of the selection's end")
                expect.near(frame.midY, (end[1] + end[2]) / 2 * zoom, within: 3, "on its line")
            } else { expect.isTrue(false, found: "no place \(end)", expected: "the selection's end and a button") }
            Session.stop(true)
            hud.refresh()
            expect.equal(button(page)?.isHidden, true, "during Stop")
            Session.stop(false)
            hud.refresh()
            expect.equal(button(page)?.isHidden, false, "after it")
            expect.equal(select(page, false), true, "the selection let go")
        }

        // Value: protects=issue 239: a press reaches the session once, as a press of the HUD's, leaves the Dialog open, and the
        //   reader sees at once that it is on its way and then that the page is being written;
        //   fails_when=the line is missing or has no mark of a press, the Dialog closes, or the words come late or stay;
        //   no_claim=what the agent makes of it (the VM);
        //   detail=a press on Explain sends one line to the Session, keeps the Next dialog, and the button and the
        //   panel's foot say `送信中…`, then `説明を書いています…`
        report.test("W321", "a press on Explain asks the agent, keeps the Dialog, and says how far it is") { expect in
            // Arrange
            try? JSONSerialization.data(withJSONObject: ["id": "explain-1", "text": "ページ 1 を読んでください", "ok": "次へ", "no": "", "icon": "🙋", "read": true])
                .write(to: URL(fileURLWithPath: dialogPath), options: .atomic)
            expect.equal(reach { self.hud.dialog.id == "explain-1" }, true, "a Next dialog")
            let page = sheets.first
            _ = select(page)
            try? FileManager.default.removeItem(atPath: inboxPath)
            // Act
            button(page)?.performClick(nil)
            // Assert
            let line = (try? String(contentsOfFile: inboxPath, encoding: .utf8))?.split(separator: "\n").compactMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] } ?? []
            let text = (line.first?["text"] as? String ?? "").components(separatedBy: "\n")
            expect.equal([line.count == 1, line.first?["card"] as? Bool == true], [true, true], "one line, marked as a press")
            expect.equal(Array(text.prefix(3)), ["[HUD] Explain「部分適用」（ページ 1「Cart の合計」）", "選んだ所だけを説明する 1 ページを書き、dw explain - --over 1.1 で上に重ねて出してください。",
                                                 "Dialog「🙋 ページ 1 を読んでください」は開いたままです。"], "the message")
            expect.equal(try? String(contentsOfFile: "\(explainSelectionsDir)/1.1.json", encoding: .utf8), #"{"asked":"部分適用","page":1}"#, "what dw reads")
            expect.equal([said(page), wait], ["送信中…", "「部分適用」を送信中…"], "at once")
            expect.equal(button(page)?.isHidden, true, "no second press")
            expect.equal([hud.dialog.id == "explain-1", exists(dialogPath)], [true, true], "the Dialog stays")
            Session.busy(true)
            Session.ack("inbox")
            hud.refresh()
            expect.equal([said(page), wait], ["説明を書いています…", "「部分適用」の説明を書いています…"], "once the session has it")
        }

        // Value: protects=issue 239: the page comes over the one on screen, and closing it gives that page back as it was;
        //   fails_when=the page under it is loaded again or scrolls away, the wait stays, the way back names another page, or
        //   the report dw explain waits for does not come from a page of its own web view;
        //   no_claim=how it looks (the VM)
        report.test("W322", "the page that answers lies over the page, and closing it returns to the same place") { expect in
            // Arrange
            let page = sheets.first
            _ = ask(page, "scrollTo(0, 1234)")
            _ = ask(page, "window.stillHere = 7")
            // Act
            publish(twoPages + [["n": 3, "title": "部分適用とは", "over": 1, "asked": "部分適用", "selection": "1.1"]], current: 3)
            // Assert
            expect.equal(isDrawn(3), true, "page 3 drawn")
            expect.equal([hud.explainer.shown, hud.explainer.basePage], [3, 1], "page 3 over page 1")
            expect.equal(reach(within: pageLimit) { exists("\(explainRenderedDir)/explain-3.json") }, true, "page 3 reported to dw explain")
            expect.equal(try? String(contentsOfFile: explainOnScreenPath, encoding: .utf8), "3 1", "what dw reads of the pages on screen")
            expect.equal([back()?.title, wait], ["‹ 1. Cart の合計 に戻る", ""], "the way back, and no more waiting")
            expect.equal([header("次のページ")?.isEnabled, header("前のページ")?.isEnabled], [true, false], "paging goes from page 1")
            expect.isTrue(hud.explainer.selection.panel === panel && sheets.count == 2, found: "\(sheets.count) sheets", expected: "two")
            back()?.performClick(nil)
            expect.equal(hud.explainer.shown, 1, "closed")
            expect.equal(ask(sheets.first, "[Math.round(scrollY), window.stillHere]"), "1234,7", "the page as it was, not loaded again")
            expect.equal(back() == nil, true, "nothing to go back to")
            expect.equal(button(page)?.isHidden, true, "the selection is out of sight up there")
            _ = ask(page, "scrollTo(0, 0)")
            expect.equal(reach(within: pageLimit) { self.button(page)?.isHidden == false }, true, "back in sight it can be asked about again")
        }

        // Value: protects=a stacked page can have one over itself, each closes alone, and the panel's cross closes what is in
        //   front; fails_when=two go at once, the cross hides the panel with a page still over another, or 次のページ opens a
        //   stacked page; no_claim=none beyond protects
        report.test("W323", "pages stack over one another, and the cross closes the top one first") { expect in
            // Arrange
            let four: [[String: Any]] = twoPages + [["n": 3, "title": "部分適用とは", "over": 1], ["n": 4, "title": "関数とは", "over": 3]]
            hud.explainer.show(3)
            expect.equal(isDrawn(3) && select(sheets.last), true, "something selected on page 3")
            button(sheets.last)?.performClick(nil)
            expect.equal(hud.sentInputs.last?.inboxText.contains("dw explain - --over 3.1 "), true, "asked about page 3")
            // Act
            publish(four, current: 4)
            expect.equal(isDrawn(4), true, "page 4 drawn")
            // Assert
            expect.equal(back()?.title, "‹ 3. 部分適用とは に戻る", "over page 3")
            let cross = header("重ねたページを閉じる")
            cross?.performClick(nil)
            let first = (hud.explainer.shown, back()?.title ?? "none")
            cross?.performClick(nil)
            expect.equal([first.0, hud.explainer.shown], [3, 1], "one at a time")
            expect.equal(first.1, "‹ 1. Cart の合計 に戻る", "after the first")
            expect.equal([panel.isVisible, cross?.accessibilityLabel() == "Explainer を閉じる"], [true, true], "the panel is still there")
            hud.explainer.show(4)
            header("次のページ")?.performClick(nil)
            expect.equal([hud.explainer.shown, hud.explainer.basePage], [2, 2], "next from page 1, past the stacked ones")
            expect.equal(header("次のページ")?.isEnabled, false, "no page of its own behind page 2")
        }

        // Value: protects=a page the walkthrough goes on with is never hidden under a stacked one; fails_when=it opens under it
        report.test("W324", "a page of its own takes the place of everything on screen") { expect in
            // Arrange
            hud.explainer.show(3)
            let before = [hud.explainer.shown, hud.explainer.basePage]
            // Act
            publish(twoPages + [["n": 3, "title": "部分適用とは", "over": 1], ["n": 5, "title": "次のページ"]], current: 5)
            // Assert
            expect.equal(before, [3, 2], "page 3 over the page on screen")
            expect.equal([hud.explainer.shown, hud.explainer.basePage], [5, 5], "page 5 alone")
            expect.equal(back() == nil, true, "nothing under it")
        }

        // Value: protects=no wait without an end: the Bridge gave the press up; fails_when=the panel says for ever that a page
        //   is being written, or the button cannot be pressed again
        report.test("W325", "a press the Bridge gives up can be made again") { expect in
            // Arrange
            expect.equal(isDrawn(5), true, "page 5 drawn")
            let page = sheets.first
            Session.busy(false)
            expect.equal(select(page), true, "selected")
            button(page)?.performClick(nil)
            let sent = hud.sentInputs.last
            let waiting = wait
            // Act
            let record: [String: Any] = ["failed": [["at": Date().timeIntervalSince1970 * 1000 + 1000, "text": sent?.inboxText ?? "", "card": true, "offset": sent?.inboxEnd ?? 0]]]
            try? JSONSerialization.data(withJSONObject: record).write(to: URL(fileURLWithPath: bridgeInboxFailedPath), options: .atomic)
            reach { self.wait == "" }
            // Assert
            expect.equal([waiting, wait], ["「部分適用」を送信中…", ""], "before and after")
            expect.equal([button(page)?.isHidden == false, said(page) == ""], [true, true], "the button")
            try? FileManager.default.removeItem(atPath: bridgeInboxFailedPath)
        }

        // Value: protects=Command-C on a dragged area of a diagram gives the names under it: the page has nothing selected, and
        //   WebKit's own Copy then empties the pasteboard; fails_when=the page is asked to copy, the area counts as an
        //   ordinary selection, or the late report that the text selected before is gone takes the area's names too (issue
        //   255); and a drag past the diagram's lower edge gives the diagram no scroll bar;
        //   seam=a diagram and a drag made by script in the real page, a scratch pasteboard, a stand-in for WebKit's Copy that
        //   does what it was seen to do in the VM; no_claim=the real key and the user's pasteboard (the VM)
        report.test("W327", "Command-C on a dragged area of a diagram copies the names under it") { expect in
            // Arrange
            let page = sheets.last, board = NSPasteboard.withUniqueName()
            defer { board.releaseGlobally() }
            board.setString("before", forType: .string)
            page?.selection.pasteboard = { board }
            page?.selection.copyInPage = { _, board in board.clearContents(); return true }
            _ = ask(page, """
            (() => { const d = document.createElement('div'); d.className = 'diagram'; d.id = 'drawing';
              d.innerHTML = '<svg width="300" height="120"><g class="node"><rect x="20" y="20" width="100" height="60"/><text x="40" y="50">在庫</text></g></svg>';
              document.querySelector('#content').prepend(d); scrollTo(0, 0) })()
            """)
            // Act
            let bars = ask(page, """
            (() => { const d = document.querySelector('#drawing'), svg = d.querySelector('svg'), r = svg.getBoundingClientRect(), before = d.scrollHeight - d.clientHeight;
              const at = (type, x, y, buttons) => svg.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, buttons, bubbles: true, cancelable: true }));
              at('mousedown', r.left + 5, r.top + 5, 1); at('mousemove', r.left + 150, r.bottom + 200, 1);
              const during = d.scrollHeight - d.clientHeight; at('mouseup', r.left + 150, r.bottom + 200, 0); return [before, during] })()
            """)
            let shown = reach(within: pageLimit) { self.button(page)?.isHidden == false }
            // The press took away the text W325 left selected, and the page says so 60 ms later: after this drag's names
            spin(0.3)
            page?.selection.copy()
            reach(within: 1) { board.string(forType: .string) == "在庫" }
            // Assert
            expect.equal([shown, bars == "0,0"], [true, true], "Explain beside the area; what the diagram can scroll before and during the drag: \(bars)")
            expect.equal(board.string(forType: .string), "在庫", "the pasteboard")
        }
    }
}
