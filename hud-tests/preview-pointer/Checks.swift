// Real-pointer assertions (P1 to P4) for the Code preview (issue #17), P15 for the cursor of the HUD's edges
// while another app is active (issue 84), P20 for a click on a code link, which opens its file in the editor
// (issue 202), P21 and P22 for such a click on a link that came under a pointer at rest (issue 218), and P23 for a drag of a
// preview's border (issue 317).
//
// Unlike hud-tests/preview/, none of the HUD's seams that read the pointer, the clock, the buttons or the
// keyboard are replaced: CodePreviews reads the real pointer (NSEvent.mouseLocation), real system clock and real
// mouse buttons, copyHotKey is the real Command-C Carbon hot key, and the copy button writes NSPasteboard.general.
// Every pointer move, drag, release, click and Command-C goes through CGEvent (.cghidEventTap) and the macOS window
// server while an inert backdrop catches any event outside the scratch HUD. Only what would start an editor or open
// a browser is held back: it records what it was asked for (holdBackLinksAndEditors).
import AppKit
import WebKit
@testable import StatusHUD

/// One start of an editor that the check held back: which editor, the file it was given and the line.
///
/// Not private, so that a failed line prints it by name (a private type prints as "(unknown context)").
struct EditorLaunch: Equatable {
    let editor: String
    let file: String
    let line: Int
}

/// Fixture link constants shared with fixtures/code-preview/page-1.md.
private enum PointerFixture {
    /// The commit of the fixture links, as scripts/hud-preview-pointer-check writes it into the index.
    static let commit = "0123456789abcdef0123456789abcdef01234567"
    static let boardHref = "src/board/Board.tsx#L289-L307"
    static let boardPath = "src/board/Board.tsx"
    static let boardLines = 289...307
    /// The link as the page writes it, and as P20 gives it to a Note.
    static let boardUrl = "https://github.com/acme/shop/blob/\(commit)/\(boardHref)"

    /// Exact rows 289 to 307 of Board.tsx as scripts/hud-preview-pointer-check writes them.
    static let boardRows289To307 = [
        "export const row289 = (card: Card): string => card.title.slice(0, 289)",
        "const label290 = `card ${290} of ${total}`",
        "export const row291 = (card: Card): string => card.title.slice(0, 291)",
        "export const row292 = (card: Card): string => card.title.slice(0, 292)",
        "export const row293 = (card: Card): string => card.title.slice(0, 293)",
        "  // row 294: a comment long enough to need a scroll to the right, so that a preview shows how a long row reads when it is cut at its edge",
        "const label295 = `card ${295} of ${total}`",
        "export const row296 = (card: Card): string => card.title.slice(0, 296)",
        "export const row297 = (card: Card): string => card.title.slice(0, 297)",
        "export const row298 = (card: Card): string => card.title.slice(0, 298)",
        "export const row299 = (card: Card): string => card.title.slice(0, 299)",
        "const label300 = `card ${300} of ${total}`",
        "  // row 301: a comment long enough to need a scroll to the right, so that a preview shows how a long row reads when it is cut at its edge",
        "export const row302 = (card: Card): string => card.title.slice(0, 302)",
        "export const row303 = (card: Card): string => card.title.slice(0, 303)",
        "export const row304 = (card: Card): string => card.title.slice(0, 304)",
        "const label305 = `card ${305} of ${total}`",
        "export const row306 = (card: Card): string => card.title.slice(0, 306)",
        "export const row307 = (card: Card): string => card.title.slice(0, 307)",
    ].joined(separator: "\n")

    static let row296 = "export const row296 = (card: Card): string => card.title.slice(0, 296)"
}

/// Runs the real-pointer scenarios P1 to P4, P15 and P20 to P24 against the live scratch HUD over the inert backdrop.
///
/// Why it exists: verifies window-server event delivery, move-then-release pinning (issue #12),
/// left-edge drag autoscroll, Command-C hot key handling and real copy-button clicks (issue #13), and
/// that a real click on a code link reaches the editor (issue 202).
/// Created once by main.swift after S4 succeeds.
final class PointerPreviewCheck {
    let hud: HUD
    let report: TestReport
    let pointer: RealPointer
    let clipboard: ClipboardGuard
    let scratch: String
    let wantsCaptures: Bool

    /// What the HUD asked its editor launcher and its openers for, since {@link holdBackLinksAndEditors}.
    private var launched: [EditorLaunch] = []
    private var pageOpened: [String] = []
    private var noteOpened: [String] = []
    private var headerOpened: [String] = []

    var previews: CodePreviews { hud.codePreviews }
    var explainer: Explainer { hud.explainer }
    var visible: NSRect { (explainer.panel.screen ?? NSScreen.main)?.visibleFrame ?? .zero }

    init(hud: HUD, report: TestReport, pointer: RealPointer, clipboard: ClipboardGuard, scratch: String, wantsCaptures: Bool) {
        self.hud = hud
        self.report = report
        self.pointer = pointer
        self.clipboard = clipboard
        self.scratch = scratch
        self.wantsCaptures = wantsCaptures
    }

    /// Run P1 through P4 in order, then P23, P15, P24 and P20 to P22.
    func run() {
        holdBackLinksAndEditors()
        guard let opened = opensPreviewWithRealPointer() else {
            // Without an open preview on screen, P2 to P4 cannot run meaningful drags or clicks
            report.notChecked("P2", "a selection dragged out of the preview and let go while moving pins it and Command-C copies the selection")
            report.notChecked("P3", "a selection dragged right then back onto the row numbers scrolls to the left edge and Command-C starts at the row's first character")
            report.notChecked("P4", "a real click on the copy button puts the linked rows on the clipboard")
            report.notChecked("P23", "a drag of the real pointer from a preview's bottom right corner changes its size and pins it")
            // P15, P24 and P20 to P22 need no open preview: P15 and P24 need the Explainer's edge, P20 brings the pointer to the link
            // itself, and P21 and P22 bring a link under the pointer
            showsTheResizeCursorInTheBackground()
            showsTheShapeOfThePlaceAfterADrag()
            clicksACodeLinkAndStartsTheEditor()
            clicksALinkThatScrolledUnderThePointer()
            clicksALinkThatLoadedUnderThePointer()
            return
        }
        dragsOutWhileMovingAndCopies(initialPanel: opened)
        dragsRightThenToRowNumbersAndCopies()
        clicksCopyButtonWithRealPointer()
        dragsTheBorderOfAPreview()
        showsTheResizeCursorInTheBackground()
        showsTheShapeOfThePlaceAfterADrag()
        clicksACodeLinkAndStartsTheEditor()
        clicksALinkThatScrolledUnderThePointer()
        clicksALinkThatLoadedUnderThePointer()
        resetState()
    }

    /// Put recorders where the HUD would start an editor or open a browser.
    ///
    /// Why it exists: a real click on a code link is the first thing in this suite that can do either. The
    /// openers are replaced for the whole run, as `PreviewCheck.hold` does in hud-tests/preview: each closure only
    /// keeps what it was given, so no editor starts and no browser opens, from the page, a Note or a preview's
    /// header. Called first by {@link run}.
    private func holdBackLinksAndEditors() {
        previews.open = { [unowned self] in self.headerOpened.append($0.absoluteString) }
        explainer.open = { [unowned self] in self.pageOpened.append($0.absoluteString) }
        hud.notePopup.openLink = { [unowned self] in self.noteOpened.append($0.absoluteString) }
        previews.startEditor = { [unowned self] editor, file, line in
            self.launched.append(EditorLaunch(editor: editor.name, file: file, line: line))
            return true
        }
    }

