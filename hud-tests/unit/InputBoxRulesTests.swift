// Unit tests of hud/InputBoxRules.swift (issue 98): what the keys of the Mirror's Input box do (U350 to U359),
// how many lines the box shows and how low the Mirror may get (U360), the sizes of its text and hint (U367),
// which hint shows (U361), and when the Draft is written (U363). U362 is the Draft restored at the HUD's start
// (hud/MirrorFocusRules.swift).
// Each test is named by observable behavior and compares with hard-coded values.
import Foundation

/// A box that holds `text` with the caret at its end, no composition open.
private func box(_ text: String, caret: Int? = nil, selection: Int = 0, composing: Bool = false, busy: Bool = false) -> InputBoxState {
    InputBoxState(text: text, caret: caret ?? (text as NSString).length, selectionLength: selection, isComposing: composing, isBusy: busy)
}

private let enter = InputKey.enter(shift: false, option: false)
private let esc = InputKey.escape(isRepeat: false)

/// U350 to U359: Return, Esc, Up and Down in the Input box.
func inputBoxKeyTests(_ report: TestReport) {
    // Value: protects=issue 98: Return sends the text without its outer white space, and sends nothing from a box
    //   that holds white space at most; with Shift or Option it is a line break; a Return that is held sends
    //   nothing: the press that confirmed a conversion, or that broke the line after a backslash, repeats with no
    //   composition and no backslash left (the review before the pull request);
    //   fails_when=an empty Prompt is sent, the text is sent untrimmed, Shift+Return sends, or a held Return sends
    //   a Prompt half written;
    //   no_claim=that the text view asks the rule for these keys and says which press is a repeat (P16);
    //   detail=Return (`InputBoxRule.action`): sends the trimmed text, sends nothing from a box that holds white space
    //   at most or while it is held (`isRepeat`: the press that confirmed a conversion repeats with no composition
    //   left), is a line break with Shift or Option and right after a backslash (which goes)
    report.test("U350", "Return sends the trimmed text, sends nothing from an empty box or while it is held, and is a line break with Shift or Option") { expect in
        // Arrange
        var rule = InputBoxRule()
        // Act
        let sent = rule.action(for: enter, state: box("  調べてください\n"), now: 10)
        let empty = rule.action(for: enter, state: box(" \n "), now: 10)
        let shifted = rule.action(for: .enter(shift: true, option: false), state: box("一行目"), now: 10)
        let optioned = rule.action(for: .enter(shift: false, option: true), state: box("一行目"), now: 10)
        // Act: the presses a held Return makes after its first
        let held = rule.action(for: .enter(shift: false, option: false, isRepeat: true), state: box("日本語を"), now: 10)
        let heldWithShift = rule.action(for: .enter(shift: true, option: false, isRepeat: true), state: box("一行目"), now: 10)
        let heldAfterBackslash = rule.action(for: .enter(shift: false, option: false, isRepeat: true), state: box("一行目\\"), now: 10)
        // Assert
        expect.equal([sent, empty, shifted, optioned],
                     [.send("調べてください"), .nothing, .newline(removingBackslash: false), .newline(removingBackslash: false)],
                     "Return on text, on white space, with Shift, with Option")
        expect.equal([held, heldWithShift, heldAfterBackslash],
                     [.nothing, .newline(removingBackslash: false), .newline(removingBackslash: true)],
                     "a held Return on text, with Shift, and right after a backslash")
    }

    // Value: protects=issue 98, its second point: a Return that confirms a conversion never sends, and an Esc that
    //   cancels one never clears or stops, also when the input method forwards the key after it confirmed;
    //   fails_when=a key that began in a composition sends, clears, interrupts or recalls a Prompt;
    //   no_claim=that the text view notes the composition at key-down (P19)
    report.test("U351", "a Return, an Esc or an arrow that began in a composition is the input method's") { expect in
        // Arrange
        var rule = InputBoxRule()
        let composing = box("にほんご", composing: true, busy: true)
        // Act
        let actions = [enter, .enter(shift: true, option: false), esc, .up, .down].map { rule.action(for: $0, state: composing, now: 10) }
        // Assert
        expect.equal(actions, [.passThrough, .passThrough, .passThrough, .passThrough, .passThrough],
                     "Return, Shift+Return, Esc, Up, Down while a composition was open at key-down")
    }

    // Value: protects=a backslash right before the caret turns Return into a line break, as in the terminal, and
    //   the backslash goes; fails_when=the text is sent with its backslash, or a backslash elsewhere stops a send;
    //   no_claim=the edit itself (P16)
    report.test("U352", "Return right after a backslash makes a line break in its place, and a backslash elsewhere still sends") { expect in
        // Arrange
        var rule = InputBoxRule()
        // Act
        let atCaret = rule.action(for: enter, state: box("一行目\\"), now: 10)
        let inTheMiddle = rule.action(for: enter, state: box("a\\b", caret: 2), now: 10)
        let elsewhere = rule.action(for: enter, state: box("a\\b"), now: 10)
        let withSelection = rule.action(for: enter, state: box("a\\", caret: 2, selection: 0), now: 10)
        let selected = rule.action(for: enter, state: box("a\\", caret: 0, selection: 2), now: 10)
        // What the hint row asks before the key: the same answer as the key gets
        let asked = [("一行目\\", 4, 0), ("a\\b", 2, 0), ("a\\b", 3, 0), ("a\\", 0, 2), ("", 0, 0)].map {
            InputBoxRule.returnBreaksLine(text: $0.0, caret: $0.1, selectionLength: $0.2)
        }
        // Assert
        expect.equal([atCaret, inTheMiddle, elsewhere, withSelection, selected],
                     [.newline(removingBackslash: true), .newline(removingBackslash: true), .send("a\\b"),
                      .newline(removingBackslash: true), .send("a\\")],
                     "backslash before the caret at the end, in the middle, not before the caret, with no selection, with all selected")
        expect.equal(asked, [true, true, false, false, false],
                     "a plain Return breaks the line: backslash before the caret at the end, in the middle, not before the caret, all selected, an empty box")
    }

    // Value: protects=issue 77 and 98: the first Esc on a box with text only marks it, the second within 3 s clears
    //   it, and one Esc alone never loses the text; fails_when=one Esc clears, or the second no longer does;
    //   no_claim=the orange mark and the undo (P11)
    report.test("U353", "Esc on a box with text arms the clear, a second Esc within 3 s clears, and after 3 s Esc arms again") { expect in
        // Arrange
        var rule = InputBoxRule()
        let text = box("書きかけ")
        // Act
        let first = rule.action(for: esc, state: text, now: 10)
        let waitsAt12 = rule.awaitsSecondEsc(now: 12.9)
        let second = rule.action(for: esc, state: text, now: 12.9)
        let again = rule.action(for: esc, state: text, now: 20)
        let waitsAt23 = rule.awaitsSecondEsc(now: 23)
        let late = rule.action(for: esc, state: text, now: 23)
        // Assert
        expect.equal([first, second, again, late], [.armClear, .clear, .armClear, .armClear],
                     "Esc at 10 s, at 12.9 s, at 20 s, at 23 s (3 s after the one before)")
        expect.equal([waitsAt12, waitsAt23], [true, false], "waiting for the second Esc 2.9 s and 3 s after the first")
    }

    // Value: protects=after a clear a third press of the same hand stops nothing for 2 s; then Esc on the empty box
    //   stops a running turn or gives the keyboard back; a held Esc counts once;
    //   fails_when=the third Esc of a triple press stops the turn, or a held Esc clears;
    //   no_claim=what stop and release do in the HUD (W60, P16)
    report.test("U354", "for 2 s after a clear Esc does nothing, then it stops a running turn or gives the keyboard back, and a held Esc counts once") { expect in
        // Arrange
        var rule = InputBoxRule()
        _ = rule.action(for: esc, state: box("書きかけ"), now: 10)
        let held = rule.action(for: .escape(isRepeat: true), state: box("書きかけ"), now: 10.4)
        _ = rule.action(for: esc, state: box("書きかけ"), now: 11)
        // Act
        let third = rule.action(for: esc, state: box("", busy: true), now: 12.9)
        let busy = rule.action(for: esc, state: box("", busy: true), now: 13)
        let idle = rule.action(for: esc, state: box("", busy: false), now: 13)
        let heldOnEmpty = rule.action(for: .escape(isRepeat: true), state: box("", busy: true), now: 14)
        // Assert
        expect.equal([held, third, busy, idle, heldOnEmpty], [.nothing, .nothing, .interrupt, .release, .nothing],
                     "a repeated Esc during the wait, Esc 1.9 s after the clear, 2 s after it with a turn, without one, a repeated Esc on the empty box")
    }

    // Value: protects=issue 98's review: whatever comes after one Esc (a letter, a paste, a dictation, Return, an
    //   arrow, a click, the keyboard leaving) ends the wait, so a later Esc marks again and never clears;
    //   fails_when=an Esc long after the first, with typing in between, clears the box;
    //   no_claim=that the box tells the rule of each of these (W154, P16)
    report.test("U355", "a change of the text, Return, an arrow or the keyboard leaving ends the wait for the second Esc") { expect in
        // Arrange & Act
        var afterTyping = InputBoxRule()
        _ = afterTyping.action(for: esc, state: box("書き"), now: 10)
        afterTyping.textChanged(to: "書きか")
        let typed = afterTyping.action(for: esc, state: box("書きか"), now: 11)

        var afterReturn = InputBoxRule()
        _ = afterReturn.action(for: esc, state: box("書き"), now: 10)
        _ = afterReturn.action(for: .enter(shift: true, option: false), state: box("書き"), now: 10.5)
        let returned = afterReturn.action(for: esc, state: box("書き\n"), now: 11)

        var afterArrow = InputBoxRule()
        _ = afterArrow.action(for: esc, state: box("書き"), now: 10)
        _ = afterArrow.action(for: .up, state: box("書き"), now: 10.5)
        let arrowed = afterArrow.action(for: esc, state: box("書き"), now: 11)

        var afterLeaving = InputBoxRule()
        _ = afterLeaving.action(for: esc, state: box("書き"), now: 10)
        afterLeaving.endEscWait()
        let left = afterLeaving.action(for: esc, state: box("書き"), now: 11)
        // Assert
        expect.equal([typed, returned, arrowed, left], [.armClear, .armClear, .armClear, .armClear],
                     "Esc 1 s after the first, with a typed letter, Shift+Return, Up, or the keyboard leaving in between")
    }

    // Value: protects=Up in an empty box recalls the Prompts sent from it, newest first, and Down walks back to an
    //   empty box; fails_when=the order is wrong, the walk runs past the oldest, or Down leaves a Prompt behind;
    //   no_claim=the text put into the box (W150)
    report.test("U356", "Up in an empty box shows the Prompt sent last, then the one before, and Down walks back to an empty box") { expect in
        // Arrange
        var rule = InputBoxRule()
        rule.didSend("一つ目", now: 1)
        rule.didSend("二つ目", now: 2)
        // Act
        let up1 = rule.action(for: .up, state: box(""), now: 10)
        let up2 = rule.action(for: .up, state: box("二つ目"), now: 10)
        let up3 = rule.action(for: .up, state: box("一つ目"), now: 10)
        let down1 = rule.action(for: .down, state: box("一つ目"), now: 10)
        let down2 = rule.action(for: .down, state: box("二つ目"), now: 10)
        let down3 = rule.action(for: .down, state: box(""), now: 10)
        // Assert
        expect.equal([up1, up2, up3, down1, down2, down3],
                     [.show("二つ目"), .show("一つ目"), .nothing, .show("二つ目"), .show(""), .passThrough],
                     "Up, Up, Up at the oldest, Down, Down to the empty box, Down in the empty box")
    }

    // Value: protects=issue 98's review: a Draft is never replaced by a recalled Prompt: in the user's own text the
    //   arrows move the caret, also in one line of it, and a recalled Prompt the user edits is theirs from then on;
    //   fails_when=Up in typed text shows an earlier Prompt;
    //   no_claim=the caret's own move (the text view's)
    report.test("U357", "Up and Down in a box with the user's own text move the caret, also in a recalled Prompt once it was edited") { expect in
        // Arrange
        var rule = InputBoxRule()
        rule.didSend("送ったもの", now: 1)
        // Act
        let inTyped = rule.action(for: .up, state: box("書きかけ"), now: 10)
        let downInTyped = rule.action(for: .down, state: box("書きかけ"), now: 10)
        let recall = rule.action(for: .up, state: box(""), now: 11)
        rule.textChanged(to: "送ったもの")
        rule.textChanged(to: "送ったものを直す")
        let inEdited = rule.action(for: .up, state: box("送ったものを直す"), now: 12)
        // Assert
        expect.equal([inTyped, downInTyped, recall, inEdited], [.passThrough, .passThrough, .show("送ったもの"), .passThrough],
                     "Up in typed text, Down in typed text, Up in an empty box, Up in the recalled Prompt after an edit")
    }

    // Value: protects=the history keeps 100 Prompts, drops the oldest, and does not keep one Prompt twice in a row;
    //   fails_when=the list grows without end or a repeated Prompt needs two presses of Up to pass;
    //   no_claim=none beyond protects
    report.test("U358", "the history keeps the last 100 Prompts and not the same Prompt twice in a row") { expect in
        // Arrange
        var history = PromptHistory()
        // Act
        for index in 1...103 { history.push("Prompt \(index)") }
        history.push("Prompt 103")
        let count = history.entries.count
        let oldest = history.entries.first
        let newest = history.older()
        let before = history.older()
        // Assert
        expect.equal(count, 100, "Prompts kept after 103 different ones and one repeat")
        expect.equal([oldest, newest, before], ["Prompt 4", "Prompt 103", "Prompt 102"], "the oldest kept, and the first two shown by Up")
    }

    // Value: protects=only a Prompt that was written into the inbox enters the history, and a Prompt that was not
    //   sent says so until the text changes or a Prompt goes out;
    //   fails_when=a Prompt that failed is recalled as sent, or the notice of the failure stays for ever;
    //   no_claim=the inbox write itself (W152)
    report.test("U359", "a Prompt that was not sent stays out of the history and is said until the next change or a sent Prompt") { expect in
        // Arrange
        var rule = InputBoxRule()
        // Act
        rule.didNotSend()
        let whileFailed = rule.hint(text: "送れなかった", isComposing: false, isBusy: false, now: 5)
        let recallNothing = rule.action(for: .up, state: box(""), now: 5)
        rule.textChanged(to: "送れなかった。")
        let afterEdit = rule.hint(text: "送れなかった。", isComposing: false, isBusy: false, now: 6)
        rule.didNotSend()
        rule.didSend("送れた", now: 7)
        let afterSend = rule.hint(text: "", isComposing: false, isBusy: false, now: 7.5)
        let recall = rule.action(for: .up, state: box(""), now: 8)
        // Act: a recalled Prompt that cannot be sent, then Up to the one before it
        var walking = InputBoxRule()
        walking.didSend("一つ目", now: 1)
        walking.didSend("二つ目", now: 2)
        _ = walking.action(for: .up, state: box(""), now: 10)
        walking.textChanged(to: "二つ目")
        walking.didNotSend()
        let underTheFailedOne = walking.hint(text: "二つ目", isComposing: false, isBusy: false, now: 10)
        let older = walking.action(for: .up, state: box("二つ目"), now: 11)
        walking.textChanged(to: "一つ目")
        let underTheOlderOne = walking.hint(text: "一つ目", isComposing: false, isBusy: false, now: 11)
        let stillWalking = walking.action(for: .down, state: box("一つ目"), now: 12)
        // Assert
        expect.equal([whileFailed, afterEdit, afterSend], [.notSent, .holdsText, .sent], "the hint after a failed send, after an edit, after a Prompt that went out")
        expect.equal([recallNothing, recall], [.nothing, .show("送れた")], "Up in an empty box after the failed send, and after the sent one")
        expect.equal([underTheFailedOne, underTheOlderOne], [.notSent, .holdsText], "the hint under a recalled Prompt that was not sent, and under the Prompt before it once Up showed that one")
        expect.equal([older, stillWalking], [.show("一つ目"), .show("二つ目")], "Up from the Prompt that was not sent, and Down from the one before it (the walk goes on)")
    }
}

