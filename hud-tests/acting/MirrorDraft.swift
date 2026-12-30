// Phase K of the acting check (issue 77): what a draft in the Mirror's Input box holds back, read from the HUD's own
// `typing` file, status line and Mirror button, on the check's clock. The box is the HUD's own text view (issue 98):
// the check makes it the Mirror's first responder and puts text into it without a key, and the key window is the
// check's (`HUD.mirrorIsKey`), so the scratch HUD never takes the keyboard from the user's app (W100, W101, W103 to
// W105, W115, W116, W184 and W185). W102 held the older message box that was hidden under the page; it went when one box took
// the place of both. Real clicks and keys on the real box are hud-mirror-pointer-check's.
import AppKit
@testable import StatusHUD

/// Whether the Mirror is the key window, as the check says it is.
///
/// Why a class: the HUD reads it through `HUD.mirrorIsKey` while a case changes it, and an `inout` variable read
/// by that closure during the case's own access traps (Swift's exclusive access).
final class KeyWindowStandIn {
    var isKey = false
}

extension ActingCheck {
    // MARK: K, a draft in the Mirror's Input box

    /// The line while the box has the keyboard.
    private var typingLine: String { "入力中：Enter で送信。画面操作は待機中です" }
    /// The line while a draft waits.
    /// The check runs with no shortcut that summons the Mirror (settings.json: mirror.summonKey 0), so the line names none.
    private var draftNotice: String { "Mirror の Input box に Draft があります。画面操作は 30 秒待ちます" }

    /// What the HUD shows of a draft now: the `typing` file, the status line, and the Mirror button's dot.
    private func draftSeen() -> String {
        "typing \(exists(typingPath)), line \(hud.sentenceLabel.stringValue), dot \(hud.mirrorButton.badgeColor == nil ? "none" : "orange")"
    }

    /// The Input box takes or loses the keyboard: it becomes or stops being the Mirror's first responder, and the
    /// Mirror the key window as the check says it is.
    func boxKeyboard(_ has: Bool, window: KeyWindowStandIn) {
        window.isKey = has
        hud.mirror.makeFirstResponder(has ? hud.inputBox.textView : nil)
        // The key window is the check's own: the HUD hears of its change as it hears of AppKit's
        hud.mirrorKeyChanged(isKey: has)
        // The box remembers the app the user came from: a scratch HUD gives the keyboard back to none
        hud.mirrorPreviousApp = nil
    }

    /// Put a text into the Input box in place of what it holds, as a dictation tool does: no key is pressed.
    func boxText(_ text: String) {
        hud.inputBox.textView.insertText(text, replacementRange: NSRange(location: 0, length: (hud.inputBox.text as NSString).length))
    }

    /// A window the window server lists in front of the bar and over part of it, as W185 reads the list when the server
    /// never reports the bar visible (issue 168).
    struct WindowOverBar {
        /// `owner@layer x,y w×h`; a window of this process adds its class and whether it is opaque and click-through.
        let line: String
        /// Its bounds, counted down from the top-left corner of the first display.
        let box: CGRect
        /// Whether it can take the bar's report away: a window of this process that is clear and click-through (the
        /// border, the effects layer) and the clear window of the Dock cannot; any other window counts as one that can.
        let hides: Bool
    }

