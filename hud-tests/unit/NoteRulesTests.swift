// Unit tests of hud/NoteRules.swift (issues 78 and 76): the rows of the Note panel and their order
// (U306), which Note is open after one arrives and after one closes (U307, U308), the labels of a row
// and what VoiceOver hears (U309, U310, U314), the panel's height under its cap (U311), a press on a
// header against a drag (U312), the panel kept where it is when another row opens (U313), the label of
// the marked lines (U315), the rectangle of a selection read from its colour (U316, U317), and the panel past the
// words of an Annotation (U694).
// Each test is named by what the user sees and compares with hard-coded values.
import Foundation

/// A kept Note (`dw note --keep`) as the panel's rules see it.
private func kept(_ id: String, _ seq: Int, _ title: String = "") -> NoteRow {
    NoteRow(id: id, title: title.isEmpty ? "答え \(id)" : title, seq: seq, kept: true)
}

/// The Note without `--keep`.
private func plain(_ id: String, _ seq: Int, _ title: String = "説明") -> NoteRow {
    NoteRow(id: id, title: title, seq: seq, kept: false)
}

/// U306 to U310, U314, U315: the rows, which one is open, and their labels.
func noteRowTests(_ report: TestReport) {
    // Value: protects=issue 78: the panel lists the kept Notes oldest first and the Note without --keep last, whatever
    //   order dw wrote their files in, so a row never jumps when another one opens;
    //   fails_when=rows follow the order of the folder's listing or put the Note without --keep by its seq;
    //   why_new=one Note at a time had no order;
    //   seam=none, a pure function;
    //   no_claim=that the HUD lists the folder (W106)
    report.test("U306", "the Note panel lists kept Notes oldest first and the Note without --keep last") { expect in
        // Arrange: the files as a folder may list them, the Note without --keep the newest of all
        let notes = [kept("c", 7), plain("p", 9), kept("a", 2), kept("b", 5)]
        // Act
        let rows = NoteRule.rows(notes)
        // Assert
        expect.equal(rows.map(\.id), ["a", "b", "c", "p"], "the rows from top to bottom")
    }

    // Value: protects=issue 78: a Note that arrives opens and the one open before it folds; with two arriving at once
    //   the newer opens; with none arriving the open Note stays open, even when it is not the newest;
    //   fails_when=the newest Note always opens (the reader's choice is undone on every tick) or an arrival stays folded;
    //   why_new=one Note at a time was always open;
    //   seam=none, a pure function;
    //   no_claim=the drawing of the fold (W106, W107)
    report.test("U307", "a Note that arrives opens and the one before it folds; without an arrival the open Note stays") { expect in
        // Arrange
        let before = NoteRule.rows([kept("a", 1)])
        let after = NoteRule.rows([kept("a", 1), kept("b", 2)])
        let both = NoteRule.rows([kept("a", 1), kept("b", 2), kept("c", 3)])
        // Act
        let arrived = NoteRule.opened(current: "a", rows: after, arrived: ["b"])
        let twoArrived = NoteRule.opened(current: "a", rows: both, arrived: ["b", "c"])
        let quiet = NoteRule.opened(current: "a", rows: after, arrived: [])
        let first = NoteRule.opened(current: nil, rows: before, arrived: [])
        // Assert
        expect.equal([arrived, twoArrived, quiet, first], ["b", "c", "a", "a"],
                     "open after b arrived, after b and c arrived, with no arrival, at launch")
    }

    // Value: protects=issue 78: × or 理解した on the open Note opens the newest Note left, the Note without --keep
    //   included when it is the newest; closing a folded Note leaves the open one open; closing the last leaves none;
    //   fails_when=the panel opens the first row, the row under the closed one, or nothing after a close;
    //   why_new=closing the one Note left nothing to open;
    //   seam=none, a pure function;
    //   no_claim=which files go (W109)
    report.test("U308", "after the open Note closes the newest Note left opens; closing a folded Note keeps the open one") { expect in
        // Arrange: c was open and is closed; the Note without --keep (seq 4) is newer than b (seq 2)
        let left = NoteRule.rows([kept("a", 1), kept("b", 2), plain("p", 4)])
        let keptOnly = NoteRule.rows([kept("a", 1), kept("b", 2)])
        // Act
        let afterOpenClosed = NoteRule.opened(current: "c", rows: left, arrived: [])
        let keptLeft = NoteRule.opened(current: "c", rows: keptOnly, arrived: [])
        let afterFoldedClosed = NoteRule.opened(current: "a", rows: keptOnly, arrived: [])
        let none = NoteRule.opened(current: "a", rows: [], arrived: [])
        // Assert
        expect.equal([afterOpenClosed, keptLeft, afterFoldedClosed, none], ["p", "b", "a", nil],
                     "open after closing the open c with p newest, with b newest, after closing a folded c, after the last")
    }

    // Value: protects=issue 78: a row shows its place among the kept Notes (2/3) only when two or more are kept, and
    //   the Note without --keep never has one;
    //   fails_when=a lone Note reads 1/1, the Note without --keep is counted, or places follow the folder's order;
    //   why_new=there were no places;
    //   seam=none, a pure function;
    //   no_claim=the label's look (the captures)
    report.test("U309", "a row shows its place 2/3 only with two kept Notes or more, and the Note without --keep has none") { expect in
        // Arrange
        let three = NoteRule.rows([kept("a", 1), kept("b", 2), kept("c", 3), plain("p", 4)])
        let one = NoteRule.rows([kept("a", 1), plain("p", 2)])
        // Act
        let places = three.map { NoteRule.place(of: $0.id, in: three) }
        let lone = one.map { NoteRule.place(of: $0.id, in: one) }
        // Assert
        expect.equal(places, ["1/3", "2/3", "3/3", nil], "places with three kept and one plain")
        expect.equal(lone, [nil, nil], "places with one kept and one plain")
    }

    // Value: protects=issue 78: VoiceOver reads a folded row as 説明バナー 2/3、<title> and a Note that arrives as
    //   説明バナー「<title>」（3 件中 3）, without a place where the row shows none, and an empty title as 説明バナー;
    //   fails_when=the label or the announcement drops the title, the place, or reads a place the row does not show;
    //   why_new=the panel had one Note and its title only;
    //   seam=none, a pure function;
    //   no_claim=that VoiceOver speaks it (the acting check holds the voice, W112)
    report.test("U310", "VoiceOver reads a folded row as 説明バナー 2/3 with its title and a Note that arrives with its place") { expect in
        // Arrange
        let rows = NoteRule.rows([kept("a", 1, "Rule::exists の戻り値"), kept("b", 2, "validate"), kept("c", 3, ""), plain("p", 4, "")])
        // Act
        let folded = NoteRule.accessibilityLabel(of: rows[1], in: rows)
        let plainLabel = NoteRule.accessibilityLabel(of: rows[3], in: rows)
        let arrival = NoteRule.arrivalAnnouncement(of: rows[0], in: rows)
        let plainArrival = NoteRule.arrivalAnnouncement(of: rows[3], in: rows)
        // Assert
        expect.equal(folded, "説明バナー 2/3、validate", "the label of the second kept row")
        expect.equal(plainLabel, "説明バナー、説明バナー", "the label of the Note without --keep and without a title")
        expect.equal(arrival, "説明バナー「Rule::exists の戻り値」（3 件中 1）", "the announcement of the first kept Note")
        expect.equal(plainArrival, "説明バナー「説明バナー」", "the announcement of the Note without --keep")
    }

    // Value: protects=issue 78: a sixth kept Note closes the oldest and the bar names it for 4 s;
    //   fails_when=the line drops the title or the time changes unseen;
    //   why_new=nothing was ever closed by dw before;
    //   seam=none, a pure function;
    //   no_claim=that the bar shows it (W112)
    report.test("U314", "the bar says 古い説明バナー「…」を閉じました for 4 s when a sixth kept Note closed the oldest") { expect in
        // Act
        let line = NoteRule.oldestClosedLine(title: "最初の質問")
        // Assert
        expect.equal(line, "古い説明バナー「最初の質問」を閉じました", "the bar's line")
        expect.equal([NoteRule.noticeSeconds, Double(NoteRule.keptLimit)], [4, 5], "seconds on the bar, kept Notes at most")
    }

    // Value: protects=issue 76: the lines dw marked show in their own label (L53-59, L53 for one line), and lines that
    //   could not be read back from the IDE carry 未確認;
    //   fails_when=the label joins the numbers otherwise or hides that nothing was read back;
    //   why_new=the line numbers were a part of the title the agent typed;
    //   seam=none, a pure function;
    //   no_claim=dw's read-back (packages/dw);
    //   detail=the lines `dw note --code` marked: `L53-59`, `L53` for one line, with `未確認` when the IDE did not read
    //   them back (`NoteRule.linesLabel`, `NoteRule.linesText`)
    report.test("U315", "the marked lines show as L53-59 or L53, with 未確認 when the IDE did not read them back") { expect in
        // Act
        let range = NoteRule.linesLabel(from: 53, to: 59)
        let one = NoteRule.linesLabel(from: 53, to: 53)
        let checked = NoteRule.linesText("L53-59", checked: true)
        let unchecked = NoteRule.linesText("L53-59", checked: false)
        // Assert
        expect.equal([range, one, checked, unchecked], ["L53-59", "L53", "L53-59", "L53-59 未確認"],
                     "a range, one line, read back, not read back")
    }
}