/// U360: the box's lines and the Mirror's least height.
func inputBoxLayoutTests(_ report: TestReport) {
    // Value: protects=issue 98: the box shows 3 lines when empty, grows to 12, follows the user's choice, gives way
    //   to the page's room (120 pt, more above a zoom of 100 %), and still shows one whole line in the lowest Mirror,
    //   which cannot get lower than both need;
    //   fails_when=the box shows no whole line, grows without end, or pushes the page out of a low Mirror or of a
    //   Mirror at a large zoom;
    //   no_claim=the heights AppKit lays out (W157, W164)
    report.test("U360", "the box shows 3 to 12 lines by its text and the user's choice, fewer for the page's room, one at least, and the Mirror's least height holds both at every zoom") { expect in
        // Arrange & Act
        let empty = InputBoxRule.lines(wrapped: 1, userLeast: nil, mirrorHeight: 600, lineHeight: 19, zoom: 1)
        let five = InputBoxRule.lines(wrapped: 5, userLeast: nil, mirrorHeight: 600, lineHeight: 19, zoom: 1)
        let twenty = InputBoxRule.lines(wrapped: 20, userLeast: nil, mirrorHeight: 600, lineHeight: 19, zoom: 1)
        let chosen = InputBoxRule.lines(wrapped: 1, userLeast: 8, mirrorHeight: 600, lineHeight: 19, zoom: 1)
        // 300 - 94 - 120 = 86 pt: four lines of 19 pt
        let squeezed = InputBoxRule.lines(wrapped: 10, userLeast: nil, mirrorHeight: 300, lineHeight: 19, zoom: 1)
        let lowest = InputBoxRule.lines(wrapped: 10, userLeast: 8, mirrorHeight: 220, lineHeight: 19, zoom: 1)
        // At 250 % the page keeps 300 pt: 529 - 94 - 300 = 135 pt are two lines of 47 pt
        let atZoom25 = InputBoxRule.lines(wrapped: 10, userLeast: nil, mirrorHeight: 529, lineHeight: 47, zoom: 2.5)
        // At 60 % the page keeps its 120 pt: 300 - 94 - 120 = 86 pt are four lines of 18 pt
        let atZoom06 = InputBoxRule.lines(wrapped: 10, userLeast: nil, mirrorHeight: 300, lineHeight: 18, zoom: 0.6)
        let pageRoom = [0.6, 1, 1.5, 2.5].map { InputBoxRule.pageHeight(zoom: $0) }
        let leastWithSmallLine = InputBoxRule.mirrorLeastHeight(lineHeight: 5, zoom: 1)
        let leastAtZoom1 = InputBoxRule.mirrorLeastHeight(lineHeight: 21, zoom: 1)
        let leastAtZoom25 = InputBoxRule.mirrorLeastHeight(lineHeight: 47, zoom: 2.5)
        let stored = ["8", " 2\n", "40", "tall", ""].map { InputBoxRule.userLeast(from: $0) }
        let heights = [InputBoxRule.height(lines: 3, lineHeight: 21), InputBoxRule.height(lines: 1, lineHeight: 47)]
        // Assert
        expect.equal([empty, five, twenty, chosen, squeezed, lowest], [3, 5, 12, 8, 4, 1],
                     "lines: an empty box, 5 lines of text, 20, a choice of 8, 10 lines in a Mirror of 300 pt, in one of 220 pt")
        expect.equal([atZoom25, atZoom06], [2, 4], "lines with 10 lines of text: at 250 % in a Mirror of 529 pt, at 60 % in one of 300 pt")
        expect.equal(pageRoom, [120, 120, 180, 300], "the page's room at a zoom of 60 %, 100 %, 150 % and 250 %")
        expect.equal([leastWithSmallLine, leastAtZoom1, leastAtZoom25], [220, 235, 441],
                     "the Mirror's least height with a line of 5 pt, of 21 pt (100 %), and of 47 pt at 250 %")
        expect.equal(stored, [8, 3, 12, nil, nil], "the user's least lines read from 8, 2, 40, a word, nothing")
        expect.equal(heights, [111, 95], "the box's height with its grip: 3 lines of 21 pt, 1 line of 47 pt")
    }
}

