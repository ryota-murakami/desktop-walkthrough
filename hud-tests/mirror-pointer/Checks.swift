// The cases of the Mirror's pointer check (issue 77): a click on the Input box that holds text, with another app in
// front, under real clicks and keys (P5 to P7); a key posted with a modifier's flag alone, without and with
// `StatusHUD --release-modifiers` (P8, P9), which leaves a modifier the hand holds alone (P10), and the running HUD
// releasing one by itself (P14); Esc on the box (P11);
// a draft the user left, on the bar (P12); and a drag of the bar that rests before the release (P13, #75).
import AppKit
import Carbon.HIToolbox

/// The text a case leaves in the Input box: one line of code, as in the report of issue 77 (28 characters).
private let draftText = "'required_without:order_ids'"

/// The Input box as its page says it is: the text, the selection, and whether it and its page have the keyboard.
struct BoxState: Equatable, CustomStringConvertible {
    var text = ""
    var start = -1
    var end = -1
    var isActive = false
    var pageHasFocus = false
    var description: String { "text \(String(reflecting: text)), selection \(start)..<\(end), active \(isActive), page focused \(pageHasFocus)" }
}

/// One run of the Mirror's pointer check: the real HUD with its real page, the check's hands, another app.
///
/// Why it exists: the acting check hands the HUD the page's messages in process; only the window server's own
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
        draftOnTheBar()
        // Last: it moves the bar to the top of the screen
        dragThatRests()
    }

    // MARK: the page

    /// Run script in the Mirror's page and wait for its answer.
    @discardableResult
    func js(_ code: String) -> Any? {
        var answer: Any?
        var done = false
        hud.mirrorPage.webView.evaluateJavaScript(code) { value, error in
            answer = value ?? error.map { "error: \($0.localizedDescription)" }
            done = true
        }
        _ = reach(within: 5) { done }
        return answer
    }

    /// The Input box as its page says it is now.
    func box() -> BoxState {
        let json = js("(function(){var a=document.querySelector('textarea');return JSON.stringify({text:a.value,start:a.selectionStart,end:a.selectionEnd,"
            + "isActive:document.activeElement===a,pageHasFocus:document.hasFocus()})})()") as? String ?? "{}"
        guard let object = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] else { return BoxState() }
        return BoxState(text: object["text"] as? String ?? "", start: object["start"] as? Int ?? -1, end: object["end"] as? Int ?? -1,
                        isActive: object["isActive"] as? Bool ?? false, pageHasFocus: object["pageHasFocus"] as? Bool ?? false)
    }

    /// The box once its page has handled the click that was just posted. A posted click reaches the page's own
    /// process a moment later: read in the same instant, the box is still as it was before the click (seen on CI,
    /// twice in twelve runs: the caret and the next key were right, the read came first). Waits until the caret
    /// stands at `index` or 1 s passed, then reads; a click that never places the caret still fails its case.
    ///
    /// @param index - The character the click was made on.
    func boxAfterClick(onCharacter index: Int) -> BoxState {
        reach(within: 1) { let seen = self.box(); return seen.start == index && seen.end == index }
        return box()
    }

    /// The hint row under the box, as drawn.
    func hintRow() -> String {
        js("document.querySelector('.footer-hint') ? document.querySelector('.footer-hint').textContent : ''") as? String ?? ""
    }

    /// Put a draft in the box the way typing does (an input event React hears), the caret at `caret`, with or
    /// without the keyboard.
    func leaveDraft(_ text: String = draftText, caret: Int, focused: Bool) {
        js("(function(){var a=document.querySelector('textarea');var set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;"
            + "set.call(a,\(String(reflecting: text)));a.dispatchEvent(new Event('input',{bubbles:true}));"
            + "\(focused ? "a.focus();" : "a.blur();")a.setSelectionRange(\(caret),\(caret));return 1})()")
        spin(0.3)
    }

    /// The screen point over a character of the box's first line, from where its page lays the box out.
    ///
    /// @param index - The character's index; the point lies on its left half.
    func point(atCharacter index: Double) -> NSPoint {
        let rect = js("(function(){var a=document.querySelector('textarea');var r=a.getBoundingClientRect();"
            + "return [r.left,r.top,r.height,parseFloat(getComputedStyle(a).fontSize)]})()") as? [Double] ?? []
        guard rect.count == 4 else { return .zero }
        let view = hud.mirrorPage.webView
        // A monospaced cell is 0.602 of the font size wide (the terminal's font, as the page draws it)
        let x = rect[0] + (index + 0.3) * rect[3] * 0.602
        let y = rect[1] + rect[2] / 2
        let inView = NSPoint(x: x, y: view.isFlipped ? y : view.bounds.height - y)
        return hud.mirror.convertPoint(toScreen: view.convert(inView, to: nil))
    }

    /// Leave a draft with the caret at its end, bring TextEdit to the front, click the box on character 8 and type `a`.
    ///
    /// @returns What the box said after the click and after the key, and who was in front after the click.
    func clickAndType() -> (click: BoxState, key: BoxState, front: String, mirrorIsKey: Bool) {
        leaveDraft(caret: draftText.count, focused: true)
        // A page that loaded again since (the Mirror's page loads once more shortly after the HUD starts) has an
        // empty box: the draft is left once more, so the click meets a box with text
        if !reach(within: 2, { self.box().text == draftText }) { leaveDraft(caret: draftText.count, focused: true) }
        other.bringToFront()
        hands.click(at: point(atCharacter: 8))
        let click = boxAfterClick(onCharacter: 8), front = other.front, mirrorIsKey = hud.mirror.isKeyWindow
        hands.key(CGKeyCode(kVK_ANSI_A))
        return (click, box(), front, mirrorIsKey)
    }

    /// Compare one click-and-type with what a working click gives: the caret at the click, the key at the caret.
    func expectWorkingClick(_ seen: (click: BoxState, key: BoxState, front: String, mirrorIsKey: Bool), into expect: inout Expectation, _ what: String) {
        expect.equal([seen.click.start, seen.click.end], [8, 8], "\(what): the selection after the click (\(seen.click))")
        expect.equal(seen.mirrorIsKey, true, "\(what): the Mirror is the key window after the click (front: \(seen.front))")
        expect.equal(seen.key.text, "'requiread_without:order_ids'", "\(what): the text after the key a (\(seen.key))")
    }

    // MARK: P5 to P7

    /// P5 to P7: one click on a box that holds text, with TextEdit in front, puts the caret at the click and the next
    /// key goes into the box: while a turn runs, while a reading card is open, and right after `dw click-xy`.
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

        // Value: protects=issue 77, its second acceptance criterion, a card: the same with a reading card open;
        //   fails_when=the card takes the click or the keyboard; no_claim=the card's own buttons
        var p6 = Expectation()
        try? #"{"id":"77-1","text":"Read this","ok":"次へ","no":"中断","icon":"🙋","buttons":["読んでいます"],"read":true}"#
            .write(toFile: askPath, atomically: true, encoding: .utf8)
        p6.isTrue(reach { self.hud.askPanel.isVisible && self.hud.askID == "77-1" }, found: "no card on screen (ask id \(hud.askID))", expected: "the reading card open")
        expectWorkingClick(clickAndType(), into: &p6, "a card open")
        try? FileManager.default.removeItem(atPath: askPath)
        reach { !self.hud.askPanel.isVisible }
        report.record("P6", "the same with a reading card open", p6)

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
        hands.click(at: point(atCharacter: 8))
        let click = boxAfterClick(onCharacter: 8), front = other.front, mirrorIsKey = hud.mirror.isKeyWindow
        hands.key(CGKeyCode(kVK_ANSI_A))
        expectWorkingClick((click, box(), front, mirrorIsKey), into: &p7, "after dw click-xy")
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
        hands.click(at: point(atCharacter: 8))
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
        hands.click(at: point(atCharacter: 8))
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
        //   the reporter's Mac (agent-desktop 1.4.0's press does not: measured in CI on 2026-12-15, references/developing.md)
        report.record("P8", "a key posted with a modifier's flag alone leaves the modifier set: the click selects (Shift) or leaves the HUD behind (Command)", p8)
        // Value: protects=issue 77: after the same keys `StatusHUD --release-modifiers` exits 0, starts no HUD
        //   and makes no state folder, clears the flag, and the click puts the caret and the key goes in;
        //   fails_when=the release does not take, or the program starts a HUD; no_claim=dw's own call (scripts/dw-check)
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
        //   is off then)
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

    /// P11: Esc on a box with text selects it all and says `Esc again to clear`; Esc again empties it; Command-Z
    /// brings the text back.
    func escOnTheBox() {
        // Value: protects=issue 77, its third acceptance criterion: Esc twice on a box with text leaves it empty, through
        //   the box's own editing (Command-Z brings the text back), with the hint between the two presses;
        //   fails_when=Esc does nothing, clears at once, or clears so that undo cannot bring the text back;
        //   no_claim=the timings of the wait (LiveArea.spec.tsx)
        var p11 = Expectation()
        leaveDraft(caret: draftText.count, focused: true)
        other.bringToFront()
        hands.click(at: point(atCharacter: 8))
        hands.key(CGKeyCode(kVK_Escape), flags: [])
        let firstEsc = box(), hint = hintRow()
        if wantsCaptures { capture(hud.mirror, as: "mirror-esc-again-to-clear", in: scratch) }
        hands.key(CGKeyCode(kVK_Escape), flags: [])
        let secondEsc = box()
        hands.commandZ()
        let undone = box()
        p11.equal([firstEsc.start, firstEsc.end], [0, 28], "the selection after the first Esc (\(firstEsc))")
        p11.equal(hint, "Esc again to clear", "the hint row after the first Esc")
        p11.equal(secondEsc.text, "", "the text after the second Esc")
        p11.equal(undone.text, draftText, "the text after Command-Z")
        p11.equal(systemHoldsAModifier(), false, "a modifier held by the system after Command-Z (flags \(systemFlags()))")
        report.record("P11", "Esc on a box with text selects it all with Esc again to clear under it, Esc again empties it, and Command-Z brings it back", p11)
    }

    // MARK: P12

    /// P12: a draft the user leaves holds the agent back with the bar's notice for 30 s on the HUD's clock, then lets
    /// it go with a dot on the Mirror's button; a click back in the box takes the dot away.
    func draftOnTheBar() {
        // Value: protects=issue 77, its fourth acceptance criterion, on the real page: a draft left in a box without the
        //   keyboard (another app came to the front) holds `typing` for 30 s with the bar's notice, then lets the agent
        //   go and marks the Mirror's button; a click back in the box gives it the keyboard and takes the mark away;
        //   fails_when=the page's own focus and draft messages no longer reach the rule; no_claim=the 30 s exactly (U168)
        var p12 = Expectation()
        leaveDraft(caret: draftText.count, focused: true)
        other.bringToFront()
        hands.click(at: point(atCharacter: 8))
        p12.isTrue(reach { exists(typingPath) && self.hud.label.stringValue == "入力中のため、エージェントの画面操作は待機しています" },
                   found: "typing \(exists(typingPath)), line \(hud.label.stringValue)", expected: "typing and the typing line while the box has the keyboard")
        other.bringToFront()
        let notice = "ミラーの入力欄に書きかけがあります。画面操作は 30 秒待ちます"
        p12.isTrue(reach { exists(typingPath) && self.hud.label.stringValue == notice },
                   found: "typing \(exists(typingPath)), line \(hud.label.stringValue)", expected: "typing and the draft's notice once TextEdit is in front")
        if wantsCaptures { capture(hud.panel, as: "bar-draft-notice", in: scratch) }
        clockAhead += 31
        p12.isTrue(reach { !exists(typingPath) && self.hud.mirrorButton.badgeColor != nil },
                   found: "typing \(exists(typingPath)), dot \(String(describing: hud.mirrorButton.badgeColor))", expected: "no typing and a dot on the Mirror's button 31 s later")
        // The status line crossfades when its mode changes: the picture waits for the change to end
        spin(1)
        if wantsCaptures { capture(hud.panel, as: "bar-draft-dot", in: scratch) }
        hands.click(at: point(atCharacter: 8))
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
        let grip = hud.panel.convertToScreen(hud.grip.convert(hud.grip.bounds, to: nil))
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
}
