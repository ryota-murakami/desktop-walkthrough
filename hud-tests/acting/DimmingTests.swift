// Acting checks of Dimming (W302 to W310, issue 236): the real HUD, with a list of windows of the check's own in place
// of the window server's, so that a window of the desktop the check runs on changes nothing.
import AppKit

extension ActingCheck {
    /// `rect` as `dw` writes it: from the top-left corner of the display.
    private func written(_ rect: NSRect) -> [Double] {
        let height = NSScreen.main?.frame.height ?? 0
        return [rect.minX, height - rect.maxY, rect.width, rect.height].map { Double($0) }
    }

    /// Open a card as `dw ask --anchor` does; without `target` the card names no place.
    private func dimCard(_ id: String, target: NSRect?) {
        var card: [String: Any] = ["id": id, "text": "この行を読んでください", "ok": "次へ", "no": "", "icon": "📖", "buttons": [], "read": true]
        if let target { card["anchor"] = written(target) }
        try? JSONSerialization.data(withJSONObject: card).write(to: URL(fileURLWithPath: askPath), options: .atomic)
        hud.refresh()
    }

    /// True when a point of the screen is under the dark shape.
    private func isDark(_ point: NSPoint) -> Bool {
        guard let screen = NSScreen.main, let path = hud.dimming.shape.path else { return false }
        return path.contains(CGPoint(x: point.x - screen.frame.minX, y: point.y - screen.frame.minY), using: .evenOdd)
    }

    /// Dimming as the user sees it: shown at full strength, or gone.
    private func dimmingShows() -> Bool {
        hud.refresh()
        finishFade()
        reach(within: 1) { self.hud.dimming.opacity == self.hud.dimming.goal }
        return hud.dimming.panel?.isVisible == true && hud.dimming.opacity == 1
    }