/// U367: the sizes of the box's text and of its hint.
func inputBoxTextSizeTests(_ report: TestReport) {
    // Value: protects=issue 98's design review: the text the user writes is the Explainer's 15 pt times the Mirror's
    //   zoom and never under 12 pt, so it is never smaller than the hint under it; the hint and the button's title
    //   stay between 11 and 14 pt, so the row keeps its height;
    //   fails_when=at a zoom of 60 % the Prompt is 9 pt, or the hint outgrows its row at a large zoom;
    //   no_claim=the fonts AppKit sets (W158)
    report.test("U367", "the box's text is 15 pt times the zoom and 12 pt at least, its hint 12 pt times the zoom between 11 and 14 pt") { expect in
        // Arrange
        let zooms = [0.6, 0.8, 1.0, 1.2, 2.5]
        // Act
        let text = zooms.map { InputBoxRule.textSize(zoom: $0) }
        let hint = zooms.map { InputBoxRule.hintSize(zoom: $0) }
        // Assert
        expect.equal(text, [12, 12, 15, 18, 37.5], "the text's size at a zoom of 60 %, 80 %, 100 %, 120 % and 250 %")
        expect.equal(hint.map { ($0 * 10).rounded() / 10 }, [11, 11, 12, 14, 14], "the hint's size at the same zooms")
    }
}