    /// The windows in front of `window` and over part of it (any process's, the check's own included), and the bounds
    /// of `window` in the same coordinates. Nil when the window server lists no such window on screen at all.
    func windowsOver(_ window: NSWindow) -> (bounds: CGRect, over: [WindowOverBar])? {
        // On screen, front to back
        let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
        guard let index = list.firstIndex(where: { ($0[kCGWindowNumber as String] as? Int) == window.windowNumber }),
              let primary = NSScreen.screens.first else { return nil }
        // The window list counts down from the top-left corner of the first display
        let frame = window.frame
        let mine = CGRect(x: frame.minX, y: primary.frame.maxY - frame.maxY, width: frame.width, height: frame.height)
        let over = list[..<index].compactMap { info -> WindowOverBar? in
            guard let bounds = info[kCGWindowBounds as String] as? [String: Any],
                  let box = CGRect(dictionaryRepresentation: bounds as CFDictionary), box.intersects(mine),
                  (info[kCGWindowAlpha as String] as? Double ?? 1) > 0 else { return nil }
            let owner = info[kCGWindowOwnerName as String] as? String ?? "?"
            let layer = info[kCGWindowLayer as String] as? Int ?? 0
            var line = "\(owner)@\(layer) \(Int(box.minX)),\(Int(box.minY)) \(Int(box.width))x\(Int(box.height))"
            // One of this process's windows: which kind, and whether it can hide anything
            guard let number = info[kCGWindowNumber as String] as? Int, let own = NSApp.window(withWindowNumber: number) else {
                // The Dock keeps a clear window over the whole screen for the first minutes after a hosted Mac has started
                // (until 154, 164 and 221 s after it on three of five, issue 255): the window server reported a bar under
                // it visible
                return WindowOverBar(line: line, box: box, hides: !(owner == "Dock" && layer == 2006))
            }
            line += " \(type(of: own))\(own.isOpaque ? " opaque" : "")\(own.ignoresMouseEvents ? " click-through" : "")"
            return WindowOverBar(line: line, box: box, hides: own.isOpaque || !own.ignoresMouseEvents)
        }
        return (mine, over)
    }

    /// Whether some part of `bounds` lies outside every window over it that can hide it, read every 10 pt: the window
    /// server then reports the window visible. In the Cua VM (macOS 26.5) a bar under a clear click-through window over
    /// the whole screen, or under an opaque one over half of it, stayed reported visible; under an opaque one over all
    /// of it, it did not.
    func partShows(_ bounds: CGRect, under over: [WindowOverBar]) -> Bool {
        let hiding = over.filter(\.hides).map(\.box)
        for x in stride(from: bounds.minX + 1, to: bounds.maxX, by: 10) {
            for y in stride(from: bounds.minY + 1, to: bounds.maxY, by: 10) where !hiding.contains(where: { $0.contains(CGPoint(x: x, y: y)) }) {
                return true
            }
        }
        return false
    }