    // MARK: inspection helpers (read-only on the HUD)

    /// Write one diagnostic line to pointer.log (stderr).
    func log(_ line: String) {
        FileHandle.standardError.write(Data((line + "\n").utf8))
    }

    /// Find all views of a given type inside a view hierarchy.
    private func views<View: NSView>(_ type: View.Type, in view: NSView?) -> [View] {
        guard let view else { return [] }
        return view.subviews.flatMap { subview in ((subview as? View).map { [$0] } ?? []) + views(type, in: subview) }
    }

    /// Evaluate JavaScript in a preview panel's web view and return its string result.
    private func text(_ panel: CodePreviewPanel, _ script: String) -> String {
        var value: Any?
        var answered = false
        panel.evaluate(script) { value = $0; answered = true }
        reach { answered }
        if let number = value as? NSNumber { return number.stringValue }
        return value as? String ?? ""
    }

    /// Screen point at the center of the first code link (`Board.tsx#L289-L307`) on page 1.
    ///
    /// @returns AppKit screen point, or nil if the page has not rendered that link yet.
    func firstCodeLinkCenter() -> NSPoint? {
        guard let web = views(WKWebView.self, in: explainer.panel.contentView).first, let window = web.window else { return nil }
        var answer: Any?
        var answered = false
        let script = """
        (() => {
          const link = [...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href').endsWith('\(PointerFixture.boardHref)'));
          const box = link && link.getClientRects()[0];
          return box ? [box.left + box.width / 2, box.top + box.height / 2] : null;
        })()
        """
        web.evaluateJavaScript(script) { value, _ in answer = value; answered = true }
        reach { answered }
        guard let middle = answer as? [NSNumber], middle.count == 2 else { return nil }
        let onScreen = window.convertToScreen(web.convert(web.bounds, to: nil))
        return NSPoint(x: onScreen.minX + CGFloat(middle[0].doubleValue) * web.pageZoom,
                       y: onScreen.maxY - CGFloat(middle[1].doubleValue) * web.pageZoom)
    }

    /// Screen point at the center of the first link of the open Note.
    ///
    /// @returns AppKit screen point, or nil if the Note's page has drawn no link yet.
    private func noteLinkCenter() -> NSPoint? {
        guard let web = views(WKWebView.self, in: hud.notePopup.panel.contentView).first(where: { !$0.isHidden }),
              let window = web.window else { return nil }
        var answer: Any?
        var answered = false
        hud.notePopup.evaluate("""
        (() => {
          const link = document.querySelector('#content a[href]');
          const box = link && link.getClientRects()[0];
          return box ? [box.left + box.width / 2, box.top + box.height / 2] : null;
        })()
        """) { value in answer = value; answered = true }
        reach { answered }
        guard let middle = answer as? [NSNumber], middle.count == 2 else { return nil }
        let onScreen = window.convertToScreen(web.convert(web.bounds, to: nil))
        return NSPoint(x: onScreen.minX + CGFloat(middle[0].doubleValue) * web.pageZoom,
                       y: onScreen.maxY - CGFloat(middle[1].doubleValue) * web.pageZoom)
    }