/// U361: the hint row.
func inputBoxHintTests(_ report: TestReport) {
    // Value: protects=issue 98's design reviews: one hint shows, the first that holds of a fixed order, so the row
    //   never says Return sends while a composition is open or the caret stands right after a backslash, a failure
    //   never hides what the next Esc or Return does, and a failure is never covered by a notice or an everyday hint;
    //   fails_when=the order changes, a hint's words change, or a timed hint outlives its time;
    //   no_claim=the drawing of the row and its short form in a narrow box (W157)
    report.test("U361", "one hint shows, the first that holds, and the rule says when it next changes by itself") { expect in
        // Arrange
        var rule = InputBoxRule()
        // Act: the three everyday hints
        let holds = rule.hint(text: "書きかけ", isComposing: false, isBusy: true, now: 1)
        let busy = rule.hint(text: "", isComposing: false, isBusy: true, now: 1)
        let idle = rule.hint(text: "", isComposing: false, isBusy: false, now: 1)
        // A sent Prompt, for 2 s
        rule.didSend("送った", now: 10)
        let sent = rule.hint(text: "", isComposing: false, isBusy: false, now: 11.9)
        let sentOver = rule.hint(text: "", isComposing: false, isBusy: false, now: 12)
        let afterSent = rule.nextChange(after: 10.5)
        // The next Prompt begun within those 2 s: the row is about the new text at once
        var typedOn = rule
        typedOn.textChanged(to: "次")
        let sentThenTyped = typedOn.hint(text: "次", isComposing: false, isBusy: false, now: 10.5)
        let nothingDueAfterTyping = typedOn.nextChange(after: 10.5)
        // A restored Draft wins over a sent Prompt; a clear over it; the wait over the clear
        rule.didRestoreDraft()
        let restored = rule.hint(text: "前の書きかけ", isComposing: false, isBusy: false, now: 11)
        _ = rule.action(for: .escape(isRepeat: false), state: InputBoxState(text: "前の書きかけ", caret: 0, selectionLength: 0, isComposing: false, isBusy: false), now: 20)
        let waiting = rule.hint(text: "前の書きかけ", isComposing: false, isBusy: false, now: 21)
        let whileWaiting = rule.nextChange(after: 21)
        _ = rule.action(for: .escape(isRepeat: false), state: InputBoxState(text: "前の書きかけ", caret: 0, selectionLength: 0, isComposing: false, isBusy: false), now: 22)
        let cleared = rule.hint(text: "", isComposing: false, isBusy: false, now: 23.9)
        let afterClear = rule.nextChange(after: 22.5)
        // Command-Z brings the text back: the row no longer says the box was cleared
        var undone = rule
        undone.textChanged(to: "前の書きかけ")
        let afterUndo = undone.hint(text: "前の書きかけ", isComposing: false, isBusy: false, now: 23)
        // A composition wins over the clear's notice
        let composing = rule.hint(text: "にほn", isComposing: true, isBusy: false, now: 23)
        // The two failures: a Draft that was not saved wins over a restored Draft, a Prompt that was not sent over both
        var failed = InputBoxRule()
        let draft = InputBoxState(text: "送れない書きかけ", caret: 0, selectionLength: 0, isComposing: false, isBusy: false)
        failed.didRestoreDraft()
        failed.draftNotSaved = true
        let notSaved = failed.hint(text: "送れない書きかけ", isComposing: false, isBusy: false, now: 1)
        failed.didNotSend()
        let notSent = failed.hint(text: "送れない書きかけ", isComposing: false, isBusy: false, now: 1)
        // What the next key does wins over a failure, and the failure is back when that moment has passed
        let composingOverFailure = failed.hint(text: "送れない書きかけにほn", isComposing: true, isBusy: false, now: 2)
        _ = failed.action(for: .escape(isRepeat: false), state: draft, now: 30)
        let waitingOverFailure = failed.hint(text: "送れない書きかけ", isComposing: false, isBusy: false, now: 32.9)
        let failureAfterWait = failed.hint(text: "送れない書きかけ", isComposing: false, isBusy: false, now: 33)
        // A clear says so for its 2 s, also while the Draft could not be saved
        _ = failed.action(for: .escape(isRepeat: false), state: draft, now: 40)
        _ = failed.action(for: .escape(isRepeat: false), state: draft, now: 41)
        failed.textChanged(to: "")
        let clearedOverNotSaved = failed.hint(text: "", isComposing: false, isBusy: false, now: 42.9)
        let notSavedAfterClear = failed.hint(text: "", isComposing: false, isBusy: false, now: 43)
        let nothingDue = InputBoxRule().nextChange(after: 0)
        // Right after a backslash Return breaks the line: the row says so, also over a Prompt that was not sent,
        // and a composition and the wait for the second Esc still come first
        var afterBackslash = InputBoxRule()
        let breaksLine = afterBackslash.hint(text: "一行目\\", isComposing: false, isBusy: false, returnBreaksLine: true, now: 1)
        afterBackslash.didNotSend()
        let breaksLineNotSent = afterBackslash.hint(text: "一行目\\", isComposing: false, isBusy: false, returnBreaksLine: true, now: 1)
        let breaksLineComposing = afterBackslash.hint(text: "一行目\\にほn", isComposing: true, isBusy: false, returnBreaksLine: true, now: 1)
        _ = afterBackslash.action(for: .escape(isRepeat: false), state: InputBoxState(text: "一行目\\", caret: 4, selectionLength: 0, isComposing: false, isBusy: false), now: 5)
        let breaksLineWaiting = afterBackslash.hint(text: "一行目\\", isComposing: false, isBusy: false, returnBreaksLine: true, now: 6)
        // Assert
        expect.equal([breaksLine, breaksLineNotSent, breaksLineComposing, breaksLineWaiting], [.returnBreaksLine, .returnBreaksLine, .composing, .escAgain],
                     "with the caret right after a backslash: alone, over a Prompt that was not sent, in a composition, in the wait for the second Esc")
        expect.equal([holds, busy, idle, sent, sentOver, restored, waiting, cleared, composing],
                     [.holdsText, .emptyWhileBusy, .emptyWhileIdle, .sent, .emptyWhileIdle, .draftRestored, .escAgain, .cleared, .composing],
                     "the hint in each state, in the order of the test")
        expect.equal([notSaved, notSent, composingOverFailure, waitingOverFailure, failureAfterWait, clearedOverNotSaved, notSavedAfterClear],
                     [.draftNotSaved, .notSent, .composing, .escAgain, .notSent, .cleared, .draftNotSaved],
                     "with a failure: a Draft not saved, then a Prompt not sent too, in a composition, in the wait for the second Esc, after that wait, right after a clear, 2 s after it")
        expect.equal([afterSent, whileWaiting, afterClear, nothingDue], [12, 23, 24, nil],
                     "the next change: after a send at 10 s, during the wait from 20 s, after a clear at 22 s, with nothing due")
        expect.equal(InputHint.allCases.map { $0.text }, [
            "変換中 · ⏎ で確定", "もう一度 Esc で消去", "\\ の直後 · ⏎ で改行 · 送信はボタン", "消去しました · ⌘Z で元に戻す",
            "送信できませんでした · ⏎ でもう一度", "Draft を保存できませんでした",
            "画像が大きすぎます（20 MB まで）", "画像を保存できませんでした", "Draft を復元しました", "送信しました",
            "⇧⏎ 改行 · Esc 2 回で消去", "⇧⏎ 改行 · Esc で中断", "⇧⏎ 改行 · Esc で戻る",
        ], "the words of the hints, in the order they win")
        expect.equal([InputHint.holdsText.longText, InputHint.emptyWhileIdle.longText], ["⌘⏎ Side question · ⇧⏎ 改行 · Esc×2 消去", "⇧⏎ 改行 · Esc で戻る"],
                     "the words with room for all: over a text also how to ask beside the work")
        expect.equal(afterUndo, .holdsText, "the hint 1 s after a clear that Command-Z undid")
        expect.equal(sentThenTyped, .holdsText, "the hint over a text typed 0.5 s after a Prompt was sent")
        expect.equal(nothingDueAfterTyping, nil, "the next change by itself once that text is there")
        expect.equal(InputHint.allCases.map { $0.announcement },
                     [nil, nil, nil, "消去しました", nil, "Draft を保存できませんでした", "画像が大きすぎます（20 MB まで）",
                      "画像を保存できませんでした", "Draft を復元しました", nil, nil, nil, nil],
                     "what VoiceOver hears for each hint (the bar says a Prompt that was not sent)")
        expect.equal([InputHint.holdsText.shortText, InputHint.emptyWhileBusy.shortText, InputHint.emptyWhileIdle.shortText,
                      InputHint.returnBreaksLine.shortText, InputHint.composing.shortText],
                     ["Esc 2 回で消去", "Esc で中断", "Esc で戻る", "\\ の直後 · ⏎ で改行", "変換中 · ⏎ で確定"],
                     "the short words of the three everyday hints, of the hint after a backslash, and of one that has none")
    }
}

