// The preview check's cases of the reading panels around the code previews (issue 84): every edge and grip
// sets its cursor from an always-active tracking area (W50), one outline width for every surface (W51), a click
// in the Explainer sends a Dialog behind it (W52), Command-C in an Explainer page and in a Note (W53), the
// Explainer button lit only while the Explainer is in sight (W54, with a window of another process over the panel),
// a number in a table cell kept on one line (W55), the window server told that the HUD sets the pointer's
// shape while another app is active (W56), and a click on a code link that starts an editor, in an Explainer
// page and in a Note (W68). Read from the HUD's own objects and pages.
import AppKit
import WebKit
@testable import StatusHUD

/// Run as the third form of the program: one plain window of another process over a frame, so that the
/// Explainer counts as covered by an app's window (W54); then the process waits until it is ended.
///
/// Why it exists: `Explainer.isCovered` counts only windows of other processes, and no app of the user's may be
/// used for it. The window takes no click and no keyboard, never activates its process, and ends by itself
/// after 30 s or when the check's process is gone. It touches no state folder. Called by main.swift when the
/// check starts this program with `--cover <x> <y> <width> <height> <parent pid>`.
///
/// @param numbers - The frame on screen (bottom-left origin) and the pid of the check's process, as text.
func runCoverMode(_ numbers: [String]) -> Never {
    let values = numbers.compactMap { Double($0) }
    guard values.count == 5 else { exit(2) }
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    // Ends at once when it is asked to, and by itself after 30 s whatever happens
    signal(SIGTERM) { _ in _exit(0) }
    signal(SIGALRM) { _ in _exit(0) }
    alarm(30)
    let window = NSWindow(contentRect: NSRect(x: values[0], y: values[1], width: values[2], height: values[3]),
                          styleMask: [.borderless], backing: .buffered, defer: false)
    window.level = .normal
    window.backgroundColor = NSColor(srgbRed: 0.35, green: 0.35, blue: 0.38, alpha: 1)
    window.isOpaque = true
    window.hasShadow = false
    window.ignoresMouseEvents = true
    window.orderFrontRegardless()
    print("cover-ready \(window.windowNumber)")
    fflush(stdout)
    // Gone with the check's process
    let parent = pid_t(values[4])
    Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
        if parent > 1, kill(parent, 0) != 0 { exit(0) }
    }
    app.run()
    exit(0)
}

extension PreviewCheck {
    // MARK: the reading panels

    /// The Explainer and Note checks run after the Code preview checks.
    func readingPanels() {
        showsCursorsFromAlwaysActiveAreas()
        drawsOneOutlineWidth()
        sendsTheDialogBehindAtAClick()
        copiesFromAPageAndANote()
        litsTheBookButtonOnlyInSight()
        keepsANumberInATableOnOneLine()
        showsCodeBesideANote()
        loadsAPageDuringAWindowQuery()
        timesOnlyAnOpenExplainer()
        // Issue 176: the editor button of a preview and a Note replaced under the pointer (W61 to W67)
        takesItsEditorOnceThePairIsStored()
        opensTheFileEachNoteGave()
        opensAgainUnderAReplacedNote()
        opensAgainUnderAReloadedPage()
        opensItsOwnBesideAPinnedTwin()
        closesAtRestWithNoPage()
        givesWayToTheOpenNotesOwn()
        // Issue 202: a click on a code link (W68)
        opensTheEditorAtAClick()
    }

    /// What a script gives in the Explainer's page, as text ("" when it gave nothing within 3 s).
    private func pageAnswer(_ script: String) -> String {
        guard let web = views(WKWebView.self, in: explainer.panel.contentView).first else { return "" }
        var value: Any?
        var answered = false
        web.evaluateJavaScript(script) { result, _ in
            value = result
            answered = true
        }
        reach { answered }
        if let number = value as? NSNumber { return number.stringValue }
        return value as? String ?? ""
    }

    /// What a script gives in the open Note's page, as text ("" when it gave nothing within 3 s).
    private func noteAnswer(_ script: String) -> String {
        var value: Any?
        var answered = false
        hud.notePanel.evaluate(script) { result in
            value = result
            answered = true
        }
        reach { answered }
        if let number = value as? NSNumber { return number.stringValue }
        return value as? String ?? ""
    }

