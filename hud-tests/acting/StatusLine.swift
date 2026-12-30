// The Status bar's sentence (issues 123, 124, 125, 127, 132): a Dialog's line and back (W188), a waiting
// input and a note's notice settled by a Dialog (W180), the age mark drawn whole (W181), and the flash
// when the words change (W182), an old sentence giving way to the section's flow (W183) and a Prompt
// Dialog's announcement on a handoff (W186, W187 and W190, issue 154), and the setting for a sentence
// outside the notch (W301, issue 227). It runs after the other surfaces and before the layouts, which
// move the bar. A display here has no notch, so the cover's hole is given to the label, as W17 reads
// the hole the label kept, and W301 gives the notch and the cover to the HUD.
import AppKit
import QuartzCore
@testable import StatusHUD

extension ActingCheck {
    /// The bytes of `status.txt` and the second they were written, so a Dialog that rewrites the file shows.
    private func statusFile() -> (bytes: Data, mtime: TimeInterval) {
        let bytes = (try? Data(contentsOf: URL(fileURLWithPath: statusPath))) ?? Data()
        let mtime = ((try? FileManager.default.attributesOfItem(atPath: statusPath)[.modificationDate]) as? Date)?.timeIntervalSince1970 ?? -1
        return (bytes, mtime)
    }

    /// Write the bar's sentence. The HUD's own refresh reads it.
    private func writeStatus(_ text: String) {
        try? (text + "\n").write(toFile: statusPath, atomically: true, encoding: .utf8)
    }

    /// Publish a Dialog the way `dw ask` does, with the line the bar shows while it is open.
    func publishDialog(id: String, text: String, ok: String, no: String, line: String) {
        let object: [String: Any] = [
            "id": id, "text": text, "ok": ok, "no": no, "icon": "❓", "buttons": [String](), "line": line,
        ]
        if let data = try? JSONSerialization.data(withJSONObject: object) {
            try? data.write(to: URL(fileURLWithPath: dialogPath), options: .atomic)
        }
    }

    /// Take the flash and the fade off the bar, so the next look is the only one that can add them.
    private func clearChangeEffects() {
        hud.box.layer?.removeAnimation(forKey: "flash")
        hud.sentenceLabel.layer?.removeAnimation(forKey: "change")
        hud.sentenceIcon.layer?.removeAnimation(forKey: "change")
    }

    /// Inspect the animations added by one synchronous refresh before Core Animation commits
    /// them. Waiting for a persistent label can miss both a short flash and an unwanted one.
    private func refreshEffects() -> (flash: CABasicAnimation?, fade: Bool) {
        CATransaction.begin()
        defer { CATransaction.commit() }
        clearChangeEffects()
        hud.refresh()
        let flash = hud.box.layer?.animation(forKey: "flash") as? CABasicAnimation
        return (flash, hud.sentenceLabel.layer?.animation(forKey: "change") != nil)
    }

    /// sRGB components of a flash colour, so two resolutions of one system colour can be compared.
    private func srgbParts(_ color: CGColor) -> [CGFloat] {
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let converted = color.converted(to: space, intent: .defaultIntent, options: nil) ?? color
        let parts = converted.components ?? []
        if parts.count == 2 { return [parts[0], parts[0], parts[0], parts[1]] }
        return parts
    }

    /// True when the flash's colour is the one the rule asked for.
    private func flashMatches(_ flash: CABasicAnimation?, _ wanted: NSColor) -> Bool {
        guard let value = flash?.fromValue else { return false }
        let object = value as CFTypeRef
        guard CFGetTypeID(object) == CGColor.typeID else { return false }
        let found = object as! CGColor
        let a = srgbParts(found), b = srgbParts(wanted.hudCG)
        guard a.count == 4, b.count == 4 else { return false }
        return zip(a, b).allSatisfy { abs($0 - $1) < 0.04 }
    }