    /// Show a Note as `dw note` does: its page from `explain/note-template.html` with the Markdown in its data, then its file.
    ///
    /// @param id - The Note's id.
    /// @param markdown - Its text.
    /// @returns Whether the Note panel showed that Note within 10 s.
    private func showNote(_ id: String, markdown: String) -> Bool {
        let data = (try? JSONSerialization.data(withJSONObject: ["id": id, "markdown": markdown])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        let template = (try? String(contentsOfFile: "\(explainDir)/note-template.html", encoding: .utf8)) ?? ""
        try? template.replacingOccurrences(of: "<!--DW_DATA-->", with: data.replacingOccurrences(of: "<", with: "\\u003c"))
            .write(toFile: notePagePath, atomically: true, encoding: .utf8)
        try? "{\"id\": \"\(id)\", \"title\": \"\(id)\", \"width\": 420, \"seq\": 1, \"anchor\": [120, 160, 300, 40]}"
            .write(toFile: notePath, atomically: true, encoding: .utf8)
        return reach(within: 10) { self.hud.notePopup.panel.isVisible && self.hud.notePopup.openID == id }
    }

    /// Take the Note away, as `dw note --clear` removes its file.
    private func clearNote() {
        try? FileManager.default.removeItem(atPath: notePath)
        reach(within: 5) { !self.hud.notePopup.panel.isVisible }
    }

    /// Screen point on a given row of a preview panel's code page.
    ///
    /// @param line - 1-based line number in the file.
    /// @param cssX - CSS px from the web view's left edge; negative counts inward from its right edge.
    /// @param panel - Open CodePreviewPanel showing the file.
    /// @returns AppKit screen point at that x and the vertical center of the row, or nil if unavailable.
    private func rowPoint(line: Int, cssX: CGFloat, in panel: CodePreviewPanel) -> NSPoint? {
        guard let web = views(WKWebView.self, in: panel.panel.contentView).first, let window = web.window else { return nil }
        let answer = text(panel, "(() => { const row = document.querySelector('.row[data-line=\"\(line)\"]'); if (!row) return ''; const box = row.getBoundingClientRect(); return (box.top + box.height / 2) + ',' + (document.documentElement.clientWidth || innerWidth); })()")
        let numbers = answer.split(separator: ",").compactMap { Double($0) }
        guard numbers.count == 2 else { return nil }
        let x = cssX >= 0 ? Double(cssX) : numbers[1] + Double(cssX)
        let onScreen = window.convertToScreen(web.convert(web.bounds, to: nil))
        return NSPoint(x: onScreen.minX + CGFloat(x) * web.pageZoom,
                       y: onScreen.maxY - CGFloat(numbers[0]) * web.pageZoom)
    }

    /// Horizontal scroll offset of a preview's page in CSS px.
    private func scrollLeft(of panel: CodePreviewPanel) -> Double {
        Double(text(panel, "String(document.scrollingElement.scrollLeft)")) ?? 0
    }

    /// A safe point on the inert backdrop clear of the explainer, status bar, an open Note and any open preview.
    private func neutralBackdropPoint() -> NSPoint {
        let candidates = [
            NSPoint(x: visible.minX + 24, y: visible.minY + 24),
            NSPoint(x: visible.minX + 24, y: visible.maxY - 24),
            NSPoint(x: visible.midX, y: visible.minY + 24),
        ]
        let surfaces = [hud.panel.frame, explainer.panel.frame] + (hud.notePopup.panel.isVisible ? [hud.notePopup.panel.frame] : [])
            + previews.panels.filter { $0.content != nil }.map(\.panel.frame)
        return candidates.first { point in !surfaces.contains { $0.insetBy(dx: -8, dy: -8).contains(point) } }
            ?? NSPoint(x: visible.minX + 12, y: visible.minY + 12)
    }

    /// Choose a release point outside the preview panel, preferring below its lower edge (issue #17 step 5).
    ///
    /// Keeps the release point on screen over the inert backdrop and clear of the status bar and explainer.
    private func outsideReleasePoint(for panel: CodePreviewPanel) -> NSPoint {
        let frame = panel.panel.frame
        let avoid = [hud.panel.frame, explainer.panel.frame]
        // Prefer 50 pt below the lower edge of the preview
        let belowY = frame.minY - 50
        let below = NSPoint(x: min(max(frame.midX, visible.minX + 20), visible.maxX - 20), y: belowY)
        if belowY >= visible.minY + 16 && !avoid.contains(where: { $0.insetBy(dx: -6, dy: -6).contains(below) }) {
            return below
        }
        // Fallback for short displays: 60 pt left of the preview panel
        let leftX = frame.minX - 60
        let left = NSPoint(x: max(visible.minX + 16, leftX), y: frame.midY)
        if !frame.contains(left) && !avoid.contains(where: { $0.insetBy(dx: -6, dy: -6).contains(left) }) {
            return left
        }
        return neutralBackdropPoint()
    }

    /// Save a window-only screenshot (`screencapture -l <id>`) when `--captures` is set and the window is on screen.
    private func capture(_ panel: CodePreviewPanel?, _ name: String) {
        guard wantsCaptures, let panel else { return }
        spin(0.25)
        let id = panel.panel.windowNumber
        let ok = WindowServer.captureOnScreenWindow(id, to: "\(scratch)/\(name).png")
        log("capture \(name): window=\(id) ok=\(ok)")
    }

    /// Close all previews and park the real pointer on the inert backdrop before starting a case.
    private func resetState() {
        previews.closeAll()
        pointer.move(to: neutralBackdropPoint(), steps: 4, stepDelay: 0.01)
        reach(within: 3) { self.previews.unpinned == nil && self.previews.pinned.isEmpty && self.previews.link == nil }
        spin(0.1)
    }

    /// Keep the real pointer on a point, nudging it 2 pt to the side and back every 0.1 s as a hand does, until a
    /// condition holds.
    ///
    /// Why it exists: a window of an app that is not the active one hears few of the moves a pointer makes, and an
    /// Explainer page or a Note learns where the pointer is from those moves. In the macOS 26 VM the check runs in, a
    /// page heard none of the moves of a pointer that arrived at its link and rested there, and then showed no preview;
    /// a nudge every 0.1 s is a steady stream of moves to hear, and a nudge inside the link puts no other link under
    /// the pointer. Called by {@link hoverFirstLink} and {@link hoverNoteLink}.
    ///
    /// @param point - Where the pointer rests: the center of a link, which is wider than the nudge.
    /// @param limit - Seconds after which waiting stops.
    /// @param condition - What the check waits for.
    /// @returns True when the condition held within the limit.
    private func restNudging(at point: NSPoint, within limit: TimeInterval, until condition: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(limit)
        var aside = false
        while Date() < deadline {
            if condition() { return true }
            aside.toggle()
            pointer.move(to: NSPoint(x: point.x + (aside ? 2 : 0), y: point.y), steps: 1, stepDelay: 0)
            if reach(within: 0.1, condition) { return true }
        }
        return condition()
    }

    /// Rest the real pointer on the first code link and wait until the preview window is drawn and on screen.
    private func hoverFirstLink() -> CodePreviewPanel? {
        guard let linkPoint = firstCodeLinkCenter() else { return nil }
        // Start off the link so PagePointer always receives a fresh entry/move
        pointer.move(to: neutralBackdropPoint(), steps: 3, stepDelay: 0.01)
        spin(0.05)
        pointer.move(to: linkPoint, steps: 8, stepDelay: 0.015)
        let shown = restNudging(at: linkPoint, within: 5) {
            guard let panel = self.previews.unpinned,
                  panel.isDrawn,
                  panel.link?.path == PointerFixture.boardPath,
                  panel.link?.lines == PointerFixture.boardLines else { return false }
            return WindowServer.isWindowOnScreen(panel.panel.windowNumber)
        }
        return shown ? previews.unpinned : nil
    }

    /// Rest the real pointer on the open Note's link and wait until the preview of Board.tsx#L289-L307 is drawn beside the Note.
    private func hoverNoteLink() -> CodePreviewPanel? {
        guard let linkPoint = noteLinkCenter() else { return nil }
        // Start off the link so the Note's page always receives a fresh entry/move
        pointer.move(to: neutralBackdropPoint(), steps: 3, stepDelay: 0.01)
        spin(0.05)
        pointer.move(to: linkPoint, steps: 8, stepDelay: 0.015)
        let shown = restNudging(at: linkPoint, within: 5) {
            guard let panel = self.previews.unpinned, panel.fromNote, panel.isDrawn,
                  panel.link?.path == PointerFixture.boardPath, panel.link?.lines == PointerFixture.boardLines else { return false }
            return WindowServer.isWindowOnScreen(panel.panel.windowNumber)
        }
        return shown ? previews.unpinned : nil
    }

    // MARK: P1–P4

    /// P1 (issue #17 step 4): rest the real pointer on page 1's first code link and verify the preview window is on screen.
    private func opensPreviewWithRealPointer() -> CodePreviewPanel? {
        var result: CodePreviewPanel?
        report.test("P1", "resting the real pointer on page 1's first code link shows the Code preview window on screen") { expect in
            // Arrange
            resetState()
            let linkPoint = firstCodeLinkCenter()
            // Act
            let panel = linkPoint != nil ? hoverFirstLink() : nil
            let onScreen = panel.map { WindowServer.isWindowOnScreen($0.panel.windowNumber) } ?? false
            capture(panel, "p1-opened")
            result = panel
            // Assert
            expect.isTrue(linkPoint != nil, found: "no box for Board.tsx#L289-L307 on page 1", expected: "a visible code link")
            expect.isTrue(panel != nil, found: "no Code preview appeared within 5 s of resting the real pointer on the link", expected: "an open preview of Board.tsx#L289-L307")
            expect.equal(onScreen, true, "preview window listed on screen by the window server")
        }
        return result
    }

    /// P2 (issue #17 steps 5 & 6): drag to the lower edge and out of the preview, release while moving (cliclick du: order),
    /// assert the preview stays on screen 1.5 s later and real Command-C copies the selected rows over a sentinel.
    private func dragsOutWhileMovingAndCopies(initialPanel: CodePreviewPanel) {
        report.test("P2", "dragging a selection out of the preview and releasing while moving (3 runs) pins the preview on screen 1.5 s later and real Command-C copies the selection") { expect in
            // Repeat 3 times to catch the intermittent move-before-release race of issue #12 (which failed 7 of 9 runs)
            let trials = 3
            var allStayedOnScreen = true
            var allPinned = true
            var lastCopied = ""
            var lastSentinel = ""
            var failedTrialInfo = ""

            for trial in 1...trials {
                // Arrange
                let panel: CodePreviewPanel?
                if trial == 1 && previews.unpinned === initialPanel && WindowServer.isWindowOnScreen(initialPanel.panel.windowNumber) {
                    panel = initialPanel
                } else {
                    resetState()
                    panel = hoverFirstLink()
                }
                guard let panel, let start = rowPoint(line: 294, cssX: 120, in: panel) else {
                    failedTrialInfo = "trial \(trial): preview or row 294 unavailable"
                    allStayedOnScreen = false
                    allPinned = false
                    break
                }
                let windowID = panel.panel.windowNumber
                let lowerBandY = min(start.y - 12, panel.panel.frame.minY + 14)
                let lowerBand = NSPoint(x: start.x, y: lowerBandY)
                let outside = outsideReleasePoint(for: panel)
                // Keep final move-before-release point 6 pt further outward from the panel, inside the screen
                let dx: CGFloat = outside.x < panel.panel.frame.minX ? -6 : 6
                let dy: CGFloat = outside.y < panel.panel.frame.minY ? -6 : 6
                let releasePoint = NSPoint(x: min(max(outside.x + dx, visible.minX + 12), visible.maxX - 12),
                                           y: min(max(outside.y + dy, visible.minY + 12), visible.maxY - 12))

                // Act: press on row 294, drag to lower edge, hold to scroll, drag outside, then release while moving
                let sequence = pointer.pressDown(at: start)
                pointer.drag(to: lowerBand, steps: 14, stepDelay: 0.016, number: sequence)
                spin(0.35)
                pointer.drag(to: outside, steps: 10, stepDelay: 0.016, number: sequence)
                spin(0.25)
                if trial == 1 { capture(panel, "p2-dragging-outside") }
                pointer.release(at: releasePoint, moving: true, number: sequence)

                // Wait 1.5 s on the real clock with the pointer resting outside on the inert backdrop
                spin(1.5)
                let stillOnScreen = WindowServer.isWindowOnScreen(windowID)
                let pinned = panel.isPinned
                if trial == 1 { capture(panel, "p2-pinned-after-release") }
                log("P2 trial \(trial): window=\(windowID) onScreen=\(stillOnScreen) pinned=\(pinned) copyHotKey=\(hud.copyHotKey.isEnabled)")

                if !stillOnScreen { allStayedOnScreen = false }
                if !pinned { allPinned = false }

                // On trial 1 (or any passing trial), test real Command-C over a clipboard sentinel with pointer still outside
                if trial == 1 {
                    lastSentinel = clipboard.writeSentinel()
                    let hotKeyReady = reach(within: 1.5) { self.hud.copyHotKey.isEnabled }
                    if hotKeyReady {
                        pointer.pressCommandC()
                        reach(within: 2.5) { (self.clipboard.currentString ?? "") != lastSentinel }
                    }
                    lastCopied = clipboard.currentString ?? ""
                    log("P2 trial 1 Command-C: hotKeyReady=\(hotKeyReady) copiedChars=\(lastCopied.count)")
                }

                if !stillOnScreen || !pinned {
                    failedTrialInfo = "trial \(trial): onScreen=\(stillOnScreen), pinned=\(pinned)"
                    break
                }
            }

            // Assert
            let lines = lastCopied.components(separatedBy: "\n").filter { !$0.isEmpty }
            let looksLikeBoardCode = lastCopied.contains("row") || lastCopied.contains("label")
            let hasLeadingRowNumber = lines.contains { line in
                // A row number stuck onto the selection would begin with three digits followed by tab/space+code
                let trimmed = line.trimmingCharacters(in: .whitespaces)
                return trimmed.count >= 4 && trimmed.prefix(3).allSatisfy(\.isNumber)
            }
            expect.isTrue(allStayedOnScreen, found: failedTrialInfo.isEmpty ? "preview closed within 1.5 s" : failedTrialInfo,
                          expected: "preview window still on screen 1.5 s after release in all \(trials) runs")
            expect.isTrue(allPinned, found: failedTrialInfo.isEmpty ? "preview not pinned" : failedTrialInfo,
                          expected: "preview pinned after release outside while moving in all \(trials) runs")
            expect.isTrue(lastCopied != lastSentinel && !lastCopied.isEmpty,
                          found: lastCopied == lastSentinel ? "clipboard stayed on sentinel (Command-C did not copy)" : "empty clipboard",
                          expected: "selected rows from Board.tsx on the clipboard after real Command-C")
            expect.isTrue(lines.count >= 2 && looksLikeBoardCode && !hasLeadingRowNumber,
                          found: "lines=\(lines.count), sample='\(String(lastCopied.prefix(120)))'",
                          expected: "at least 2 selected rows of Board.tsx without row numbers")
        }
    }

    /// P3 (issue #17 step 7): drag to the right edge to scroll right, drag back onto the row numbers
    /// to scroll back to the left edge, release inside, and verify real Command-C starts with the row's first character.
    private func dragsRightThenToRowNumbersAndCopies() {
        report.test("P3", "dragging to the right edge then back onto the row numbers and releasing inside scrolls to the left edge and real Command-C starts at row 296's first character") { expect in
            // Arrange
            resetState()
            guard let panel = hoverFirstLink(),
                  let start = rowPoint(line: 298, cssX: 180, in: panel),
                  let rightEdge = rowPoint(line: 298, cssX: -8, in: panel),
                  let row296Num = rowPoint(line: 296, cssX: 16, in: panel) else {
                expect.isTrue(false, found: "preview of Board.tsx#L289-L307 or rows 296/298 unavailable", expected: "open preview with rows 296 and 298")
                return
            }

            // Act: press on row 298, drag to right edge and hold to scroll right
            let sequence = pointer.pressDown(at: start)
            pointer.drag(to: rightEdge, steps: 14, stepDelay: 0.016, number: sequence)
            let scrolledRight = reach(within: 2.5) { self.scrollLeft(of: panel) >= 80 }
            let peakScrollLeft = scrollLeft(of: panel)

            // Drag back left onto the row number cell of row 296 and hold until scrollLeft returns to 0
            pointer.drag(to: row296Num, steps: 18, stepDelay: 0.016, number: sequence)
            let returnedLeft = reach(within: 2.5) { self.scrollLeft(of: panel) == 0 }
            // Allow at least two animation frames at scrollLeft == 0 so extendSelection reaches column 0
            spin(0.08)
            let finalScrollLeft = scrollLeft(of: panel)

            // Release inside the preview
            pointer.release(at: row296Num, moving: false, number: sequence)
            spin(0.2)
            capture(panel, "p3-left-edge-selected")
            let pinnedInside = panel.isPinned

            // Copy with real Command-C over a sentinel while the pointer rests on the preview
            let sentinel = clipboard.writeSentinel()
            let hotKeyReady = reach(within: 2.0) { self.hud.copyHotKey.isEnabled }
            if hotKeyReady {
                pointer.pressCommandC()
                reach(within: 2.5) { (self.clipboard.currentString ?? "") != sentinel }
            }
            let copied = clipboard.currentString ?? ""
            let firstLine = copied.components(separatedBy: "\n").first ?? ""
            log("P3: peakScrollLeft=\(peakScrollLeft) finalScrollLeft=\(finalScrollLeft) pinnedInside=\(pinnedInside) hotKeyReady=\(hotKeyReady) firstLine='\(firstLine)'")

            // Assert
            expect.isTrue(scrolledRight, found: "scrollLeft reached \(peakScrollLeft)", expected: "horizontal scroll >= 80 px when dragging to the right edge")
            expect.isTrue(returnedLeft, found: "scrollLeft stayed at \(finalScrollLeft)", expected: "scrollLeft 0 when dragging back onto row 296's number cell")
            expect.equal(pinnedInside, false, "preview pinned after releasing inside it")
            expect.isTrue(copied != sentinel, found: "clipboard stayed on sentinel (hotKeyReady=\(hotKeyReady))", expected: "selection copied by real Command-C")
            expect.equal(firstLine, PointerFixture.row296, "first line of selection copied from row 296")
        }
    }

    /// P4 (issue #17 step 8): a real click on the preview's copy button puts the linked rows on the clipboard.
    private func clicksCopyButtonWithRealPointer() {
        report.test("P4", "a real click on the copy button puts rows 289 to 307 on the clipboard") { expect in
            // Arrange
            resetState()
            guard let panel = hoverFirstLink() else {
                expect.isTrue(false, found: "no preview of Board.tsx#L289-L307 opened", expected: "open preview with copy button")
                return
            }
            panel.panel.contentView?.layoutSubtreeIfNeeded()
            let buttonRect = panel.panel.convertToScreen(panel.copyButton.convert(panel.copyButton.bounds, to: nil))
            let buttonCenter = NSPoint(x: buttonRect.midX, y: buttonRect.midY)
            let sentinel = clipboard.writeSentinel()

            // Act: click the copy button with the real pointer
            pointer.click(at: buttonCenter)
            let changed = reach(within: 2.5) { (self.clipboard.currentString ?? "") != sentinel }
            let copied = clipboard.currentString ?? ""
            let feedbackSymbol = panel.copyButton.shownSymbol
            capture(panel, "p4-copied")
            log("P4: buttonCenter=\(buttonCenter) changed=\(changed) copiedChars=\(copied.count) feedback=\(feedbackSymbol)")

            // Assert
            expect.isTrue(changed, found: "clipboard stayed on sentinel after clicking copy button at \(buttonCenter)", expected: "linked rows written to clipboard")
            expect.equal(copied, PointerFixture.boardRows289To307, "clipboard text after clicking the copy button")
            expect.equal(feedbackSymbol, "checkmark", "copy button symbol right after a real click")
        }
    }

    /// P20 (issue 202): a click of the real pointer on a code link starts the editor, from an Explainer page and from a Note.
    private func clicksACodeLinkAndStartsTheEditor() {
        // Value: protects=a click of the real pointer on a code link whose file is on this Mac, in an Explainer page and
        //   in a Note, starts the running editor at the line its rows moved to, and opens no link: a real click begins
        //   with a mouse-down, which the HUD hears before the click is decided and which closes the preview that follows
        //   the pointer, and the link the page reported under the pointer is still the link the click is for when it
        //   comes;
        //   fails_when=the mouse-down clears the link under the pointer before the click is decided
        //   (CodePreviews.mouseDown), so that every real click opens GitHub, or a surface opens the browser as well as
        //   the editor or instead of it, or the editor gets the link's own line and not the moved one;
        //   why_new=W68 clicks a link with the page's own click() and a Note's, after it calls CodePreviews.mouseDown()
        //   itself: no mouse-down reaches the HUD through the window server and its click watcher there (the watcher is
        //   off in that check), so nothing else holds the order in which a real click's mouse-down and click arrive;
        //   seam=the real pointer (CGEvent at the HID event tap, over the inert backdrop) rests on the link until the HUD
        //   holds it and shows its preview, then clicks (RealPointer.click); CodePreviews.runningApps lists PhpStorm
        //   alone, and CodePreviews.startEditor, Explainer.open, NotePopup.openLink and CodePreviews.open only record
        //   what they were given (holdBackLinksAndEditors); local.tsv names a copy of the kept Board.tsx with three rows
        //   added at its top;
        //   no_claim=that an editor starts or that PhpStorm is installed (the launcher only records), and the clicks that
        //   open GitHub: with the Code preview off, with no file on this Mac and with a notice in place of the code (W68)
        report.test("P20", "a click of the real pointer on a code link starts the editor at the matched line from an Explainer page and from a Note, and opens no link") { expect in
            // Arrange: PhpStorm runs, and local.tsv names the kept Board.tsx with three rows added at its top
            resetState()
            let table = "\(explainDir)/code/local.tsv"
            let kept = (try? String(contentsOfFile: "\(codeFilesDir)/0001.txt", encoding: .utf8)) ?? ""
            let copy = "\(scratch)/Board-moved.tsx"
            try? ("// one\n// two\n// three\n" + kept).write(toFile: copy, atomically: true, encoding: .utf8)
            try? "acme/shop@\(PointerFixture.commit):\(PointerFixture.boardPath)\t\(copy)\n".write(toFile: table, atomically: true, encoding: .utf8)
            let moved = EditorLaunch(editor: "PhpStorm", file: URL(fileURLWithPath: copy).resolvingSymlinksInPath().path, line: 292)
            let running = previews.runningApps
            previews.runningApps = { [(bundleID: "com.jetbrains.PhpStorm", icon: { nil })] }
            defer {
                previews.runningApps = running
                try? FileManager.default.removeItem(atPath: table)
                try? FileManager.default.removeItem(atPath: copy)
                clearNote()
                resetState()
            }
            func isBoard(_ link: CodeLink?) -> Bool { link?.path == PointerFixture.boardPath && link?.lines == PointerFixture.boardLines }
            /// How many editors started and links opened so far (the launcher's, the page's, a Note's and a preview's header)
            func marked() -> [Int] { [launched.count, pageOpened.count, noteOpened.count, headerOpened.count] }
            /// What the HUD did after `mark`: the editors it started and the links the page, a Note and a preview's header opened
            func since(_ mark: [Int]) -> (editors: [EditorLaunch], page: [String], note: [String], header: [String]) {
                (Array(launched.dropFirst(mark[0])), Array(pageOpened.dropFirst(mark[1])), Array(noteOpened.dropFirst(mark[2])), Array(headerOpened.dropFirst(mark[3])))
            }

            // Act: the real pointer rests on the link of page 1 until its preview shows, then clicks it
            let atPage = marked()
            let pagePreview = hoverFirstLink()
            let pageHeld = isBoard(previews.link?.0)
            if let point = firstCodeLinkCenter() { pointer.click(at: point) }
            reach(within: 5) { marked() != atPage }
            // A moment more, for a second thing the click did
            spin(0.5)
            let page = since(atPage)
            let pagePreviewClosed = previews.unpinned == nil

            // Act: the same with the link of a Note
            resetState()
            let atNote = marked()
            let noteShown = showNote("p20-click", markdown: "[\(PointerFixture.boardPath)](\(PointerFixture.boardUrl))")
            let notePreview = noteShown ? hoverNoteLink() : nil
            let noteHeld = isBoard(previews.link?.0)
            if let point = noteLinkCenter() { pointer.click(at: point) }
            reach(within: 5) { marked() != atNote }
            spin(0.5)
            let note = since(atNote)
            let notePreviewClosed = previews.unpinned == nil

            // Assert
            expect.isTrue(pagePreview != nil && pageHeld, found: "page 1: the preview of Board.tsx#L289-L307 \(pagePreview == nil ? "did not show" : "showed") and the HUD held \(pageHeld ? "that link" : "no such link") under the pointer",
                          expected: "the link held under the real pointer and its preview on screen before the click")
            expect.equal(page.editors, [moved], "editors started by a real click on the link of page 1: the linked row 289, three rows lower")
            expect.equal([page.page, page.note, page.header], [[], [], []], "links opened by the page's click, a Note and a preview's header")
            expect.equal(pagePreviewClosed, true, "the preview of page 1's link closed by the click's mouse-down")
            expect.isTrue(noteShown && notePreview != nil && noteHeld, found: "the Note \(noteShown ? "showed" : "did not show"), its preview \(notePreview == nil ? "did not show" : "showed") and the HUD held \(noteHeld ? "that link" : "no such link") under the pointer",
                          expected: "the Note's link held under the real pointer and its preview on screen before the click")
            expect.equal(note.editors, [moved], "editors started by a real click on the link of a Note")
            expect.equal([note.page, note.note, note.header], [[], [], []], "links opened by the page, the Note's click and a preview's header")
            expect.equal(notePreviewClosed, true, "the preview of the Note's link closed by the click's mouse-down")
        }
    }

    // MARK: a click with the pointer at rest (issue 218)

    /// What one click did: the editors it started, the links it opened (the page's, a Note's and a preview's header), and
    /// the previews on screen once the page had time to read the link under the pointer again and to open one.
    private struct RestingClick: Equatable {
        var editors: [EditorLaunch]
        var opened: [String]
        var previewsAfterwards: Int
    }

    /// Click where the pointer rests, without a move, and wait for what the click does. No click is made while another window
    /// than the panel's would get it ({@link RealPointer.clickInPlace}): the result then says so, and the case fails with that.
    ///
    /// @param panel - The panel that has the link.
    private func clickAtRest(in panel: NSPanel) -> RestingClick {
        let editors = launched.count, links = [pageOpened.count, noteOpened.count, headerOpened.count]
        guard pointer.clickInPlace(on: panel.windowNumber) else {
            return RestingClick(editors: [], opened: ["no click: the panel was not the window under the pointer"], previewsAfterwards: 0)
        }
        reach(within: 5) { self.launched.count > editors || [self.pageOpened.count, self.noteOpened.count, self.headerOpened.count] != links }
        // A page reads the link under the pointer again 0.35 s after a scroll, and a preview opens 0.3 s after that
        spin(1.2)
        let opened = pageOpened.dropFirst(links[0]) + noteOpened.dropFirst(links[1]) + headerOpened.dropFirst(links[2])
        return RestingClick(editors: Array(launched.dropFirst(editors)), opened: Array(opened),
                            previewsAfterwards: previews.panels.filter { $0.content != nil }.count)
    }

    /// Run a script in the Explainer's page and wait for its answer (nil when it gave none within 3 s).
    private func pageAnswer(_ script: String) -> Any? {
        guard let web = views(WKWebView.self, in: explainer.panel.contentView).first else { return nil }
        var answer: Any?
        var answered = false
        web.evaluateJavaScript(script) { value, _ in answer = value; answered = true }
        reach { answered }
        return answer
    }

    /// Show page `n` of the fixture as `dw explain` does: the index names it as the current page.
    private func showPage(_ n: Int) -> Bool {
        guard let data = FileManager.default.contents(atPath: explainIndexPath),
              var index = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return false }
        index["current"] = n
        guard let next = try? JSONSerialization.data(withJSONObject: index) else { return false }
        try? next.write(to: URL(fileURLWithPath: explainIndexPath), options: .atomic)
        return reach(within: 5) { self.explainer.shown == n }
    }

