// Acting checks of Enter as a press on 次へ (W311 to W319, issue 237): the real HUD, with the system's counts of keys and
// clicks and its answer to a request for a key given by the check. So nobody has to type, and the desktop this runs on
// keeps its Enter. That the system hands the real keys over is tried in the VM.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    /// Open a Dialog and wait until it can be pressed.
    ///
    /// @param reading - `dw wait-user --next` writes such a Dialog; `dw ask` one without it.
    private func enterDialog(_ id: String, reading: Bool = true) -> Bool {
        var dialog: [String: Any] = ["id": id, "text": "このページを読んでください", "ok": "次へ", "no": reading ? "" : "キャンセル", "icon": "📖", "buttons": ["読んでいます"]]
        if reading { dialog["read"] = true }
        try? JSONSerialization.data(withJSONObject: dialog).write(to: URL(fileURLWithPath: dialogPath), options: .atomic)
        return reach(within: 5) { self.hud.dialog.id == id && self.hud.dialog.panel.isVisible && self.hud.dialog.okButton.isEnabled }
    }

    func phaseEnterNext() {
        let enter = hud.enterNext
        let real = (enter.keyCount, enter.secondsSinceKey, enter.isEnterDown, enter.buttonCount, enter.passOn, enter.register)
        var keys: UInt32 = 500, buttons: UInt32 = 40, isDown = false, passed: [Int] = []
        // The keys the HUD has as far as it knows (0 the keyboard's Enter, 1 the keypad's), the one the system refuses, and
        // how often the HUD asked for one
        var held = Set<Int>(), refused: Int?, asked = 0
        enter.keyCount = { keys }
        enter.secondsSinceKey = { 60 }
        enter.isEnterDown = { isDown }
        enter.buttonCount = { buttons }
        enter.passOn = { passed.append($0) }
        enter.register = { key, wanted in
            guard let index = enter.keys.firstIndex(where: { $0 === key }) else { return false }
            if wanted { asked += 1 }
            if wanted, index != refused { held.insert(index) } else { held.remove(index) }
            return held.contains(index)
        }
        Session.stop(false)
        Session.endAct()
        clearNotes()
        try? FileManager.default.removeItem(atPath: dialogPath)
        hud.refresh()
        /// Looks at which the HUD held one Enter and not the other, and those at which it had a real one.
        var apart = 0, taken = 0
        /// What the HUD holds now: the key, and the sign on the button.
        func now() -> [Bool] {
            hud.refresh()
            hud.updateEnterNext()
            if held.count == 1 { apart += 1 }
            if enter.keys.contains(where: \.isEnabled) { taken += 1 }
            return [!held.isEmpty, hud.dialog.okButton.showsKeyHint]
        }
        defer {
            settings.set("ask.enterNext", 0)
            try? FileManager.default.removeItem(atPath: dialogPath)
            _ = now()
            (enter.keyCount, enter.secondsSinceKey, enter.isEnterDown, enter.buttonCount, enter.passOn, enter.register) = real
        }

        // Value: protects=issue 237: as installed the HUD takes no Enter from anybody;
        //   fails_when=the option is on by default or not asked; no_claim=none beyond protects
        report.test("W311", "with the option off a Next dialog takes no Enter") { expect in
            // Act
            let open = enterDialog("enter-off")
            // Assert
            expect.equal(settings.isOn("ask.enterNext"), false, "the option as installed")
            expect.equal([open] + now(), [true, false, false], "the Dialog, the key, ⏎")
            expect.equal(enter.buttonsSeen == nil, true, "nothing asked of the system")
            try? FileManager.default.removeItem(atPath: dialogPath)
        }

        // Value: protects=with the option on Enter answers the Dialog as a click does, shows on the button, and is given back;
        //   fails_when=the key is not registered, ⏎ moves the button or gets into the journal, or the key is kept;
        //   seam=the hot key's own action called by the check; no_claim=a key on the keyboard (the VM)
        report.test("W312", "with the option on Enter answers the Next dialog, and ⏎ on the button changes neither its size nor its name") { expect in
            // Arrange
            settings.set("ask.enterNext", 1)
            let open = enterDialog("enter-on")
            let record = "\(stateDir)/enter-record", journalFile = "\(record)/journal.md"
            try? FileManager.default.createDirectory(atPath: record, withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: journalFile, contents: Data())
            let earlier = try? String(contentsOfFile: recordDirPath, encoding: .utf8)
            try? record.write(toFile: recordDirPath, atomically: true, encoding: .utf8)
            defer {
                if let earlier { try? earlier.write(toFile: recordDirPath, atomically: true, encoding: .utf8) } else { try? FileManager.default.removeItem(atPath: recordDirPath) }
                try? FileManager.default.removeItem(atPath: record)
            }
            func laidOut() -> [CGFloat] { _ = hud.dialog.layout(); return [hud.dialog.okButton.intrinsicContentSize.width, hud.dialog.okButton.frame.minX, hud.dialog.okButton.frame.width] }
            let sign = hud.dialog.okButton.subviews.first { ($0 as? NSTextField)?.stringValue == "⏎" }
            hud.dialog.okButton.showsKeyHint = false
            let bare = laidOut(), hiddenFirst = sign?.isHidden
            // Act
            let waiting = now(), signed = laidOut()
            hud.dialog.okButton.layoutSubtreeIfNeeded()
            let seen = [sign?.isHidden == false, sign.map { hud.dialog.okButton.bounds.contains($0.frame) } ?? false, hud.dialog.okButton.accessibilityHelp() != nil,
                        hud.dialog.okButton.superview.map { root in hud.dialog.okButton.hitTest(root.convert(NSPoint(x: sign?.frame.midX ?? 0, y: sign?.frame.midY ?? 0), from: hud.dialog.okButton)) === hud.dialog.okButton } ?? false]
            keys += 1
            isDown = true
            hud.enterPressed(36)
            let held = now()
            isDown = false
            let after = now()
            // Assert
            expect.equal([open] + waiting, [true, true, true], "the Dialog, the key, ⏎")
            expect.equal(signed, bare, "the button's width, place and drawn width with and without ⏎")
            expect.equal([hiddenFirst == true] + seen, [true, true, true, true, true], "⏎ hidden at first; then to be seen, inside the button, said to VoiceOver, a click on it the button's")
            expect.equal([hud.dialog.okButton.label, hud.dialog.id], ["次へ", ""], "the button's name, the open Dialog after Enter")
            expect.equal([held, after], [[true, false], [false, false]], "the key and ⏎ while Enter is down, once it is let go")
            let journal = (try? String(contentsOfFile: journalFile, encoding: .utf8)) ?? ""
            expect.isTrue(journal.contains("「次へ」") && !journal.contains("⏎"), found: "journal: \(journal)", expected: "「次へ」 without ⏎")
        }

        // Value: protects=whoever types keeps their Enter, and an Enter that came with another key reaches the app;
        //   fails_when=the key is held after another key, or such an Enter answers the Dialog; no_claim=typing into a real app
        report.test("W313", "after another key Enter is the app's, and one that came with it is handed on") { expect in
            // Arrange
            let open = enterDialog("enter-typed")
            let waiting = now()
            // Act
            keys += 2
            hud.enterPressed(76)
            // Assert
            expect.equal([open] + waiting, [true, true, true], "the Dialog, the key, ⏎ before")
            expect.equal(passed, [76], "handed on once, as the keypad's Enter it was")
            expect.equal(hud.dialog.id, "enter-typed", "the Dialog still open")
            expect.equal(now(), [false, false], "the key, ⏎ after")
            expect.equal([enterDialog("enter-next-one")] + now(), [true, true, true], "the next Dialog, the key, ⏎")
        }

        // Value: protects=an approval needs a click; fails_when=any Dialog with 次へ is answered by Enter; no_claim=none beyond protects
        report.test("W314", "a Dialog that is not for reading takes no Enter") { expect in
            expect.equal([enterDialog("enter-ask", reading: false)] + now(), [true, false, false], "the Dialog, the key, ⏎")
        }

        // Value: protects=a click in an app gives Enter to it, also one in its menu over the Dialog; one on the Dialog's text takes
        //   it back; one on a button of the Dialog, on the Explainer or on another surface of the HUD changes nothing: pages
        //   are read with clicks; fails_when=a click is sorted by its place, or an Enter right after a click answers the Dialog;
        //   seam=the handler of the HUD's monitors; no_claim=the window number the system gives a click (the VM);
        //   detail=an Enter right after a click is handed on, and a click whose place never comes ends no later Dialog's
        //   turn
        report.test("W315", "a click in an app or its menu gives Enter to it, one on the Dialog's text takes it back, and one elsewhere on the HUD changes nothing") { expect in
            // Arrange
            let open = enterDialog("enter-click")
            let waiting = now(), another = 999_999
            let text = hud.dialog.label.convert(NSPoint(x: 4, y: hud.dialog.label.bounds.midY), to: nil)
            let extra = hud.dialog.extras.arrangedSubviews[0]
            let button = extra.convert(NSPoint(x: extra.bounds.midX, y: extra.bounds.midY), to: nil)
            /// A click the monitors tell the HUD of, then a look.
            ///
            /// @param window - The number of the window that got it.
            /// @param cameToHUD - False for one of the global monitor.
            func click(_ window: Int, _ point: NSPoint = .zero, cameToHUD: Bool) -> [Bool] {
                buttons += 1
                if let event = NSEvent.mouseEvent(with: .leftMouseDown, location: point, modifierFlags: [], timestamp: 0, windowNumber: window,
                                                  context: nil, eventNumber: 0, clickCount: 1, pressure: 1) {
                    hud.enterNextHearsClick(event, cameToHUD: cameToHUD)
                }
                return now()
            }
            let dialog = hud.dialog.panel.windowNumber
            // Act and assert
            expect.equal([open] + waiting, [true, true, true], "the Dialog, the key, ⏎ before")
            expect.equal(click(hud.explainer.panel.windowNumber, cameToHUD: true), [true, true], "after a click on the Explainer")
            expect.equal(click(dialog, text, cameToHUD: false), [true, true], "after a press on the empty part of the Dialog, which the window server takes for a drag")
            expect.equal(click(another, hud.dialog.panel.convertPoint(toScreen: text), cameToHUD: false), [false, false], "after one in an app's menu over the Dialog")
            expect.equal(click(dialog, text, cameToHUD: false), [false, false], "after a press on the empty part of the Dialog")
            expect.equal(click(dialog, text, cameToHUD: true), [true, true], "after one on the Dialog's text")
            expect.equal(click(another, cameToHUD: false), [false, false], "after a click in an app")
            keys += 5
            expect.equal(click(dialog, button, cameToHUD: true), [false, false], "after one on 読んでいます")
            expect.equal(click(dialog, text, cameToHUD: true), [true, true], "after one on the Dialog's text")
            // A click whose place the HUD has not heard yet, and an Enter
            buttons += 1
            expect.equal(now(), [false, false], "while a click's place is on its way")
            keys += 1
            passed = []
            hud.enterPressed(36)
            expect.equal([passed == [36], hud.dialog.id == "enter-click"], [true, true], "handed on, the Dialog still open")
            expect.equal([enterDialog("enter-after-click")] + now(), [true, true, true], "the next Dialog, the key, ⏎, though that click's place never came")
        }

        // Value: protects=no app loses its Enter to a Dialog nobody can press;
        //   fails_when=the key stays registered during Stop, with the HUD hidden or once the Dialog has gone;
        //   no_claim=the end of the HUD (the system gives the key back)
        report.test("W316", "Enter is given back during Stop, with the HUD hidden and once the Dialog has gone") { expect in
            // Arrange
            let open = enterDialog("enter-gone")
            let waiting = now()
            // Act and assert
            expect.equal([open] + waiting, [true, true, true], "the Dialog, the key, ⏎")
            hud.toggleHidden()
            expect.equal(now(), [false, false], "the HUD hidden")
            hud.toggleHidden()
            expect.equal(now(), [true, true], "shown again")
            try? FileManager.default.removeItem(atPath: dialogPath)
            expect.equal(now()[0], false, "the Dialog gone")
            expect.equal([enterDialog("enter-stop")] + now(), [true, true, true], "another Dialog, the key, ⏎")
            Session.stop(true)
            expect.equal(now()[0], false, "during Stop")
            Session.stop(false)
            hud.refresh()
        }

        // Value: protects=an answer that could not be written is sent with the next Enter, as with the next click;
        //   fails_when=the Dialog stays without its Enter, or the Enter that failed tries again while it is down;
        //   seam=an inbox that cannot be written; no_claim=a full disk
        report.test("W317", "a Dialog whose answer could not be written is answered by the next Enter, not by the same one") { expect in
            // Arrange
            let open = enterDialog("enter-unsent")
            let waiting = now()
            try? FileManager.default.setAttributes([.posixPermissions: 0o444], ofItemAtPath: inboxPath)
            defer { try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath) }
            // Act
            keys += 1
            isDown = true
            hud.enterPressed(36)
            let unsent = [hud.dialog.id == "enter-unsent", hud.pendingInput?.notSent == true]
            let stillDown = now()
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inboxPath)
            hud.enterPressed(36)
            let afterRepeat = hud.dialog.id
            isDown = false
            let letGo = now()
            keys += 1
            hud.enterPressed(36)
            // Assert
            expect.equal([open] + waiting, [true, true, true], "the Dialog, the key, ⏎")
            expect.equal(unsent, [true, true], "the Dialog still open, the bar's word that the answer did not go")
            expect.equal(stillDown, [true, false], "the key and ⏎ while that Enter is down")
            expect.equal(afterRepeat, "enter-unsent", "the open Dialog after a repeat of it")
            expect.equal(letGo, [true, true], "the key and ⏎ once it is let go")
            expect.equal(hud.dialog.id, "", "the open Dialog after the next Enter")
            _ = now()
        }

        // Value: protects=the recorder of the settings card hears Enter, and no card is answered by it;
        //   fails_when=the HUD keeps the key while a shortcut is recorded; no_claim=a real key (the VM)
        report.test("W318", "while a shortcut is recorded Enter is the recorder's, and the Dialog's again when nothing was pressed") { expect in
            // Arrange
            let open = enterDialog("enter-recorder")
            hud.toggleSettings()
            defer { hud.settingsCard.dismiss() }
            let recorder = views(ShortcutRecorder.self, in: hud.settingsCard.list?.row("hud.toggleKey")).first
            let waiting = now()
            // Act
            _ = recorder?.accessibilityPerformPress()
            let recording = [recorder?.isRecording == true] + now()
            keys += 1
            passed = []
            hud.enterPressed(36)
            let pressed = [passed == [36], hud.dialog.id == "enter-recorder"]
            keys -= 1
            _ = recorder?.accessibilityPerformPress()
            let ended = [recorder?.isRecording == false] + now()
            // Assert
            expect.equal([open] + waiting, [true, true, true], "the Dialog, the key, ⏎ with the settings open")
            expect.equal(recording, [true, false, false], "recording, the key, ⏎")
            expect.equal(pressed, [true, true], "an Enter that came before the key was given back: handed on, the Dialog still open")
            expect.equal(ended, [true, true, true], "no longer recording, the key, ⏎")
        }

        // Value: protects=⏎ is true for both Enter keys, and this check takes neither from the desktop it runs on;
        //   fails_when=one key is kept without the other, the HUD never asks again, or a hot key is really registered;
        //   seam=the system's answer; no_claim=when macOS refuses a key
        report.test("W319", "when the system refuses the keypad's Enter the HUD takes neither, and asks again five seconds later") { expect in
            // Arrange: the keys of the Dialog before are given back first
            try? FileManager.default.removeItem(atPath: dialogPath)
            let givenBack = now()
            refused = 1
            // Act
            let open = enterDialog("enter-refused")
            let none = now()
            let before = asked
            clock.now += 4.9
            let early = now(), askedEarly = asked - before
            refused = nil
            clock.now += 0.2
            let later = now()
            // Assert
            expect.equal(givenBack, [false, false], "a key and ⏎ before the Dialog")
            expect.equal([open] + none, [true, false, false], "the Dialog, a key, ⏎")
            expect.equal([early, later], [[false, false], [true, true]], "the key and ⏎ 4.9 s and 5.1 s later")
            expect.equal(askedEarly, 0, "requests within the five seconds")
            expect.equal([apart, taken], [0, 0], "looks in W311 to W319 with one Enter and not the other, and with a real one taken from this desktop")
        }
    }
}
