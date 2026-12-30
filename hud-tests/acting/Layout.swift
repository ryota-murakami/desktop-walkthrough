// The `Layout` menu and Default Layout in the acting check (issue 14), W34 to W40, W44, W45, W50, W53 to W55, W80, W81 and
// W85, and turning it off (issue 75), W72 to W79, read from the HUD's own objects and files. W76, W77, W287 and the second
// half of W39 start this program once more as a first launch of the HUD on scratch folders of their own; the cases about
// the first launch itself are a phase of their own (FirstLaunch.swift). This phase moves the bar to the top of the screen,
// so it begins the second part.
import AppKit
import QuartzCore
@testable import StatusHUD

/// The Layout menu needs a display update after the Settings card opens and before the check clicks it.
private final class LayoutMenuFrame: NSObject {
    private(set) var ready = false

    /// Called by the menu's display link on the next update.
    @objc func displayed() { ready = true }
}

extension ActingCheck {
    // MARK: layouts

    /// The sentence the status line shows after the first launch applied Default Layout.
    static let noticeLine = "Default Layout を適用しました（Settings card → Layout）"
    /// The sentence the status line shows after Default Layout was turned off, and what VoiceOver hears then.
    static let offLine = "Default Layout を解除しました（Settings card → Layout）"
    static let offSpoken = "Default Layout を解除しました"
    /// The item of the `Layout` menu that turns Default Layout off.
    static let offItem = "解除（前の配置に戻す）"
    /// The frame files a layout moves, by name, in the order the kept sets hold them.
    static let frameNames = ["hud-position", "hud-width", "hud-height", "explain-frame", "mirror-frame", "ask-position"]

    /// Default Layout's frame for the bar on the screen it is on, worked out by the check from that
    /// screen's own numbers with the HUD's rule ({@link LayoutRule.defaultBarFrame}).
    var layoutFrame: NSRect {
        guard let screen = hud.panel.screen ?? NSScreen.main else { return .zero }
        return LayoutRule.defaultBarFrame(frame: screen.frame, visible: screen.visibleFrame, safeTop: Double(screen.safeAreaInsets.top),
                                          statusThickness: Double(NSStatusBar.system.thickness))
    }

    /// True when two frames are the same within half a point in each of their four numbers.
    func same(_ one: NSRect, _ other: NSRect) -> Bool {
        abs(one.minX - other.minX) <= 0.5 && abs(one.minY - other.minY) <= 0.5 && abs(one.width - other.width) <= 0.5 && abs(one.height - other.height) <= 0.5
    }

    /// The `Layout` row of the settings card.
    var layoutRow: SettingRow? { hud.settingsCard.list?.row("layout.name") }

    /// What the `Layout` row's pull-down shows: its title, and the items of its menu (a separator as `---`)
    /// with their checkmarks.
    var layoutChoice: (title: String, items: [String], checked: [Bool]) {
        guard let choice = layoutRow?.choice else { return ("no pull-down", [], []) }
        let items = Array(choice.itemArray.dropFirst())
        return (choice.title, items.map { $0.isSeparatorItem ? "---" : $0.title }, items.map { $0.state == .on })
    }

    /// The item of the `Layout` menu that turns Default Layout off, nil when the menu has none.
    var layoutOffItem: NSMenuItem? { layoutRow?.choice?.itemArray.dropFirst().first { $0.title == Self.offItem } }

    /// The text of each frame file a layout moves, in a folder, nil for a file that is not there.
    func frameFiles(in folder: String) -> [String?] {
        Self.frameNames.map { try? String(contentsOfFile: "\(folder)/\($0)", encoding: .utf8) }
    }

