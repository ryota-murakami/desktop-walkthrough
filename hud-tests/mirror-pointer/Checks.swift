// The cases of the Mirror's pointer check (issue 77): a click on the Input box that holds text, with another app in
// front, under real clicks and keys (P5 to P7); a key posted with a modifier's flag alone, without and with
// `StatusHUD --release-modifiers` (P8, P9), which leaves a modifier the hand holds alone (P10), and the running HUD
// releasing one by itself (P14); Esc on the box (P11);
// a draft the user left, on the bar (P12); and a drag of the bar that rests before the release (P13, #75).
// Issue 98: the box is the HUD's own text view, so the cases read it from the HUD and no longer from the page; and
// real keys on it: Return, Shift+Return, Option+Return, a backslash and Return, Esc and a letter (P16), the system's
// Japanese input method (P19), a conversion done again over committed text (P17) and a phrase confirmed by typing
// on (P18). There is no P15 here: that id is hud-preview-pointer-check's (issue 84).
// Issue 374: the bar over the menu bar keeps the clicks on its words (P31, P32). Issue 379: a bar let go near the top (P33).
import AppKit
import Carbon.HIToolbox
@testable import StatusHUD

/// The text a case leaves in the Input box: one line of code, as in the report of issue 77 (28 characters).
private let draftText = "'required_without:order_ids'"

/// The Input box as the HUD has it: the text, the selection, whether its text view is the Mirror's first responder
/// and whether the Mirror is the key window.
struct BoxState: Equatable, CustomStringConvertible {
    var text = ""
    var start = -1
    var end = -1
    var isActive = false
    var mirrorIsKey = false
    var description: String { "text \(String(reflecting: text)), selection \(start)..<\(end), first responder \(isActive), Mirror key \(mirrorIsKey)" }
}

/// One run of the Mirror's pointer check: the real HUD with its real page, the check's hands, another app.
///
/// Why it exists: the acting check puts text and keys into the box in process; only the window server's own
/// clicks and keys show what a user's click on the box does, and what a chord left set does to it. Created once by
/// hud-tests/mirror-pointer/main.swift once the HUD's page is ready.
final class MirrorPointerCheck {
    let hud: HUD
    let report: TestReport
    let scratch: String
    let wantsCaptures: Bool
    /// The program `dw` runs, built from hud/*.swift as `dw` builds it.
    let statusHUD: String
    let hands = HardwareInput()
    let other = OtherApp()
    /// Seconds added to the HUD's clock: the 30 s of a draft pass without 30 s of waiting.
    var clockAhead: TimeInterval = 0

    init(hud: HUD, report: TestReport, scratch: String, wantsCaptures: Bool, statusHUD: String) {
        self.hud = hud
        self.report = report
        self.scratch = scratch
        self.wantsCaptures = wantsCaptures
        self.statusHUD = statusHUD
    }

    /// Run every case, in an order where each leaves the state the next one needs.
    func run() {
        clicksWithAnotherAppInFront()
        chordsWithoutAndWithTheRelease()
        heldModifierStays()
        watchReleases()
        escOnTheBox()
        keysOnTheBox()
        japaneseTyping()
        questionBesideTheWork()
        draftOnTheBar()
        uiTermsUnderAPointer()
        // The last three move the bar to the top of the screen
        dragThatRests()
        clicksOverTheMenuBar()
        dragToTheTop()
    }

    // MARK: the box

    /// The Input box as the HUD has it now.
    func box() -> BoxState {
        let view = hud.inputBox.textView
        let selection = view.selectedRange()
        return BoxState(text: view.string, start: selection.location, end: selection.location + selection.length,
                        isActive: hud.mirror.firstResponder === view, mirrorIsKey: hud.mirror.isKeyWindow)
    }

    /// The box once the HUD has handled the click that was just posted: a posted click reaches the app a moment
    /// later. Waits until the caret stands at `index` or 1 s passed, then reads; a click that never places the
    /// caret still fails its case.
    ///
    /// @param index - The character the click was made on.
    func boxAfterClick(onCharacter index: Int) -> BoxState {
        reach(within: 1) { let seen = self.box(); return seen.start == index && seen.end == index }
        return box()
    }

    /// The box once the HUD has handled the key that was just posted: a posted key reaches the app when its main
    /// thread gets to it, as a posted click does ({@link boxAfterClick}). On a CI runner (macOS 26) the letter after
    /// the click was once not in the box 0.4 s after the key, with the caret, the first responder and the key
    /// window all right. Waits until the text is no longer `before` or 2 s passed, then reads, and writes a wait of
    /// more than 0.1 s into the log; a key that never goes in still fails its case.
    ///
    /// @param before - The box's text before the key.
    /// @param what - The case, for the log's line.
    func boxAfterKey(changedFrom before: String, _ what: String) -> BoxState {
        let asked = Date()
        let changed = reach(within: 2) { self.box().text != before }
        let waited = Date().timeIntervalSince(asked)
        if waited > 0.1 {
            let keyWindow = NSApp.keyWindow.map { "\(type(of: $0))" } ?? "none"
            let line = "\(what): the key showed in the box "
                + (changed ? String(format: "%.2f s after the keys' own 0.4 s", waited) : "not at all within 2 s (key window \(keyWindow))") + "\n"
            FileHandle.standardError.write(Data(line.utf8))
        }
        return box()
    }

    /// The hint row under the box's text, as it reads.
    func hintRow() -> String { hud.inputBox.keyHintsLabel.stringValue }

    /// Put a draft in the box in place of what it holds, without a key (as a dictation tool does), the caret at
    /// `caret`, with or without the box as the Mirror's first responder.
    func leaveDraft(_ text: String = draftText, caret: Int, focused: Bool) {
        let view = hud.inputBox.textView
        view.insertText(text, replacementRange: NSRange(location: 0, length: (view.string as NSString).length))
        hud.mirror.makeFirstResponder(focused ? view : nil)
        view.setSelectedRange(NSRange(location: caret, length: 0))
        spin(0.3)
    }

    /// Empty the box's undo stack, so that the next Command-Z takes back only what follows.
    ///
    /// Why it exists: an undo manager groups what one event changed and closes the group when the run loop is back
    /// at its top. This check runs inside one callback of the run loop, so that moment never comes (measured: the
    /// group stays open across the nested passes of `spin`), and one Command-Z took back everything since the check
    /// began. Called once the check has put its own text into the box, before the keys whose undo a case reads.
    func startUndoOver() {
        hud.inputBox.textView.undoManager?.removeAllActions()
    }