    /// Show a Note as `dw note` does: its page from `explainer/note.html` with the Markdown in its data, then its file.
    ///
    /// @param id - The Note's id.
    /// @param markdown - Its text.
    /// @returns Whether the Note panel showed that Note within 10 s.
    @discardableResult
    private func showNote(_ id: String, markdown: String) -> Bool {
        let data = (try? JSONSerialization.data(withJSONObject: ["id": id, "markdown": markdown])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        let template = (try? String(contentsOfFile: "\(explainDir)/note-template.html", encoding: .utf8)) ?? ""
        try? template.replacingOccurrences(of: "<!--DW_DATA-->", with: data.replacingOccurrences(of: "<", with: "\\u003c"))
            .write(toFile: notePagePath, atomically: true, encoding: .utf8)
        try? "{\"id\": \"\(id)\", \"title\": \"\(id)\", \"width\": 420, \"seq\": 1, \"anchor\": [120, 160, 300, 40]}"
            .write(toFile: notePath, atomically: true, encoding: .utf8)
        return reach(within: 10) { self.hud.notePanel.panel.isVisible && self.hud.notePanel.openID == id }
    }

    /// Take the Note away, as `dw note --clear` removes its file.
    private func clearNote() {
        try? FileManager.default.removeItem(atPath: notePath)
        reach(within: 5) { !self.hud.notePanel.panel.isVisible }
    }


    /// W58 exercises a Note through WebKit, including switching between the two surfaces.
    private func showsCodeBesideANote() {
        // Value: protects=the Note reports its own hover without activating an editor, pins stay and
        //   the unpinned preview closes with the Note;
        //   fails_when=a page clear cancels a Note hover, a panel covers the Note or a button is lost;
        //   why_new=earlier checks send dwPointer to the Explainer only;
        //   seam=the real Note template, an injected pointer and the test pasteboard;
        //   no_claim=opening apps or sending the real pointer
        report.test("W58", "a Note's code opens beside it, with the same editor buttons as the page, and only its pin survives closing the Note") { expect in
            // Arrange
            startOver()
            _ = showPage(1)
            let key = "acme/shop@\(Fixture.commit):src/board/Board.tsx"
            let table = "\(explainDir)/code/local.tsv"
            try? "\(key)\t\(codeFilesDir)/0001.txt\n".write(toFile: table, atomically: true, encoding: .utf8)
            defer {
                try? FileManager.default.removeItem(atPath: table)
                clearNote()
                startOver()
            }
            let page = hover(Fixture.board)
            let pageLabels = page?.editorButtons.arrangedSubviews.compactMap(\.toolTip) ?? []
            let expected = CodeEditor.running(NSWorkspace.shared.runningApplications.compactMap(\.bundleIdentifier), last: lastCodeEditor)
            expect.equal(pageLabels, expected.map { $0.name + " で開く" }, "page buttons")
            startOver()
            let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
            let text = "[Board.tsx](https://github.com/acme/shop/blob/\(Fixture.commit)/\(Fixture.board.href))"

            // Act
            func restInNote(_ id: String) -> CodePreviewPanel? {
                guard showNote(id, markdown: text) else { return nil }
                let _ = noteAnswer("""
                  (() => {
                    const b = document.querySelector('#content a').getBoundingClientRect();
                    dwPointer(b.left + 1, b.top + 1);
                  })()
                  """)
                guard reach({ Fixture.board.isThe(self.previews.link?.0) }), let link = previews.link else { return nil }
                movePointerAtOnce(to: CGPoint(x: link.1.midX, y: link.1.midY))
                letTicksRun()
                advance(0.31)
                guard reach(within: 5, { self.previews.unpinned?.isDrawn == true }) else { return nil }
                return previews.unpinned
            }

            // Assert
            let preview = restInNote("board")
            expect.equal(preview?.link?.lines, 289...307, "Note link")
            guard let preview else { return }
            expect.equal(preview.panel.frame.intersects(hud.notePanel.panel.frame), false, "beside the Note")
            let labels = preview.editorButtons.arrangedSubviews.compactMap(\.toolTip)
            expect.equal(labels, pageLabels, "Note editor buttons")
            expect.equal(NSWorkspace.shared.frontmostApplication?.processIdentifier, front, "foreground app")
            _ = showPage(2)
            expect.equal(previews.unpinned === preview, true, "after page change")
            preview.copyButton.performClick(nil)
            expect.equal(previews.pasteboard.string(forType: .string)?.split(separator: "\n").count, 19, "copied lines")
            clearNote()
            expect.equal(previews.unpinned == nil, true, "closed with Note")
            let again = restInNote("again")
            expect.equal(again != nil, true, "second Note")
            if let again { press("Code preview をピン留め", in: again) }
            clearNote()
            expect.equal(previews.pinned.count, 1, "pin survives")
            _ = showPage(1)
        }
    }

    // MARK: editor buttons and replaced Notes and pages (issue 176)

    /// An editor that runs, for the cases that need one: the check's machine runs no editor of the list.
    var anEditorThatRuns: [(bundleID: String, icon: () -> NSImage?)] {
        [(bundleID: "com.jetbrains.PhpStorm", icon: { NSImage(systemSymbolName: "hammer", accessibilityDescription: nil) })]
    }

    /// Keep a Note as `dw note --keep` does: its page one folder down, with its libraries one folder up, then its file.
    ///
    /// @returns Whether the Note panel opened that Note within 10 s.
    @discardableResult
    private func keepNote(_ id: String, seq: Int, markdown: String) -> Bool {
        let data = (try? JSONSerialization.data(withJSONObject: ["id": id, "markdown": markdown])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        let template = (try? String(contentsOfFile: "\(explainDir)/note-template.html", encoding: .utf8)) ?? ""
        let page = template.replacingOccurrences(of: "<!--DW_DATA-->", with: data.replacingOccurrences(of: "<", with: "\\u003c"))
            .replacingOccurrences(of: "<meta charset=\"utf-8\">", with: "<meta charset=\"utf-8\">\n<base href=\"../\">")
        try? FileManager.default.createDirectory(atPath: noteKeptDir, withIntermediateDirectories: true)
        try? page.write(toFile: "\(noteKeptDir)/\(id).html", atomically: true, encoding: .utf8)
        try? "{\"id\": \"\(id)\", \"title\": \"\(id)\", \"width\": 420, \"seq\": \(seq), \"anchor\": [120, 160, 300, 40]}"
            .write(toFile: "\(noteKeptDir)/\(id).json", atomically: true, encoding: .utf8)
        return reach(within: 10) { self.hud.notePanel.panel.isVisible && self.hud.notePanel.openID == id }
    }

    /// Rest the held pointer on the only link of the open Note for 0.3 s, once the Note's page reports that link: a
    /// Note opened again loads its page anew.
    ///
    /// @param lines - The lines the open Note's link names.
    /// @returns The preview that follows the pointer once it drew the link's code, or nil.
    private func restOnTheOpenNotesLink(_ lines: ClosedRange<Int>) -> CodePreviewPanel? {
        let deadline = Date().addingTimeInterval(5)
        repeat {
            _ = noteAnswer("""
              (() => {
                const a = document.querySelector('#content a');
                if (!a || !window.dwPointer) return;
                const b = a.getBoundingClientRect();
                dwPointer(b.left + 1, b.top + 1);
              })()
              """)
            if reach(within: 0.5, { self.previews.link?.0.path == Fixture.board.path && self.previews.link?.0.lines == lines }) { break }
        } while Date() < deadline
        guard let link = previews.link, link.0.path == Fixture.board.path, link.0.lines == lines else { return nil }
        movePointerAtOnce(to: CGPoint(x: link.1.midX, y: link.1.midY))
        letTicksRun()
        advance(0.31)
        guard reach(within: 5, { self.previews.unpinned?.isDrawn == true && self.previews.unpinned?.link == link.0 }) else { return nil }
        return previews.unpinned
    }

    /// Press the first editor button of a preview and wait for the file the press opens.
    private func fileItsEditorOpens(_ preview: CodePreviewPanel, _ started: () -> [String]) -> String? {
        let before = started().count
        guard let button = preview.editorButtons.arrangedSubviews.first as? NSButton else { return nil }
        button.performClick(nil)
        guard reach(within: 5, { started().count > before }) else { return nil }
        return started().last
    }

    private func takesItsEditorOnceThePairIsStored() {
        // Value: protects=issue 176, point 1: dw stores a --local pair after the Note or page is on screen, and a
        //   preview opened in between on cached code takes its editor button once the pair is there;
        //   fails_when=a preview asks for its editor buttons again only when its notice changes, so the reader must
        //   leave the link and come back;
        //   seam=an editor that runs stands in through CodePreviews.runningApps; the table written as dw writes it;
        //   no_claim=the order in which dw writes the pair and the HUD reads it (any order ends with the button);
        //   detail=a preview opened before `dw` stored its link's `--local` pair takes its editor button once the pair
        //   is there, with the pointer still on the link and the same preview following it (`CodePreviews.refresh`
        //   reads the tables' times)
        report.test("W61", "a preview opened before its --local pair was stored shows its editor button once the pair is there") { expect in
            // Arrange: an editor runs, the code is cached, and no table names a local file yet
            startOver()
            _ = showPage(1)
            let table = "\(explainDir)/code/local.tsv"
            let wiredApps = previews.runningApps
            previews.runningApps = { [unowned self] in self.anEditorThatRuns }
            try? FileManager.default.removeItem(atPath: table)
            defer {
                previews.runningApps = wiredApps
                try? FileManager.default.removeItem(atPath: table)
                startOver()
            }
            let preview = hover(Fixture.board)
            let buttonsBefore = preview?.editorButtons.arrangedSubviews.count

            // Act: dw stores the link's pair once the page is on screen
            try? "acme/shop@\(Fixture.commit):src/board/Board.tsx\t\(codeFilesDir)/0001.txt\n".write(toFile: table, atomically: true, encoding: .utf8)
            let gotItsButton = reach(within: 3) { (preview?.editorButtons.arrangedSubviews.count ?? 0) == 1 }

            // Assert
            expect.equal(buttonsBefore, 0, "editor buttons before the pair is stored")
            expect.isTrue(gotItsButton, found: "\(preview?.editorButtons.arrangedSubviews.count ?? -1) editor buttons",
                          expected: "the button of the editor that runs once the pair is stored")
            expect.equal(preview?.editorButtons.arrangedSubviews.compactMap(\.toolTip) ?? [], ["PhpStorm で開く"], "its button")
            expect.equal(preview != nil && previews.unpinned === preview, true, "the same preview still follows the pointer")
        }
    }

    private func opensTheFileEachNoteGave() {
        // Value: protects=issue 176, point 2: two kept Notes that give different --local files for one file of a
        //   repository each open their own;
        //   fails_when=one table keeps one local file per link for every Note and page, so the first Note's preview opens
        //   the file the second Note gave;
        //   seam=CodePreviews.startEditor records the file a press opens; the tables written as dw writes them (each Note's
        //   own, and local.tsv with the last pair); an editor that runs stands in through CodePreviews.runningApps;
        //   no_claim=the editor's own launcher and window (U480 holds its arguments);
        //   detail=two kept Notes that give different `--local` files for one file of a repository: each Note's pinned
        //   preview opens its own file, and so does a preview opened again from the first Note's row
        //   (`explain/code/local/note-<id>.tsv` before `local.tsv`)
        report.test("W62", "two kept Notes with different --local files for one link each open their own file") { expect in
            // Arrange: copies of the cached file in two places, the tables as two dw note --keep --local calls leave them
            startOver()
            _ = showPage(1)
            let key = "acme/shop@\(Fixture.commit):src/board/Board.tsx"
            let code = (try? String(contentsOfFile: "\(codeFilesDir)/0001.txt", encoding: .utf8)) ?? ""
            let one = "\(scratch)/vendor-one/Board.tsx", two = "\(scratch)/vendor-two/Board.tsx"
            for file in [one, two] {
                try? FileManager.default.createDirectory(atPath: (file as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
                try? code.write(toFile: file, atomically: true, encoding: .utf8)
            }
            let tables = "\(explainDir)/code/local"
            try? FileManager.default.createDirectory(atPath: tables, withIntermediateDirectories: true)
            try? "\(key)\t\(one)\n".write(toFile: "\(tables)/note-first.tsv", atomically: true, encoding: .utf8)
            try? "\(key)\t\(two)\n".write(toFile: "\(tables)/note-second.tsv", atomically: true, encoding: .utf8)
            try? "\(key)\t\(two)\n".write(toFile: "\(explainDir)/code/local.tsv", atomically: true, encoding: .utf8)
            var started: [String] = []
            let wiredApps = previews.runningApps, wiredStart = previews.startEditor
            previews.runningApps = { [unowned self] in self.anEditorThatRuns }
            previews.startEditor = { _, file, _ in
                started.append(file)
                return true
            }
            defer {
                previews.runningApps = wiredApps
                previews.startEditor = wiredStart
                for id in ["first", "second"] {
                    for name in ["\(id).json", "\(id).html", "\(id)-shown.json"] { try? FileManager.default.removeItem(atPath: "\(noteKeptDir)/\(name)") }
                }
                try? FileManager.default.removeItem(atPath: tables)
                try? FileManager.default.removeItem(atPath: "\(explainDir)/code/local.tsv")
                reach(within: 5) { !self.hud.notePanel.panel.isVisible }
                startOver()
            }
            let firstLink = "[Board.tsx](https://github.com/acme/shop/blob/\(Fixture.commit)/\(Fixture.board.href))"
            let secondLink = "[Board.tsx](https://github.com/acme/shop/blob/\(Fixture.commit)/src/board/Board.tsx#L10-L12)"

            // Act: each Note's preview pinned, then each one's editor button pressed
            keepNote("first", seq: 1, markdown: firstLink)
            let firstPreview = restOnTheOpenNotesLink(289...307)
            // A panel shows nothing once it is closed below: what each preview showed is read now
            let firstLines = firstPreview?.link?.lines
            if let firstPreview { press("Code preview をピン留め", in: firstPreview) }
            keepNote("second", seq: 2, markdown: secondLink)
            let secondPreview = restOnTheOpenNotesLink(10...12)
            let secondLines = secondPreview?.link?.lines
            if let secondPreview { press("Code preview をピン留め", in: secondPreview) }
            let fromFirst = firstPreview.flatMap { fileItsEditorOpens($0, { started }) }
            let fromSecond = secondPreview.flatMap { fileItsEditorOpens($0, { started }) }
            // The first Note's pin closed and its row opened again: its link's preview, opened anew, opens its file too
            if let firstPreview { press("Code preview を閉じる", in: firstPreview) }
            hud.notePanel.open("first")
            let reopened = reach(within: 5) { self.hud.notePanel.openID == "first" } ? restOnTheOpenNotesLink(289...307) : nil
            let reopenedLines = reopened?.link?.lines
            let fromReopened = reopened.flatMap { fileItsEditorOpens($0, { started }) }

            // Assert
            expect.equal(firstLines, 289...307, "the first Note's preview")
            expect.equal(secondLines, 10...12, "the second Note's preview")
            expect.equal(fromFirst, one, "the file the first Note's pinned preview opens")
            expect.equal(fromSecond, two, "the file the second Note's pinned preview opens")
            expect.equal(reopenedLines, 289...307, "the preview opened again from the first Note's row")
            expect.equal(fromReopened, one, "the file that preview opens")
        }
    }

    private func opensAgainUnderAReplacedNote() {
        // Value: protects=issue 176, point 4: a Note replaced under the pointer opens the preview of the same link
        //   without the pointer leaving it;
        //   fails_when=the hover keeps what it knew of the replaced Note's link, so the new Note's report of the same link
        //   before the next tick counts as the link already shown;
        //   seam=the Note panel's refresh (the replacement) and the new page's report of the link called in one turn of
        //   the run loop, the order a late main thread gives (a page reports only after the pointer moved on it);
        //   no_claim=how late the main thread runs on the owner's Mac;
        //   detail=a Note replaced under the pointer, whose page reports the same link before the HUD's next tick (the
        //   order a late main thread gives), opens the link's preview 0.3 s later without the pointer leaving the link
        //   (the Note-change callback starts the hover over, issue 176)
        report.test("W63", "a Note replaced under the pointer opens its preview without the pointer leaving the link") { expect in
            // Arrange: the preview of the link in Note "before" is open, and the pointer rests on the link
            startOver()
            _ = showPage(1)
            defer {
                clearNote()
                startOver()
            }
            let text = "[Board.tsx](https://github.com/acme/shop/blob/\(Fixture.commit)/\(Fixture.board.href))"
            showNote("before", markdown: text)
            let before = restOnTheOpenNotesLink(289...307)
            let href = "https://github.com/acme/shop/blob/\(Fixture.commit)/\(Fixture.board.href)"
            let box = previews.link?.1 ?? .zero

            // Act: dw replaces the Note; the panel takes the new Note and the new page reports the same link, all before
            // the HUD's next tick
            let data = (try? JSONSerialization.data(withJSONObject: ["id": "after", "markdown": text])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            let template = (try? String(contentsOfFile: "\(explainDir)/note-template.html", encoding: .utf8)) ?? ""
            try? template.replacingOccurrences(of: "<!--DW_DATA-->", with: data.replacingOccurrences(of: "<", with: "\\u003c"))
                .write(toFile: notePagePath, atomically: true, encoding: .utf8)
            try? "{\"id\": \"after\", \"title\": \"after\", \"width\": 420, \"seq\": 2, \"anchor\": [120, 160, 300, 40]}"
                .write(toFile: notePath, atomically: true, encoding: .utf8)
            hud.notePanel.refresh()
            let replaced = hud.notePanel.openID
            previews.linkChanged(href: href, rect: box, fromNote: true)
            letTicksRun()
            advance(0.31)
            let reopened = reach(within: 5) { self.previews.unpinned?.isDrawn == true && self.previews.unpinned?.link?.lines == 289...307 }

            // Assert
            expect.equal(before != nil, true, "the preview of Note before")
            expect.equal(replaced, "after", "the Note on the panel after the replacement")
            expect.isTrue(reopened, found: "no preview of the link 0.3 s after the replaced Note reported it",
                          expected: "the link's preview, with the pointer still on the link")
        }
    }

    private func opensAgainUnderAReloadedPage() {
        // Value: protects=issue 176, point 4 on the other surface: a page loaded under the pointer (written again, or the
        //   next one) opens the preview of the same link without the pointer leaving it;
        //   fails_when=the hover keeps what it knew of the page that went, so the new page's report of the same link before
        //   the next tick counts as the link already shown;
        //   seam=the Explainer's change (a page loaded) and the page's report of the link called in one turn of the run
        //   loop, the order a late main thread gives;
        //   no_claim=how late the main thread runs on the owner's Mac;
        //   detail=a page loaded into the Explainer under the pointer, which reports the same link before the HUD's
        //   next tick, opens the link's preview 0.3 s later without the pointer leaving the link
        //   (`CodePreviews.explainerChanged` starts the hover over, issue 176)
        report.test("W64", "a page loaded under the pointer opens its preview without the pointer leaving the link") { expect in
            // Arrange: the preview of a link on page 1 is open and the pointer rests on the link
            startOver()
            _ = showPage(1)
            defer { startOver() }
            let before = hover(Fixture.board)
            let told = previews.link

            // Act: the page is loaded again, and it reports the same link before the HUD's next tick
            previews.explainerChanged(pageLoaded: true)
            if let told { previews.linkChanged(href: "https://github.com/acme/shop/blob/\(Fixture.commit)/\(Fixture.board.href)", rect: told.1) }
            letTicksRun()
            advance(0.31)
            let reopened = reach(within: 5) { Fixture.board.isThe(self.previews.unpinned?.link) && self.previews.unpinned?.isDrawn == true }

            // Assert
            expect.equal(before != nil, true, "the preview before the page was loaded")
            expect.isTrue(reopened, found: "no preview of the link 0.3 s after the page reported it again",
                          expected: "the link's preview, with the pointer still on the link")
        }
    }

    private func opensItsOwnBesideAPinnedTwin() {
        // Value: protects=issue 176, point 2, with the same link in both Notes: the second Note's link opens a preview of
        //   its own beside the first Note's pinned preview of that link, and its editor button opens the file the second
        //   Note gave;
        //   fails_when=a pinned preview of the same file and lines counts as shown for every Note, so the second Note's
        //   link opens nothing and the only editor button there opens the file the first Note gave;
        //   why_new=W62's two Notes link different lines;
        //   seam=CodePreviews.startEditor records the file a press opens; the tables written as dw writes them (each Note's
        //   own, and local.tsv with the last pair); an editor that runs stands in through CodePreviews.runningApps;
        //   no_claim=the editor's own launcher and window (U480 holds its arguments);
        //   detail=two kept Notes that link the same lines with different `--local` files: the second Note's link opens
        //   a preview of its own beside the first Note's pinned one, and each preview's editor button opens its own
        //   Note's file (`CodePreviews.tick` counts a pinned preview as shown only for the Note or page it was opened
        //   from, issue 176)
        report.test("W65", "a Note's link that another Note's pinned preview shows opens its own preview and its own file") { expect in
            // Arrange: copies of the cached file in two places, the tables as two dw note --keep --local calls leave them
            startOver()
            _ = showPage(1)
            let key = "acme/shop@\(Fixture.commit):src/board/Board.tsx"
            let code = (try? String(contentsOfFile: "\(codeFilesDir)/0001.txt", encoding: .utf8)) ?? ""
            let one = "\(scratch)/vendor-one/Board.tsx", two = "\(scratch)/vendor-two/Board.tsx"
            for file in [one, two] {
                try? FileManager.default.createDirectory(atPath: (file as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
                try? code.write(toFile: file, atomically: true, encoding: .utf8)
            }
            let tables = "\(explainDir)/code/local"
            try? FileManager.default.createDirectory(atPath: tables, withIntermediateDirectories: true)
            try? "\(key)\t\(one)\n".write(toFile: "\(tables)/note-twin-a.tsv", atomically: true, encoding: .utf8)
            try? "\(key)\t\(two)\n".write(toFile: "\(tables)/note-twin-b.tsv", atomically: true, encoding: .utf8)
            try? "\(key)\t\(two)\n".write(toFile: "\(explainDir)/code/local.tsv", atomically: true, encoding: .utf8)
            var started: [String] = []
            let wiredApps = previews.runningApps, wiredStart = previews.startEditor
            previews.runningApps = { [unowned self] in self.anEditorThatRuns }
            previews.startEditor = { _, file, _ in
                started.append(file)
                return true
            }
            defer {
                previews.runningApps = wiredApps
                previews.startEditor = wiredStart
                for id in ["twin-a", "twin-b"] {
                    for name in ["\(id).json", "\(id).html", "\(id)-shown.json"] { try? FileManager.default.removeItem(atPath: "\(noteKeptDir)/\(name)") }
                }
                try? FileManager.default.removeItem(atPath: tables)
                try? FileManager.default.removeItem(atPath: "\(explainDir)/code/local.tsv")
                reach(within: 5) { !self.hud.notePanel.panel.isVisible }
                startOver()
            }
            let link = "[Board.tsx](https://github.com/acme/shop/blob/\(Fixture.commit)/\(Fixture.board.href))"

            // Act: the first Note's preview pinned; then the same link in the second Note, and each preview's editor button
            keepNote("twin-a", seq: 1, markdown: link)
            let firstPreview = restOnTheOpenNotesLink(289...307)
            if let firstPreview { press("Code preview をピン留め", in: firstPreview) }
            keepNote("twin-b", seq: 2, markdown: link)
            let secondPreview = restOnTheOpenNotesLink(289...307)
            let ownPreview = secondPreview != nil && secondPreview !== firstPreview
            let fromSecond = secondPreview.flatMap { fileItsEditorOpens($0, { started }) }
            let fromFirst = firstPreview.flatMap { fileItsEditorOpens($0, { started }) }

            // Assert
            expect.equal(firstPreview != nil, true, "the first Note's preview")
            expect.isTrue(ownPreview, found: "no preview of its own for the second Note's link",
                          expected: "a preview of the second Note's link beside the first Note's pinned one")
            expect.equal(fromSecond, two, "the file the second Note's preview opens")
            expect.equal(fromFirst, one, "the file the first Note's pinned preview opens")
        }
    }

    private func closesAtRestWithNoPage() {
        // Value: protects=a preview that follows the pointer goes once the pointer rests away from it, also with no
        //   Explainer page on screen and a page's link the last one the pointer was on;
        //   fails_when=the Explainer's report of its state, which comes on every tick, starts the hover's rest over, so the
        //   preview never goes (the rest is 0.4 s, the tick 0.25 s);
        //   why_new=W21 closes the previews with the cleared pages and no case rests the pointer once they are gone;
        //   seam=the Explainer's report called between the check's own ticks as its refresh calls it; the pages' index
        //   written empty as dw explain --clear leaves it, and written back;
        //   no_claim=the order of the HUD's two timers on the owner's Mac (the report comes between every two ticks here);
        //   detail=with no Explainer page on screen and a page's link the last one the pointer was on, a preview that
        //   follows the pointer goes after a 0.4 s rest away from it, though the Explainer reports its state between
        //   every two ticks (`CodePreviews.explainerChanged` starts no hover over then)
        report.test("W66", "with no page on screen a preview that follows the pointer goes once the pointer rests away from it") { expect in
            // Arrange: a Note's preview pinned, the pointer last on a page's link, then the pages cleared and the Note's
            // preview unpinned, so it follows the pointer
            startOver()
            _ = showPage(1)
            let pages = FileManager.default.contents(atPath: explainIndexPath)
            defer {
                clearNote()
                _ = pages.map { writeIndex($0) }
                reach(within: 5) { self.explainer.shown == 1 }
                startOver()
            }
            let text = "[Board.tsx](https://github.com/acme/shop/blob/\(Fixture.commit)/\(Fixture.board.href))"
            showNote("lone", markdown: text)
            let notePreview = restOnTheOpenNotesLink(289...307)
            if let notePreview { press("Code preview をピン留め", in: notePreview) }
            let pagePreview = hover(Fixture.card)
            let cleared = writeIndex(Data("{\"current\":0,\"pages\":[]}\n".utf8)) && reach(within: 5) { self.explainer.shown == 0 }
            if let notePreview { press("ピン留めを外す", in: notePreview) }
            let following = notePreview != nil && previews.unpinned === notePreview
            leave()

            // Act: the pointer rests away for 0.6 s, the Explainer saying its state between every two ticks
            for _ in 0..<4 {
                previews.explainerChanged(pageLoaded: false)
                advance(0.15)
            }
            let closed = reach(within: 2) { self.previews.unpinned == nil }

            // Assert
            expect.equal([notePreview != nil, pagePreview != nil, cleared], [true, true, true],
                         "the Note's preview, the page's preview and the pages cleared")
            expect.equal(following, true, "the Note's preview follows the pointer once unpinned")
            expect.isTrue(closed, found: "the preview still follows the pointer after a rest of 0.6 s away from it",
                          expected: "the preview gone after the 0.4 s rest")
        }
    }

    private func givesWayToTheOpenNotesOwn() {
        // Value: protects=issue 176, point 2: a preview that follows the pointer from one Note gives way, on the same link
        //   of the Note open now, to that Note's own preview, whose editor button opens the file that Note gave;
        //   fails_when=the preview that follows the pointer counts as showing the link for every Note, so it stays on the
        //   second Note's link and its editor button opens the file the first Note gave;
        //   why_new=W65 opens the second Note's link with the first Note's preview pinned, not following the pointer;
        //   seam=CodePreviews.startEditor records the file a press opens; the tables written as dw writes them (each Note's
        //   own, and local.tsv with the last pair); an editor that runs stands in through CodePreviews.runningApps;
        //   no_claim=the editor's own launcher and window (U480 holds its arguments);
        //   detail=a preview that follows the pointer from one Note gives way, on the same link of the Note open now,
        //   to that Note's own preview, whose editor button opens the file that Note gave (`CodePreviews.tick` counts
        //   the following preview as showing a link only for its own Note or page, issue 176)
        report.test("W67", "a preview that follows the pointer from another Note gives way to the open Note's own on the same link") { expect in
            // Arrange: copies of the cached file in two places, the tables as two dw note --keep --local calls leave them
            startOver()
            _ = showPage(1)
            let key = "acme/shop@\(Fixture.commit):src/board/Board.tsx"
            let code = (try? String(contentsOfFile: "\(codeFilesDir)/0001.txt", encoding: .utf8)) ?? ""
            let one = "\(scratch)/vendor-one/Board.tsx", two = "\(scratch)/vendor-two/Board.tsx"
            for file in [one, two] {
                try? FileManager.default.createDirectory(atPath: (file as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
                try? code.write(toFile: file, atomically: true, encoding: .utf8)
            }
            let tables = "\(explainDir)/code/local"
            try? FileManager.default.createDirectory(atPath: tables, withIntermediateDirectories: true)
            try? "\(key)\t\(one)\n".write(toFile: "\(tables)/note-follow-a.tsv", atomically: true, encoding: .utf8)
            try? "\(key)\t\(two)\n".write(toFile: "\(tables)/note-follow-b.tsv", atomically: true, encoding: .utf8)
            try? "\(key)\t\(two)\n".write(toFile: "\(explainDir)/code/local.tsv", atomically: true, encoding: .utf8)
            var started: [String] = []
            let wiredApps = previews.runningApps, wiredStart = previews.startEditor
            previews.runningApps = { [unowned self] in self.anEditorThatRuns }
            previews.startEditor = { _, file, _ in
                started.append(file)
                return true
            }
            defer {
                previews.runningApps = wiredApps
                previews.startEditor = wiredStart
                for id in ["follow-a", "follow-b"] {
                    for name in ["\(id).json", "\(id).html", "\(id)-shown.json"] { try? FileManager.default.removeItem(atPath: "\(noteKeptDir)/\(name)") }
                }
                try? FileManager.default.removeItem(atPath: tables)
                try? FileManager.default.removeItem(atPath: "\(explainDir)/code/local.tsv")
                reach(within: 5) { !self.hud.notePanel.panel.isVisible }
                startOver()
            }
            let link = "[Board.tsx](https://github.com/acme/shop/blob/\(Fixture.commit)/\(Fixture.board.href))"

            // Act: the first Note's preview pinned; the second Note opened; the first one's preview unpinned, so it follows
            // the pointer; then the pointer rests on the second Note's link, which is the same
            keepNote("follow-a", seq: 1, markdown: link)
            let firstPreview = restOnTheOpenNotesLink(289...307)
            if let firstPreview { press("Code preview をピン留め", in: firstPreview) }
            keepNote("follow-b", seq: 2, markdown: link)
            if let firstPreview { press("ピン留めを外す", in: firstPreview) }
            let followingBefore = previews.unpinned?.origin
            _ = restOnTheOpenNotesLink(289...307)
            let gaveWay = reach(within: 3) { self.previews.unpinned?.origin == "note-follow-b" && self.previews.unpinned?.isDrawn == true }
            let fromIt = gaveWay ? previews.unpinned.flatMap { fileItsEditorOpens($0, { started }) } : nil

            // Assert
            expect.equal(followingBefore, "note-follow-a", "the preview that follows the pointer once unpinned")
            expect.isTrue(gaveWay, found: "the preview on the second Note's link is \(previews.unpinned?.origin ?? "none")'s",
                          expected: "the second Note's own preview")
            expect.equal(fromIt, two, "the file its editor button opens")
        }
    }


    /// W68 clicks code links in an Explainer page and in a Note: the Board.tsx link with a file on this Mac, with the
    /// Code preview switched off and with no file, and the link of a file on this Mac whose preview shows a notice in
    /// place of the code.
    private func opensTheEditorAtAClick() {
        // Value: protects=a click on a code link whose file is on this Mac starts the first editor of the link's preview,
        //   at the line its rows moved to, from an Explainer page and from a Note, and opens no link; so does a click on a
        //   link whose preview shows a notice in place of the code, whose panel names that editor (at the link's own line);
        //   the same click opens the URL as the page wrote it and starts no editor with the Code preview setting off (no
        //   link is under the pointer then, though the file is on this Mac and PhpStorm runs), and with no file on this
        //   Mac; where the page and a Note each gave a file of its own for the link, a click in each opens
        //   that file and not the last one given (issue 176); with no row of local.tsv the file is the one of the
        //   worktree that worktrees.tsv names for the link's commit, though a clone of the repository has the file too; a
        //   click whose editor does not start opens no link and leaves the notice that the editor did not open for the
        //   Status bar; a click whose local rows no longer match the kept code starts the editor at the link's own line
        //   and leaves the warning that the place could not be confirmed, and only the notice of the failed start when
        //   the editor does not start;
        //   fails_when=a surface opens the browser as well as the editor or instead of it, no link is under the pointer
        //   when the click comes (the mouse-down a real click starts with, CodePreviews.mouseDown, included), the editor
        //   gets the link's own line and not the moved one, the first button of the preview is not the editor the click
        //   opens (an editor with no icon lost its button), a link with no file starts an editor, a click on a link whose
        //   preview shows a notice opens GitHub, a click starts an editor while the setting is off, a click looks the file up without
        //   the table of the Note or page the link was read from (the last file given opens), or the HUD leaves
        //   worktrees.tsv unread (another file name, or the table left out of its lookup) and the clone's file opens; or
        //   a click whose launcher answers false opens the browser, or says nothing; or the warning for rows that do not
        //   match is lost, or stands in place of the notice of an editor that did not start;
        //   why_new=W48 clicks the link while no editor runs and no row names a file, so its click can only open the browser;
        //   U482 hands CodeLink.localFile its rows as text and packages/dw reads the rows dw writes, so no case read
        //   worktrees.tsv through the HUD's own lookup;
        //   seam=CodePreviews.runningApps lists PhpStorm alone, with no icon, and CodePreviews.startEditor, Explainer.open
        //   and NotePanel.openLink keep what they were given (hold); every click is preceded by previews.mouseDown(), which
        //   the HUD's click watcher calls at the first thing of a real click (the watcher is off here, as in W48); the
        //   setting is switched off through the store, as W10 does, and the pointer is brought to the link with it off;
        //   local.tsv names a copy of the kept Board.tsx with three rows added at its top for Board.tsx and for
        //   src/status/missing.ts, whose entry in the index says that the commit has no such file; for the act of the
        //   own tables local/page-1.tsv and the Note's local/note-<id>.tsv, written as dw writes them, name copies with
        //   four and five rows added; for the act of the worktree's file and the act of an editor that does not start,
        //   worktrees.tsv names a folder that holds the copy with three rows, on the branch its row names, and clones.tsv a
        //   folder that holds the kept file; a launcher that records what it is asked and answers false stands for an editor
        //   that does not start; for the acts of the rows that do not match local.tsv names a copy of the kept file with its
        //   row 290 changed;
        //   no_claim=that an editor starts or that PhpStorm is installed, a click of the real pointer (P20 of
        //   scripts/hud-preview-pointer-check clicks a code link of a page and of a Note with it), and the link a
        //   switch of the setting clears while the pointer stays on it (W10 holds that the previews close); that dw
        //   writes the tables of a Note or a page (packages/dw holds them) and what an editor button of a pinned
        //   preview opens (W62, W65); for the act of the worktree's file, that dw writes such rows of worktrees.tsv (the act
        //   writes both tables itself: W74 clicks through dw's own);
        //   detail=a click on a code link, in an Explainer page and in a Note, starts the first editor of the link's
        //   preview at the line its rows moved to in the file on this Mac (`CodePreviews.openLinkInEditor`,
        //   `startEditor`: PhpStorm alone runs, with no icon, `local.tsv` names a copy of the kept Board.tsx with three
        //   rows added at its top: line 289 is 292) and opens no link, each click preceded by the mouse-down that a
        //   real click starts with (`CodePreviews.mouseDown()`); where the page and a Note each gave a file of its own
        //   for the link (`explain/code/local/page-1.tsv` and `local/note-<id>.tsv`, copies with four and five rows
        //   added), a click in each starts the editor with that file and not with the last one given (issue 176); on a
        //   link whose preview shows a notice in place of the code (`src/status/missing.ts` has the same copy, and its
        //   panel names the editor) it starts the editor at the link's own line (issue 215)
        report.test("W68", "a click on a code link starts the editor at the matched line from an Explainer page and from a Note, in the file the page or the Note gave before the last one given, in the worktree that has the link's commit before the clone, also when its preview shows no code, and with no file on this Mac or the Code preview off opens the link as the page wrote it") { expect in
            // Arrange: PhpStorm runs; the file is the kept Board.tsx with three rows added at its top
            startOver()
            _ = showPage(1)
            let board = Fixture.board, missing = Fixture.status("missing")
            func urlOf(_ link: FixtureLink) -> String { "https://github.com/acme/shop/blob/\(Fixture.commit)/\(link.href)" }
            let table = "\(explainDir)/code/local.tsv"
            let kept = (try? String(contentsOfFile: "\(codeFilesDir)/0001.txt", encoding: .utf8)) ?? ""
            let copy = "\(scratch)/Board-moved.tsx"
            try? ("// one\n// two\n// three\n" + kept).write(toFile: copy, atomically: true, encoding: .utf8)
            let copyPath = URL(fileURLWithPath: copy).resolvingSymlinksInPath().path
            // For the act of the worktree's file: a worktree at the link's commit and a clone of the repository, each with its
            // own Board.tsx
            let worktreeTable = "\(explainDir)/code/worktrees.tsv", cloneTable = "\(explainDir)/code/clones.tsv"
            let worktree = "\(scratch)/shop-worktree", clone = "\(scratch)/shop-clone"
            let tablesBefore = [worktreeTable, cloneTable].map { ($0, FileManager.default.contents(atPath: $0)) }
            // For the act of the own tables: the page's and a Note's own file, with four and five rows added
            let ownTables = "\(explainDir)/code/local"
            let copyOfPage = "\(scratch)/Board-of-page.tsx", copyOfNote = "\(scratch)/Board-of-note.tsx"
            // For the acts of the rows that do not match: the kept file with its row 290 changed
            let copyChanged = "\(scratch)/Board-changed.tsx"
            let running = previews.runningApps
            // PhpStorm runs and gives no icon: its button then has the generic one
            previews.runningApps = { [(bundleID: "com.jetbrains.PhpStorm", icon: { nil })] }
            // The launcher of the suite, which records and answers true. The two acts of an editor that does not start put
            // one that answers false in its place, and put this one back
            let launcher = previews.startEditor
            defer {
                settings.set("explain.codePreview", 1)
                previews.runningApps = running
                previews.startEditor = launcher
                try? FileManager.default.removeItem(atPath: table)
                try? FileManager.default.removeItem(atPath: ownTables)
                for file in [copy, copyOfPage, copyOfNote, copyChanged] { try? FileManager.default.removeItem(atPath: file) }
                // Each table as it was before the case: a file that was not there is removed
                for (path, before) in tablesBefore {
                    if let before { try? before.write(to: URL(fileURLWithPath: path), options: .atomic) } else { try? FileManager.default.removeItem(atPath: path) }
                }
                try? FileManager.default.removeItem(atPath: worktree)
                try? FileManager.default.removeItem(atPath: clone)
                clearNote()
                startOver()
            }
            let moved = EditorLaunch(editor: "PhpStorm", file: copyPath, line: 292)
            // The link of missing.ts names line 1, and the commit has no such file: there are no rows to look for
            let atFirstLine = EditorLaunch(editor: "PhpStorm", file: copyPath, line: 1)
            /// How many editors started and links opened so far (the page's, a Note's and a preview's header)
            func marked() -> [Int] { [launched.count, explainerOpened.count, noteOpened.count, opened.count] }
            /// What the surfaces did after `mark`: the editors started and the links the page, a Note and a preview opened
            func since(_ mark: [Int]) -> (editors: [EditorLaunch], page: [String], note: [String], previews: [String]) {
                (Array(launched.dropFirst(mark[0])), explainerOpened.dropFirst(mark[1]).map(\.absoluteString),
                 noteOpened.dropFirst(mark[2]).map(\.absoluteString), opened.dropFirst(mark[3]).map(\.absoluteString))
            }
            /// Click a link of the Explainer's page, and wait until the click has done something (started an editor or
            /// opened a link) and a moment more for a second thing. The mouse-down a real click starts with comes first
            func clickInPage(_ link: FixtureLink) {
                let before = marked()
                previews.mouseDown()
                explainer.evaluate("""
                (() => {
                  const link = [...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href').endsWith('\(link.href)'));
                  if (link) link.click();
                })()
                """)
                reach(within: 5) { marked() != before }
                spin(0.2)
            }
            /// Show a Note with the link, rest the pointer on it (the Note reports the link under the pointer), send the
            /// mouse-down and click it, and wait as clickInPage does. With the Code preview off the HUD keeps no link:
            /// `reported` is false then
            func clickInNote(_ id: String, _ link: FixtureLink, reported: Bool = true) -> Bool {
                guard showNote(id, markdown: "[\(link.path)](\(urlOf(link)))") else { return false }
                _ = noteAnswer("""
                  (() => {
                    const b = document.querySelector('#content a').getBoundingClientRect();
                    dwPointer(b.left + 1, b.top + 1);
                  })()
                  """)
                if reported {
                    guard reach({ link.isThe(self.previews.link?.0) }) else { return false }
                } else {
                    spin(0.3)
                }
                let before = marked()
                previews.mouseDown()
                _ = noteAnswer("document.querySelector('#content a').click()")
                reach(within: 5) { marked() != before }
                spin(0.2)
                return true
            }

            // Act: with a file on this Mac, from the page and then from a Note
            try? [board, missing].map { "acme/shop@\(Fixture.commit):\($0.path)\t\(copy)\n" }.joined()
                .write(toFile: table, atomically: true, encoding: .utf8)
            let atFile = marked()
            let panel = hover(board)
            let buttons = panel?.editorButtons.arrangedSubviews.compactMap(\.toolTip) ?? []
            clickInPage(board)
            startOver()
            let noteWithFile = clickInNote("click-with-file", board)
            let withFile = since(atFile)
            // Act: local.tsv still names the copy with three rows added, the last pair given; the page's own table and a
            // Note's own table each name another copy. From the page and then from that Note
            clearNote()
            startOver()
            try? ("// one\n// two\n// three\n// four\n" + kept).write(toFile: copyOfPage, atomically: true, encoding: .utf8)
            try? ("// one\n// two\n// three\n// four\n// five\n" + kept).write(toFile: copyOfNote, atomically: true, encoding: .utf8)
            try? FileManager.default.createDirectory(atPath: ownTables, withIntermediateDirectories: true)
            for (origin, file) in [("page-1", copyOfPage), ("note-click-own-file", copyOfNote)] {
                try? "acme/shop@\(Fixture.commit):\(board.path)\t\(file)\n".write(toFile: "\(ownTables)/\(origin).tsv", atomically: true, encoding: .utf8)
            }
            let atOwnFile = marked()
            hover(board)
            clickInPage(board)
            startOver()
            let noteWithOwnFile = clickInNote("click-own-file", board)
            let withOwnFile = since(atOwnFile)
            let movedInOwnFiles = [(copyOfPage, 293), (copyOfNote, 294)].map {
                EditorLaunch(editor: "PhpStorm", file: URL(fileURLWithPath: $0.0).resolvingSymlinksInPath().path, line: $0.1)
            }
            try? FileManager.default.removeItem(atPath: ownTables)
            // Act: the same file and editor with the Code preview off, the pointer brought to the link, from the page and then from a Note
            clearNote()
            startOver()
            settings.set("explain.codePreview", 0)
            let atOff = marked()
            explainer.evaluate(pointerScript(on: board, scroll: nil))
            spin(0.3)
            clickInPage(board)
            startOver()
            let noteWhileOff = clickInNote("click-while-off", board, reported: false)
            let whileOff = since(atOff)
            settings.set("explain.codePreview", 1)
            // Act: the file is on this Mac, but the preview shows a notice in place of the code, from the page and then from a Note
            clearNote()
            startOver()
            let atNotice = marked()
            let noticePanel = hover(missing)
            let noticeButtons = noticePanel?.editorButtons.arrangedSubviews.compactMap(\.toolTip) ?? []
            let noticeRows = noticePanel?.content?.notice ?? []
            clickInPage(missing)
            startOver()
            let noteWithNotice = clickInNote("click-with-notice", missing)
            let withNotice = since(atNotice)
            // Act: with no file on this Mac, from the page and then from a Note
            clearNote()
            try? FileManager.default.removeItem(atPath: table)
            startOver()
            let atNoFile = marked()
            hover(board)
            clickInPage(board)
            startOver()
            let noteWithoutFile = clickInNote("click-without-file", board)
            let withoutFile = since(atNoFile)
            // Act: still no row of local.tsv; worktrees.tsv names a folder for the link's commit and clones.tsv a folder for
            // the repository. The worktree's Board.tsx has the three rows added, the clone's is the kept file. From the page
            clearNote()
            startOver()
            for (folder, text) in [(worktree, "// one\n// two\n// three\n" + kept), (clone, kept)] {
                try? FileManager.default.createDirectory(atPath: "\(folder)/src/board", withIntermediateDirectories: true)
                try? text.write(toFile: "\(folder)/\(board.path)", atomically: true, encoding: .utf8)
            }
            // The worktree has the branch task checked out, as its row says
            try? FileManager.default.createDirectory(atPath: "\(worktree)/.git", withIntermediateDirectories: true)
            try? "ref: refs/heads/task\n".write(toFile: "\(worktree)/.git/HEAD", atomically: true, encoding: .utf8)
            try? "acme/shop@\(Fixture.commit)\t\(worktree)\trefs/heads/task\n".write(toFile: worktreeTable, atomically: true, encoding: .utf8)
            try? "acme/shop\t\(clone)\n".write(toFile: cloneTable, atomically: true, encoding: .utf8)
            let atWorktree = marked()
            hover(board)
            clickInPage(board)
            let inWorktree = since(atWorktree)
            let movedInWorktree = EditorLaunch(editor: "PhpStorm", file: URL(fileURLWithPath: "\(worktree)/\(board.path)").resolvingSymlinksInPath().path, line: 292)
            // Act: the same tables, and a launcher that is asked and does not start the editor. From the page
            startOver()
            previews.startEditor = { editor, file, line in
                _ = launcher(editor, file, line)
                return false
            }
            let atNoStart = marked()
            hover(board)
            clickInPage(board)
            let notStarted = since(atNoStart)
            let noStartNotice = hud.notePanel.noticeLine()
            previews.startEditor = launcher
            // Act: local.tsv names a copy whose row 290, one of the linked rows, was changed on this Mac. From the page
            startOver()
            var changedRows = kept.components(separatedBy: "\n")
            if changedRows.count > 289 { changedRows[289] = "// changed on this Mac" }
            try? changedRows.joined(separator: "\n").write(toFile: copyChanged, atomically: true, encoding: .utf8)
            try? "acme/shop@\(Fixture.commit):\(board.path)\t\(copyChanged)\n".write(toFile: table, atomically: true, encoding: .utf8)
            let atUnmatched = marked()
            hover(board)
            clickInPage(board)
            let unmatched = since(atUnmatched)
            let unmatchedNotice = hud.notePanel.noticeLine()
            let atLinkedLine = EditorLaunch(editor: "PhpStorm", file: URL(fileURLWithPath: copyChanged).resolvingSymlinksInPath().path, line: 289)
            // Act: the same file, and the launcher that does not start the editor. From the page
            startOver()
            previews.startEditor = { editor, file, line in
                _ = launcher(editor, file, line)
                return false
            }
            let atUnmatchedNoStart = marked()
            hover(board)
            clickInPage(board)
            let unmatchedNotStarted = since(atUnmatchedNoStart)
            let unmatchedNoStartNotice = hud.notePanel.noticeLine()
            previews.startEditor = launcher

            // Assert
            expect.equal(buttons, ["PhpStorm で開く"], "the first button of the preview")
            expect.equal([noteWithFile, noteWithOwnFile, noteWhileOff, noteWithNotice, noteWithoutFile], [true, true, true, true, true], "each Note showed and, with the Code preview on, the HUD reported its link under the pointer")
            expect.equal(withFile.editors, [moved, moved], "the editor, the file and the line of each start from the page and from a Note: the linked row 289, three rows lower")
            expect.equal([withFile.page, withFile.note, withFile.previews], [[], [], []], "links opened in the browser while the file was on this Mac (page, Note, preview header)")
            expect.equal(withOwnFile.editors, movedInOwnFiles, "the editor, the file and the line of each start where the page and the Note each gave a file of its own and local.tsv names another: the page's file, where the linked row 289 is four rows lower, and the Note's, five rows lower")
            expect.equal([withOwnFile.page, withOwnFile.note, withOwnFile.previews], [[], [], []], "links opened in the browser while the page and the Note each gave a file of its own (page, Note, preview header)")
            expect.equal(whileOff.editors, [], "editors started by a click with the Code preview off, though the file is on this Mac and PhpStorm runs")
            expect.equal([whileOff.page, whileOff.note, whileOff.previews], [[urlOf(board)], [urlOf(board)], []], "what the page's click, a Note's click and the preview's header opened with the Code preview off")
            expect.equal(noticeRows.last, "リンクをクリックすると PhpStorm で開きます", "the preview of the link whose code is not kept names the editor a click opens")
            expect.equal(noticeButtons, ["PhpStorm で開く"], "the preview of that link lists the editor: the file is on this Mac")
            expect.equal(withNotice.editors, [atFirstLine, atFirstLine], "the editor, the file and the line of each start from the page and from a Note for the link whose preview shows a notice: the link's own line")
            expect.equal([withNotice.page, withNotice.note, withNotice.previews], [[], [], []], "links opened in the browser by those clicks (page, Note, preview header)")
            expect.equal(withoutFile.editors, [], "editors started by a click with no file on this Mac")
            expect.equal([withoutFile.page, withoutFile.note, withoutFile.previews], [[urlOf(board)], [urlOf(board)], []], "what the page's click, a Note's click and the preview's header opened with no file")
            expect.equal(inWorktree.editors, [movedInWorktree], "the editor, the file and the line of a start from the page with a row of worktrees.tsv, while a clone has the file too: the worktree's file, where the linked row 289 is three rows lower")
            expect.equal([inWorktree.page, inWorktree.note, inWorktree.previews], [[], [], []], "links opened in the browser while the worktree had the file (page, Note, preview header)")
            expect.equal(notStarted.editors, [movedInWorktree], "what the launcher was asked for by a click whose editor then did not start")
            expect.equal([notStarted.page, notStarted.note, notStarted.previews], [[], [], []], "links opened in the browser by a click whose editor did not start (page, Note, preview header)")
            expect.equal(noStartNotice, "PhpStorm で開けませんでした", "the notice for the Status bar after a click whose editor did not start")
            expect.equal(unmatched.editors, [atLinkedLine], "the editor, the file and the line of a start whose local rows do not match the kept code: the link's own first line")
            expect.equal([unmatched.page, unmatched.note, unmatched.previews], [[], [], []], "links opened in the browser by a click whose local rows do not match (page, Note, preview header)")
            expect.equal(unmatchedNotice, "手元のコードと一致する位置を確認できません。リンクの 289 行目を開きます", "the warning for the Status bar after that start")
            expect.equal(unmatchedNotStarted.editors, [atLinkedLine], "what the launcher was asked for by the same click when the editor then did not start")
            expect.equal([unmatchedNotStarted.page, unmatchedNotStarted.note, unmatchedNotStarted.previews], [[], [], []], "links opened in the browser by that click (page, Note, preview header)")
            expect.equal(unmatchedNoStartNotice, "PhpStorm で開けませんでした", "the notice for the Status bar when the rows do not match and the editor did not start: the failed start alone")
        }
    }

    /// The window numbers the window server lists in front of a window.
    private func numbersAbove(_ window: NSWindow) -> [Int] {
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenAboveWindow], CGWindowID(window.windowNumber)) as? [[String: Any]] else { return [] }
        return list.compactMap { ($0[kCGWindowNumber as String] as? NSNumber)?.intValue }
    }

    private func showsCursorsFromAlwaysActiveAreas() {
        // Value: protects=issue 84, an edge of a panel could be dragged but the pointer never showed it: cursor rects work
        //   only in the key window of the active app, which a HUD panel never is. Every resize handle and grip of the bar,
        //   the Explainer, the Mirror and a code preview sets its cursor from a tracking area that is always active and
        //   hears the pointer's moves;
        //   fails_when=HoverCursorView's tracking area loses .activeAlways (active in the key window only), a handle sets
        //   its cursor from cursor rects again, or a surface has no handles;
        //   why_new=W55 of the acting check hands the bar's handle its events, which an area of any kind would take;
        //   seam=the views' own trackingAreas, each view asked to set them up as AppKit asks it (a hidden Mirror is never
        //   asked otherwise);
        //   no_claim=the cursor the window server shows while another app is active (P15)
        report.test("W50", "every edge and grip of the bar, the Explainer, the Mirror and a code preview shows its cursor from a tracking area that works while another app is active") { expect in
            // Arrange: a code preview made, so its grips exist
            startOver()
            _ = hover(Fixture.board)
            let surfaces: [(String, NSView?)] = [("the bar", hud.panel.contentView), ("the Explainer", explainer.panel.contentView), ("the Mirror", hud.mirror.contentView)]
                + previews.panels.prefix(1).map { ("a code preview", $0.panel.contentView) }
            var counted: [String: Int] = [:]
            // Act & Assert: each handle's own tracking area
            for (name, root) in surfaces {
                for view in views(HoverCursorView.self, in: root) {
                    view.updateTrackingAreas()
                    let always = view.trackingAreas.contains { $0.owner === view && $0.options.contains(.activeAlways) && $0.options.contains(.mouseMoved) }
                    expect.isTrue(always, found: "\(name): a \(type(of: view)) with tracking areas \(view.trackingAreas.map { $0.options.rawValue })",
                                  expected: "one that is always active and hears moves")
                    counted[name, default: 0] += 1
                }
            }
            let edges = views(EdgeResizeHandle.self, in: previews.panels.first?.panel.contentView).map(\.edges.rawValue).sorted()
            startOver()
            // Assert: the handles were there to ask (eight edges and a grip on a panel, two grips on a code preview; two edges, a
            // corner and a grip on the bar)
            let least: [(String, Int)] = [("the bar", 4), ("the Explainer", 9), ("the Mirror", 9), ("a code preview", 10)]
            for (name, count) in least {
                expect.isTrue((counted[name] ?? 0) >= count, found: "\(counted[name] ?? 0) handles read on \(name)", expected: "\(count) or more")
            }
            expect.equal(edges, [1, 2, 4, 5, 6, 8, 9, 10], "the edges of the code preview's handles: left 1, right 2, bottom 4, top 8, a corner their sum")
        }
    }

    private func drawsOneOutlineWidth() {
        // Value: protects=issue 84, the outlines of the panels were two or three points thick and each one different: the
        //   bar, the Explainer, the Note panel, the Mirror, the Dialog, the settings card and a code preview draw their
        //   outline one point wide;
        //   fails_when=the outline of one of these surfaces is not one point wide;
        //   why_new=no case read an outline's width;
        //   seam=the layers of the surfaces' own root views, as the surfaces set them;
        //   no_claim=the outlines' colours (they tell the surfaces apart), and the Key display (no outline);
        //   detail=the bar, the Explainer, the Note panel, the Mirror, the Dialog, the settings card and a code
        //   preview draw their outline one point wide (`surfaceBorderWidth`)
        report.test("W51", "every surface draws its outline one point wide") { expect in
            // Arrange: a code preview made, so its panel exists
            startOver()
            _ = hover(Fixture.board)
            let layers: [(String, CALayer?)] = [("the bar", hud.box.layer), ("the Explainer", explainer.panel.contentView?.layer),
                                                ("the Note panel", hud.notePanel.panel.contentView?.layer), ("the Mirror", hud.mirrorRoot.layer),
                                                ("the Dialog", hud.dialog.panel.contentView?.layer),
                                                ("the settings card", hud.settingsCard.list?.window?.contentView?.layer)]
                + previews.panels.prefix(1).map { ("a code preview", $0.panel.contentView?.layer) }
            // Act
            let widths = layers.map { ($0.0, $0.1?.borderWidth) }
            startOver()
            // Assert
            expect.equal(widths.count, 7, "surfaces read")
            for (name, width) in widths {
                expect.equal(width, 1, "the width of \(name)'s outline")
            }
        }
    }

    private func sendsTheDialogBehindAtAClick() {
        // Value: protects=issue 84, the Dialog stayed over the page being read: a click in the Explainer sends a Dialog
        //   that covers the page behind it (the Explainer's level, ordered under it), and it stays there at the next
        //   refresh; a new question puts the Dialog above every window again;
        //   fails_when=the Explainer's panel does not call onMouseDown (HUD.tuckDialog) at a click, tuckDialog leaves the Dialog at
        //   the status bar's level, or a new question leaves it behind;
        //   why_new=U264 holds the Dialog button's press on a Dialog behind the page, not the click that sends it there;
        //   seam=a mouse-down handed to the Explainer's panel (ReadingPanel.sendEvent, the path of every click in it) at a
        //   point of its window no view lies under; ask.json and ask-position written as dw ask and a drag leave them; the
        //   order read from the window server;
        //   no_claim=the other ways back on top (the Dialog or the Dialog button clicked, the Explainer closed, moved off or
        //   covered), and a click by the real pointer;
        //   detail=a new question puts the Dialog at the status bar's level again (`HUD.tuckDialog`, `HUD.raiseDialog`)
        report.test("W52", "a click in the Explainer sends a Dialog that covers the page behind it, and a new question puts the Dialog on top again") { expect in
            // Arrange: page 1 in front, and a question whose Dialog the user dropped over the page
            startOver()
            _ = showPage(1)
            explainer.bringToFront()
            let page = explainer.panel.frame
            try? "\((page.midX - 150).rounded()),\(page.midY.rounded())".write(toFile: dialogPositionPath, atomically: true, encoding: .utf8)
            try? "{\"id\": \"tuck-1\", \"text\": \"確認の質問\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
            let opened = reach(within: 5) { self.hud.dialog.panel.isVisible && self.hud.dialog.id == "tuck-1" && self.hud.dialog.panel.frame.intersects(self.explainer.panel.frame) }
            let levelBefore = hud.dialog.panel.level
            // Act: a click in the Explainer, through its panel's own event path
            if let down = NSEvent.mouseEvent(with: .leftMouseDown, location: NSPoint(x: -20, y: -20), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                             windowNumber: explainer.panel.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1) {
                explainer.panel.sendEvent(down)
            }
            let levelBehind = hud.dialog.panel.level
            // The window server lists the new order a moment after the click: waited for, not read in the same instant
            // (read at once it was the old order once in the VM)
            let pageOverDialog = reach(within: 2) { self.numbersAbove(self.hud.dialog.panel).contains(self.explainer.panel.windowNumber) }
            spin(0.3)
            let stillBehind = hud.dialog.isTucked
            // Act: a new question
            try? "{\"id\": \"tuck-2\", \"text\": \"次の確認\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
            let raised = reach(within: 5) { self.hud.dialog.id == "tuck-2" && !self.hud.dialog.isTucked }
            let levelAfter = hud.dialog.panel.level
            let pageOverDialogAfter = !reach(within: 2) { !self.numbersAbove(self.hud.dialog.panel).contains(self.explainer.panel.windowNumber) }
            try? FileManager.default.removeItem(atPath: dialogPath)
            try? FileManager.default.removeItem(atPath: dialogPositionPath)
            hud.resetDialogPosition()
            reach { !self.hud.dialog.panel.isVisible }
            // Assert
            expect.equal(opened, true, "the Dialog on screen over the page")
            expect.equal(levelBefore, .statusBar, "the Dialog's level before the click")
            expect.equal(levelBehind, explainer.panel.level, "the Dialog's level after a click in the Explainer")
            expect.equal(pageOverDialog, true, "the Explainer listed in front of the Dialog after the click")
            expect.equal(stillBehind, true, "the Dialog behind the page at the next refresh")
            expect.equal(raised, true, "the Dialog on top for the next question")
            expect.equal(levelAfter, .statusBar, "the Dialog's level for the next question")
            expect.equal(pageOverDialogAfter, false, "the Explainer listed in front of the Dialog for the next question")
        }
    }

    private func copiesFromAPageAndANote() {
        // Value: protects=issue 84, text selected in the Explainer could be copied from its context menu but Command-C did
        //   nothing (a reading panel never takes the keyboard): with text selected in an Explainer page, the reader's
        //   last click in it and the pointer on it, the HUD takes Command-C and copies the selection; the same in a Note;
        //   and it gives the key back once nothing is selected;
        //   fails_when=the Explainer's or the Note's selection is left out of the surfaces Command-C copies from
        //   (HUD.pageSelections), its page's reports do not reach it, or canCopy no longer asks the pointer;
        //   why_new=W33, W36, W47 and P2 copy from a code preview, never from a page or a Note, the surface of the incident;
        //   seam=a selection made by the page's own Range API; the panel's PageSelection told the click was inside (the
        //   watcher of clicks is off in this check) and given a pointer on the panel and the check's own pasteboard; the
        //   hot key's own action, as Command-C runs it;
        //   no_claim=a real Command-C (P2 sends one to a code preview) and a selection dragged with the pointer
        report.test("W53", "with text selected in an Explainer page or a Note and the pointer on it, the HUD takes Command-C and copies the selection") { expect in
            // Arrange: page 1 in front, nothing else over it
            startOver()
            _ = showPage(1)
            explainer.bringToFront()
            let selectScript = """
            (() => {
              const p = document.querySelector('#content p') || document.querySelector('p');
              if (!p) return '';
              const range = document.createRange();
              range.selectNodeContents(p);
              const selection = getSelection();
              selection.removeAllRanges();
              selection.addRange(range);
              return String(selection);
            })()
            """
            let pageSelection = explainer.selection
            let onPage = NSPoint(x: explainer.panel.frame.midX, y: explainer.panel.frame.maxY - 120)
            pageSelection.pointer = { onPage }
            pageSelection.pasteboard = { [unowned self] in self.previews.pasteboard }
            pageSelection.clicked(inside: true)
            previews.pasteboard.clearContents()
            // Act: text selected in the page
            let pageText = pageAnswer(selectScript)
            let pageTakesKey = reach { self.hud.updateCopyHotKey(); return self.hud.copyHotKey.isEnabled }
            hud.copyHotKey.onPress?()
            let pageCopied = clipboard
            // The pointer leaves the page with the text still selected, then comes back
            let offPage = NSPoint(x: explainer.panel.frame.minX - 200, y: explainer.panel.frame.minY - 200)
            pageSelection.pointer = { offPage }
            let pageGivesKeyAway = reach { self.hud.updateCopyHotKey(); return !self.hud.copyHotKey.isEnabled }
            pageSelection.pointer = { onPage }
            let pageTakesKeyBack = reach { self.hud.updateCopyHotKey(); return self.hud.copyHotKey.isEnabled }
            _ = pageAnswer("getSelection().removeAllRanges(), ''")
            let pageGivesKey = reach { self.hud.updateCopyHotKey(); return !self.hud.copyHotKey.isEnabled }
            pageSelection.pointer = { NSEvent.mouseLocation }
            // Arrange: a Note with a paragraph
            let shown = showNote("copy-note", markdown: "Command-C でこの段落を写せます。")
            let rendered = shown && reach(within: 5) { !self.noteAnswer("(document.querySelector('p') || {}).textContent || ''").isEmpty }
            let noteSelection = hud.notePanel.selection
            let onNote = NSPoint(x: hud.notePanel.panel.frame.midX, y: hud.notePanel.panel.frame.midY)
            noteSelection.pointer = { onNote }
            noteSelection.pasteboard = { [unowned self] in self.previews.pasteboard }
            noteSelection.clicked(inside: true)
            previews.pasteboard.clearContents()
            // Act: text selected in the Note
            let noteText = noteAnswer(selectScript)
            let noteTakesKey = reach { self.hud.updateCopyHotKey(); return self.hud.copyHotKey.isEnabled }
            hud.copyHotKey.onPress?()
            let noteCopied = clipboard
            // The same for the Note: the pointer away, the text still selected, and back
            let offNote = NSPoint(x: hud.notePanel.panel.frame.minX - 200, y: hud.notePanel.panel.frame.minY - 200)
            noteSelection.pointer = { offNote }
            let noteGivesKeyAway = reach { self.hud.updateCopyHotKey(); return !self.hud.copyHotKey.isEnabled }
            noteSelection.pointer = { onNote }
            let noteTakesKeyBack = reach { self.hud.updateCopyHotKey(); return self.hud.copyHotKey.isEnabled }
            _ = noteAnswer("getSelection().removeAllRanges(), ''")
            let noteGivesKey = reach { self.hud.updateCopyHotKey(); return !self.hud.copyHotKey.isEnabled }
            noteSelection.pointer = { NSEvent.mouseLocation }
            clearNote()
            // Assert
            expect.isTrue(!pageText.isEmpty, found: "no text selected in page 1", expected: "a paragraph of page 1 selected")
            expect.equal(pageTakesKey, true, "the HUD takes Command-C with text selected in the page and the pointer on it")
            expect.equal(pageCopied, pageText, "what Command-C put on the pasteboard from the page")
            expect.equal([pageGivesKeyAway, pageTakesKeyBack], [true, true], "the HUD gives Command-C back while the pointer is off the page with its text selected, and takes it again when the pointer returns")
            expect.equal(pageGivesKey, true, "the HUD gives Command-C back once nothing is selected in the page")
            expect.equal([shown, rendered], [true, true], "the Note shown with its paragraph")
            expect.equal(noteText, "Command-C でこの段落を写せます。", "the text selected in the Note")
            expect.equal(noteTakesKey, true, "the HUD takes Command-C with text selected in the Note and the pointer on it")
            expect.equal(noteCopied, "Command-C でこの段落を写せます。", "what Command-C put on the pasteboard from the Note")
            expect.equal([noteGivesKeyAway, noteTakesKeyBack], [true, true], "the same for the Note: Command-C given back with the pointer off it, taken again when the pointer returns")
            expect.equal(noteGivesKey, true, "the HUD gives Command-C back once nothing is selected in the Note")
        }
    }

    private func litsTheBookButtonOnlyInSight() {
        // Value: protects=issue 84, the Explainer button stayed lit while the Explainer was out of sight behind an app's window:
        //   it is lit while the page is before the reader, unlit once a window of another process lies over the panel
        //   (explain.visible still on), and a press brings the covered panel forward, lit again, without closing it;
        //   fails_when=HUD.refresh lights the button from the switch (explain.visible) again, or a press on the unlit
        //   button closes the covered panel instead of bringing it forward (HUD.toggleExplainer);
        //   why_new=no case read the Explainer button;
        //   seam=a plain window of another process (this program in its --cover form, Explainer.isCovered counts other
        //   processes only) over the panel; the button's own action (performClick);
        //   no_claim=another desktop (no case switches desktops), and the Mirror button's rule for a Mirror on another desktop;
        //   detail=the Explainer button is lit while the Explainer is in sight, unlit while a window of another process (the
        //   check's program as `--cover`) lies over it with `explain.visible` still on, and a press brings the panel
        //   forward, lit, without closing it (`Explainer.isInSight`, `HUD.toggleExplainer`)
        report.test("W54", "the Explainer button is lit while the Explainer is in sight, unlit while another app's window covers it, and a press brings the panel forward lit") { expect in
            // Arrange: page 1 in front and in sight
            startOver()
            _ = showPage(1)
            explainer.bringToFront()
            let inSight = reach { self.explainer.isInSight && self.hud.explainerButton.isActive }
            // Act: a window of another process over the panel
            let frame = explainer.panel.frame
            let cover = Process()
            let output = Pipe()
            cover.executableURL = URL(fileURLWithPath: Bundle.main.executablePath ?? CommandLine.arguments[0])
            cover.arguments = [scratch, "--cover", "\(frame.minX)", "\(frame.minY)", "\(frame.width)", "\(frame.height)", "\(ProcessInfo.processInfo.processIdentifier)"]
            cover.standardOutput = output
            let started = (try? cover.run()) != nil
            let coveredSeen = started && reach(within: 10) { !self.explainer.isInSight }
            let unlit = reach { !self.hud.explainerButton.isActive }
            let switchedOn = settings.isOn("explain.visible")
            // Act: the unlit button pressed
            hud.explainerButton.performClick(nil)
            let forward = reach { self.explainer.isInSight && self.hud.explainerButton.isActive }
            let stillOn = settings.isOn("explain.visible") && explainer.panel.isVisible
            if cover.isRunning { cover.terminate() }
            reach { !cover.isRunning }
            // Assert
            expect.equal(inSight, true, "the button lit with page 1 in sight")
            expect.equal([started, coveredSeen], [true, true], "the cover window started and lay over the Explainer")
            expect.equal([unlit, switchedOn], [true, true], "the button unlit, and explain.visible still on, while the window covers the panel")
            expect.equal(forward, true, "the panel in sight and the button lit after a press")
            expect.equal(stillOn, true, "the Explainer still on screen after the press")
        }
    }

    /// Hold the Explainer button's window query while WebKit draws the next Explainer page.
    private func loadsAPageDuringAWindowQuery() {
        // Value: protects=issue 80, a slow window server cannot block a page's render report;
        //   fails_when=refresh blocks the main thread or queues another query while one waits;
        //   seam=the window list waits for the test to release it; no_claim=launch time or VM speed;
        //   detail=WebKit reports the next Explainer page while the Explainer button waits for one window list
        //   (`Explainer.refreshBookButton`)
        report.test("W59", "the Explainer renders another page while the Explainer button waits for the window server") { expect in
            // Arrange
            startOver()
            _ = showPage(1)
            try? FileManager.default.removeItem(atPath: explainRenderedPath)
            let original = explainer.overlappingWindows
            let started = DispatchSemaphore(value: 0)
            let release = DispatchSemaphore(value: 0)
            let finished = DispatchSemaphore(value: 0)
            explainer.overlappingWindows = { _, _ in
                started.signal()
                // A synchronous lookup must fail the check without hanging the HUD.
                if !Thread.isMainThread { _ = release.wait(timeout: .now() + 10) }
                finished.signal()
                return []
            }
            defer {
                self.explainer.overlappingWindows = original
                release.signal()
                _ = self.showPage(1)
            }
            // Act
            let waiting = reach { started.wait(timeout: .now()) == .success }
            let rendered = showPage(2) && reach {
                guard let data = FileManager.default.contents(atPath: explainRenderedPath),
                      let report = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
                return report["page"] as? Int == 2
            }
            // Assert
            expect.equal(waiting && rendered, true, "page 2 rendered during the query")
            expect.equal(finished.wait(timeout: .now()) == .timedOut, true, "the query still waited")
            expect.equal(started.wait(timeout: .now()) == .timedOut, true, "one query at a time")
        }
    }

    /// Send two render reports from the same page with the Explainer closed, then open.
    private func timesOnlyAnOpenExplainer() {
        // Value: protects=issue 80, dw timing counts a restored page only when the panel is open;
        //   fails_when=a hidden render leaves a timing mark or loses its per-build report;
        //   seam=the Explainer's own WebKit message handler and timing files; no_claim=window coverage or launch time;
        //   detail=A hidden Explainer confirms the build without a render mark in `timing/pages/`
        report.test("W60", "a hidden Explainer confirms its build without counting a first page in dw timing") { expect in
            // Arrange
            startOver()
            _ = showPage(1)
            let timing = "\(scratch)/timing"
            try? FileManager.default.createDirectory(atPath: timing, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(atPath: timing) }
            // Act
            settings.set("explain.visible", 0)
            let closed = reach { !self.explainer.panel.isVisible }
            _ = pageAnswer("window.webkit.messageHandlers.dw.postMessage({type:'rendered',page:1,buildId:'600',diagrams:0,errors:[]})")
            let confirmed = reach { exists("\(explainRenderedDir)/600.json") }
            settings.set("explain.visible", 1)
            let open = reach { self.explainer.panel.isVisible }
            _ = pageAnswer("window.webkit.messageHandlers.dw.postMessage({type:'rendered',page:1,buildId:'601',diagrams:0,errors:[]})")
            let timed = reach { exists("\(timing)/pages/601") }
            // Assert
            expect.equal([closed, confirmed], [true, true], "the closed panel still confirmed its build")
            expect.equal([open, timed], [true, true], "the open panel left a timing mark")
            expect.equal(exists("\(timing)/pages/600"), false, "the closed panel left no timing mark")
        }
    }

    private func keepsANumberInATableOnOneLine() {
        // Value: protects=issue 84, a line number in a table of a Note was split over two lines (10 over 5): in an Explainer
        //   page and in a Note a cell that holds 105 beside a long identifier keeps it on one line, while the identifier's
        //   cell wraps or scrolls; the same table with cells that break anywhere splits 105, so the table is narrow enough
        //   to show the incident;
        //   fails_when=th, td lose overflow-wrap: break-word in explainer/page.html or explainer/note.html, and the page's
        //   overflow-wrap: anywhere lets the column shrink to a character or two;
        //   why_new=the HUD golden compares #content and block counts, not layout;
        //   seam=the HUD's own web views with the templates as dw builds them: a table put into page 1's #content as the
        //   page wraps one (.table-wrap), and a Note from explainer/note.html with a Markdown table; line boxes counted by
        //   the page's Range API;
        //   no_claim=a Handout (its own render), and how wide the column is
        report.test("W55", "a number in a table cell of an Explainer page or a Note stays on one line beside a long identifier") { expect in
            // Arrange: page 1 in front
            startOver()
            _ = showPage(1)
            let identifier = String(repeating: "veryLongIdentifier", count: 20)
            /// Line boxes of the cell holding 105 as the page lays it out, then with its table's cells breaking anywhere.
            let measure = """
            (() => {
              const cell = [...document.querySelectorAll('td')].find(c => c.textContent.trim() === '105');
              if (!cell) return '';
              const lines = () => { const range = document.createRange(); range.selectNodeContents(cell); return range.getClientRects().length; };
              const asLaidOut = lines();
              for (const c of cell.closest('table').querySelectorAll('th, td')) c.style.overflowWrap = 'anywhere';
              const anywhere = lines();
              for (const c of cell.closest('table').querySelectorAll('th, td')) c.style.overflowWrap = '';
              return asLaidOut + ',' + anywhere;
            })()
            """
            // Act: the table in the page
            _ = pageAnswer("""
            (() => {
              const wrap = document.createElement('div');
              wrap.className = 'table-wrap';
              wrap.id = 'check-table';
              wrap.innerHTML = '<table><thead><tr><th>行</th><th>名前</th></tr></thead><tbody><tr><td>105</td><td>\(identifier)</td></tr></tbody></table>';
              document.getElementById('content').appendChild(wrap);
              return '';
            })()
            """)
            let inPage = pageAnswer(measure).split(separator: ",").compactMap { Int($0) }
            _ = pageAnswer("(document.getElementById('check-table') || { remove() {} }).remove(), ''")
            // Act: the table in a Note
            let shown = showNote("table-note", markdown: "| 行 | 名前 |\n| --- | --- |\n| 105 | \(identifier) |\n")
            let rendered = shown && reach(within: 5) { !self.noteAnswer(measure).isEmpty }
            let inNote = noteAnswer(measure).split(separator: ",").compactMap { Int($0) }
            clearNote()
            // Assert
            expect.equal(inPage.first, 1, "line boxes of 105 in the page's table")
            expect.isTrue((inPage.last ?? 0) >= 2, found: "\(inPage.last ?? 0) line boxes with the cells breaking anywhere in the page",
                          expected: "two or more: the table is narrow enough for the case to show a split")
            expect.equal([shown, rendered], [true, true], "the Note shown with its table")
            expect.equal(inNote.first, 1, "line boxes of 105 in the Note's table")
            expect.isTrue((inNote.last ?? 0) >= 2, found: "\(inNote.last ?? 0) line boxes with the cells breaking anywhere in the Note",
                          expected: "two or more: the table is narrow enough for the case to show a split")
        }

        // Value: protects=issue 84, the pointer stayed an arrow over the edges and grips of the HUD's panels: at launch
        //   the HUD tells the window server that it sets the pointer's shape while another app is active (the
        //   connection property SetsCursorInBackground); without it no handle's cursor shows, as the HUD is in the
        //   background all the time but while the user types in the Mirror;
        //   fails_when=the call at launch goes (allowCursorInBackground), or the property is set for another connection;
        //   seam=the window server's own record of the property, read back with CGSCopyConnectionProperty, which is
        //   looked up at run time like the call that sets it;
        //   no_claim=the shape the pointer takes on screen: P15 reads that, on a real Mac only (a VM and a CI runner
        //   give a resting pointer no hover: P1 fails there the same way)
        report.test("W56", "the HUD has told the window server that it sets the pointer's shape while another app is active") { expect in
            // Arrange
            typealias MainConnection = @convention(c) () -> Int32
            typealias CopyConnectionProperty = @convention(c) (Int32, Int32, CFString, UnsafeMutablePointer<Unmanaged<CFTypeRef>?>) -> Int32
            guard let image = dlopen(nil, RTLD_LAZY), let mainConnection = dlsym(image, "CGSMainConnectionID"),
                  let copyProperty = dlsym(image, "CGSCopyConnectionProperty") else {
                expect.isTrue(false, found: "CGSMainConnectionID or CGSCopyConnectionProperty is not in this system", expected: "both, as on macOS 26")
                return
            }
            let connection = unsafeBitCast(mainConnection, to: MainConnection.self)()
            var value: Unmanaged<CFTypeRef>?
            // Act
            let status = unsafeBitCast(copyProperty, to: CopyConnectionProperty.self)(connection, connection, "SetsCursorInBackground" as CFString, &value)
            let allowed = (value?.takeRetainedValue() as? Bool) ?? false
            // Assert
            expect.equal(status, 0, "the window server's answer to the read")
            expect.equal(allowed, true, "SetsCursorInBackground of the HUD's own connection")
        }
    }
}
