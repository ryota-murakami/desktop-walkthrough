// Text that comes in one character at a time (W370 to W373, issue 324): the real Explainer, Note, Caption and Prompt card
// with the setting on. How it looks is read from a video in the VM.
import AppKit
import WebKit
@testable import StatusHUD

extension ActingCheck {
    /// How long a page may take to be drawn: a hosted Mac draws one in up to ten seconds.
    private var pageLimit: TimeInterval { 20 }

    /// A template of the plugin with a page's data in it, and with the script that writes text out, as `dw` puts it there.
    private func filled(_ template: String, _ data: [String: Any]) -> String {
        let read = { (path: String) in (try? String(contentsOfFile: path, encoding: .utf8)) ?? "" }
        let page = read("explainer/page.html")
        let script = page.components(separatedBy: "<!-- hud: writing begin -->\n").last?.components(separatedBy: "<!-- hud: writing end -->").first ?? ""
        let json = (try? JSONSerialization.data(withJSONObject: data)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        return read(template)
            .replacingOccurrences(of: "<!--DW_WRITING-->\n", with: script)
            .replacingOccurrences(of: "<!--DW_DATA-->", with: json.replacingOccurrences(of: "<", with: "\\u003c"))
    }

    /// Put pages into the panel as `dw explain` does: their HTML first, then the index.
    private func publish(_ numbers: [Int], writing text: String = "割引を適用した関数。") {
        try? FileManager.default.createDirectory(atPath: "\(explainDir)/pages", withIntermediateDirectories: true)
        let pages = numbers.map { n -> [String: Any] in
            let path = "\(explainDir)/pages/00\(n).html"
            if !exists(path) {
                try? filled("explainer/page.html", ["n": n, "title": "t\(n)", "markdown": text]).write(toFile: path, atomically: true, encoding: .utf8)
            }
            return ["n": n, "title": "t\(n)", "file": "pages/00\(n).html"]
        }
        try? JSONSerialization.data(withJSONObject: ["current": numbers.last ?? 0, "pages": pages]).write(to: URL(fileURLWithPath: explainIndexPath), options: .atomic)
        hud.refresh()
    }

    /// What a script says in a web view, as text.
    private func ask(_ view: WKWebView?, _ script: String) -> String {
        var answer: String?
        view?.evaluateJavaScript("String(\(script))") { value, _ in answer = value as? String ?? "script error" }
        reach(within: pageLimit) { answer != nil }
        return answer ?? "no reply"
    }

    /// Whether the page that is loaded now was asked to write itself out, once it is drawn.
    ///
    /// @returns The query of its address, and whether its text was still being written then.
    private func pageWrites(_ n: Int) -> (query: String, isWriting: String) {
        func sheet() -> PageSheet? { views(PageSheet.self, in: hud.explainer.panel.contentView).last { $0.page == n } }
        reach(within: pageLimit) { sheet()?.isLoading == false }
        let page = sheet()?.webView
        reach(within: pageLimit) { self.ask(page, "typeof dwWriting") == "object" }
        return (ask(page, "location.search"), ask(page, "dwWriting.isWriting()"))
    }

    func phaseWriting() {
        Session.stop(false)
        Session.endAct()
        Session.busy(false)
        clearNotes()
        try? FileManager.default.removeItem(atPath: askPath)
        try? FileManager.default.removeItem(atPath: "\(explainDir)/pages")
        publish([])
        settings.set(WritingRule.setting, 1)
        defer {
            settings.set(WritingRule.setting, 0)
            writingClock = { ProcessInfo.processInfo.systemUptime }
            clearNotes()
            try? FileManager.default.removeItem(atPath: askPath)
            publish([])
            Session.endAct()
            hud.refresh()
        }

        // Value: protects=issue 324: a new page is written out and ends whole, and a page the user has seen, a corrected one,
        //   one that comes behind the app and those of a resumed Record are whole at once;
        //   fails_when=the user reads a page again character by character, or the last text never comes;
        //   seam=explainer/page.html with its own script in the real panel, files as dw explain writes them;
        //   no_claim=the pace on screen (U600, writing.spec.ts) and that no text flashes before (the VM's video)
        report.test("W370", "a page writes itself out when it comes, and never when it is shown again") { expect in
            // Act: a new page
            self.publish([1], writing: String(repeating: "あ", count: 400))
            let first = self.pageWrites(1)
            let sheet = views(PageSheet.self, in: self.hud.explainer.panel.contentView).last { $0.page == 1 }?.webView
            let ends = reach(within: self.pageLimit) { self.ask(sheet, "dwWriting.isWriting()") == "false" }
            let left = self.ask(sheet, "document.querySelectorAll('.dw-later').length + ' ' + CSS.highlights.size")
            // Act: the same page corrected, a second one, the first again
            try? FileManager.default.removeItem(atPath: "\(explainDir)/pages/001.html")
            spin(1.1)
            self.publish([1], writing: "直した文")
            let corrected = self.pageWrites(1)
            self.publish([1, 2])
            let second = self.pageWrites(2)
            self.hud.explainer.show(1)
            let again = self.pageWrites(1)
            // Act: one that is shown behind the app, then a Record that comes back whole
            try? "back".write(toFile: explainVisibilityRequestPath, atomically: true, encoding: .utf8)
            self.publish([1, 2, 3])
            let behind = self.pageWrites(3)
            self.publish([])
            self.publish([1, 2, 3])
            let resumed = self.pageWrites(3)
            // Assert
            expect.equal(first.query, "?dw-write", "the new page")
            expect.equal(first.isWriting, "true", "its text comes bit by bit")
            expect.isTrue(ends, found: "still writing", expected: "the whole text at the end")
            expect.equal(left, "0 0", "elements still hidden, and highlights left")
            expect.equal(corrected.query, "", "the corrected page")
            expect.equal(second.query, "?dw-write", "the second page")
            expect.equal(again.query, "", "the first page shown again")
            expect.equal(behind.query, "", "a page that comes with --back")
            expect.equal(resumed.query, "", "a resumed Record")
        }

        // Value: protects=issue 324: every Note that arrives is written out, the second in the same file too, and its height is
        //   that of the whole text; fails_when=WebKit takes the second for the first and loads nothing, or the panel grows
        //   with the text; seam=explainer/note.html with the script dw puts in; no_claim=the frame dw prints (W107)
        report.test("W371", "each Note that arrives writes itself out in a panel of its final height") { expect in
            func note(_ id: String, _ seq: Int, _ text: String) -> (search: String, text: String, heights: [CGFloat], places: [Int]) {
                try? self.filled("explainer/note.html", ["id": id, "markdown": text]).write(toFile: notePagePath, atomically: true, encoding: .utf8)
                try? "{\"id\": \"\(id)\", \"title\": \"\(id)\", \"width\": 460, \"seq\": \(seq), \"anchor\": [200, 200, 300, 40]}"
                    .write(toFile: notePath, atomically: true, encoding: .utf8)
                reach(within: self.pageLimit) { self.hud.notePopup.panel.isVisible && self.hud.notePopup.openID == id && exists(noteShownPath) }
                var answer: String?
                reach(within: self.pageLimit) {
                    self.hud.notePopup.evaluate("location.search + '|' + document.getElementById('content').textContent.trim()") { answer = $0 as? String }
                    return answer?.contains(text) == true
                }
                // The height in the middle of the writing: the panel has come to rest from the Note before
                var during: CGFloat = 0
                // How many characters are written, look by look, until the whole text is there: -1. 0 is a look before the first
                var places: [Int] = []
                reach(within: self.pageLimit) {
                    var place: Int?
                    self.hud.notePopup.evaluate("""
                    (() => { const highlight = CSS.highlights.get('dw-unwritten'); if (!highlight) return -1; const range = document.createRange(), ahead = [...highlight][0];
                      range.setStart(document.getElementById('content'), 0); range.setEnd(ahead.startContainer, ahead.startOffset); return range.toString().trim().length; })()
                    """) { place = ($0 as? NSNumber)?.intValue ?? 0 }
                    reach(within: 2) { place != nil }
                    if let place, place > 0 { places.append(place) }
                    if (place ?? 0) > 260 { during = self.hud.notePopup.panel.frame.height }
                    return place == -1
                }
                spin(0.5)
                let parts = (answer ?? "|").components(separatedBy: "|")
                return (parts[0], parts.last ?? "", [during, self.hud.notePopup.panel.frame.height], places)
            }
            // Act
            let first = note("w1", 30, "最初のメモです")
            try? FileManager.default.removeItem(atPath: noteShownPath)
            let long = "次のメモは、折り返すだけの長さがあります。" + String(repeating: "あ", count: 500)
            let second = note("w2", 31, long)
            // Act: the same text without the setting
            settings.set(WritingRule.setting, 0)
            try? FileManager.default.removeItem(atPath: noteShownPath)
            let plain = note("w3", 32, long)
            settings.set(WritingRule.setting, 1)
            // Assert
            expect.equal([first.search, second.search], ["?dw-write", "?dw-write"], "both are written out")
            // 206 pt of page were in view when the Note began: about 240 characters. It must not stop there
            expect.isTrue(second.places.count > 5 && (second.places.last ?? 0) > 400, found: "\(second.places)",
                          expected: "its 521 characters come bit by bit to the end")
            expect.equal(second.text.hasPrefix("次のメモ"), true, "the second Note's own text")
            expect.equal(second.heights, [plain.heights[1], plain.heights[1]], "its height while it is written and after: that of the same text without the setting")
            expect.equal(plain.search + "\(plain.places)", "[]", "without the setting nothing is written out")
        }

        // Value: protects=issue 324: dw say --near lets the click through only once the user could read the whole sentence, and
        //   the frame is that of the whole sentence from the start; fails_when=the receipt comes at the first character or
        //   never; seam=the clock of the writing set by the check; no_claim=the pace of the timer
        report.test("W372", "a Caption is confirmed when its last character is there") { expect in
            // Arrange
            guard let screen = NSScreen.main else { expect.equal(false, true, "a display"); return }
            Session.busy(true, turnId: "writing")
            Session.act(turnId: "writing")
            self.hud.refresh()
            self.finishFade()
            self.hud.refresh()
            var now: TimeInterval = 100
            writingClock = { now }
            let text = "金額の小さい順に並べ替えます"
            let body: [String: Any] = ["id": "slow", "text": text, "anchor": [200, screen.frame.midY, 80, 28],
                                       "demonstration": self.hud.demonstration?.trimmingCharacters(in: .newlines) ?? ""]
            // Act
            try? JSONSerialization.data(withJSONObject: body).write(to: URL(fileURLWithPath: captionPath), options: .atomic)
            self.hud.refresh()
            let label = self.hud.caption.label, frame = self.hud.caption.panel.frame
            func clear() -> Int {
                var count = 0
                label.attributedStringValue.enumerateAttribute(.foregroundColor, in: NSRange(location: 0, length: label.attributedStringValue.length)) { colour, range, _ in
                    if colour as? NSColor == .clear { count += range.length }
                }
                return count
            }
            let atFirst = (clear(), exists(captionShownPath))
            now += 7.5 / 73
            self.hud.caption.writer.step()
            let halfway = (clear(), exists(captionShownPath))
            now += 1
            self.hud.caption.writer.step()
            let atLast = (clear(), (try? String(contentsOfFile: captionShownPath, encoding: .utf8)) ?? "")
            // Assert
            expect.equal(atFirst.0, 14, "characters without colour at the start")
            expect.equal(atFirst.1, false, "a receipt at the start")
            expect.equal(halfway.0, 7, "characters without colour halfway")
            expect.equal(halfway.1, false, "a receipt halfway")
            expect.equal(atLast.0, 0, "characters without colour at the end")
            expect.equal(atLast.1, "slow", "the receipt at the end")
            expect.equal(label.stringValue, text, "the sentence")
            expect.equal(self.hud.caption.panel.frame, frame, "the panel's frame from start to end")
            Session.endAct()
            self.hud.refresh()
        }

        // Value: protects=issue 324: a reading card's sentence is written out while its buttons already work, and the next card
        //   has its colour; a question is there at once; fails_when=次へ waits for the text, or a card keeps clear letters;
        //   seam=ask.json as dw writes it; no_claim=the press itself (W92)
        report.test("W373", "a reading card writes its sentence out with 次へ ready, and a question is there at once") { expect in
            var now: TimeInterval = 200
            writingClock = { now }
            func open(_ id: String, _ text: String, read: Bool) {
                let card: [String: Any] = ["id": id, "text": text, "ok": read ? "次へ" : "続ける", "no": read ? "" : "キャンセル", "icon": read ? "📖" : "❓", "buttons": [], "read": read]
                try? JSONSerialization.data(withJSONObject: card).write(to: URL(fileURLWithPath: askPath), options: .atomic)
                reach(within: 5) { self.hud.askID == id && self.hud.askPanel.isVisible }
            }
            func colours() -> [NSColor] {
                var found: [NSColor] = []
                let text = self.hud.askLabel.attributedStringValue
                text.enumerateAttribute(.foregroundColor, in: NSRange(location: 0, length: text.length)) { colour, _, _ in (colour as? NSColor).map { found.append($0) } }
                return found
            }
            // Act
            open("w-read", "この行を読んでください", read: true)
            let writing = self.hud.askWriter.isWriting, canPress = self.hud.askOK.isEnabled && !self.hud.askOK.isHidden
            now += 1
            self.hud.askWriter.step()
            let done = self.hud.askWriter.isWriting
            open("w-read-2", "次の行を読んでください", read: true)
            open("w-ask", "削除しますか？", read: false)
            let question = (self.hud.askWriter.isWriting, colours().contains(.clear), self.hud.askLabel.stringValue)
            // Assert
            expect.equal(writing, true, "the reading card is being written")
            expect.equal(canPress, true, "次へ can be pressed meanwhile")
            expect.equal(done, false, "after a second it is whole")
            expect.equal(question.0, false, "the question is not written out")
            expect.equal(question.1, false, "letters without colour in the question")
            expect.equal(question.2, "削除しますか？", "its words")
        }
    }
}