/// The paths, age and failure hints of pictures pasted into the box. Called by hud-unit.
func inputAttachmentTests(_ report: TestReport) {
    // Value: protects=paths an agent can read; fails_when=names collide or paths join the Draft
    //   no_claim=Finder's drop or the PNG bytes on disk
    report.test("U364", "two pictures in one second get distinct names and only paths with spaces need quotes") { expect in
        // Arrange
        let calendar = Calendar(identifier: .gregorian)
        let date = calendar.date(from: DateComponents(year: 2026, month: 4, day: 2, hour: 15, minute: 7, second: 3))!
        // Act
        let first = AttachmentRule.fileName(at: date, index: 1)
        let next = AttachmentRule.fileName(at: date, index: 2)
        let paths = AttachmentRule.textFor(paths: ["/tmp/a b.png", "/tmp/画像.png"])
        // Assert
        expect.equal(first, "20260402-150703-1.png")
        expect.equal(next, "20260402-150703-2.png")
        expect.equal(paths, "\"/tmp/a b.png\" /tmp/画像.png")
        // The selected range counts UTF-16 units. Keep whitespace already beside the selection.
        expect.equal(AttachmentRule.insertion(paths, replacing: NSRange(location: 2, length: 1), in: "📂選右"),
                     " \"/tmp/a b.png\" /tmp/画像.png ", "a selection after an emoji")
        expect.equal(AttachmentRule.insertion("/tmp/a", replacing: NSRange(location: 2, length: 0), in: "左\t\n右"),
                     "/tmp/a", "the existing tab and newline separate the path")
        expect.equal(AttachmentRule.insertion("/tmp/a.png ", replacing: NSRange(location: 0, length: 0), in: "右"),
                     "/tmp/a.png ", "a saved PNG already has a space")
    }

    // Value: protects=a week to read the file; fails_when=it expires early or not at all
    //   no_claim=the startup exception for a Draft or the timestamp after a send
    report.test("U365", "a pasted picture expires seven days after use") { expect in
        // Arrange
        let use = Date(timeIntervalSince1970: 0)
        // Act and assert
        expect.equal(AttachmentRule.isExpired(modified: use, now: Date(timeIntervalSince1970: 604799)), false)
        expect.equal(AttachmentRule.isExpired(modified: use, now: Date(timeIntervalSince1970: 604800)), true)
    }

    // Value: protects=existing failures and a timely retry; fails_when=a paste hides a failed Draft or stays after retry
    //   no_claim=timing on the system clock
    report.test("U366", "picture errors last four seconds, yield to send and Draft errors and clear on retry") { expect in
        // Arrange
        var rule = InputBoxRule()
        rule.didReadAttachment(.notSaved, now: 2)
        // Act and assert
        expect.equal(rule.nextChange(after: 2), 6)
        expect.equal(rule.hint(text: "稿", isComposing: false, isBusy: false, now: 5.99), .imageNotSaved)
        expect.equal(rule.hint(text: "稿", isComposing: false, isBusy: false, now: 6), .holdsText)
        rule.didReadAttachment(.tooLarge, now: 7)
        rule.draftNotSaved = true
        expect.equal(rule.hint(text: "稿", isComposing: false, isBusy: false, now: 8), .draftNotSaved)
        rule.didNotSend()
        expect.equal(rule.hint(text: "稿", isComposing: false, isBusy: false, now: 8), .notSent)
        rule.didReadAttachment(nil, now: 8)
        expect.equal(rule.nextChange(after: 8), nil)
    }
}