    /// W100, W101, W103 to W105, W115, W116, W184, W185 and W288.
    func phaseMirrorDraft() {
        let window = KeyWindowStandIn()
        let savedIsKey = hud.mirrorIsKey
        hud.mirrorIsKey = { window.isKey }
        defer {
            settings.set("mirror.visible", 0)
            hud.mirrorIsKey = savedIsKey
            try? FileManager.default.removeItem(atPath: mirrorSuspendPath)
            if hudHidden { hud.toggleHidden() }
            hud.mirror.makeFirstResponder(nil)
            boxText("")
            try? FileManager.default.removeItem(atPath: mirrorPageDir)
            try? FileManager.default.removeItem(atPath: mirrorTranscriptPath)
            try? FileManager.default.removeItem(atPath: mirrorOwnerPath)
            hud.mirrorPreviousApp = nil
            hud.pendingInput = nil
            hud.pendingBar.removeFromSuperlayer()
            hud.reloadFeed(force: true)
            reach { !exists(typingPath) && self.hud.mirrorButton.badgeColor == nil && !exists(mirrorDraftPath) }
        }
        // The Mirror open with its page shown, as when a user writes: a stub page that the check tells it is ready (as in phase J)
        settings.set("mirror.visible", 1)
        try? FileManager.default.createDirectory(atPath: mirrorPageDir, withIntermediateDirectories: true)
        try? "<!doctype html><html><body></body></html>\n".write(toFile: mirrorPagePath, atomically: true, encoding: .utf8)
        try? "issue-77-session\n".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
        try? "{\"sessionId\":\"issue-77-session\",\"rows\":[]}\n".write(toFile: mirrorTranscriptPath, atomically: true, encoding: .utf8)
        let paged = reach { !self.hud.mirrorPage.webView.isHidden }
        hud.mirrorPage.handlePageMessage(["type": "ready"])

        // W100. Value: protects=issue 77: a draft left in the box when it lost the keyboard keeps the agent waiting for
        //   30 s on the HUD's clock, with the bar's notice in place of the typing line, then lets it go and the Mirror's
        //   button carries the dot of a waiting Dialog; fails_when=the draft holds for good (the bug), not at all, or the
        //   bar and the button do not say it; no_claim=the boundary at exactly 30 s (U168)
        var w100 = Expectation()
        w100.isTrue(paged, found: "the page hidden", expected: "the Mirror's page shown")
        boxKeyboard(true, window: window)
        boxText("この処理が失敗する理由を")
        w100.isTrue(reach { exists(typingPath) && self.hud.sentenceLabel.stringValue == self.typingLine }, found: draftSeen(), expected: "typing and the typing line while the box has the keyboard")
        boxKeyboard(false, window: window)
        w100.isTrue(reach { exists(typingPath) && self.hud.sentenceLabel.stringValue == self.draftNotice }, found: draftSeen(), expected: "typing and the draft's notice once the box lost the keyboard")
        clock.now += 29
        spin(0.5)
        w100.isTrue(exists(typingPath) && hud.sentenceLabel.stringValue == draftNotice && hud.mirrorButton.badgeColor == nil, found: draftSeen(),
                    expected: "typing, the notice and no dot 29 s later")
        clock.now += 2
        w100.isTrue(reach { !exists(typingPath) && self.hud.lastMode != "typing" && self.hud.mirrorButton.badgeColor == .systemOrange },
                    found: draftSeen(), expected: "no typing, another line and the orange dot on the Mirror's button 31 s later")
        report.record("W100", "a draft that lost the keyboard keeps typing with the bar's notice for 30 s on the HUD's clock, then the Mirror's button carries a dot", w100)

        // W101. Value: protects=issue 77: the box that has the keyboard keeps the agent waiting however long it has it;
        //   giving it the keyboard again takes the dot away, and an emptied box holds nothing and has no dot;
        //   fails_when=the 30 s cut a box in use, or the dot stays; no_claim=a real key window (P12 of the pointer check)
        var w101 = Expectation()
        boxKeyboard(true, window: window)
        w101.isTrue(reach { exists(typingPath) && self.hud.mirrorButton.badgeColor == nil && self.hud.sentenceLabel.stringValue == self.typingLine },
                    found: draftSeen(), expected: "typing, the typing line and no dot once the box has the keyboard again")
        clock.now += 40
        spin(0.5)
        w101.isTrue(exists(typingPath) && hud.sentenceLabel.stringValue == typingLine, found: draftSeen(), expected: "typing 40 s later while the box has the keyboard")
        boxKeyboard(false, window: window)
        boxText("")
        w101.isTrue(reach { !exists(typingPath) && self.hud.mirrorButton.badgeColor == nil }, found: draftSeen(), expected: "no typing and no dot once the box is empty without the keyboard")
        report.record("W101", "the box with the keyboard keeps typing past 30 s, the keyboard back takes the dot away, and an empty box holds nothing", w101)

        // Value: protects=the visible Draft and typing lines while the mode stays typing
        //   fails_when=refresh repeats a line or misses a Draft that a layout notice covered
        //   seam=the acting check holds HUD.speak and the clock; no_claim=VoiceOver playback
        report.test("W288", "the Status bar announces each visible Draft and return to typing once, even after a layout notice") { expect in
            // Arrange
            boxKeyboard(true, window: window)
            boxText("続き")
            hud.refresh()
            let start = spoken.count
            // Act
            boxKeyboard(false, window: window)
            hud.refresh()
            hud.refresh()
            boxKeyboard(true, window: window)
            hud.refresh()
            hud.refresh()
            hud.showLayoutNotice(.turnedOff)
            boxKeyboard(false, window: window)
            hud.refresh()
            // Assert
            expect.equal(hud.sentenceLabel.stringValue, LayoutNotice.turnedOff.line, "the layout notice covers the Draft")
            expect.equal(Array(spoken.dropFirst(start)), [draftNotice, typingLine], "only the two visible changes")
            clock.now += 5
            hud.refresh()
            hud.refresh()
            expect.equal(hud.sentenceLabel.stringValue, draftNotice, "the Draft after the notice expires")
            expect.equal(Array(spoken.dropFirst(start)), [draftNotice, typingLine, draftNotice], "one more Draft announcement")
            boxText("")
            hud.refresh()
        }

        // W103. Value: protects=issue 77, finding 9 of the plan: hiding the HUD gives the box's keyboard back and lowers
        //   typing, but the draft is still in the box: shown again, it holds the agent with the notice;
        //   fails_when=giving the keyboard back is taken for emptying the box (typing off after hide and show, as seen in
        //   CI before the fix); no_claim=a real key window (P12 of the pointer check)
        var w103 = Expectation()
        boxKeyboard(true, window: window)
        boxText("もう少し詳しく説明してください")
        w103.isTrue(reach { exists(typingPath) }, found: draftSeen(), expected: "typing while the box has the keyboard and a draft")
        hud.toggleHidden()
        window.isKey = false
        w103.equal(exists(typingPath), false, "typing right after the HUD was hidden")
        w103.equal(hud.mirror.firstResponder === hud.inputBox.textView, false, "the box is the Mirror's first responder after the HUD was hidden")
        w103.equal(hud.inputBox.text, "もう少し詳しく説明してください", "the box's text after the HUD was hidden")
        hud.toggleHidden()
        w103.isTrue(reach { exists(typingPath) && self.hud.sentenceLabel.stringValue == self.draftNotice }, found: draftSeen(),
                    expected: "typing and the notice for the draft still in the box once the HUD is shown again")
        report.record("W103", "hiding the HUD gives the box's keyboard back and lowers typing; shown again, the draft still in the box holds with the notice", w103)

        // W104. Value: protects=issue 77: a Mirror concealed for a click (dw click-xy's mirror-suspend) holds nothing back,
        //   and the draft holds again once it is back within the 30 s; fails_when=a concealed Mirror holds dw, or the
        //   draft is forgotten across the concealment; no_claim=the chat window in front (U169)
        var w104 = Expectation()
        FileManager.default.createFile(atPath: mirrorSuspendPath, contents: Data())
        w104.isTrue(reach { !exists(typingPath) }, found: draftSeen(), expected: "no typing while the Mirror is concealed for a click")
        try? FileManager.default.removeItem(atPath: mirrorSuspendPath)
        w104.isTrue(reach { exists(typingPath) && self.hud.sentenceLabel.stringValue == self.draftNotice }, found: draftSeen(), expected: "typing and the notice once the Mirror is back")
        report.record("W104", "a Mirror concealed for a click holds nothing; back within 30 s, the draft holds again", w104)

        // W184. Value: protects=issue 107: a click whose suspension meets the focused Input box
        //   must yield. A key delivered to that box is visible;
        //   fails_when=the Mirror is transparent while the box still receives keys, or typing falls;
        //   seam=AppKit's first responder, a held key window and a key handed to the window;
        //   no_claim=a global key event or a real click (packages/dw holds the yield)
        report.test("W184", "a click cannot conceal the Mirror under a key typed in its box") { expect in
            boxKeyboard(true, window: window)
            let before = hud.inputBox.text
            FileManager.default.createFile(atPath: mirrorSuspendPath, contents: Data())
            defer {
                try? FileManager.default.removeItem(atPath: mirrorSuspendPath)
                hud.refresh()
            }
            hud.refresh()
            if let key = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
                                          windowNumber: hud.mirror.windowNumber, context: nil, characters: "a",
                                          charactersIgnoringModifiers: "a", isARepeat: false, keyCode: 0) {
                hud.mirror.sendEvent(key)
            }
            expect.isTrue(hud.mirror.isVisible && hud.mirror.alphaValue > 0 && !hud.mirror.ignoresMouseEvents,
                          found: draftSeen(), expected: "the Mirror visible while its box receives the key")
            expect.isTrue(exists(typingPath) && hud.inputBox.text != before, found: draftSeen(),
                          expected: "the key in the box and typing still raised")

            // Commit any marked text and restore the draft before the send check.
            hud.inputBox.textView.unmarkText()
            boxText(before)
            // Focus can leave after the last refresh but before dw checks typing again.
            boxKeyboard(false, window: window)
            expect.isTrue(!exists(typingPath) && hud.mirror.ignoresMouseEvents && hud.mirror.alphaValue == 0,
                          found: draftSeen(), expected: "the Mirror steps aside before the click can proceed")
        }

