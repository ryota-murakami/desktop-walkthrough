// The rules of the Question field and of a Side answer (issue 320, U630 to U636).
import Foundation

private typealias Rule = QuestionFieldRule

private func answer(_ id: String = "q1", attempt: Int = 1, rev: Int = 1, state: SideAnswer.State = .writing, looking: String? = nil, status: Int? = nil) -> SideAnswer {
    SideAnswer(v: 1, id: id, attempt: attempt, rev: rev, text: "", state: state, looking: looking, status: status)
}

func questionFieldRuleTests(_ report: TestReport) {
    // Value: protects=Japanese is composed and confirmed as in the Input box, and only a Return of its own sends;
    //   fails_when=the Return that confirms a conversion sends half a question, a held one sends, or Esc throws the text away;
    //   seam=none; no_claim=the system's input method (the Mirror pointer check)
    report.test("U630", "Return sends the question, Esc closes the field, and a composition keeps its keys") { expect in
        func action(_ key: InputKey, _ text: String = "なぜ400？", composing: Bool = false) -> QuestionKeyAction {
            Rule.action(for: key, text: text, caret: text.utf16.count, selectionLength: 0, isComposing: composing)
        }
        expect.equal(action(.enter(shift: false, option: false), " なぜ400？\n"), .send("なぜ400？"), "Return")
        expect.equal(action(.enter(shift: false, option: false), composing: true), .passThrough, "Return in a composition")
        expect.equal(action(.enter(shift: false, option: false, isRepeat: true)), .nothing, "a held Return")
        expect.equal(action(.enter(shift: true, option: false)), .newline(removingBackslash: false), "Shift and Return")
        expect.equal(action(.enter(shift: false, option: false), "一行目\\"), .newline(removingBackslash: true), "a backslash before Return")
        expect.equal(action(.enter(shift: false, option: false), "  "), .nothing, "Return in an empty field")
        expect.equal(action(.escape(isRepeat: false)), .close, "Esc")
        expect.equal(action(.escape(isRepeat: false), composing: true), .passThrough, "Esc in a composition")
        expect.equal(action(.up), .passThrough, "an arrow")
    }

    // Value: protects=the field opens where the user looks, whole on the display and never under the pointer; fails_when=it is
    //   cut at an edge; seam=none
    report.test("U631", "the field opens beside the pointer, on the side that has room") { expect in
        let area = CGRect(x: 0, y: 40, width: 1728, height: 1000)
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { Rule.frame(pointer: CGPoint(x: x, y: y), height: 44, area: area).origin }
        expect.equal(at(500, 300), CGPoint(x: 512, y: 312), "right of and under it")
        expect.equal(at(1700, 300), CGPoint(x: 1308, y: 312), "left of it at the right edge")
        expect.equal(at(500, 1030), CGPoint(x: 512, y: 974), "over it at the lower edge")
        for x in stride(from: CGFloat(0), through: 1728, by: 96) {
            for y in stride(from: CGFloat(0), through: 1117, by: 93) {
                let frame = Rule.frame(pointer: CGPoint(x: x, y: y), height: 44, area: area)
                if !area.contains(frame) { expect.equal(frame, .zero, "a field at \(x), \(y) inside the area") }
            }
        }
    }

    // Value: protects=a late piece of an older question or copy is never drawn; fails_when=two answers mix; seam=none
    report.test("U632", "a file is news only for the question sent last, and only when it is newer") { expect in
        expect.equal(Rule.isNews(answer(), question: "q1", seen: nil), true, "the first word")
        expect.equal(Rule.isNews(answer(), question: "q2", seen: nil), false, "another question")
        expect.equal(Rule.isNews(answer(), question: nil, seen: nil), false, "no question")
        expect.equal(Rule.isNews(answer(rev: 3), question: "q1", seen: (1, 3)), false, "read already")
        expect.equal(Rule.isNews(answer(rev: 9), question: "q1", seen: (2, 1)), false, "a copy whose place another took")
        expect.equal(Rule.isNews(answer(attempt: 2, rev: 1), question: "q1", seen: (1, 9)), true, "the next copy")
    }

    // Value: protects=the user always knows whether an answer comes; fails_when=the dot stands there and says nothing, or a
    //   failure hides its status; seam=none
    report.test("U633", "what stands beside the dot while no word is there") { expect in
        let keys = "右⇧右⌘"
        expect.equal(Rule.note(for: nil, waited: 0.5, keys: keys), nil, "at first the dot alone")
        expect.equal(Rule.note(for: nil, waited: 5, keys: keys), "答えを取れませんでした。右⇧右⌘ で同じ質問が出ます", "the Bridge never answered")
        expect.equal(Rule.note(for: answer(state: .received), waited: 5.9, keys: keys), nil, "it was heard")
        expect.equal(Rule.note(for: answer(state: .received), waited: 6, keys: keys), "時間がかかっています", "a slow one")
        expect.equal(Rule.note(for: answer(state: .looking, looking: "retry.ts"), waited: 9, keys: keys), "確認中：retry.ts", "a lookup")
        expect.equal(Rule.note(for: answer(state: .handed), waited: 1, keys: keys), "メインに渡しました", "handed over")
        expect.equal(Rule.note(for: answer(state: .failed, status: 529), waited: 1, keys: ""), "答えを取れませんでした（529）。もう一度質問してください", "failed, without a shortcut")
        expect.equal(Rule.note(for: answer(), waited: 9, keys: keys), nil, "words are there")
    }

    // Value: protects=no dot waits for an answer that nobody writes any more; fails_when=the session ends in the middle of an
    //   answer and the dot stays, or an answer that the Bridge still works on is given up; seam=none
    report.test("U636", "a question is given up later than the Bridge would, and sooner when it was never heard") { expect in
        let cases: [(state: SideAnswer.State?, silence: Double, isGivenUp: Bool)] = [
            (nil, 4.9, false), (nil, 5, true), (.received, 21, false), (.received, 25, true), (.writing, 25, true),
            (.looking, 46, false), (.looking, 50, true),
        ]
        for each in cases {
            expect.equal(Rule.isGivenUp(each.state, silentFor: each.silence), each.isGivenUp, "\(String(describing: each.state)) after \(each.silence) s")
        }
    }

    // Value: protects=the copy knows what the user looks at, and which refs it may point at; fails_when=a block in view is cut
    //   to a few words, one that is not is told whole, or a line break of a page breaks the list;
    //   seam=none; no_claim=that the model points at the right one (scripts/side-live-check)
    report.test("U634", "the copy is told the app in front, the HUD's surfaces, and the blocks of the page") { expect in
        let blocks = [
            Rule.Block(number: 1, kind: "paragraph", text: "読み終えた段落。" + String(repeating: "あ", count: 80), inView: false),
            Rule.Block(number: 2, kind: "code", text: "retry(5)\n  .then(done)", inView: true),
            Rule.Block(number: 3, kind: "list", text: "一つ目", inView: true),
        ]
        expect.equal(Rule.inView(page: 2, blocks: blocks), "p2.b2 to p2.b3", "in view")
        let screen = Rule.screen(app: "Code", window: "retry.ts", hud: ["Explainer page 2 \"待ち時間\"", "Note \"印\""], page: 2, blocks: blocks, selection: "retry(5)")
        expect.equal(screen, """
        On screen
        Front app: Code, window "retry.ts"
        HUD: Explainer page 2 "待ち時間", Note "印"
        Blocks of the page:
        p2.b1 paragraph "読み終えた段落。\(String(repeating: "あ", count: 52))…"
        p2.b2 code "retry(5) .then(done)"
        p2.b3 list "一つ目"
        Selected on the page: "retry(5)"
        """, "the whole text")
        expect.equal(Rule.screen(app: "Finder", window: "", hud: [], page: 0, blocks: blocks, selection: ""), "On screen\nFront app: Finder", "nothing of the HUD")
    }
}
