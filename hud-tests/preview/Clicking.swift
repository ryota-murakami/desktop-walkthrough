// The W assertions of a click on a code link (issues 215 to 218): which file and line it opens, in which editor, and when it
// opens GitHub, read from what the HUD asked its editor launcher and its openers for (hold, Wiring.swift).
// A click here is a press and a release handed to the web view in process, as AppKit hands it the pointer's: the page hears
// a mouse-down and WebKit asks the HUD about the click. W68 (Panels.swift) clicks with the page's own click(), which no
// mouse-down precedes. The real pointer's clicks are cases of scripts/hud-preview-pointer-check.
import AppKit
import WebKit
@testable import StatusHUD

/// What the HUD did for one click: the editors it started, and the links that the page, a Note and a preview's header opened.
struct ClickResult: Equatable {
    var editors: [EditorLaunch] = []
    var page: [String] = []
    var note: [String] = []
    var header: [String] = []
}

extension PreviewCheck {
    /// The cases of a click on a code link. Called by {@link PreviewCheck.run} after the reading panels.
    func clicksOnCodeLinks() {
        saysWhatAClickOpens()
        clicksALinkNoMoveReported()
        opensTheFileOfTheSurfaceClicked()
        opensTheWorktreesFileThroughDwsRows()
        saysWhenTheFileIsGoneOrUnreadable()
    }

    // MARK: a click handed to a page

    /// The web view of the Explainer's page.
    private var pageView: WKWebView? { views(WKWebView.self, in: explainer.panel.contentView).first }
    /// The web view of the open Note.
    private var noteView: WKWebView? { views(WKWebView.self, in: hud.notePanel.panel.contentView).first { !$0.isHidden } }
    /// The URL of a fixture link, as the page writes it.
    private func url(_ link: FixtureLink) -> String { "https://github.com/acme/shop/blob/\(Fixture.commit)/\(link.href)" }

    /// What a script gives in a page (nil when it gave nothing within 3 s).
    private func answer(_ script: String, in web: WKWebView) -> Any? {
        var value: Any?
        var answered = false
        web.evaluateJavaScript(script) { result, _ in
            value = result
            answered = true
        }
        reach { answered }
        return value
    }

    /// The middle of a link's first box, in CSS px of the page's view; nil while the page draws no such link in view.
    private func middle(of ending: String, in web: WKWebView) -> CGPoint? {
        let numbers = answer("""
        (() => {
          const link = [...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href').endsWith('\(ending)'));
          const box = link && link.getClientRects()[0];
          return box && box.top >= 0 && box.bottom <= innerHeight ? [box.left + box.width / 2, box.top + box.height / 2] : null;
        })()
        """, in: web) as? [NSNumber]
        guard let numbers, numbers.count == 2 else { return nil }
        return CGPoint(x: numbers[0].doubleValue, y: numbers[1].doubleValue)
    }