    /// Let PhpStorm run alone and name the kept Board.tsx with three rows added at its top in local.tsv, while a case runs.
    ///
    /// @returns The file as the HUD resolves it, and the end of it: puts back what was there.
    private func giveBoardToPhpStorm(as name: String) -> (file: String, end: () -> Void) {
        let table = "\(explainDir)/code/local.tsv", copy = "\(scratch)/\(name)"
        let kept = (try? String(contentsOfFile: "\(codeFilesDir)/0001.txt", encoding: .utf8)) ?? ""
        try? ("// one\n// two\n// three\n" + kept).write(toFile: copy, atomically: true, encoding: .utf8)
        try? "acme/shop@\(PointerFixture.commit):\(PointerFixture.boardPath)\t\(copy)\n".write(toFile: table, atomically: true, encoding: .utf8)
        let running = previews.runningApps
        previews.runningApps = { [(bundleID: "com.jetbrains.PhpStorm", icon: { nil })] }
        return (URL(fileURLWithPath: copy).resolvingSymlinksInPath().path, { [unowned self] in
            self.previews.runningApps = running
            for path in [table, copy] { try? FileManager.default.removeItem(atPath: path) }
            self.clearNote()
            self.resetState()
        })
    }

    /// P21 (issue 218): a real click right after a scroll brought a code link under the pointer at rest.
    private func clicksALinkThatScrolledUnderThePointer() {
        // Value: protects=a click of the real pointer on a code link that a scroll brought under it, made at once and without
        //   a move, starts the editor at the line the link's rows moved to, opens no link, and leaves no preview on screen;
        //   fails_when=the HUD decides the click from the last link a pointer move or the 350 ms after a scroll reported, and
        //   opens GitHub; or the press, or the page's next look at the link, opens a preview over the editor;
        //   why_new=P20 clicks once the HUD holds the link; W72 hands the press to the web view in process;
        //   seam=the page is scrolled by its own scrollIntoView; the pointer is the real one, moved onto plain text before
        //   the scroll and never after it (RealPointer.clickInPlace); CodePreviews.runningApps lists PhpStorm alone, and
        //   the launcher and the openers only record (holdBackLinksAndEditors);
        //   no_claim=a scroll by the wheel, and that an editor starts;
        //   detail=(`hud-preview-pointer-check`, issue 218) a click of the real pointer, without one move before it, on
        //   a code link that a scroll of page 2 just brought under the pointer (P21), and on one of page 1 that just
        //   loaded and of a Note that just came (P22), starts the editor at the line the rows moved to, opens no link
        //   and leaves no preview on screen 1.2 s later
        report.test("P21", "a click of the real pointer on a code link that a scroll just brought under it starts the editor, opens no link and leaves no preview on screen") { expect in
            // Arrange: where the middle link of page 2 lies once it is scrolled to; the page back at its top, the pointer there
            resetState()
            let board = giveBoardToPhpStorm(as: "Board-scrolled-to.tsx")
            defer {
                _ = showPage(1)
                board.end()
            }
            let shown = showPage(2)
            let find = "[...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href').endsWith('src/board/Board.tsx#L300-L330'))"
            let drawn = reach(within: 10) { self.pageAnswer("Boolean(\(find))") as? Bool == true }
            // The HUD must hold no link right before the click: a machine that held the check up until the page had read
            // the link again gets another try
            var held = true
            var click: RestingClick?
            for _ in 0..<5 where held {
                guard let middle = pageAnswer("(() => { const a = \(find); a.scrollIntoView({ block: 'center', behavior: 'instant' }); const b = a.getClientRects()[0]; return [b.left + b.width / 2, b.top + b.height / 2]; })()") as? [NSNumber],
                      middle.count == 2, let web = views(WKWebView.self, in: explainer.panel.contentView).first, let window = web.window else { continue }
                let onScreen = window.convertToScreen(web.convert(web.bounds, to: nil))
                _ = pageAnswer("window.scrollTo({ top: 0, behavior: 'instant' })")
                pointer.move(to: neutralBackdropPoint(), steps: 3, stepDelay: 0.01)
                pointer.move(to: NSPoint(x: onScreen.minX + CGFloat(middle[0].doubleValue) * web.pageZoom, y: onScreen.maxY - CGFloat(middle[1].doubleValue) * web.pageZoom),
                             steps: 8, stepDelay: 0.015)
                spin(0.6)
                // Act: the scroll, and the click at once
                _ = pageAnswer("\(find).scrollIntoView({ block: 'center', behavior: 'instant' })")
                held = previews.link != nil
                if !held { click = clickAtRest(in: explainer.panel) }
            }
            // Assert
            expect.equal([shown, drawn], [true, true], "page 2 showed and drew its links")
            expect.equal(held, false, "the HUD held a link right before the click")
            expect.equal(click, RestingClick(editors: [EditorLaunch(editor: "PhpStorm", file: board.file, line: 303)], opened: [], previewsAfterwards: 0),
                         "what the click did: the linked row 300 is three rows lower")
        }
    }