    func phaseDimming() {
        guard let screen = NSScreen.main else { return }
        let dimming = hud.dimming
        let area = hud.usableFrame(of: screen)
        let editor = DimmingWindow(number: 700_001, frame: NSRect(x: area.minX + 40, y: area.minY + 40, width: 600, height: 400))
        let lines = NSRect(x: editor.frame.minX + 60, y: editor.frame.midY, width: 240, height: 40)
        let middle = NSPoint(x: lines.midX, y: lines.midY)
        let beside = NSPoint(x: lines.midX, y: lines.minY - 60)
        let realWindows = dimming.windows, realLanding = dimming.landsOnHUD
        dimming.windows = { [editor] }
        dimming.landsOnHUD = { _ in false }
        Session.stop(false)
        Session.endAct()
        clearNotes()
        try? FileManager.default.removeItem(atPath: askPath)
        hud.refresh()
        defer {
            try? FileManager.default.removeItem(atPath: askPath)
            clearNotes()
            dimming.windows = realWindows
            dimming.landsOnHUD = realLanding
            _ = dimmingShows()
        }

        // Value: protects=issue 236: a card that names its place keeps that place lit and darkens the rest, over every app
        //   and under the card and the bar, and takes no click;
        //   fails_when=the card's anchor is not read, the layer lies over the card, or it swallows clicks;
        //   seam=the shape and the window's own properties; no_claim=the colours on the display (the VM's captures)
        report.test("W302", "a card with a place lights it and darkens the rest, below the card and without taking clicks") { expect in
            // Act
            dimCard("dim-1", target: lines)
            let shows = dimmingShows()
            // Assert
            expect.equal(shows, true, "Dimming")
            expect.equal([isDark(middle), isDark(beside)], [false, true], "dark: the target, 60 pt under it")
            expect.equal(isDark(NSPoint(x: lines.minX - 3, y: lines.midY)), false, "3 pt beside the target")
            expect.equal(isDark(NSPoint(x: lines.minX - 6, y: lines.midY)), true, "6 pt beside the target")
            expect.equal(dimming.panel?.frame, screen.frame, "the whole display")
            expect.equal(dimming.panel?.ignoresMouseEvents, true, "clicks go through")
            let level = dimming.panel?.level.rawValue ?? 0
            expect.isTrue(level < hud.askPanel.level.rawValue && level < hud.panel.level.rawValue && level > hud.notePopup.panel.level.rawValue,
                          found: "level \(level)", expected: "over the Note (\(hud.notePopup.panel.level.rawValue)), under the card and the bar")
        }

        // Value: protects=an explanation without a place darkens nothing;
        //   fails_when=the HUD guesses a target, or keeps the one of the card before; no_claim=none beyond protects
        report.test("W303", "a card without a place, and no Note beside it, darkens nothing") { expect in
            // Act
            dimCard("dim-2", target: nil)
            // Assert
            expect.equal(dimmingShows(), false, "Dimming")
            expect.equal(dimming.panel?.isVisible ?? false, false, "its window on screen")
        }

        // Value: protects=a Note that comes while a card waits is lit, a card opened after it with a place of its own takes
        //   over, and the Note itself stays lit; fails_when=the card that waits keeps the Note's target dark (also one
        //   whose Dimming a click had ended), or the Note is darkened; no_claim=which of two Notes is open (W106)
        report.test("W304", "of a card and a Note the one that came last has its target lit, and the Note stays lit") { expect in
            // Arrange
            let other = NSRect(x: lines.minX, y: lines.minY - 150, width: 100, height: 30)
            dimCard("dim-waits", target: other)
            _ = dimmingShows()
            dimming.hear(.leftMouseDown, at: beside)
            dimming.hear(.leftMouseUp, at: beside)
            keepNote("dim-n", seq: 41, title: "この行の説明", height: 100, anchor: written(lines))
            let open = reach { self.hud.refresh(); return self.hud.notePopup.isOpenAndPlaced }
            // Act and assert
            expect.equal([open, dimmingShows()], [true, true], "the Note open, Dimming")
            let note = hud.notePopup.panel.frame
            expect.equal([isDark(middle), isDark(NSPoint(x: note.midX, y: note.midY))], [false, false], "dark: the lines, the Note")
            dimCard("dim-3", target: other)
            _ = dimmingShows()
            expect.equal([isDark(middle), isDark(NSPoint(x: other.midX, y: other.midY))], [true, false], "dark with the card's own: the Note's lines, the card's")
            try? FileManager.default.removeItem(atPath: askPath)
            _ = dimmingShows()
            expect.equal([isDark(middle), isDark(NSPoint(x: other.midX, y: other.midY))], [false, true], "dark once the card is gone: the Note's lines, the card's")
        }

        // Value: protects=while a Note is replaced by the next one the screen stays dark: no flash between two steps;
        //   fails_when=Dimming waits for the page of the new Note; no_claim=how it looks (the VM's video)
        report.test("W305", "between one Note and the next the screen does not light up") { expect in
            // Arrange
            let shown = dimmingShows()
            // Act: the next Note has arrived, and its page is not drawn yet
            keepNote("dim-n2", seq: 42, title: "次の行の説明", height: 100, anchor: written(lines))
            hud.refresh()
            // Assert
            expect.equal([shown, dimming.goal == 1, dimming.opacity == 1], [true, true, true], "before, wanted now, at full strength now")
            _ = reach { self.hud.refresh(); return self.hud.notePopup.isOpenAndPlaced }
        }

        // Value: protects=the screen does not stay dark for a Note nobody sees, nothing of another window is lit, the HUD's
        //   own surfaces are followed between two refresh ticks, and a covered target is still listened for;
        //   fails_when=a Note whose page says no height keeps the screen dark; a window over a part of the target is lit; a
        //   Note that is dragged leaves its light behind; seam=a page without a height, a window list of the check's own;
        //   no_claim=how it looks while dragged (the VM)
        report.test("W310", "Dimming goes for a Note that never shows, leaves a covering window dark, and follows the Note") { expect in
            // Arrange
            let palette = NSRect(x: lines.maxX - 60, y: lines.minY - 20, width: 200, height: 90)
            // Act and assert
            dimming.windows = { [DimmingWindow(number: 700_003, frame: palette), editor] }
            _ = dimmingShows()
            expect.equal([isDark(middle), isDark(NSPoint(x: lines.maxX - 30, y: lines.midY))], [false, true], "dark: the target, the part under the palette")
            dimming.windows = { [editor] }
            _ = dimmingShows()
            let panel = hud.notePopup.panel, frame = panel.frame
            panel.setFrameOrigin(NSPoint(x: frame.minX + 30, y: frame.minY - 200))
            hud.followSurfacesWithDimming()
            expect.equal(isDark(NSPoint(x: panel.frame.midX, y: panel.frame.minY + 10)), false, "the Note where it was dragged, before the next refresh")
            dimming.panel?.orderOut(nil)
            hud.followSurfacesWithDimming()
            expect.equal(dimming.panel?.isVisible, false, "the layer once it is off this Space: the fast timer brings it to none")
            _ = dimmingShows()
            clearNotes()
            _ = dimmingShows()
            keepNote("dim-blank", seq: 44, title: "高さのないメモ", anchor: written(lines), page: "<!doctype html><title>blank</title>")
            hud.refresh()
            spin(0.3)
            expect.equal([panel.isVisible, dimmingShows()], [false, false], "the Note without a height on screen, Dimming")
            // The same Note comes while a card's target is lit, and the card goes: two seconds of patience, no more
            dimCard("dim-before-blank", target: lines)
            expect.equal(dimmingShows(), true, "the card's target")
            dimming.noteUnseenSince = nil
            try? FileManager.default.removeItem(atPath: askPath)
            hud.refresh()
            clock.now += 1.5
            hud.refresh()
            let patient = dimming.goal
            clock.now += 0.6
            hud.refresh()
            expect.equal([patient, dimming.goal], [1, 0], "wanted 1.5 s and 2.1 s after the card went, with no Note to see")
            // Without a window list nothing is known, and nothing is lit
            dimCard("dim-listless", target: lines)
            _ = dimmingShows()
            dimming.windows = { nil }
            let listless = dimmingShows()
            dimming.windows = { [editor] }
            expect.equal([listless, dimmingShows()], [false, true], "Dimming without a window list, with one again")
            try? FileManager.default.removeItem(atPath: askPath)
            clearNotes()
            keepNote("dim-after", seq: 45, title: "この行の説明", height: 100, anchor: written(lines))
            _ = reach { self.hud.refresh(); return self.hud.notePopup.isOpenAndPlaced }
        }

        // Value: protects=the lit place follows the window, and never lies over something else;
        //   fails_when=the window list is read once; no_claim=the real window server (the VM)
        report.test("W306", "the lit place moves with the window, goes when it is covered and comes back") { expect in
            // Arrange
            let moved = DimmingWindow(number: editor.number, frame: editor.frame.offsetBy(dx: 50, dy: 20))
            // Act and assert
            dimming.windows = { [moved] }
            _ = dimmingShows()
            expect.equal([isDark(NSPoint(x: lines.minX + 2, y: middle.y + 20)), isDark(NSPoint(x: lines.maxX + 40, y: middle.y + 20))], [true, false],
                         "dark after a move of 50, 20: the old left edge, the new right edge")
            dimming.windows = { [DimmingWindow(number: 700_002, frame: editor.frame), editor] }
            expect.equal(dimmingShows(), false, "covered by another window")
            dimming.windows = { [editor] }
            expect.equal(dimmingShows(), true, "in front again")
        }

        // Value: protects=a click or a scroll in an app lights the screen at once and for good;
        //   fails_when=the next refresh darkens it again, or a press on the card's own empty part counts as one (found in the
        //   VM: the window server takes it for a drag and tells the HUD of it as of another app's click);
        //   seam=the monitor's handler, and the real answer to what lies at a point of the card; no_claim=a real click (the VM)
        report.test("W307", "a click in an app lights the screen until the next explanation, and a press on the card does not") { expect in
            // Arrange
            dimCard("dim-pressed", target: lines)
            let card = NSPoint(x: hud.askPanel.frame.midX, y: hud.askPanel.frame.minY + 6)
            _ = dimmingShows()
            // Act and assert
            expect.equal([realLanding(card), realLanding(beside)], [true, false], "on the HUD: the card's lower edge, the editor's lines")
            dimming.landsOnHUD = realLanding
            dimming.hear(.leftMouseDown, at: card)
            dimming.hear(.leftMouseUp, at: card)
            dimming.landsOnHUD = { _ in false }
            expect.equal(dimmingShows(), true, "Dimming after a press on the card")
            dimming.hear(.leftMouseDown, at: beside)
            dimming.hear(.leftMouseUp, at: beside)
            let after = dimmingShows()
            dimCard("dim-4", target: lines)
            expect.equal([after, dimmingShows()], [false, true], "Dimming after the click, with the next card")
        }

        // Value: protects=the screen is lit while the agent works on it, during Stop, with the HUD hidden and the setting
        //   off, and dark again after each; fails_when=one of them is not asked on the tick; no_claim=none beyond protects
        report.test("W308", "Dimming goes while the agent acts, during Stop, with the HUD hidden and with the setting off") { expect in
            // Arrange
            keepNote("dim-n3", seq: 43, title: "この行の説明", height: 100, anchor: written(lines))
            _ = reach { self.hud.refresh(); return self.hud.notePopup.isOpenAndPlaced }
            try? FileManager.default.removeItem(atPath: askPath)
            var found: [String] = []
            func look(_ name: String, _ on: () -> Void, _ off: () -> Void) {
                on()
                let during = dimmingShows()
                off()
                found.append("\(name) \(during) \(dimmingShows())")
            }
            // Act
            look("acting", { Session.busy(true, turnId: "dim"); Session.act(turnId: "dim") }, { Session.endAct(); Session.busy(false) })
            look("stop", { Session.stop(true) }, { Session.stop(false) })
            look("hidden", { hud.toggleHidden() }, { hud.toggleHidden() })
            look("setting", { settings.set("explain.dimming", 0); hud.applySetting("explain.dimming") },
                 { settings.set("explain.dimming", 1); hud.applySetting("explain.dimming") })
            // The user scrolls the code while the setting is off
            settings.set("explain.dimming", 0)
            _ = dimmingShows()
            let listens = dimming.isListening
            dimming.hear(.scrollWheel, at: beside)
            settings.set("explain.dimming", 1)
            expect.equal([listens, dimmingShows()], [true, false], "scrolls heard with the setting off, Dimming once it is on again")
            // Assert
            expect.equal(found, ["acting false true", "stop false true", "hidden false true", "setting false true"], "Dimming during, after")
        }

        // Value: protects=both settings outlive the HUD, and the slider changes the darkness at once;
        //   fails_when=a setting is read once, or not stored; no_claim=the settings card's controls (W tests of the card)
        report.test("W309", "the darkness follows its slider at once, and both settings are kept") { expect in
            // Arrange
            dimCard("dim-depth", target: lines)
            expect.equal(dimmingShows(), true, "Dimming")
            // Act
            settings.set("explain.dimmingDepth", 0.8)
            hud.applySetting("explain.dimmingDepth")
            let alpha = dimming.shape.fillColor?.alpha ?? 0
            settings.set("explain.dimming", 0)
            let kept = SettingsStore(stateDir: stateDir)
            settings.set("explain.dimming", 1)
            // Assert
            expect.near(Double(alpha), 0.8, within: 0.001, "the layer's darkness")
            expect.equal([kept.value("explain.dimmingDepth"), kept.value("explain.dimming")], [0.8, 0], "read again from the file: 80 %, off")
            settings.set("explain.dimmingDepth", 0.55)
            hud.applySetting("explain.dimmingDepth")
        }
    }
}
