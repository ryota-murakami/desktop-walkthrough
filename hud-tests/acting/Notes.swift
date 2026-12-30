// The acting check's Note panel (issue 78): two kept Notes on the HUD at once, the second open and the
// first folded to its header in one panel (W106); a press on a folded header opens that Note in its
// place and leaves the panel where it is (W107); a press that moves under 3 pt opens, one of 3 pt drags
// (W108); × closes that Note alone and the newest left opens (W109), and so does 理解した (W110); a Note
// without --keep is replaced under the kept ones (W111); what VoiceOver hears and the bar's line after a
// sixth kept Note (W112); the frame the HUD reports for a Note is where the panel rests (W129, issue 80).
// The pages are the check's own: each reports its height to the HUD as dw's note page does
// (`{type: "size"}`). With HUD_ACTING_NOTE_CAPTURES set to a folder, it also captures the
// panel there (one Note, three with the second open, a long title with lines), in Dark Mode.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    // MARK: the Note panel

    /// A Note page of the check's own: `height` px of text that reports its height, as dw's page does.
    private func notePage(id: String, height: Int) -> String {
        """
        <!doctype html><meta charset="utf-8"><body style="margin:0;background:#222"><div style="height:\(height)px"></div>
        <script>window.webkit.messageHandlers.dw.postMessage({type: 'size', id: '\(id)', height: \(height)});</script>
        """
    }

    /// Write a kept Note as `dw note --keep` writes it: its page first, its file last.
    func keepNote(_ id: String, seq: Int, title: String, height: Int = 100, anchor: [Double]? = [200, 200, 300, 40],
                          closed: String? = nil, page: String? = nil) {
        try? FileManager.default.createDirectory(atPath: noteKeptDir, withIntermediateDirectories: true)
        try? (page ?? notePage(id: id, height: height)).write(toFile: "\(noteKeptDir)/\(id).html", atomically: true, encoding: .utf8)
        var object: [String: Any] = ["id": id, "title": title, "width": 460, "seq": seq, "anchor": anchor.map { $0 as Any } ?? NSNull()]
        if let closed { object["closed"] = closed }
        if let data = try? JSONSerialization.data(withJSONObject: object) {
            try? data.write(to: URL(fileURLWithPath: "\(noteKeptDir)/\(id).json"), options: .atomic)
        }
    }

    /// Write the Note without `--keep` as `dw note` writes it.
    private func plainNote(_ id: String, seq: Int, title: String, height: Int = 90) {
        try? notePage(id: id, height: height).write(toFile: notePagePath, atomically: true, encoding: .utf8)
        try? "{\"id\": \"\(id)\", \"title\": \"\(title)\", \"width\": 460, \"seq\": \(seq), \"anchor\": [200, 200, 300, 40]}"
            .write(toFile: notePath, atomically: true, encoding: .utf8)
    }

    /// The panel with Note `id` open and its page measured, the panel on screen.
    @discardableResult
    private func noteOpen(_ id: String, rows: Int) -> Bool {
        reach(within: 10) {
            let notePanel = self.hud.notePanel
            return notePanel.openID == id && notePanel.rows.count == rows && notePanel.panel.isVisible && notePanel.headers[id]?.isOpen == true
                && notePanel.isOpenAndPlaced
        }
    }

    /// Every Note gone: the files removed as dw note --clear removes them, and the panel hidden.
    func clearNotes() {
        try? FileManager.default.removeItem(atPath: noteKeptDir)
        try? FileManager.default.removeItem(atPath: notePath)
        reach(within: 5) { !self.hud.notePanel.panel.isVisible && self.hud.notePanel.rows.isEmpty }
    }

    /// A press on a header with the pointer held at `start`, moved to `end`, and let go there.
    private func press(_ header: NoteHeader, from start: NSPoint, to end: NSPoint) {
        let event = NSEvent.mouseEvent(with: .leftMouseDown, location: .zero, modifierFlags: [], timestamp: 0,
                                       windowNumber: hud.notePanel.panel.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
        NoteHeader.pointer = { start }
        header.mouseDown(with: event)
        NoteHeader.pointer = { end }
        header.mouseDragged(with: event)
        header.mouseUp(with: event)
        NoteHeader.pointer = { NSEvent.mouseLocation }
    }

    /// W106 to W112: kept Notes in one panel, the fold, a press against a drag, closing one, the Note
    /// without --keep under kept ones, and what VoiceOver and the bar say. W117: the Stepper of a Note of a run.
    /// W118: a closed Note is not on screen for dw.
    /// W129: the frame reported for a Note is the frame the panel rests at.
    func phaseNotes() {
        defer { clearNotes() }
        let notePanel = hud.notePanel

        // Value: protects=issue 78: after two dw note --keep both Notes are on the HUD, in one panel: the second open
        //   (its header and its page), the first folded to its 32 pt header above it, the panel as high as the open
        //   Note plus the folded header; and the HUD reports the second's frame in its own file;
        //   fails_when=the second Note replaces the first (one Note at a time, as before), each Note gets a panel of its
        //   own, or the rows come in another order;
        //   why_new=one Note at a time was the design;
        //   seam=kept/<id>.json and kept/<id>.html written as dw note --keep writes them, pages of the check's own;
        //   no_claim=the look of the rows (the captures);
        //   detail=after two `dw note --keep` both Notes are in one panel: the second open, the first folded to its
        //   header above it, the panel as high as the open page, 4 pt and two headers, and `kept/<id>-shown.json`
        //   written
        report.test("W106", "after two dw note --keep both Notes are in one panel, the second open and the first folded above it") { expect in
            // Arrange
            keepNote("k1", seq: 1, title: "最初の質問", height: 100)
            let first = noteOpen("k1", rows: 1)
            // Act
            keepNote("k2", seq: 2, title: "次の質問", height: 120)
            let second = noteOpen("k2", rows: 2)
            spin(0.3)
            // Assert
            expect.equal([first, second], [true, true], "the first Note shown, then the second open")
            expect.equal(notePanel.rows.map(\.id), ["k1", "k2"], "the rows from top to bottom")
            expect.equal([notePanel.headers["k1"]?.isOpen, notePanel.headers["k2"]?.isOpen], [false, true], "open: the first, the second")
            expect.equal([notePanel.headers["k1"]?.frame.minY, notePanel.headers["k2"]?.frame.minY], [0, 32], "the headers' tops in the panel")
            expect.equal(notePanel.panel.frame.height, 188, "the panel's height: 120 of the second's page, 4, and two headers of 32")
            let shown = (try? String(contentsOfFile: "\(noteKeptDir)/k2-shown.json", encoding: .utf8)) ?? ""
            expect.isTrue(shown.contains("\"k2\""), found: "kept/k2-shown.json: \(shown)", expected: "the second Note's frame, with its id")
        }

        // Value: protects=issue 78: a press on the folded header opens the first Note in its own place and folds the
        //   second, the rows keep their order, and the panel's top-left corner stays where the arrival put it;
        //   fails_when=the press drags the panel, reorders the rows, or places the panel beside the first Note's old anchor;
        //   why_new=there was nothing to unfold;
        //   seam=the header's own mouseDown and mouseUp, with the pointer held still (NoteHeader.pointer);
        //   no_claim=the window server's delivery of a real click (no real pointer here)
        report.test("W107", "a press on a folded header opens that Note in its place and the panel keeps its top") { expect in
            // Arrange
            let before = notePanel.panel.frame
            let pointer = NSPoint(x: before.minX + 100, y: before.maxY - 16)
            // Act
            if let header = notePanel.headers["k1"] { press(header, from: pointer, to: pointer) }
            let opened = noteOpen("k1", rows: 2)
            let after = notePanel.panel.frame
            // Assert
            expect.equal(opened, true, "the first Note open")
            expect.equal(notePanel.rows.map(\.id), ["k1", "k2"], "the rows from top to bottom")
            expect.equal([after.minX, after.maxY], [before.minX, before.maxY], "the panel's left and top edges")
            expect.equal([after.height, notePanel.headers["k2"]?.frame.minY ?? -1], [168, 32 + 168 - 64 - 2], "the panel's height, the second header's top")

            // Deliver the two completions separately without relying on AppKit timing.
            let finishFirst = notePanel.beginFold()
            let finishSecond = notePanel.beginFold()
            finishFirst()
            expect.equal(notePanel.isOpenAndPlaced, false, "one fold still in flight")
            finishSecond()
            expect.equal(notePanel.isOpenAndPlaced, true, "both folds finished")

            // Repeat with the actual cached rows.
            notePanel.open("k2")
            notePanel.open("k1")
            expect.equal(noteOpen("k1", rows: 2), true, "the last header pressed owns the open page")
            expect.equal(notePanel.panel.frame, after, "the panel after both folds finish")
        }

        // Value: protects=issue 78: a press on a header that moves under 3 pt opens the row on release, and one that
        //   moves 3 pt drags the panel and opens nothing;
        //   fails_when=every press drags (the drag of the window server sends no release, so no row could open) or a
        //   drag of 3 pt opens the row;
        //   why_new=the header was a Grip only;
        //   seam=the header's own mouseDown, mouseDragged and mouseUp with the pointer held (NoteHeader.pointer);
        //   no_claim=a drag by the real pointer;
        //   detail=A trace in the VM showed the 3 pt move at release, then the unfinished fold moved the panel back
        //   (issue 110)
        report.test("W108", "a press that moves under 3 pt opens the row, and one that moves 3 pt drags the panel instead") { expect in
            // Arrange
            let start = NSPoint(x: notePanel.panel.frame.minX + 100, y: notePanel.panel.frame.minY + 16)
            // Act: 2 pt on the second's header, then 3 pt on the first's
            if let header = notePanel.headers["k2"] { press(header, from: start, to: NSPoint(x: start.x + 2, y: start.y)) }
            let opened = noteOpen("k2", rows: 2)
            let before = notePanel.panel.frame
            let top = NSPoint(x: before.minX + 100, y: before.maxY - 16)
            if let header = notePanel.headers["k1"] { press(header, from: top, to: NSPoint(x: top.x, y: top.y - 3)) }
            spin(0.3)
            // Assert
            expect.equal(opened, true, "the second Note open after a press that moved 2 pt")
            expect.equal(notePanel.openID, "k2", "the open Note after a press that moved 3 pt")
            expect.equal([notePanel.panel.frame.minX, notePanel.panel.frame.maxY], [before.minX, before.maxY - 3], "the panel's left and top edges after the 3 pt drag")
        }

        // Value: protects=issue 78: × on the open Note closes that Note alone: its three files go, the newest Note left
        //   opens and the older one stays folded;
        //   fails_when=× hides the whole panel (every kept Note goes from the screen), leaves the files (the Note comes
        //   back at the next read), or opens the first row;
        //   why_new=× closed the one Note there was;
        //   seam=the header's own × button (performClick);
        //   no_claim=dw's own files (packages/dw)
        report.test("W109", "× on the open Note closes it alone, its files go, and the newest Note left opens") { expect in
            // Arrange: a third Note, open
            keepNote("k3", seq: 3, title: "三つ目", height: 80)
            let third = noteOpen("k3", rows: 3)
            // Act
            notePanel.headers["k3"]?.closeButton.performClick(nil)
            let reopened = noteOpen("k2", rows: 2)
            // Assert
            expect.equal([third, reopened], [true, true], "the third Note open, then the second")
            expect.equal(notePanel.rows.map(\.id), ["k1", "k2"], "the rows left")
            expect.equal(["json", "html", "shown"].map { exists("\(noteKeptDir)/k3\($0 == "shown" ? "-shown.json" : ".\($0)")") }, [false, false, false],
                         "the third Note's files")
        }

        // Value: protects=issue 78: 理解した on the open Note closes that Note alone, once its light has played, and the
        //   newest Note left opens;
        //   fails_when=the understood Note fades the whole panel out, or the close goes by whatever is open by then;
        //   why_new=理解した put the one Note away;
        //   seam=the page posts {type: "understood"} as dw's page does, through the HUD's own handler (Reading.swift);
        //   no_claim=the sound and the effect
        report.test("W110", "理解した on the open Note closes it alone and the newest Note left opens") { expect in
            // Arrange: the reading marks on, which 理解した needs
            settings.set("reading.marks", 1)
            // Act
            notePanel.evaluate("window.webkit.messageHandlers.dw.postMessage({type: 'understood', id: 'k2'})")
            let closed = reach(within: 5) { notePanel.rows.map(\.id) == ["k1"] }
            let opened = noteOpen("k1", rows: 1)
            // Assert
            expect.equal([closed, opened], [true, true], "the second Note closed, the first open")
            expect.equal(exists("\(noteKeptDir)/k2.json"), false, "the second Note's file")
        }

        // Value: protects=issue 78: a Note without --keep is the last row under the kept Notes, and the next one replaces
        //   it while the kept Note stays;
        //   fails_when=the Note without --keep removes the kept rows, stands above them, or two of them stay;
        //   why_new=one Note at a time;
        //   seam=note.json written as dw note writes it;
        //   no_claim=dw removing note.json (packages/dw)
        report.test("W111", "a Note without --keep is the last row under kept Notes, and the next one replaces only it") { expect in
            // Act
            plainNote("p1", seq: 4, title: "説明 1")
            let first = noteOpen("p1", rows: 2)
            let firstRows = notePanel.rows.map(\.id)
            plainNote("p2", seq: 5, title: "説明 2")
            let second = noteOpen("p2", rows: 2)
            // Assert
            expect.equal([first, second], [true, true], "the first and the second Note without --keep open")
            expect.equal([firstRows, notePanel.rows.map(\.id)], [["k1", "p1"], ["k1", "p2"]], "the rows after each")
            expect.equal(notePanel.headers["p2"]?.placeLabel.stringValue, "", "the place of the Note without --keep")
        }

        // Value: protects=issue 78: VoiceOver hears a Note that arrives (Note「…」（2 件中 2）), a folded row is a button
        //   named Note 1/2、<title> that is not expanded, and after a sixth kept Note the bar says 古い Note「…」を閉じました
        //   for 4 s, then the narration again;
        //   fails_when=the arrival is silent, the row reads as text, or the bar's line stays or never shows;
        //   why_new=one Note had nothing to announce;
        //   seam=the check holds the HUD's voice and clock; the new Note's file names the closed one as dw writes it;
        //   no_claim=VoiceOver itself
        report.test("W112", "VoiceOver hears an arriving Note, a folded row is a button, and the bar names the oldest Note a sixth one closed") { expect in
            // Arrange
            spoken.removeAll()
            let raw = (try? String(contentsOfFile: statusPath, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            // Act
            keepNote("k6", seq: 6, title: "六つ目", height: 90, closed: "最初の質問")
            let opened = noteOpen("k6", rows: 3)
            let line = reach(within: 3) { self.hud.sentenceLabel.stringValue == "古い Note「最初の質問」を閉じました" }
            clock.now += 4.1
            let back = reach(within: 3) { self.hud.sentenceLabel.stringValue == raw }
            let folded = notePanel.headers["k1"]
            // Assert
            expect.equal([opened, line, back], [true, true, true], "the Note open, the bar's line shown, the narration back after 4 s")
            expect.equal(spoken.contains("Note「六つ目」（2 件中 2）"), true, "the arrival in what VoiceOver heard: \(spoken)")
            expect.equal([folded?.accessibilityRole()?.rawValue, folded?.accessibilityLabel(), folded?.isAccessibilityExpanded().description],
                         ["AXButton", "Note 1/2、最初の質問", "false"], "the folded row for VoiceOver")
        }

        // Value: protects=issue 81: in the HUD's own web view, a Note of a run draws its Stepper above its text and the
        //   panel is as tall as the page with it; a press on an earlier step shows that step's text with the line that
        //   names it, 理解した is not offered meanwhile and a press on it closes nothing; the way back shows the current
        //   step again, and 理解した then closes the Note;
        //   fails_when=the page's script does not run in the web view (its policy, a syntax the web view lacks), the
        //   panel cuts the Stepper off, or 理解した pressed while step 1 shows closes the Note of step 3;
        //   why_new=a Note showed its text alone;
        //   seam=explainer/note.html itself with the data dw note --step writes (three steps explained of five), loaded
        //   from note.html as the HUD loads it; presses are clicks made in the page; no library (the text shows as written);
        //   no_claim=dw writing that data (packages/dw), the rows' look (the screenshots), and a real pointer;
        //   detail=the page's rules (which rows, the fold, the names as text) are held by
        //   `packages/codepreview/src/note.spec.ts` in jsdom, `dw`'s side (the run in `explain/steps/`, its limits, `dw
        //   wait-user --next --step`, `dw debug show`) by the tests of `packages/dw`
        report.test("W117", "a Note of a run draws its Stepper, shows an earlier step at a press, and offers 理解した for the current step only") { expect in
            // Arrange: the reading marks on, which 理解した needs; the page as dw note --step writes it
            clearNotes()
            settings.set("reading.marks", 1)
            func row(_ n: Int, _ name: String, _ state: String, _ place: String = "") -> [String: Any] {
                var object: [String: Any] = ["n": n, "name": name, "place": place, "checked": true, "state": state]
                if state != "planned" { object["markdown"] = "\(name) の説明" }
                return object
            }
            let run: [String: Any] = ["current": 3, "view": 3, "selection": NSNull(), "total": 5, "rows": [
                row(1, "OrderController::store", "explained", "OrderController.php:42-58"),
                row(2, "StoreOrderRequest::rules", "explained", "StoreOrderRequest.php:21-34"),
                row(3, "Rule::exists", "current", "StoreOrderRequest.php:27"),
                row(4, "OrderService::create", "planned"), row(5, "OrderRepository::save", "planned"),
            ]]
            let data = (try? JSONSerialization.data(withJSONObject: ["id": "s3", "markdown": "Rule::exists の説明", "steps": run]))
                .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            let template = (try? String(contentsOfFile: "explainer/note.html", encoding: .utf8)) ?? ""
            try? template.replacingOccurrences(of: "<!--DW_DATA-->", with: data.replacingOccurrences(of: "<", with: "\\u003c"))
                .write(toFile: notePagePath, atomically: true, encoding: .utf8)
            try? "{\"id\": \"s3\", \"title\": \"Rule::exists\", \"width\": 460, \"seq\": 9, \"anchor\": [200, 200, 300, 40]}"
                .write(toFile: notePath, atomically: true, encoding: .utf8)
            let opened = noteOpen("s3", rows: 1)
            /// What a script says of the page, as text ("" when it gave nothing within 3 s).
            func read(_ script: String) -> String {
                var answer: String?
                notePanel.evaluate(script) { value in answer = (value as? String) ?? (value as? NSNumber)?.stringValue ?? "" }
                _ = reach(within: 3) { answer != nil }
                return answer ?? ""
            }
            let shown = "document.getElementById('content').textContent.trim() + '|' + (document.getElementById('viewing').hidden ? '' : document.getElementById('viewing-text').textContent) + '|' + document.getElementById('understood').hidden"
            // Act
            let rows = read("Array.from(document.querySelectorAll('#stepper-rows .step'), r => r.dataset.step + ':' + r.className.replace('step ', '')).join(' ')")
            let pageHeight = Double(read("String(Math.ceil(document.body.getBoundingClientRect().height))")) ?? 0
            let stepperHeight = Double(read("String(Math.ceil(document.getElementById('stepper').getBoundingClientRect().height))")) ?? 0
            let fits = reach(within: 3) { abs(Double(notePanel.openPageFrame.height) - pageHeight) <= 2 }
            notePanel.evaluate("document.querySelector('#stepper-rows [data-step=\"1\"]').click()")
            let earlier = read(shown)
            notePanel.evaluate("document.querySelector('#understood button').click()")
            spin(1.5)
            let keptOpen = notePanel.rows.map(\.id)
            notePanel.evaluate("document.getElementById('viewing-back').click()")
            let back = read(shown)
            notePanel.evaluate("document.querySelector('#understood button').click()")
            let closed = reach(within: 5) { notePanel.rows.isEmpty }
            // Assert
            expect.equal(opened, true, "the Note of the step open in the panel")
            expect.equal(rows, "1:explained 2:explained 3:current 4:planned 5:planned", "the Stepper's rows in the web view")
            expect.equal(stepperHeight >= 120, true, "the Stepper's height: \(stepperHeight) pt for a count line and five rows of 24 pt")
            expect.equal(fits, true, "the page in the panel as tall as the page says (\(pageHeight) pt), got \(notePanel.openPageFrame.height)")
            expect.equal(earlier, "OrderController::store の説明|ステップ 1 を表示中|true", "the text, the line and 理解した hidden after a press on step 1")
            expect.equal(keptOpen, ["s3"], "the Notes after 理解した was pressed while step 1 shows")
            expect.equal(back, "Rule::exists の説明||false", "the text, no line and 理解した shown after the way back")
            expect.equal(closed, true, "the Note closed by 理解した on the current step")
        }

        // Value: protects=the Note without --keep that the user closed with × is not on screen for dw either: its
        //   note-shown.json goes, so dw wait-user --next --step asks for no reading of a closed Note (issue 81); the
        //   Note's own file stays (dw removes it with the next Note);
        //   fails_when=× leaves note-shown.json, and the Next dialog of a step opens for a Note nobody can see;
        //   why_new=dw did not ask whether the Note was still on screen;
        //   seam=note.json written as dw note writes it, × pressed through the panel's own close;
        //   no_claim=dw reading the file (packages/dw)
        report.test("W118", "× on the Note without --keep takes its note-shown.json away, and leaves the Note's own file") { expect in
            // Arrange
            clearNotes()
            plainNote("p9", seq: 9, title: "手順のメモ")
            let opened = noteOpen("p9", rows: 1)
            let shown = reach(within: 5) { exists(noteShownPath) }
            // Act
            notePanel.close("p9")
            let gone = reach(within: 3) { !exists(noteShownPath) }
            spin(0.6)
            // Assert
            expect.equal([opened, shown], [true, true], "the Note open, and its frame on file")
            expect.equal(gone, true, "note-shown.json gone after ×")
            expect.equal(exists(noteShownPath), false, "note-shown.json still gone 0.6 s later")
            expect.equal(exists(notePath), true, "the Note's own file")
        }

        // Value: protects=issue 80: dw pause can tell whether the Note fits without scrolling;
        //   fails_when=a clipped Note says whole or a short Note says cut;
        //   seam=the actual Note panel and receipt; no_claim=horizontal scrolling or folded steps;
        //   detail=a short Note reports `whole: true` and one taller than its visible page reports `whole: false`, with
        //   the open Note’s id
        report.test("W241", "the Note reports whether all its text fits vertically") { expect in
            // Arrange
            clearNotes()
            defer { clearNotes() }

            // Act and assert on each fresh Note, matching the specific receipt.
            for (id, height, fits) in [("short", 80, true), ("long", 4000, false)] {
                plainNote(id, seq: height, title: id, height: height)
                expect.equal(noteOpen(id, rows: 1), true, "open \(id)")
                let reported = reach(within: 3) {
                    guard let data = FileManager.default.contents(atPath: noteShownPath),
                          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          object["id"] as? String == id else { return false }
                    return object["whole"] as? Bool == fits
                }
                expect.equal(reported, true, "whole is \(fits) for \(id)")
            }
        }

        // Value: protects=issue 80: the frame dw note prints is the one the Note rests at, so the agent points at the
        //   Note without a screenshot: the first frame note-shown.json holds for a Note equals the panel's frame one
        //   second later, for a Note that opens the panel and for a longer one that takes its place. The pages are
        //   dw's own (explainer/note.html with a text that wraps), so the page is measured as a real Note is: before
        //   the panel shows, and again once it is on screen;
        //   fails_when=the HUD reports a frame before the panel was placed for this Note, or one whose height the
        //   measure on screen then changes, and dw note prints a rectangle the Note has left;
        //   why_new=dw note returns with the report now (it looks every 0.05 s, not every 0.25 s): a frame that only
        //   settled within the old quarter of a second would be read too early;
        //   seam=note.html filled as dw note fills it and note.json written as dw note writes it (note-shown.json
        //   removed first); the file read at the first look that names the Note, as dw note reads it;
        //   no_claim=dw printing what the file says (packages/dw), a page with the libraries in explain/vendor
        //   (a picture that loads late is not here), and a Note the user drags meanwhile
        report.test("W129", "the frame the HUD reports for a Note is where the Note panel rests one second later") { expect in
            // The frame note-shown.json holds for Note `id`, floored as dw note prints it; nil while it names another
            func reported(_ id: String) -> [Double]? {
                guard let data = FileManager.default.contents(atPath: noteShownPath),
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      object["id"] as? String == id, let frame = object["frame"] as? [NSNumber] else { return nil }
                return frame.map { $0.doubleValue.rounded(.down) }
            }
            // The panel's frame now, floored the same way
            func rests() -> [Double] {
                let frame = self.hud.notePanel.panel.frame
                return [frame.minX, frame.minY, frame.width, frame.height].map { Double($0).rounded(.down) }
            }
            // A Note without --keep as dw note writes it: note-shown.json goes, the real page with its text, the file last
            func realNote(_ id: String, seq: Int, title: String, markdown: String) {
                guard let template = try? String(contentsOfFile: "explainer/note.html", encoding: .utf8),
                      let data = try? JSONSerialization.data(withJSONObject: ["id": id, "markdown": markdown]),
                      let json = String(data: data, encoding: .utf8) else { return }
                try? FileManager.default.removeItem(atPath: noteShownPath)
                try? template.replacingOccurrences(of: "<!--DW_DATA-->", with: json.replacingOccurrences(of: "<", with: "\\u003c"))
                    .write(toFile: notePagePath, atomically: true, encoding: .utf8)
                try? "{\"id\": \"\(id)\", \"title\": \"\(title)\", \"width\": 460, \"seq\": \(seq), \"anchor\": [200, 200, 300, 40]}"
                    .write(toFile: notePath, atomically: true, encoding: .utf8)
            }
            let paragraph = "`Rule::exists(...)` は、条件を満たすレコードがあれば true を返します。この行は 460 pt の幅で何度も折り返すだけの長さがあり、メモの高さは折り返しの数で決まります。"
            // Arrange
            clearNotes()
            // Act: a Note that opens the panel
            var first: [Double]?
            realNote("f1", seq: 20, title: "最初のメモ", markdown: paragraph)
            reach(within: 5) { first = reported("f1"); return first != nil }
            spin(1.0)
            let firstRests = rests()
            // Act: a longer Note takes its place
            var second: [Double]?
            realNote("f2", seq: 21, title: "次のメモ", markdown: Array(repeating: paragraph, count: 4).joined(separator: "\n\n"))
            reach(within: 5) { second = reported("f2"); return second != nil }
            spin(1.0)
            let secondRests = rests()
            // Assert
            expect.equal(first ?? [], firstRests, "the frame reported for the Note that opened the panel, and the panel's frame 1 s later")
            expect.equal(second ?? [], secondRests, "the frame reported for the Note that took its place, and the panel's frame 1 s later")
            expect.isTrue((secondRests.last ?? 0) > (firstRests.last ?? 0) + 40, found: "heights \(firstRests.last ?? 0) and \(secondRests.last ?? 0)",
                          expected: "a panel that is higher for four paragraphs than for one")
        }

        noteStartup()
        captureNotes()
    }

    /// Exercise the Note's hidden page, immediate first command and first frame with an image.
    func noteStartup() {
        // Value: protects=issue 83: the warmup never opens a Note or reports it to dw;
        //   fails_when=the HUD skips the hidden navigation or writes a fake frame; no_claim=network access
        report.test("W218", "the HUD loads the Note page once while the panel stays hidden") { expect in
            let folder = noteLaunchFolder("hidden-note")
            let result = firstLaunch(in: folder, then: "hidden-note")
            let log = (try? String(contentsOfFile: "\(folder)/hud.log", encoding: .utf8)) ?? ""
            expect.equal(log.components(separatedBy: "note page loaded").count - 1, 1, "one hidden page load")
            expect.equal(result != nil, true, "no visible panel or frame for the hidden page")
        }

        // Value: protects=issue 83: a real Note can replace the hidden navigation immediately;
        //   fails_when=dw note times out or prints the wrong frame; no_claim=vendor download time
        report.test("W219", "dw note returns the first frame immediately after each of five HUD launches") { expect in
            for index in 1...5 {
                let folder = noteLaunchFolder("first-note-\(index)")
                let result = firstLaunch(in: folder, then: "dw note")
                expect.equal(result != nil, true, "first dw note at launch \(index) printed the visible panel's frame")
            }
        }

        // Value: protects=issue 83: an image with no declared dimensions changes the first layout;
        //   fails_when=the HUD reports the empty image's height to dw; no_claim=an image delayed past the deadline
        report.test("W220", "the first frame reported for a Note includes its image") { expect in
            // Arrange: an image without a size gets its pixels after the first layout.
            clearNotes()
            defer { clearNotes() }
            guard let template = try? String(contentsOfFile: "explainer/note.html", encoding: .utf8) else {
                expect.equal(false, true, "the Note template is readable")
                return
            }
            let image = """
            <img id="delayed">
            <script>
              const image = document.getElementById('delayed');
              Object.defineProperty(image, 'complete', { configurable: true, value: false });
              setTimeout(() => {
                delete image.complete;
                image.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="180"><rect width="100" height="180" fill="green"/></svg>');
              }, 120);
            </script>
            """
            let page = template.replacingOccurrences(of: "<!--DW_DATA-->", with: #"{"id":"picture","markdown":"A Note with an image"}"#)
                .replacingOccurrences(of: "<script id=\"dw-data\"", with: image + "<script id=\"dw-data\"")
            try? FileManager.default.createDirectory(atPath: explainDir, withIntermediateDirectories: true)
            try? FileManager.default.removeItem(atPath: noteShownPath)
            try? page.write(toFile: notePagePath, atomically: true, encoding: .utf8)
            // Act
            try? #"{"id":"picture","title":"Note","width":460,"seq":22}"#.write(toFile: notePath, atomically: true, encoding: .utf8)
            let first = reach(within: 5) { exists(noteShownPath) }
            let data = FileManager.default.contents(atPath: noteShownPath) ?? Data()
            let shown = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            spin(1)
            // Assert
            let panel = hud.notePanel.panel.frame
            expect.equal(first, true, "a report within 5 s")
            expect.equal(shown?["id"] as? String, "picture", "the image Note")
            expect.equal(shown?["frame"] as? [Double], [panel.minX, panel.minY, panel.width, panel.height], "the panel's frame 1 s later")
            expect.isTrue(panel.height > 180, found: "\(panel.height)", expected: "the image and the header")
        }
    }

    /// Prepare the empty Note page that dw stages beside the vendor files for a new HUD.
    private func noteLaunchFolder(_ name: String) -> String {
        let folder = firstLaunchFolder(name, appliedBefore: true, frames: [:])
        try? FileManager.default.createDirectory(atPath: "\(folder)/explain", withIntermediateDirectories: true)
        let page = try? String(contentsOfFile: "explainer/note.html", encoding: .utf8)
        try? page?.replacingOccurrences(of: "<!--DW_DATA-->", with: #"{"id":"","markdown":""}"#)
            .write(toFile: "\(folder)/explain/note-preload.html", atomically: true, encoding: .utf8)
        return folder
    }

    /// With HUD_ACTING_NOTE_CAPTURES set, capture the panel: one Note, three with the second open, and a
    /// long title with lines, in Dark Mode (the HUD draws in Dark Aqua alone). Pages from
    /// explainer/note.html, with the libraries of HUD_ACTING_NOTE_VENDOR when it names a folder of them.
    private func captureNotes() {
        guard let folder = ProcessInfo.processInfo.environment["HUD_ACTING_NOTE_CAPTURES"], !folder.isEmpty,
              let template = try? String(contentsOfFile: "explainer/note.html", encoding: .utf8) else { return }
        clearNotes()
        try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        if let vendor = ProcessInfo.processInfo.environment["HUD_ACTING_NOTE_VENDOR"],
           let names = try? FileManager.default.contentsOfDirectory(atPath: vendor) {
            try? FileManager.default.createDirectory(atPath: "\(explainDir)/vendor", withIntermediateDirectories: true)
            for name in names { try? FileManager.default.copyItem(atPath: "\(vendor)/\(name)", toPath: "\(explainDir)/vendor/\(name)") }
        }
        func page(_ id: String, _ markdown: String) -> String {
            let data = (try? JSONSerialization.data(withJSONObject: ["id": id, "markdown": markdown])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            return template.replacingOccurrences(of: "<!--DW_DATA-->", with: data.replacingOccurrences(of: "<", with: "\\u003c"))
                .replacingOccurrences(of: "<meta charset=\"utf-8\">", with: "<meta charset=\"utf-8\">\n<base href=\"../\">")
        }
        let body = "`Rule::exists(...)` は、条件を満たすレコードがあれば **true** を返します。\n\n- `validate()` が結果を真偽値にします\n- 無ければ `false`\n\n```php\n$exists = Rule::exists('users', 'id');\n```"
        func shoot(_ name: String) {
            spin(0.8)
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
            task.arguments = ["-x", "-l", "\(hud.notePanel.panel.windowNumber)", "\(folder)/\(name).png"]
            try? task.run()
            task.waitUntilExit()
        }
        keepNote("c1", seq: 1, title: "質問の答え：Rule::exists の戻り値", page: page("c1", body))
        noteOpen("c1", rows: 1)
        shoot("note-one")
        keepNote("c2", seq: 2, title: "質問の答え：validate() が返すもの", page: page("c2", body))
        keepNote("c3", seq: 3, title: "質問の答え：whereNull の意味", page: page("c3", body))
        noteOpen("c3", rows: 3)
        if let header = hud.notePanel.headers["c2"] {
            let point = NSPoint(x: hud.notePanel.panel.frame.minX + 60, y: hud.notePanel.panel.frame.maxY - 48)
            press(header, from: point, to: point)
        }
        noteOpen("c2", rows: 3)
        shoot("note-three-second-open")
        clearNotes()
        keepNote("c4", seq: 4, title: "とても長い質問の題名：UserService の validateUserCanAccessTeam は whereExists の中で何をしているのか", page: page("c4", body))
        if let data = try? JSONSerialization.data(withJSONObject: ["id": "c4", "title": "とても長い質問の題名：UserService の validateUserCanAccessTeam は whereExists の中で何をしているのか",
                                                                   "width": 460, "seq": 4, "anchor": [200, 200, 300, 40], "lines": "L53-59", "linesChecked": false]) {
            try? data.write(to: URL(fileURLWithPath: "\(noteKeptDir)/c4.json"), options: .atomic)
        }
        keepNote("c5", seq: 5, title: "短い題名", page: page("c5", body))
        noteOpen("c5", rows: 2)
        shoot("note-long-title-lines")
    }
}