    /// Check what the HUD says as a Dialog opens near a handoff. Called by phaseStatusLine
    /// while the bar and its buttons are in view. Only the check's clock determines when speech is due.
    private func checkDialogHandoff() {
        // Value: protects=issue 154, a delayed handoff interrupted a question read in the same refresh
        //   fails_when=the question is missing, the give-back follows it, or an old Dialog silences the next handoff
        //   seam=the HUD's captured announcements, the check's clock and one refresh of the Dialog and bar
        //   no_claim=VoiceOver audio playback
        report.test("W186", "VoiceOver hears just the question on a handoff, then hears a new handoff after the Dialog closes") { expect in
            // Arrange
            Session.busy(true)
            Session.act()
            hud.refresh()
            let start = spoken.count
            expect.equal(hud.lastActivity, .performing, "activity before the question")

            // Act: the turn ends and the Dialog arrives before the next refresh.
            Session.busy(false)
            publishDialog(id: "w186", text: "見えますか", ok: "見た", no: "まだ", line: "確認待ち：見えますか")
            hud.refresh()

            // Assert both surfaces and the one announcement, now and after the hold.
            expect.equal(hud.lastActivity, .waiting, "activity with the question")
            expect.equal(hud.sentenceLabel.stringValue, "確認待ち：見えますか", "Status bar on the opening refresh")
            expect.equal([hud.dialog.okButton.label, hud.dialog.noButton.label], ["見た", "まだ"], "buttons on the opening refresh")
            expect.equal(Array(spoken[start...]), ["Dialog：見えますか"], "on the opening refresh")
            clock.now += 0.6
            hud.flushPendingGiveBack()
            expect.equal(Array(spoken[start...]), ["Dialog：見えますか"], "after the handoff delay")

            // An open Dialog blocks a demonstration. No handoff is due until one actually runs.
            Session.busy(true)
            Session.act()
            hud.refresh()
            expect.equal(hud.lastActivity, .waiting, "Dialog still waiting")
            expect.equal(exists(demonstrationPath), false, "no demonstration while a Dialog is open")

            // Close the Dialog before the next demonstration. Its question must not silence this handoff.
            try? FileManager.default.removeItem(atPath: dialogPath)
            hud.refresh()
            Session.act()
            hud.refresh()
            expect.equal(hud.lastActivity, .performing, "demonstration after the Dialog closes")
            let next = spoken.count
            Session.busy(false)
            hud.refresh()
            expect.equal(Array(spoken[next...]), [], "before the standalone handoff delay")
            clock.now += 0.6
            hud.refresh()
            expect.equal(Array(spoken[next...]), ["Claude の操作が終わりました"], "standalone handoff")

            // A mode change can also carry the Dialog's line after updateDialog spoke the question.
            FileManager.default.createFile(atPath: typingPath, contents: Data())
            hud.refresh()
            expect.equal(hud.lastMode, "typing", "mode with the Input box in use")
            let afterTyping = spoken.count
            try? FileManager.default.removeItem(atPath: typingPath)
            publishDialog(id: "w186-after-typing", text: "次へ進みますか", ok: "進む", no: "戻る", line: "確認待ち：次へ進みますか")
            hud.refresh()
            expect.equal(hud.lastMode, "running", "mode after the Input box gives back the keyboard")
            expect.equal(hud.sentenceLabel.stringValue, "確認待ち：次へ進みますか", "Dialog line after typing")
            expect.equal(Array(spoken[afterTyping...]), ["Dialog：次へ進みますか"], "one question after typing")
            try? FileManager.default.removeItem(atPath: dialogPath)
            hud.refresh()

            // A different Dialog arrives during typing. The question is spoken now, its line shows only later.
            FileManager.default.createFile(atPath: typingPath, contents: Data())
            hud.refresh()
            let duringTyping = spoken.count
            publishDialog(id: "while-typing", text: "保存しますか", ok: "保存", no: "戻る", line: "確認待ち：保存しますか")
            hud.refresh()
            expect.equal(Array(spoken[duringTyping...]), ["Dialog：保存しますか"], "question while typing")
            hud.refresh()
            try? FileManager.default.removeItem(atPath: typingPath)
            hud.refresh()
            expect.equal(hud.sentenceLabel.stringValue, "確認待ち：保存しますか", "the Dialog's line becomes visible")
            expect.equal(Array(spoken[duringTyping...]), ["Dialog：保存しますか"], "typing ends without repeating the Dialog")
            try? FileManager.default.removeItem(atPath: dialogPath)
            hud.refresh()
        }

        // Value: protects=the question wins when it arrives during the delay, and a hidden HUD stays silent
        //   fails_when=a pending handoff survives the question or anything interrupts the hide announcement
        //   seam=the check's clock and captured announcements; no_claim=VoiceOver audio playback;
        //   detail=a question arriving during the 0.5 s delay cancels a pending handoff
        report.test("W187", "a later Dialog cancels the pending handoff and a hidden HUD speaks neither question nor handoff") { expect in
            // Arrange: the turn ends one refresh before the question arrives.
            Session.busy(true)
            Session.act()
            hud.refresh()
            let start = spoken.count
            Session.busy(false)
            hud.refresh()
            expect.equal(hud.pendingGiveBack != nil, true, "handoff waiting for the question")

            // Act
            clock.now += 0.25
            publishDialog(id: "w187", text: "進みますか", ok: "進む", no: "戻る", line: "確認待ち：進みますか")
            hud.refresh()
            clock.now += 0.6
            hud.flushPendingGiveBack()

            // Assert
            expect.equal(Array(spoken[start...]), ["Dialog：進みますか"], "after the later question")
            try? FileManager.default.removeItem(atPath: dialogPath)
            Session.busy(true)
            Session.act()
            hud.refresh()
            expect.equal(hud.lastActivity, .performing, "activity before hiding")
            let hiding = spoken.count
            hud.toggleHidden()
            Session.busy(false)
            publishDialog(id: "w187-hidden", text: "続けますか", ok: "続ける", no: "戻る", line: "確認待ち：続けますか")
            hud.refresh()
            expect.equal(hud.dialog.id, "w187-hidden", "question received while hidden")
            expect.equal(hud.lastActivity, .waiting, "activity while hidden")
            clock.now += 0.6
            hud.flushPendingGiveBack()
            hud.toggleHidden()
            expect.equal(Array(spoken[hiding...]), ["HUD を隠しました", "HUD を表示しました"], "hidden and shown again")
            try? FileManager.default.removeItem(atPath: dialogPath)
            hud.refresh()
        }

        // Value: protects=issue 154, a replacement Dialog arrives just before a user action
        //   fails_when=the button labels change before the Status bar or a delayed handoff interrupts the question
        //   seam=the three Dialog actions, the HUD's clock and captured announcements
        //   no_claim=pointer delivery or VoiceOver audio playback;
        //   detail=the Dialog button, parked strip and notification each pin a replacement Dialog between ticks,
        //   enable its answers, update the Status bar and announce only the new question
        report.test("W190", "opening a replacement Dialog updates the Status bar and announces only the new question") { expect in
            // Park away from the pointer so hovering cannot hide a lost pin.
            let screen = (hud.panel.screen ?? NSScreen.main ?? NSScreen.screens[0]).frame
            let x = NSEvent.mouseLocation.x < screen.midX ? screen.maxX - 44 : screen.minX - 1000
            let previous = FileManager.default.contents(atPath: dialogPositionPath)
            defer {
                if let previous {
                    try? previous.write(to: URL(fileURLWithPath: dialogPositionPath), options: .atomic)
                } else {
                    try? FileManager.default.removeItem(atPath: dialogPositionPath)
                }
            }
            try? "\(x),\(screen.midY)".write(toFile: dialogPositionPath, atomically: true, encoding: .utf8)
            // Each action can read the replacement before the next timer tick.
            let actions = [
                ("Dialog button", hud.showDialog),
                ("parked strip", hud.revealParkedDialog),
                ("notification", hud.revealDialogOnActiveSpace),
            ]
            for (name, open) in actions {
                // Start the demonstration before the first Dialog. An open Dialog blocks dw act.
                Session.busy(true)
                Session.act()
                hud.refresh()
                expect.equal(hud.lastActivity, .performing, "\(name) before the handoff")
                let first = spoken.count
                publishDialog(id: "w190-first", text: "見えますか", ok: "見た", no: "まだ", line: "確認待ち：見えますか")
                hud.refresh()
                expect.equal(hud.lastActivity, .waiting, "\(name) waits for the first answer")
                expect.equal(Array(spoken[first...]), ["Dialog：見えますか"], "\(name) first question on the handoff")
                expect.equal([hud.dialog.isParked, hud.dialog.okButton.isEnabled], [true, false], "\(name) starts as a strip")
                let start = spoken.count

                // Act
                Session.busy(false)
                publishDialog(id: "w190-next", text: "進みますか", ok: "進む", no: "戻る", line: "確認待ち：進みますか")
                open()

                // Assert before the timer can correct the line, then after the handoff delay.
                expect.equal([hud.dialog.okButton.label, hud.dialog.noButton.label], ["進む", "戻る"], "\(name) buttons")
                expect.equal(hud.sentenceLabel.stringValue, "確認待ち：進みますか", "\(name) Status bar")
                expect.equal([hud.dialog.isPinnedOpen, hud.dialog.okButton.isEnabled, hud.dialog.noButton.isEnabled], [true, true, true], "\(name) answers")
                expect.equal(screen.contains(hud.dialog.panel.frame), true, "\(name) whole Dialog on screen")
                hud.refresh()
                expect.equal(hud.dialog.isPinnedOpen && screen.contains(hud.dialog.panel.frame), true, "\(name) stays open")
                clock.now += 0.6
                hud.flushPendingGiveBack()
                expect.equal(Array(spoken[start...]), ["Dialog：進みますか"], "\(name) announcements")
                try? FileManager.default.removeItem(atPath: dialogPath)
                hud.refresh()
            }
        }
    }

