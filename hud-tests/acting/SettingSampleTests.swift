// Acting checks of the samples the settings card's sliders show (W352 to W357, issues 246 and 247): the border while its
// width or its light is chosen, on the real HUD with the check's clock. The flash's own cases (W350, W351) stand with the
// Status bar's sentence in StatusLine.swift.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    /// The slider of a setting in the settings card.
    func slider(_ id: String) -> NSSlider? { views(NSSlider.self, in: hud.settingsCard.list?.row(id)).first }

    /// Move a slider of the settings card and send its action, as AppKit does for a press, a drag or a key.
    func moveSlider(_ id: String, to value: Double) {
        guard let slider = slider(id) else { return }
        slider.doubleValue = value
        slider.sendAction(slider.action, to: slider.target)
    }

    /// Whether anything on the Status bar says that the agent has the Mac.
    private var barSaysActing: Bool {
        !hud.actingLabel.isHidden || !hud.compactActingMark.isHidden || !hud.stopButton.isHidden
    }

    /// The HUD's windows on the screen, front to back, as the window server has them.
    private func windowsFrontToBack() -> [Int] {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
        return list.compactMap { ($0[kCGWindowNumber as String] as? NSNumber)?.intValue }
    }

    func phaseBorderSample() {
        Session.stop(false)
        Session.endAct()
        Session.busy(false)
        reach { self.hud.lastActivity == .waiting && !self.barSaysActing }
        finishFade()
        defer {
            holdButton(false)
            Session.stop(false)
            Session.endAct()
            Session.busy(false)
            for (id, value) in [("border.width", 2.0), ("border.glowStrength", 1), ("border.performing", 1)] { settings.set(id, value) }
            hud.borderSample = .none
            hud.updatePerformingBorder()
            finishFade()
        }

        // Value: protects=issue 246: while the user chooses the border's width or its light they see it, for as long as they
        //   hold the slider and 2 s after, and nothing on the bar says that the agent has the Mac;
        //   fails_when=the border does not come, goes under a pointer that rests on the slider, stays for good, or the plate,
        //   停止 or VoiceOver come with it;
        //   seam=the slider's own action with the primary button held through NSEvent.pressedMouseButtons, and the check's
        //   clock, and a child process for a prepared step; no_claim=a real drag (the VM);
        //   detail=moving `枠の線の太さ` or `光の強さ` shows the border while the slider is held, however long, and 2 s after,
        //   with no acting label, no 停止 and no word to VoiceOver
        report.test("W352", "moving a slider of the border shows the border until 2 seconds after it is let go, with no acting label and no 停止") { expect in
            for (id, value) in [("border.width", 4.0), ("border.glowStrength", 3.0)] {
                // Arrange
                let before = bordersOnScreen, spokenBefore = spoken.count
                // Act: the slider moves with the button down, and rests there for five seconds
                holdButton(true)
                moveSlider(id, to: value)
                finishFade()
                let shown = (bordersOnScreen, hud.borderOpacity)
                clock.now += 5
                spin(0.3)
                let held = (bordersOnScreen, hud.borderOpacity)
                let acting = barSaysActing
                // Act: let go, then 1.9 s and 2.1 s later
                holdButton(false)
                spin(0.1)
                clock.now += 1.9
                spin(0.1)
                let lingers = hud.borderTarget
                clock.now += 0.2
                reach(within: 1) { self.hud.borderTarget == 0 }
                let ended = hud.borderTarget
                finishFade()
                // Assert
                expect.equal(settings.value(id), value, "\(id) stored")
                expect.equal([before, shown.0, held.0, bordersOnScreen], [0, 1, 1, 0], "\(id): border windows at rest, moved, held for 5 s, after")
                expect.equal([shown.1, held.1], [1, 1], "\(id): the border's opacity when moved and held for 5 s")
                expect.equal([lingers, ended], [1, 0], "\(id): border wanted 1.9 s and 2.1 s after the slider was let go")
                expect.equal(acting, false, "\(id): the acting label, the compact mark or 停止 beside the sample")
                expect.equal(hud.lastActivity, .waiting, "\(id): the session's state")
                expect.equal(Array(spoken[spokenBefore...]), [], "\(id): lines spoken")
            }
            // Pressed again and moved by less than a step within the two seconds: the setting stays, and so does the sample
            moveSlider("border.glowStrength", to: 4)
            clock.now += 1
            holdButton(true)
            moveSlider("border.glowStrength", to: 4.1)
            clock.now += 3
            spin(0.2)
            expect.equal([settings.value("border.glowStrength"), hud.borderTarget], [4, 1], "the setting, and border wanted 3 s into the second press")
            holdButton(false)
            spin(0.1)
            clock.now += 2.1
            reach(within: 1) { self.hud.borderTarget == 0 }
            finishFade()
            // A key moves the slider without the button
            moveSlider("border.width", to: 2)
            let byKey = hud.borderTarget
            clock.now += 2.1
            reach(within: 1) { self.hud.borderTarget == 0 }
            expect.equal([byKey, hud.borderTarget], [1, 0], "border wanted after a key moved the slider, 2.1 s later")
            finishFade()
            // A step begun with 次へ runs: 停止 is on the bar, and the border beside it would be a demonstration's
            let step = Process()
            step.executableURL = URL(fileURLWithPath: "/bin/sleep")
            step.arguments = ["30"]
            defer {
                if step.isRunning { step.terminate() }
                try? FileManager.default.removeItem(atPath: "\(bridgeDir)/acting")
                reach { self.hud.stopButton.isHidden }
            }
            try? step.run()
            try? "\(step.processIdentifier)\n".write(toFile: "\(bridgeDir)/acting", atomically: true, encoding: .utf8)
            let stops = reach { !self.hud.stopButton.isHidden }
            moveSlider("border.glowStrength", to: 2)
            expect.equal([stops, hud.borderTarget == 0], [true, true], "停止 on the bar for a prepared step, no border wanted when a slider moves")
        }

        // Value: protects=who has the Mac is never in doubt: a demonstration that begins under a sample keeps the border
        //   without a blink, and its end takes the border away at once, also when a slider moved a moment before;
        //   fails_when=the border fades between the two, or a sample goes on after the agent gave the Mac back;
        //   seam=the demonstration's files as dw act writes them; no_claim=dw act itself (the VM)
        report.test("W353", "a demonstration that begins during the sample keeps the border without a blink, and its end takes the border away") { expect in
            // Arrange
            moveSlider("border.glowStrength", to: 2.5)
            finishFade()
            // Act: the agent takes the Mac as the sample's two seconds end, between two refreshes, and the slider moves once more
            var least = hud.borderOpacity
            Session.busy(true, turnId: "sample")
            Session.act(turnId: "sample")
            for _ in 0..<5 {
                clock.now += 0.3
                hud.stepBorderFade()
                least = min(least, hud.borderOpacity)
            }
            let took = reach {
                least = min(least, self.hud.borderOpacity)
                return self.hud.lastActivity == .performing && !self.hud.stopButton.isHidden
            }
            moveSlider("border.glowStrength", to: 2)
            clock.now += 3
            spin(0.2)
            let whileActing = (hud.borderTarget, hud.borderSample)
            moveSlider("border.glowStrength", to: 3)
            Session.endAct()
            Session.busy(false)
            let gaveBack = reach { self.hud.lastActivity != .performing && self.hud.borderTarget == 0 }
            // Assert
            expect.equal([took, gaveBack], [true, true], "the agent took the Mac, the border went with its end")
            expect.equal([least, whileActing.0], [1, 1], "the least opacity while it began, border wanted 3 s on")
            expect.equal(whileActing.1, .none, "a sample beside the demonstration")
            finishFade()
        }

        // Value: protects=after Stop, with the HUD hidden and with the border switched off no blue border shows, whatever a
        //   slider does, and a slider that can change nothing cannot be moved;
        //   fails_when=a sample outlives one of the three or begins during it, or a slider stays usable with its switch off;
        //   no_claim=how a disabled slider looks (the VM's pictures)
        report.test("W354", "Stop, hiding the HUD and the border's switch end the sample and let none begin, and the switch turns its two sliders off") { expect in
            func look(_ name: String, _ on: () -> Void, _ off: () -> Void) {
                moveSlider("border.width", to: 3)
                finishFade()
                let before = hud.borderOpacity
                on()
                let ended = reach { self.hud.borderTarget == 0 }
                moveSlider("border.width", to: 4)
                let during = hud.borderTarget
                off()
                spin(0.4)
                finishFade()
                expect.equal([before, during, hud.borderTarget], [1, 0, 0], "\(name): the border's opacity before, border wanted for a move during it, after")
                expect.equal(ended, true, "\(name): the sample ended")
                expect.equal(bordersOnScreen, 0, "\(name): border windows on screen once it ended")
                settings.set("border.width", 2)
                clock.now += 3
                spin(0.1)
                finishFade()
            }
            look("Stop", { Session.stop(true) }, { Session.stop(false); reach { self.hud.lastActivity == .waiting } })
            look("hidden", { hud.toggleHidden() }, { hud.toggleHidden() })
            let sliders = ["border.width", "border.glowStrength"]
            look("switched off", {
                settings.set("border.performing", 0)
                expect.equal(sliders.map { slider($0)?.isEnabled }, [false, false], "the sliders with the switch off")
                expect.isTrue(sliders.allSatisfy { (slider($0)?.alphaValue ?? 1) < 0.5 }, found: "\(sliders.map { slider($0)?.alphaValue ?? -1 })",
                              expected: "both paler than half with the switch off")
            }, { settings.set("border.performing", 1) })
            expect.equal(sliders.map { slider($0)?.isEnabled }, [true, !reduceTransparency], "the width's and the light's slider with the switch on")
        }

        // Value: protects=a strong light covers what is under it only, never the settings card, the bar or 停止, and the
        //   image is stretched where it is clear, so the middle of the screen keeps its colours;
        //   fails_when=the border is ordered in front again, or the layer keeps the stretching of another strength's image;
        //   seam=the window server's own order, the layer's image; no_claim=the colours on the display (the VM's pictures)
        report.test("W355", "the strongest border lies behind the settings card and the Status bar, and leaves the middle of the screen clear") { expect in
            // Arrange
            hud.toggleSettings()
            defer { hud.settingsCard.dismiss() }
            guard let card = hud.settingsCard.list?.window else { expect.isTrue(false, found: "no card", expected: "the settings card"); return }
            // Act: a border already on the screen gets the strongest light
            moveSlider("border.glowStrength", to: 2)
            finishFade()
            spin(0.2)
            expect.equal(bordersOnScreen, 1, "border windows on screen before the strongest light")
            moveSlider("border.glowStrength", to: 5)
            let layerAnimations = hud.performingBorder?.contentView?.layer?.animationKeys() ?? []
            spin(0.2)
            // Assert
            let order = windowsFrontToBack()
            let places = [hud.panel, card, hud.performingBorder].map { window in window.flatMap { order.firstIndex(of: $0.windowNumber) } ?? -1 }
            expect.isTrue(places.allSatisfy { $0 >= 0 } && places[2] > places[0] && places[2] > places[1],
                          found: "places from the front: the bar \(places[0]), the card \(places[1]), the border \(places[2])", expected: "the border behind both")
            let scale = max(1, Int((NSScreen.main?.backingScaleFactor ?? 1).rounded(.up)))
            let side = reduceTransparency ? 129 : 277, middle = side / 2 * scale
            let image = borderImage(), centre = hud.performingBorder?.contentView?.layer?.contentsCenter ?? .zero
            expect.equal(layerAnimations, [], "what the layer animates on its way from 2 to 5 (an image under another's stretching)")
            expect.equal(image?.width ?? 0, side * scale, "pixels of the image's side")
            for (name, start, length) in [("across", centre.minX, centre.width), ("down", centre.minY, centre.height)] {
                expect.near(Double(start) * Double(side), Double(side / 2), within: 1e-6, "points of the image before what is stretched, \(name)")
                expect.near(Double(length) * Double(side), 1, within: 1e-6, "points of the image that are stretched, \(name)")
            }
            expect.equal(Int(image?.pixel(middle, middle).alpha ?? 255), 0, "opacity of the stretched point")
            let light = Int(image?.pixel(middle, 32 * scale).alpha ?? 0)
            expect.isTrue(reduceTransparency ? light == 0 : light > 90, found: "opacity 32 pt in: \(light)", expected: "over 90, or 0 with Reduce transparency")
            clock.now += 3
            spin(0.1)
            finishFade()
        }

        // Value: protects=a real drag shows the border under the pointer: AppKit holds the run loop in its event tracking
        //   mode while a slider is held, where the HUD's other timers stand still. The flash's last value is shown then too;
        //   fails_when=the border fades in, or the value the pointer rests on flashes, only once the slider is let go;
        //   seam=the run loop in that mode, as NSSlider runs it; no_claim=the pointer (the VM's drag)
        report.test("W356", "the border fades in, and the value the pointer rests on flashes, while the slider is still held") { expect in
            // Arrange
            holdButton(true)
            moveSlider("border.width", to: 3)
            let start = hud.borderOpacity
            // Act: only what runs in the event tracking mode runs
            let deadline = Date().addingTimeInterval(2)
            while hud.borderOpacity < 1, Date() < deadline {
                clock.now += 0.02
                RunLoop.current.run(mode: .eventTracking, before: Date().addingTimeInterval(0.04))
            }
            // Assert
            expect.equal([start, hud.borderOpacity], [0, 1], "opacity when the slider moved, while it is held")
            // Act: two values of the flash's slider, a tenth of a second apart, and then a rest
            clock.now += 1
            settings.set("bar.flashStrength", 2)
            clock.now += 0.1
            settings.set("bar.flashStrength", 3)
            hud.box.layer?.removeAnimation(forKey: "flash")
            clock.now += 0.5
            let end = Date().addingTimeInterval(2)
            while hud.box.layer?.animation(forKey: "flash") == nil, Date() < end {
                RunLoop.current.run(mode: .eventTracking, before: Date().addingTimeInterval(0.04))
            }
            expect.equal(hud.box.layer?.animation(forKey: "flash") != nil, true, "a flash for the value the pointer rests on")
            settings.set("bar.flashStrength", 1)
            holdButton(false)
            spin(0.1)
            clock.now += 3
            spin(0.1)
            finishFade()
        }

        // Value: protects=both strengths outlive the HUD, and a settings.json edited by hand gives no value outside the
        //   sliders; fails_when=a setting is not stored or not clamped when it is read; no_claim=none beyond protects
        report.test("W357", "both strengths are kept, and a file edited by hand reads as the nearest end of the slider") { expect in
            settings.set("border.glowStrength", 3.5)
            settings.set("bar.flashStrength", 2.2)
            let kept = SettingsStore(stateDir: stateDir)
            settings.set("border.glowStrength", 1)
            settings.set("bar.flashStrength", 1)
            let folder = "\(scratch)/strengths"
            try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
            func read(_ json: String) -> [Double] {
                try? json.write(toFile: "\(folder)/settings.json", atomically: true, encoding: .utf8)
                let store = SettingsStore(stateDir: folder)
                return [store.value("border.glowStrength"), store.value("bar.flashStrength")]
            }
            expect.equal([kept.value("border.glowStrength"), kept.value("bar.flashStrength")], [3.5, 2.2], "read again from the file")
            expect.equal(read("{\"border.glowStrength\": 99, \"bar.flashStrength\": 99}"), [5, 3], "99 in the file")
            expect.equal(read("{\"border.glowStrength\": 0, \"bar.flashStrength\": -4}"), [1, 1], "0 and -4 in the file")
            expect.equal(read("{}"), [1, 1], "nothing in the file")
        }
    }
}