    /// The screen point over a character of the box's text, from where the box's own layout puts it.
    ///
    /// @param index - The character's index; the point lies on its left third, so a click puts the caret before it.
    func point(atCharacter index: Double) -> NSPoint {
        let view = hud.inputBox.textView
        guard let layoutManager = view.layoutManager, let container = view.textContainer else { return .zero }
        let glyph = layoutManager.glyphIndexForCharacter(at: Int(index))
        let rect = layoutManager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: container)
        let origin = view.textContainerOrigin
        let inView = NSPoint(x: origin.x + rect.minX + rect.width * 0.3, y: origin.y + rect.midY)
        return hud.mirror.convertPoint(toScreen: view.convert(inView, to: nil))
    }

    /// The screen point in the middle of the box's text area: where a click lands in an empty box.
    func pointInBox() -> NSPoint {
        let view = hud.inputBox.textView
        let visible = view.visibleRect
        return hud.mirror.convertPoint(toScreen: view.convert(NSPoint(x: visible.midX, y: visible.midY), to: nil))
    }

    /// Click into the Mirror as soon as a click there reaches it.
    ///
    /// Why it exists: the window server gives a press to the window it shows at the point. On a runner that had just started, a
    /// window of another process lay over the box for a moment and took the click (P28, issue 389). A window of the HUD's own is
    /// not waited for: one that lies over the box is what these cases are to find.
    func clickMirror(at point: NSPoint) {
        reach { NSApp.window(withWindowNumber: NSWindow.windowNumber(at: point, belowWindowWithWindowNumber: 0)) != nil }
        hands.click(at: point)
    }

    /// The `text` of each line the inbox holds.
    func inboxTexts() -> [String] {
        ((try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? "").split(separator: "\n").compactMap { line in
            ((try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any])?["text"] as? String
        }
    }

    /// Leave a draft with the caret at its end, bring TextEdit to the front, click the box on character 8 and type `a`.
    ///
    /// @returns What the box said after the click and after the key, and who was in front after the click.
    func clickAndType() -> (click: BoxState, key: BoxState, front: String, mirrorIsKey: Bool) {
        leaveDraft(caret: draftText.count, focused: true)
        other.bringToFront()
        clickMirror(at: point(atCharacter: 8))
        let click = boxAfterClick(onCharacter: 8), front = other.front, mirrorIsKey = hud.mirror.isKeyWindow
        hands.key(CGKeyCode(kVK_ANSI_A))
        return (click, boxAfterKey(changedFrom: click.text, "the key after a click"), front, mirrorIsKey)
    }

    /// Compare one click-and-type with what a working click gives: the caret at the click, the key at the caret.
    func expectWorkingClick(_ seen: (click: BoxState, key: BoxState, front: String, mirrorIsKey: Bool), into expect: inout Expectation, _ what: String) {
        expect.equal([seen.click.start, seen.click.end], [8, 8], "\(what): the selection after the click (\(seen.click))")
        expect.equal(seen.mirrorIsKey, true, "\(what): the Mirror is the key window after the click (front: \(seen.front))")
        expect.equal(seen.key.text, "'requiread_without:order_ids'", "\(what): the text after the key a (\(seen.key))")
    }

    // MARK: P5 to P7

    /// P5 to P7: one click on a box that holds text, with TextEdit in front, puts the caret at the click and the next
    /// key goes into the box: while a turn runs, while a Next dialog is open, and right after `dw click-xy`.
    func clicksWithAnotherAppInFront() {
        // Value: protects=issue 77, its first acceptance criterion: with text in the Input box and another app in front,
        //   one click on the box shows the caret at the click and the next key goes into the box (a turn runs: the
        //   fixture's live document is busy); fails_when=the click selects, leaves the HUD behind, or the key goes
        //   elsewhere, with no modifier left set; no_claim=a modifier left set (P8)
        var p5 = Expectation()
        // TextEdit's first launch goes on after it says it is in front (its first window comes a moment later): it is
        // started and left to settle before the first click, which else races it
        other.bringToFront()
        spin(1.5)
        p5.equal(systemHoldsAModifier(), false, "a modifier held by the system before the click (flags \(systemFlags()))")
        expectWorkingClick(clickAndType(), into: &p5, "a turn runs")
        report.record("P5", "with text in the Input box and TextEdit in front, while a turn runs, one click puts the caret at the click and the next key goes in", p5)

        // Value: protects=issue 77, its second acceptance criterion, a Dialog: the same with a Next dialog open;
        //   fails_when=the Dialog takes the click or the keyboard; no_claim=the Dialog's own buttons
        var p6 = Expectation()
        try? #"{"id":"77-1","text":"Read this","ok":"次へ","no":"中断","icon":"🙋","buttons":["読んでいます"],"read":true}"#
            .write(toFile: dialogPath, atomically: true, encoding: .utf8)
        p6.isTrue(reach { self.hud.dialog.panel.isVisible && self.hud.dialog.id == "77-1" }, found: "no Dialog on screen (id \(hud.dialog.id))", expected: "the Next dialog open")
        expectWorkingClick(clickAndType(), into: &p6, "a Dialog open")
        try? FileManager.default.removeItem(atPath: dialogPath)
        reach { !self.hud.dialog.panel.isVisible }
        report.record("P6", "the same with a Next dialog open", p6)

        // Value: protects=issue 77, its second acceptance criterion, `dw click-xy`: the same right after the Mirror was
        //   concealed for a click (mirror-suspend) and shown again; fails_when=the Mirror comes back unable to take a
        //   click; no_claim=the click dw makes
        var p7 = Expectation()
        leaveDraft(caret: draftText.count, focused: true)
        other.bringToFront()
        FileManager.default.createFile(atPath: mirrorSuspendPath, contents: Data())
        p7.isTrue(reach { self.hud.mirror.alphaValue == 0 }, found: "the Mirror's alpha \(hud.mirror.alphaValue)", expected: "the Mirror concealed for the click")
        spin(0.75)
        try? FileManager.default.removeItem(atPath: mirrorSuspendPath)
        p7.isTrue(reach { self.hud.mirror.alphaValue == 1 }, found: "the Mirror's alpha \(hud.mirror.alphaValue)", expected: "the Mirror back")
        clickMirror(at: point(atCharacter: 8))
        let click = boxAfterClick(onCharacter: 8), front = other.front, mirrorIsKey = hud.mirror.isKeyWindow
        hands.key(CGKeyCode(kVK_ANSI_A))
        expectWorkingClick((click, boxAfterKey(changedFrom: click.text, "the key after dw click-xy"), front, mirrorIsKey), into: &p7, "after dw click-xy")
        report.record("P7", "the same right after dw click-xy concealed the Mirror for a click", p7)
    }

    // MARK: P8, P9

    /// Run `StatusHUD --release-modifiers` as `dw` does, with a home of its own, and see that it started no HUD.
    ///
    /// @returns Its exit status (-1 when it did not end within 5 s and was ended), what it wrote to standard error,
    ///   and whether it made the state folder under its home.
    func runRelease() -> (status: Int32, stderr: String, madeState: Bool) {
        // What the program's rule will see: the system's flags and the modifier keys' states
        let keys = ChordModifier.allCases.flatMap(\.keys).map { "\($0):\(CGEventSource.keyState(.hidSystemState, key: $0) ? "down" : "up")" }
        let seen = ModifierReleaseRule.plan(flags: CGEventSource.flagsState(.hidSystemState).rawValue)
        FileHandle.standardError.write(Data("before --release-modifiers: flags \(systemFlags()), keys \(keys.joined(separator: " ")), plan \(seen.released)\n".utf8))
        let home = "\(scratch)/release-home-\(UUID().uuidString)"
        try? FileManager.default.createDirectory(atPath: home, withIntermediateDirectories: true)
        let task = Process()
        task.executableURL = URL(fileURLWithPath: statusHUD)
        task.arguments = ["--release-modifiers"]
        task.environment = ["HOME": home, "PATH": "/usr/bin:/bin"]
        let errors = Pipe()
        task.standardError = errors
        task.standardOutput = FileHandle.nullDevice
        guard (try? task.run()) != nil else { return (-2, "could not start \(statusHUD)", false) }
        // A program that started a HUD would still run: it is ended and counts as a failure
        let ended = reach(within: 5) { !task.isRunning }
        if !ended { task.terminate() }
        task.waitUntilExit()
        let text = String(data: errors.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        let madeState = FileManager.default.fileExists(atPath: "\(home)/.local/state/desktop-walkthrough")
        return (ended ? task.terminationStatus : -1, text, madeState)
    }

    /// P8 and P9: a key posted with a modifier's flag alone leaves the modifier set, and the click on the box
    /// misbehaves (Shift: a selection; Command: the HUD left behind); `StatusHUD --release-modifiers` clears it, and
    /// the same click works. The HUD's own watch is off from here to P10: it would release the flag these cases set.
    func chordsWithoutAndWithTheRelease() {
        hud.healsStuckModifiers = false
        var p8 = Expectation()
        var p9 = Expectation()
        // Shift, after seven keys that carry its flag alone
        leaveDraft(caret: draftText.count, focused: true)
        other.bringToFront()
        for _ in 1...7 { hands.flagOnlyKey(CGKeyCode(kVK_DownArrow), .maskShift) }
        spin(1)
        p8.isTrue(systemHolds(.maskShift), found: "flags \(systemFlags())", expected: "Shift set in the system's state after shift+down x7")
        clickMirror(at: point(atCharacter: 8))
        let shiftClick = box()
        hands.key(CGKeyCode(kVK_ANSI_A))
        p8.equal([shiftClick.start, shiftClick.end], [8, 28], "Shift left set: the selection after the click (\(shiftClick))")
        p8.equal(box().text, "'requireA", "Shift left set: the text after the key a")
        let afterShift = runRelease()
        p9.equal(afterShift.status, 0, "exit status of StatusHUD --release-modifiers after shift+down (\(afterShift.stderr))")
        p9.equal(afterShift.madeState, false, "a state folder made by StatusHUD --release-modifiers")
        p9.equal(systemHolds(.maskShift), false, "Shift set after the release (flags \(systemFlags()))")
        expectWorkingClick(clickAndType(), into: &p9, "after shift+down and the release")

        // Command, after one key that carries its flag alone
        leaveDraft(caret: draftText.count, focused: true)
        other.bringToFront()
        hands.flagOnlyKey(CGKeyCode(kVK_ANSI_C), .maskCommand)
        spin(1)
        p8.isTrue(systemHolds(.maskCommand), found: "flags \(systemFlags())", expected: "Command set in the system's state after cmd+c")
        clickMirror(at: point(atCharacter: 8))
        let commandFront = other.front, commandKey = hud.mirror.isKeyWindow
        hands.key(CGKeyCode(kVK_ANSI_A))
        p8.equal(commandFront, "TextEdit", "Command left set: the app in front after the click")
        p8.equal(commandKey, false, "Command left set: the Mirror is the key window after the click")
        p8.equal(box().text, draftText, "Command left set: the text after the key a")
        let afterCommand = runRelease()
        p9.equal(afterCommand.status, 0, "exit status of StatusHUD --release-modifiers after cmd+c (\(afterCommand.stderr))")
        p9.equal(systemHolds(.maskCommand), false, "Command set after the release (flags \(systemFlags()))")
        expectWorkingClick(clickAndType(), into: &p9, "after cmd+c and the release")

        // Value: protects=issue 77, what a modifier left set does, and what the release is for: a key posted at the HID
        //   event tap with Shift's or Command's flag alone leaves it in the system's state, and the click on the box then
        //   selects from the caret to the click, or leaves the HUD behind; fails_when=the fault is no longer reproduced
        //   (macOS no longer keeps such a flag), so P9 and P14 would prove nothing; no_claim=which program left a flag on
        //   the reporter's Mac (agent-desktop 1.4.0's press does not: measured in CI on 2026-12-15, docs/development/acting-ui.md);
        //   detail=a key posted at the HID event tap with a modifier's flag and no press or release of the modifier (as
        //   agent-desktop 1.4.0 posts a mouse action with `--modifiers`)
        report.record("P8", "a key posted with a modifier's flag alone leaves the modifier set: the click selects (Shift) or leaves the HUD behind (Command)", p8)
        // Value: protects=issue 77: after the same keys `StatusHUD --release-modifiers` exits 0, starts no HUD
        //   and makes no state folder, clears the flag, and the click puts the caret and the key goes in;
        //   fails_when=the release does not take, or the program starts a HUD; no_claim=dw's own call (packages/dw);
        //   detail=after the same chords `StatusHUD --release-modifiers` exits 0 within 5 s, makes no state folder
        //   under its home, clears the flag, and the click puts the caret and the key goes in
        report.record("P9", "after the same keys StatusHUD --release-modifiers clears the modifier without a HUD or a state folder, and the click works", p9)
    }

    // MARK: P10

    /// P10: `--release-modifiers` never releases a modifier whose key is really down.
    func heldModifierStays() {
        // Value: protects=issue 77: a Shift the user holds (its key down in the system's state) stays held through
        //   the release, which exits 0; fails_when=the release lets go of a key under a finger, or calls it a failure;
        //   no_claim=a real finger (the key's own press stands in)
        var p10 = Expectation()
        // As a keyboard presses it: Shift's flag with the bit that names the left key (NX_DEVICELSHIFTKEYMASK)
        hands.modifierKey(CGKeyCode(kVK_Shift), down: true, flags: CGEventFlags(rawValue: CGEventFlags.maskShift.rawValue | 0x2))
        p10.equal(CGEventSource.keyState(.hidSystemState, key: CGKeyCode(kVK_Shift)), true, "the left Shift down in the system's state (flags \(systemFlags()))")
        let held = runRelease()
        p10.equal(held.status, 0, "exit status of StatusHUD --release-modifiers with Shift held (\(held.stderr))")
        p10.equal(systemHolds(.maskShift), true, "Shift set after the release with its key held (flags \(systemFlags()))")
        hands.modifierKey(CGKeyCode(kVK_Shift), down: false, flags: [])
        p10.equal(systemHolds(.maskShift), false, "Shift set once its key went up (flags \(systemFlags()))")
        report.record("P10", "StatusHUD --release-modifiers leaves a Shift whose key is held, and exits 0", p10)
    }

    // MARK: P14

    /// P14: the running HUD releases a modifier left set by itself.
    func watchReleases() {
        // Value: protects=issue 77, the fix on the user's Mac: whichever program left Shift set with no key down, the
        //   running HUD releases it once it stayed for a second, and the next click on the box puts the caret and the
        //   key goes in, with nothing run by hand or by dw; fails_when=the HUD does not look (the flag stays until some
        //   dw command), or releases at the first look; no_claim=a HUD that is not running, and Sticky Keys (the watch
        //   is off then);
        //   detail=with Shift left set the same way and nothing else done, the running HUD releases it within 3 s (its
        //   watch, after the flag stayed for a second), writes the line into its log, and the click puts the caret and
        //   the key goes in; `HUD.healStuckModifiers`
        var p14 = Expectation()
        leaveDraft(caret: draftText.count, focused: true)
        other.bringToFront()
        hud.healsStuckModifiers = true
        hands.flagOnlyKey(CGKeyCode(kVK_DownArrow), .maskShift)
        // The system takes a posted key in its own time
        p14.isTrue(reach(within: 0.6) { systemHolds(.maskShift) }, found: "flags \(systemFlags())", expected: "Shift set in the system's state right after the key")
        let released = reach(within: 3) { !systemHolds(.maskShift) }
        p14.isTrue(released, found: "flags \(systemFlags()) 3 s later", expected: "Shift released by the HUD within 3 s")
        expectWorkingClick(clickAndType(), into: &p14, "after the HUD released Shift")
        report.record("P14", "the running HUD releases a Shift left set with no key down within 3 s, and the click works", p14)
    }

    // MARK: P11

    /// P11: Esc on a box with text marks it all, leaves the selection alone and says `もう一度 Esc で消去`; Esc again
    /// empties it; Command-Z brings the text back.
    func escOnTheBox() {
        // Value: protects=issue 77, its third acceptance criterion, as issue 98 changed it: Esc twice on a box with text
        //   leaves it empty, through the box's own editing (Command-Z brings the text back); between the two presses the
        //   whole text is marked, the caret stays where it was, and the hint says what a second Esc does;
        //   fails_when=Esc does nothing, clears at once, selects everything (the next key would replace the Draft), or
        //   clears so that undo cannot bring the text back;
        //   no_claim=the timings of the wait (U353, U354); that Command-Z after typing takes back the clear alone
        //   (the app's event loop ends each event's undo group; this check's one callback does not, see startUndoOver)
        var p11 = Expectation()
        leaveDraft(caret: draftText.count, focused: true)
        startUndoOver()
        other.bringToFront()
        clickMirror(at: point(atCharacter: 8))
        hands.key(CGKeyCode(kVK_Escape), flags: [])
        let firstEsc = box(), hint = hintRow(), marked = hud.inputBox.showsEscMark
        if wantsCaptures { capture(hud.mirror, as: "mirror-esc-again-to-clear", in: scratch) }
        hands.key(CGKeyCode(kVK_Escape), flags: [])
        let secondEsc = box(), hintAfterClear = hintRow()
        // The HUD's own watch releases a modifier left set for a second (P14): off from these keys until the
        // system's state is read, so that a Command the keys left set is seen and not put right behind the check
        hud.healsStuckModifiers = false
        hands.commandZ()
        let undone = box()
        // The window server takes the release of Command when it gets to it: read 0.2 s after the key, the flag was
        // still set once on a CI runner (macOS 26) and gone before the next case clicked. With the watch off a
        // release that did not take stays for good, so the check waits for it up to 3 s and says how long it took
        let releasedAt = Date()
        let noModifier = reach(within: 3) { !systemHoldsAModifier() }
        let releaseTook = String(format: "%.2f", Date().timeIntervalSince(releasedAt))
        let flagsAfterUndo = systemFlags()
        hud.healsStuckModifiers = true
        p11.equal([firstEsc.start, firstEsc.end], [8, 8], "the selection after the first Esc (\(firstEsc))")
        p11.equal(marked, true, "the whole text marked after the first Esc")
        p11.equal(hint, "もう一度 Esc で消去", "the hint row after the first Esc")
        p11.equal(secondEsc.text, "", "the text after the second Esc")
        p11.equal(hintAfterClear, "消去しました · ⌘Z で元に戻す", "the hint row after the second Esc")
        p11.equal(undone.text, draftText, "the text after Command-Z")
        p11.equal([undone.start, undone.end], [8, 8], "the selection after Command-Z: the caret where it was, nothing selected (\(undone))")
        p11.isTrue(noModifier, found: "flags \(flagsAfterUndo) 3 s after Command-Z, the HUD's own watch off",
                   expected: "no modifier held by the system within 3 s of Command-Z (it took \(releaseTook) s more than the keys' own 0.2 s)")
        report.record("P11", "Esc on a box with text marks it all and leaves the caret where it was, with もう一度 Esc で消去 under it; Esc again empties it, and Command-Z brings it back with the caret where it was", p11)
    }

    // MARK: P16

    /// Press and let go a row of keys with no modifier, as a hand types them.
    func typeKeys(_ codes: [Int]) {
        for code in codes {
            for down in [true, false] {
                let event = CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: CGKeyCode(code), keyDown: down)
                event?.flags = []
                event?.post(tap: .cghidEventTap)
                spin(0.04)
            }
        }
        spin(0.3)
    }

    /// Press a key with no modifier, let it repeat as a held key does, and let it go.
    ///
    /// Why it exists: a held Return reaches the box as one press and then presses marked as repeats
    /// (`NSEvent.isARepeat`), and only the first may do what a Return does (issue 98: the Return that confirmed a
    /// conversion went on to send the Prompt). Keys posted at the event tap do not repeat by themselves, so the
    /// repeats are posted here, each with the event's autorepeat field set, as the keyboard's driver sets it.
    ///
    /// @param code - The virtual key code.
    /// @param repeats - How many repeated presses follow the first.
    func holdKey(_ code: Int, repeats: Int) {
        let source = CGEventSource(stateID: .hidSystemState)
        for index in 0...repeats {
            let down = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: true)
            down?.flags = []
            // Every press after the first is a repeat
            if index > 0 { down?.setIntegerValueField(.keyboardEventAutorepeat, value: 1) }
            down?.post(tap: .cghidEventTap)
            spin(0.04)
        }
        let up = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: false)
        up?.flags = []
        up?.post(tap: .cghidEventTap)
        spin(0.3)
    }

    /// P16: the box's keys under real keys: Shift+Return, Option+Return and a backslash with Return break the line;
    /// one Esc and then a letter replaces nothing; Return sends the whole text as one Prompt and gives the keyboard
    /// back to the app the user came from.
    func keysOnTheBox() {
        // Value: protects=issue 98: Return sends and nothing else does: Shift+Return, Option+Return and Return after a
        //   backslash each put a line break at the caret (the backslash goes) and write nothing to the inbox, also
        //   when that Return is held: its repeats find no backslash and send nothing; a letter
        //   typed after one Esc goes in at the caret and replaces nothing; Return then writes one inbox line with the
        //   whole text, empties the box and gives the keyboard back to TextEdit;
        //   fails_when=a line break sends a half-written Prompt, a held Return sends what the first press left, a key
        //   after Esc replaces the Draft, or Return leaves the HUD in front;
        //   no_claim=an input method that composes (P19)
        var p16 = Expectation()
        leaveDraft("", caret: 0, focused: false)
        other.bringToFront()
        let linesBefore = inboxTexts().count
        clickMirror(at: pointInBox())
        let hintWhenEmpty = hintRow()
        typeKeys([kVK_ANSI_A])
        hands.key(CGKeyCode(kVK_Return), flags: .maskShift)
        typeKeys([kVK_ANSI_B])
        hands.key(CGKeyCode(kVK_Return), flags: .maskAlternate)
        typeKeys([kVK_ANSI_C, kVK_ANSI_Backslash])
        // Held: the three presses after the first find no backslash before the caret
        holdKey(kVK_Return, repeats: 3)
        typeKeys([kVK_ANSI_D])
        let brokenLines = box(), sentByLineBreaks = inboxTexts().count - linesBefore
        hands.key(CGKeyCode(kVK_Escape), flags: [])
        let markedAfterEsc = hud.inputBox.showsEscMark
        typeKeys([kVK_ANSI_E])
        let afterLetter = box(), markedAfterLetter = hud.inputBox.showsEscMark
        hands.key(CGKeyCode(kVK_Return), flags: [])
        let sent = Array(inboxTexts().dropFirst(linesBefore)), afterSend = box(), hintAfterSend = hintRow()
        let frontAfterSend = reach(within: 3) { self.other.front == "TextEdit" && !self.hud.mirror.isKeyWindow }
        p16.equal(hintWhenEmpty, "⇧⏎ 改行 · Esc で中断", "the hint of an empty box with the keyboard while a turn runs")
        p16.equal(brokenLines.text, "a\nb\nc\nd", "the text after a, Shift+Return, b, Option+Return, c, backslash, a held Return, d (\(brokenLines))")
        p16.equal(sentByLineBreaks, 0, "inbox lines written by the three line breaks")
        p16.equal(markedAfterEsc, true, "the whole text marked after one Esc")
        p16.equal(afterLetter.text, "a\nb\nc\nde", "the text after one Esc and the letter e (\(afterLetter))")
        p16.equal(markedAfterLetter, false, "the mark after the letter")
        p16.equal(sent, ["a\nb\nc\nde"], "the inbox lines Return wrote")
        p16.equal(afterSend.text, "", "the box's text after Return")
        p16.equal(hintAfterSend, "送信しました", "the hint row right after Return")
        p16.isTrue(frontAfterSend, found: "front \(other.front), Mirror key \(hud.mirror.isKeyWindow)", expected: "TextEdit in front and the Mirror not key once the Prompt was sent")
        report.record("P16", "Shift+Return, Option+Return and backslash with Return break the line and send nothing; a letter after one Esc replaces nothing; Return sends it all as one Prompt and gives the keyboard back", p16)
    }

    // MARK: P19, P17, P18

    /// Rewrite the Transcript 4 times a second, as a running turn does, until the timer it returns is invalidated.
    func rewriteTranscript() -> Timer {
        var round = 0
        return Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
            round += 1
            let rows = "{\"kind\":\"prompt\",\"id\":\"p1\",\"text\":\"run the tests\",\"origin\":\"composer\"},"
                + "{\"kind\":\"reply\",\"id\":\"r1\",\"text\":\"Running the tests now. \(round)\",\"isFirstOfReply\":true}"
            try? "{\"v\":1,\"sessionId\":\"mirror-pointer-session\",\"dropped\":0,\"rows\":[\(rows)]}\n".write(toFile: mirrorTranscriptPath, atomically: true, encoding: .utf8)
        }
    }

    /// The round of the rewritten Transcript that the page shows now (`Running the tests now. N`, as
    /// {@link rewriteTranscript} writes it), 0 when the page shows none.
    func roundThePageShows() -> Int {
        var shown: String?
        var answered = false
        hud.mirrorPage.webView.evaluateJavaScript("document.body.innerText") { value, _ in
            shown = value as? String
            answered = true
        }
        _ = reach(within: 3) { answered }
        guard let shown, let found = shown.range(of: #"Running the tests now\. [0-9]+"#, options: .regularExpression) else { return 0 }
        return Int(shown[found].split(separator: " ").last ?? "") ?? 0
    }

    /// The lines of bridge/side-questions.jsonl.
    private func sideQuestions() -> [String] {
        ((try? String(contentsOfFile: sideQuestionsPath, encoding: .utf8)) ?? "").split(separator: "\n").compactMap { line in
            ((try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any])?["question"] as? String
        }
    }

    /// The text that has the keyboard in the app in front, as accessibility reads it.
    private func textInFront() -> String {
        let app = AXUIElementCreateApplication(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0)
        var focused: AnyObject?, value: AnyObject?
        guard AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &focused) == .success, let focused,
              AXUIElementCopyAttributeValue(focused as! AXUIElement, kAXValueAttribute as CFString, &value) == .success else { return "no text" }
        return value as? String ?? "no text"
    }

    /// P25 to P28: a Side question with real keys, in the field over another app and in the Input box (issue 320).
    func questionBesideTheWork() {
        let before = InputSource.current(), liveConversion = CFPreferencesCopyAppValue("JIMPrefLiveConversionKey" as CFString, "com.apple.inputmethod.Kotoeri" as CFString) as? Bool ?? true
        let document = "\(scratch)/question.txt"
        try? "".write(toFile: document, atomically: true, encoding: .utf8)

        // Value: protects=issue 320: the user asks in Japanese over their editor and goes on typing there; fails_when=the Return
        //   that confirms a conversion sends half a question, the editor stops being the app in front, a key of the
        //   question lands in it, or the keyboard does not come back; seam=real keys, TextEdit as the editor;
        //   no_claim=the shortcut's own two keys, other input methods
        let p25Name = "a question is composed in Japanese over another app, sent with its own Return, and the next keys go to that app again"
        let hasJapanese = !liveConversion && InputSource.select(InputSource.japanese)
        defer { if let before { _ = InputSource.select(before) } }
        if hasJapanese {
            var p25 = Expectation()
            leaveDraft("", caret: 0, focused: false)
            NSWorkspace.shared.open([URL(fileURLWithPath: document)], withApplicationAt: URL(fileURLWithPath: "/System/Applications/TextEdit.app"), configuration: NSWorkspace.OpenConfiguration())
            reach { self.other.front == "TextEdit" }
            spin(1.5)
            // Right after the input source was changed the input method takes about 0.3 s to come: the first letters stay
            // Latin. A user who writes Japanese has it on already
            hud.toggleQuestionField()
            reach { self.hud.side.field.hasKeyboard }
            typeKeys([kVK_ANSI_N, kVK_ANSI_I])
            hud.side.field.close(keepsText: false)
            spin(0.6)
            let lines = sideQuestions().count, inbox = inboxTexts().count
            hud.toggleQuestionField()
            reach { self.hud.side.field.hasKeyboard }
            let frontWhileOpen = other.front
            typeKeys([kVK_ANSI_N, kVK_ANSI_I, kVK_ANSI_H, kVK_ANSI_O, kVK_ANSI_N, kVK_ANSI_G, kVK_ANSI_O])
            let isComposing = hud.side.field.textView.hasMarkedText()
            typeKeys([kVK_Space])
            holdKey(kVK_Return, repeats: 3)
            let confirmed = hud.side.field.text, sentByConfirming = sideQuestions().count - lines
            hands.key(CGKeyCode(kVK_Return), flags: [])
            let isSent = reach { self.sideQuestions().count > lines }
            let isClosed = !hud.side.field.isOpen, returned = Date()
            if let before { _ = InputSource.select(before) }
            typeKeys([kVK_ANSI_A, kVK_ANSI_B, kVK_ANSI_C])
            reach(within: 3) { self.textInFront() == "abc" }
            p25.equal(frontWhileOpen, "TextEdit", "the app in front while the field is open")
            p25.equal(isComposing, true, "a composition open after n, i, h, o, n, g, o")
            p25.equal(confirmed, "日本語", "the field after Space and a held Return that confirms")
            p25.equal(sentByConfirming, 0, "questions sent by the Return that confirms")
            p25.equal([isSent, isClosed], [true, true], "sent by the next Return, and closed")
            p25.equal(sideQuestions().last ?? "none", "日本語", "the question")
            p25.equal(inboxTexts().count, inbox, "lines of the inbox")
            p25.equal(textInFront(), "abc", "the document after three keys (\(String(format: "%.1f", -returned.timeIntervalSinceNow)) s after the Return)")
            report.record("P25", p25Name, p25)
        } else {
            report.notChecked("P25", p25Name)
            print("P25: not checked because Live Conversion is on or this system has no Japanese input method")
        }
        if let before { _ = InputSource.select(before) }

        // Value: protects=Command and Return in the Input box, which AppKit hands on as a key equivalent and never as a Return;
        //   fails_when=nothing happens, or the text goes out as a Prompt; seam=real keys
        report.test("P26", "Command and Return in the Input box asks beside the work and sends no Prompt") { expect in
            self.leaveDraft("", caret: 0, focused: false)
            self.other.bringToFront()
            let lines = self.sideQuestions().count, inbox = self.inboxTexts().count
            self.clickMirror(at: self.pointInBox())
            self.typeKeys([kVK_ANSI_W, kVK_ANSI_H, kVK_ANSI_Y])
            self.hands.key(CGKeyCode(kVK_Return), flags: .maskCommand)
            let isSent = reach { self.sideQuestions().count > lines }
            expect.equal(isSent, true, "a line of a Side question")
            expect.equal(self.sideQuestions().last ?? "none", "why", "the question")
            expect.equal(self.inboxTexts().count, inbox, "lines of the inbox")
            expect.equal(self.box().text, "", "the box")
        }
        // Value: protects=a user who clicks into their editor with the field open goes on there, and so does the agent;
        //   fails_when=the field stays, holds dw back for 100 s, or takes the keys of the document; seam=a real click
        report.test("P27", "a click into another app closes the field and keeps what was written in it") { expect in
            self.other.bringToFront()
            let area = self.hud.annotations.area()
            self.hud.toggleQuestionField()
            reach { self.hud.side.field.hasKeyboard }
            self.typeKeys([kVK_ANSI_W, kVK_ANSI_H])
            // The desktop's far corner: no window of the HUD and not the field
            self.hands.click(at: NSPoint(x: area.minX + 30, y: (NSScreen.main?.frame.maxY ?? 0) - area.maxY + 160))
            reach(within: 3) { !self.hud.side.field.isOpen }
            expect.equal(self.hud.side.field.isOpen, false, "the field open")
            expect.equal(exists(sideTypingPath), false, "side-typing there")
            expect.equal(self.hud.side.field.text, "wh", "what it keeps")
        }

        // Value: protects=a message to the agent never lands in the user's document; fails_when=the field, closed by the click into the
        //   Mirror, hands the keyboard back to the app from before; seam=a real click and real keys
        report.test("P28", "a click from the field into the Mirror's Input box leaves the keyboard there") { expect in
            self.leaveDraft("", caret: 0, focused: false)
            self.other.bringToFront()
            self.hud.side.field.setText("")
            self.hud.toggleQuestionField()
            reach { self.hud.side.field.hasKeyboard }
            let target = self.pointInBox(), before = self.whoHasTheKeyboard(at: target)
            self.clickMirror(at: target)
            let clicked = self.whoHasTheKeyboard(at: target)
            self.typeKeys([kVK_ANSI_W, kVK_ANSI_H, kVK_ANSI_Y])
            spin(0.5)
            let seen = "before the click: \(before); after it: \(clicked); at the end: \(self.whoHasTheKeyboard(at: target)), the box [\(self.box().text)], the field [\(self.hud.side.field.text)]"
            expect.isTrue(!self.hud.side.field.isOpen, found: "the field is open. \(seen)", expected: "closed by the click")
            expect.equal(self.box().text, "why", "the box. \(seen)")
            self.leaveDraft("", caret: 0, focused: false)
        }
        hud.side.field.close(keepsText: false)
        hud.side.field.setText("")
        hud.annotations.clear(also: true)
        hud.side.sent = nil
        spin(0.3)
    }

    /// Which window has the keyboard and which one lies under a point, for the line of a case that failed: without it the log of a
    /// failed P28 did not tell a field that kept the keyboard from a click that never came (issue 389).
    private func whoHasTheKeyboard(at point: NSPoint) -> String {
        let field = hud.side.field.panel, under = NSWindow.windowNumber(at: point, belowWindowWithWindowNumber: 0)
        let windows = CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(clamping: under)) as? [[String: Any]] ?? []
        let owner = windows.first?[kCGWindowOwnerName as String] as? String ?? "nobody"
        let name = under == hud.mirror.windowNumber ? "the Mirror" : under == field.windowNumber ? "the field" : "window \(under) of \(owner)"
        let key = field.isKeyWindow ? "the field" : hud.mirror.isKeyWindow ? "the Mirror" : NSApp.keyWindow.map { "\(type(of: $0))" } ?? "none"
        return "key \(key), under the point \(name), in front \(other.front), the field \(hud.side.field.isOpen ? "open" : "closed")"
    }

    /// P29 and P30: `show UI term on hover` under a real pointer (issue 356).
    func uiTermsUnderAPointer() {
        func middle(_ view: NSView) -> NSPoint {
            let frame = hud.screenRect(of: view)
            return NSPoint(x: frame.midX, y: frame.midY)
        }
        /// The tooltip AppKit shows now: a window of the app's own whose class comes from a framework, over all others.
        func tooltipShows() -> Bool {
            NSApp.windows.contains { window in
                let name = String(describing: type(of: window))
                return window.isVisible && window.alphaValue > 0 && window.level.rawValue > NSWindow.Level.statusBar.rawValue + 1
                    && name != "NSPanel" && name != "NSWindow" && Bundle(for: type(of: window)) != Bundle.main
            }
        }
        let away = NSPoint(x: hud.panel.frame.midX, y: hud.panel.frame.minY - 260)
        defer {
            settings.set(UITermRule.setting, 0)
            hands.move(to: away, rest: 0.2)
        }

        // Value: protects=issue 356: the label comes to a real pointer over another app's focus and is in the way of no press;
        //   fails_when=the first click only takes the label away, the label takes the click, or the app in front loses the
        //   keyboard; seam=a real pointer and a real click; no_claim=how the label looks
        report.test("P29", "with show UI term on hover on, a button that shows its name works at the first click") { expect in
            self.other.bringToFront()
            settings.set(UITermRule.setting, 1)
            self.hands.move(to: middle(self.hud.settingsButton), rest: 0.2)
            reach { self.hud.uiTermLabel.shown != nil }
            let said = self.hud.uiTermLabel.shown?.words, front = self.other.front
            self.hands.click(at: middle(self.hud.settingsButton))
            let opened = reach { self.hud.settingsCard.isOpen }
            spin(0.6)
            let after = self.hud.uiTermLabel.shown?.words
            self.hands.click(at: middle(self.hud.settingsButton))
            reach { !self.hud.settingsCard.isOpen }
            // Assert
            expect.equal(said, "Status bar › Settings button", "the label")
            expect.equal(front, "TextEdit", "the app in front while it shows")
            expect.equal(opened, true, "the Settings card after one click")
            expect.equal(after, nil, "the label over the button that was pressed")
            expect.equal(self.hud.settingsCard.isOpen, false, "the card after the second click")
        }

        // Value: protects=issue 356: one label for a button, not two: macOS's own comes only while the setting is off;
        //   fails_when=a tooltip lies over the label, or none comes back; seam=a real pointer that rests, AppKit's own window
        //   for tooltips; no_claim=the tooltip's words (W500)
        let name = "while the user writes in the Mirror, macOS shows its tooltip for a button of the bar with show UI term on hover off, and none with it on"
        // AppKit shows a tooltip in the active app alone: the HUD is active while the user writes in the Input box
        clickMirror(at: pointInBox())
        settings.set(UITermRule.setting, 0)
        hands.move(to: away, rest: 0.5)
        hands.move(to: middle(hud.explainerButton), rest: 0.2)
        // GitHub's hosted Macs show none at all: with nothing to compare the case would say nothing
        guard reach(within: 5, tooltipShows) else {
            report.notChecked("P30", name)
            print("P30: not checked because macOS shows no tooltip here")
            return
        }
        report.test("P30", name) { expect in
            self.hands.move(to: away, rest: 1)
            settings.set(UITermRule.setting, 1)
            self.hands.move(to: middle(self.hud.explainerButton), rest: 0.2)
            // Longer than macOS took above
            let on = reach(within: 5) { tooltipShows() }
            let said = self.hud.uiTermLabel.shown?.words
            // Assert
            expect.equal(on, false, "macOS's tooltip while it is on")
            expect.equal(said, "Status bar › Explainer button", "the label")
        }
    }

    /// P19, P17 and P18: the system's Japanese input method on the box, with real keys. Without that input method, or
    /// with its Live Conversion on (Space then converts nothing), the three cases print `not checked`.
    func japaneseTyping() {
        let p19Name = "with the Japanese input method, Return confirms a conversion and never sends; three lines joined by Shift+Return go out as one Prompt at the Return after them, while the Transcript is rewritten"
        let p17Name = "while committed text is converted again, the Draft file holds the whole text from before the conversion"
        let p18Name = "a phrase the input method confirmed as the user typed on is in the Draft file while the next phrase is still being composed"
        let before = InputSource.current()
        // Live Conversion is on unless the user turned it off: typing then converts by itself and Space picks nothing
        let liveConversion = CFPreferencesCopyAppValue("JIMPrefLiveConversionKey" as CFString, "com.apple.inputmethod.Kotoeri" as CFString) as? Bool ?? true
        guard !liveConversion, InputSource.select(InputSource.japanese) else {
            report.notChecked("P19", p19Name)
            report.notChecked("P17", p17Name)
            report.notChecked("P18", p18Name)
            print("P19, P17, P18: not checked because \(liveConversion ? "Live Conversion is on (com.apple.inputmethod.Kotoeri JIMPrefLiveConversionKey)" : "this system has no Japanese input method (\(InputSource.japanese))")")
            if let before { _ = InputSource.select(before) }
            return
        }
        defer { if let before { _ = InputSource.select(before) } }
        let nihongo = [kVK_ANSI_N, kVK_ANSI_I, kVK_ANSI_H, kVK_ANSI_O, kVK_ANSI_N, kVK_ANSI_G, kVK_ANSI_O]

        // Value: protects=issue 98, its second point (a half-written Prompt was sent): with the system's Japanese input
        //   method, the Return that confirms a conversion leaves the text in the box and writes nothing to the inbox,
        //   also when it is held (its repeats find no composition left); while
        //   the conversion is open the hint says so and the send button is off; three such lines joined by Shift+Return
        //   go out as one Prompt at the Return after them; all while the Transcript is rewritten 4 times a second;
        //   fails_when=a confirming Return sends, at once or by its repeats, a key is lost while the page is redrawn,
        //   the Prompt is cut, or the page took no rewritten Transcript while the keys were typed (the case would then
        //   say nothing about a redraw);
        //   no_claim=other input methods; how long a key takes (scripts/hud-typing-bench)
        var p19 = Expectation()
        leaveDraft("", caret: 0, focused: false)
        other.bringToFront()
        let linesBefore = inboxTexts().count
        let rewriting = rewriteTranscript()
        clickMirror(at: pointInBox())
        // What the page shows as the keys begin: a later round at their end says it was redrawn while they were typed
        let roundAtFirstKey = roundThePageShows()
        typeKeys(nihongo)
        let composing = (hud.inputBox.textView.hasMarkedText(), hintRow(), hud.inputBox.sendButton.isEnabled)
        typeKeys([kVK_Space])
        // Held: the first press confirms, and the three after it find no composition
        holdKey(kVK_Return, repeats: 3)
        let confirmed = box(), sentByConfirming = inboxTexts().count - linesBefore, hintAfterConfirming = hintRow()
        for _ in 1...2 {
            hands.key(CGKeyCode(kVK_Return), flags: .maskShift)
            typeKeys(nihongo)
            typeKeys([kVK_Space])
            hands.key(CGKeyCode(kVK_Return), flags: [])
        }
        let threeLines = box(), sentByThreeLines = inboxTexts().count - linesBefore
        // Read before the Return that sends: a page that stood still while the lines were typed and moved on after
        // the Prompt went out would show a later round too
        let roundAtLastKey = roundThePageShows()
        hands.key(CGKeyCode(kVK_Return), flags: [])
        let sent = Array(inboxTexts().dropFirst(linesBefore)), afterSend = box()
        rewriting.invalidate()
        p19.equal(composing.0, true, "a composition open after n, i, h, o, n, g, o")
        p19.equal(composing.1, "変換中 · ⏎ で確定", "the hint row while the composition is open")
        p19.equal(composing.2, false, "the send button enabled while the composition is open")
        p19.equal(confirmed.text, "日本語", "the text after Space and a held Return that confirms (\(confirmed))")
        p19.equal(sentByConfirming, 0, "inbox lines written by the held Return that confirms")
        p19.equal(hintAfterConfirming, "⌘⏎ Side question · ⇧⏎ 改行 · Esc×2 消去", "the hint row after the conversion was confirmed")
        p19.equal(threeLines.text, "日本語\n日本語\n日本語", "the text after two more lines joined by Shift+Return (\(threeLines))")
        p19.equal(sentByThreeLines, 0, "inbox lines written before the last Return")
        p19.equal(sent, ["日本語\n日本語\n日本語"], "the inbox lines the last Return wrote")
        p19.equal(afterSend.text, "", "the box's text after the last Return")
        p19.isTrue(roundAtLastKey > roundAtFirstKey, found: "round \(roundAtFirstKey) of the rewritten Transcript on the page as the keys began, round \(roundAtLastKey) before the Return that sent",
                   expected: "a later round once the three lines were typed: the page was redrawn while they were typed")
        report.record("P19", p19Name, p19)

        // Value: protects=issue 98's review: the Draft file is the only copy across a restart, and a conversion done
        //   again over committed text (Control+Shift+R) must not take that text out of it: for the 3 s the conversion
        //   stays open the file holds the whole text from before, and the confirmed text after it;
        //   fails_when=the file follows the text without the marked range and loses the part being converted;
        //   no_claim=a restart during the conversion (W151 restarts with a Draft on file)
        var p17 = Expectation()
        leaveDraft("", caret: 0, focused: false)
        other.bringToFront()
        let linesBeforeConversion = inboxTexts().count
        clickMirror(at: pointInBox())
        typeKeys(nihongo)
        typeKeys([kVK_Space])
        hands.key(CGKeyCode(kVK_Return), flags: [])
        let onFileBefore = reach(within: 4) { (try? String(contentsOfFile: mirrorDraftPath, encoding: .utf8)) == "日本語" }
        hud.inputBox.textView.setSelectedRange(NSRange(location: 0, length: 3))
        hands.key(CGKeyCode(kVK_ANSI_R), flags: [.maskControl, .maskShift])
        let openedAgain = reach(within: 3) { self.hud.inputBox.textView.hasMarkedText() }
        // Space takes the next candidate: the text in the box is no longer what was confirmed
        typeKeys([kVK_Space])
        let shownDuring = box().text
        spin(3)
        if wantsCaptures { capture(hud.mirror, as: "mirror-converted-again", in: scratch) }
        let stillOpen = hud.inputBox.textView.hasMarkedText()
        let onFileDuring = try? String(contentsOfFile: mirrorDraftPath, encoding: .utf8)
        // Return confirms; with the candidates open the input method may take one Return for them first
        var returns = 0
        while hud.inputBox.textView.hasMarkedText(), returns < 3 {
            hands.key(CGKeyCode(kVK_Return), flags: [])
            returns += 1
        }
        let closed = !hud.inputBox.textView.hasMarkedText()
        let confirmedAgain = box().text
        let onFileAfter = reach(within: 4) { (try? String(contentsOfFile: mirrorDraftPath, encoding: .utf8)) == confirmedAgain }
        let sentMeanwhile = inboxTexts().count - linesBeforeConversion
        p17.equal(onFileBefore, true, "the Draft file holds 日本語 once it was confirmed")
        p17.equal([openedAgain, stillOpen], [true, true], "a conversion open again after Control+Shift+R, and still open 3 s later (the box shows \(String(reflecting: shownDuring)))")
        p17.equal(onFileDuring, "日本語", "the Draft file while the conversion is open again")
        p17.equal(closed, true, "the conversion closed by Return (pressed \(returns) times)")
        p17.equal(onFileAfter, true, "the Draft file holds the confirmed text (\(confirmedAgain)) afterwards")
        p17.equal(sentMeanwhile, 0, "inbox lines written by the Returns that confirmed")
        report.record("P17", p17Name, p17)

        // Value: protects=the review before issue 98's pull request: typing on confirms one phrase and opens the next
        //   in the same key, so a sentence has no moment without a composition; a phrase confirmed that way is in
        //   the Draft file within 4 s, while the next phrase is still being composed;
        //   fails_when=the file waits for a moment without a composition and holds nothing of a sentence until its
        //   end: a HUD that ends in the middle of a sentence loses every phrase confirmed in it;
        //   no_claim=a restart at that moment (W151 restarts with a Draft on file)
        var p18 = Expectation()
        leaveDraft("", caret: 0, focused: false)
        other.bringToFront()
        let linesBeforeTypingOn = inboxTexts().count
        clickMirror(at: pointInBox())
        typeKeys(nihongo)
        typeKeys([kVK_Space])
        // The next letters confirm 日本語 and begin the next phrase
        typeKeys(nihongo)
        let nextOpen = hud.inputBox.textView.hasMarkedText()
        let markedNow = hud.inputBox.textView.markedRange()
        let shownWhileComposing = box().text
        let confirmedPart = markedNow.location == NSNotFound ? shownWhileComposing : (shownWhileComposing as NSString).replacingCharacters(in: markedNow, with: "")
        let onFileWhileComposing = reach(within: 4) { (try? String(contentsOfFile: mirrorDraftPath, encoding: .utf8)) == "日本語" }
        let foundOnFile = (try? String(contentsOfFile: mirrorDraftPath, encoding: .utf8)) ?? "(no file)"
        let stillComposing = hud.inputBox.textView.hasMarkedText()
        // Return confirms the second phrase; with the candidates open the input method may take one Return for them first
        var confirmations = 0
        while hud.inputBox.textView.hasMarkedText(), confirmations < 3 {
            hands.key(CGKeyCode(kVK_Return), flags: [])
            confirmations += 1
        }
        let sentWhileTypingOn = inboxTexts().count - linesBeforeTypingOn
        p18.equal([nextOpen, stillComposing], [true, true], "a composition open after the user typed on, and still open when the file was read (the box shows \(String(reflecting: shownWhileComposing)))")
        p18.equal(confirmedPart, "日本語", "the box's text without what is still being composed")
        p18.equal(onFileWhileComposing, true, "the Draft file holds 日本語 while the next phrase is being composed (it holds \(String(reflecting: foundOnFile)))")
        p18.equal(sentWhileTypingOn, 0, "inbox lines written by the Returns that confirmed")
        report.record("P18", p18Name, p18)
        leaveDraft("", caret: 0, focused: false)
    }

    // MARK: P12

    /// P12: a draft the user leaves holds the agent back with the bar's notice for 30 s on the HUD's clock, then lets
    /// it go with a dot on the Mirror's button; a click back in the box takes the dot away.
    func draftOnTheBar() {
        // Value: protects=issue 77, its fourth acceptance criterion, on the real page: a draft left in a box without the
        //   keyboard (another app came to the front) holds `typing` for 30 s with the bar's notice, then lets the agent
        //   go and marks the Mirror's button; a click back in the box gives it the keyboard and takes the mark away;
        //   fails_when=the box's own keyboard and text no longer reach the rule; no_claim=the 30 s exactly (U168);
        //   detail=a draft left when TextEdit comes to the front keeps `typing` with the bar's notice; 31 s later on
        //   the HUD's clock (moved ahead by the check) `typing` goes and the Mirror's button has its dot
        var p12 = Expectation()
        leaveDraft(caret: draftText.count, focused: true)
        other.bringToFront()
        clickMirror(at: point(atCharacter: 8))
        p12.isTrue(reach { exists(typingPath) && self.hud.sentenceLabel.stringValue == "入力中：Enter で送信。画面操作は待機中です" },
                   found: "typing \(exists(typingPath)), line \(hud.sentenceLabel.stringValue)", expected: "typing and the typing line while the box has the keyboard")
        other.bringToFront()
        let notice = "Mirror の Input box に Draft があります。画面操作は 30 秒待ちます"
        p12.isTrue(reach { exists(typingPath) && self.hud.sentenceLabel.stringValue == notice },
                   found: "typing \(exists(typingPath)), line \(hud.sentenceLabel.stringValue)", expected: "typing and the draft's notice once TextEdit is in front")
        if wantsCaptures { capture(hud.panel, as: "bar-draft-notice", in: scratch) }
        clockAhead += 31
        p12.isTrue(reach { !exists(typingPath) && self.hud.mirrorButton.badgeColor != nil },
                   found: "typing \(exists(typingPath)), dot \(String(describing: hud.mirrorButton.badgeColor))", expected: "no typing and a dot on the Mirror's button 31 s later")
        // The status line crossfades when its mode changes: the picture waits for the change to end
        spin(1)
        if wantsCaptures { capture(hud.panel, as: "bar-draft-dot", in: scratch) }
        clickMirror(at: point(atCharacter: 8))
        p12.isTrue(reach { exists(typingPath) && self.hud.mirrorButton.badgeColor == nil },
                   found: "typing \(exists(typingPath)), dot \(String(describing: hud.mirrorButton.badgeColor))", expected: "typing and no dot once the box has the keyboard again")
        leaveDraft("", caret: 0, focused: false)
        report.record("P12", "a draft left when another app comes to the front holds the agent with the bar's notice, then lets it go with a dot on the Mirror's button", p12)
    }

    // MARK: P13

    /// P13: a drag of the bar's grip that rests 0.5 s before the release leaves the bar out of Default Layout.
    func dragThatRests() {
        // Value: protects=#75 (finding 14 of the plan): the bar dragged out of Default Layout by a hand that rests before
        //   it lets go has no `hud-layout` afterwards, and `hud-position` holds where it was let go;
        //   fails_when=the drag's end is taken at its start (performDrag returns at once), so hud-layout is written again;
        //   no_claim=the layout menu (the acting check's W72 to W79)
        var p13 = Expectation()
        let applied = hud.applyLayout(animated: false)
        p13.isTrue(reach { exists(barLayoutPath) && self.hud.isInDefaultLayout }, found: "applied \(applied), hud-layout \(exists(barLayoutPath)), bar \(hud.panel.frame)",
                   expected: "the bar in Default Layout with hud-layout")
        let grip = hud.panel.convertToScreen(hud.barGrip.convert(hud.barGrip.bounds, to: nil))
        let from = NSPoint(x: grip.midX, y: grip.midY)
        hands.drag(from: from, to: NSPoint(x: from.x + 120, y: from.y - 200), rest: 0.5)
        // The grip asks for the button every 50 ms, so the drag's end comes a moment after the release
        reach { !exists(barLayoutPath) }
        let frame = hud.panel.frame
        let saved = (try? String(contentsOfFile: positionPath, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "none"
        p13.equal(exists(barLayoutPath), false, "hud-layout after the drag (bar at \(frame))")
        p13.equal(saved, "\(frame.origin.x),\(frame.origin.y)", "hud-position after the drag")
        let name = "a drag of the bar's grip that rests 0.5 s before the release leaves no hud-layout, and hud-position where it was let go"
        report.record("P13", name, p13)
    }

    // MARK: P31, P32

    /// The menus open now, of whatever app: windows at the level AppKit gives a menu.
    private func openMenus() -> Int {
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
        return windows.filter { $0[kCGWindowLayer as String] as? Int == NSWindow.Level.popUpMenu.rawValue }.count
    }

    /// The middle of the third title in TextEdit's menu bar (Apple, TextEdit, File), in AppKit screen points.
    private func fileTitle() -> NSPoint? {
        func read(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
            var value: CFTypeRef?
            return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
        }
        guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.TextEdit").first, let screen = NSScreen.screens.first,
              let bar = read(AXUIElementCreateApplication(app.processIdentifier), kAXMenuBarAttribute),
              let titles = read(bar as! AXUIElement, kAXChildrenAttribute) as? [AXUIElement], titles.count > 2,
              let place = read(titles[2], kAXPositionAttribute), let size = read(titles[2], kAXSizeAttribute) else { return nil }
        var origin = CGPoint.zero, extent = CGSize.zero
        AXValueGetValue(place as! AXValue, .cgPoint, &origin)
        AXValueGetValue(size as! AXValue, .cgSize, &extent)
        return NSPoint(x: origin.x + extent.width / 2, y: screen.frame.maxY - origin.y - extent.height / 2)
    }

    /// Lay the Status bar over the menu bar, with its words over a place there and its grip and buttons beside it.
    ///
    /// @returns The frame of the words.
    private func layBarOverMenuBar(at place: NSPoint) -> NSRect {
        hud.setBarFrameSilently(NSRect(x: place.x - 120, y: (NSScreen.screens.first?.frame.maxY ?? 0) - 33, width: 1200, height: 33))
        spin(0.5)
        return hud.screenRect(of: hud.sentenceLabel)
    }

    /// P31 and P32: a Status bar that lies over the menu bar keeps the clicks on its words (issue 374).
    func clicksOverTheMenuBar() {
        let before = hud.panel.frame
        defer {
            hud.setBarFrameSilently(before)
            hands.move(to: NSPoint(x: before.midX, y: before.minY - 260), rest: 0.2)
        }
        other.bringToFront()

        // Value: protects=issue 374: a click on the words of a Status bar over the menu bar opens no menu of the app in front, and
        //   a press there does not move the bar;
        //   fails_when=the bar lets the click through there, or its panel can be dragged by the words; seam=real clicks and a real
        //   drag, the menu bar of TextEdit; no_claim=the icons at the other end of the menu bar (P32), a menu bar that hides itself
        //   (U108, U109)
        let menus = "with the Status bar over the menu bar, a click on its words opens no menu of the app in front"
        if let title = fileTitle() {
            report.test("P31", menus) { expect in
                // Arrange: with no bar over it the title opens its menu, so the click below aims at a real one
                self.hands.click(at: title)
                let uncovered = self.openMenus()
                self.hands.key(CGKeyCode(kVK_Escape), flags: [])
                reach { self.openMenus() == 0 }
                let words = self.layBarOverMenuBar(at: title)
                // Act
                self.hands.move(to: title, rest: 0.2)
                self.hands.click(at: title)
                let covered = self.openMenus()
                let front = self.other.front
                if self.wantsCaptures { capture(self.hud.panel, as: "bar-over-menu-bar", in: self.scratch) }
                // A menu that opened all the same would be in the way of the next case
                if covered > 0 { self.hands.key(CGKeyCode(kVK_Escape), flags: []) }
                let place = self.hud.panel.frame
                self.hands.drag(from: title, to: NSPoint(x: title.x + 60, y: title.y - 60), rest: 0.1)
                // Assert
                expect.equal(uncovered, 1, "menus open after a click on the title with no bar over it")
                expect.equal(words.contains(title), true, "the title at \(title) lies under the bar's words \(words)")
                expect.equal(covered, 0, "menus open after a click on the bar's words over the title")
                expect.equal(front, "TextEdit", "the app in front after the click")
                expect.equal(self.hud.panel.frame, place, "the bar after a press on its words that went 60 pt down and to the right")
            }
        } else {
            report.notChecked("P31", menus)
            print("P31: not checked because TextEdit gave no menu bar")
        }
        hud.setBarFrameSilently(before)

        // Value: protects=issue 374: a click on the words of a Status bar over the icon of a menu bar app does not reach that icon;
        //   fails_when=the bar lets the click through there, or an icon that came after the bar lies over it: both have the
        //   window level of a status item; seam=real clicks, an icon of this process; no_claim=an app that puts its icon elsewhere
        let icons = "with the Status bar over the menu bar, a click on its words does not reach the icon of a menu bar app behind them"
        let icon = MenuBarIcon()
        defer { icon.remove() }
        spin(1)
        guard let place = icon.middle else {
            report.notChecked("P32", icons)
            print("P32: not checked because macOS gave the icon no place in the menu bar")
            return
        }
        hands.click(at: place)
        guard icon.presses == 1 else {
            report.notChecked("P32", icons)
            print("P32: not checked because a click on the icon at \(place) with no bar over it was heard \(icon.presses) times")
            return
        }
        report.test("P32", icons) { expect in
            // Arrange
            let words = self.layBarOverMenuBar(at: place)
            // Act
            self.hands.move(to: place, rest: 0.2)
            self.hands.click(at: place)
            // Assert
            expect.equal(words.contains(place), true, "the icon at \(place) lies under the bar's words \(words)")
            expect.equal(icon.presses, 1, "presses of the icon after one more click, on the bar's words over it")
        }
    }
}

extension MirrorPointerCheck {
    // MARK: P33

    /// P33: a bar dragged near the top of the screen, or against it, stands at the top (issue 379).
    func dragToTheTop() {
        // Value: protects=issue 379, under a real pointer: the bar stands at the top after a drag to 6 pt under it, and after one
        //   with the pointer against the top of the screen, and stays there;
        //   fails_when=the window server drags the bar: macOS takes a drag to the menu bar for "Drag windows to menu bar to fill
        //   screen" (on unless the user switches it off) and puts the bar into the middle of the screen after the release (514 pt
        //   under the top, macOS 26.5.2); seam=a real drag by the grip; no_claim=the reach of 12 pt (U703)
        report.test("P33", "a bar dragged by its grip to 6 pt under the top of the screen, or against it, stands at the top once it is let go") { expect in
            // Arrange
            let start = self.hud.panel.frame, top = NSScreen.screens.first?.frame.maxY ?? 0
            defer {
                self.hud.setBarFrameSilently(start)
                self.hud.saveBarFrame()
            }
            /// Drag the grip from where the bar was at first up to a height, and say where the bar stands then and what is kept.
            func dragGrip(to height: CGFloat) -> (gap: CGFloat, left: CGFloat, kept: String) {
                self.hud.setBarFrameSilently(start)
                spin(0.3)
                let grip = self.hud.screenRect(of: self.hud.barGrip)
                self.hands.drag(from: NSPoint(x: grip.midX, y: grip.midY), to: NSPoint(x: grip.midX, y: height), rest: 0.2)
                let kept = (try? String(contentsOfFile: positionPath, encoding: .utf8)) ?? "none"
                return (top - self.hud.panel.frame.maxY, self.hud.panel.frame.minX, kept)
            }
            let middle = self.hud.screenRect(of: self.hud.barGrip).midY
            // Act
            let near = dragGrip(to: middle + top - 6 - start.maxY)
            let against = dragGrip(to: top - 1)
            // Assert
            expect.equal(near.gap, 0, "points under the top after a drag to 6 pt under it")
            expect.equal(near.kept, "\(start.minX),\(top - start.height)", "hud-position then")
            expect.equal(against.gap, 0, "points under the top after a drag with the pointer against the top")
            expect.equal(against.kept, "\(start.minX),\(top - start.height)", "hud-position then")
            expect.equal([near.left, against.left], [start.minX, start.minX], "the bar's left edge after both")
        }
    }
}

/// The icon of a menu bar app that counts its presses and opens nothing.
///
/// Why it exists: which app a click on the Status bar reached shows only at an icon that says so. Made by P32 after the
/// bar, as when an app starts during a walkthrough.
private final class MenuBarIcon: NSObject {
    private let item = NSStatusBar.system.statusItem(withLength: 40)
    private(set) var presses = 0

    override init() {
        super.init()
        item.button?.title = "P32"
        item.button?.target = self
        item.button?.action = #selector(press)
    }

    @objc private func press() { presses += 1 }

    /// Its middle in AppKit screen points; nil while the menu bar shows it nowhere.
    var middle: NSPoint? {
        guard let frame = item.button?.window?.frame, let screen = NSScreen.screens.first, screen.frame.contains(frame), frame.minY > screen.frame.midY else { return nil }
        return NSPoint(x: frame.midX, y: frame.midY)
    }

    func remove() { NSStatusBar.system.removeStatusItem(item) }
}