    /// P22 (issue 218): a real click on a code link of a page, and of a Note, that came under the pointer at rest.
    private func clicksALinkThatLoadedUnderThePointer() {
        // Value: protects=a click of the real pointer on a code link of a page that just loaded, and of a Note that just came,
        //   under a pointer that did not move, starts the editor at the line the link's rows moved to, opens no link, and
        //   leaves no preview on screen;
        //   fails_when=the click needs a pointer move after the page or the Note came, and opens GitHub without one; or the
        //   press opens the link's preview;
        //   why_new=P20 moves the pointer onto the link after its page or its Note is on screen;
        //   seam=as P21; the Note is shown once before, to learn where its link lies;
        //   no_claim=a press before the page has drawn its link, and a Note whose link nobody reported: the panel comes on
        //   screen under the pointer, AppKit reports its arrival, and the HUD holds the link before the click (W72 clicks a
        //   Note that reported none)
        report.test("P22", "a click of the real pointer on a code link of a page that just loaded, or of a Note that just came, under the resting pointer starts the editor, opens no link and leaves no preview on screen") { expect in
            // Arrange: the pointer where page 1 draws its first code link, with page 2 on screen
            resetState()
            let board = giveBoardToPhpStorm(as: "Board-loaded-under.tsx")
            defer {
                _ = showPage(1)
                board.end()
            }
            let started = RestingClick(editors: [EditorLaunch(editor: "PhpStorm", file: board.file, line: 292)], opened: [], previewsAfterwards: 0)
            var onPage: NSPoint?
            reach(within: 5) { onPage = self.firstCodeLinkCenter(); return onPage != nil }
            let away = showPage(2)
            if let onPage { pointer.move(to: onPage, steps: 8, stepDelay: 0.015) }
            spin(0.6)
            // Act: page 1 loads, and the click comes as soon as the page draws its link there
            let back = showPage(1)
            reach(within: 5) { self.firstCodeLinkCenter() != nil }
            let heldOnPage = previews.link != nil
            let page = clickAtRest(in: explainer.panel)

            // Arrange: where a Note draws its link; then no Note, and the pointer there
            resetState()
            let markdown = "[\(PointerFixture.boardPath)](\(PointerFixture.boardUrl))"
            let first = showNote("p22-first", markdown: markdown)
            var inNote: NSPoint?
            reach(within: 5) { inNote = self.noteLinkCenter(); return inNote != nil }
            clearNote()
            if let inNote { pointer.move(to: inNote, steps: 8, stepDelay: 0.015) }
            spin(0.6)
            // Act: the Note comes, and the click as soon as it draws its link
            let second = showNote("p22-second", markdown: markdown)
            reach(within: 5) { self.noteLinkCenter() != nil }
            let note = clickAtRest(in: hud.notePopup.panel)

            // Assert
            expect.equal([away, back, first, second, onPage != nil, inNote != nil], [true, true, true, true, true, true], "both pages and both Notes showed and drew their link")
            expect.equal(heldOnPage, false, "the HUD held a link right before the click on the page")
            expect.equal(page, started, "what the click on the page that just loaded did")
            expect.equal(note, started, "what the click in the Note that just came did")
        }
    }

