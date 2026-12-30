// Acting checks of Dimming (W302 to W310, issue 236) and of a Next dialog for a page (W330 to W334, issue 243; W326 with a stacked page, issue 239): the real HUD, with a list of windows of the check's own in place
// of the window server's, so that a window of the desktop the check runs on changes nothing.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    /// `rect` as `dw` writes it: from the top-left corner of the display.
    private func written(_ rect: NSRect) -> [Double] {
        let height = NSScreen.main?.frame.height ?? 0
        return [rect.minX, height - rect.maxY, rect.width, rect.height].map { Double($0) }
    }

    /// Open a Dialog as `dw ask --anchor` does; without `target` the Dialog names no place.
    private func dimDialog(_ id: String, target: NSRect?) {
        var dialog: [String: Any] = ["id": id, "text": "この行を読んでください", "ok": "次へ", "no": "", "icon": "📖", "buttons": [], "read": true]
        if let target { dialog["anchor"] = written(target) }
        try? JSONSerialization.data(withJSONObject: dialog).write(to: URL(fileURLWithPath: dialogPath), options: .atomic)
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
        try? FileManager.default.removeItem(atPath: dialogPath)
        hud.refresh()
        defer {
            try? FileManager.default.removeItem(atPath: dialogPath)
            clearNotes()
            dimming.windows = realWindows
            dimming.landsOnHUD = realLanding
            _ = dimmingShows()
        }

        // Value: protects=issue 236: a Dialog that names its place keeps that place lit and darkens the rest, over every app
        //   and under the Dialog and the bar, and takes no click;
        //   fails_when=the Dialog's anchor is not read, the layer lies over the Dialog, or it swallows clicks;
        //   seam=the shape and the window's own properties; no_claim=the colours on the display (the VM's captures);
        //   detail=a Dialog with `anchor` lights it with 4 pt around it and darkens the rest of the display
        report.test("W302", "a Dialog with a place lights it and darkens the rest, below the Dialog and without taking clicks") { expect in
            // Act
            dimDialog("dim-1", target: lines)
            let shows = dimmingShows()
            // Assert
            expect.equal(shows, true, "Dimming")
            expect.equal([isDark(middle), isDark(beside)], [false, true], "dark: the target, 60 pt under it")
            expect.equal(isDark(NSPoint(x: lines.minX - 3, y: lines.midY)), false, "3 pt beside the target")
            expect.equal(isDark(NSPoint(x: lines.minX - 6, y: lines.midY)), true, "6 pt beside the target")
            expect.equal(dimming.panel?.frame, screen.frame, "the whole display")
            expect.equal(dimming.panel?.ignoresMouseEvents, true, "clicks go through")
            let level = dimming.panel?.level.rawValue ?? 0
            expect.isTrue(level < hud.dialog.panel.level.rawValue && level < hud.panel.level.rawValue && level > hud.notePanel.panel.level.rawValue,
                          found: "level \(level)", expected: "over the Note (\(hud.notePanel.panel.level.rawValue)), under the Dialog and the bar")
        }

        // Value: protects=an explanation without a place darkens nothing;
        //   fails_when=the HUD guesses a target, or keeps the one of the Dialog before; no_claim=none beyond protects
        report.test("W303", "a Dialog without a place, and no Note beside it, darkens nothing") { expect in
            // Act
            dimDialog("dim-2", target: nil)
            // Assert
            expect.equal(dimmingShows(), false, "Dimming")
            expect.equal(dimming.panel?.isVisible ?? false, false, "its window on screen")
        }

        // Value: protects=a Note that comes while a Dialog waits is lit, a Dialog opened after it with a place of its own takes
        //   over, and the Note itself stays lit; fails_when=the Dialog that waits keeps the Note's target dark (also one
        //   whose Dimming a click had ended), or the Note is darkened; no_claim=which of two Notes is open (W106)
        report.test("W304", "of a Dialog and a Note the one that came last has its target lit, and the Note stays lit") { expect in
            // Arrange
            let other = NSRect(x: lines.minX, y: lines.minY - 150, width: 100, height: 30)
            dimDialog("dim-waits", target: other)
            _ = dimmingShows()
            dimming.hear(.leftMouseDown, at: beside)
            dimming.hear(.leftMouseUp, at: beside)
            keepNote("dim-n", seq: 41, title: "この行の説明", height: 100, anchor: written(lines))
            let open = reach { self.hud.refresh(); return self.hud.notePanel.isOpenAndPlaced }
            // Act and assert
            expect.equal([open, dimmingShows()], [true, true], "the Note open, Dimming")
            let note = hud.notePanel.panel.frame
            expect.equal([isDark(middle), isDark(NSPoint(x: note.midX, y: note.midY))], [false, false], "dark: the lines, the Note")
            dimDialog("dim-3", target: other)
            _ = dimmingShows()
            expect.equal([isDark(middle), isDark(NSPoint(x: other.midX, y: other.midY))], [true, false], "dark with the Dialog's own: the Note's lines, the Dialog's")
            try? FileManager.default.removeItem(atPath: dialogPath)
            _ = dimmingShows()
            expect.equal([isDark(middle), isDark(NSPoint(x: other.midX, y: other.midY))], [false, true], "dark once the Dialog is gone: the Note's lines, the Dialog's")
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
            _ = reach { self.hud.refresh(); return self.hud.notePanel.isOpenAndPlaced }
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
            let panel = hud.notePanel.panel, frame = panel.frame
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
            // The same Note comes while a Dialog's target is lit, and the Dialog goes: two seconds of patience, no more
            dimDialog("dim-before-blank", target: lines)
            expect.equal(dimmingShows(), true, "the Dialog's target")
            dimming.noteUnseenSince = nil
            try? FileManager.default.removeItem(atPath: dialogPath)
            hud.refresh()
            clock.now += 1.5
            hud.refresh()
            let patient = dimming.goal
            clock.now += 0.6
            hud.refresh()
            expect.equal([patient, dimming.goal], [1, 0], "wanted 1.5 s and 2.1 s after the Dialog went, with no Note to see")
            // Without a window list nothing is known, and nothing is lit
            dimDialog("dim-listless", target: lines)
            _ = dimmingShows()
            dimming.windows = { nil }
            let listless = dimmingShows()
            dimming.windows = { [editor] }
            expect.equal([listless, dimmingShows()], [false, true], "Dimming without a window list, with one again")
            try? FileManager.default.removeItem(atPath: dialogPath)
            clearNotes()
            keepNote("dim-after", seq: 45, title: "この行の説明", height: 100, anchor: written(lines))
            _ = reach { self.hud.refresh(); return self.hud.notePanel.isOpenAndPlaced }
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
        //   fails_when=the next refresh darkens it again, or a press on the Dialog's own empty part counts as one (found in the
        //   VM: the window server takes it for a drag and tells the HUD of it as of another app's click);
        //   seam=the monitor's handler, and the real answer to what lies at a point of the Dialog; no_claim=a real click (the VM)
        report.test("W307", "a click in an app lights the screen until the next explanation, and a press on the Dialog does not") { expect in
            // Arrange
            dimDialog("dim-pressed", target: lines)
            let dialog = NSPoint(x: hud.dialog.panel.frame.midX, y: hud.dialog.panel.frame.minY + 6)
            _ = dimmingShows()
            // Act and assert
            expect.equal([realLanding(dialog), realLanding(beside)], [true, false], "on the HUD: the Dialog's lower edge, the editor's lines")
            dimming.landsOnHUD = realLanding
            dimming.hear(.leftMouseDown, at: dialog)
            dimming.hear(.leftMouseUp, at: dialog)
            dimming.landsOnHUD = { _ in false }
            expect.equal(dimmingShows(), true, "Dimming after a press on the Dialog")
            dimming.hear(.leftMouseDown, at: beside)
            dimming.hear(.leftMouseUp, at: beside)
            let after = dimmingShows()
            dimDialog("dim-4", target: lines)
            expect.equal([after, dimmingShows()], [false, true], "Dimming after the click, with the next Dialog")
        }

        // Value: protects=the screen is lit while the agent works on it, during Stop, with the HUD hidden and the setting
        //   off, and dark again after each; fails_when=one of them is not asked on the tick; no_claim=none beyond protects
        report.test("W308", "Dimming goes while the agent acts, during Stop, with the HUD hidden and with the setting off") { expect in
            // Arrange
            keepNote("dim-n3", seq: 43, title: "この行の説明", height: 100, anchor: written(lines))
            _ = reach { self.hud.refresh(); return self.hud.notePanel.isOpenAndPlaced }
            try? FileManager.default.removeItem(atPath: dialogPath)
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
        //   fails_when=a setting is read once, or not stored; no_claim=the settings card's controls (W tests of the card);
        //   detail=the darkness follows `explain.dimmingDepth` at once, and both settings are in `settings.json`
        report.test("W309", "the darkness follows its slider at once, and both settings are kept") { expect in
            // Arrange
            dimDialog("dim-depth", target: lines)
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

    /// Add page `n` as `dw explain` does. A new number comes in front; the page is there with the next refresh.
    func explainPage(_ n: Int) {
        try? FileManager.default.createDirectory(atPath: "\(explainDir)/pages", withIntermediateDirectories: true)
        let pages = (1...n).map { "{\"n\":\($0),\"title\":\"ページ \($0)\",\"step\":\"\",\"file\":\"pages/00\($0).html\"}" }
        for m in 1...n {
            try? "<!doctype html><meta charset=\"utf-8\"><body style=\"color:#fff\">ページ \(m)</body>".write(toFile: "\(explainDir)/pages/00\(m).html", atomically: true, encoding: .utf8)
        }
        try? "{\"current\":\(n),\"pages\":[\(pages.joined(separator: ","))]}".write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
    }

    /// Open a Dialog as `dw wait-user --next` writes it for the page the agent showed last.
    private func pageDialog(_ id: String) {
        let dialog: [String: Any] = ["id": id, "text": "ページを読んでください", "ok": "次へ", "no": "", "icon": "📖", "buttons": [], "read": true, "page": true]
        try? JSONSerialization.data(withJSONObject: dialog).write(to: URL(fileURLWithPath: dialogPath), options: .atomic)
        hud.refresh()
    }

    func phasePageDialogs() {
        guard let screen = NSScreen.main else { return }
        let dimming = hud.dimming, explainer = hud.explainer, panel = hud.explainer.panel
        let area = hud.usableFrame(of: screen)
        let editor = DimmingWindow(number: 700_011, frame: NSRect(x: area.minX + 10, y: area.minY + 10, width: 300, height: 300))
        let inEditor = NSPoint(x: editor.frame.midX, y: editor.frame.midY)
        let real = (dimming.windows, dimming.landsOnHUD, hud.secondsSinceInput, explainer.overlappingWindows, panel.frame)
        let realFrontApp = dimming.frontApp
        var front: pid_t = 70_001
        dimming.frontApp = { front }
        dimming.windows = { [DimmingWindow(number: panel.windowNumber, frame: panel.frame, isExplainer: true), editor] }
        dimming.landsOnHUD = { _ in false }
        hud.secondsSinceInput = { 60 }
        // An app's window over the Explainer: the check's own, as another app's is not the check's to open
        let cover = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        cover.isReleasedWhenClosed = false
        cover.collectionBehavior = stageCollectionBehavior
        cover.orderFrontRegardless()
        let coverNumber = cover.windowNumber
        explainer.overlappingWindows = { mine, above in
            let options: CGWindowListOption = above == nil ? [.optionOnScreenOnly] : [.optionOnScreenAboveWindow]
            let list = CGWindowListCopyWindowInfo(options, above ?? kCGNullWindowID) as? [[String: Any]] ?? []
            return list.contains { ($0[kCGWindowNumber as String] as? NSNumber)?.intValue == coverNumber } ? [coverNumber] : []
        }
        Session.stop(false)
        Session.endAct()
        clearNotes()
        try? FileManager.default.removeItem(atPath: dialogPath)
        // No Answer of the checks before is on its way or unread
        try? FileManager.default.removeItem(atPath: inboxPath)
        try? FileManager.default.removeItem(atPath: mirrorLivePath)
        try? "page-dialogs".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
        settings.set("explain.visible", 1)
        panel.setFrame(NSRect(x: area.maxX - 520, y: area.minY + 40, width: 500, height: 420), display: true)
        cover.setFrame(panel.frame.insetBy(dx: -10, dy: -10), display: true)
        cover.orderOut(nil)
        // Page 1 counts as new only after an index without pages
        try? "{\"current\":0,\"pages\":[]}".write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
        hud.refresh()
        explainPage(1)
        hud.refresh()
        defer {
            try? FileManager.default.removeItem(atPath: dialogPath)
            cover.close()
            (dimming.windows, dimming.landsOnHUD, hud.secondsSinceInput, explainer.overlappingWindows, _) = real
            dimming.frontApp = realFrontApp
            try? "{\"current\":0,\"pages\":[]}".write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
            explainer.place(real.4)
            _ = dimmingShows()
        }
        /// The Explainer comes to lie over the check's window: the window server tells a moment later.
        func pageComes() -> Bool { reach(within: 1) { panel.isVisible && !explainer.isCovered } }
        /// The user brings the app they watch over the Explainer.
        func coverPage() { cover.orderFrontRegardless(); _ = reach { explainer.isCovered } }

        // Value: protects=issue 243: a Dialog for the page keeps the Explainer lit with nothing passed by the agent, the light
        //   follows the panel between two refresh ticks, and the switch of issue 236 rules it at once;
        //   fails_when="page" is not read, the light keeps the panel's old frame, a page is dark with the switch off, or the
        //   switch waits for the next Dialog; seam=the shape of the layer; no_claim=the colours on the display (the VM's captures)
        report.test("W330", "a Next dialog for a page lights the Explainer and darkens the rest, as the switch of Dimming says") { expect in
            // Act
            pageDialog("page-1")
            let shows = dimmingShows()
            // Assert
            let frame = panel.frame
            expect.equal(shows, true, "Dimming")
            expect.equal([isDark(NSPoint(x: frame.midX, y: frame.midY)), isDark(NSPoint(x: frame.minX - 2, y: frame.midY)), isDark(inEditor)],
                         [false, true, true], "dark: the page, 2 pt beside the panel, the editor")
            expect.equal(isDark(NSPoint(x: frame.minX + 1, y: frame.minY + 1)), true, "dark: the corner outside the panel's rounding")
            panel.setFrame(NSRect(x: frame.minX - 60, y: frame.minY + 20, width: 440, height: 380), display: true)
            hud.followSurfacesWithDimming()
            expect.equal([isDark(NSPoint(x: panel.frame.minX + 5, y: panel.frame.midY)), isDark(NSPoint(x: frame.maxX - 5, y: frame.midY))], [false, true],
                         "dark after a move and a resize, before the next refresh: the new left edge, the old right edge")
            // The Mirror over the page's upper part
            let mirrorFrame = hud.mirror.frame, wasShown = settings.isOn("mirror.visible")
            settings.set("mirror.visible", 1)
            hud.mirror.setFrame(NSRect(x: panel.frame.minX - 50, y: panel.frame.midY + 40, width: 400, height: 260), display: true)
            _ = dimmingShows()
            expect.equal([hud.mirror.isVisible, isDark(NSPoint(x: panel.frame.minX + 50, y: panel.frame.midY + 60)), isDark(NSPoint(x: panel.frame.minX + 50, y: panel.frame.midY))],
                         [true, true, false], "the Mirror on screen, dark: where it lies over the page, the page under it")
            // 常に手前: both stand at one level, and the one clicked last is in front
            settings.set("explain.floating", 1)
            hud.applySetting("explain.floating")
            let overlap = NSPoint(x: panel.frame.minX + 50, y: panel.frame.midY + 60)
            hud.mirror.orderFrontRegardless()
            _ = dimmingShows()
            let mirrorInFront = isDark(overlap)
            panel.orderFrontRegardless()
            _ = dimmingShows()
            expect.equal([mirrorInFront, isDark(overlap)], [true, false], "dark where both lie, with 常に手前: the Mirror in front, the page in front")
            settings.set("explain.floating", 0)
            hud.applySetting("explain.floating")
            dimming.hear(in: hud.mirror)
            _ = dimmingShows()
            // Beside the page, and over it
            let inMirror = [NSPoint(x: panel.frame.minX - 40, y: panel.frame.midY + 60), NSPoint(x: panel.frame.minX + 50, y: panel.frame.midY + 60)]
            let inUse = inMirror.map { isDark($0) }
            pageDialog("page-1-next")
            _ = dimmingShows()
            expect.equal([hud.answers.preparing.isEmpty, hud.answers.unread.isEmpty] + inUse + inMirror.map { isDark($0) }, [true, true, false, false, true, true],
                         "no Answer due; dark: the Mirror after a click in it, and with the next Dialog")
            hud.mirror.setFrame(mirrorFrame, display: true)
            settings.set("mirror.visible", wasShown ? 1 : 0)
            // The switch during the Dialog, and a Dialog that comes with it off
            settings.set("explain.dimming", 0)
            hud.applySetting("explain.dimming")
            let goal = dimming.goal
            finishFade()
            expect.equal([goal, dimming.goal], [0, 0], "wanted right after the switch went off, and later")
            let sliderWhileOff = slider("explain.dimmingDepth")?.isEnabled
            pageDialog("page-1-off")
            expect.equal(dimmingShows(), false, "Dimming for a Dialog that comes with the switch off")
            settings.set("explain.dimming", 1)
            hud.applySetting("explain.dimming")
            expect.equal(dimming.goal, 1, "wanted right after the switch went on, with no refresh between")
            expect.equal([sliderWhileOff, slider("explain.dimmingDepth")?.isEnabled], [false, true], "the slider of Dimming の強さ: with the switch off, on again")
            settings.set("explain.dimmingDepth", 0.8)
            hud.applySetting("explain.dimmingDepth")
            expect.near(Double(dimming.shape.fillColor?.alpha ?? 0), 0.8, within: 0.001, "the layer's darkness")
            settings.set("explain.dimmingDepth", 0.55)
            hud.applySetting("explain.dimmingDepth")
        }

        // Value: protects=a user who reads the page clicks and scrolls in it without lighting the screen, and one who turns to
        //   an app gets the light, also with ⌘Tab; fails_when=a click in the page sends the Dialog behind it and takes Dimming
        //   along, the switch to an app leaves its window dark, or a question written in the Mirror lights the screen when the
        //   keyboard goes back; seam=the monitors' handler, the panel's own click, the app in front named by the check;
        //   no_claim=real clicks and keys (the VM)
        report.test("W331", "a click in the lit page keeps the screen dark, and turning to an app lights it") { expect in
            // Arrange
            let inPage = NSPoint(x: panel.frame.midX, y: panel.frame.maxY - 8)
            let place = hud.dialog.panel.frame
            pageDialog("page-2")
            hud.dialog.panel.setFrameOrigin(NSPoint(x: panel.frame.minX - 40, y: panel.frame.minY + 60))
            _ = dimmingShows()
            // Act and assert
            panel.onMouseDown?()
            dimming.hear(in: panel)
            for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp, .scrollWheel] { dimming.hear(type, at: inPage) }
            let shows = dimmingShows()
            expect.equal([hud.dialog.isTucked, shows], [true, true], "the Dialog behind the page, Dimming after a click and a scroll in it")
            expect.equal(isDark(NSPoint(x: panel.frame.minX - 20, y: hud.dialog.panel.frame.midY)), false, "dark: the part of the Dialog that shows beside the page")
            dimming.hear(.leftMouseDown, at: inEditor)
            dimming.hear(.leftMouseUp, at: inEditor)
            let clicked = dimmingShows()
            pageDialog("page-3")
            let next = dimmingShows()
            hud.refresh()
            front = getpid()
            hud.refresh()
            front = 70_001
            let back = dimmingShows()
            front = 70_002
            hud.refresh()
            expect.equal([clicked, next, back, dimmingShows()], [false, true, true, false],
                         "Dimming after a click in the editor, with the next Dialog, after a question in the Mirror, after ⌘Tab")
            front = 70_001
            // A Dialog the user keeps at the edge of the screen: a strip of it shows while they read
            hud.dialog.panel.setFrameOrigin(place.origin)
            try? "\(screen.frame.maxX - 20),\(area.minY + 10)".write(toFile: dialogPositionPath, atomically: true, encoding: .utf8)
            hud.dialog.placedOrigin = nil
            pageDialog("page-parked")
            hud.refresh()
            expect.equal([hud.dialog.isParked, hud.dialogInSight, dimmingShows()], [true, false, true], "parked, shown in full, Dimming")
            hud.resetDialogPosition()
        }

        // Value: protects=the owner's problem in issue 243: the Dialog came up alone over what the user watches, with its page
        //   behind; and what the user does goes first: typing, a page they closed, an app they bring back;
        //   fails_when=the page stays behind, comes with Dimming off no more, comes over text being typed, comes again for the
        //   same Dialog, opens a closed panel, goes behind the app a question was asked from, or activates the HUD;
        //   seam=a window of the check's own as the app's; no_claim=another app's window and the text in it (the VM);
        //   detail=neither that nor the dark comes while the user types, but between two pages nothing waits, and 次へ
        //   before the dark came brings none after it; not before the page's Space has been back for 1.5 s, not a
        //   second time for the same Dialog, though it stays over the app that gets the keyboard back after a question,
        //   and never a page the user closed
        report.test("W332", "a Next dialog for a page brings the Explainer in front once, when the user's hands rest") { expect in
            // Arrange
            var idle = 0.3
            hud.secondsSinceInput = { idle }
            let inFront = NSWorkspace.shared.frontmostApplication?.processIdentifier
            try? FileManager.default.removeItem(atPath: dialogPath)
            hud.refresh()
            clock.now += 2
            _ = dimmingShows()
            pageDialog("page-quick")
            hud.answerDialog("ok")
            expect.equal(dimmingShows(), false, "次へ within two seconds of a key, before the page was lit: dark after it")
            pageDialog("page-beside")
            let darkWhileTyping = dimmingShows()
            idle = 2.5
            expect.equal([darkWhileTyping, dimmingShows()], [false, true], "a page in sight beside the app: dark while the user types there, 2.5 s after")
            idle = 0.3
            pageDialog("page-beside-2")
            expect.equal(dimmingShows(), true, "the next Dialog while the page is lit waits for nothing")
            coverPage()
            // Act and assert
            pageDialog("page-4")
            hud.refresh()
            let typing = pageComes()
            idle = 2.5
            hud.refresh()
            expect.equal([typing, pageComes()], [false, true], "in front while the user types, 2.5 s after the last key")
            expect.equal([NSApp.isActive, NSWorkspace.shared.frontmostApplication?.processIdentifier == inFront], [false, true], "the HUD active, the same app in front")
            coverPage()
            hud.refresh()
            expect.equal(pageComes(), false, "covered again during the same Dialog")
            pageDialog("page-5")
            expect.equal(pageComes(), true, "the next Dialog for the same page")
            // The keyboard goes back to the app a question was asked from, and brings that app's window forward
            hud.mirrorPreviousApp = NSWorkspace.shared.frontmostApplication
            hud.returnMirrorFocus()
            cover.orderFrontRegardless()
            let held = pageComes()
            _ = reach(within: 2) { panel.level == .normal }
            expect.equal([held, pageComes(), panel.level == .normal], [true, true, true],
                         "the page over the app that got the keyboard back, still there once it is an ordinary window again, ordinary")
            // The user came back to the page's Space 1 s ago
            coverPage()
            hud.pageAwayAt = clock.now
            clock.now += 1
            pageDialog("page-back")
            let early = pageComes()
            clock.now += 0.6
            hud.refresh()
            expect.equal([early, pageComes()], [false, true], "in front 1 s and 1.6 s after the Space came back")
            settings.set("explain.dimming", 0)
            coverPage()
            pageDialog("page-6")
            expect.equal([pageComes(), dimmingShows()], [true, false], "with the switch of Dimming off: in front, dark")
            settings.set("explain.dimming", 1)
            settings.set("explain.visible", 0)
            hud.refresh()
            pageDialog("page-7")
            expect.equal([panel.isVisible, dimmingShows()], [false, false], "a page the user closed: on screen, dark")
            settings.set("explain.visible", 1)
            hud.refresh()
            expect.equal(dimmingShows(), true, "opened again: dark")
            hud.secondsSinceInput = { 60 }
        }

        // Value: protects=dw learns when the agent has turned to an app since the page came, so that a Dialog about the app
        //   does not bring the page over it; fails_when=--back, --hide or a demonstration leaves no file, a new page or --show
        //   leaves it there, or what the user does with the panel takes it away; no_claim=what dw does with it (packages/dw);
        //   detail=the Explainer button and a click in the page leave it
        report.test("W333", "explain/aside says that the agent turned to an app, until the page is shown again") { expect in
            // Arrange
            try? FileManager.default.removeItem(atPath: dialogPath)
            var found: [String] = []
            func ask(_ request: String) { try? request.write(toFile: explainVisibilityRequestPath, atomically: true, encoding: .utf8); hud.refresh() }
            func note(_ name: String) { found.append("\(name) \(exists(explainAsidePath))") }
            // Act
            hud.refresh(); note("page")
            ask("back"); note("--back")
            // The page of dw explain <file> --back is listed one refresh after the request
            explainPage(2); hud.refresh(); note("its page")
            ask("show"); note("--show")
            ask("hide"); note("--hide")
            hud.toggleExplainer(); hud.refresh(); panel.onMouseDown?(); note("the user opens and clicks it")
            ask("show"); note("--show again")
            Session.busy(true, turnId: "aside"); Session.act(turnId: "aside"); hud.refresh(); note("demonstration")
            explainPage(3); hud.refresh(); note("a page during it")
            Session.endAct(); Session.busy(false); hud.refresh(); note("after it")
            // Assert
            expect.equal(found, ["page false", "--back true", "its page true", "--show false", "--hide true", "the user opens and clicks it true",
                                 "--show again false", "demonstration true",
                                 "a page during it false", "after it false"], "explain/aside")
        }

        // Value: protects=no flash between two pages: 次へ, the next page and its Dialog are one dark stretch;
        //   fails_when=the light goes with the Dialog that was answered, or the page that came waits for its Dialog;
        //   seam=the opacity on the check's clock; no_claim=the display's frames (the VM's video);
        //   detail=with no page to come it lights up after 1.5 s, and after Stop it stays lit
        report.test("W334", "from 次へ to the Dialog for the next page the screen stays dark") { expect in
            // Arrange
            pageDialog("page-8")
            let shown = dimmingShows()
            var seen: [Double] = []
            func look() { hud.refresh(); spin(0.07); seen.append(dimming.goal * dimming.opacity) }
            // Act
            hud.answerDialog("ok"); look()
            clock.now += 1; look()
            explainPage(4); look()
            clock.now += 40; look()
            pageDialog("page-9"); look()
            // Assert
            expect.equal([shown] + seen.map { $0 == 1 }, [true, true, true, true, true, true], "dark: the Dialog, 次へ, 1 s later, page 4, 40 s later, its Dialog")
            hud.answerDialog("ok"); look()
            explainPage(4); look()
            clock.now += 40; look()
            expect.equal(seen.suffix(3).map { $0 == 1 }, [true, true, true], "dark: 次へ, page 4 rewritten in place, 40 s later")
            Session.stop(true); hud.refresh(); Session.stop(false)
            expect.equal(dimmingShows(), false, "Dimming after a Stop that was taken back, with no Dialog")
            pageDialog("page-10")
            _ = dimmingShows()
            hud.answerDialog("ok"); hud.refresh()
            clock.now += 1.6
            expect.equal(dimmingShows(), false, "次へ with no page to come: Dimming 1.6 s later")
        }

        // Value: protects=issues 239 and 243 together: a page that explains a selection lies over the lit page in the same light,
        //   and the light stays when it is closed; a reader who turned to an app is not put in the dark by it;
        //   fails_when=the screen lights up as the stacked page comes or goes, the page stays behind an app, the page under it
        //   is another one after closing, or the dark comes over the app in use; no_claim=the display's frames (the VM's film)
        report.test("W326", "a page stacked over the lit one stays in the light, and closing it leaves the page under it lit") { expect in
            /// List page `n` over page 5, as `dw explain --over 5` does.
            func stack(_ n: Int) {
                let own = (1...5).map { "{\"n\":\($0),\"title\":\"ページ \($0)\",\"file\":\"pages/00\($0).html\"}" }
                let over = (6...n).map { "{\"n\":\($0),\"title\":\"選んだ所\",\"over\":5,\"file\":\"pages/00\($0).html\"}" }
                try? "<!doctype html><meta charset=\"utf-8\"><body>選んだ所</body>".write(toFile: "\(explainDir)/pages/00\(n).html", atomically: true, encoding: .utf8)
                try? "{\"current\":\(n),\"pages\":[\((own + over).joined(separator: ","))]}".write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
            }
            var seen: [Bool] = []
            /// The screen is dark and the panel, where any page of it lies, is not.
            func look() {
                hud.refresh(); spin(0.07)
                let isLit = !isDark(NSPoint(x: panel.frame.midX, y: panel.frame.midY))
                seen.append(dimming.goal * dimming.opacity == 1 && isLit && isDark(inEditor))
            }
            // Arrange
            explainPage(5)
            pageDialog("page-11")
            let shown = dimmingShows()
            // Act and assert
            dimming.hear(in: panel); look()
            stack(6); look()
            expect.equal([explainer.shown, explainer.basePage], [6, 5], "page 6 over page 5")
            clock.now += 40; look()
            dimming.hear(in: panel)
            views(IconButton.self, in: panel.contentView).first { $0.accessibilityLabel() == "重ねたページを閉じる" }?.performClick(nil); look()
            expect.equal([explainer.shown, explainer.basePage], [5, 5], "page 6 closed")
            clock.now += 40; look()
            expect.equal([shown] + seen, [true, true, true, true, true, true], "lit: the Dialog, a click in the page, page 6, 40 s later, page 6 closed, 40 s later")
            // The reader turns to an app that lies over the page while the next one is written
            dimming.hear(.leftMouseDown, at: inEditor)
            dimming.hear(.leftMouseUp, at: inEditor)
            coverPage()
            let turned = dimmingShows()
            stack(7); hud.refresh()
            expect.equal([turned, pageComes(), dimmingShows()], [false, true, false], "after a click in the editor: Dimming, page 7 in front, Dimming with it")
            // 次へ while a stacked page is open: the walkthrough's next page takes its place in the dark
            pageDialog("page-12")
            _ = dimmingShows()
            seen = []
            hud.answerDialog("ok"); look()
            explainPage(8); look()
            clock.now += 40; look()
            expect.equal(seen + [explainer.shown == 8, explainer.basePage == 8], [true, true, true, true, true], "lit: 次へ, page 8, 40 s later; page 8 alone")
        }
    }
}