/// U311 to U313: the panel's height, a press against a drag, and the frame kept when another row opens.
func notePanelTests(_ report: TestReport) {
    // Value: protects=issue 78: the panel is as high as the open Note plus 32 pt per folded row, under today's cap
    //   (62 % of the usable height, at least 180), and when no side has room it keeps the folded rows and at least
    //   120 pt of the open Note;
    //   fails_when=folded rows are left out of the height that is placed, the cap changes, or the least height
    //   lets the open Note vanish under its folded rows;
    //   why_new=the panel held one header;
    //   seam=none, a pure function;
    //   no_claim=the placing beside the anchor (popupFrame, U50 to U64's rule);
    //   detail=the panel's height: the open Note's page, 4 pt and 32 pt per row, under the cap of 62 % of the usable
    //   height (at least 180)
    report.test("U311", "the Note panel is the open Note plus 32 pt per folded row, under the cap of 62 % of the screen") { expect in
        // Act: a page 200 pt high on a usable height of 1000 with one and with three rows; a long page; a low screen
        let one = NoteRule.panelHeight(content: 200, rows: 1, usableHeight: 1000)
        let three = NoteRule.panelHeight(content: 200, rows: 3, usableHeight: 1000)
        let capped = NoteRule.panelHeight(content: 900, rows: 3, usableHeight: 1000)
        let low = NoteRule.panelHeight(content: 900, rows: 1, usableHeight: 200)
        let least = NoteRule.leastHeight(rows: 3, panelHeight: three)
        let leastShort = NoteRule.leastHeight(rows: 1, panelHeight: 80)
        // Assert
        expect.equal([one, three, capped, low], [236, 300, 620, 180], "heights with 1 and 3 rows, a long page, a low screen")
        expect.equal([least, leastShort], [184, 80], "least height with 3 rows, and of a panel shorter than it")
    }

    // Value: protects=issue 354: beside code the words of an Annotation and a Note stand together, and both can be read
    //   fails_when=the Note opens under the words, which lie in front of it and hide its title; it leaves the lines although
    //   there is room past the words; or words that leave no room keep it off the screen
    //   seam=none, a pure function; no_claim=that the panel is told where the words are (W515)
    report.test("U694", "a Note opens past the words that stand beside its lines, and under the lines when there is no room past them") { expect in
        // Arrange: lines at the left of a screen of 1000 by 800, words at their right
        let lines = CGRect(x: 100, y: 500, width: 200, height: 40), note = CGSize(width: 300, height: 120)
        let words = CGRect(x: 310, y: 490, width: 150, height: 40), wide = CGRect(x: 310, y: 490, width: 400, height: 40)
        func place(_ avoiding: [CGRect]) -> CGRect {
            popupFrame(size: note, anchor: lines, visible: CGRect(x: 0, y: 0, width: 1000, height: 800), sides: [.right, .below, .above, .left],
                       gap: 10, avoiding: avoiding)
        }
        // Act
        let alone = place([]), past = place([words]), under = place([wide])
        let nowhere = place([CGRect(x: 0, y: 0, width: 1000, height: 800)])
        // Assert
        expect.equal(alone, CGRect(x: 310, y: 420, width: 300, height: 120), "without words: right of the lines")
        expect.equal(past, CGRect(x: 470, y: 420, width: 300, height: 120), "past the words")
        expect.equal(under, CGRect(x: 100, y: 370, width: 300, height: 120), "under the lines, as no room is left past the words")
        expect.equal(nowhere, alone, "words everywhere: as without them")
    }

    // Value: protects=issue 78: a press on a header that moves less than 3 pt opens the row on release, and from 3 pt
    //   on the press drags the panel;
    //   fails_when=every press drags (the window server's drag gives no release, so a press could not open a row) or a
    //   small tremor of the hand drags;
    //   why_new=the header was a Grip only;
    //   seam=none, a pure function;
    //   no_claim=the panel's move (W108)
    report.test("U312", "a press on a Note's header that moves under 3 pt opens the row, from 3 pt on it drags the panel") { expect in
        // Act
        let still = NoteRule.startsDrag(dx: 0, dy: 0)
        let tremor = NoteRule.startsDrag(dx: 2, dy: 2)
        let three = NoteRule.startsDrag(dx: 0, dy: -3)
        let diagonal = NoteRule.startsDrag(dx: 2.2, dy: 2.2)
        // Assert
        expect.equal([still, tremor, three, diagonal], [false, false, true, true], "drag for 0, (2, 2), 3 down, (2.2, 2.2)")
    }

    // Value: protects=issue 78: opening another row keeps the panel's top-left corner where it was placed (an old
    //   anchor is a rectangle on a screen that has moved on) and only moves it as far as the screen's edge needs;
    //   fails_when=the panel goes back to an older Note's anchor, grows past the screen's lower edge, or keeps its
    //   lower edge;
    //   why_new=one Note had one anchor;
    //   seam=none, a pure function;
    //   no_claim=the animation of the fold
    report.test("U313", "opening another row keeps the Note panel's top where it is, pushed up only at the screen's edge") { expect in
        // Arrange: a usable area of 1000 × 800 starting at y 0
        let usable = CGRect(x: 0, y: 0, width: 1000, height: 800)
        let panel = CGRect(x: 100, y: 400, width: 460, height: 300)
        let low = CGRect(x: 100, y: 50, width: 460, height: 200)
        // Act
        let taller = NoteRule.reopenedFrame(panel, height: 360, usable: usable)
        let shorter = NoteRule.reopenedFrame(panel, height: 132, usable: usable)
        let atEdge = NoteRule.reopenedFrame(low, height: 400, usable: usable)
        // Assert
        expect.equal(taller, CGRect(x: 100, y: 340, width: 460, height: 360), "a taller Note opened")
        expect.equal(shorter, CGRect(x: 100, y: 568, width: 460, height: 132), "a shorter Note opened")
        expect.equal(atEdge, CGRect(x: 100, y: 0, width: 460, height: 400), "a taller Note near the screen's lower edge")
    }
}