    /// What tells one cursor shape from another whatever its scale: where its hot spot lies in its image, and the
    /// image's proportions.
    ///
    /// @param cursor - The cursor.
    /// @returns The hot spot's x and y as parts of the image's width and height, and the width over the height.
    private func shapeKey(_ cursor: NSCursor) -> [Double] {
        let size = cursor.image.size
        guard size.width > 0, size.height > 0 else { return [] }
        return [Double(cursor.hotSpot.x / size.width), Double(cursor.hotSpot.y / size.height), Double(size.width / size.height)]
    }

    /// True when two shape keys ({@link shapeKey}) agree within 0.08 in each part.
    private func sameShape(_ one: [Double], _ other: [Double]) -> Bool {
        one.count == 3 && other.count == 3 && zip(one, other).allSatisfy { abs($0 - $1) <= 0.08 }
    }

    /// P23 (issue 317): the real pointer drags a preview's bottom right corner, and rests on its right edge.
    private func dragsTheBorderOfAPreview() {
        // Value: protects=issue 317: a press on the border of a Code preview reaches its handle, over the page that lies there, and
        //   the drag changes its size by the way the pointer went and pins it; the pointer on its right edge shows the
        //   resize cursor with another app active;
        //   fails_when=the page or the header takes the press (the drag then selects text or moves the preview), the drag loses
        //   its handle once the panel's frame changes under it, or the panel never becomes able to take a first click;
        //   why_new=W76 calls the handle itself, which no press has to reach;
        //   seam=the real pointer's posted events over the inert backdrop; NSCursor.currentSystem for the shape on screen;
        //   no_claim=the other six handles (W76 and U588 hold their arithmetic), how the drag looks, and the shape of a pointer
        //   that goes from the page onto the edge or from a drag onto the page, which can lag on every panel (issue 329)
        report.test("P23", "a drag of the real pointer from a preview's bottom right corner changes its size by that way and pins it, and its right edge shows the resize cursor while another app is active") { expect in
            // Arrange: no size kept, a preview that follows the pointer
            resetState()
            previews.forgetReaderSize()
            defer {
                resetState()
                previews.forgetReaderSize()
            }
            guard let panel = hoverFirstLink(), let screen = panel.panel.screen else {
                expect.isTrue(false, found: "no preview of the first code link", expected: "an open preview to drag")
                return
            }
            let before = panel.panel.frame
            // The way the pointer goes: 120 pt narrower, so that the corner stays on screen beside the page, and 80 pt taller or lower
            let room = before.minY - hud.usableFrame(of: screen).minY
            let way = NSSize(width: -120, height: room >= 90 ? -80 : 80)
            let corner = NSPoint(x: before.maxX - 6, y: before.minY + 6)
            let end = NSPoint(x: corner.x + way.width, y: corner.y + way.height)
            capture(panel, "p23-before")
            // Act: press the corner, drag it, let go
            let number = pointer.pressDown(at: corner)
            pointer.drag(to: end, steps: 24, number: number)
            spin(0.1)
            pointer.release(at: end, moving: false, number: number)
            spin(0.2)
            let after = panel.panel.frame
            let isPinned = panel.isPinned
            capture(panel, "p23-after")
            // Act: the pointer goes over the code and rests on the middle of the right edge
            let edge = views(EdgeResizeHandle.self, in: panel.panel.contentView).first(where: { $0.edges == [.right] })
            pointer.move(to: NSPoint(x: after.midX, y: after.midY), steps: 6, stepDelay: 0.01)
            spin(0.2)
            pointer.move(to: NSPoint(x: after.maxX - 3, y: after.midY), steps: 8, stepDelay: 0.015)
            spin(0.4)
            let hudActive = NSApp.isActive
            let shown = NSCursor.currentSystem.map { shapeKey($0) } ?? []
            let wanted = edge.map { shapeKey($0.hoverCursor) } ?? []
            log("P23: before=\(before) after=\(after) way=\(way) pinned=\(isPinned) active=\(hudActive) shown=\(shown) wanted=\(wanted)")
            pointer.move(to: neutralBackdropPoint(), steps: 4, stepDelay: 0.01)
            spin(0.2)
            // Assert
            let expected = NSRect(x: before.minX, y: before.minY + way.height, width: before.width + way.width, height: before.height - way.height)
            expect.isTrue(abs(after.minX - expected.minX) <= 1 && abs(after.maxY - expected.maxY) <= 1
                            && abs(after.width - expected.width) <= 2 && abs(after.height - expected.height) <= 2,
                          found: "the preview at \(after) after the drag", expected: "\(expected), its top left corner where it was")
            expect.equal(isPinned, true, "the preview pinned after the drag")
            expect.equal(hudActive, false, "the HUD the active app while the pointer rests on the edge (the case needs another app in front)")
            expect.isTrue(!sameShape(wanted, shapeKey(NSCursor.arrow)), found: "the edge's cursor \(wanted) is the arrow", expected: "a resize cursor")
            expect.isTrue(sameShape(shown, wanted), found: "the system's cursor \(shown) on the preview's right edge", expected: "the edge's resize cursor \(wanted)")
        }
    }