    /// Check that an open Dialog gives way to a demonstration. Called by phaseStatusLine.
    private func checkDialogGivesWay() {
        // Value: protects=issue 346: dw act takes an open Next dialog away and starts, between two looks of the HUD
        //   fails_when=the HUD ends the demonstration for the Dialog that it still shows, or the Dialog stays over the screen
        //   why_new=W186 refreshes between the two; seam=the files as dw act leaves them; no_claim=dw act itself (begin.spec.ts)
        report.test("W490", "a Next dialog that dw act took away leaves the screen in the look that shows the demonstration") { expect in
            // Arrange
            defer {
                Session.endAct()
                try? FileManager.default.removeItem(atPath: dialogPath)
                hud.refresh()
            }
            Session.busy(true)
            try? #"{"id":"w490","text":"読んでください","ok":"次へ","no":"","read":true}"#.write(toFile: dialogPath, atomically: true, encoding: .utf8)
            hud.refresh()
            let before = [hud.dialog.panel.isVisible, hud.dialog.isNext]
            // Act
            try? FileManager.default.removeItem(atPath: dialogPath)
            Session.act()
            hud.refresh()
            // Assert
            expect.equal(before, [true, true], "the Next dialog was open")
            expect.equal([hud.dialog.panel.isVisible, hud.dialog.isNext], [false, false], "the Dialog after dw act")
            expect.equal(hud.lastActivity, .performing, "activity in the same look")
            expect.equal([exists(demonstrationPath), hud.stopButton.isHidden], [true, false], "the request, and the Stop button hidden")
        }
    }

