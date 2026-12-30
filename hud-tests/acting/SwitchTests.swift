// Acting checks of the two switches of the surfaces with text to read (issue 354): `note.on`, the banner (a Note), and
// `explain.on`, the Explainer (W505 to W508, W516, W517), and of the user's yes to the banner for one walkthrough (W511 to
// W514). The real HUD: a switch moves as the Settings card moves it, and the panels are read in the same turn of the run
// loop, before any tick of the HUD.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    func phaseSwitches() {
        let banner = hud.notePanel.panel, explainer = hud.explainer
        Session.stop(false)
        Session.endAct()
        clearNotes()
        try? FileManager.default.removeItem(atPath: dialogPath)
        try? "{\"current\":0,\"pages\":[]}".write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
        hud.refresh()
        settings.set("explain.visible", 1)
        defer {
            settings.set("note.on", 1)
            settings.set("explain.on", 1)
            settings.set("explain.visible", 0)
            clearNotes()
            try? FileManager.default.removeItem(atPath: dialogPath)
            try? "{\"current\":0,\"pages\":[]}".write(toFile: explainIndexPath, atomically: true, encoding: .utf8)
            hud.refresh()
        }

        // Value: protects=issue 354: a banner on the screen goes the moment its switch is off, nothing brings one while it is
        //   off, and the same one is back with the switch;
        //   fails_when=the panel waits for the next tick, a banner that arrives comes up, or the switch loses the open one;
        //   seam=kept/<id>.json as dw note --keep writes it;
        //   no_claim=dw's own refusal (packages/dw/src/session/surfaces.spec.ts)
        report.test("W505", "a banner goes at once with its switch, none comes while it is off, and it is back with it") { expect in
            // Arrange
            keepNote("s1", seq: 1, title: "合計")
            let shown = reach(within: 10) { banner.isVisible }
            // Act
            settings.set("note.on", 0)
            let afterOff = banner.isVisible
            keepNote("s2", seq: 2, title: "送料")
            spin(0.6)
            let whileOff = banner.isVisible
            settings.set("note.on", 1)
            let back = reach(within: 10) { banner.isVisible && self.hud.notePanel.openID == "s2" }
            // Assert
            expect.equal([shown, afterOff, whileOff, back], [true, false, false, true], "on the screen: shown, switched off, one arrived, switched on")
            expect.equal(hud.notePanel.rows.map(\.id), ["s1", "s2"], "the banners there are")
            clearNotes()
        }

        // Value: protects=issue 354: the Explainer goes the moment its switch is off, takes its button off the bar, and stays
        //   away when a page comes, which used to switch it on again;
        //   fails_when=a new page writes the switch or opens the panel, the button stays, or the page is not there afterwards;
        //   seam=explain/index.json as dw explain writes it
        report.test("W506", "the Explainer goes at once with its switch, a new page does not bring it back, and it returns with that page") { expect in
            // Arrange
            explainPage(1)
            hud.refresh()
            let shown = explainer.panel.isVisible
            let bookShown = !hud.explainerButton.isHidden
            // Act
            settings.set("explain.on", 0)
            let afterOff = explainer.panel.isVisible
            hud.panel.contentView?.layoutSubtreeIfNeeded()
            let slot = hud.explainerButton.frame.width
            explainPage(2)
            hud.refresh()
            let whileOff = explainer.panel.isVisible
            let isStillOff = !SettingsStore(stateDir: stateDir).isOn("explain.on")
            settings.set("explain.on", 1)
            // Assert
            expect.equal([shown, afterOff, whileOff, explainer.panel.isVisible], [true, false, false, true],
                         "on the screen: shown, switched off, a page arrived, switched on")
            expect.equal([bookShown, slot == 0, !hud.explainerButton.isHidden], [true, true, true], "the Explainer button: there, no room, there again")
            expect.equal(isStillOff, true, "the switch in the file after a page came")
            expect.equal(explainer.shown, 2, "the page in the panel")
        }

        // Value: protects=issue 354: a panel the reader had closed is not opened by the switch;
        //   fails_when=ON means open
        report.test("W507", "an Explainer the reader had closed stays closed when it is switched off and on") { expect in
            // Arrange
            settings.set("explain.visible", 0)
            // Act
            settings.set("explain.on", 0)
            settings.set("explain.on", 1)
            // Assert
            expect.equal(explainer.panel.isVisible, false, "on the screen")
            expect.equal(hud.explainerButton.isHidden, false, "the Explainer button hidden")
        }

        // Value: protects=issue 354: the user finds both switches at the top of their section, and no second one for the
        //   Explainer that would undo the first;
        //   fails_when=a row is missing or 解説を表示 is back
        report.test("W508", "the Settings card has the Explainer's and the banner's switch first under 説明, and no other one for the panel") { expect in
            // Arrange
            hud.toggleSettings()
            reach { self.hud.settingsCard.isOpen }
            defer { hud.settingsCard.dismiss() }
            let list = hud.settingsCard.list
            // Act
            let headings = list?.arrangedSubviews.compactMap { ($0 as? NSTextField)?.stringValue } ?? []
            let rows = list?.arrangedSubviews.compactMap { $0 as? SettingRow }.map(\.setting) ?? []
            let section = rows.filter { $0.section == "explain" }
            // Assert
            expect.isTrue(headings.contains("説明") && headings.contains("ダイアログ"), found: "\(headings)", expected: "説明 and ダイアログ")
            expect.equal(section.prefix(2).map(\.title), ["Explainer", "説明バナー"], "the first two rows")
            expect.equal(section.prefix(2).map(\.defaultValue), [1, 0], "as installed")
            expect.equal(rows.contains { $0.id == "explain.visible" }, false, "a row 解説を表示")
        }

        /// Put the question of `dw ask --banner` on the HUD.
        func openBannerQuestion(_ id: String) {
            try? #"{"id":"\#(id)","text":"コードの横に説明バナーも出しますか","ok":"出す","no":"出さない","icon":"❓","buttons":[],"grants":"note.on"}"#
                .write(toFile: dialogPath, atomically: true, encoding: .utf8)
            hud.refresh()
            spin(NSEvent.doubleClickInterval + 0.1)
        }
        func pressYes(_ id: String) {
            openBannerQuestion(id)
            hud.dialogOKTapped()
        }
        func beginWalkthrough(_ name: String) {
            try? FileManager.default.createDirectory(atPath: bridgeDir, withIntermediateDirectories: true)
            try? "\(name)\n".write(toFile: walkthroughPath, atomically: true, encoding: .utf8)
        }

        // Value: protects=issue 354: 出す to `dw ask --banner` switches the banner on for this walkthrough alone, and the user's own
        //   press on the switch stays
        //   fails_when=the yes outlives the walkthrough (also when its file could not be removed), comes after the answer (the
        //   agent's next command reads it off), or takes back a switch the user moved since
        //   seam=ask.json as dw writes it, banner-granted and watch.gen changed as a start and an end do; no_claim=dw's side
        report.test("W511", "出す switches the banner on until the walkthrough ends, and a press on the switch itself lasts") { expect in
            // Arrange
            settings.set("note.on", 0)
            beginWalkthrough("w511-a")
            defer {
                settings.set("note.on", 1)
                for path in [bannerGrantPath, walkthroughPath] { try? FileManager.default.removeItem(atPath: path) }
            }
            // Act: a yes, and the end of its walkthrough
            pressYes("w511-1")
            let onDisk = SettingsStore(stateDir: stateDir)
            let granted = [settings.isOn("note.on"), onDisk.isOn("note.on"), onDisk.isOn("note.granted")]
            hud.refresh()
            let during = settings.isOn("note.on")
            try? FileManager.default.removeItem(atPath: bannerGrantPath)
            hud.refresh()
            let ended = [settings.isOn("note.on"), SettingsStore(stateDir: stateDir).isOn("note.on")]
            // Act: a yes, then another walkthrough beside the file that stayed
            pressYes("w511-2")
            beginWalkthrough("w511-b")
            hud.refresh()
            let nextWalkthrough = settings.isOn("note.on")
            // Act: a yes, then the user's own hand on the switch, and the end
            pressYes("w511-3")
            settings.set("note.on", 0)
            settings.set("note.on", 1)
            try? FileManager.default.removeItem(atPath: bannerGrantPath)
            hud.refresh()
            // Assert
            expect.equal(granted, [true, true, true], "after 出す: the switch, the file dw reads, why it is on")
            expect.equal(during, true, "the switch while the walkthrough runs")
            expect.equal(ended, [false, false], "the switch and the file once the walkthrough is over")
            expect.equal(nextWalkthrough, false, "the switch in the next walkthrough")
            expect.equal(settings.isOn("note.on"), true, "the switch the user moved since")
        }

        // Value: protects=issue 354: a banner the user switches on in the middle comes also while the agent waits for them
        //   fails_when=nobody tells the idle agent, it is told twice, before the switch has settled, or although its dw said it
        //   seam=surfaces-told as dw keeps it, the Bridge's state file; no_claim=what the agent then shows (skill-eval)
        report.test("W512", "an idle agent is told once that the user switched the banner on, one whose dw said it is not") { expect in
            // Arrange
            let clock = hud.actingClock
            var now: TimeInterval = 5_000
            hud.actingClock = { now }
            func lines() -> Int { ((try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? "").components(separatedBy: "説明バナー").count - 1 }
            func wait(_ seconds: TimeInterval) { hud.refresh(); now += seconds; hud.refresh() }
            settings.set("note.on", 0)
            beginWalkthrough("w512")
            defer {
                hud.actingClock = clock
                settings.set("note.on", 1)
                hud.bannerGrant.pressedOn = nil
                for path in [surfacesToldPath, walkthroughPath] { try? FileManager.default.removeItem(atPath: path) }
                Session.busy(false)
            }
            let before = lines()
            // Act: a press during a turn, whose next dw says it
            Session.busy(true)
            settings.set("note.on", 1)
            wait(3)
            let whileBusy = lines() - before
            try? "w512 session\nExplainer ON, 説明バナー ON\n".write(toFile: surfacesToldPath, atomically: true, encoding: .utf8)
            Session.busy(false)
            wait(5)
            let saidByDw = lines() - before
            // Act: off and on again while the agent is idle, with dw's old line still there
            settings.set("note.on", 0)
            settings.set("note.on", 1)
            wait(0.5)
            let tooSoon = lines() - before
            wait(1)
            wait(5)
            // Assert
            expect.equal([whileBusy, saidByDw, tooSoon, lines() - before], [0, 0, 0, 1],
                         "messages: during a turn, after its dw said it, half a second after a press, later")
        }

        // Value: protects=issue 354: the agent hears 出す only when the banner is on
        //   fails_when=the yes goes out although the switch could not be moved, so that the agent's next dw note is refused
        //   seam=a folder in the place of banner-granted; no_claim=a full disk
        report.test("W513", "出す that could not switch the banner on is not sent, and the Dialog stays") { expect in
            // Arrange
            settings.set("note.on", 0)
            beginWalkthrough("w513")
            try? FileManager.default.createDirectory(atPath: "\(bannerGrantPath)/taken", withIntermediateDirectories: true)
            defer {
                for path in [bannerGrantPath, walkthroughPath, dialogPath] { try? FileManager.default.removeItem(atPath: path) }
                hud.refresh()
                settings.set("note.on", 1)
            }
            // Act
            pressYes("w513")
            // Assert
            expect.equal([settings.isOn("note.on"), exists(dialogPath), hud.dialog.id == "w513"], [false, true, true],
                         "the switch, the Dialog's file, the Dialog on the HUD")
        }

        // Value: protects=issue 354: 出す switches the banner on whenever the agent hears it
        //   fails_when=the yes goes out while the switch stays off: for a question that dw has just replaced, or beside a grant of
        //   an earlier walkthrough that could not be taken back, which dw does not count
        //   seam=ask.json replaced between two refreshes, the earlier grant left in place; no_claim=dw's side
        report.test("W514", "出す switches the banner on for a question that was just replaced, and beside an earlier walkthrough's yes") { expect in
            // Arrange
            settings.set("note.on", 0)
            beginWalkthrough("w514-a")
            defer {
                // The press on the replaced question holds presses back for a moment, Enter too: not in the next phase
                hud.dialog.replacedPressedAt = nil
                for path in [bannerGrantPath, walkthroughPath, dialogPath] { try? FileManager.default.removeItem(atPath: path) }
                hud.refresh()
                settings.set("note.on", 1)
            }
            func grantedIn() -> String { (try? String(contentsOfFile: bannerGrantPath, encoding: .utf8)) ?? "" }
            // Act: another Dialog takes the file's place before the next refresh
            openBannerQuestion("w514-1")
            try? #"{"id":"w514-2","text":"続けますか","ok":"続ける","no":"キャンセル","icon":"❓","buttons":[]}"#
                .write(toFile: dialogPath, atomically: true, encoding: .utf8)
            hud.dialogOKTapped()
            let replaced = settings.isOn("note.on")
            let first = grantedIn()
            // Act: the next walkthrough asks while the yes of the earlier one is still there
            beginWalkthrough("w514-b")
            let isAnswer = hud.grantBanner(in: "w514-b\n")
            // Assert
            expect.equal([replaced, isAnswer], [true, true], "the switch after the press on the replaced question, the second yes")
            expect.equal([first, grantedIn()], ["w514-a\n", "w514-b\n"], "the walkthrough each yes counts for")
        }

        // Value: protects=issue 366: 出さない leaves the banner off, also when a crash cut an earlier 出す to the same question off after
        //   the switch had moved; the user's own ON stays
        //   fails_when=the switch of a yes that the agent never heard stays on after a no, or a no moves what the user set
        //   seam=grantBanner called as the press that was cut off calls it; no_claim=the crash itself
        report.test("W523", "出さない takes back a yes that a crash cut off, and leaves the switch the user moved") { expect in
            // Arrange
            settings.set("note.on", 0)
            beginWalkthrough("w523")
            defer {
                for path in [bannerGrantPath, walkthroughPath, dialogPath] { try? FileManager.default.removeItem(atPath: path) }
                removeAnswerFiles()
                hud.refresh()
                settings.set("note.on", 1)
            }
            func pressNo(_ id: String) {
                openBannerQuestion(id)
                hud.dialogNoTapped()
            }
            // Act: a yes that was cut off, then a no
            let wasGranted = hud.grantBanner(in: "w523\n") && settings.isOn("note.on")
            pressNo("w523-1")
            let afterNo = settings.isOn("note.on")
            // Act: the user's own hand, then a no
            settings.set("note.on", 1)
            pressNo("w523-2")
            // Assert
            expect.equal([wasGranted, afterNo, settings.isOn("note.on")], [true, false, true], "the switch: cut off, after 出さない, set by the user")
        }

        // Value: protects=issue 354: a banner that comes back with its switch can be read and closed, whatever moved meanwhile
        //   fails_when=it returns to a place that the Status bar or a layout has taken since, where its header is out of reach
        //   seam=the hidden panel put under the top edge of the screen, as a bar that moved there leaves it; no_claim=every layout
        report.test("W516", "a banner that returns with its switch stands inside the area that the bar leaves free") { expect in
            // Arrange
            keepNote("w516", seq: 1, title: "合計")
            let shown = reach(within: 10) { banner.isVisible && self.hud.notePanel.isOpenAndPlaced }
            guard let screen = NSScreen.main else { return expect.isTrue(false, found: "no display", expected: "the built-in display") }
            let usable = hud.usableFrame(of: screen)
            settings.set("note.on", 0)
            banner.setFrameOrigin(NSPoint(x: banner.frame.minX, y: screen.frame.maxY - banner.frame.height))
            let wasOutside = !usable.contains(banner.frame)
            // Act
            settings.set("note.on", 1)
            // Assert
            expect.equal([shown, wasOutside, banner.isVisible], [true, true, true], "shown, under the top edge while off, back")
            expect.isTrue(usable.contains(banner.frame), found: "the banner at \(banner.frame)", expected: "inside \(usable)")
            clearNotes()
        }

        // Value: protects=issue 354: no Code preview opens from a surface that the user has switched off
        //   fails_when=what its page said of the pointer just before is taken up after the switch moved
        //   seam=the page's message handed over by the check; no_claim=the preview's own opening (hud-tests/preview)
        report.test("W517", "a link of the Explainer's page counts no more once the Explainer is off") { expect in
            // Arrange
            let link = "https://github.com/acme/shop/blob/\(String(repeating: "a", count: 40))/src/Cart.php#L10-L12"
            let place = CGRect(x: 300, y: 300, width: 80, height: 16)
            defer { hud.codePreviews.linkChanged(href: nil, rect: .zero); settings.set("explain.on", 1) }
            hud.codePreviews.linkChanged(href: link, rect: place)
            let whileOn = hud.codePreviews.link != nil
            // Act
            settings.set("explain.on", 0)
            let afterOff = hud.codePreviews.link != nil
            hud.codePreviews.linkChanged(href: link, rect: place)
            // Assert
            expect.equal([whileOn, afterOff, hud.codePreviews.link != nil], [true, false, false], "a link: while on, switched off, said late")
        }
    }
}