        // Value: protects=issue 108, a refresh made the Input box wait for the window server on a busy Mac
        //   fails_when=the CLI keeps default QoS for the UI or raises the visible bar on every typing refresh
        //   seam=the main thread's requested class and the window server's order of two panels at the same level; when the
        //   window server never reports the bar visible and part of it lies outside every window over it that can hide it
        //   (hosted Macs, issue 168), the case stands in for HUD.barReportedVisible, read from the window list
        //   no_claim=key latency under load (scripts/hud-typing-bench measures it)
        report.test("W185", "typing gets user-interactive QoS and a visible Status bar keeps its place until the keyboard leaves the Input box") { expect in
            // Arrange a second panel beside the bar, where it cannot cover a control.
            boxKeyboard(true, window: window)
            hud.refresh()
            // AppKit can still report the bar as occluded after hide and show. An occluded bar must rise.
            // Require a visible bar before the marker goes in front. Never wait between the refresh and its order check.
            func barIsReady() -> Bool {
                self.hud.panel.isVisible && self.hud.barReportedVisible()
                    && self.hud.draftHold == .typing && !self.hud.settingsCard.isOpen
                    && !(self.hud.dialog.panel.isVisible && self.hud.panel.frame.intersects(self.hud.dialog.panel.frame))
            }
            var ready = reach { barIsReady() }
            // On hosted Macs the window server at times never reports a window of a HUD that just started as visible,
            // though nothing covers it, and nothing the case does in that run gets the report (issue 168, runs 50741682762
            // and 50753248199: ordering the bar out and in, a new window, a move of the bar and 30 s of waiting changed
            // nothing). The case then asks the window list: when some part of the bar lies outside every window over it
            // that can hide it, it stands in for the report until it ends
            let reported = hud.barReportedVisible
            defer { hud.barReportedVisible = reported }
            let listed = ready ? nil : windowsOver(hud.panel)
            let over = listed.map { $0.over.isEmpty ? "nothing" : $0.over.map(\.line).joined(separator: "; ") } ?? "(the window server lists no bar)"
            if !ready, hud.panel.isVisible, !hud.panel.occlusionState.contains(.visible), let listed, partShows(listed.bounds, under: listed.over) {
                print("  · W185: the window server never reported the bar visible, and part of it lies outside every window over it "
                      + "that can hide it (over it: \(over)): the case stands in for the report")
                fflush(stdout)
                hud.barReportedVisible = { true }
                ready = reach { barIsReady() }
            }
            expect.isTrue(ready, found: "\(draftSeen()), visible \(hud.panel.isVisible), occlusion \(hud.panel.occlusionState.rawValue), over the bar \(over)",
                          expected: "an uncovered Status bar and a focused Input box before ordering the marker")
            let marker = NSPanel(contentRect: NSRect(x: hud.panel.frame.minX, y: hud.panel.frame.minY - 2, width: 1, height: 1),
                                 styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            marker.level = .statusBar
            marker.ignoresMouseEvents = true
            marker.orderFrontRegardless()
            defer { marker.orderOut(nil) }
            func order() -> [Int] {
                (NSWindow.windowNumbers() ?? []).map(\.intValue).filter { $0 == marker.windowNumber || $0 == hud.panel.windowNumber }
            }
            let before = order()

            // Act
            hud.refresh()
            let whileTyping = order()
            let qos = qos_class_self()
            hud.panel.orderOut(nil)
            hud.refresh()
            let restored = hud.panel.isVisible
            marker.orderFrontRegardless()
            boxKeyboard(false, window: window)
            hud.refresh()

            // Assert
            expect.equal(qos.rawValue, QOS_CLASS_USER_INTERACTIVE.rawValue, "the Input box's main thread QoS")
            expect.equal(before, [marker.windowNumber, hud.panel.windowNumber], "the order before the refresh")
            expect.equal(whileTyping, [marker.windowNumber, hud.panel.windowNumber], "the order while typing")
            expect.equal(restored, true, "the refresh restores an ordered-out bar even while typing")
            expect.equal(order(), [hud.panel.windowNumber, marker.windowNumber], "the order after focus leaves")
        }

        // W105. Value: protects=issue 77: a sent Prompt lowers typing at once: the box is empty and has given the
        //   keyboard back before the next look of the HUD's timer;
        //   fails_when=typing stays up after a Prompt until the timer's next look, or the sent text stays in the box;
        //   no_claim=what the Bridge does with the Prompt; that the page loading again keeps a Draft (W155)
        var w105 = Expectation()
        boxKeyboard(true, window: window)
        reach { exists(typingPath) }
        let linesBefore = ((try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? "").split(separator: "\n").count
        hud.inputBox.press(.enter(shift: false, option: false))
        window.isKey = false
        w105.equal(exists(typingPath), false, "typing right after the Prompt was sent")
        w105.equal(hud.inputBox.text, "", "the box's text right after the Prompt was sent")
        w105.equal(((try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? "").split(separator: "\n").count - linesBefore, 1, "lines the Prompt added to the inbox")
        boxText("次の書きかけ")
        w105.isTrue(reach { exists(typingPath) && self.hud.sentenceLabel.stringValue == self.draftNotice }, found: draftSeen(), expected: "typing and the notice for a new draft without the keyboard")
        hud.pendingInput = nil
        hud.pendingBar.removeFromSuperlayer()
        report.record("W105", "a sent Prompt empties the box and lowers typing at once, and a new draft without the keyboard holds with the notice", w105)

        // W115. Value: protects=issue 71 with issue 77: while the box holds a draft (typing is on), a press on a Dialog
        //   that could not be written is said on the bar ahead of the typing line: the Dialog takes no keyboard from the
        //   box, so typing stays on; fails_when=the typing line hides the line of a press that was not sent (HUD.refresh
        //   read it in the default branch only); no_claim=the 6 s the line shows (W92)
        var w115 = Expectation()
        boxKeyboard(true, window: window)
        w115.isTrue(reach { exists(typingPath) && self.hud.sentenceLabel.stringValue == self.typingLine }, found: draftSeen(), expected: "typing and the typing line")
        for path in [dialogWaiterPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
        try? "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"w115-1\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"このまま進めますか\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
        w115.isTrue(reach { self.hud.dialog.id == "w115-1" && self.hud.dialog.okButton.isEnabled }, found: "Dialog \(hud.dialog.id)", expected: "the Dialog w115-1 with its answers enabled")
        if !FileManager.default.fileExists(atPath: inboxPath) { FileManager.default.createFile(atPath: inboxPath, contents: nil) }
        try? FileManager.default.setAttributes([.posixPermissions: 0o444], ofItemAtPath: inboxPath)
        hud.dialog.okButton.performClick(nil)
        w115.equal(hud.sentenceLabel.stringValue, "「続ける」を送れませんでした。もう一度押してください", "the bar's line after a press that was not sent, while typing")
        w115.equal(exists(typingPath), true, "typing while that line shows")
        try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: inboxPath)
        for path in [dialogPath, dialogHeldPath] { try? FileManager.default.removeItem(atPath: path) }
        hud.pendingInput = nil
        reach { self.hud.dialog.id.isEmpty }
        report.record("W115", "while a draft keeps typing on, a press that was not sent is said on the bar ahead of the typing line", w115)

        // W116. Value: protects=issue 77: a draft in a Mirror the user closed holds nothing back (they cannot see that it
        //   keeps the agent waiting), and after 30 s the Mirror's button carries the dot; opened again, the draft left for
        //   that long still holds nothing; fails_when=only a concealed Mirror counts as out of sight, and a closed one
        //   holds dw for 30 s with a notice about a box that is not on screen; no_claim=the Mirror's own close button (it
        //   sets the same setting);
        //   detail=only a concealed Mirror counts as out of sight (`updateTypingFlag`)
        var w116 = Expectation()
        boxKeyboard(true, window: window)
        w116.isTrue(reach { exists(typingPath) }, found: draftSeen(), expected: "typing while the box has the keyboard and a draft")
        hud.closeMirror()
        boxKeyboard(false, window: window)
        w116.isTrue(reach { !self.hud.mirror.isVisible && !exists(typingPath) && self.hud.lastMode != "typing" }, found: draftSeen() + ", Mirror shown \(hud.mirror.isVisible)",
                    expected: "the Mirror closed, no typing and another line")
        clock.now += 31
        w116.isTrue(reach { !exists(typingPath) && self.hud.mirrorButton.badgeColor == .systemOrange }, found: draftSeen(), expected: "no typing and the dot 31 s later")
        settings.set("mirror.visible", 1)
        w116.isTrue(reach { self.hud.mirror.isVisible }, found: "the Mirror closed", expected: "the Mirror open again")
        spin(0.6)
        w116.isTrue(!exists(typingPath) && hud.mirrorButton.badgeColor == .systemOrange, found: draftSeen(), expected: "no typing and the dot with the Mirror open again")
        report.record("W116", "a draft in a Mirror the user closed holds nothing back, and the Mirror's button carries the dot after 30 s", w116)
    }
}