/// U362 and U363: the Draft restored at start, and when the Draft is written.
func inputBoxDraftTests(_ report: TestReport) {
    // Value: protects=issue 98: a Draft restored when the HUD starts holds the agent back for no second: it counts
    //   as left long ago (a dot on the Mirror's button), and holds like any Draft once the box had the keyboard;
    //   fails_when=every start of the HUD with a Draft on file keeps `dw` waiting for 30 s;
    //   no_claim=that the HUD starts its clock this way (W151);
    //   detail=a Draft restored at the HUD's start holds nothing back at once (`DraftClock.init(leftAt:)`); it is the
    //   text as it was the last time it was settled, with no composition open: at the box's look after an edit, and at
    //   once when text went in and nothing is left marked (`InputTextView.insertText`, `InputBox.textSettled`: the
    //   input method confirms a phrase and opens the next in one key), so a composition never reaches it
    //   (`DraftSaveRule.committed`)
    report.test("U362", "a Draft restored at the HUD's start holds nothing back at once, and holds again once the box had the keyboard") { expect in
        // Arrange
        var clock = DraftClock(leftAt: 100)
        // Act
        let atStart = clock.step(hasKeyboard: false, hasDraft: true, now: 100)
        let holdAtStart = MirrorFocusRule.draftHold(hasKeyboard: false, hasDraft: true, unfocusedFor: atStart, concealed: false)
        let typing = clock.step(hasKeyboard: true, hasDraft: true, now: 110)
        let holdWhileTyping = MirrorFocusRule.draftHold(hasKeyboard: true, hasDraft: true, unfocusedFor: typing, concealed: false)
        let justLeft = clock.step(hasKeyboard: false, hasDraft: true, now: 120)
        let holdJustLeft = MirrorFocusRule.draftHold(hasKeyboard: false, hasDraft: true, unfocusedFor: justLeft, concealed: false)
        // Assert
        expect.equal([atStart, typing, justLeft], [30, nil, 0], "seconds without the keyboard: at the start, while typing, right after leaving")
        expect.equal([holdAtStart, holdWhileTyping, holdJustLeft], [.left, .typing, .waiting], "what the Draft holds at each of the three")
    }

    // Value: protects=issue 98's review: the Draft file follows the committed text 0.5 s after its last change and
    //   2 s after its first unsaved change at the latest; the committed text is the text as it was the last time
    //   it was settled, so a composition (also one over committed text, or one typed over a selection) neither
    //   reaches the file nor holds the write back, and a phrase that is settled counts at once;
    //   fails_when=typing without a pause never writes, a conversion done again drops a part of the text from the
    //   file, a settled phrase is not taken as the committed text, the size a Draft is written up to is not 1 MB of
    //   UTF-8, or the same letter in other code points counts as the same Draft;
    //   no_claim=the write itself and its moments in the running HUD (W150, W163, P17); that the box hears of a
    //   phrase the input method confirmed as the next one began (W173, P18); the size a Draft is read back up to
    //   (the same constant in `InputBox.restoreDraft`; W170 starts a HUD on a file one byte over it)
    report.test("U363", "the committed text is written 0.5 s after its last change and 2 s after its first at the latest, and a composition never reaches it") { expect in
        // Arrange & Act: what counts as committed
        let typed = DraftSaveRule.committed(text: "日本語を", isComposing: false, previous: "日本語")
        let composing = DraftSaveRule.committed(text: "日本語をにゅうりょく", isComposing: true, previous: "日本語を")
        let convertingAgain = DraftSaveRule.committed(text: "にほんごを", isComposing: true, previous: "日本語を")
        // A phrase typed over a selection: until it is confirmed the text from before stands; once the box hears
        // that the phrase went in (InputBox.textSettled), it is the committed text, and the next phrase's
        // composition leaves it there
        let typingOverASelection = DraftSaveRule.committed(text: "に", isComposing: true, previous: "abcdef")
        let confirmedOverASelection = DraftSaveRule.committed(text: "日本語", isComposing: false, previous: "abcdef")
        let nextPhraseBegun = DraftSaveRule.committed(text: "日本語を", isComposing: true, previous: "日本語")
        // When it is written
        let afterOneChange = DraftSaveRule.due(lastChange: 10, firstUnsaved: 10)
        let whileTyping = DraftSaveRule.due(lastChange: 11.8, firstUnsaved: 10)
        let atTheCap = DraftSaveRule.due(lastChange: 12.3, firstUnsaved: 10)
        let saved = DraftSaveRule.due(lastChange: nil, firstUnsaved: nil)
        // What the file may hold: 1 MB of UTF-8, and a Japanese letter is three bytes of it
        let fits = [String(repeating: "a", count: 1_048_576), String(repeating: "a", count: 1_048_577),
                    String(repeating: "あ", count: 349_525), String(repeating: "あ", count: 349_526)].map { DraftSaveRule.fits($0) }
        // Which texts are the same Draft: by bytes, where Swift's == takes the two ways to write é for equal
        let sameDraft = [DraftSaveRule.sameBytes("caf\u{E9}", "caf\u{E9}"), DraftSaveRule.sameBytes("caf\u{E9}", "cafe\u{301}"),
                         "caf\u{E9}" == "cafe\u{301}"]
        // Assert
        expect.equal([typed, composing, convertingAgain], ["日本語を", "日本語を", "日本語を"],
                     "the committed text after typing, during a composition, during a conversion of committed text again")
        expect.equal([typingOverASelection, confirmedOverASelection, nextPhraseBegun], ["abcdef", "日本語", "日本語"],
                     "the committed text while a phrase is typed over a selection, once that phrase is settled, and with the next phrase begun")
        expect.equal([afterOneChange, whileTyping, atTheCap, saved], [10.5, 12, 12, nil],
                     "the write is due: after one change at 10 s, with changes up to 11.8 s, up to 12.3 s, with nothing unsaved")
        expect.equal(fits, [true, false, true, false],
                     "the file may hold a Draft of 1,048,576 bytes, of one more, of 349,525 Japanese letters (1,048,575 bytes), of one more letter")
        expect.equal(sameDraft, [true, false, true],
                     "the same Draft: café and café in the same bytes, café in one code point and in two, and what Swift's == says of those two")
    }
}