    /// P15 (issue 84): the real pointer resting on the Explainer's left edge shows the resize cursor while another app is active.
    private func showsTheResizeCursorInTheBackground() {
        // Value: protects=issue 84, the pointer stayed an arrow over the edges and grips of the HUD's panels: the window
        //   server takes a cursor change only from the active app, and the HUD stays in the background. With another app
        //   active, the real pointer resting on the Explainer's left edge makes the system show the edge's resize cursor;
        //   fails_when=the HUD no longer allows itself to set the cursor in the background at launch
        //   (allowCursorInBackground), or the edge's tracking area stops setting it;
        //   why_new=W55 of the acting check reads the HUD's own NSCursor.current, which changes even when the screen keeps
        //   the arrow (its no_claim);
        //   seam=the real pointer moved with posted mouse-moved events (CGEvent at the HID event tap) over the inert
        //   backdrop; NSCursor.currentSystem, the shape the window server shows, compared by its hot spot and proportions
        //   (the system's cursor image comes at the display's scale);
        //   no_claim=the other edges and grips (W50 of the preview check holds their tracking areas), and a capture of
        //   the cursor on screen
        report.test("P15", "the real pointer resting on the Explainer's left edge shows the resize cursor while another app is active") { expect in
            // Arrange: no preview, the pointer on the inert backdrop, the Explainer in front at its level
            resetState()
            explainer.bringToFront()
            guard let root = explainer.panel.contentView,
                  let edge = views(EdgeResizeHandle.self, in: root).first(where: { $0.edges == [.left] }) else {
                expect.isTrue(false, found: "no left edge handle in the Explainer", expected: "the Explainer's left edge handle")
                return
            }
            root.layoutSubtreeIfNeeded()
            let box = explainer.panel.convertToScreen(edge.convert(edge.bounds, to: nil))
            let onEdge = NSPoint(x: box.midX, y: box.midY)
            let wanted = shapeKey(edge.hoverCursor), arrow = shapeKey(NSCursor.arrow)
            // Act: the real pointer comes to rest on the edge
            pointer.move(to: onEdge, steps: 8, stepDelay: 0.015)
            spin(0.4)
            let hudActive = NSApp.isActive
            let system = NSCursor.currentSystem
            let shown = system.map { shapeKey($0) } ?? []
            log("P15: edge=\(box) point=\(onEdge) active=\(hudActive) shown=\(shown) wanted=\(wanted) arrow=\(arrow)")
            // The pointer back on the backdrop, where the arrow is
            pointer.move(to: neutralBackdropPoint(), steps: 4, stepDelay: 0.01)
            spin(0.2)
            // Assert
            expect.equal(hudActive, false, "the HUD the active app while the pointer rests on the edge (the case needs another app in front)")
            expect.isTrue(!sameShape(wanted, arrow), found: "the edge's resize cursor \(wanted) and the arrow \(arrow) alike",
                          expected: "two shapes the case can tell apart")
            expect.isTrue(sameShape(shown, wanted), found: "the system's cursor \(shown) on the Explainer's left edge",
                          expected: "the edge's resize cursor \(wanted), not the arrow \(arrow)")
        }
    }