/// U484, U486, U487: the report of a Note in its shown file after a write that failed (issue 177).
func noteShownTests(_ report: TestReport) {
    // Value: protects=issue 177: dw pause reads a Note's fit from its shown file, so the file holds the newest report;
    //   fails_when=a report counts as written before its write succeeded, so after one failed write the file keeps the
    //   old fit and the next tick writes nothing;
    //   seam=NoteShownLog with a writer that fails once, standing in for the file; the tick asks pending(of:) as
    //   NotePanel.refresh does;
    //   no_claim=the panel's measure of the fit (W241) and the file system's reasons for a failed write
    report.test("U484", "a Note whose second report cannot be written reports again at the next tick") { expect in
        // Arrange: the file and a writer that fails once when asked to
        var file: NoteShownReport?
        var writesToRefuse = 0
        func writer(_ report: NoteShownReport) -> () -> Bool {
            {
                if writesToRefuse > 0 {
                    writesToRefuse -= 1
                    return false
                }
                file = report
                return true
            }
        }
        let frame = CGRect(x: 120, y: 160, width: 460, height: 300)
        let fits = NoteShownReport(frame: frame, whole: true)
        let cut = NoteShownReport(frame: frame, whole: false)
        var log = NoteShownLog()
        log.report(fits, of: "n1", fileExists: file != nil, write: writer(fits))

        // Act: a late layout makes the Note too tall and the write of that report fails; then the next tick
        writesToRefuse = 1
        log.report(cut, of: "n1", fileExists: file != nil, write: writer(cut))
        let fileAfterTheFailure = file
        if let again = log.pending(of: "n1") {
            log.report(NoteShownReport(frame: again.frame, whole: false), of: "n1", fileExists: file != nil, write: writer(cut))
        }

        // Assert
        expect.equal(fileAfterTheFailure, fits, "the file right after the write that failed")
        expect.equal(file, cut, "the file after the next tick")
        expect.equal(log.pending(of: "n1") == nil, true, "nothing left to report once the file holds the newest report")
    }

    // Value: protects=issue 177: after a write that failed, a Note that goes back to the report its file holds leaves
    //   nothing to write again;
    //   fails_when=the failed report stays pending though the panel moved on, so the next tick writes a frame or a fit
    //   the panel no longer has (dw note prints that frame);
    //   seam=NoteShownLog with a writer that fails once; the tick asks pending(of:) as NotePanel.refresh does;
    //   no_claim=the panel's measure of the fit (W241)
    report.test("U486", "a Note whose failed report is outdated by the panel going back writes nothing more") { expect in
        // Arrange: the file holds the first report
        var file: NoteShownReport?
        var writes = 0
        var writesToRefuse = 0
        func writer(_ report: NoteShownReport) -> () -> Bool {
            {
                writes += 1
                if writesToRefuse > 0 {
                    writesToRefuse -= 1
                    return false
                }
                file = report
                return true
            }
        }
        let first = NoteShownReport(frame: CGRect(x: 120, y: 160, width: 460, height: 300), whole: true)
        let moved = NoteShownReport(frame: CGRect(x: 120, y: 100, width: 460, height: 360), whole: false)
        var log = NoteShownLog()
        log.report(first, of: "n1", fileExists: file != nil, write: writer(first))

        // Act: a report fails, and the panel goes back to the report the file holds before the next tick
        writesToRefuse = 1
        log.report(moved, of: "n1", fileExists: file != nil, write: writer(moved))
        let wroteAgain = log.report(first, of: "n1", fileExists: file != nil, write: writer(first))
        let pendingAtTheTick = log.pending(of: "n1")

        // Assert
        expect.equal(wroteAgain, false, "a write for the report the file holds")
        expect.equal(pendingAtTheTick == nil, true, "a report left for the next tick")
        expect.equal(file, first, "the file")
        expect.equal(writes, 2, "writes asked for")
    }

    // Value: protects=issue 177: a Note's shown file holds its newest report also after the file went: the report written
    //   last no longer counts once the file is gone, so a rewrite that fails is written again at the next tick;
    //   fails_when=the rule still counts the report as in the file it was written to, so after the file went and the
    //   rewrite failed nothing is pending and dw pause finds no fit;
    //   why_new=U484 and U486 keep the file in place: none has a file that went;
    //   seam=NoteShownLog with a writer that fails once; the tick asks pending(of:) as NotePanel.refresh does;
    //   no_claim=what removes a shown file while its Note stays (dw removes one with its Note)
    report.test("U487", "a Note whose shown file went and whose rewrite fails reports again at the next tick") { expect in
        // Arrange: the report is in its file, and then the file goes
        var file: NoteShownReport?
        var writesToRefuse = 0
        func writer(_ report: NoteShownReport) -> () -> Bool {
            {
                if writesToRefuse > 0 {
                    writesToRefuse -= 1
                    return false
                }
                file = report
                return true
            }
        }
        let fits = NoteShownReport(frame: CGRect(x: 120, y: 160, width: 460, height: 300), whole: true)
        var log = NoteShownLog()
        log.report(fits, of: "n1", fileExists: false, write: writer(fits))
        file = nil

        // Act: the same report, its file gone and its rewrite failing; then the next tick
        writesToRefuse = 1
        let rewrite = log.report(fits, of: "n1", fileExists: file != nil, write: writer(fits))
        let pendingAtTheTick = log.pending(of: "n1")
        if let again = pendingAtTheTick { log.report(again, of: "n1", fileExists: file != nil, write: writer(again)) }

        // Assert
        expect.equal(rewrite, true, "a write asked for the file that went")
        expect.equal(pendingAtTheTick, fits, "the report left for the next tick")
        expect.equal(file, fits, "the file after the next tick")
        expect.equal(log.pending(of: "n1") == nil, true, "nothing left once the file holds the report")
    }
}

