// Unit tests of hud/ExplainRules.swift (U540 to U551): a selection on an Explainer page, the message a press on the
// Explain button sends, where the button stands, how long the wait shows, and which pages lie over which.
import Foundation

/// A text the reader selected, as the page reports it.
private func words(_ text: String, heading: String = "値の流れ", around: String = "", links: [Any] = [], source: String = "") -> [String: Any] {
    ["kind": "text", "text": text, "heading": heading, "around": around, "links": links, "source": source]
}

/// Page 4, page 6 about a selection of it, page 7 about one of page 6, and page 8.
private let stackedPages = [
    ExplainPage(n: 4, title: "Cart の合計"), ExplainPage(n: 5, title: "割引"),
    ExplainPage(n: 6, title: "部分適用", over: 4, selection: "4.1"), ExplainPage(n: 7, title: "クロージャ", over: 6, selection: "6.1"),
    ExplainPage(n: 8, title: "送信"),
]

private let start = Date(timeIntervalSince1970: 1_000_000)
private func moment(_ seconds: TimeInterval, taken: Bool = false, busy: Bool? = false, answered: Bool = false, stopped: Bool = false) -> ExplainRequest.Look {
    ExplainRequest.Look(now: start.addingTimeInterval(seconds), isTaken: taken, isBusy: busy, isAnswered: answered, isStopped: stopped)
}
private func pressed(_ label: String = "部分適用") -> ExplainRequest { ExplainRequest(id: "4.1", label: label, page: 4, newest: 5, inboxEnd: 120, at: start) }