    private func showsTheShapeOfThePlaceAfterADrag() {
        // Value: protects=issue 329: the pointer shows the resize cursor on the Explainer's edge also when it comes from the page,
        //   and the arrow over the page again after a drag of that edge, while another app is active;
        //   fails_when=the shape goes by the handles' tracking areas alone: the edge reached from the page keeps the arrow, and
        //   after a drag the resize cursor stays over the page until the pointer leaves the Explainer;
        //   why_new=P15 reaches the edge from outside, and nothing read the pointer over the page;
        //   seam=NSCursor.currentSystem for what the window server shows; moves and a press posted as a mouse posts them;
        //   no_claim=the Mirror's edges, which have the same handles and the same watch
        report.test("P24", "the pointer shows the resize cursor on the Explainer's edge when it comes from the page, and the arrow on the page after a drag of that edge") { expect in
            // Arrange: the pointer on the page
            resetState()
            explainer.bringToFront()
            defer { settings.perform("explain.reset") }
            let before = explainer.panel.frame
            guard let edge = views(EdgeResizeHandle.self, in: explainer.panel.contentView).first(where: { $0.edges == [.left] }) else {
                expect.isTrue(false, found: "no left edge handle in the Explainer", expected: "the Explainer's left edge handle")
                return
            }
            let resize = shapeKey(edge.hoverCursor), arrow = shapeKey(NSCursor.arrow)
            func rest(at place: NSPoint) -> [Double] {
                pointer.move(to: place, steps: 12, stepDelay: 0.015)
                spin(0.4)
                return NSCursor.currentSystem.map { shapeKey($0) } ?? []
            }
            func onPage() -> NSPoint { NSPoint(x: explainer.panel.frame.midX, y: explainer.panel.frame.midY) }
            func onEdge() -> NSPoint { NSPoint(x: explainer.panel.frame.minX + 3, y: explainer.panel.frame.midY) }
            _ = rest(at: onPage())
            // Act: onto the edge, a drag of 60 pt inwards, back over the page, and onto the edge once more
            let fromThePage = rest(at: onEdge())
            let start = onEdge(), end = NSPoint(x: start.x + 60, y: start.y)
            let number = pointer.pressDown(at: start)
            pointer.drag(to: end, steps: 24, number: number)
            spin(0.1)
            pointer.release(at: end, moving: false, number: number)
            spin(0.2)
            let narrower = before.width - explainer.panel.frame.width
            let pageAfterTheDrag = rest(at: onPage())
            let edgeAfterTheDrag = rest(at: onEdge())
            let hudActive = NSApp.isActive
            log("P24: fromThePage=\(fromThePage) narrower=\(narrower) page=\(pageAfterTheDrag) edge=\(edgeAfterTheDrag) resize=\(resize) arrow=\(arrow)")
            pointer.move(to: neutralBackdropPoint(), steps: 4, stepDelay: 0.01)
            spin(0.2)
            // Assert
            expect.equal(hudActive, false, "the HUD the active app (the case needs another app in front)")
            expect.isTrue(abs(narrower - 60) <= 2, found: "the Explainer \(narrower) pt narrower after the drag", expected: "60")
            expect.isTrue(sameShape(fromThePage, resize), found: "the cursor \(fromThePage) on the edge reached from the page", expected: "the resize cursor \(resize)")
            expect.isTrue(sameShape(pageAfterTheDrag, arrow), found: "the cursor \(pageAfterTheDrag) on the page after the drag", expected: "the arrow \(arrow)")
            expect.isTrue(sameShape(edgeAfterTheDrag, resize), found: "the cursor \(edgeAfterTheDrag) on the edge after that", expected: "the resize cursor \(resize)")
        }
    }
}
