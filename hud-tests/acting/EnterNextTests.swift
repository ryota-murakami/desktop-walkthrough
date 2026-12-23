// Acting checks of Enter as a press on 次へ (W311 to W316, issue 237): the real HUD and its real hot keys, with the
// system's counts of keys and clicks answered by the check, so that nobody has to type.
import AppKit

extension ActingCheck {
    /// Open a card and wait until it can be pressed.
    ///
    /// @param reading - `dw wait-user --read` writes such a card; `dw ask` one without it.
    private func enterCard(_ id: String, reading: Bool = true) -> Bool {
        var card: [String: Any] = ["id": id, "text": "このページを読んでください", "ok": "次へ", "no": reading ? "" : "キャンセル", "icon": "📖", "buttons": ["読んでいます"]]
        if reading { card["read"] = true }
        try? JSONSerialization.data(withJSONObject: card).write(to: URL(fileURLWithPath: askPath), options: .atomic)
        return reach(within: 5) { self.hud.askID == id && self.hud.askPanel.isVisible && self.hud.askOK.isEnabled }
    }

    func phaseEnterNext() {
        let enter = hud.enterNext
        let real = (enter.keyCount, enter.secondsSinceKey, enter.isEnterDown, enter.buttonCount, enter.passOn, hud.dimming.landsOnHUD)
        var keys: UInt32 = 500, buttons: UInt32 = 40, isDown = false, passed: [Int] = []
        enter.keyCount = { keys }
        enter.secondsSinceKey = { 60 }
        enter.isEnterDown = { isDown }
        enter.buttonCount = { buttons }
        enter.passOn = { passed.append($0) }
        Session.stop(false)
        Session.endAct()
        clearNotes()
        try? FileManager.default.removeItem(atPath: askPath)
        hud.refresh()
        /// Looks at which the HUD held one Enter and not the other.
        var apart = 0
        /// What the HUD holds now: the key, and the sign on the button.
        func now() -> [Bool] {
            hud.refresh()
            hud.updateEnterNext()
            if enter.keys[0].isEnabled != enter.keys[1].isEnabled { apart += 1 }
            return [enter.hasKey, hud.askOK.showsKeyHint]
        }
        defer {
            settings.set("ask.enterNext", 0)
            try? FileManager.default.removeItem(atPath: askPath)
            (enter.keyCount, enter.secondsSinceKey, enter.isEnterDown, enter.buttonCount, enter.passOn, hud.dimming.landsOnHUD) = real
            _ = now()
        }

        // Value: protects=issue 237: as installed the HUD takes no Enter from anybody;
        //   fails_when=the option is on by default or not asked; no_claim=none beyond protects
        report.test("W311", "with the option off a reading card takes no Enter") { expect in
            // Act
            let open = enterCard("enter-off")
            // Assert
            expect.equal(settings.isOn("ask.enterNext"), false, "the option as installed")
            expect.equal([open] + now(), [true, false, false], "the card, the key, ⏎")
            expect.equal(enter.buttonsSeen == nil, true, "nothing asked of the system")
            try? FileManager.default.removeItem(atPath: askPath)
        }

        // Value: protects=with the option on Enter answers the card as a click does, shows on the button, and is given back;
        //   fails_when=the key is not registered, ⏎ moves the button or gets into the journal, or the key is kept;
        //   seam=the hot key's own action called by the check; no_claim=a key on the keyboard (the VM)
        report.test("W312", "with the option on Enter answers the reading card, and ⏎ on the button changes neither its size nor its name") { expect in
            // Arrange
            settings.set("ask.enterNext", 1)
            let open = enterCard("enter-on")
            let record = "\(stateDir)/enter-record", journalFile = "\(record)/journal.md"
            try? FileManager.default.createDirectory(atPath: record, withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: journalFile, contents: Data())
            let earlier = try? String(contentsOfFile: recordDirPath, encoding: .utf8)
            try? record.write(toFile: recordDirPath, atomically: true, encoding: .utf8)
            defer {
                if let earlier { try? earlier.write(toFile: recordDirPath, atomically: true, encoding: .utf8) } else { try? FileManager.default.removeItem(atPath: recordDirPath) }
                try? FileManager.default.removeItem(atPath: record)
            }
            func laidOut() -> [CGFloat] { _ = hud.layoutAsk(); return [hud.askOK.intrinsicContentSize.width, hud.askOK.frame.minX, hud.askOK.frame.width] }
            let sign = hud.askOK.subviews.first { ($0 as? NSTextField)?.stringValue == "⏎" }
            hud.askOK.showsKeyHint = false
            let bare = laidOut(), hiddenFirst = sign?.isHidden
            // Act
            let waiting = now(), signed = laidOut()
            hud.askOK.layoutSubtreeIfNeeded()
            let seen = [sign?.isHidden == false, sign.map { hud.askOK.bounds.contains($0.frame) } ?? false, hud.askOK.accessibilityHelp() != nil,
                        hud.askOK.superview.map { root in hud.askOK.hitTest(root.convert(NSPoint(x: sign?.frame.midX ?? 0, y: sign?.frame.midY ?? 0), from: hud.askOK)) === hud.askOK } ?? false]
            keys += 1
            isDown = true
            hud.enterPressed(36)
            let held = now()
            isDown = false
            let after = now()
            // Assert
            expect.equal([open] + waiting, [true, true, true], "the card, the key, ⏎")
            expect.equal(signed, bare, "the button's width, place and drawn width with and without ⏎")
            expect.equal([hiddenFirst == true] + seen, [true, true, true, true, true], "⏎ hidden at first; then to be seen, inside the button, said to VoiceOver, a click on it the button's")
            expect.equal([hud.askOK.label, hud.askID], ["次へ", ""], "the button's name, the open card after Enter")
            expect.equal([held, after], [[true, false], [false, false]], "the key and ⏎ while Enter is down, once it is let go")
            let journal = (try? String(contentsOfFile: journalFile, encoding: .utf8)) ?? ""
            expect.isTrue(journal.contains("「次へ」") && !journal.contains("⏎"), found: "journal: \(journal)", expected: "「次へ」 without ⏎")
        }

        // Value: protects=whoever types keeps their Enter, and an Enter that came with another key reaches the app;
        //   fails_when=the key is held after another key, or such an Enter answers the card; no_claim=typing into a real app
        report.test("W313", "after another key Enter is the app's, and one that came with it is handed on") { expect in
            // Arrange
            let open = enterCard("enter-typed")
            let waiting = now()
            // Act
            keys += 2
            hud.enterPressed(76)
            // Assert
            expect.equal([open] + waiting, [true, true, true], "the card, the key, ⏎ before")
            expect.equal(passed, [76], "handed on once, as the keypad's Enter it was")
            expect.equal(hud.askID, "enter-typed", "the card still open")
            expect.equal(now(), [false, false], "the key, ⏎ after")
            expect.equal([enterCard("enter-next-one")] + now(), [true, true, true], "the next card, the key, ⏎")
        }

        // Value: protects=an approval needs a click; fails_when=any card with 次へ is answered by Enter; no_claim=none beyond protects
        report.test("W314", "a card that is not for reading takes no Enter") { expect in
            expect.equal([enterCard("enter-ask", reading: false)] + now(), [true, false, false], "the card, the key, ⏎")
        }

        // Value: protects=a click in an app gives Enter to it, one on the card's text takes it back, and one on a button of
        //   the card, on the Explainer or on another surface of the HUD changes nothing: pages are read with clicks;
        //   fails_when=a click is sorted by another window, or an Enter right after a click answers the card;
        //   seam=the handler of the HUD's monitors; no_claim=the real pointer (the VM)
        report.test("W315", "a click in an app gives Enter to it, one on the card's text takes it back, and one elsewhere on the HUD changes nothing") { expect in
            // Arrange
            let open = enterCard("enter-click")
            hud.dimming.landsOnHUD = { _ in false }
            let waiting = now(), afar = NSPoint(x: -5000, y: -5000)
            func place(_ view: NSView, _ x: CGFloat) -> NSPoint { hud.askPanel.convertPoint(toScreen: view.convert(NSPoint(x: x, y: view.bounds.midY), to: nil)) }
            /// A click the monitors tell the HUD of, then a look.
            func click(_ point: NSPoint, _ window: NSWindow?) -> [Bool] {
                buttons += 1
                hud.enterNextHearsClick(at: point, in: window)
                return now()
            }
            // Act and assert
            expect.equal([open] + waiting, [true, true, true], "the card, the key, ⏎ before")
            expect.equal(click(afar, hud.explainer.panel), [true, true], "after a click on the Explainer")
            if hud.explainer.isInSight {
                expect.equal(click(NSPoint(x: hud.explainer.panel.frame.midX, y: hud.explainer.panel.frame.midY), nil), [true, true], "after a press on the empty part of the page")
            }
            // Without a window: a press on the empty part of a card, which the window server takes for a drag
            hud.dimming.landsOnHUD = real.5
            expect.equal(click(place(hud.askLabel, 4), nil), [true, true], "after a press on the empty part of the card")
            hud.dimming.landsOnHUD = { _ in false }
            expect.equal(click(afar, nil), [false, false], "after a click in an app")
            keys += 5
            let extra = hud.askExtras.arrangedSubviews[0]
            expect.equal(click(place(extra, extra.bounds.midX), hud.askPanel), [false, false], "after one on 読んでいます")
            hud.dimming.landsOnHUD = real.5
            expect.equal(click(place(hud.askLabel, 4), nil), [false, false], "after one at the card's place that went to no window of the HUD: an app's menu over it")
            hud.dimming.landsOnHUD = { _ in false }
            expect.equal(click(place(hud.askLabel, 4), hud.askPanel), [true, true], "after one on the card's text")
            // A click whose place the HUD has not heard yet, and an Enter
            buttons += 1
            expect.equal(now(), [false, false], "while a click's place is on its way")
            keys += 1
            passed = []
            hud.enterPressed(36)
            expect.equal([passed == [36], hud.askID == "enter-click"], [true, true], "handed on, the card still open")
            expect.equal([enterCard("enter-after-click")] + now(), [true, true, true], "the next card, the key, ⏎, though that click's place never came")
        }

        // Value: protects=no app loses its Enter to a card nobody can press;
        //   fails_when=the key stays registered during Stop, with the HUD hidden or once the card has gone;
        //   no_claim=the end of the HUD (the system gives the key back)
        report.test("W316", "Enter is given back during Stop, with the HUD hidden and once the card has gone") { expect in
            // Arrange
            let open = enterCard("enter-gone")
            let waiting = now()
            // Act and assert
            expect.equal([open] + waiting, [true, true, true], "the card, the key, ⏎")
            hud.toggleHidden()
            expect.equal(now(), [false, false], "the HUD hidden")
            hud.toggleHidden()
            expect.equal(now(), [true, true], "shown again")
            try? FileManager.default.removeItem(atPath: askPath)
            expect.equal(now()[0], false, "the card gone")
            expect.equal([enterCard("enter-stop")] + now(), [true, true, true], "another card, the key, ⏎")
            Session.stop(true)
            expect.equal(now()[0], false, "during Stop")
            expect.equal(apart, 0, "looks in W311 to W316 at which the keyboard's Enter and the keypad's were not taken or given back together")
            Session.stop(false)
            hud.refresh()
        }
    }
}