    /// W180 to W183, W350, W351, W186 to W188, W490, W190, W191, W240, W285 and W286 cover the Status bar, Stop and Dialog.
    func phaseStatusLine() {
        defer {
            settings.set("bar.flash", 1)
            if isStopOn() { Session.stop(false) }
            hud.pendingInput = nil
            hud.pendingBar.removeFromSuperlayer()
            for path in [dialogPath, dialogWaiterPath, noteKeptDir] {
                try? FileManager.default.removeItem(atPath: path)
            }
            if abs(hud.panel.frame.width - home.width) > 1 {
                placeBar(x: home.minX, y: home.minY, width: home.width)
            }
            try? FileManager.default.removeItem(atPath: flowPath)
            writeStatus("The acting check is running")
            reach { self.hud.sentenceLabel.stringValue == "The acting check is running" && self.hud.sentenceLabel.mark.isEmpty && !self.hud.dialog.panel.isVisible }
        }

        // Value: protects=issue 80: the user can stop a prepared step after the model turn: Stop shows while the step's
        //   process lives, a press says the stop is on its way (停止中…, 停止を再送 on the button and in the menu) until that
        //   process is gone, then 解除; and a step that has exited keeps no Stop on screen;
        //   fails_when=the idle turn hides Stop, a step claims a demonstration, the press shows 解除 (or the menu offers
        //   停止を解除) while the step's process lives, 停止中… stays after it is gone, or the pid of a step that has
        //   exited keeps Stop on screen (issue 173: a 0 written there stopped at the pid > 1 guard, before the look at
        //   the process);
        //   seam=a child of this process (sleep) stands for the step's process, its pid in bridge/acting as dw writes it;
        //   the press is the Stop button's own action (toggleStop); the menu is built as the menu bar item builds it;
        //   no_claim=how quickly an IDE call ends, and the Bridge's handling of the stop;
        //   detail=a live child of `dw wait-user --then` keeps Stop on the Status bar after the turn ends
        report.test("W240", "Stop stays on the Status bar for a prepared step after the turn ends, says 停止中… after a press until the step's process is gone, and goes with that process") { expect in
            // Arrange: the step's process, a child that runs until it is ended, its pid in bridge/acting
            let acting = "\(bridgeDir)/acting"
            let step = Process()
            step.executableURL = URL(fileURLWithPath: "/bin/sleep")
            step.arguments = ["60"]
            defer {
                if step.isRunning { step.terminate() }
                try? FileManager.default.removeItem(atPath: acting)
                if isStopOn() { Session.stop(false) }
                hud.pendingInput = nil
                settings.set("mirror.visible", 0)
                hud.mirror.makeFirstResponder(nil)
            }
            Session.busy(false)
            if isStopOn() { Session.stop(false) }
            let started = (try? step.run()) != nil
            try? "\(step.processIdentifier)\n".write(toFile: acting, atomically: true, encoding: .utf8)
            let menu = NSMenu()
            func menuTitles() -> [String] {
                hud.menuBarItem.menuNeedsUpdate(menu)
                return menu.items.map(\.title)
            }

            // Act: the turn has ended while the step acts
            hud.refresh()
            let acted = (hud.lastActivity, hud.sentenceLabel.stringValue, hud.borderTarget, hud.stopButton.isHidden)
            // Act: Stop pressed while the step's process lives
            hud.toggleStop()
            hud.refresh()
            let pressed = (hud.stopButton.attributedTitle.string, hud.stopButton.accessibilityLabel() ?? "", hud.sentenceLabel.stringValue,
                           menuTitles().contains(NavigationRule.resendStop), isStopOn())
            // Act: the step's process ends; Stop is still on
            step.terminate()
            step.waitUntilExit()
            hud.refresh()
            let ended = (hud.stopButton.attributedTitle.string, hud.stopButton.accessibilityLabel() ?? "", hud.stopButton.isHidden,
                         menuTitles().contains("停止を解除"), menuTitles().contains(NavigationRule.resendStop))
            // Act: Stop cleared, the pid of the step that has exited still in bridge/acting
            Session.stop(false)
            hud.refresh()
            let gone = (kill(step.processIdentifier, 0) != 0, hud.lastActivity, hud.stopButton.isHidden)

            // Assert
            expect.equal(started, true, "the step's process started")
            expect.equal(acted.0, .waiting, "a step has no demonstration")
            expect.equal(acted.1, "次の手順を実行中です。停止で中断できます", "a prepared step is not an idle invitation")
            expect.equal(acted.2, 0, "no blue border")
            expect.equal(acted.3, false, "Stop while the step acts")
            expect.equal(pressed.0, " \(NavigationRule.stopPending)", "the button after the press, while the step's process lives")
            expect.equal(pressed.1, NavigationRule.resendStop, "what VoiceOver hears of the button")
            expect.equal(pressed.2, NavigationRule.stopping, "the bar's line while the stop is on its way")
            expect.equal(pressed.3, true, "the menu offers 停止を再送")
            expect.equal(pressed.4, true, "the press turned Stop on")
            expect.equal(ended.0, " 解除", "the button once the step's process is gone")
            expect.equal(ended.1, "停止を解除", "what VoiceOver hears of it then")
            expect.equal(ended.2, false, "Stop stays on the bar while stopped")
            expect.equal([ended.3, ended.4], [true, false], "the menu offers 停止を解除, no longer 停止を再送")
            expect.equal(gone.0, true, "the step's process has exited")
            expect.equal(gone.1, .waiting, "ended step")
            expect.equal(gone.2, true, "Stop hides once the step's process is gone, though its pid stays in bridge/acting")
        }

        // Value: protects=issue 124 and issue 132: the bar shows the open Dialog's line and returns to the sentence
        //   in status.txt when the Dialog is gone, and a Dialog that takes another's place shows its own line with its
        //   own buttons; the Dialog never writes status.txt;
        //   fails_when=the bar keeps the Dialog's line after the Dialog is gone, shows the first Dialog's line for the
        //   second, or the Dialog rewrites status.txt;
        //   seam=ask.json written as dw ask writes it, then removed as the Dialog is answered; the bar's line and the
        //   Dialog's buttons; status.txt read back;
        //   no_claim=dw writing the line (packages/dw) and which sentence the rule picks (U370);
        //   detail=a single refresh shows the new Dialog's line and buttons together or restores `A` when the Dialog closes
        report.test("W188", "a Dialog's line replaces A and A returns when the Dialog is gone, and the next Dialog shows its own line and buttons, without rewriting status.txt") { expect in
            // Arrange
            writeStatus("A")
            let showing = reach { self.hud.sentenceLabel.stringValue == "A" && self.hud.sentenceLabel.mark.isEmpty }
            let seeded = statusFile()
            let firstLine = "❓ 確認待ち：見えますか（HUDの 続ける／キャンセル で答えてください）"
            let secondLine = "🙋 あなたの番：次の画面です（終わったらHUDの「見た」）"
            // Act: the Dialog opens
            publishDialog(id: "w179-1", text: "見えますか", ok: "続ける", no: "キャンセル", line: firstLine)
            // Inspect one refresh. Waiting for a second tick hides a sentence left by the previous Dialog.
            hud.refresh()
            let first = hud.sentenceLabel.stringValue == firstLine && hud.dialog.okButton.label == "続ける" && hud.dialog.noButton.label == "キャンセル"
            let duringFirst = statusFile()
            // Act: a second Dialog takes its place
            publishDialog(id: "w179-2", text: "次の画面です", ok: "見た", no: "まだ", line: secondLine)
            hud.refresh()
            let second = hud.dialog.id == "w179-2" && hud.sentenceLabel.stringValue == secondLine && hud.dialog.okButton.label == "見た" && hud.dialog.noButton.label == "まだ"
            let duringSecond = statusFile()
            // Act: the Dialog is answered (its file goes)
            try? FileManager.default.removeItem(atPath: dialogPath)
            hud.refresh()
            let back = hud.sentenceLabel.stringValue == "A" && !hud.dialog.panel.isVisible
            let after = statusFile()
            // Assert
            expect.equal(showing, true, "the bar showed A")
            expect.equal(first, true, "the bar showed the first Dialog's line with its buttons")
            expect.equal(second, true, "the bar showed the second Dialog's line with its buttons")
            expect.equal(back, true, "the bar showed A again once the Dialog was gone")
            expect.equal(duringFirst.bytes, seeded.bytes, "status.txt while the first Dialog was open")
            expect.equal(duringFirst.mtime, seeded.mtime, "the time of status.txt while the first Dialog was open")
            expect.equal(duringSecond.bytes, seeded.bytes, "status.txt while the second Dialog was open")
            expect.equal(duringSecond.mtime, seeded.mtime, "the time of status.txt while the second Dialog was open")
            expect.equal(after.bytes, seeded.bytes, "status.txt after the Dialog was gone")
            expect.equal(after.mtime, seeded.mtime, "the time of status.txt after the Dialog was gone")
        }

        checkDialogHandoff()
        checkDialogGivesWay()

        // Value: protects=issue 132: a Dialog published after an input settles the wait for the agent's reaction, and a
        //   note's notice ends when a Dialog opens, the way a narration used to end it by writing status.txt;
        //   fails_when=the bar keeps 応答を待っています… after the Dialog, or keeps the note's notice over the Dialog's line;
        //   seam=a delivered input, then ask.json; a kept Note that names one it closed, then ask.json; status.txt read back;
        //   no_claim=the rule's order (U370) and dw writing the Dialog (packages/dw)
        report.test("W180", "a Dialog settles an input that waits for the agent, and ends a note's notice, without rewriting status.txt") { expect in
            // Arrange: A is showing, and a turn is not running, so only a file written after the input settles it
            writeStatus("A")
            Session.busy(false)
            let ready = reach { self.hud.sentenceLabel.stringValue == "A" && self.hud.modBusy == false }
            let seeded = statusFile()
            // The input's time is now, after status.txt was written: a file from before must not count as the agent's reaction
            let sent = Date()
            var pending = PendingInput(id: .press(1), label: "次へ", route: .message, at: sent)
            pending.delivered = sent
            hud.pendingInput = pending
            let waiting = reach { self.hud.sentenceLabel.stringValue.contains("応答を待っています…") }
            let dialogLine = "❓ 確認待ち：届きましたか（HUDの 続ける／キャンセル で答えてください）"
            // Act: a Dialog published after the input
            publishDialog(id: "w180-1", text: "届きましたか", ok: "続ける", no: "キャンセル", line: dialogLine)
            let settled = reach(within: 5) { self.hud.pendingInput == nil && self.hud.sentenceLabel.stringValue == dialogLine }
            let afterDialog = statusFile()
            try? FileManager.default.removeItem(atPath: dialogPath)
            let back = reach { self.hud.sentenceLabel.stringValue == "A" && !self.hud.dialog.panel.isVisible }
            // Arrange: a sixth kept Note's notice, which stays until a Dialog opens (the check's clock is not moved)
            try? FileManager.default.createDirectory(atPath: noteKeptDir, withIntermediateDirectories: true)
            let page = "<!doctype html><meta charset=\"utf-8\"><body>note</body>"
            try? page.write(toFile: "\(noteKeptDir)/w180.html", atomically: true, encoding: .utf8)
            let note = "{\"id\":\"w180\",\"title\":\"六つ目\",\"width\":460,\"seq\":6,\"closed\":\"最初の質問\"}"
            try? note.write(toFile: "\(noteKeptDir)/w180.json", atomically: true, encoding: .utf8)
            let notice = "古い Note「最初の質問」を閉じました"
            let noticed = reach { self.hud.sentenceLabel.stringValue == notice }
            // Act: a Dialog opens
            let nextLine = "❓ 確認待ち：メモのあと（HUDの 続ける／キャンセル で答えてください）"
            publishDialog(id: "w180-2", text: "メモのあと", ok: "続ける", no: "キャンセル", line: nextLine)
            let ended = reach { self.hud.sentenceLabel.stringValue == nextLine }
            let afterNotice = statusFile()
            // Assert
            expect.equal(ready, true, "the bar showed A with no turn running")
            expect.equal(waiting, true, "the bar said it was waiting for the agent (line \(hud.sentenceLabel.stringValue))")
            expect.equal(settled, true, "the Dialog's line replaced the wait")
            expect.equal(back, true, "A returned when the Dialog was gone")
            expect.equal(noticed, true, "the bar showed the note's notice")
            expect.equal(ended, true, "the Dialog's line replaced the note's notice")
            expect.equal(afterDialog.bytes, seeded.bytes, "status.txt after the Dialog settled the input")
            expect.equal(afterDialog.mtime, seeded.mtime, "the time of status.txt after the Dialog settled the input")
            expect.equal(afterNotice.bytes, seeded.bytes, "status.txt after the Dialog ended the notice")
            expect.equal(afterNotice.mtime, seeded.mtime, "the time of status.txt after the Dialog ended the notice")
            try? FileManager.default.removeItem(atPath: dialogPath)
            try? FileManager.default.removeItem(atPath: noteKeptDir)
        }

        // Value: protects=access to an abbreviated section heading even when the sentence fits
        //   fails_when=the Whole line button disappears or takes the space that would remove it
        //   no_claim=the size of a particular Status bar
        report.test("W285", "the Whole line stays available for a shortened heading until the original fits without the button") { expect in
            // Arrange
            let line = SentenceLabel(frame: NSRect(x: 0, y: 0, width: 360, height: 35))
            let heading = "【" + String(repeating: "章", count: 40) + "】 "
            // Act
            line.stringValue = heading + "読みます"
            // Assert
            expect.equal(line.laidOutSentence, "【章章章章章章章章章章…】 読みます", "only the heading shortened")
            expect.equal(line.needsWholeLine, true, "the original heading is available")
            line.wholeLineButtonSpace = 32
            expect.equal(line.needsWholeLine, true, "the button alone cannot make the whole heading fit")
            line.wholeLineButtonSpace = 1000
            expect.equal(line.needsWholeLine, false, "the original fits without the button")
            line.wholeLineButtonSpace = 32
            expect.equal(line.needsWholeLine, true, "the original needs the button again")
        }

        // Value: protects=the end of narration taller than the usable frame
        //   fails_when=the panel runs off screen or the last line is unreachable
        //   no_claim=a physical scroll gesture
        report.test("W286", "the Whole line scrolls to the end of long narration and reopens at the beginning") { expect in
            // Arrange
            let prior = hud.sentenceLabel.stringValue
            defer {
                if hud.wholePinned { hud.toggleWholeLine() }
                hud.sentenceLabel.stringValue = prior
                hud.updateWholeLine()
            }
            let narration = String(repeating: "画面に収まらない説明です。\n", count: 200) + "最後の行"
            hud.sentenceLabel.stringValue = narration
            hud.updateWholeLine()
            // Act
            hud.toggleWholeLine()
            guard let screen = hud.panel.screen, let document = hud.wholeLineLabel.enclosingScrollView?.documentView else {
                return expect.isTrue(false, found: "no scrollable text", expected: "a scrollable Whole line")
            }
            // Assert
            expect.equal(hud.wholeLine.isVisible, true, "open")
            expect.equal(hud.usableFrame(of: screen).contains(hud.wholeLine.frame), true, "the panel stays on screen")
            expect.equal(hud.wholeLineLabel.stringValue, narration, "all lines")
            expect.equal(hud.wholeLineLabel.frame.height > document.visibleRect.height, true, "the label keeps its full height")
            document.scroll(NSPoint(x: 0, y: document.bounds.maxY))
            expect.equal(document.visibleRect.maxY >= hud.wholeLineLabel.frame.maxY, true, "the last line scrolls into view")
            hud.toggleWholeLine()
            hud.toggleWholeLine()
            expect.equal(document.visibleRect.minY, 0, "the first line on reopening")
        }

        // Value: protects=issue 160 when the notch covers the entire sentence
        //   fails_when=draw requests a redraw for an empty run or the sentence stays hidden after the hole goes away
        //   seam=an offscreen SentenceLabel with the whole label reserved; no_claim=the notch's location
        report.test("W191", "a fully covered sentence stops redrawing and reappears when the space returns") { expect in
            // Arrange
            let label = SentenceLabel(frame: NSRect(x: 0, y: 0, width: 320, height: 48))
            // NSView only records a display request when attached to a window.
            let window = NSWindow(contentRect: label.bounds, styleMask: .borderless, backing: .buffered, defer: false)
            window.contentView = label
            // AppKit drops invalidations until the view is in an ordered window.
            window.ignoresMouseEvents = true
            window.alphaValue = 0
            window.orderFront(nil)
            defer { window.orderOut(nil) }
            label.stringValue = "続けます"
            label.hole = label.bounds
            guard let image = CGContext(data: nil, width: 320, height: 48, bitsPerComponent: 8,
                                        bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
                expect.isTrue(false, found: "no bitmap", expected: "an offscreen context")
                return
            }
            NSGraphicsContext.saveGraphicsState()
            defer { NSGraphicsContext.restoreGraphicsState() }
            NSGraphicsContext.current = NSGraphicsContext(cgContext: image, flipped: true)

            // Act
            // Wait for AppKit to attach the backing layer before checking invalidations.
            spin(0.06)
            window.displayIfNeeded()
            label.displayIfNeeded()
            window.viewsNeedDisplay = false
            label.needsDisplay = false
            label.draw(label.bounds)
            let covered = label.laidOutSentence
            let redraw = window.viewsNeedDisplay
            label.hole = nil

            // Assert
            expect.equal(covered, "", "the hole covered the sentence")
            expect.equal(redraw, false, "another draw while covered")
            expect.equal(window.viewsNeedDisplay, true, "a draw when space returns")
            expect.equal(label.laidOutSentence, "続けます", "the restored sentence")
        }

        // Value: protects=issue 132 and issue 125: the age mark is drawn whole after a sentence too long for the row,
        //   and after a sentence that breaks around a 708 pt hole, with  ⋯ only when text continues behind the hole;
        //   VoiceOver gets the whole sentence and the mark;
        //   fails_when=the mark is cut, the row hides that the sentence is old, the break has no  ⋯, or a short
        //   sentence draws one;
        //   seam=the real label, given the hole (a display here has no notch, so refresh would set none);
        //   no_claim=which window the cover comes from (U371) and the age the rule computes (U370)
        report.test("W181", "the age mark stays whole on a long sentence, and a 708 pt hole breaks the line with a continuation only when text follows") { expect in
            // Arrange: a sentence that cannot fit the row, then five minutes old
            let sentence = String(repeating: "あ", count: 240)
            let mark = "（5 分前）"
            writeStatus(sentence)
            let fresh = reach { self.hud.sentenceLabel.stringValue == sentence && self.hud.sentenceLabel.mark.isEmpty }
            try? FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(-300)], ofItemAtPath: statusPath)
            let aged = reach { self.hud.sentenceLabel.mark == mark }
            let narrow = hud.sentenceLabel.laidOutSentence
            let narrowMark = hud.sentenceLabel.laidOutMark
            let spoken = hud.sentenceLabel.accessibilityValue() as? String ?? ""
            // Act: a label wide enough for text on both sides of a 708 pt hole
            let wide = placeBar(x: home.minX, y: home.minY, width: home.width + 1000)
                && reach { self.hud.sentenceLabel.bounds.width >= 1100 && self.hud.sentenceLabel.mark == mark }
            let left: CGFloat = 200
            hud.sentenceLabel.hole = NSRect(x: left, y: -10, width: 708, height: hud.sentenceLabel.bounds.height + 20)
            let broken = hud.sentenceLabel.laidOutSentence
            let brokenMark = hud.sentenceLabel.laidOutMark
            let parts = broken.components(separatedBy: " ⋯")
            // Act: a sentence that fits in the part before the hole
            hud.sentenceLabel.stringValue = "短い文"
            let short = hud.sentenceLabel.laidOutSentence
            // The words fit with space for a continuation, but the age needs the next span.
            let edge = ceil(("短い文 ⋯" as NSString).size(withAttributes: [.font: hud.sentenceLabel.font]).width) + 2
            // The sentence alone fits on row one. The whole age belongs on row two, with no notch.
            let phrase = "材料の並び順を確かめます"
            let font = hud.sentenceLabel.font
            let width = ceil((phrase as NSString).size(withAttributes: [.font: font]).width) + 2
            let height = ceil(font.ascender - font.descender + font.leading) + 2
            let tall = SentenceLabel(frame: NSRect(x: 0, y: 0, width: width, height: 2 * height + 6))
            tall.font = font
            tall.mark = mark
            tall.stringValue = phrase
            expect.equal(tall.laidOutSentence, phrase, "the whole sentence on the first row")
            expect.equal(tall.laidOutMark, mark, "the whole age on the second row")
            for gap: CGFloat in [180, 708] {
                hud.sentenceLabel.hole = NSRect(x: edge, y: -10, width: gap, height: hud.sentenceLabel.bounds.height + 20)
                expect.equal(hud.sentenceLabel.laidOutMark, mark, "the age after a \(gap) pt hole")
                expect.equal(hud.sentenceLabel.laidOutSentence, "短い文", "no continuation before the age alone")
            }
            hud.sentenceLabel.stringValue = sentence
            // Assert
            expect.equal(fresh, true, "the new sentence showed with no mark")
            expect.equal(aged, true, "the mark showed at 300 s")
            expect.equal(narrow.hasSuffix("…"), true, "the row of a long sentence ends with … (laid out: \(narrow.suffix(12)))")
            expect.equal(narrow.contains(" ⋯"), false, "a row with no hole draws no continuation")
            expect.equal(narrowMark, mark, "the mark on a long sentence")
            expect.equal(spoken, sentence + mark, "the accessibility value")
            expect.equal(wide, true, "the label was at least 1100 pt wide and still carried the mark")
            expect.equal(broken.contains(" ⋯"), true, "the part before the hole ends with a continuation (laid out: \(broken.prefix(40))…\(broken.suffix(24)))")
            expect.equal(parts.first?.isEmpty ?? true, false, "text before the hole")
            expect.equal(parts.last?.isEmpty ?? true, false, "text behind the hole")
            expect.equal(brokenMark, mark, "the mark beside a hole of 708 pt")
            expect.equal(short, "短い文", "a short sentence before the hole")
            expect.equal(short.contains(" ⋯"), false, "a short sentence draws no continuation")
            placeBar(x: home.minX, y: home.minY, width: home.width)
        }

        // Value: protects=issue 227: with the bar clear of the notch the sentence is drawn whole under another app's
        //   window; the switch in the settings card brings the gap back and takes it away at the HUD's next refresh,
        //   and a HUD started again reads the choice from settings.json;
        //   fails_when=the setting does not reach the label, the label keeps its old layout until the sentence
        //   changes, or the choice goes with the process;
        //   why_new=U505 has the rule's numbers alone, and no case reads a stored choice back;
        //   seam=the notch and the window over the sentence are handed to the HUD, since a display here has no notch;
        //   the Dialog's switch is pressed through accessibility; no_claim=which window that is (U371), the real pointer;
        //   detail=The case hands over the notch and the window (`HUD.sentenceNotches`, `HUD.sentenceCover`)
        report.test("W301", "the settings card's switch gives a sentence outside the notch its gap back and takes it away at the next refresh, and the choice is kept") { expect in
            // Arrange: a notch above the bar, and a window over the sentence from its 210th point to its end
            // The sentence fits the two rows of the label and not two rows of 200 pt
            let id = "bar.plainOutsideNotch"
            let sentence = "注文の一覧から未発送の注文だけを絞り込んで、発送日と配送会社をまとめて入力します"
            let notches = hud.sentenceNotches, cover = hud.sentenceCover
            defer {
                hud.sentenceNotches = notches
                hud.sentenceCover = cover
                hud.settingsCard.dismiss()
            }
            let text = hud.screenRect(of: hud.sentenceLabel)
            hud.sentenceNotches = { [NSRect(x: text.minX + 260, y: text.maxY + 40, width: 185, height: 32)] }
            hud.sentenceCover = { NSRect(x: text.minX + 210, y: text.minY, width: text.width, height: text.height + 72) }
            writeStatus(sentence)
            hud.toggleSettings()
            let control = views(HUDSwitch.self, in: hud.settingsCard.list?.row(id)).first
            // Act: nobody touched the switch, then two presses. The HUD's own timer refreshes the bar
            let whole = reach { self.hud.sentenceLabel.laidOutSentence == sentence }
            let before = hud.sentenceLabel.laidOutSentence
            let first = control?.accessibilityPerformPress() ?? false
            let cut = reach { self.hud.sentenceLabel.laidOutSentence.hasSuffix("…") }
            let gap = hud.sentenceLabel.hole.map { [$0.minX, $0.maxX] }
            let keptOff = SettingsStore(stateDir: stateDir).isOn(id)
            let second = control?.accessibilityPerformPress() ?? false
            let wholeAgain = reach { self.hud.sentenceLabel.laidOutSentence == sentence }
            // Assert
            expect.equal(whole, true, "the whole sentence before a press (laid out: \(before))")
            expect.equal([first, second], [true, true], "the two presses of the switch")
            expect.equal(cut, true, "the sentence cut before the window with the setting off")
            expect.equal(gap, [200, text.width + 220], "the gap with the setting off, 10 pt wider than the window at each end")
            expect.equal(keptOff, false, "the setting a new HUD reads after the first press")
            expect.equal(wholeAgain, true, "the whole sentence after the second press (laid out: \(hud.sentenceLabel.laidOutSentence))")
            expect.equal(SettingsStore(stateDir: stateDir).isOn(id), true, "the setting a new HUD reads after the second press")
        }

        // Value: protects=issue 123: two different sentences a second apart each flash when bar.flash is on, the same
        //   sentence does not, the age mark does not and plays no fade, and the setting off adds no flash; a new
        //   sentence flashes in the neutral colour and a change to Stop flashes red;
        //   fails_when=a new sentence does not flash, the age mark flashes or fades, or Stop flashes in the sentence's colour;
        //   seam=status.txt written a second apart, its time set 300 s back, bridge/stop, and the animations on the bar;
        //   no_claim=the durations the rule returns (U328)
        report.test("W182", "two sentences a second apart each flash, the same sentence and the age mark do not, and Stop flashes red") { expect in
            // Arrange: the fixture bar, the setting on
            if abs(hud.panel.frame.width - home.width) > 1 {
                placeBar(x: home.minX, y: home.minY, width: home.width)
            }
            settings.set("bar.flash", 1)
            func showed(_ text: String) -> (line: Bool, flash: CABasicAnimation?) {
                writeStatus(text)
                let effects = refreshEffects()
                return (hud.sentenceLabel.stringValue == text, effects.flash)
            }
            // Act: two sentences, a second apart
            let first = showed("一文")
            spin(1)
            let second = showed("二文")
            // Act: the same sentence again
            writeStatus("二文")
            let same = refreshEffects()
            // Act: the age mark appears
            try? FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(-300)], ofItemAtPath: statusPath)
            let mark = refreshEffects()
            let marked = hud.sentenceLabel.mark == "（5 分前）" && hud.sentenceLabel.stringValue == "二文"
            // Act: the setting off
            settings.set("bar.flash", 0)
            let offFirst = showed("三文")
            spin(1)
            let offSecond = showed("四文")
            settings.set("bar.flash", 1)
            // Act: Stop
            Session.stop(true)
            let stop = refreshEffects()
            let stopped = hud.sentenceLabel.stringValue.hasPrefix("停止しました")
            Session.stop(false)
            let resumed = reach { !self.hud.sentenceLabel.stringValue.hasPrefix("停止しました") }
            // Assert
            expect.equal(first.line, true, "the first sentence showed")
            expect.equal(second.line, true, "the second sentence showed")
            expect.equal(first.flash != nil, true, "a flash for the first sentence")
            expect.equal(second.flash != nil, true, "a flash for the second sentence")
            for flash in [first.flash, second.flash] {
                expect.equal(flashMatches(flash, NSColor.labelColor.withAlphaComponent(0.28)), true, "neutral sentence flash")
                expect.near(flash?.duration ?? -1, 0.3, within: 0.01, "sentence flash duration")
            }
            expect.equal(same.flash != nil, false, "a flash when the same sentence is written again")
            expect.equal(same.fade, false, "a fade when the same sentence is written again")
            expect.equal(marked, true, "the age mark showed")
            expect.equal(mark.flash != nil, false, "a flash when the age mark appears")
            expect.equal(mark.fade, false, "a fade when the age mark appears")
            expect.equal(offFirst.line && offSecond.line, true, "the sentences showed with the setting off")
            expect.equal(offFirst.flash != nil, false, "a flash for a new sentence with bar.flash off")
            expect.equal(offSecond.flash != nil, false, "a flash for the next sentence with bar.flash off")
            expect.equal(stopped, true, "Stop's line showed")
            expect.equal(stop.flash != nil, true, "a flash for Stop")
            expect.equal(flashMatches(stop.flash, NSColor.systemRed.withAlphaComponent(0.45)), true, "Stop's flash is red")
            expect.near(stop.flash?.duration ?? -1, 0.3, within: 0.01, "Stop flash duration")
            expect.equal(resumed, true, "the bar left Stop's line")
        }

        // Value: protects=issue 247: the slider makes a sentence's flash stronger at the next sentence, and Stop's red flash
        //   stays as it is;
        //   fails_when=the bar flashes at a fixed opacity, or the strength reaches the mode's flash;
        //   seam=the animation on the bar; no_claim=the brightness on the display (measured in the VM's recordings);
        //   detail=a new sentence flashes white at 28, 56 and 84 % with `bar.flashStrength` at 1, 2 and 3, and Stop's
        //   red flash stays at 45 %
        report.test("W350", "a new sentence flashes at the chosen strength, and Stop flashes red as strong as ever") { expect in
            // Arrange
            defer {
                settings.set("bar.flashStrength", 1)
                if isStopOn() { Session.stop(false) }
                reach { !self.hud.sentenceLabel.stringValue.hasPrefix("停止しました") }
            }
            // Act and assert
            for (strength, opacity) in [(1.0, 0.28), (2, 0.56), (3, 0.84)] {
                settings.set("bar.flashStrength", strength)
                writeStatus("強さ \(strength)")
                let flash = refreshEffects().flash
                expect.equal(flashMatches(flash, NSColor.labelColor.withAlphaComponent(opacity)), true, "white at \(opacity) for a strength of \(strength)")
                expect.near(flash?.duration ?? -1, 0.3, within: 0.01, "seconds of the flash at \(strength)")
            }
            Session.stop(true)
            let stop = refreshEffects().flash
            expect.equal(flashMatches(stop, NSColor.systemRed.withAlphaComponent(0.45)), true, "Stop's flash is red at 0.45 with the strength at 3")
        }

        // Value: protects=the user sees the strength they choose, one flash at a time, without waiting for a sentence, and
        //   sees nothing with the flash switched off;
        //   fails_when=the slider flashes nothing, flashes at every step of a drag, leaves the value it stops at unshown,
        //   changes the sentence, or can be moved with bar.flash off;
        //   seam=the slider's own action and the check's clock; no_claim=a real drag (the VM);
        //   detail=the slider of `bar.flashStrength` flashes the bar at its value, once in 0.5 s at most and once more
        //   for the value it stops at
        report.test("W351", "moving the flash's slider flashes the bar at that strength, twice a second at most, and not at all with the flash off") { expect in
            // Arrange
            defer {
                settings.set("bar.flash", 1)
                settings.set("bar.flashStrength", 1)
            }
            clock.now += 1
            let sentence = hud.sentenceLabel.stringValue
            /// The flash the HUD's own timer or the slider gave the bar since the last look, on the check's clock.
            func flashed(after seconds: Double = 0, _ act: () -> Void = {}) -> CABasicAnimation? {
                clearChangeEffects()
                clock.now += seconds
                act()
                var flash: CABasicAnimation?
                reach(within: 0.15) {
                    flash = self.hud.box.layer?.animation(forKey: "flash") as? CABasicAnimation
                    return flash != nil
                }
                return flash
            }
            // Act: a drag over three values, a rest, and the switch off
            let first = flashed { moveSlider("bar.flashStrength", to: 1.5) }
            let second = flashed(after: 0.1) { moveSlider("bar.flashStrength", to: 2) }
            let third = flashed(after: 0.1) { moveSlider("bar.flashStrength", to: 3) }
            let last = flashed(after: 0.31)
            let rest = flashed(after: 1)
            settings.set("bar.flash", 0)
            let usable = slider("bar.flashStrength")?.isEnabled
            let off = flashed(after: 1) { settings.set("bar.flashStrength", 2) }
            settings.set("bar.flash", 1)
            // Assert
            expect.equal(flashMatches(first, NSColor.labelColor.withAlphaComponent(0.42)), true, "white at 0.42 for the first value, 1.5")
            expect.equal([second != nil, third != nil], [false, false], "a flash 0.1 s and 0.2 s later")
            expect.equal(flashMatches(last, NSColor.labelColor.withAlphaComponent(0.84)), true, "white at 0.84 for the value it stopped at, half a second after the first")
            // Closer than the colours above are compared: 2.9 would be 0.812
            let alpha = last?.fromValue.map { srgbParts($0 as! CGColor).last ?? 0 } ?? 0
            expect.near(Double(alpha), 0.84, within: 0.01, "opacity of the last flash")
            expect.equal([rest != nil, off != nil], [false, false], "a flash while the slider rests, with bar.flash off")
            expect.equal([usable, slider("bar.flashStrength")?.isEnabled], [false, true], "the slider can be moved with bar.flash off, on")
            expect.equal(hud.sentenceLabel.stringValue, sentence, "the sentence")
        }

        // Value: protects=issue 131, the section's flow stays, and issue 132, an old sentence gives way: once the
        //   sentence is two minutes old the bar shows the flow, the age mark goes, and that change flashes;
        //   fails_when=the old sentence stays, the flow carries the mark, or the change does not flash with the setting on;
        //   seam=status.txt aged 300 s and flow.txt, read by the bar's own refresh;
        //   no_claim=which sentence the rule picks at 119 s (U372)
        report.test("W183", "an old sentence gives way to the section's flow, the mark goes, and the change flashes") { expect in
            if abs(hud.panel.frame.width - home.width) > 1 {
                placeBar(x: home.minX, y: home.minY, width: home.width)
            }
            settings.set("bar.flash", 1)
            writeStatus("一文")
            let shown = reach { self.hud.sentenceLabel.stringValue == "一文" && self.hud.sentenceLabel.mark.isEmpty }
            try? FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(-300)], ofItemAtPath: statusPath)
            let marked = reach { self.hud.sentenceLabel.mark == "（5 分前）" && self.hud.sentenceLabel.stringValue == "一文" }
            let flow = "【節】 x → y"
            try? (flow + "\n").write(toFile: flowPath, atomically: true, encoding: .utf8)
            let flash = refreshEffects().flash
            let replaced = hud.sentenceLabel.stringValue == flow && hud.sentenceLabel.mark.isEmpty
            try? FileManager.default.removeItem(atPath: flowPath)
            expect.equal(shown, true, "the sentence showed")
            expect.equal(marked, true, "the age mark showed")
            expect.equal(replaced, true, "the flow replaced the old sentence")
            expect.equal(flash != nil, true, "a flash when the sentence gives way to the flow")
            expect.equal(flashMatches(flash, NSColor.labelColor.withAlphaComponent(0.28)), true, "neutral flow flash")
            expect.near(flash?.duration ?? -1, 0.3, within: 0.01, "flow flash duration")
        }

        // Value: protects=a narration's age when dw say replaces it during a refresh;
        //   fails_when=the previous text borrows the new file's date or a complete new line loses to the flow;
        //   seam=the real status reader followed by an atomic replacement; no_claim=CLI write errors
        report.test("W235", "a replacement during refresh keeps the old sentence's age and shows the new sentence on the next refresh") { expect in
            // Arrange
            let read = hud.readStatus
            defer {
                hud.readStatus = read
                try? FileManager.default.removeItem(atPath: flowPath)
            }
            writeStatus("前の説明")
            try? FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(-300)], ofItemAtPath: statusPath)
            try? "検索 → 保存".write(toFile: flowPath, atomically: true, encoding: .utf8)
            hud.readStatus = {
                let snapshot = read()
                self.writeStatus("保存しました")
                return snapshot
            }
            // Act
            hud.refresh()
            let first = hud.sentenceLabel.stringValue
            hud.readStatus = read
            hud.refresh()
            // Assert
            expect.equal(first, "検索 → 保存", "the old text is still five minutes old")
            expect.equal(hud.sentenceLabel.stringValue, "保存しました", "the next refresh sees the complete replacement")
        }
    }
}