    /// `layout.json` as the HUD wrote it, or nil when it is missing or no JSON object.
    var layoutFile: [String: Any]? {
        guard let data = FileManager.default.contents(atPath: layoutPath) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    /// Choose an option in the `Layout` row's menu, as a click on it does.
    ///
    /// @returns False when the row or its option is missing or the menu never gets a display update.
    @discardableResult
    func chooseLayout(_ name: String) -> Bool {
        guard let choice = layoutRow?.choice else { return false }
        // If opening the Settings card takes a whole animation, choosing in the same display update
        // can make AppKit jump straight to the end. Wait for the menu before the click.
        let frame = LayoutMenuFrame()
        let link = choice.displayLink(target: frame, selector: #selector(LayoutMenuFrame.displayed))
        link.add(to: .main, forMode: .common)
        defer { link.invalidate() }
        guard reach({ frame.ready }), hud.settingsCard.isOpen else { return false }
        guard let menu = choice.menu, let index = choice.itemArray.firstIndex(where: { $0.title == name && $0 !== choice.itemArray.first }) else { return false }
        menu.performActionForItem(at: index)
        return true
    }

    /// Record intermediate frames even when AppKit completes the move during one spin.
    /// The layout checks listen for both position-only moves and resizes, then stop before checking the final frames.
    private func observeLayoutFrames(of windows: [NSWindow], record: @escaping () -> Void) -> () -> Void {
        let center = NotificationCenter.default
        let observations = windows.flatMap { window in
            [NSWindow.didMoveNotification, NSWindow.didResizeNotification].map { name in
                center.addObserver(forName: name, object: window, queue: nil) { _ in record() }
            }
        }
        return { observations.forEach { center.removeObserver($0) } }
    }

    /// Observe the bar while choosing Default Layout or restoring the previous frames.
    ///
    /// @returns `chosenAt` is the system uptime right after the choice, `seen` the bar's frames in the 0.3 s after it.
    private func observeLayoutChoice(_ name: String) -> (chose: Bool, closedAtOnce: Bool, chosenAt: TimeInterval, seen: [NSRect]) {
        let panel = hud.panel
        let chose = chooseLayout(name)
        let chosenAt = ProcessInfo.processInfo.systemUptime
        let closedAtOnce = !hud.settingsCard.isOpen
        var seen: [NSRect] = []
        let deadline = chosenAt + 0.3
        let stopObserving = observeLayoutFrames(of: [panel]) {
            // Ignore a late frame even if the run loop has not returned to the check yet.
            if ProcessInfo.processInfo.systemUptime < deadline { seen.append(panel.frame) }
        }
        defer { stopObserving() }

        while ProcessInfo.processInfo.systemUptime < deadline {
            seen.append(panel.frame)
            spin(0.01)
        }
        return (chose, closedAtOnce, chosenAt, seen)
    }

    /// Wait until the bar is in Default Layout and no layout moves the surfaces any more.
    @discardableResult
    func reachLayout() -> Bool {
        reach { self.hud.isInDefaultLayout && !self.hud.isMovingSurfaces }
    }

    /// Press the bar at a point on screen, as the window server hands a press and its release to the
    /// bar's window: the press goes to whatever view the window finds there, and the release waits in
    /// the queue for that view's own tracking of the press.
    ///
    /// @param point - Where the press lands, in screen coordinates.
    func pressBar(at point: NSPoint) {
        let location = hud.panel.convertPoint(fromScreen: point)
        func event(_ type: NSEvent.EventType) -> NSEvent? {
            NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                               windowNumber: hud.panel.windowNumber, context: nil, eventNumber: 0, clickCount: 1,
                               pressure: type == .leftMouseDown ? 1 : 0)
        }
        guard let down = event(.leftMouseDown), let up = event(.leftMouseUp) else { return }
        NSApp.postEvent(up, atStart: false)
        hud.panel.sendEvent(down)
        // A release nobody tracked is handed on now, not to the next press
        spin(0.05)
    }

    /// The `Layout` menu and Default Layout: W45, W44, W34 to W37, W40, W38, W55, W39, W50, W54, W53, W85, W119, W121, W495, W496, W80, W81, turning it off
    /// (W72 to W79).
    func phaseLayout() {
        symbolsExist()
        noticeLasts()
        choosingTheLayout()
        mirrorResetUnderTheBar()
        pressesAtTheEdges()
        cursorFollowsThePress()
        resetPutsTheBarInTheLayout()
        resetClearsTheOtherSurfaces()
        noteLeavesTheStrip()
        placedDialogStaysUnderTheBar()
        placedDialogStaysUnderTheBarAcrossDismissal()
        draggedDialogStays()
        settingsCardOnTheScreen()
        settingsCardRows()
        clearSurfacesMirrorAndDialog()
        surfacesAndDragsUnderTheBar()
        turningTheLayoutOff()
    }

    // MARK: the menu

    private func symbolsExist() {
        // Value: protects=issue 14: the symbols of the Layout section and of its row exist on this system, so the
        //   Settings card shows them and not an empty space;
        //   fails_when=a symbol name is misspelt or missing on the macOS the check runs on;
        //   why_new=the section and the row are new;
        //   seam=none;
        //   no_claim=how the symbols look
        report.test("W45", "the symbols of the Layout section and of its row, rectangle.3.group and rectangle.topthird.inset.filled, exist on this system") { expect in
            // Arrange: the names the registry gives them
            let section = SettingsStore.sections.first { $0.id == "layout" }?.symbol ?? ""
            let row = SettingsStore.setting("layout.name")?.symbol ?? ""
            // Act
            let images = [section, row].map { NSImage(systemSymbolName: $0, accessibilityDescription: nil) != nil }
            // Assert
            expect.equal([section, row], ["rectangle.3.group", "rectangle.topthird.inset.filled"], "the symbols' names")
            expect.equal(images, [true, true], "an image for each")
        }
    }

    private func noticeLasts() {
        // Value: protects=issue 14: after the first launch applied Default Layout the status line says so, and where
        //   to change it, for 4 s, unless a narration replaces it sooner;
        //   fails_when=the sentence stays, goes before 4 s, or hides the agent's next narration;
        //   why_new=the status line had no line of the HUD's own about its frames;
        //   seam=the check's clock (HUD.actingClock) times the 4 s; HUD.showLayoutNotice(.applied) starts the line as the
        //   first launch does (W41 reads it at a real first launch);
        //   no_claim=VoiceOver's own speech (the check holds the voice)
        var w44 = Expectation()
        // Arrange: the turn has ended and the status file holds the fixture's line
        reach { self.hud.lastActivity == .waiting }
        // Act
        hud.showLayoutNotice(.applied)
        let shown = reach { self.hud.sentenceLabel.stringValue == Self.noticeLine }
        clock.now += 3.9
        spin(0.3)
        let atAlmostFour = hud.sentenceLabel.stringValue
        clock.now += 0.2
        let gone = reach { self.hud.sentenceLabel.stringValue == "The acting check is running" }
        // Assert
        w44.isTrue(shown, found: "the status line: \(hud.sentenceLabel.stringValue)", expected: Self.noticeLine)
        w44.equal(atAlmostFour, Self.noticeLine, "the status line 3.9 s later")
        w44.isTrue(gone, found: "the status line 4.1 s later: \(hud.sentenceLabel.stringValue)", expected: "the agent's line again, The acting check is running")
        // Act: the sentence again, and a narration 0 s later
        hud.showLayoutNotice(.applied)
        reach { self.hud.sentenceLabel.stringValue == Self.noticeLine }
        try? "A narration".write(toFile: statusPath, atomically: true, encoding: .utf8)
        let narrated = reach { self.hud.sentenceLabel.stringValue == "A narration" }
        // Assert
        w44.isTrue(narrated, found: "the status line after a narration: \(hud.sentenceLabel.stringValue)", expected: "A narration, at once")
        try? "The acting check is running".write(toFile: statusPath, atomically: true, encoding: .utf8)
        reach { self.hud.sentenceLabel.stringValue == "The acting check is running" }
        report.record("W44", "the status line says Default Layout を適用しました（Settings card → Layout） for 4 seconds, or until the agent's next narration", w44)
    }

    private func choosingTheLayout() {
        var w34 = Expectation(), w35 = Expectation(), w36 = Expectation(), w37 = Expectation()
        // W34. Value: protects=issue 14 and issue 75: the settings card's first section is Layout, with one row, titled
        //   Layout, whose pull-down (the size and style of the リセット button, named Layout for assistive tools, its
        //   title as their value) lists Default Layout and, under a separator, 解除（前の配置に戻す）; it reads 選択… with
        //   the bar out of the layout and Default Layout with a checkmark at that item with the bar in it, and follows the
        //   bar: 選択… once it is dragged 100 pt down, Default Layout when it is chosen again;
        //   fails_when=the section is not first or has another row, the row shows the stored value instead of where the
        //   bar is, the checkmark stays after a drag, or the menu lists anything but Default Layout and the item that
        //   turns it off under a separator;
        //   why_new=the Settings card had no Layout section and no kind of row that names an option; issue 75 added the item that
        //   turns the layout off;
        //   seam=the HUD's own toggleSettings opens the Settings card; the option is chosen with the menu's
        //   performActionForItem, which is what a click on the item calls; the drag is the window's origin set, which
        //   reaches the same delegate calls as a drag by the grip;
        //   no_claim=the menu drawn and clicked with the real pointer (in the VM nothing is pressed on screen), and what
        //   VoiceOver reads aloud (the check reads the accessibility label and value only)
        // W34. Arrange: the bar at the fixture's place, low on the screen. Act: the settings button opens the Settings card;
        //   detail=its one row, titled `Layout`, has a pull-down of the リセット button's size and style, named
        //   `Layout` for assistive tools, whose menu lists `Default Layout` and, under a separator, `解除（前の配置に戻す）`
        let before = hud.panel.frame
        hud.toggleSettings()
        reach { self.hud.settingsCard.isOpen }
        let list = hud.settingsCard.list
        let heading = (list?.arrangedSubviews.first as? NSTextField)?.stringValue
        let firstRow = list?.arrangedSubviews.dropFirst().first as? SettingRow
        let titles = firstRow.map { views(NSTextField.self, in: $0).map(\.stringValue) } ?? []
        let resetButton = hud.settingsCard.list?.row("bar.reset").flatMap { views(NSButton.self, in: $0).first }
        // Assert
        w34.equal(heading, "Layout", "the Settings card's first section heading")
        w34.equal(SettingsStore.registry.filter { $0.section == "layout" }.map(\.id), ["layout.name"], "the rows of the section")
        w34.equal(firstRow?.setting.id, "layout.name", "the Settings card's first row")
        w34.isTrue(titles.contains("Layout"), found: "the row's texts \(titles)", expected: "the title Layout")
        w34.equal(layoutRow?.choice?.pullsDown, true, "the row's control is a pull-down button")
        w34.equal([layoutRow?.choice?.bezelStyle == resetButton?.bezelStyle, layoutRow?.choice?.controlSize == resetButton?.controlSize], [true, true],
                  "the pull-down's bezel and size are those of the リセット button")
        w34.equal(layoutRow?.choice?.accessibilityLabel(), "Layout", "the pull-down's name for assistive tools")
        w34.isTrue(layoutChoice == ("選択…", ["Default Layout", "---", Self.offItem], [false, false, false]), found: "\(layoutChoice)",
                   expected: "選択… on the button, Default Layout, a separator and \(Self.offItem) in the menu, no checkmark, with the bar elsewhere")
        w34.equal(layoutRow?.choice?.accessibilityValue() as? String, "選択…", "the pull-down's value for assistive tools")

        // W35. Value: protects=issue 14: choosing Default Layout puts the Status bar directly under the menu bar of the
        //   screen it is on, across that screen and as high as the menu bar (24 to 44 pt), its controls laid out for that
        //   height;
        //   fails_when=the bar keeps its own frame, is narrower than the screen, sits over or away from the menu bar, or
        //   keeps controls of another height;
        //   why_new=nothing put the bar by the menu bar before;
        //   seam=the frame is worked out by the check from the screen's own numbers with LayoutRule.defaultBarFrame, and
        //   compared once more with what the rule cannot fake: the top edge on the visible frame's top (the menu bar's
        //   lower edge) and the height against the menu bar's;
        //   no_claim=a display with a notch and its 38 pt menu bar (the VM's menu bar is smaller, and has no notch:
        //   U107, U109 and U111 hold the rule there), a menu bar that hides itself, a screen other than the main one
        // W36. Value: protects=issue 14: the choice closes the settings card, and the bar moves to its new place in steps
        //   (it is seen between the old and the new place within 0.3 s) and gets there; U483 holds the move's 0.25 s,
        //   since a clock read here would also count a timer that a busy runner fires late;
        //   fails_when=the Settings card stays open on a bar that moved away, the bar jumps, or it never reaches its new place;
        //   why_new=nothing moved the surfaces on its own before;
        //   seam=the bar's frame read on each resize and every 10 ms while AppKit animates the window, and the time from
        //   the choice until the HUD has no move of the surfaces left;
        //   no_claim=the ease-out's curve, how long the move takes (U483), and the frames the window server draws (the
        //   window's own frame is read)
        // W35 and W36. Act: choose Default Layout, watch the bar for 0.3 s, and time its arrival
        let target = layoutFrame
        let (chose, closedAtOnce, chosenAt, seen) = observeLayoutChoice("Default Layout")
        let arrived = reachLayout()
        let took = ProcessInfo.processInfo.systemUptime - chosenAt
        print("Default Layout chosen to the bar in place \(took) s")
        hud.box.layoutSubtreeIfNeeded()
        let bar = hud.panel.frame
        let screen = hud.panel.screen ?? NSScreen.main
        // Assert (W35): the rule's frame, and what the rule cannot fake: the top edge on the menu bar's lower edge
        w35.isTrue(chose, found: "no option Default Layout in the row's menu", expected: "the option")
        w35.isTrue(arrived && same(bar, target), found: "the bar at \(bar)", expected: "Default Layout's frame \(target)")
        if let screen, screen.frame.maxY - screen.visibleFrame.maxY > 0 {
            w35.near(Double(bar.maxY), Double(screen.visibleFrame.maxY), within: 0.5, "the bar's top edge against the menu bar's lower edge")
            w35.near(Double(bar.height), min(44, max(24, Double(screen.frame.maxY - screen.visibleFrame.maxY))), within: 0.5,
                     "the bar's height against the menu bar's (24 to 44)")
        }
        w35.equal([bar.minX, bar.width], [screen?.frame.minX ?? -1, screen?.frame.width ?? -1], "the bar's left edge and width against the screen's")
        w35.equal(hud.stopButton.frame.height, CGFloat(barControlHeight(Double(bar.height))), "the controls laid out for the bar's height (the stop button)")
        report.record("W35", "choosing Default Layout puts the Status bar directly under the menu bar, across the screen, as high as the menu bar", w35)
        // Assert (W36): the Settings card closed with the choice; the bar was seen between its two places and reached the new one
        w36.equal(closedAtOnce, true, "the settings card closed when the option was chosen")
        let between = seen.filter { !same($0, before) && !same($0, target) && $0.minY > min(before.minY, target.minY) && $0.minY < max(before.minY, target.minY) }
        w36.isTrue(!between.isEmpty, found: "frames seen in 0.3 s: \(Set(seen.map { "\($0)" }).count) different, none between \(before) and \(target)",
                   expected: "one or more frames between the old and the new place")
        w36.isTrue(arrived, found: "the bar not in Default Layout \(took) s after the choice", expected: "the bar in Default Layout")
        report.record("W36", "choosing a layout closes the settings card and moves the bar through places between the old and the new one", w36)

        // W37. Value: protects=issue 14: layout.json says where the bar is for dw: name, this HUD's pid, the screen's and
        //   the bar's four numbers, primary, and top (the bar's lower edge under the screen's top, rounded up) only while
        //   the bar is in Default Layout: dragged 100 pt down, the file says so and has no top;
        //   fails_when=the file is not written, names another process, keeps a stale bar, or keeps top after the drag (dw
        //   stage would start the app under a bar that is no longer there);
        //   why_new=nothing told dw where the bar was;
        //   seam=the file as the HUD writes it on its refresh; the drag is the window's origin set;
        //   no_claim=a drag by the real pointer, a bar on a display that is not the primary one (the VM has one display,
        //   so primary is always true here), and what dw does with the file (packages/dw)
        // W37. Act: the file the HUD keeps for dw, once the bar is in the layout
        reach { (self.layoutFile?["top"] as? Int) != nil }
        let file = layoutFile ?? [:]
        let screenFrame = screen?.frame ?? .zero
        // Assert
        w37.equal(file["name"] as? String, "Default Layout", "name")
        w37.equal(file["pid"] as? Int, Int(ProcessInfo.processInfo.processIdentifier), "pid (this process, which runs the HUD)")
        w37.equal((file["screen"] as? [Double]) ?? [], [screenFrame.minX, screenFrame.minY, screenFrame.width, screenFrame.height].map { Double($0) }, "screen")
        w37.equal((file["bar"] as? [Double]) ?? [], [bar.minX, bar.minY, bar.width, bar.height].map { Double($0) }, "bar")
        w37.equal(file["top"] as? Int, Int((screenFrame.maxY - bar.minY).rounded(.up)), "top (the bar's lower edge under the screen's top)")
        w37.equal(file["bottom"] as? Int, Int((screenFrame.maxY - (screen?.visibleFrame.minY ?? 0)).rounded(.down)), "bottom above the Dock")
        w37.equal(file["primary"] as? Bool, true, "primary")

        // W34, second half. Act: the Settings card again, with the bar in the layout
        hud.toggleSettings()
        reach { self.hud.settingsCard.isOpen }
        // Assert
        w34.isTrue(layoutChoice == ("Default Layout", ["Default Layout", "---", Self.offItem], [true, false, false]), found: "\(layoutChoice)",
                   expected: "Default Layout on the button and a checkmark at Default Layout, with the bar in the layout")
        w34.equal(layoutRow?.choice?.accessibilityValue() as? String, "Default Layout", "the pull-down's value for assistive tools")
        // Act: the bar dragged 100 pt down, as a drag by its grip moves the window
        hud.panel.setFrameOrigin(NSPoint(x: bar.minX, y: bar.minY - 100))
        let untopped = reach { self.layoutFile != nil && self.layoutFile?["top"] == nil }
        let reads = reach { self.layoutChoice.title == "選択…" }
        // Assert
        w37.isTrue(untopped, found: "layout.json \(layoutFile ?? [:])", expected: "no top once the bar was dragged 100 pt down")
        w37.isTrue(layoutFile?["bottom"] == nil, found: "layout.json \(layoutFile ?? [:])", expected: "no bottom after the drag")
        w37.equal((layoutFile?["bar"] as? [Double]) ?? [], [bar.minX, bar.minY - 100, bar.width, bar.height].map { Double($0) }, "bar after the drag")
        report.record("W37", "layout.json names the layout, this HUD's pid, the screen, the bar and top while the bar is in Default Layout; dragged 100 pt down, it has no top", w37)
        w34.isTrue(reads && layoutChoice == ("選択…", ["Default Layout", "---", Self.offItem], [false, false, false]), found: "\(layoutChoice)",
                   expected: "選択… and no checkmark once the bar was dragged 100 pt down")
        // Act: Default Layout chosen again
        chooseLayout("Default Layout")
        let back = reachLayout()
        hud.toggleSettings()
        reach { self.hud.settingsCard.isOpen }
        // Assert
        w34.isTrue(back && layoutChoice == ("Default Layout", ["Default Layout", "---", Self.offItem], [true, false, false]),
                   found: "the bar at \(hud.panel.frame), \(layoutChoice)", expected: "the bar in the layout again, Default Layout on the button with its checkmark")
        hud.toggleSettings()
        reach { !self.hud.settingsCard.isOpen }
        report.record("W34", "the settings card opens on Layout: its one row, Layout, lists Default Layout and 解除（前の配置に戻す） under a separator, and reads 選択… or Default Layout with a checkmark, as the bar is out of or in the layout", w34)
    }

    // MARK: the surfaces

    private func mirrorResetUnderTheBar() {
        // Value: protects=issue 14: with the bar in Default Layout a reset Mirror is the top half of the room under the
        //   bar: its upper edge at the bar's lower edge and its height half of what lies between that edge and the
        //   screen's lower edge (its top was a fixed 33 pt under the screen's top);
        //   fails_when=defaultMirrorFrame stops asking HUD.usableFrame: its last step (LayoutRule.cleared) still lowers
        //   the upper edge to the bar's, but the Mirror keeps the height worked out from 33 pt under the screen's top,
        //   less what lay under the bar; or its header lies under the bar;
        //   why_new=the Mirror's default frame never knew where the bar was;
        //   seam=settings.perform, as the Settings card's リセット button calls it;
        //   no_claim=a screen with a menu bar of 38 pt (the VM's is smaller)
        report.test("W40", "with the bar in Default Layout, Mirror → 位置とサイズ → リセット puts the Mirror's upper edge at the bar's lower edge, as high as half the room under it") { expect in
            // Arrange: the bar in the layout
            let inLayout = reachLayout()
            let screen = NSScreen.main?.frame ?? .zero
            // Act
            settings.perform("mirror.reset")
            let mirror = hud.mirror.frame, bar = hud.panel.frame
            // Assert
            expect.equal(inLayout, true, "the bar in the layout")
            expect.isTrue(mirror.maxY <= bar.minY + 0.5, found: "the Mirror's upper edge at \(mirror.maxY), the bar's lower edge at \(bar.minY)",
                          expected: "the Mirror's upper edge at or under the bar's lower edge")
            expect.near(Double(mirror.maxY), Double(bar.minY), within: 0.5, "the Mirror's upper edge against the bar's lower edge (directly under it)")
            expect.near(Double(mirror.height), Double(bar.minY - screen.minY) / 2, within: 0.5,
                        "the Mirror's height against half the room between the bar's lower edge and the screen's lower edge")
        }
    }

    private func pressesAtTheEdges() {
        // Value: protects=issue 14: on a bar of 24 pt every button is 20 pt high or more and the status line
        //   13 pt or more; on one of 38 pt the buttons are 30 pt high; at both heights a press 1 pt inside the top or the
        //   bottom edge of 停止 and of the settings button presses the button and leaves the bar's height as it was,
        //   while the top edge beside them still takes the pointer for the height handle;
        //   fails_when=the controls shrink below 20 pt again, or a height handle lies over a button's edge and takes the
        //   press (the bar's height changes, the button does nothing);
        //   why_new=W21 reads the heights on a bar of 22 pt only, and nothing pressed near a button's edge;
        //   seam=the press is a mouse-down handed to the bar's window and its release posted to the queue, which the
        //   button's own tracking takes; the window's own hit test chooses the view;
        //   no_claim=the window server's delivery of a real pointer's press (the bar's window lets clicks through until
        //   the pointer rests on a control: HUD.barTakesPointer is asserted for each point); a display with a 38 pt
        //   menu bar (the VM has none: the bar is set to 38 pt here)
        var w38 = Expectation()
        // Arrange: the agent acts, so 停止 shows
        Session.busy(true)
        Session.act()
        reach { self.hud.lastActivity == .performing && !self.hud.stopButton.isHidden }
        for height in [CGFloat(24), CGFloat(38)] {
            // Act: the bar's height, as its bottom handle sets it (the top edge stays)
            let frame = hud.panel.frame
            hud.resizeBarHeight(to: NSRect(x: frame.minX, y: frame.maxY - height, width: frame.width, height: height))
            hud.box.layoutSubtreeIfNeeded()
            let buttons: [(String, NSView)] = [("the Explainer button", hud.explainerButton), ("the Mirror button", hud.mirrorButton), ("the Settings button", hud.settingsButton),
                                               ("停止", hud.stopButton), ("plate", hud.actingLabel), ("badge", hud.stateBadge)]
            // Assert: the heights
            w38.equal(hud.panel.frame.height, height, "bar height")
            for (name, view) in buttons {
                if height == 24 {
                    w38.isTrue(view.frame.height >= 20, found: "\(name) \(view.frame.height) pt high on a bar of 24 pt", expected: "20 pt or more")
                } else {
                    w38.equal(view.frame.height, 30, "\(name)'s height on a bar of 38 pt")
                }
            }
            w38.isTrue(hud.sentenceLabel.font.pointSize >= 13, found: "the status line's type \(hud.sentenceLabel.font.pointSize) pt on a bar of \(height) pt", expected: "13 pt or more")
            // Act and assert: a press 1 pt inside each edge of 停止 and of the settings button
            for (name, button) in [("the Stop button", hud.stopButton as NSView), ("the Settings button", hud.settingsButton as NSView)] {
                for edge in ["top", "bottom"] {
                    let face = hud.screenRect(of: button)
                    let point = NSPoint(x: face.midX, y: edge == "top" ? face.maxY - 1 : face.minY + 1)
                    let hit = hud.panel.contentView?.hitTest(hud.panel.convertPoint(fromScreen: point))
                    let controlLinesBefore = ((try? String(contentsOfFile: controlPath, encoding: .utf8)) ?? "").split(separator: "\n").count
                    let openBefore = hud.settingsCard.isOpen
                    w38.equal(hud.barHeightHandle(at: point) == nil, true, "no height handle 1 pt inside the \(edge) edge of \(name) on a bar of \(height) pt")
                    w38.equal(hud.barTakesPointer(at: point), true, "the bar takes the pointer 1 pt inside the \(edge) edge of \(name)")
                    w38.isTrue(hit.map { $0 === button || $0.isDescendant(of: button) } ?? false,
                               found: "the view there: \(hit.map { String(describing: type(of: $0)) } ?? "none")", expected: "\(name) 1 pt inside its \(edge) edge on a bar of \(height) pt")
                    pressBar(at: point)
                    let controlLinesAfter = ((try? String(contentsOfFile: controlPath, encoding: .utf8)) ?? "").split(separator: "\n").count
                    let pressed = button === hud.stopButton ? controlLinesAfter > controlLinesBefore : hud.settingsCard.isOpen != openBefore
                    w38.isTrue(pressed, found: "\(name) did nothing for a press 1 pt inside its \(edge) edge on a bar of \(height) pt", expected: "the button pressed")
                    w38.equal(hud.panel.frame.height, height, "the bar's height after the press inside the \(edge) edge of \(name)")
                }
            }
            // Assert: the top edge over the status line still takes the pointer for the height handle
            let status = hud.screenRect(of: hud.sentenceLabel)
            w38.equal(hud.barHeightHandle(at: NSPoint(x: status.midX, y: hud.panel.frame.maxY - 1)) === hud.barTopHandle, true,
                      "the top handle 1 pt under the bar's top edge over the status line")
        }
        report.record("W38", "on a bar of 24 pt every button is 20 pt high or more, on one of 38 pt 30 pt, and a press 1 pt inside the edge of 停止 or the settings button presses it and keeps the height", w38)
        // The run's own state again: no stop, the Mirror hidden, the turn over
        if isStopOn() { Session.stop(false) }
        settings.set("mirror.visible", 0)
        Session.busy(false)
        reach { self.hud.lastActivity == .waiting }
    }

    private func cursorFollowsThePress() {
        // Value: protects=issue 14: on a thin bar the pointer keeps the arrow over the face of 停止 and of the settings
        //   button, where a press reaches the button, and shows the resize cursor over the same edge beside them: the
        //   height handle's own tracking follows the rule of the press (HUD.barHeightHandle);
        //   fails_when=the handle's tracking area sets its resize cursor wherever the pointer is in it, so the edges of
        //   the buttons on a bar as thin as the menu bar show a cursor that says a press resizes the bar;
        //   why_new=W38 asks the bar's polling rule (barHeightHandle) and the press; nothing asked the handle's own tracking;
        //   seam=a mouse-moved and a mouse-entered event built for the bar's window and handed to the handle that lies at the
        //   point, as its tracking area hands them; the cursor read back is the HUD's own NSCursor.current;
        //   no_claim=the cursor the window server shows (the HUD's own current cursor is read), the real pointer, and a point
        //   that no handle covers (on a bar of 38 pt the bottom handle ends 1 pt under the buttons' lower edge, so a point 1 pt
        //   inside it lies on no handle: there the bar's polling decides, which W38 asks);
        //   detail=on a bar of 24 and of 38 pt the height handle that lies 1 pt inside the upper or the lower edge of
        //   停止 or of the settings button asks for the arrow there when the pointer comes and moves
        //   (`EdgeResizeHandle.cursor`), and for its resize cursor over the same edge beside the buttons: the cursor
        //   follows the rule of the press (`HUD.barHeightHandle`)
        var w55 = Expectation()
        // Arrange: the agent acts, so 停止 shows
        Session.busy(true)
        Session.act()
        reach { self.hud.lastActivity == .performing && !self.hud.stopButton.isHidden }
        /// What the handle that lies at a point asks for when the pointer comes there and moves there; nil when no handle lies there.
        func cursors(at point: NSPoint) -> (handle: EdgeResizeHandle, entered: NSCursor, moved: NSCursor)? {
            guard let handle = ([hud.barTopHandle, hud.barBottomHandle] as [EdgeResizeHandle]).first(where: { hud.screenRect(of: $0).contains(point) }),
                  let event = NSEvent.mouseEvent(with: .mouseMoved, location: hud.panel.convertPoint(fromScreen: point), modifierFlags: [],
                                                 timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: hud.panel.windowNumber,
                                                 context: nil, eventNumber: 0, clickCount: 0, pressure: 0) else { return nil }
            NSCursor.arrow.set()
            handle.mouseEntered(with: event)
            let entered = NSCursor.current
            NSCursor.arrow.set()
            handle.mouseMoved(with: event)
            return (handle, entered, NSCursor.current)
        }
        for height in [CGFloat(24), CGFloat(38)] {
            // The points a handle answered for: on a bar of 24 pt each one lies on a handle
            var onFaces = 0, beside = 0
            // Act: the bar's height, as its bottom handle sets it
            let frame = hud.panel.frame
            hud.resizeBarHeight(to: NSRect(x: frame.minX, y: frame.maxY - height, width: frame.width, height: height))
            hud.box.layoutSubtreeIfNeeded()
            for (name, button) in [("the Stop button", hud.stopButton as NSView), ("the Settings button", hud.settingsButton as NSView)] {
                for edge in ["top", "bottom"] {
                    let face = hud.screenRect(of: button)
                    let point = NSPoint(x: face.midX, y: edge == "top" ? face.maxY - 1 : face.minY + 1)
                    // Assert: on the button's face the handle asks for no resize cursor
                    guard let asked = cursors(at: point) else { continue }
                    onFaces += 1
                    w55.isTrue(asked.entered !== asked.handle.hoverCursor && asked.moved !== asked.handle.hoverCursor,
                               found: "the resize cursor 1 pt inside the \(edge) edge of \(name) on a bar of \(height) pt",
                               expected: "the arrow there, where a press reaches the button")
                    // Assert: beside the buttons, on the same edge, it does
                    let status = hud.screenRect(of: hud.sentenceLabel)
                    if let asked = cursors(at: NSPoint(x: status.midX, y: point.y)) {
                        beside += 1
                        w55.isTrue(asked.entered === asked.handle.hoverCursor && asked.moved === asked.handle.hoverCursor,
                                   found: "no resize cursor over the status line at the height of the \(edge) edge of \(name) on a bar of \(height) pt",
                                   expected: "the resize cursor beside the buttons")
                    }
                }
            }
            // Assert: on a bar of 24 pt no point went unasked, or the case would check nothing and still pass
            if height == 24 {
                w55.equal(onFaces, 4, "the points on the edges of 停止 and the settings button a handle answered for, on a bar of 24 pt")
                w55.equal(beside, 4, "the points beside them a handle answered for, on a bar of 24 pt")
            }
        }
        NSCursor.arrow.set()
        report.record("W55", "on a bar of 24 or 38 pt the height handles keep the arrow over the edges of 停止 and the settings button, and show the resize cursor beside them", w55)
        Session.busy(false)
        reach { self.hud.lastActivity == .waiting }
    }

    private func resetPutsTheBarInTheLayout() {
        // Value: protects=issue 14: Status bar → 位置と幅 → リセット puts the bar in Default Layout (it
        //   went to the bottom centre) and keeps that frame in all three of the bar's files, as a chosen layout is kept,
        //   and a HUD with no saved frame at all starts there;
        //   fails_when=resetBarFrame or placeStatusBar keeps the bottom centre, or the reset leaves hud-position alone
        //   (which the next launch reads as an earlier version's place, 1240 by 60);
        //   why_new=the reset and the first place were the bottom centre;
        //   seam=settings.perform, as the Settings card's リセット button calls it; a first launch of this program on a folder of
        //   its own (FirstLaunch.swift) for the HUD with no saved frame, its settings saying the layout was applied;
        //   no_claim=a screen other than the main one
        report.test("W39", "位置と幅 → リセット puts the bar in Default Layout, and a HUD with no saved frame starts there") { expect in
            // Arrange: the bar where the last case left it (38 pt high)
            // Act
            settings.perform("bar.reset")
            let reset = hud.panel.frame
            // Assert
            expect.isTrue(same(reset, layoutFrame), found: "the bar at \(reset) after the reset", expected: "Default Layout's frame \(layoutFrame)")
            expect.isTrue(same(savedBarFrame(in: stateDir), reset), found: "the bar's files after the reset: \(savedBarFrame(in: stateDir))",
                          expected: "hud-position, hud-width and hud-height holding the bar's frame \(reset)")
            // Act: a first launch with no saved frame
            let folder = firstLaunchFolder("no-saved-frame", appliedBefore: true, frames: [:])
            let launched = firstLaunch(in: folder)
            // Assert
            expect.isTrue(launched != nil, found: "no report from the first launch (see \(folder))", expected: "its report")
            if let launched {
                expect.isTrue(same(launched.bar, launched.layoutBar), found: "the bar at \(launched.bar)",
                              expected: "Default Layout's frame \(launched.layoutBar) on a launch with no saved frame")
            }
        }
    }

    private func resetClearsTheOtherSurfaces() {
        // Value: protects=issue 14 & issue 22: 位置と幅 → リセット clears the Explainer of the bar without
        //   creating explain-frame when the Explainer is still at its default frame (so it keeps following
        //   display/Dock changes), updates explain-frame when the Explainer already had a saved frame, and
        //   leaves a Mirror the strip does not touch and its file alone;
        //   fails_when=the reset leaves the Explainer under the bar, saves a frame for a default-frame
        //   Explainer, fails to update a saved explain-frame, or rewrites mirror-frame;
        //   why_new=W39 reads the bar alone after the reset;
        //   seam=settings.perform, as the Settings card's リセット button calls it; explain.reset gives the Explainer its default frame;
        //   detail=位置と幅 → リセット moves the Explainer out from under the bar as choosing Default Layout does (its upper
        //   edge to the bar's lower edge, its lower edge kept, `explain-frame` written), and leaves a Mirror the strip
        //   does not touch and its file alone (`HUD.clearSurfaces`, one step for both)
        report.test("W50", "位置と幅 → リセット clears a default-frame Explainer without saving explain-frame, updates a saved one, and leaves an untouched Mirror's file alone") { expect in
            // Arrange: bar low on the screen, Explainer at its default frame (no explain-frame), Mirror untouched
            placeBar(x: home.minX, y: home.minY, width: home.width)
            settings.perform("explain.reset")
            let explainDefaultBefore = hud.explainer.panel.frame
            let screen = NSScreen.main?.frame ?? .zero
            hud.mirror.setFrame(NSRect(x: screen.minX + 40, y: screen.minY + 120, width: 700, height: 400), display: true)
            try? "40,120,700,400".write(toFile: mirrorFramePath, atomically: true, encoding: .utf8)
            // Act (default-frame Explainer)
            settings.perform("bar.reset")
            let bar = hud.panel.frame, explainDefaultAfter = hud.explainer.panel.frame
            // Assert: window cleared, explain-frame still absent, mirror-frame untouched
            expect.isTrue(same(bar, layoutFrame), found: "the bar at \(bar) after the reset", expected: "Default Layout's frame \(layoutFrame)")
            expect.isTrue(explainDefaultAfter.maxY <= bar.minY + 0.5, found: "default Explainer upper edge \(explainDefaultAfter.maxY), bar lower edge \(bar.minY)",
                          expected: "at or under the bar's lower edge")
            expect.equal(explainDefaultAfter.minY, explainDefaultBefore.minY, "default Explainer lower edge kept")
            expect.equal(exists(explainFramePath), false, "explain-frame stays absent for a default-frame Explainer")
            expect.equal(try? String(contentsOfFile: mirrorFramePath, encoding: .utf8), "40,120,700,400", "mirror-frame, byte for byte")
            // Arrange (saved Explainer overlapping the layout strip)
            placeBar(x: home.minX, y: home.minY, width: home.width)
            hud.explainer.place(explainDefaultBefore)
            // Act
            settings.perform("bar.reset")
            let explainSavedAfter = hud.explainer.panel.frame
            let saved = (try? String(contentsOfFile: explainFramePath, encoding: .utf8))?.split(separator: ",").compactMap { Double($0) } ?? []
            // Assert: saved explain-frame updated to match cleared frame
            expect.isTrue(explainSavedAfter.maxY <= bar.minY + 0.5, found: "saved Explainer upper edge \(explainSavedAfter.maxY)",
                          expected: "at or under the bar's lower edge")
            expect.equal(saved.map { CGFloat($0) }, [explainSavedAfter.minX, explainSavedAfter.minY, explainSavedAfter.width, explainSavedAfter.height], "saved explain-frame updated after reset")
        }
    }

    private func noteLeavesTheStrip() {
        // Value: protects=issue 14: a Note that is open when Default Layout is chosen is placed again, so its header and
        //   close button are not left under the bar's strip;
        //   fails_when=the Note is placed only when its own content changes, and keeps its upper edge under the bar;
        //   why_new=no case had a Note open while the layout was chosen;
        //   seam=a note page of the check's own in the scratch folder's explain/ (it reports its height to the HUD as dw's
        //   page does, `{type: "size"}`), note.json written as `dw note` writes it; the layout chosen through the
        //   setting's action, as the Layout row chooses it;
        //   no_claim=dw's own note page and its text (the page stands in for it), a Note the user dragged (it keeps its
        //   top-left corner, under the usable frame's top), and the reset's path into the layout (the same step moves it);
        //   detail=a Note open near the top of the screen when Default Layout is chosen is placed again with its upper
        //   edge at or under the bar's lower edge (`NotePanel.placeAgain`, called by `HUD.clearSurfaces`)
        report.test("W54", "a Note open at the top of the screen when Default Layout is chosen is placed again under the bar") { expect in
            // Arrange: the bar low on the screen, and a Note beside a line near the top of the screen
            placeBar(x: home.minX, y: home.minY, width: home.width)
            try? FileManager.default.createDirectory(atPath: explainDir, withIntermediateDirectories: true)
            let page = """
            <!doctype html><meta charset="utf-8"><body style="margin:0;background:#222"><div style="height:120px"></div>
            <script>window.webkit.messageHandlers.dw.postMessage({type: 'size', id: 'layout-note', height: 120});</script>
            """
            try? page.write(toFile: notePagePath, atomically: true, encoding: .utf8)
            try? "{\"id\": \"layout-note\", \"title\": \"Note\", \"width\": 360, \"anchor\": [120, 40, 200, 20]}"
                .write(toFile: notePath, atomically: true, encoding: .utf8)
            let shown = reach(within: 10) { self.hud.notePanel.panel.isVisible }
            let before = hud.notePanel.panel.frame
            // Act: Default Layout chosen, as the Layout row chooses it
            settings.set("layout.name", 0)
            settings.perform("layout.name")
            let inLayout = reachLayout()
            spin(0.3)
            let bar = hud.panel.frame, note = hud.notePanel.panel.frame
            // Assert
            expect.equal([shown, inLayout], [true, true], "the Note shown, and the bar in the layout")
            expect.isTrue(before.maxY > bar.minY, found: "the Note's upper edge at \(before.maxY) before, the bar's lower edge at \(bar.minY)",
                          expected: "a Note whose upper edge the bar's strip covers once the layout is chosen")
            expect.isTrue(note.maxY <= bar.minY + 0.5, found: "the Note's upper edge at \(note.maxY), the bar's lower edge at \(bar.minY)",
                          expected: "at or under the bar's lower edge")
            // The Note goes, as it goes when dw note --clear removes its file
            try? FileManager.default.removeItem(atPath: notePath)
            reach { !self.hud.notePanel.panel.isVisible }
        }
    }

    private func placedDialogStaysUnderTheBar() {
        // Value: protects=issue 14: a Dialog the user placed right under the bar keeps its upper edge at or under the
        //   bar's lower edge when a longer question makes it taller (it grows down, keeping its side);
        //   fails_when=dialogFrame takes a saved ask-position as it is, so the taller Dialog keeps its lower edge and grows up
        //   into the bar's strip;
        //   why_new=the cases of the layout placed Dialogs of one height only;
        //   seam=ask.json written as `dw ask` writes it, ask-position as a drag leaves it; the HUD's own refresh places the Dialog;
        //   no_claim=a Dialog parked past the screen's edge (it is left there, as before), and the drag itself;
        //   detail=a Dialog placed right under the bar keeps its upper edge at or under the bar's lower edge, and
        //   its side, when a longer question makes it taller (`HUD.dialogFrame`: a Dialog placed under the usable frame's
        //   top grows down)
        report.test("W53", "a Dialog placed right under the bar keeps its upper edge there when a longer question makes it taller") { expect in
            // Arrange: the bar in the layout, a one-line question, and the Dialog dragged right under the bar
            if !hud.isInDefaultLayout {
                settings.perform("layout.name")
                reachLayout()
            }
            let bar = hud.panel.frame
            try? "{\"id\": \"layout-1\", \"text\": \"短い質問\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
            reach(within: 5) { self.hud.dialog.panel.isVisible }
            let short = hud.dialog.panel.frame.height
            let place = NSPoint(x: bar.minX + 200, y: bar.minY - short)
            try? "\(place.x),\(place.y)".write(toFile: dialogPositionPath, atomically: true, encoding: .utf8)
            let placed = reach { self.hud.dialog.panel.frame.origin == place }
            // Act: a question three lines long
            let long = String(repeating: "長い質問の文が三行に折り返されるまで続きます。", count: 5)
            try? "{\"id\": \"layout-2\", \"text\": \"\(long)\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
            let grew = reach(within: 5) { self.hud.dialog.panel.frame.height > short + 20 }
            let dialog = hud.dialog.panel.frame
            // Assert
            expect.equal([placed, grew], [true, true], "the Dialog placed under the bar, and taller for the longer question")
            expect.isTrue(dialog.maxY <= bar.minY + 0.5, found: "the Dialog's upper edge at \(dialog.maxY), the bar's lower edge at \(bar.minY)",
                          expected: "at or under the bar's lower edge")
            expect.equal(dialog.minX, place.x, "the Dialog's left edge (its side kept)")
            // The question goes, and the Dialog follows the bar again
            try? FileManager.default.removeItem(atPath: dialogPath)
            try? FileManager.default.removeItem(atPath: dialogPositionPath)
            reach { !self.hud.dialog.panel.isVisible }
        }
    }

    private func placedDialogStaysUnderTheBarAcrossDismissal() {
        // Value: protects=issue 22 review: removing ask.json between questions (as dw ask does after each answer)
        //   preserves dialog.unparkedOrigin, so a taller follow-up question at a saved ask-position right under the
        //   bar grows down under the bar with OK/キャンセル enabled instead of parking across the bar;
        //   fails_when=updateDialog clears dialog.unparkedOrigin when !exists(dialogPath);
        //   why_new=W53 overwrote ask.json in place without deleting it between questions;
        //   seam=ask.json written, removed, and written again; the HUD's own refresh places the Dialog
        report.test("W85", "a Dialog placed right under the bar still grows down under the bar with buttons enabled on a taller follow-up after ask.json was removed") { expect in
            // Arrange: bar in Default Layout, 1-line question placed right under the bar
            if !hud.isInDefaultLayout {
                settings.perform("layout.name")
                reachLayout()
            }
            let bar = hud.panel.frame
            try? "{\"id\": \"seq-1\", \"text\": \"短い質問\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
            reach(within: 5) { self.hud.dialog.panel.isVisible }
            let short = hud.dialog.panel.frame.height
            let place = NSPoint(x: bar.minX + 200, y: bar.minY - short)
            try? "\(place.x),\(place.y)".write(toFile: dialogPositionPath, atomically: true, encoding: .utf8)
            let placed = reach { self.hud.dialog.panel.frame.origin == place }
            // Act: question 1 answered/dismissed (ask.json removed), then a 3-line follow-up arrives
            try? FileManager.default.removeItem(atPath: dialogPath)
            let dismissed = reach(within: 5) { !self.hud.dialog.panel.isVisible }
            let long = String(repeating: "長い質問の文が三行に折り返されるまで続きます。", count: 5)
            try? "{\"id\": \"seq-2\", \"text\": \"\(long)\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
            let reappeared = reach(within: 5) { self.hud.dialog.panel.isVisible && self.hud.dialog.panel.frame.height > short + 20 }
            let dialog = hud.dialog.panel.frame
            // Assert: grew down under the bar, unparked, buttons enabled
            expect.equal([placed, dismissed, reappeared], [true, true, true], "placed under bar, dismissed, and taller follow-up shown")
            expect.isTrue(dialog.maxY <= bar.minY + 0.5, found: "Dialog maxY \(dialog.maxY), bar minY \(bar.minY)",
                          expected: "follow-up upper edge at or under bar lower edge")
            expect.equal(dialog.minX, place.x, "follow-up keeps its left edge")
            expect.equal([hud.dialog.okButton.isEnabled, hud.dialog.noButton.isEnabled], [true, true], "OK and キャンセル stay enabled (Dialog is not parked)")
            // Clean up
            try? FileManager.default.removeItem(atPath: dialogPath)
            try? FileManager.default.removeItem(atPath: dialogPositionPath)
            reach { !self.hud.dialog.panel.isVisible }
        }
    }

    private func draggedDialogStays() {
        // Value: protects=issue 84, the approval prompt covered the title of the page being read: it followed the bar and
        //   could not be moved. Its left part is the Dialog's Grip; a Dialog moved there is kept in ask-position at the
        //   HUD's next refresh, stays where it was put, and the next question opens there;
        //   fails_when=the left part of the Dialog is no Grip (a label or a button takes the press), updateDialog takes
        //   the moved Dialog back to the bar, or writes no ask-position, or a new question opens by the bar again;
        //   why_new=W53 writes ask-position itself (its no_claim: the drag);
        //   seam=the Dialog's own hitTest 10 pt from its left edge; the window's origin set as a drag of the window server
        //   leaves it (DialogGrip calls performDrag, which returns at once); ask.json written as dw ask writes it;
        //   no_claim=the drag by the real pointer, and the reset in the settings (W80 and W81 rewrite ask-position)
        report.test("W119", "a Dialog dragged by its left part stays where it was put, and the next question opens there") { expect in
            // Arrange: no saved place, a question by the bar
            try? FileManager.default.removeItem(atPath: dialogPositionPath)
            hud.resetDialogPosition()
            try? "{\"id\": \"drag-1\", \"text\": \"確認の質問\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
            let opened = reach(within: 5) { self.hud.dialog.panel.isVisible && self.hud.dialog.id == "drag-1" }
            let dialog = hud.dialog.panel.frame
            guard let screen = NSScreen.main else {
                expect.isTrue(false, found: "no display", expected: "the built-in display")
                return
            }
            let usable = hud.usableFrame(of: screen)
            // Act: what a press 10 pt from the Dialog's left edge reaches
            let root = hud.dialog.panel.contentView
            root?.layoutSubtreeIfNeeded()
            let press = NSPoint(x: 10, y: dialog.height / 2)
            let pressed = root.flatMap { $0.hitTest($0.superview?.convert(press, from: nil) ?? press) }
            // Act: the Dialog moved to the middle of the screen, as the window server's drag leaves it
            let target = NSPoint(x: (usable.midX - dialog.width / 2).rounded(), y: (usable.midY - dialog.height / 2).rounded())
            hud.dialog.panel.setFrameOrigin(target)
            let kept = reach { self.hud.savedAskOrigin().map { abs($0.x - target.x) <= 1 && abs($0.y - target.y) <= 1 } ?? false }
            spin(0.3)
            let stayed = hud.dialog.panel.frame.origin
            // Act: the question answered, and the next one
            try? FileManager.default.removeItem(atPath: dialogPath)
            reach { !self.hud.dialog.panel.isVisible }
            try? "{\"id\": \"drag-2\", \"text\": \"次の質問\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
            let reopened = reach(within: 5) { self.hud.dialog.panel.isVisible && self.hud.dialog.id == "drag-2" }
            let next = hud.dialog.panel.frame.origin
            // Assert
            expect.equal(opened, true, "the first question's Dialog came up")
            expect.isTrue(pressed.map { $0 === hud.dialog.grip || $0.isDescendant(of: hud.dialog.grip) } ?? false,
                          found: "\(String(describing: pressed.map { type(of: $0) })) 10 pt from the Dialog's left edge", expected: "the Dialog's Grip (DialogGrip)")
            expect.equal(kept, true, "ask-position holds the place the Dialog was moved to")
            expect.isTrue(abs(stayed.x - target.x) <= 1 && abs(stayed.y - target.y) <= 1, found: "the Dialog at \(stayed) after a refresh",
                          expected: "where it was put, \(target)")
            expect.equal(reopened, true, "the next question's Dialog came up")
            expect.isTrue(abs(next.x - target.x) <= 1 && abs(next.y - target.y) <= 1, found: "the next Dialog at \(next)", expected: "where the last one was put, \(target)")
            // The Dialog follows the bar again
            try? FileManager.default.removeItem(atPath: dialogPath)
            try? FileManager.default.removeItem(atPath: dialogPositionPath)
            hud.resetDialogPosition()
            reach { !self.hud.dialog.panel.isVisible }
        }
    }

    private func settingsCardOnTheScreen() {
        // Value: protects=issue 84, the settings card opened outside the screen: it always opened above the bar, and the
        //   bar sat at the top. With the bar at the top of the screen the Dialog opens under it, whole inside the usable
        //   frame; with the bar low on the screen, above it;
        //   fails_when=SettingsCard.place puts the card above the bar whatever room there is (off the screen's top), or
        //   lets it out of the usable frame;
        //   why_new=U62 runs popupFrame through a code preview's frame, not the settings card's own call;
        //   seam=the Settings card opened and closed by its toggle, as the settings button calls it; its window found through its
        //   list of rows; the bar placed by dw stage's place request;
        //   no_claim=a bar on a second display, and the Dialog's height (it shrinks to the room it has)
        report.test("W121", "the settings card opens under a bar at the top of the screen and above a bar low on it, whole on the screen") { expect in
            /// Open the Dialog, read its frame and the bar's, and close it.
            func dialogBesideTheBar() -> (dialog: NSRect, bar: NSRect, usable: NSRect)? {
                hud.settingsCard.toggle()
                guard reach(within: 2, { self.hud.settingsCard.isOpen }), let window = hud.settingsCard.list?.window else { return nil }
                spin(0.3)
                guard let screen = NSScreen.main else { return nil }
                let read = (window.frame, hud.panel.frame, hud.usableFrame(of: screen))
                hud.settingsCard.toggle()
                reach(within: 2) { !self.hud.settingsCard.isOpen }
                return read
            }
            /// True when a frame lies whole inside another, within half a point.
            func inside(_ frame: NSRect, _ area: NSRect) -> Bool {
                frame.minX >= area.minX - 0.5 && frame.maxX <= area.maxX + 0.5 && frame.minY >= area.minY - 0.5 && frame.maxY <= area.maxY + 0.5
            }
            // Arrange & Act: no Dialog open, and the bar in Default Layout, at the top of the screen
            hud.settingsCard.dismiss()
            if !hud.isInDefaultLayout {
                settings.perform("layout.name")
                reachLayout()
            }
            let atTheTop = dialogBesideTheBar()
            // Arrange & Act: the bar low on the screen
            placeBar(x: home.minX, y: home.minY, width: home.width)
            let low = dialogBesideTheBar()
            // Assert
            if let atTheTop {
                expect.isTrue(inside(atTheTop.dialog, atTheTop.usable), found: "the Dialog at \(atTheTop.dialog) with the bar at the top",
                              expected: "inside the usable frame \(atTheTop.usable)")
                expect.isTrue(atTheTop.dialog.maxY <= atTheTop.bar.minY + 0.5, found: "the Dialog's upper edge at \(atTheTop.dialog.maxY), the bar's lower edge at \(atTheTop.bar.minY)",
                              expected: "under the bar")
            } else {
                expect.isTrue(false, found: "no settings card with the bar at the top", expected: "the card open")
            }
            if let low {
                expect.isTrue(inside(low.dialog, low.usable), found: "the Dialog at \(low.dialog) with the bar low", expected: "inside the usable frame \(low.usable)")
                expect.isTrue(low.dialog.minY >= low.bar.maxY - 0.5, found: "the Dialog's lower edge at \(low.dialog.minY), the bar's upper edge at \(low.bar.maxY)",
                              expected: "above the bar")
            } else {
                expect.isTrue(false, found: "no settings card with the bar low", expected: "the card open")
            }
            // The bar back in the layout, as the next cases expect it
            settings.perform("layout.name")
            reachLayout()
        }

        // Value: protects=every title of the settings card can be read whole: a long one takes a second line, and the card
        //   is as high as its rows;
        //   fails_when=a row cuts its title off again, and with it what the switch does (three did: the code preview's, the
        //   notch's and the key display's), a second line lies over the next row, or a title that fits stands beside its
        //   switch with the height of two lines;
        //   why_new=no case read the rows' titles; seam=the Settings card opened by its toggle, its text fields measured with their
        //   own font at the width they got; no_claim=a system font of another width
        report.test("W358", "the settings card shows every setting's title whole, on a second line when it is long") { expect in
            // Arrange & Act
            hud.settingsCard.dismiss()
            hud.settingsCard.toggle()
            reach(within: 2) { self.hud.settingsCard.isOpen }
            spin(0.3)
            // Assert
            var missing: [String] = [], cut: [String] = [], loose: [String] = [], twoLines = 0
            for setting in SettingsStore.registry where setting.isListed {
                guard let row = hud.settingsCard.list?.row(setting.id), let title = views(NSTextField.self, in: row).first(where: { $0.stringValue == setting.title }) else {
                    missing.append(setting.title)
                    continue
                }
                // A text field keeps 2 pt free on each side of its text
                let needed = NSAttributedString(string: title.stringValue, attributes: [.font: title.font ?? NSFont.systemFont(ofSize: 13)])
                    .boundingRect(with: NSSize(width: title.bounds.width - 4, height: 1000), options: [.usesLineFragmentOrigin, .usesFontLeading]).height
                if needed > title.bounds.height + 1 || !row.bounds.insetBy(dx: -0.5, dy: -0.5).contains(title.convert(title.bounds, to: row)) { cut.append(setting.title) }
                if needed > 24 { twoLines += 1 } else if title.bounds.height > 24 { loose.append(setting.title) }
            }
            expect.equal(missing, [], "titles the Settings card does not show")
            expect.equal(cut, [], "titles cut off")
            expect.equal(loose, [], "titles of one line with the height of two")
            expect.isTrue(twoLines > 0, found: "no title of two lines", expected: "the longest ones on two")
            hud.settingsCard.toggle()
            reach(within: 2) { !self.hud.settingsCard.isOpen }
        }
    }

    /// W495 and W496: the settings card's scroll bar and the distances of its rows (issue 353).
    private func settingsCardRows() {
        /// The card open with one kind of scroll bar, its list laid out for it.
        func opened(_ style: NSScroller.Style) -> (list: SettingsList, scroll: NSScrollView, root: NSView)? {
            if !hud.settingsCard.isOpen { hud.settingsCard.toggle() }
            guard reach(within: 2, { self.hud.settingsCard.isOpen }), let list = hud.settingsCard.list, let scroll = list.enclosingScrollView,
                  let root = list.window?.contentView else { return nil }
            scroll.scrollerStyle = style
            spin(0.3)
            return (list, scroll, root)
        }
        /// Close the card, with the kind of scroll bar this Mac shows.
        func close() {
            hud.settingsCard.list?.enclosingScrollView?.scrollerStyle = NSScroller.preferredScrollerStyle
            hud.settingsCard.dismiss()
        }
        /// The title, the value and the control of a row.
        func parts(_ row: SettingRow) -> [NSView] {
            let found: [[NSView]] = [views(NSTextField.self, in: row), views(HUDSwitch.self, in: row), views(NSSlider.self, in: row),
                                     views(NSButton.self, in: row), views(ShortcutRecorder.self, in: row)]
            return found.flatMap { $0 }
        }
        /// True for a row whose title takes a second line.
        func isTwoLines(_ row: SettingRow) -> Bool { views(NSTextField.self, in: row).contains { $0.bounds.height > 24 } }

        // Value: protects=issue 353: every switch, slider, button, value and title of the settings card can be seen and pressed
        //   while the scroll bar shows, the one that floats over the list and the one that has a place of its own;
        //   fails_when=the rows reach under the scroll bar (47 of 101 parts lay under it);
        //   seam=the scroll view's own scrollerStyle, which System Settings → Appearance → Show scroll bars sets for a user;
        //   no_claim=the scroll bar as drawn, and a press on it
        report.test("W495", "no title, value or control of the settings card lies under its scroll bar, whichever kind of scroll bar shows") { expect in
            var widths: [CGFloat] = []
            for (name, style) in [("over the list", NSScroller.Style.overlay), ("beside the list", .legacy)] {
                // Arrange & Act
                guard let card = opened(style), let scroller = card.scroll.verticalScroller else {
                    expect.isTrue(false, found: "no scroll bar in the card", expected: "one \(name)")
                    continue
                }
                let strip = scroller.convert(scroller.bounds, to: card.root)
                let rows = SettingsStore.registry.compactMap { card.list.row($0.id) }
                let under = rows.filter { row in
                    parts(row).contains { part in
                        let frame = part.convert(part.bounds, to: card.root)
                        return frame.maxX > strip.minX && frame.minX < strip.maxX
                    }
                }
                widths.append(card.list.frame.width)
                // Assert
                expect.equal(card.scroll.scrollerStyle, style, "the kind of scroll bar")
                expect.isTrue(strip.width >= 10, found: "a scroll bar of \(strip.width) pt", expected: "one with a place, \(name)")
                expect.equal(rows.count, SettingsStore.registry.filter(\.isListed).count, "rows read")
                expect.equal(under.map(\.setting.title), [], "rows with a part under the scroll bar \(name)")
            }
            expect.equal(Set(widths).count, 1, "widths of the list with the two kinds, \(widths)")
            close()
        }

        // Value: protects=issue 353: the eye runs down the settings card at one pace and sees where a group begins, on a card
        //   that stays small;
        //   fails_when=a slider's row is thinner than a switch's, a heading stands as near to the group above as to its own,
        //   the card or its list grows past its limit, or more than one title takes a second line;
        //   seam=the frames of the real card; no_claim=how it looks (the pictures of the pull request)
        report.test("W496", "the rows of the settings card keep one distance whatever they hold, and a heading stands nearer to its own group") { expect in
            // Arrange & Act
            guard let card = opened(.overlay) else { return expect.isTrue(false, found: "no settings card", expected: "the card open") }
            let shown = card.list.arrangedSubviews
            var pitches: Set<Double> = [], above: [Double] = [], below: [Double] = []
            for (upper, lower) in zip(shown, shown.dropFirst()) {
                let one = upper.convert(upper.bounds, to: card.root), next = lower.convert(lower.bounds, to: card.root)
                let gap = Double(one.minY - next.maxY)
                if upper is NSTextField { below.append(gap) }
                if lower is NSTextField { above.append(gap) }
                if let first = upper as? SettingRow, let second = lower as? SettingRow, !isTwoLines(first), !isTwoLines(second) {
                    pitches.insert((Double(one.midY - next.midY) * 2).rounded() / 2)
                }
            }
            let cardTitle = views(NSTextField.self, in: card.root).first { $0.stringValue == "Settings card" }
            let underTitle = cardTitle.flatMap { title in
                shown.first.map { Double(title.convert(title.bounds, to: card.root).minY - $0.convert($0.bounds, to: card.root).maxY) }
            }
            let folded = shown.compactMap { $0 as? SettingRow }.filter(isTwoLines).map(\.setting.title)
            // Assert
            expect.equal(pitches.count, 1, "distances from one row's middle to the next \(pitches.sorted())")
            expect.isTrue(pitches.allSatisfy { (30...34).contains($0) }, found: "rows \(pitches.sorted()) pt apart", expected: "30 to 34")
            expect.equal([above.count, below.count], [SettingsStore.sections.count - 1, SettingsStore.sections.count], "headings with a group above and below")
            expect.isTrue(above.allSatisfy { $0 >= 20 }, found: "\(above) pt over the headings", expected: "20 or more")
            expect.isTrue((underTitle ?? 0) >= 20, found: "the first heading \(underTitle ?? 0) pt under the card's title", expected: "20 or more")
            expect.isTrue(below.allSatisfy { $0 <= 8 }, found: "\(below) pt under the headings", expected: "8 or less")
            expect.isTrue(card.root.bounds.width <= 400, found: "a card of \(card.root.bounds.width) pt", expected: "400 or less")
            // 1,700 pt for the 44 rows of issue 353, and one row's distance for each that came after
            let most = 1700 + 32 * CGFloat(SettingsStore.registry.filter(\.isListed).count - 44)
            expect.isTrue(card.list.frame.height <= most, found: "a list of \(card.list.frame.height) pt", expected: "\(most) or less")
            expect.isTrue(folded.count <= 1, found: "\(folded) on two lines", expected: "one title at most")
            close()
        }
    }

    private func clearSurfacesMirrorAndDialog() {
        // Value: protects=issue 22: applying Default Layout clears an overlapping saved Mirror (updating
        //   mirror-frame), leaves a default-frame Mirror unsaved, and clears a placed Dialog (rewriting
        //   ask-position, updating dialog.placedOrigin, and guarding updateDialog while isMovingSurfaces);
        //   fails_when=clearSurfaces skips Mirror or Dialog, mistreats animated steps as a user drag,
        //   or creates mirror-frame for a default-frame Mirror;
        //   seam=settings.perform("layout.name") with real HUD panels and files
        report.test("W80", "applying Default Layout clears a saved Mirror and a placed Dialog (ask-position, dialog.placedOrigin, moving guard) without saving a default-frame Mirror") { expect in
            // Arrange: bar low on screen; saved Mirror overlapping layout strip; open Dialog placed under strip
            placeBar(x: home.minX, y: home.minY, width: home.width)
            let targetBar = layoutFrame
            let mirrorBefore = NSRect(x: targetBar.minX + 100, y: targetBar.minY - 300, width: 600, height: 320)
            hud.suppressMirrorMoveSave = true
            hud.mirror.setFrame(mirrorBefore, display: true)
            hud.suppressMirrorMoveSave = false
            hud.saveMirrorFrame()
            try? "{\"id\": \"clear-ask\", \"text\": \"確認カード\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
            reach(within: 5) { self.hud.dialog.panel.isVisible }
            let dialogH = hud.dialog.panel.frame.height
            let dialogStart = NSPoint(x: targetBar.minX + 160, y: targetBar.minY - dialogH + 16)
            try? "\(dialogStart.x),\(dialogStart.y)".write(toFile: dialogPositionPath, atomically: true, encoding: .utf8)
            reach { abs(self.hud.dialog.panel.frame.origin.y - dialogStart.y) <= 1 }
            // Act: apply Default Layout; call updateDialog during the move to exercise the isMovingSurfaces guard
            settings.perform("layout.name")
            if hud.isMovingSurfaces { hud.updateDialog() }
            let arrived = reachLayout()
            let bar = hud.panel.frame
            let mirrorAfter = hud.mirror.frame
            let dialogAfter = hud.dialog.panel.frame
            let savedMirror = (try? String(contentsOfFile: mirrorFramePath, encoding: .utf8))?.split(separator: ",").compactMap { Double($0) } ?? []
            let savedAsk = hud.savedAskOrigin()
            // Assert: saved Mirror cleared & updated
            expect.equal(arrived, true, "bar reached Default Layout")
            expect.isTrue(mirrorAfter.maxY <= bar.minY + 0.5, found: "Mirror maxY \(mirrorAfter.maxY), bar minY \(bar.minY)",
                          expected: "Mirror upper edge at or under bar lower edge")
            expect.equal(savedMirror.map { CGFloat($0) }, [mirrorAfter.minX, mirrorAfter.minY, mirrorAfter.width, mirrorAfter.height], "mirror-frame updated")
            // Assert: Dialog cleared, ask-position rewritten, dialog.placedOrigin synced
            expect.isTrue(dialogAfter.maxY <= bar.minY + 0.5, found: "Dialog maxY \(dialogAfter.maxY), bar minY \(bar.minY)",
                          expected: "Dialog upper edge at or under bar lower edge")
            expect.isTrue(savedAsk.map { abs($0.y - dialogAfter.minY) <= 1 && abs($0.x - dialogStart.x) <= 1 } ?? false,
                          found: "ask-position \(String(describing: savedAsk)), Dialog \(dialogAfter)", expected: "ask-position rewritten to cleared origin")
            expect.isTrue(hud.dialog.placedOrigin.map { abs($0.y - dialogAfter.minY) <= 1 && abs($0.x - dialogAfter.minX) <= 1 } ?? false,
                          found: "dialog.placedOrigin \(String(describing: hud.dialog.placedOrigin))", expected: "dialog.placedOrigin matches cleared origin")
            // Arrange & Act: default-frame Mirror (no mirror-frame) must NOT have mirror-frame created when layout applies
            placeBar(x: home.minX, y: home.minY, width: home.width)
            settings.perform("mirror.reset")
            settings.perform("layout.name")
            let arrived2 = reachLayout()
            expect.equal(arrived2, true, "bar reached Default Layout a second time")
            expect.equal(exists(mirrorFramePath), false, "mirror-frame stays absent for a default-frame Mirror")
            // Clean up
            try? FileManager.default.removeItem(atPath: dialogPath)
            try? FileManager.default.removeItem(atPath: dialogPositionPath)
            reach { !self.hud.dialog.panel.isVisible }
        }
    }

    private func surfacesAndDragsUnderTheBar() {
        // Value: protects=issue 22: under Default Layout, Explainer reset, Explainer/Mirror resizes, KeyDisplay,
        //   dragged Explainer/Mirror/Note releases, dragging the bar back into Default Layout, and SettingsStore
        //   preservation of unparseable settings.json all hold their invariants;
        //   fails_when=resizes or dragged surfaces stay under the bar, bar dragged back does not clear surfaces,
        //   KeyDisplay overlaps the bar, or SettingsStore overwrites corrupt settings.json without keeping it aside;
        //   seam=real HUD panels, resize/drag handlers, and isolated SettingsStore scratch folder;
        //   detail=under Default Layout the surfaces keep clear of the bar after resizes, the Explainer's reset, the
        //   Key display (`KeyDisplay`), drags and the bar dragged back into the layout, and a `settings.json` that does
        //   not parse is kept aside before it is written again
        report.test("W81", "under Default Layout, resizes, Explainer reset, KeyDisplay, dragged surfaces, bar re-entry and corrupt settings.json backup hold") { expect in
            // Arrange: bar in Default Layout
            if !hud.isInDefaultLayout {
                settings.perform("layout.name")
                reachLayout()
            }
            let bar = hud.panel.frame
            // Act & Assert 1: Explainer reset under the bar (and no explain-frame saved)
            settings.perform("explain.reset")
            expect.isTrue(hud.explainer.panel.frame.maxY <= bar.minY + 0.5,
                          found: "reset Explainer maxY \(hud.explainer.panel.frame.maxY), bar minY \(bar.minY)",
                          expected: "Explainer reset at or under bar")
            expect.equal(exists(explainFramePath), false, "explain-frame absent after explain.reset")
            // Act & Assert 2: Explainer and Mirror resizes clamped under bar
            let exBefore = hud.explainer.panel.frame
            hud.explainer.resize(to: NSRect(x: exBefore.minX, y: exBefore.minY, width: exBefore.width, height: exBefore.height + 100))
            expect.isTrue(hud.explainer.panel.frame.maxY <= bar.minY + 0.5,
                          found: "resized Explainer maxY \(hud.explainer.panel.frame.maxY)", expected: "<= \(bar.minY)")
            let miBefore = hud.mirror.frame
            hud.resizeMirror(to: NSRect(x: miBefore.minX, y: miBefore.minY, width: miBefore.width, height: miBefore.height + 100))
            expect.isTrue(hud.mirror.frame.maxY <= bar.minY + 0.5,
                          found: "resized Mirror maxY \(hud.mirror.frame.maxY)", expected: "<= \(bar.minY)")
            // Act & Assert 3: Dragged Explainer and Mirror released over the bar are held under it
            hud.explainer.panel.setFrameOrigin(NSPoint(x: exBefore.minX, y: bar.minY - 200))
            expect.isTrue(hud.explainer.panel.frame.maxY <= bar.minY + 0.5,
                          found: "dragged Explainer maxY \(hud.explainer.panel.frame.maxY)", expected: "held <= \(bar.minY)")
            hud.mirror.setFrameOrigin(NSPoint(x: miBefore.minX, y: bar.minY - 120))
            expect.isTrue(hud.mirror.frame.maxY <= bar.minY + 0.5,
                          found: "dragged Mirror maxY \(hud.mirror.frame.maxY)", expected: "held <= \(bar.minY)")
            // Act & Assert 4: Dragging the bar out and back into Default Layout clears overlapping Explainer
            hud.panel.setFrameOrigin(NSPoint(x: bar.minX, y: bar.minY - 120))
            reach { !self.hud.isInDefaultLayout }
            hud.explainer.place(NSRect(x: exBefore.minX, y: exBefore.minY, width: exBefore.width, height: bar.maxY - exBefore.minY))
            hud.panel.setFrameOrigin(bar.origin)
            reach { self.hud.isInDefaultLayout }
            expect.isTrue(hud.explainer.panel.frame.maxY <= bar.minY + 0.5,
                          found: "Explainer maxY \(hud.explainer.panel.frame.maxY) after bar dragged back into layout",
                          expected: "cleared <= \(bar.minY)")
            // Act & Assert 5: KeyDisplay stays inside usable frame under the bar
            settings.set("keycast.show", 1)
            try? "\(Int(Date().timeIntervalSince1970))\tcmd+v\n".write(toFile: keyCastPath, atomically: true, encoding: .utf8)
            let keyShown = reach(within: 3) { self.hud.keyDisplay.panel.isVisible }
            expect.equal(keyShown, true, "KeyDisplay shown under Default Layout")
            expect.isTrue(hud.keyDisplay.panel.frame.maxY <= bar.minY + 0.5,
                          found: "KeyDisplay maxY \(hud.keyDisplay.panel.frame.maxY), bar minY \(bar.minY)",
                          expected: "KeyDisplay under the bar")
            hud.keyDisplay.hide()
            settings.set("keycast.show", 0)
            // Act & Assert 6: SettingsStore keeps an unparseable settings.json aside before first save
            let corruptDir = "\(scratch)/corrupt-settings-unit"
            try? FileManager.default.createDirectory(atPath: corruptDir, withIntermediateDirectories: true)
            let rawCorrupt = "{ \"mirror.zoom\": 1.8, broken"
            try? rawCorrupt.write(toFile: "\(corruptDir)/settings.json", atomically: true, encoding: .utf8)
            let corruptStore = SettingsStore(stateDir: corruptDir)
            expect.equal(corruptStore.unparseableOnLoad, true, "unparseable settings.json flagged on load")
            corruptStore.set("bar.flash", 0)
            expect.equal(try? String(contentsOfFile: "\(corruptDir)/settings.json.broken", encoding: .utf8), rawCorrupt,
                         "unparseable settings.json kept aside at settings.json.broken before first save")
            // Clean up
            try? FileManager.default.removeItem(atPath: keyCastPath)
        }
    }

    // MARK: turning it off (issue 75)

    /// Open the settings card and choose an item of the `Layout` menu, as a click on it does.
    ///
    /// @returns False when the Dialog did not open or the item is missing.
    @discardableResult
    func chooseInCard(_ name: String) -> Bool {
        if !hud.settingsCard.isOpen { hud.toggleSettings() }
        guard reach({ self.hud.settingsCard.isOpen }) else { return false }
        return chooseLayout(name)
    }

    /// Choose Default Layout in the Dialog and wait until the bar is in it.
    @discardableResult
    func applyFromMenu() -> Bool { chooseInCard("Default Layout") && reachLayout() }

    /// Choose 解除（前の配置に戻す） in the Dialog and wait until the bar has left the layout and nothing moves.
    @discardableResult
    func turnOffFromMenu() -> Bool { chooseInCard(Self.offItem) && reach { !self.hud.isMovingSurfaces && !self.hud.isInDefaultLayout } }

    /// The frames of the four surfaces a layout moves: the bar, the Explainer, the Mirror and the Dialog.
    var surfaceFrames: [NSRect] { [hud.panel.frame, hud.explainer.panel.frame, hud.mirror.frame, hud.dialog.panel.frame] }

    /// W72 to W79, W215, W216 and W287 cover the menu action 解除（前の配置に戻す） and its retry; W526 a bar dragged
    /// near the top of the screen.
    func turningTheLayoutOff() {
        turnedOffPutsTheSurfacesBack()
        checkedItemAppliesAgain()
        applyAndTurnOffTwice()
        turnedOffAfterRelaunch()
        turnedOffAfterFirstLaunch()
        draggedInWithNoSet()
        dragRestingBeforeRelease()
        draggedNearTheTop()
        restoreDefaultSurfaces()
    }

    /// Exercise the settings menu with no saved surface geometry and then with a blocked frame file.
    /// The acting check runs this after its earlier restore cases so their kept sets stay intact.
    func restoreDefaultSurfaces() {
        // Value: protects=issue 83: the default surfaces travel with the bar in a single move;
        //   fails_when=the default frames first appear in the completion handler; no_claim=the ease-out's curve;
        //   detail=the Explainer, Mirror and Dialog without kept frames move with the Status bar in one animation
        //   and stay within 2 pt of their targets afterwards
        report.test("W215", "解除 moves the default Explainer, Mirror and Dialog with the bar, with no jump at the end") { expect in
            // Arrange
            guard let screen = NSScreen.main else {
                expect.isTrue(false, found: "no display", expected: "the main display")
                return
            }
            for path in [layoutLastDir, layoutBeforeDir, explainFramePath, mirrorFramePath, dialogPositionPath] {
                try? FileManager.default.removeItem(atPath: path)
            }
            _ = hud.applyLayout(animated: false)
            hud.explainer.reapplyDefaultFrame()
            hud.reapplyDefaultMirrorFrame()
            try? #"{"id":"layout-default-dialog","text":"確認カード"}"#.write(toFile: dialogPath, atomically: true, encoding: .utf8)
            defer { try? FileManager.default.removeItem(atPath: dialogPath) }
            expect.equal(reach { self.hud.dialog.panel.isVisible }, true, "the Dialog is visible")
            spin(0.2)
            let before = surfaceFrames
            // Act
            var observations: [[NSRect]] = []
            var deadline = Date.distantFuture
            // Listen before the menu action. Ignore changes outside the animation, including the final refresh.
            let stopObserving = observeLayoutFrames(of: [hud.panel, hud.explainer.panel, hud.mirror, hud.dialog.panel]) {
                if self.hud.isMovingSurfaces && Date() < deadline { observations.append(self.surfaceFrames) }
            }
            expect.equal(chooseInCard(Self.offItem), true, "the Layout menu has 解除")
            deadline = Date().addingTimeInterval(3)
            while hud.isMovingSurfaces && Date() < deadline {
                observations.append(surfaceFrames)
                spin(0.01)
            }
            stopObserving()
            let atEnd = surfaceFrames
            spin(0.35)
            let after = surfaceFrames
            // Assert
            expect.equal(hud.isInDefaultLayout, false, "the bar left Default Layout")
            expect.near(Double(after[1].maxY), Double(screen.visibleFrame.maxY), within: 1, "the Explainer reaches its default upper edge")
            expect.near(Double(after[2].maxY), Double(min(screen.frame.maxY - 33, screen.visibleFrame.maxY)), within: 1, "the Mirror reaches its default upper edge")
            for (i, name) in ["Status bar", "Explainer", "Mirror", "Dialog"].enumerated() {
                let final = after[i]
                for (edge, value) in [(atEnd[i].minX, final.minX), (atEnd[i].minY, final.minY), (atEnd[i].maxX, final.maxX), (atEnd[i].maxY, final.maxY)] {
                    expect.near(Double(edge), Double(value), within: 2, "\(name) stayed put after 解除")
                }
                if !same(before[i], final) {
                    let moved = observations.contains { !same($0[i], before[i]) && !same($0[i], final) }
                    expect.isTrue(moved, found: "\(name) from \(before[i]) directly to \(final)", expected: "an intermediate frame while the bar moves")
                }
            }
        }

        // Value: protects=issue 83: a failed frame write is visible and can be retried after the bar moved;
        //   fails_when=the HUD claims success or disables 解除; no_claim=how a disk becomes full
        report.test("W216", "a failed 解除 names the file on the bar, announces the failure and leaves the menu ready to retry") { expect in
            // Arrange: a directory blocks the atomic write even on a runner that can write read-only files.
            let fm = FileManager.default
            hud.saveBarFrame()
            expect.equal(applyFromMenu(), true, "Default Layout applied")
            let original = frameFiles(in: layoutLastDir)
            try? fm.removeItem(atPath: widthPath)
            try? fm.createDirectory(atPath: widthPath, withIntermediateDirectories: false)
            let spokenBefore = spoken.count
            // Act
            expect.equal(turnOffFromMenu(), true, "the bar moved out of the layout")
            let failure = "前の配置に戻せませんでした（hud-width）。Settings card → Layout からもう一度 解除 できます"
            let shown = reach { self.hud.sentenceLabel.stringValue == failure }
            // Assert
            expect.isTrue(shown, found: hud.sentenceLabel.stringValue, expected: failure)
            expect.equal(hud.lastSymbol, "exclamationmark.triangle.fill", "the failure symbol")
            let heard = spoken.dropFirst(spokenBefore)
            expect.equal(heard.filter { $0 == "前の配置に戻せませんでした" }.count, 1, "one failure announcement")
            expect.equal(heard.contains(Self.offSpoken), false, "no success announcement")
            hud.toggleSettings()
            reach { self.hud.settingsCard.isOpen }
            expect.equal(layoutOffItem?.isEnabled, true, "解除 stays enabled")
            try? fm.removeItem(atPath: widthPath)
            expect.equal(turnOffFromMenu(), true, "retry after the destination becomes writable")
            expect.equal(reach { self.hud.sentenceLabel.stringValue == Self.offLine }, true, "successful retry")
            expect.equal(exists("\(stateDir)/layout-restore-pending"), false, "the retry cleared its marker")
            expect.equal(frameFiles(in: stateDir), original, "all frame files restored")
            hud.toggleSettings()
            reach { self.hud.settingsCard.isOpen }
            expect.equal(layoutOffItem?.isEnabled, false, "解除 disabled after success")
            hud.toggleSettings()

            // After another failed restore, choose Default Layout instead of retrying 解除.
            expect.equal(applyFromMenu(), true, "apply before a second blocked restore")
            let kept = frameFiles(in: layoutLastDir)
            try? fm.removeItem(atPath: widthPath)
            try? fm.createDirectory(atPath: widthPath, withIntermediateDirectories: false)
            expect.equal(turnOffFromMenu(), true, "leave the layout with a blocked width")
            expect.equal(reach { self.hud.sentenceLabel.stringValue == failure }, true, "the second write failed")
            try? fm.removeItem(atPath: widthPath)
            expect.equal(applyFromMenu(), true, "reapply after fixing the blocked file")
            expect.equal(exists("\(stateDir)/layout-restore-pending"), false, "applying the layout cleared the retry")
            expect.equal(frameFiles(in: layoutLastDir), kept, "reapplying keeps the original frames")

            // Dragging the bar out again makes a new set of frames for the next 解除.
            let dragged = hud.panel.frame.offsetBy(dx: 0, dy: -100)
            hud.panel.setFrameOrigin(dragged.origin)
            expect.equal(reach { self.layoutFile != nil && self.layoutFile?["top"] == nil }, true, "the drag left the layout")
            expect.equal(applyFromMenu(), true, "apply after dragging")
            expect.equal(turnOffFromMenu(), true, "restore the dragged frame")
            expect.isTrue(same(hud.panel.frame, dragged), found: "\(hud.panel.frame)", expected: "\(dragged)")
        }
    }

    private func turnedOffPutsTheSurfacesBack() {
        var w72 = Expectation(), w73 = Expectation()
        // W72. Value: protects=issue 75: with the bar in Default Layout, 解除（前の配置に戻す） closes the settings card and
        //   moves the bar, the Explainer, the Mirror and a placed Dialog back to the frames they had before the layout
        //   was chosen in the menu, in steps within 0.3 s; the choice kept the six frame files
        //   in layout-last/ with its mark .kept first, and the files are written back as they were kept; hud-layout is
        //   removed and layout.json has no top; the status line says Default Layout を解除しました（Settings card → Layout） and
        //   VoiceOver hears Default Layout を解除しました;
        //   fails_when=the menu has no such item, the layout keeps no frames to return to, a surface stays where the layout
        //   put it, a file keeps the layout's frame, hud-layout or top stays (the next launch or dw stage would put things
        //   under a bar that is no longer there), or nothing tells the user what happened;
        //   why_new=nothing turned the layout off before: the menu could only apply it;
        //   seam=the HUD's own toggleSettings opens the Settings card; the items are chosen with the menu's performActionForItem, as a
        //   click calls it; the frames saved as a drag, a resize and dw ask leave them; the check holds the voice;
        //   no_claim=the menu drawn and clicked with the real pointer, and the ease-out's curve
        // W73. Value: protects=issue 75: with no failed write pending, 解除（前の配置に戻す） follows the bar: disabled
        //   with the bar out of it, enabled once the layout is applied, disabled again once it is turned off;
        //   fails_when=the item is enabled with nothing to turn off, or stays disabled with the bar in the layout;
        //   why_new=the item is new;
        //   seam=the item's own isEnabled, which a click obeys;
        //   no_claim=how a disabled item is drawn, and what VoiceOver says of it
        // Arrange: the bar out of the layout, 60 pt high; an Explainer, a Mirror and a placed Dialog, each with a saved
        // frame that the layout's strip covers
        let screen = NSScreen.main?.frame ?? .zero, visible = NSScreen.main?.visibleFrame ?? .zero
        let target = layoutFrame
        placeBar(x: home.minX, y: home.minY, width: home.width)
        hud.resizeBarHeight(to: NSRect(x: home.minX, y: home.minY, width: home.width, height: 60))
        hud.explainer.place(NSRect(x: visible.maxX - 700, y: visible.minY, width: 700, height: visible.height))
        hud.suppressMirrorMoveSave = true
        hud.mirror.setFrame(NSRect(x: screen.minX + 100, y: visible.maxY - 320, width: 600, height: 320), display: true)
        hud.suppressMirrorMoveSave = false
        hud.saveMirrorFrame()
        try? "{\"id\": \"layout-off\", \"text\": \"確認カード\"}".write(toFile: dialogPath, atomically: true, encoding: .utf8)
        reach(within: 5) { self.hud.dialog.panel.isVisible }
        let dialogStart = NSPoint(x: screen.minX + 160, y: target.minY - hud.dialog.panel.frame.height + 16)
        try? "\(dialogStart.x),\(dialogStart.y)".write(toFile: dialogPositionPath, atomically: true, encoding: .utf8)
        let placed = reach { self.hud.dialog.panel.frame.origin == dialogStart }
        let before = surfaceFrames
        let kept = frameFiles(in: stateDir)
        // Act: the Settings card opened with the bar out of the layout, then Default Layout chosen
        hud.toggleSettings()
        reach { self.hud.settingsCard.isOpen }
        let enabledOut = layoutOffItem?.isEnabled
        let applied = chooseLayout("Default Layout") && reachLayout()
        let inLayout = surfaceFrames
        let keptInLast = frameFiles(in: "\(stateDir)/layout-last")
        let lastMarked = exists("\(stateDir)/layout-last/.kept")
        // Act: open the Settings card again, choose 解除 and watch the bar for 0.3 s
        hud.toggleSettings()
        reach { self.hud.settingsCard.isOpen }
        let enabledIn = layoutOffItem?.isEnabled
        let spokenBefore = spoken.count
        let (chose, closedAtOnce, _, seen) = observeLayoutChoice(Self.offItem)
        let left = reach { !self.hud.isMovingSurfaces && !self.hud.isInDefaultLayout }
        let dialogBack = reach { self.hud.dialog.panel.frame.origin == dialogStart }
        let said = reach { self.hud.sentenceLabel.stringValue == Self.offLine }
        let after = surfaceFrames
        let written = frameFiles(in: stateDir)
        let file = layoutFile ?? [:]
        // Assert (W72): the frames, the files kept and written back, the line and the voice
        w72.equal([placed, applied], [true, true], "the Dialog placed under the strip, and the layout applied from the menu")
        w72.isTrue(!same(inLayout[0], before[0]) && !same(inLayout[1], before[1]) && !same(inLayout[2], before[2]) && inLayout[3].origin != before[3].origin,
                   found: "the surfaces in the layout at \(inLayout), before at \(before)", expected: "each one moved by the layout (the strip covered it)")
        w72.equal(keptInLast, kept, "layout-last/'s files after the choice, byte for byte as the frame files were")
        w72.equal(lastMarked, true, "layout-last/.kept after the choice")
        w72.isTrue(chose, found: "no item \(Self.offItem) in the Layout menu", expected: "the item")
        w72.equal(closedAtOnce, true, "the settings card closed when the item was chosen")
        w72.isTrue(left && same(after[0], before[0]), found: "the bar at \(after[0])", expected: "back at \(before[0])")
        w72.isTrue(same(after[1], before[1]), found: "the Explainer at \(after[1])", expected: "back at \(before[1])")
        w72.isTrue(same(after[2], before[2]), found: "the Mirror at \(after[2])", expected: "back at \(before[2])")
        w72.isTrue(dialogBack, found: "the Dialog at \(after[3].origin)", expected: "back at \(dialogStart)")
        w72.equal(written, kept, "the frame files after 解除, byte for byte as they were kept")
        w72.equal(exists(barLayoutPath), false, "hud-layout after 解除")
        w72.isTrue(layoutFile != nil && file["top"] == nil && file["bottom"] == nil, found: "layout.json \(file)", expected: "no top or bottom after 解除")
        w72.equal(hud.barInDefaultLayout, false, "the HUD's barInDefaultLayout after 解除")
        w72.isTrue(said, found: "the status line: \(hud.sentenceLabel.stringValue)", expected: Self.offLine)
        w72.equal(Array(spoken.dropFirst(spokenBefore)).filter { $0 == Self.offSpoken }.count, 1, "times VoiceOver heard \(Self.offSpoken)")
        let between = seen.filter { !same($0, inLayout[0]) && !same($0, before[0]) && $0.minY > min(before[0].minY, inLayout[0].minY) && $0.minY < max(before[0].minY, inLayout[0].minY) }
        w72.isTrue(!between.isEmpty, found: "frames seen in 0.3 s: none between \(inLayout[0]) and \(before[0])",
                   expected: "one or more frames between the layout and the place before it")
        report.record("W72", "解除（前の配置に戻す） puts the bar, the Explainer, the Mirror and a placed Dialog back where they were before the layout was chosen, and writes their files back as kept", w72)
        // Assert (W73): the item follows the bar
        w73.equal([enabledOut, enabledIn], [false, true], "解除 enabled with the bar out of the layout, then in it")
        hud.toggleSettings()
        reach { self.hud.settingsCard.isOpen }
        w73.equal(layoutOffItem?.isEnabled, false, "解除 enabled once the layout was turned off")
        w73.equal(layoutChoice.title, "選択…", "the pull-down's title once the layout was turned off")
        hud.toggleSettings()
        reach { !self.hud.settingsCard.isOpen }
        report.record("W73", "解除（前の配置に戻す） is disabled again after a successful restore", w73)
    }

    private func checkedItemAppliesAgain() {
        // Value: protects=issue 75: choosing the checked Default Layout applies it again, as before, and keeps
        //   layout-last/ as the first choice left it, so 解除 afterwards still puts the surfaces back where they were
        //   before the layout, not at the layout's own frames;
        //   fails_when=the checked item turns the layout off, or applying it again copies the frames of the layout into
        //   layout-last/: 解除 would then leave the bar at the frame a HUD had before layouts and
        //   the Explainer and the Mirror where the layout put them;
        //   why_new=issue 75 keeps frames at a choice in the menu;
        //   seam=the items chosen with performActionForItem, as a click calls it;
        //   no_claim=a choice made while the surfaces still move (the Dialog closes for that time)
        report.test("W74", "choosing the checked Default Layout applies it again and keeps layout-last/, so 解除 still puts the surfaces back where they were") { expect in
            // Arrange: the surfaces where W72 put them back, and Default Layout chosen once
            let before = surfaceFrames
            let applied = applyFromMenu()
            let keptOnce = frameFiles(in: "\(stateDir)/layout-last")
            // Act: the checked item chosen again
            hud.toggleSettings()
            reach { self.hud.settingsCard.isOpen }
            let checked = layoutChoice.checked
            let choseAgain = chooseLayout("Default Layout")
            let stillIn = reachLayout()
            let keptTwice = frameFiles(in: "\(stateDir)/layout-last")
            // Act: 解除
            let turnedOff = turnOffFromMenu()
            reach { self.hud.dialog.panel.frame.origin == before[3].origin }
            let after = surfaceFrames
            // Assert
            expect.equal([applied, choseAgain, stillIn], [true, true, true], "Default Layout applied, chosen again, and the bar still in it")
            expect.equal(checked, [true, false, false], "the checkmarks of the menu before the second choice")
            expect.equal(keptTwice, keptOnce, "layout-last/'s files after the second choice, as the first left them")
            expect.equal(turnedOff, true, "解除 chosen, and the bar out of the layout")
            expect.isTrue(zip(after, before).allSatisfy { same($0, $1) }, found: "the surfaces at \(after)", expected: "back at \(before)")
        }
    }

    private func applyAndTurnOffTwice() {
        // Value: protects=issue 75: applying and turning off, twice over, gives the same frames each time; while the
        //   surfaces move, a refresh writes no layout.json (the bar's frame is a step of the move) and leaves a place
        //   request of dw stage for the next tick, and a change of screens does not pull the bar back into the layout;
        //   fails_when=a second round puts a surface elsewhere than the first; layout.json names a bar between two places;
        //   a place request is applied while the move overwrites it; a change of screens during the move puts the bar
        //   back in the layout;
        //   why_new=nothing turned the layout off before, and nothing happened during a move of the surfaces;
        //   seam=the items chosen with performActionForItem; during the move the check calls the HUD's own refresh and
        //   screenParametersChanged, as a tick and a change of the displays call them, writes place.json as dw stage does,
        //   and reads the HUD's screensChangedDuringMove;
        //   no_claim=a real change of the displays (the runner has one)
        report.test("W75", "applying and turning off twice gives the same frames, and during the move layout.json, a place request and a change of screens wait") { expect in
            // Arrange: the surfaces where W74 put them back
            let before = surfaceFrames
            // Act: once
            let firstRound = applyFromMenu() && turnOffFromMenu()
            reach { self.hud.dialog.panel.frame.origin == before[3].origin }
            let once = surfaceFrames
            // Act: twice; during the second move, a tick, a place request and a change of screens
            let applied = applyFromMenu()
            let layoutBytes = FileManager.default.contents(atPath: layoutPath)
            let chose = chooseInCard(Self.offItem)
            // AppKit can take more than 80 ms to draw the first frame on a busy runner.
            // Send the change while the bar is moving, after it has left Default Layout.
            let moving = reach {
                !self.hud.isMovingSurfaces || !self.same(self.hud.panel.frame, self.layoutFrame)
            } && hud.isMovingSurfaces
            Session.placeBar(x: before[0].minX, y: before[0].minY, width: before[0].width)
            hud.refresh()
            let layoutKept = FileManager.default.contents(atPath: layoutPath) == layoutBytes
            let placeWaits = exists(placeRequestPath)
            hud.screenParametersChanged()
            let notPulledBack = !same(hud.panel.frame, layoutFrame), deferred = hud.screensChangedDuringMove
            let left = reach { !self.hud.isMovingSurfaces && !self.hud.isInDefaultLayout }
            let changeTaken = !hud.screensChangedDuringMove
            let placeTaken = reach { !exists(placeRequestPath) }
            reach { self.hud.dialog.panel.frame.origin == before[3].origin }
            let twice = surfaceFrames
            let file = layoutFile ?? [:]
            // Assert
            expect.equal([firstRound, applied, chose, left], [true, true, true, true], "the first round, and the second's choices")
            expect.isTrue(zip(once, before).allSatisfy { same($0, $1) }, found: "after the first round \(once)", expected: "the frames before it, \(before)")
            expect.isTrue(zip(twice, once).allSatisfy { same($0, $1) }, found: "after the second round \(twice)", expected: "the frames after the first, \(once)")
            expect.equal(moving, true, "the bar leaving Default Layout before the move ends")
            expect.equal(layoutKept, true, "layout.json as it was before the move, after a refresh during it")
            expect.equal(placeWaits, true, "place.json still there after a refresh during the move")
            expect.equal(notPulledBack, true, "the bar off the layout's frame right after a change of screens during the move")
            expect.equal(deferred, true, "the change of screens kept for the end of the move")
            expect.equal(changeTaken, true, "the change of screens taken once the move was over")
            expect.equal(placeTaken, true, "place.json taken at a tick after the move")
            expect.isTrue((file["bar"] as? [Double]) == [twice[0].minX, twice[0].minY, twice[0].width, twice[0].height].map { Double($0) } && file["top"] == nil,
                          found: "layout.json \(file)", expected: "the bar at \(twice[0]), no top")
            // The Dialog goes, and follows the bar again
            try? FileManager.default.removeItem(atPath: dialogPath)
            reach { !self.hud.dialog.panel.isVisible }
        }
    }

    private func turnedOffAfterRelaunch() {
        // Value: protects=issue 75: after 解除 the HUD started again shows the bar where 解除 put it, not in Default
        //   Layout: hud-layout is gone and layout.json has no top, so the launch does not work the layout out again;
        //   fails_when=解除 leaves hud-layout (the launch then recomputes Default Layout for a bar whose files match it) or
        //   writes the bar's files from the layout;
        //   why_new=nothing turned the layout off before;
        //   seam=a first launch of this program that performs layout.name and layout.name.off as the Settings card's items do
        //   (`first-launch-then`), then a second launch on the same folder (FirstLaunch.swift);
        //   no_claim=a launch by dw (the same startHUD, dw's own build)
        report.test("W76", "after 解除 the HUD started again shows the bar where 解除 put it, with no hud-layout and no top in layout.json") { expect in
            // Arrange: the layout applied once, and the bar of the user's own frame
            let screen = NSScreen.main?.frame ?? .zero
            let own = NSRect(x: screen.minX + 300, y: screen.minY + 200, width: 900, height: 40)
            let folder = firstLaunchFolder("off-then-launch", appliedBefore: true,
                                           frames: ["hud-position": "\(own.minX),\(own.minY)", "hud-width": "\(own.width)", "hud-height": "\(own.height)"])
            // Act: Default Layout chosen and turned off; the HUD ended and started again
            let turnedOff = firstLaunch(in: folder, then: "layout.name", "layout.name.off")
            let leftLayoutFile = exists("\(folder)/hud-layout")
            let file = (try? JSONSerialization.jsonObject(with: FileManager.default.contents(atPath: "\(folder)/layout.json") ?? Data())) as? [String: Any]
            let again = firstLaunch(in: folder)
            // Assert
            guard let turnedOff, let again else { return expect.isTrue(false, found: "a launch wrote no report (see \(folder))", expected: "both reports") }
            expect.equal(turnedOff.bar, own, "the bar after 解除")
            expect.equal(leftLayoutFile, false, "hud-layout after 解除")
            expect.isTrue(file != nil && file?["top"] == nil, found: "layout.json \(file ?? [:])", expected: "no top after 解除")
            expect.equal(again.bar, own, "the bar at the next launch")
            expect.equal(savedBarFrame(in: folder), own, "the bar's three files at the next launch")
        }

        // Value: protects=the retry and kept Mirror frame across a restart after a partial 解除
        //   fails_when=the Layout menu loses the retry or a fresh application overwrites the kept set
        //   seam=a directory blocks mirror-frame in a scratch HUD; no_claim=what caused a write failure
        report.test("W287", "after a failed 解除 a fresh HUD offers the retry and keeps the original frames through reapplication") { expect in
            // Arrange
            let frames = earlierFrames()
            let folder = firstLaunchFolder("layout-restore-retry", appliedBefore: true, frames: frames)
            let target = "\(folder)/mirror-frame"
            let manager = FileManager.default
            guard let applied = firstLaunch(in: folder, then: "layout.name") else {
                return expect.isTrue(false, found: "no report", expected: "Default Layout applied")
            }
            expect.equal(applied.bar, applied.layoutBar, "Default Layout applied")
            let kept = frameFiles(in: "\(folder)/layout-last")
            try? manager.removeItem(atPath: target)
            try? manager.createDirectory(atPath: target, withIntermediateDirectories: false)
            // Act
            let failed = firstLaunch(in: folder, then: "layout.name.off")
            try? manager.removeItem(atPath: target)
            let restarted = firstLaunch(in: folder, then: "layout.name", "layout.name.off")
            // Assert
            expect.equal(failed?.statusLine.contains("mirror-frame"), true, "解除 reported the blocked file")
            expect.equal(restarted?.retryOffAtLaunch, true, "解除 available after restart")
            expect.equal(frameFiles(in: "\(folder)/layout-last"), kept, "the original kept set")
            expect.equal(try? String(contentsOfFile: target, encoding: .utf8), frames["mirror-frame"], "the original Mirror restored")
            expect.equal(exists("\(folder)/layout-restore-pending"), false, "the retry cleared")
        }
    }

    private func turnedOffAfterFirstLaunch() {
        // Value: protects=issue 75: the layout a first launch applied by itself is turned off the same way, and the frames
        //   come from layout-before/: the bar, the Explainer and the Mirror where an earlier version left them, their files
        //   byte for byte as they were, and layout-before/ as the first launch left it;
        //   fails_when=解除 looks for layout-last/ alone (a first launch keeps none), or writes the files from the frames
        //   in the HUD's own form, or writes into layout-before/;
        //   why_new=nothing turned the layout off before;
        //   seam=a first launch of this program on the earlier frames that performs layout.name.off as the Settings card's item does;
        //   no_claim=ask-position (not in the fixture: the Dialog then follows the bar)
        report.test("W77", "the layout a first launch applied by itself is turned off from layout-before/, the files byte for byte as they were") { expect in
            // Arrange: the earlier frames and no layout.applied
            let earlier = earlierFrames()
            let folder = firstLaunchFolder("first-launch-off", appliedBefore: false, frames: earlier)
            // Act: the first launch, then 解除
            let launched = firstLaunch(in: folder, then: "layout.name.off")
            // Assert
            guard let launched else { return expect.isTrue(false, found: "no report (see \(folder)/first-launch.out and hud.log)", expected: "the launch's report") }
            let screen = NSScreen.main?.frame ?? .zero
            expect.equal(launched.bar, NSRect(x: screen.minX + 20, y: screen.minY + 120, width: 1000, height: 60), "the bar after 解除")
            let explain = (earlier["explain-frame"] ?? "").split(separator: ",").compactMap { Double($0) }
            expect.equal([launched.explainer.minX, launched.explainer.minY, launched.explainer.width, launched.explainer.height].map { Double($0) }, explain,
                         "the Explainer after 解除 (its earlier explain-frame)")
            expect.equal(launched.mirror, NSRect(x: screen.minX + 40, y: screen.minY + 120, width: 700, height: 400), "the Mirror after 解除 (its earlier mirror-frame)")
            for name in earlier.keys.sorted() {
                expect.equal(try? String(contentsOfFile: "\(folder)/\(name)", encoding: .utf8), earlier[name], "\(name) after 解除, byte for byte")
                expect.equal(try? String(contentsOfFile: "\(folder)/layout-before/\(name)", encoding: .utf8), earlier[name], "layout-before/\(name), byte for byte")
            }
            expect.equal(exists("\(folder)/hud-layout"), false, "hud-layout after 解除")
            expect.equal(exists("\(folder)/layout-last"), false, "layout-last/ (the layout was not chosen in the menu)")
            expect.equal(launched.statusLine, Self.offLine, "the status line after 解除")
        }
    }

    private func draggedInWithNoSet() {
        // Value: protects=issue 75: a bar dragged into Default Layout by hand, with no kept set and no layout-before/, still
        //   leaves the layout when it is turned off: it goes where a HUD put it before layouts (min(1240, screen width −
        //   40) by 60, centred, 22 pt above the screen's lower edge), kept in all three files; the Explainer and the Mirror
        //   take their default frames, and their files and ask-position are removed;
        //   fails_when=解除 does nothing without a set, leaves the bar in the layout, or leaves the surfaces' files;
        //   why_new=nothing turned the layout off before;
        //   seam=layout-last/ removed by the check (the check's folder has no layout-before/: its settings say the layout was
        //   applied before); the drag is the window's origin set, which reaches the same delegate calls as a drag by the grip;
        //   no_claim=a drag by the real pointer
        report.test("W78", "a bar dragged into Default Layout by hand, with no kept set, leaves it when it is turned off, to the place before layouts") { expect in
            // Arrange: no kept set, and the bar of the layout's size dragged into it
            try? FileManager.default.removeItem(atPath: "\(stateDir)/layout-last")
            let noSet = !exists("\(stateDir)/layout-last") && !exists("\(stateDir)/layout-before")
            let target = layoutFrame
            placeBar(x: target.minX, y: target.minY - 100, width: target.width)
            hud.resizeBarHeight(to: NSRect(x: target.minX, y: target.minY - 100, width: target.width, height: target.height))
            hud.panel.setFrameOrigin(target.origin)
            let draggedIn = reach { self.hud.isInDefaultLayout && self.hud.barInDefaultLayout }
            // Act
            let turnedOff = turnOffFromMenu()
            // Assert
            let screen = hud.panel.screen?.frame ?? .zero, visible = hud.panel.screen?.visibleFrame ?? .zero
            let width = min(1240, screen.width - 40)
            let beforeLayouts = NSRect(x: screen.midX - width / 2, y: screen.minY + 22, width: width, height: 60)
            expect.equal([noSet, draggedIn, turnedOff], [true, true, true], "no kept set, the bar dragged into the layout, and 解除 chosen")
            expect.isTrue(same(hud.panel.frame, beforeLayouts), found: "the bar at \(hud.panel.frame)", expected: "at \(beforeLayouts), the place before layouts")
            expect.isTrue(same(savedBarFrame(in: stateDir), beforeLayouts), found: "the bar's files: \(savedBarFrame(in: stateDir))", expected: "\(beforeLayouts) in all three")
            expect.equal([exists(barLayoutPath), exists(explainFramePath), exists(mirrorFramePath), exists(dialogPositionPath)], [false, false, false, false],
                         "hud-layout, explain-frame, mirror-frame and ask-position")
            expect.near(Double(hud.explainer.panel.frame.maxY), Double(visible.maxY), within: 0.5, "the Explainer's upper edge at its default frame's, the menu bar's lower edge")
            expect.near(Double(hud.mirror.frame.maxY), Double(min(screen.maxY - 33, visible.maxY)), within: 0.5, "the Mirror's upper edge at its default frame's")
        }
    }

    private func dragRestingBeforeRelease() {
        // Value: protects=issue 75: a drag of the bar by its grip out of Default Layout, whose hand rests before it lets go,
        //   leaves no hud-layout and takes the bar out of the layout for the HUD, so a change of screens leaves it where it
        //   was put. NSWindow.h of performWindowDragWithEvent: "The method will return right away, and a mouseUp may not
        //   get sent": the drag's end is the button's release, not the return;
        //   fails_when=the grip calls its end when performDrag returns (the drag's start): the bar still in the layout writes
        //   hud-layout again, the moves with the button down write hud-position alone, and nothing after the release takes
        //   it out of the layout (the state seen on the reporter's Mac on 2026-12-15);
        //   why_new=no case held the button through a drag of the bar;
        //   seam=the grip's mouseDown handed a mouse-down; the window's origin set in place of the grip's own moves (W526);
        //   NSEvent.pressedMouseButtons held by the check (hud-tests/support/HeldButton.swift) through the move, then let go;
        //   no_claim=a drag with a real pointer (P13, P33);
        //   detail=a drag of the bar by its grip out of Default Layout whose hand rests before the release leaves no
        //   `hud-layout`, and a change of screens leaves the bar where it was put (the grip waits for the button's
        //   release: `NSWindow.performDrag` returns at once)
        report.test("W79", "a drag of the bar out of Default Layout whose hand rests before the release leaves no hud-layout, and a change of screens leaves the bar where it was put") { expect in
            // Arrange: the bar in Default Layout
            let applied = applyFromMenu()
            let bar = hud.panel.frame
            let wroteLayoutFile = exists(barLayoutPath)
            let point = hud.barGrip.convert(NSPoint(x: hud.barGrip.bounds.midX, y: hud.barGrip.bounds.midY), to: nil)
            guard let down = NSEvent.mouseEvent(with: .leftMouseDown, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                windowNumber: hud.panel.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1) else {
                return expect.isTrue(false, found: "no mouse-down event", expected: "one for the grip")
            }
            // Act: the button down on the grip, the bar moved 100 pt down with it held, the hand resting, then the release
            holdButton(true)
            hud.barGrip.mouseDown(with: down)
            hud.panel.setFrameOrigin(NSPoint(x: bar.minX, y: bar.minY - 100))
            spin(0.3)
            holdButton(false)
            let ended = reach { !exists(barLayoutPath) && !self.hud.barInDefaultLayout }
            hud.screenParametersChanged()
            let afterScreens = hud.panel.frame
            // Assert
            expect.equal([applied, wroteLayoutFile], [true, true], "the bar in the layout, and hud-layout written")
            expect.isTrue(ended, found: "hud-layout \(exists(barLayoutPath) ? "still there" : "gone"), barInDefaultLayout \(hud.barInDefaultLayout)",
                          expected: "hud-layout gone and the bar out of the layout once the button is up")
            expect.equal(afterScreens.origin, NSPoint(x: bar.minX, y: bar.minY - 100), "the bar after a change of screens")
            expect.equal(try? String(contentsOfFile: positionPath, encoding: .utf8), "\(bar.minX),\(bar.minY - 100)", "hud-position after the release")
        }
    }

    private func draggedNearTheTop() {
        // Value: protects=issue 379: a bar dragged by its grip sticks to the top of the screen from 12 pt under it on and past it,
        //   comes off again when the pointer pulls it further down, and is kept where it was let go;
        //   fails_when=the grip's drag does not ask the rule, or asks it for where the bar stands, so that a bar at the top never
        //   comes off, it follows where the pointer is by now and not where it was at the move, or another place is kept;
        //   why_new=W79 drags a bar far from every edge;
        //   seam=the check hands the grip mouse events that say where the pointer was, and holds the button; the real pointer
        //   is somewhere else;
        //   no_claim=the window server's delivery of a real drag (P33), the room beside a display notch (the VM has none)
        report.test("W526", "a bar dragged by its grip sticks to the top of the screen from 5 pt under it and past it, comes off at 20 pt, and is kept where it is let go") { expect in
            // Arrange
            let before = hud.panel.frame, top = hud.panel.screen?.frame.maxY ?? 0
            defer {
                holdButton(false)
                hud.setBarFrameSilently(before)
                hud.saveBarFrame()
            }
            /// A mouse event at the bar's left end, 10 pt from it, and at a height on the screen.
            func event(_ type: CGEventType, at height: CGFloat) -> NSEvent? {
                CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: before.minX + 10, y: top - height), mouseButton: .left)
                    .flatMap { NSEvent(cgEvent: $0) }
            }
            /// How far under the top the bar stands once the pointer has it `gap` under the top; nil when there was no event.
            func gapWithThePointer(at gap: CGFloat) -> CGFloat? {
                guard let dragged = event(.leftMouseDragged, at: top - gap - before.height / 2) else { return nil }
                hud.barGrip.mouseDragged(with: dragged)
                return top - hud.panel.frame.maxY
            }
            guard let down = event(.leftMouseDown, at: before.midY) else { return expect.isTrue(false, found: "no press", expected: "one for the grip") }
            // Act
            holdButton(true)
            hud.barGrip.mouseDown(with: down)
            let gaps = [40, 5, 20, 12, -16].map { gapWithThePointer(at: $0) }
            holdButton(false)
            // The grip asks for the button every 50 ms
            spin(0.3)
            // Assert
            expect.equal(gaps, [40, 0, 20, 0, 0], "points under the top with the pointer at 40, 5, 20, 12 and 16 past it")
            expect.equal(hud.panel.frame, NSRect(x: before.minX, y: top - before.height, width: before.width, height: before.height), "the bar once it was let go")
            expect.equal(try? String(contentsOfFile: positionPath, encoding: .utf8), "\(before.minX),\(top - before.height)", "hud-position then")
        }
    }

    /// The frame the bar's three files hold in a state folder (`hud-position`, `hud-width`, `hud-height`);
    /// .zero when one of them is missing or holds no number.
    func savedBarFrame(in folder: String) -> NSRect {
        func numbers(_ name: String) -> [Double] {
            ((try? String(contentsOfFile: "\(folder)/\(name)", encoding: .utf8)) ?? "").split(separator: ",")
                .compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        }
        let place = numbers("hud-position"), width = numbers("hud-width"), height = numbers("hud-height")
        guard place.count == 2, width.count == 1, height.count == 1 else { return .zero }
        return NSRect(x: place[0], y: place[1], width: width[0], height: height[0])
    }
}

/// Every view of a type under a view, depth first.
func views<View: NSView>(_ type: View.Type, in view: NSView?) -> [View] {
    guard let view else { return [] }
    return view.subviews.flatMap { subview in ((subview as? View).map { [$0] } ?? []) + views(type, in: subview) }
}