func explainRuleTests(_ report: TestReport) {
    // Value: protects=issue 239: the agent gets the selected text with its page, heading and paragraph, and the command
    //   that answers; fails_when=one of them is missing, or what the first line says is said twice; no_claim=delivery
    report.test("U540", "a press on a selected text names the text, its place and the command that answers") { expect in
        // Arrange
        let selection = ExplainSelection(words("部分適用", around: "割引を部分適用した関数を渡します。", links: ["https://github.com/acme/shop/blob/main/src/Cart.php#L7"]))
        // Act
        let text = selection.map { ExplainRule.message($0, id: "4.2", page: 4, title: "Cart の合計", dialog: nil) }
        // Assert
        expect.equal(text, """
        [HUD] Explain「部分適用」（ページ 4「Cart の合計」の「値の流れ」）
        選んだ所だけを説明する 1 ページを書き、dw explain - --over 4.2 で上に重ねて出してください。

        前後の文：
        割引を部分適用した関数を渡します。

        リンク：
        https://github.com/acme/shop/blob/main/src/Cart.php#L7
        """, "the message")
    }

    // Value: protects=issue 239: the parts of a diagram reach the agent with how they belong together and with the
    //   diagram's source; fails_when=a part, an arrow or the source is missing; no_claim=which parts a drag touches
    report.test("U541", "a press on a part of a diagram names its nodes, its arrows and the diagram's source") { expect in
        // Arrange
        let selection = ExplainSelection([
            "kind": "diagram", "text": "② Cart\n③ Rule", "heading": "", "parts": ["② Cart", "③ Rule"],
            "arrows": ["② Cart →「check()」→ ③ Rule"], "source": "flowchart LR\n  B -->|check| C",
        ])
        // Act
        let text = selection.map { ExplainRule.message($0, id: "4.1", page: 4, title: "Cart の合計", dialog: "ページ 4 を読んでください") }
        // Assert
        expect.equal(text, """
        [HUD] Explain「② Cart、③ Rule」（ページ 4「Cart の合計」の図）
        選んだ所だけを説明する 1 ページを書き、dw explain - --over 4.1 で上に重ねて出してください。
        Dialog「ページ 4 を読んでください」は開いたままです。

        選んだ部分：
        - ② Cart
        - ③ Rule

        つながり：
        - ② Cart →「check()」→ ③ Rule

        図の元の文：
        flowchart LR
          B -->|check| C
        """, "the message, with the open dialog")
    }

    // Value: protects=a selection longer than a line reaches the agent whole, and the bar, the Record and the first line
    //   get one short line; fails_when=a line end goes into the first line, or the text is cut in the message
    report.test("U542", "a text over several lines is named in one line and sent whole") { expect in
        // Arrange
        let code = "const total = items\n  .map(price)\n  .reduce(add, 0);"
        // Act
        guard let selection = ExplainSelection(words(code, heading: "")) else { return expect.isTrue(false, found: "no selection", expected: "one") }
        let lines = ExplainRule.message(selection, id: "2.1", page: 2, title: "合計", dialog: nil).components(separatedBy: "\n")
        // Assert
        expect.equal(selection.inOneLine(24), "const total = items .ma…", "24 characters")
        expect.equal(lines.first, "[HUD] Explain「const total = items .map(price) .reduce(add, 0);」（ページ 2「合計」）", "first line")
        expect.equal(Array(lines.dropFirst(3)), ["選んだ所：", "const total = items", "  .map(price)", "  .reduce(add, 0);"], "the text itself")
    }

    // Value: protects=what a page says is data: no control character and no endless text goes into the session;
    //   fails_when=a report is taken as it is; no_claim=what a page's own words ask of the agent
    report.test("U543", "a report of another form is no selection, and a long one is cut") { expect in
        // Act
        let none = [["kind": NSNull()], ["kind": "text", "text": " \n "], ["kind": "other", "text": "a"], ["text": "a"], ["kind": "text", "text": 4]]
            .map { ExplainSelection($0) == nil }
        let long = ExplainSelection(words(String(repeating: "あ", count: 5000), links: [4, "https://example.org", "", "a", "b", "c", "d"]))
        let odd = ExplainSelection(words("a\u{1B}[31mb\u{0}\tc\r\nd", heading: "値\nの流れ"))
        // Assert
        expect.equal(none, [true, true, true, true, true], "nothing selected")
        expect.equal(long?.text.count, 2000, "characters of a long text")
        expect.equal(long?.links, ["https://example.org", "a", "b"], "the first five links, those that are texts")
        expect.equal([odd?.text, odd?.heading], ["a[31mb\tc\nd", "値 の流れ"], "no control characters")
    }

    // Value: protects=two presses on one page get names of their own, also after a restart of the HUD;
    //   fails_when=a name is given twice, so that a page answers the wrong selection
    report.test("U544", "each selection of a page asked about gets the next number") { expect in
        let files = ["4.1.json", "4.10.json", "41.3.json", "4.x.json", ".DS_Store", "4.12.json.part"]
        expect.equal(ExplainRule.nextID(page: 4, files: files), "4.11", "after 4.10")
        expect.equal(ExplainRule.nextID(page: 5, files: files), "5.1", "the first of page 5")
    }

    // Value: protects=the button stands beside the end of the selection, inside the page, and not on it;
    //   fails_when=it leaves the page at the right edge, or covers the selection's end; no_claim=drawing
    report.test("U545", "the button stands beside the end of the selection and inside the page") { expect in
        // Arrange
        let page = CGRect(x: 0, y: 0, width: 600, height: 800), size = CGSize(width: 80, height: 28)
        func frame(_ x: CGFloat, _ y: CGFloat, before: Bool = false) -> CGRect {
            ExplainRule.buttonFrame(size: size, end: CGRect(x: x, y: y, width: 0, height: 20), before: before, in: page)
        }
        // Assert
        expect.equal(frame(200, 300), CGRect(x: 208, y: 296, width: 80, height: 28), "on the line, to the right")
        expect.equal(frame(590, 300), CGRect(x: 512, y: 328, width: 80, height: 28), "no room at the right: under the line")
        expect.equal(frame(200, 300, before: true), CGRect(x: 112, y: 296, width: 80, height: 28), "dragged backwards: to the left")
        expect.equal(frame(20, 300, before: true), CGRect(x: 8, y: 264, width: 80, height: 28), "no room at the left: over the line")
        expect.equal(frame(590, 750), CGRect(x: 512, y: 714, width: 80, height: 28), "at the lower corner: over the line")
        expect.equal(frame(20, 20, before: true), CGRect(x: 8, y: 48, width: 80, height: 28), "backwards at the upper corner: under the line")
        expect.equal(frame(300, 795), CGRect(x: 308, y: 764, width: 80, height: 28), "a line half out of sight")
    }

    // Value: protects=the wait says 送信中 until the Bridge took the message, then that the page is being written, and ends
    //   with the page; fails_when=it says so before the delivery, or stays after the page
    report.test("U546", "the wait says that the press is on its way, then that the page is being written, until it is there") { expect in
        // Arrange
        var request = pressed()
        // Act and assert
        expect.equal(request.look(moment(1)), false, "on its way")
        expect.equal(ExplainRule.waitingLine([request]), "「部分適用」を送信中…", "before the delivery")
        expect.equal(request.look(moment(2, taken: true, busy: true)), false, "taken")
        expect.equal(ExplainRule.waitingLine([request]), "「部分適用」の説明を書いています…", "after it")
        expect.equal(ExplainRule.waitingLine([pressed("関数"), request]), "「部分適用」ほか 1 件の説明を書いています…", "two at once")
        expect.equal(request.look(moment(20, taken: true, busy: true, answered: true)), true, "the page is there")
        expect.equal(ExplainRule.waitingLine([]), nil, "nothing to wait for")
        /// Whether page 6 answers the press.
        func answers(over: Int?, _ selection: String = "", n: Int = 6) -> Bool { request.isAnswered(by: [ExplainPage(n: n, title: "", over: over, selection: selection)]) }
        expect.equal([answers(over: 4, "4.1"), answers(over: 4), answers(over: 4, "4.2"), answers(over: 3), answers(over: nil), answers(over: 4, n: 5)],
                     [true, true, false, false, false, false], "which page is the answer")
    }

    // Value: protects=a wait that nothing ends does not stay: the turn that took the press ended without a page, or Stop;
    //   fails_when=the line stays, or goes in the moment between the turn before and the press's own
    report.test("U547", "the wait ends with the turn that wrote no page, and at Stop") { expect in
        // Arrange
        var request = pressed()
        _ = request.look(moment(1, taken: true, busy: true))
        // Act and assert
        expect.equal(request.look(moment(5, taken: true, busy: false)), false, "the turn before may have ended")
        expect.equal(request.look(moment(6, taken: true, busy: true)), false, "the press's own turn")
        expect.equal(request.look(moment(20, taken: true, busy: false)), false, "that one ended")
        expect.equal(request.look(moment(24, taken: true, busy: false)), true, "and no page came")
        var idle = pressed(), stopped = pressed()
        expect.equal(idle.look(moment(60, taken: true, busy: false)), false, "no turn was seen yet")
        expect.equal(stopped.look(moment(1, stopped: true)), true, "Stop")
    }

    // Value: protects=前のページ and 次のページ go through the pages as the walkthrough showed them; fails_when=a stacked page
    //   stands between two pages; no_claim=paging while a stacked page is on screen (W323)
    report.test("U548", "paging passes over stacked pages") { expect in
        expect.equal(ExplainStackRule.neighbour(of: 5, by: 1, in: stackedPages), 8, "after page 5")
        expect.equal(ExplainStackRule.neighbour(of: 8, by: -1, in: stackedPages), 5, "before page 8")
        expect.equal(ExplainStackRule.neighbour(of: 8, by: 1, in: stackedPages), nil, "after the last one")
        expect.equal(ExplainStackRule.neighbour(of: 4, by: -1, in: stackedPages), nil, "before the first one")
    }

    // Value: protects=a stacked page that comes back (a resume, a restart) has the page it was written about under it;
    //   fails_when=it comes back alone, or a source that is gone or that names itself hangs the HUD
    report.test("U549", "a stacked page brings the pages it was written about") { expect in
        expect.equal(ExplainStackRule.chain(to: 7, in: stackedPages), [4, 6, 7], "one over another")
        expect.equal(ExplainStackRule.chain(to: 5, in: stackedPages), [5], "a page of its own")
        expect.equal(ExplainStackRule.chain(to: 9, in: [ExplainPage(n: 9, title: "", over: 3)]), [9], "its source is gone: a page like any other")
        expect.equal(ExplainStackRule.chain(to: 2, in: [ExplainPage(n: 1, title: "", over: 2), ExplainPage(n: 2, title: "", over: 1)]), [1, 2], "two that name each other")
    }

    // Value: protects=two answers that come between two looks of the HUD are both shown, one over the other, and a page the
    //   walkthrough goes on with is never under or lost behind them; fails_when=the first answer is skipped, or a stacked
    //   page from before a page of its own is laid over it
    report.test("U551", "every page that came since the last look is shown, stacked ones one over the other") { expect in
        let two = [ExplainPage(n: 1, title: ""), ExplainPage(n: 2, title: "", over: 1), ExplainPage(n: 3, title: "", over: 1)]
        expect.equal(ExplainStackRule.arrivals(after: 1, upTo: 3, in: two), [2, 3], "two answers")
        expect.equal(ExplainStackRule.arrivals(after: 2, upTo: 3, in: two), [3], "one")
        expect.equal(ExplainStackRule.arrivals(after: 5, upTo: 7, in: stackedPages), [6, 7], "an answer to a page not seen yet")
        expect.equal(ExplainStackRule.arrivals(after: 4, upTo: 8, in: stackedPages), [8], "a page of its own is the last")
        expect.equal(ExplainStackRule.arrivals(after: 0, upTo: 7, in: stackedPages), [5, 6, 7], "all of them, from the last page of its own")
        expect.equal(ExplainStackRule.arrivals(after: 9, upTo: 2, in: two), [2], "an older page named again")
        expect.equal(ExplainStackRule.arrivals(after: 3, upTo: 0, in: []), [0], "every page gone")
    }

    // Value: protects=an index written before issue 239 lists its pages as before; fails_when=an entry without the new
    //   fields, or with fields of another type, is lost or taken for a stacked page
    report.test("U550", "an entry of the index without a source is a page of its own") { expect in
        expect.equal(ExplainPage(["n": 3, "title": "t", "step": "s", "file": "pages/003.html"]), ExplainPage(n: 3, title: "t", step: "s", file: "pages/003.html"), "as dw wrote it before")
        expect.equal(ExplainPage(["n": 3, "file": "f", "over": "2"])?.over, nil, "a source that is no number")
        expect.equal(ExplainPage(["title": "t", "file": "f"]) == nil, true, "no number: no page")
    }
}