/// U316, U317: the rectangle of a selection read from its colour, where the IDE answers nothing.
func selectionBandTests(_ report: TestReport) {
    /// A capture of `width` × `height` px in the editor's background, with rows `rows` painted in the
    /// selection's blue from `left` to `right` px, and the minimap's band further right.
    func capture(width: Int, height: Int, rows: ClosedRange<Int>, left: Int, right: Int,
                 minimap: (rows: ClosedRange<Int>, right: Int)? = nil) -> (Int, Int) -> (Int, Int, Int) {
        { x, y in
            let blue = (33, 60, 87)
            if rows.contains(y), x >= left, x <= right { return blue }
            if let minimap, minimap.rows.contains(y), x > right, x <= minimap.right { return blue }
            return (30, 31, 34)
        }
    }

    // Value: protects=issue 76: where the IDE answers nothing, the rectangle comes from the rows painted in the
    //   selection's blue: window pixels divided by the capture's scale plus the window's origin; the minimap's band
    //   to the right of the editor does not widen it;
    //   fails_when=the scale or the origin is left out, a row of the minimap sets the right edge, or the IDE's dark
    //   background counts as selection;
    //   why_new=each walkthrough read the band with a script of its own;
    //   seam=none, a pure function (dw hands it a capture through StatusHUD --selection-band);
    //   no_claim=the colours of another theme than the one measured on 2026-12-14;
    //   detail=where the IDE answers nothing, a selection's rectangle comes from the rows painted in its blue (blue 60
    //   to 150, above red by 40 and green by 15, runs over 300 px), window pixels divided by the capture's scale plus
    //   the window's origin, and the minimap's band does not widen it (`SelectionBandRule.rectangle`)
    report.test("U316", "a selection the IDE does not read back is found by its blue band, in screen points") { expect in
        // Arrange: a 2000 × 1200 px capture of a window 1000 pt wide at (50, 30); the band on rows 400 to 520, 200 to
        // 1600 px, and the minimap's part of it on rows 400 to 430 up to 1900 px
        let pixel = capture(width: 2000, height: 1200, rows: 400...520, left: 200, right: 1600, minimap: (400...430, 1900))
        // Act
        let rect = SelectionBandRule.rectangle(width: 2000, height: 1200, pixel: pixel, windowOrigin: CGPoint(x: 50, y: 30), windowWidth: 1000)
        // Assert
        expect.equal(rect, CGRect(x: 150, y: 230, width: 700, height: 61), "the band in points, top-left origin")
    }

    // Value: protects=issue 76: no rectangle when nothing is selected or only narrow runs are blue (a token, an inlay
    //   hint), and the dark grey of the minimap's text is no selection;
    //   fails_when=a word painted blue or a grey row gives a rectangle and the Note is placed beside nothing;
    //   why_new=as U316;
    //   seam=none, a pure function;
    //   no_claim=as U316
    report.test("U317", "no selection band is found where only narrow runs are blue or the rows are grey") { expect in
        // Arrange: 100 px of blue (50 pt on a 2× capture), and a row of the minimap's grey across the window
        let narrow = capture(width: 2000, height: 1200, rows: 400...520, left: 200, right: 300)
        let grey: (Int, Int) -> (Int, Int, Int) = { _, y in (400...520).contains(y) ? (100, 117, 134) : (30, 31, 34) }
        // Act
        let fromNarrow = SelectionBandRule.rectangle(width: 2000, height: 1200, pixel: narrow, windowOrigin: .zero, windowWidth: 1000)
        let fromGrey = SelectionBandRule.rectangle(width: 2000, height: 1200, pixel: grey, windowOrigin: .zero, windowWidth: 1000)
        // Assert
        expect.equal([fromNarrow, fromGrey], [nil, nil], "rectangles from a narrow run and from grey rows")
    }
}