    /// Click a place of a page: the press and the release, in the order and with the buttons the pointer gives.
    ///
    /// The HUD's click watcher is off in this check, so the case calls what it calls at a mouse-down
    /// (`CodePreviews.mouseDown`), before the page hears the press.
    ///
    /// @param place - In CSS px of the page's view.
    /// @param endsWithNotice - True when the Status bar's line is all the click is to leave: the wait ends with it, as it is
    ///   gone 4 s later. The case forgets an earlier line first ({@link PreviewCheck.forgetNotice}).
    /// @returns What the HUD did within 5 s, and in the moment after it did the first thing.
    private func click(at place: CGPoint, in web: WKWebView, endsWithNotice: Bool = false) -> ClickResult {
        let before = [launched.count, explainerOpened.count, noteOpened.count, opened.count]
        let box = web.convert(web.bounds, to: nil)
        let location = NSPoint(x: box.minX + place.x * web.pageZoom, y: box.maxY - place.y * web.pageZoom)
        func hand(_ type: NSEvent.EventType) {
            guard let event = NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                 windowNumber: web.window?.windowNumber ?? 0, context: nil, eventNumber: 0, clickCount: 1,
                                                 pressure: type == .leftMouseUp ? 0 : 1) else { return }
            if type == .leftMouseDown { web.mouseDown(with: event) } else { web.mouseUp(with: event) }
        }
        previews.mouseDown()
        holdButton(true)
        hand(.leftMouseDown)
        holdButton(false)
        hand(.leftMouseUp)
        reach(within: 5) {
            [self.launched.count, self.explainerOpened.count, self.noteOpened.count, self.opened.count] != before
                || (endsWithNotice && self.hud.notePanel.noticeLine() != nil)
        }
        spin(0.2)
        return ClickResult(editors: Array(launched.dropFirst(before[0])), page: explainerOpened.dropFirst(before[1]).map(\.absoluteString),
                           note: noteOpened.dropFirst(before[2]).map(\.absoluteString), header: opened.dropFirst(before[3]).map(\.absoluteString))
    }

    /// Click a link of a page, once the page draws it in view (nil when it does not within 5 s).
    private func click(_ link: FixtureLink, in web: WKWebView?) -> ClickResult? {
        guard let web else { return nil }
        var place: CGPoint?
        reach(within: 5) {
            place = self.middle(of: link.href, in: web)
            return place != nil
        }
        return place.map { click(at: $0, in: web) }
    }

    /// Bring a link of the Explainer's page into view, and wait until a scroll that took is over for the page.
    private func bringIntoView(_ link: FixtureLink) {
        explainer.evaluate("""
        (() => {
          const link = [...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href').endsWith('\(link.href)'));
          if (link) link.scrollIntoView({ block: 'center', behavior: 'instant' });
        })()
        """)
        spin(0.5)
    }

    /// Show a Note as `dw note` does: its page from `explain/note-template.html` with the Markdown in its data, then its file.
    ///
    /// @returns Whether the Note panel showed that Note within 10 s.
    private func putNote(_ id: String, _ markdown: String) -> Bool {
        let data = (try? JSONSerialization.data(withJSONObject: ["id": id, "markdown": markdown])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        let template = (try? String(contentsOfFile: "\(explainDir)/note-template.html", encoding: .utf8)) ?? ""
        try? template.replacingOccurrences(of: "<!--DW_DATA-->", with: data.replacingOccurrences(of: "<", with: "\\u003c"))
            .write(toFile: notePagePath, atomically: true, encoding: .utf8)
        try? "{\"id\": \"\(id)\", \"title\": \"\(id)\", \"width\": 420, \"seq\": 1, \"anchor\": [120, 160, 300, 40]}"
            .write(toFile: notePath, atomically: true, encoding: .utf8)
        return reach(within: 10) { self.hud.notePanel.panel.isVisible && self.hud.notePanel.openID == id }
    }

    /// Take the Note away, as `dw note --clear` removes its file.
    private func takeNoteAway() {
        try? FileManager.default.removeItem(atPath: notePath)
        reach(within: 5) { !self.hud.notePanel.panel.isVisible }
    }

    /// Let PhpStorm run alone, with no icon, while a case runs. The check's machine runs no editor of the list.
    ///
    /// @returns The end of it: puts back what the HUD had.
    private func letPhpStormRun() -> () -> Void {
        let running = previews.runningApps
        previews.runningApps = { [(bundleID: "com.jetbrains.PhpStorm", icon: { nil })] }
        return { [unowned self] in self.previews.runningApps = running }
    }

    /// Write a file and the row of `local.tsv` that names it for some links, and give the file's path as the HUD resolves it.
    private func give(_ text: String, as name: String, for links: [FixtureLink], in table: String = "local.tsv") -> String {
        let file = "\(scratch)/\(name)"
        try? text.write(toFile: file, atomically: true, encoding: .utf8)
        let path = "\(explainDir)/code/\(table)"
        try? FileManager.default.createDirectory(atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
        try? links.map { "acme/shop@\(Fixture.commit):\($0.path)\t\(file)\n" }.joined().write(toFile: path, atomically: true, encoding: .utf8)
        return URL(fileURLWithPath: file).resolvingSymlinksInPath().path
    }

    /// The kept Board.tsx with rows added at its top.
    private func boardMoved(by rows: Int) -> String {
        let kept = (try? String(contentsOfFile: "\(codeFilesDir)/0001.txt", encoding: .utf8)) ?? ""
        return String(repeating: "// added\n", count: rows) + kept
    }

    /// Forget the line the Status bar shows for a click: a narration that is written again ends it.
    private func forgetNotice() {
        try? "The preview check is running".write(toFile: statusPath, atomically: true, encoding: .utf8)
        reach { self.hud.notePanel.noticeLine() == nil }
    }

    /// Take the entry of a link's file out of `explain/code/index.json`, as it is before `dw` has read the file: an earlier case
    /// (W11) gives later.ts one.
    ///
    /// @returns Puts the index back as it was.
    private func beforeItIsRead(_ link: FixtureLink) -> () -> Void {
        let index = URL(fileURLWithPath: "\(explainDir)/code/index.json")
        guard let before = try? Data(contentsOf: index), var object = (try? JSONSerialization.jsonObject(with: before)) as? [String: Any],
              var files = object["files"] as? [String: Any] else { return {} }
        files["acme/shop@\(Fixture.commit):\(link.path)"] = nil
        object["files"] = files
        try? JSONSerialization.data(withJSONObject: object).write(to: index, options: .atomic)
        return { try? before.write(to: index, options: .atomic) }
    }

    // MARK: the cases

    private func saysWhatAClickOpens() {
        // Value: protects=issue 215: a click on a code link whose code the preview does not show (not read yet, or over 1 MB)
        //   starts the editor when the file is on this Mac and an editor runs, from a page and from a Note; the second row
        //   of the preview's notice names that editor, or GitHub when the click opens GitHub (no file here, or no editor
        //   runs); a notice that is open changes that row when the file or the editor comes or goes, and its buttons with the
        //   editors, also with one its row does not name; with no code to compare
        //   the Status bar says that the place could not be confirmed;
        //   fails_when=a click waits for the kept code and opens GitHub, the notice keeps one fixed sentence, says the
        //   opposite of what the click does, or is read once when the preview opens, or the preview's page keeps the row it drew
        //   first; or the button of an editor that quit stays;
        //   why_new=W68 clicks one link with a notice and W6 reads the notice's first row; no case saw the second row change;
        //   seam=CodePreviews.runningApps lists PhpStorm alone, or nothing; the launcher and the openers only record (hold);
        //   local.tsv names a file of five rows for both links; the entry of later.ts is taken out of the index for the case;
        //   no_claim=that dw writes the rows while a notice is open (packages/dw holds what it writes), and a click of
        //   the real pointer;
        //   detail=a click on a link whose preview shows a notice in place of the code (`src/status/later.ts`, not read
        //   yet, and `too-large.ts`, over 1 MB) starts the editor when `local.tsv` names a file and PhpStorm runs, from
        //   the page and from a Note
        report.test("W71", "a click on a link whose preview shows a notice starts the editor the notice names, and opens GitHub when the notice says GitHub; an open notice follows the file and the editor") { expect in
            // Arrange
            startOver()
            _ = showPage(1)
            let table = "\(explainDir)/code/local.tsv"
            let later = Fixture.later, tooLarge = Fixture.status("too-large")
            let stopPhpStorm = letPhpStormRun(), putIndexBack = beforeItIsRead(later)
            let file = give("one\ntwo\nthree\nfour\nfive\n", as: "status-on-this-mac.ts", for: [later, tooLarge])
            let rows = FileManager.default.contents(atPath: table)
            defer {
                stopPhpStorm()
                putIndexBack()
                try? FileManager.default.removeItem(atPath: table)
                try? FileManager.default.removeItem(atPath: file)
                takeNoteAway()
                forgetNotice()
                startOver()
            }
            let editor = "リンクをクリックすると PhpStorm で開きます", github = "リンクをクリックすると GitHub で開きます"
            let started = EditorLaunch(editor: "PhpStorm", file: file, line: 1)
            /// The second row as the preview's page has drawn it
            func hint(_ panel: CodePreviewPanel?) -> String? {
                guard let panel, panel.isDrawn else { return nil }
                return text(panel, "document.querySelector('.notice-hint')?.textContent ?? ''")
            }

            // Act: the file is here and PhpStorm runs; from the page, for a link not read yet and for one over 1 MB, then from a Note
            let laterHint = hint(hover(later))
            let laterClick = click(later, in: pageView)
            let warning = hud.notePanel.noticeLine()
            startOver()
            let largeHint = hint(hover(tooLarge))
            let largeClick = click(tooLarge, in: pageView)
            startOver()
            let noteShown = putNote("notice-in-a-note", "[later.ts](\(url(later)))")
            let noteClick = click(later, in: noteView)
            takeNoteAway()
            // Act: the notice is open, and the file goes, comes back, and then the editor quits
            startOver()
            let open = hover(later)
            let atFirst = hint(open)
            try? FileManager.default.removeItem(atPath: table)
            let withoutFile = reach(within: 3) { hint(open) == github }
            let hintWithoutFile = hint(open)
            let buttonsWithoutFile = open?.editorButtons.arrangedSubviews.count
            try? rows?.write(to: URL(fileURLWithPath: table), options: .atomic)
            let withFileAgain = reach(within: 3) { hint(open) == editor }
            let hintWithFileAgain = hint(open)
            let buttonsWithFile = open?.editorButtons.arrangedSubviews.compactMap(\.toolTip)
            // Act: WebStorm starts too; then the editor the row does not name quits. Which of the two that is depends on the
            // editor last in front on this machine, so the order is asked for (U480 holds it)
            let both = ["com.jetbrains.PhpStorm", "com.jetbrains.WebStorm"], order = CodeEditor.running(both, last: lastCodeEditor)
            let named = "リンクをクリックすると \(order[0].name) で開きます"
            previews.runningApps = { both.map { ($0, { nil }) } }
            let withTwoEditors = reach(within: 3) { hint(open) == named && open?.editorButtons.arrangedSubviews.count == 2 }
            let buttonsOfTwo = open?.editorButtons.arrangedSubviews.compactMap(\.toolTip)
            previews.runningApps = { [(order[0].bundleID, { nil })] }
            let withOneEditor = reach(within: 3) { open?.editorButtons.arrangedSubviews.count == 1 }
            let buttonsOfOne = open?.editorButtons.arrangedSubviews.compactMap(\.toolTip), hintOfOne = hint(open)
            previews.runningApps = { [] }
            let withoutEditor = reach(within: 3) { hint(open) == github }
            let hintWithoutEditor = hint(open)
            let stillOpen = open != nil && previews.unpinned === open
            // Act: a click while the notice says GitHub: no editor runs
            let clickWithoutEditor = click(later, in: pageView)

            // Assert
            expect.equal([laterHint, largeHint, atFirst], [editor, editor, editor], "the second row of the notice with the file on this Mac and PhpStorm running: a link not read yet, one over 1 MB, the first again")
            expect.equal(laterClick, ClickResult(editors: [started]), "what a click in the page did for the link not read yet: PhpStorm at the link's own first line, no link opened")
            expect.equal(warning, "手元のコードと一致する位置を確認できません。リンクの 1 行目を開きます", "the Status bar's line for a file with no kept code to compare it with")
            expect.equal(largeClick, ClickResult(editors: [started]), "what a click in the page did for the link over 1 MB")
            expect.equal(noteShown, true, "the Note showed")
            expect.equal(noteClick, ClickResult(editors: [started]), "what a click in a Note did for the link not read yet")
            expect.isTrue(withoutFile, found: "the open notice says \(hintWithoutFile ?? "nothing")", expected: "GitHub once the file's row is gone")
            expect.equal(buttonsWithoutFile, 0, "editor buttons of that preview without the file")
            expect.isTrue(withFileAgain, found: "the open notice says \(hintWithFileAgain ?? "nothing")", expected: "PhpStorm once the row is there again")
            expect.equal(buttonsWithFile, ["PhpStorm で開く"], "editor buttons of that preview with the file again")
            expect.equal(withTwoEditors, true, "the open notice names \(order[0].name) and has two buttons once WebStorm runs too")
            expect.equal(buttonsOfTwo, order.map { "\($0.name) で開く" }, "editor buttons of that preview with both editors")
            expect.equal([withOneEditor, hintOfOne == named], [true, true], "the button of \(order[1].name) goes once it quit, under the same row")
            expect.equal(buttonsOfOne, ["\(order[0].name) で開く"], "editor buttons of that preview without \(order[1].name)")
            expect.isTrue(withoutEditor, found: "the open notice says \(hintWithoutEditor ?? "nothing")", expected: "GitHub once no editor runs")
            expect.equal(stillOpen, true, "the same preview followed the pointer all the while")
            expect.equal(clickWithoutEditor, ClickResult(page: [url(later)]), "what a click did while the notice said GitHub")
        }
    }

    private func clicksALinkNoMoveReported() {
        // Value: protects=issue 218: a click on a link that came under a pointer at rest starts the editor although no move
        //   told the HUD of that link: right after a scroll (before the page reads the link again), after a page loaded and
        //   after a Note came; and no preview opens over the editor afterwards, also not once the page reads the link again, nor
        //   when the page scrolls on a little under the pointer;
        //   fails_when=the click is decided from the last pointer report alone and opens GitHub, a press counts as the
        //   pointer's arrival on the link and its preview opens 0.3 s later, or the press is forgotten once the link moved;
        //   why_new=every case before moved the pointer onto the link and waited for the HUD to hold it;
        //   seam=the press and the release are handed to the web view in process; CodePreviews.runningApps lists PhpStorm
        //   alone; local.tsv names the kept Board.tsx with three rows added at its top; the check's clock steps the 0.3 s;
        //   no_claim=the real pointer and the window server (scripts/hud-preview-pointer-check clicks the same three)
        report.test("W72", "a click on a link that a scroll, a page load or a new Note brought under a resting pointer starts the editor, and no preview opens after it") { expect in
            // Arrange
            startOver()
            let table = "\(explainDir)/code/local.tsv"
            let stopPhpStorm = letPhpStormRun()
            let file = give(boardMoved(by: 3), as: "Board-under-a-press.tsx", for: [Fixture.board])
            defer {
                stopPhpStorm()
                try? FileManager.default.removeItem(atPath: table)
                try? FileManager.default.removeItem(atPath: file)
                takeNoteAway()
                _ = showPage(1)
                startOver()
            }
            /// The previews on screen once the page had time to read the link under the pointer again, and 0.31 s of the check's clock later
            func previewsAfterwards() -> Int {
                spin(0.5)
                advance(0.31)
                return onScreen.count
            }
            func started(_ line: Int) -> ClickResult { ClickResult(editors: [EditorLaunch(editor: "PhpStorm", file: file, line: line)]) }

            // Act: the pointer rests on plain text of page 2, the page scrolls until a link is under it, and the click comes
            // at once. A machine that held the check up until the page had read the link again gets another try
            _ = showPage(2)
            var heldAtTheClick = true
            var afterScroll: ClickResult?
            for _ in 0..<5 where heldAtTheClick {
                bringIntoView(Fixture.middle)
                guard let web = pageView, let place = middle(of: Fixture.middle.href, in: web) else { continue }
                explainer.evaluate("window.scrollTo({ top: 0, behavior: 'instant' }); dwPointer(\(place.x), \(place.y))")
                spin(0.5)
                explainer.evaluate("[...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href').endsWith('\(Fixture.middle.href)')).scrollIntoView({ block: 'center', behavior: 'instant' })")
                _ = answer("1", in: web)
                heldAtTheClick = previews.link != nil
                if !heldAtTheClick { afterScroll = click(at: place, in: web) }
            }
            let previewsAfterScroll = previewsAfterwards()
            // Act: the scroll goes on for 4 px after the click, and the pointer is still on the link
            explainer.evaluate("window.scrollBy({ top: 4, behavior: 'instant' })")
            let previewsAfterALateScroll = previewsAfterwards()
            let stillOnTheLink = Fixture.middle.isThe(previews.link?.0)
            // Act: page 1 loads under the pointer, which does not move
            startOver()
            _ = showPage(1)
            _ = reach(within: 5) { self.pageView.map { self.middle(of: Fixture.board.href, in: $0) != nil } ?? false }
            let heldAfterLoad = previews.link != nil
            let afterLoad = click(Fixture.board, in: pageView)
            let previewsAfterLoad = previewsAfterwards()
            // Act: a Note comes under the pointer, which does not move
            startOver()
            let noteShown = putNote("press-in-a-new-note", "[Board.tsx](\(url(Fixture.board)))")
            let heldAfterNote = previews.link != nil
            let afterNote = click(Fixture.board, in: noteView)
            let previewsAfterNote = previewsAfterwards()

            // Assert
            expect.equal([heldAtTheClick, heldAfterLoad, heldAfterNote], [false, false, false], "a link held by the HUD right before the click (after the scroll, the page load, the Note)")
            expect.equal(afterScroll, started(303), "what the click right after the scroll did: the linked row 300 is three rows lower")
            expect.equal(afterLoad, started(292), "what the click on the page that just loaded did")
            expect.equal(noteShown, true, "the Note showed")
            expect.equal(afterNote, started(292), "what the click in the Note that just came did")
            expect.equal(stillOnTheLink, true, "the pointer was still on the link once the page had scrolled on after the click")
            expect.equal([previewsAfterScroll, previewsAfterALateScroll, previewsAfterLoad, previewsAfterNote], [0, 0, 0, 0], "previews on screen after the click that followed the scroll, once that scroll went on, and after the two other clicks, with the pointer still on the link")
        }
    }

    private func opensTheFileOfTheSurfaceClicked() {
        // Value: protects=issue 218: with the same link on the Explainer's page and in a Note, each with a --local file of its
        //   own, a click opens the file of the surface that was clicked, whichever of the two reported the link last; and the
        //   file the click found is the one that opens, also when dw names another one for the link right then;
        //   fails_when=the click looks the file up for the surface of the last report (the Note's file opens for a click in
        //   the page), such a click is refused and opens GitHub though the file is on this Mac, or the file is looked up again
        //   after the click (another one opens than the one the click was decided for);
        //   why_new=W68 brings the pointer to the link of the surface it then clicks;
        //   seam=local/page-1.tsv and local/note-<id>.tsv written as dw writes them; each surface's openInEditor is called as
        //   its web view's navigation calls it: a click in the page, a script's too, reports its link first, and the last
        //   report would be the clicked surface's; the list of running apps, which a click asks for once it has the file,
        //   writes the page's table anew for the last act;
        //   no_claim=a click that comes before the clicked page's own report (W71 and W72 click the pages themselves)
        report.test("W73", "with the same link in the page and in a Note, a click opens the file of the one that was clicked, whichever reported the link last, and the file it found") { expect in
            // Arrange: the page's own file has four rows added, the Note's five
            startOver()
            _ = showPage(1)
            let stopPhpStorm = letPhpStormRun(), phpStormRuns = previews.runningApps
            let later = "\(scratch)/Board-named-later.tsx"
            let ofPage = give(boardMoved(by: 4), as: "Board-of-the-page.tsx", for: [Fixture.board], in: "local/page-1.tsv")
            let ofNote = give(boardMoved(by: 5), as: "Board-of-the-note.tsx", for: [Fixture.board], in: "local/note-same-link.tsv")
            defer {
                stopPhpStorm()
                for path in ["\(explainDir)/code/local", ofPage, ofNote, later] { try? FileManager.default.removeItem(atPath: path) }
                takeNoteAway()
                startOver()
            }
            /// What the HUD started for a click on the link that a surface's web view asks about
            func startsFor(_ openInEditor: ((URL) -> Bool)?) -> [EditorLaunch] {
                let before = launched.count
                guard let link = URL(string: url(Fixture.board)), openInEditor?(link) == true else { return [] }
                reach(within: 5) { self.launched.count != before }
                spin(0.2)
                return Array(launched.dropFirst(before))
            }
            let noteShown = putNote("same-link", "[Board.tsx](\(url(Fixture.board)))")

            // Act: the Note reports the link, and the click comes in the page
            _ = noteView.flatMap { answer("(() => { const b = document.querySelector('#content a').getBoundingClientRect(); dwPointer(b.left + 1, b.top + 1); })()", in: $0) }
            let noteReported = reach { Fixture.board.isThe(self.previews.link?.0) }
            let inThePage = startsFor(explainer.openInEditor)
            // Act: the page reports the link, and the click comes in the Note
            _ = noteView.flatMap { answer("dwPointer()", in: $0) }
            let pageReported = rest(on: Fixture.board)
            let inTheNote = startsFor(hud.notePanel.openInEditor)
            // Act: dw names another file for the page's link once the click has found this one
            previews.runningApps = {
                _ = self.give(self.boardMoved(by: 6), as: "Board-named-later.tsx", for: [Fixture.board], in: "local/page-1.tsv")
                return phpStormRuns()
            }
            let whileDwWrites = startsFor(explainer.openInEditor)
            previews.runningApps = phpStormRuns
            let afterwards = startsFor(explainer.openInEditor)

            // Assert
            expect.equal([noteShown, noteReported, pageReported], [true, true, true], "the Note showed, its page made a report, and then the Explainer's page did")
            expect.equal(inThePage, [EditorLaunch(editor: "PhpStorm", file: ofPage, line: 293)], "the start for a click in the page while the last report is the Note's: the page's file, four rows lower")
            expect.equal(inTheNote, [EditorLaunch(editor: "PhpStorm", file: ofNote, line: 294)], "the start for a click in the Note while the last report is the page's: the Note's file, five rows lower")
            expect.equal(whileDwWrites, [EditorLaunch(editor: "PhpStorm", file: ofPage, line: 293)], "the start for a click in the page while dw names another file for its link: the file the click found")
            expect.equal(afterwards, [EditorLaunch(editor: "PhpStorm", file: URL(fileURLWithPath: later).resolvingSymlinksInPath().path, line: 295)], "the start for the next click in the page: the file dw named, six rows lower")
        }
    }

    private func opensTheWorktreesFileThroughDwsRows() {
        // Value: protects=issues 216 and 217: the rows dw's own readCode wrote for a real linked worktree reach an editor
        //   start through the HUD: a click on a link at an earlier commit of the worktree's branch opens the worktree's file
        //   at the line its rows moved to, and a link to a whole file there opens without a word; once the worktree has another
        //   branch checked out, and dw has not run again, the first link opens GitHub (the clone has no such file) and the
        //   second opens the clone's version and says on the Status bar that it is another one; a link at the commit the
        //   worktree has checked out, whose code dw has not kept, opens at its own line without a word (issue 215: the line
        //   is the right one, as the file has no edits); a preview that is open while dw writes the worktree's row takes its editor button then;
        //   fails_when=dw and the HUD disagree on the form of a row (each of the other checks writes or reads the form by
        //   itself), dw writes no row for a commit the branch has left behind, the HUD opens the file of a worktree that is
        //   on another branch now, a whole file of another version opens without a word, a line that needs no warning gets
        //   one until dw has read the code, or an open preview does not look at worktrees.tsv again;
        //   why_new=W68 and U502 write the rows themselves, and the tests of packages/dw read them without the HUD;
        //   seam=scripts/hud-preview-check makes the clone and the worktree with git and runs dw's functions on them; the case
        //   moves the worktree with git; the launcher and the openers only record (hold); PhpStorm alone runs;
        //   no_claim=that dw note calls readCode (packages/dw), and a repository of the owner's;
        //   detail=a preview that is open while the row is written takes its editor button (`CodePreviews.refresh`)
        report.test("W74", "through the rows dw itself wrote, a click on a link at an earlier commit of a worktree's branch opens the worktree's file; once the worktree is on another branch the link opens GitHub, and a whole file of the clone's says that it is another version") { expect in
            // Arrange: a Note with the two links that dw read
            startOver()
            let stopPhpStorm = letPhpStormRun()
            /// A commit scripts/hud-preview-check wrote down
            func written(_ name: String) -> String {
                ((try? String(contentsOfFile: "\(scratch)/\(name)", encoding: .utf8)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            }
            let commit = written("tree-commit")
            let clone = URL(fileURLWithPath: "\(scratch)/repos/tree").resolvingSymlinksInPath().path, worktree = "\(clone)-task"
            let table = "\(explainDir)/code/worktrees.tsv"
            let rows = FileManager.default.contents(atPath: table)
            let new = FixtureLink(href: "src/New.ts#L2-L3", path: "src/New.ts", lines: 2...3)
            let shared = FixtureLink(href: "src/shared.ts", path: "src/shared.ts", lines: nil)
            // At the commit the worktree has checked out: dw read no link there, so no code of it is kept
            let unread = FixtureLink(href: "src/New.ts#L4", path: "src/New.ts", lines: 4...4)
            func address(_ link: FixtureLink) -> String { "https://github.com/acme/tree/blob/\(link.href == unread.href ? written("tree-head") : commit)/\(link.href)" }
            /// Check a branch of the worktree out, as the agent does between two Notes
            func check(out arguments: [String]) -> Bool {
                let git = Process()
                git.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                git.arguments = ["GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1", "git", "-C", worktree, "checkout", "-q"] + arguments
                git.standardError = FileHandle.nullDevice
                guard (try? git.run()) != nil else { return false }
                git.waitUntilExit()
                return git.terminationStatus == 0
            }
            defer {
                stopPhpStorm()
                try? rows?.write(to: URL(fileURLWithPath: table), options: .atomic)
                takeNoteAway()
                forgetNotice()
                startOver()
            }
            let noteShown = putNote("tree", "[New.ts](\(address(new))), [shared.ts](\(address(shared))) and [row 4](\(address(unread)))")

            // Act: the worktree is on the branch task, a commit past the first two links' and at the third's
            forgetNotice()
            let newOnTask = click(new, in: noteView)
            let sharedOnTask = click(shared, in: noteView)
            let wordOnTask = hud.notePanel.noticeLine()
            let unreadOnTask = click(unread, in: noteView)
            let wordForUnread = hud.notePanel.noticeLine()
            // Act: the worktree takes another branch, and dw does not run
            let left = check(out: ["-b", "other", "main"])
            let newAfterwards = click(new, in: noteView)
            let sharedAfterwards = click(shared, in: noteView)
            let wordAfterwards = hud.notePanel.noticeLine()
            // Act: the worktree is back, and the preview of the first link opens before dw has written its row
            let back = check(out: ["task"])
            startOver()
            try? FileManager.default.removeItem(atPath: table)
            if let web = noteView, let place = middle(of: new.href, in: web) {
                _ = answer("dwPointer(\(place.x), \(place.y))", in: web)
                reach { new.isThe(self.previews.link?.0) }
                if let link = previews.link { movePointerAtOnce(to: CGPoint(x: link.1.midX, y: link.1.midY)) }
                letTicksRun()
                advance(0.31)
            }
            reach(within: 5) { self.previews.unpinned?.isDrawn == true }
            let preview = previews.unpinned
            let buttonsBeforeTheRow = preview?.editorButtons.arrangedSubviews.count
            try? rows?.write(to: URL(fileURLWithPath: table), options: .atomic)
            reach(within: 3) { (preview?.editorButtons.arrangedSubviews.count ?? 0) > 0 }
            let buttonsWithTheRow = preview?.editorButtons.arrangedSubviews.compactMap(\.toolTip)

            // Assert
            func started(_ file: String, _ line: Int) -> ClickResult { ClickResult(editors: [EditorLaunch(editor: "PhpStorm", file: file, line: line)]) }
            expect.equal([noteShown, left, back], [true, true, true], "the Note showed, and git checked the other branch and then task out")
            expect.equal(newOnTask, started("\(worktree)/src/New.ts", 4), "what the click on New.ts#L2-L3 did: the worktree's file, two rows lower")
            expect.equal(sharedOnTask, started("\(worktree)/src/shared.ts", 1), "what the click on the whole of shared.ts did")
            expect.equal(wordOnTask, nil, "the Status bar's line after both: the worktree's branch has the link's commit")
            expect.equal(unreadOnTask, started("\(worktree)/src/New.ts", 4), "what the click on New.ts#L4 did, at the commit the worktree has checked out and with no kept code")
            expect.equal(wordForUnread, nil, "the Status bar's line after it: line 4 of the link is line 4 of the file")
            expect.equal(newAfterwards, ClickResult(note: [address(new)]), "what the click on New.ts#L2-L3 did once the worktree was on another branch: the clone on main has no such file")
            expect.equal(sharedAfterwards, started("\(clone)/src/shared.ts", 1), "what the click on the whole of shared.ts did then")
            expect.equal(wordAfterwards, "手元のファイルは、リンクのコミットと内容が違います", "the Status bar's line for the clone's version of shared.ts")
            expect.equal(buttonsBeforeTheRow, 0, "editor buttons of the open preview before dw wrote the worktree's row")
            expect.equal(buttonsWithTheRow, ["PhpStorm で開く"], "editor buttons of the same preview with the row")
        }
    }

    private func saysWhenTheFileIsGoneOrUnreadable() {
        // Value: protects=issue 217: a press on an editor button whose file went away while the preview was open says that the
        //   editor did not open, and starts none; a click then finds no file and opens GitHub, as for any link without one; a
        //   click on a link whose --local file is there and cannot be read says that the editor did not open, starts none and
        //   opens no link: its row decides alone;
        //   fails_when=the launcher is started with a file that is gone or unreadable (the editor then shows an empty new
        //   file or an error of its own), a press or a click does nothing and says nothing, or a press opens the browser;
        //   why_new=W68 holds a launcher that answers false and rows that do not match; no case took the file away;
        //   seam=the file is removed, and later made unreadable (mode 000), between the hover and the press or the click; the
        //   launcher and the openers only record (hold); PhpStorm alone runs;
        //   no_claim=a file that goes between the check and the launcher's start
        report.test("W75", "a press on an editor button whose file is gone says that the editor did not open, and a click then opens GitHub; a --local file that cannot be read says so at a click") { expect in
            // Arrange
            startOver()
            _ = showPage(1)
            let table = "\(explainDir)/code/local.tsv"
            let stopPhpStorm = letPhpStormRun()
            let text = boardMoved(by: 3)
            let file = give(text, as: "Board-that-goes.tsx", for: [Fixture.board])
            defer {
                stopPhpStorm()
                try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: file)
                for path in [table, file] { try? FileManager.default.removeItem(atPath: path) }
                forgetNotice()
                startOver()
            }
            /// What a press on the first editor button of a preview did, once the Status bar has a line for it
            func press(_ panel: CodePreviewPanel?) -> ClickResult {
                let before = [launched.count, explainerOpened.count, noteOpened.count, opened.count]
                (panel?.editorButtons.arrangedSubviews.first as? NSButton)?.performClick(nil)
                reach(within: 5) { self.hud.notePanel.noticeLine() != nil }
                spin(0.2)
                return ClickResult(editors: Array(launched.dropFirst(before[0])), page: explainerOpened.dropFirst(before[1]).map(\.absoluteString),
                                   note: noteOpened.dropFirst(before[2]).map(\.absoluteString), header: opened.dropFirst(before[3]).map(\.absoluteString))
            }

            // Act: the file goes while its preview is open; a press on the button, then a click on the link
            forgetNotice()
            let panel = hover(Fixture.board)
            let buttons = panel?.editorButtons.arrangedSubviews.count
            try? FileManager.default.removeItem(atPath: file)
            let pressed = press(panel)
            let wordAfterPress = hud.notePanel.noticeLine()
            forgetNotice()
            let clicked = click(Fixture.board, in: pageView)
            let wordAfterClick = hud.notePanel.noticeLine()
            // Act: the file is back and cannot be read; a click on the link
            startOver()
            _ = give(text, as: "Board-that-goes.tsx", for: [Fixture.board])
            try? FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: file)
            forgetNotice()
            let place = pageView.flatMap { middle(of: Fixture.board.href, in: $0) }
            let unreadable = place.flatMap { place in pageView.map { click(at: place, in: $0, endsWithNotice: true) } }
            let wordForUnreadable = hud.notePanel.noticeLine()

            // Assert
            expect.equal(buttons, 1, "editor buttons of the preview while the file was there")
            expect.equal(pressed, ClickResult(), "what a press on the button did once the file was gone: no editor, no link")
            expect.equal(wordAfterPress, "PhpStorm で開けませんでした", "the Status bar's line for that press")
            expect.equal(clicked, ClickResult(page: [url(Fixture.board)]), "what a click on the link did then")
            expect.equal(wordAfterClick, nil, "the Status bar's line for that click")
            expect.equal(unreadable, ClickResult(), "what a click did for a --local file that cannot be read: no editor, no link")
            expect.equal(wordForUnreadable, "PhpStorm で開けませんでした", "the Status bar's line for that click")
        }
    }
}
