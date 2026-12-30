// The W assertions of the acting check: wiring, layout and timing of the acting UI, read from the HUD's
// own objects along one timeline (phases A to H of the Testing Plan; phase I, preparing, is in
// Preparing.swift). No capture and no permission.
// The check holds the HUD's clock and its voice: every amount of time below is a step of that
// clock, taken by the HUD's own fast timer and drawn by the view's own draw path.
import AppKit
@testable import StatusHUD

/// One run of the acting check: the HUD under test and what the check has learnt about it so far.
///
/// Why it exists: the assertions share one timeline (a reading taken at rest is compared again
/// while acting), so they are methods of one object that keeps those readings. Created once by
/// hud-tests/acting/main.swift after the HUD has started.
final class ActingCheck {
    let hud: HUD
    let report: TestReport
    /// The scratch state folder: captures are written into it.
    let scratch: String
    /// False with `--no-screen`: the R assertions are left out.
    let wantsCaptures: Bool
    /// The clock the HUD's acting UI reads during the check.
    let clock = CheckClock()
    /// Every line the HUD would have said to VoiceOver, in order.
    var spoken: [String] = []
    /// How many times the HUD asked to activate the Mirror for keyboard focus.
    var mirrorActivations = 0
    // The display setting, read once before the first assertion: each assertion that depends on
    // it names the form for the setting on and for the setting off
    let reduceTransparency = DisplayOptions.reduceTransparency
    /// The border has its glow unless "Reduce transparency" asks for the line alone.
    var glowExpected: Bool { !reduceTransparency }
    /// The bar's frame at the start: 1000 pt wide, low on the main screen, clear of the notch.
    let home: NSRect
    /// Frames read while nothing acts, compared again while acting (W4).
    var atRest: (divider: NSRect, status: NSRect, slot: CGFloat)?
    /// W10 and W11 are read in two phases each; their line is printed when the second is done.
    var narrowBar = Expectation()
    var handoffSpoken = Expectation()
    /// True when captures were asked for and the window server gives this process any (N1 when it does not).
    private(set) lazy var capturesAllowed = wantsCaptures && CGPreflightScreenCaptureAccess()

    init(hud: HUD, report: TestReport, scratch: String, wantsCaptures: Bool) {
        self.hud = hud
        self.report = report
        self.scratch = scratch
        self.wantsCaptures = wantsCaptures
        home = hud.panel.frame
    }

    /// Every phase, in the order they run, in the two parts that `--part` runs on a HUD each: on GitHub's runners at the
    /// same time (issue 255). A new phase goes into one of the two. The second part starts from the fixture of main.swift,
    /// so its phases read nothing that a phase of the first part left.
    private var parts: (first: [() -> Void], second: [() -> Void]) {
        (
            [phaseAtRest, phaseTakingTheMac, phaseSettings, phaseTyping, phaseStopped, phaseBarSize, phasePixels, phaseGivingBack,
             phasePreparing, phaseStopMirrorFocus, phaseMirrorDraft, phaseInputBox, phaseLatePromptAnswer, phaseDialog, phaseNotes, phaseTimingPage,
             // It reads the border's window, which the HUD makes when the agent first acts
             phaseSurfaces,
             // Before the layouts: they move the bar, and these cases read it where the fixture put it
             phaseStatusLine,
             // Here for the time alone: on GitHub's runners the second part came to 270 s, the limit of a run (#362, #364).
             // The first launches come last: they need nothing that another phase leaves
             phaseUITerm, phaseFirstLaunches],
            [// It moves the bar to the top of the screen
             phaseLayout,
             phaseAnswers, phaseCaption, phaseDimming, phasePageDialogs, phaseSwitches, phaseEnterNext, phaseExplain, phaseWriting, phaseAnnotation, phaseSideQuestion, phaseScreenPlaces, phaseVoice, phaseSpokenQuestion, phaseBorderSample,
             // Last of all: it turns Liquid Glass on and off again
             phaseLiquidGlass]
        )
    }

    /// Run the whole timeline, or one part of it.
    ///
    /// @param part - 1 or 2 with `--part`; nil for both parts on this one HUD, one after the other.
    /// @returns Why assertions were not made (N1), or nil when everything asked for was checked.
    func run(part: Int?) -> String? {
        for phase in (part == 2 ? [] : parts.first) + (part == 1 ? [] : parts.second) { phase() }
        guard wantsCaptures, !capturesAllowed else { return nil }
        return "N1, the window server gives this process no captures: allow Screen Recording for the terminal it runs in "
            + "(System Settings, Privacy & Security, Screen & System Audio Recording), then run the check again. "
            + "W was checked, R was not"
    }

    // MARK: readings

    /// Whether the Screen border is visible during a state transition.
    var bordersOnScreen: Int { hud.screenBorder?.isVisible == true ? 1 : 0 }
    /// The state badge's name for assistive tools ("状態：待機中").
    var badgeName: String { hud.stateBadge.accessibilityLabel() ?? "" }
    /// Width of the trailing slot, in points.
    var slotWidth: CGFloat { hud.trailingSlot.frame.width }
    /// Width of the plate, in points: 145 with the type of this check's first Mac (U10 and V6 hold
    /// that number). The system's type differs a little between macOS versions, so the layout's
    /// other numbers are stated from the plate's width: on that Mac 241, 540 and 734.
    var plate: CGFloat { hud.actingLabel.plateWidth }
    /// The slot while the label fits: the plate, 8 pt, and the stop button's 88 pt.
    var fullSlot: CGFloat { plate + 8 + 88 }
    /// The narrowest bar the label fits on: the bar's fixed 293 pt, the slot, and 200 pt of status line.
    var fitThreshold: CGFloat { 293 + fullSlot + 200 }

    /// Step the check's clock by 0.05 s a number of times and read the border's opacity after each step.
    ///
    /// The HUD's fast timer takes each step: the check only moves the clock and waits for the timer.
    ///
    /// @param steps - How many steps to take: four are a whole fade.
    /// @returns The opacity after each step.
    func stepFade(steps: Int = 4) -> [Double] {
        var readings: [Double] = []
        for _ in 0..<steps {
            let before = hud.borderOpacity
            clock.now += 0.05
            reach(within: 1) { self.hud.borderOpacity != before }
            readings.append(hud.borderOpacity)
        }
        return readings
    }

    /// Let a fade that is not under test run to its end.
    func finishFade() {
        clock.now += 1
        reach(within: 1) { self.hud.borderOpacity == self.hud.borderTarget }
    }

    /// The image a border window stretches over its screen, as pixels.
    func borderImage() -> PixelGrid? {
        guard let contents = hud.screenBorder?.contentView?.layer?.contents else { return nil }
        let object = contents as CFTypeRef
        guard CFGetTypeID(object) == CGImage.typeID else { return nil }
        return PixelGrid(image: object as! CGImage)
    }

    /// True when the live label's last drawing showed these dots and this band.
    func labelDrew(dots: Int, centre: Double?) -> Bool {
        guard let drawn = hud.actingLabel.drawn, drawn.dots == dots else { return false }
        switch (drawn.centre, centre) {
        case (nil, nil): return true
        case let (found?, wanted?): return abs(found - wanted) < 1e-6
        default: return false
        }
    }

    /// The live label's last drawing, in words for a failed line.
    var labelDrawing: String {
        guard let drawn = hud.actingLabel.drawn else { return "no drawing yet" }
        return "\(drawn.dots) dots, band at \(drawn.centre.map { String(format: "%.3f", $0) } ?? "none")"
    }

    /// Move the bar and wait until the HUD has applied the request.
    @discardableResult
    func placeBar(x: CGFloat, y: CGFloat, width: CGFloat) -> Bool {
        Session.placeBar(x: x, y: y, width: width)
        return reach { abs(self.hud.panel.frame.width - width) < 0.5 && abs(self.hud.panel.frame.minX - x) < 0.5 && abs(self.hud.panel.frame.minY - y) < 0.5 }
    }

    // MARK: A, at rest

    private func phaseAtRest() {
        // Arrange: the fixture starts with a turn that has ended
        let waiting = reach { self.hud.lastActivity == .waiting }
        hud.box.layoutSubtreeIfNeeded()

        // Assert
        var w1 = Expectation()
        w1.isTrue(waiting, found: "state \(String(describing: hud.lastActivity))", expected: "waiting")
        w1.equal(hud.borderTarget, 0, "border wanted")
        w1.equal(bordersOnScreen, 0, "border windows on screen")
        w1.equal(hud.actingLabel.isHidden, true, "plate hidden")
        w1.equal(hud.stateBadge.isHidden, false, "badge hidden")
        w1.equal(hud.stopButton.isHidden, true, "stop button hidden")
        report.record("W1", "nothing says acting while the agent waits: no border, no plate, the state badge in the stop button's place", w1)
        atRest = (hud.divider.frame, hud.sentenceLabel.frame, slotWidth)

        // W16. Arrange and act: the bridge names what a running turn does, before anything has acted
        var w16 = Expectation()
        w16.equal(badgeName, "状態：待機中", "badge with busy false")
        Session.toolClass("skill")
        Session.busy(true)
        reach { self.badgeName == "状態：スキル更新中" }
        // Assert
        w16.equal(badgeName, "状態：スキル更新中", "badge with tool-class skill")
        Session.toolClass("other")
        reach { self.badgeName == "状態：その他作業中" }
        w16.equal(badgeName, "状態：その他作業中", "badge with tool-class other")
        w16.equal(hud.stateBadge.isHidden, false, "badge hidden")
        report.record("W16", "the state badge names the state: 待機中, スキル更新中, その他作業中", w16)

        // W10, first half. Act: a bar too narrow for the label, while nothing acts
        let narrowed = placeBar(x: home.minX, y: home.minY, width: 700)
        hud.box.layoutSubtreeIfNeeded()
        // Assert
        narrowBar.isTrue(narrowed, found: "bar \(hud.panel.frame.width) pt wide", expected: "700 pt after the request")
        narrowBar.equal(slotWidth, 132, "slot on a bar of 700 pt at rest")
        placeBar(x: home.minX, y: home.minY, width: home.width)
        hud.box.layoutSubtreeIfNeeded()
    }

    // MARK: B, taking the Mac

    private func phaseTakingTheMac() {
        // Arrange: the clock stands still, so a fade cannot begin before the check steps it
        let spokenBefore = spoken.count
        // Act: dw has just acted on the screen
        Session.act()
        let acting = reach { self.hud.lastActivity == .performing && !self.hud.actingLabel.isHidden }
        // Several of the HUD's fast ticks pass: what the refresh showed must still be there
        spin(0.15)
        hud.box.layoutSubtreeIfNeeded()

        // Assert
        var w2 = Expectation()
        w2.isTrue(acting, found: "state \(String(describing: hud.lastActivity)), plate hidden: \(hud.actingLabel.isHidden)", expected: "performing with the plate shown")
        w2.equal(hud.borderTarget, 1, "border wanted")
        w2.equal(bordersOnScreen, 1, "border windows on screen (one on this display)")
        w2.equal(hud.stopButton.isHidden, false, "stop button hidden")
        w2.equal(hud.stateBadge.isHidden, true, "badge hidden")
        report.record("W2", "the agent takes the Mac: a border window on the display, the plate and the stop button on the bar", w2)

        // W3. Act and assert: the fade in, a quarter for every 0.05 s of the clock
        var w3 = Expectation()
        // With the check's clock standing, nothing may have moved in those ticks
        w3.equal(hud.borderOpacity, 0, "opacity while the clock stands")
        w3.equal(Double(hud.screenBorder?.alphaValue ?? -1), 0, "the border's opacity while the clock stands")
        let steps = stepFade()
        w3.isTrue(zip(steps, [0.25, 0.5, 0.75, 1]).allSatisfy { abs($0 - $1) < 1e-6 }, found: "opacity after four steps of 0.05 s: \(steps)", expected: "[0.25, 0.5, 0.75, 1.0]")
        clock.now += 0.05
        spin(0.1)
        w3.equal(Double(hud.screenBorder?.alphaValue ?? -1), 1, "the border's opacity at the end")
        report.record("W3", "the border fades in over 0.2 seconds in equal steps", w3)

        // W11, first half. Assert: the handoff was said once
        handoffSpoken.equal(Array(spoken[spokenBefore...]), [ActingRule.takesLine], "lines spoken when the agent took the Mac")

        // W4. Assert: nothing left of the slot moved
        var w4 = Expectation()
        if let atRest {
            w4.equal(hud.divider.frame, atRest.divider, "divider's frame while acting")
            w4.equal(hud.sentenceLabel.frame, atRest.status, "status line's frame while acting")
            w4.equal(atRest.slot, fullSlot, "slot at rest (the plate's \(plate) pt, 8 and 88)")
        }
        w4.equal(slotWidth, fullSlot, "slot while acting (the plate's \(plate) pt, 8 and 88)")
        w4.equal(hud.sentenceLabel.frame.width, 1000 - 219 - fullSlot, "status line on a bar of 1000 pt (less 219 of fixed parts and the slot)")
        report.record("W4", "nothing on the bar moves when the agent takes the Mac: one slot for the plate and the stop button in every state", w4)

        // W12. Assert: the border's windows let everything through and stretch one small image
        var w12 = Expectation()
        if let screen = NSScreen.main, let window = hud.screenBorder {
            let scale = max(1, Int(screen.backingScaleFactor.rounded(.up)))
            w12.equal(window.ignoresMouseEvents, true, "ignores the mouse")
            w12.equal(window.isOpaque, false, "opaque")
            w12.equal(window.hasShadow, false, "has a shadow")
            w12.equal(window.level, .statusBar, "level")
            w12.equal(window.frame, screen.frame, "frame")
            let layer = window.contentView?.layer
            let image = borderImage()
            w12.equal([image?.width ?? 0, image?.height ?? 0], [129 * scale, 129 * scale], "pixels of the image")
            let centre = layer?.contentsCenter ?? .zero
            let wanted = CGRect(x: 64.0 / 129, y: 64.0 / 129, width: 1.0 / 129, height: 1.0 / 129)
            w12.isTrue(abs(centre.minX - wanted.minX) < 1e-9 && abs(centre.minY - wanted.minY) < 1e-9 && abs(centre.width - wanted.width) < 1e-9
                && abs(centre.height - wanted.height) < 1e-9, found: "centre rectangle \(centre)", expected: "\(wanted)")
            w12.equal(layer?.contentsGravity, .resize, "gravity")
            w12.equal(layer?.contentsScale, CGFloat(scale), "scale of the contents")
        } else {
            w12.isTrue(false, found: "no display or border", expected: "the Screen border")
        }
        report.record("W12", "the border is a click-through overlay that stretches one image of 129 points over the display", w12)

        // W13. Assert: both labels animate, and the border takes the form Reduce transparency selects
        var w13 = Expectation()
        w13.equal(hud.actingLabel.animates, true, "label animates")
        w13.equal(hud.preparingLabel.animates, true, "preparing label animates")
        let scale = max(1, Int((NSScreen.main?.backingScaleFactor ?? 1).rounded(.up)))
        let glow = borderImage()?.pixel(64 * scale, 10 * scale).alpha ?? 0
        w13.equal(glow > 0, glowExpected, "the image has a glow 10 pt in (Reduce transparency is \(reduceTransparency ? "on" : "off"))")
        report.record("W13", "both labels animate, and the border follows Reduce transparency as this Mac has it", w13)

        // W27. Written by the coverage audit of /gstack-ship.
        // Value: protects=the live HUD started on a settings.json with border.width 64 draws an 8 pt line and keeps the
        //   stretched middle (the whole screen) clear;
        //   fails_when=screenBorderWidth stops calling BorderGlow.lineWidth or loses its ceiling, so every screen
        //   turns 34 to 38% blue while the agent acts;
        //   why_new=U24 and U25 call BorderGlow directly; the store's set() clamps, so only a file read at launch holds 64;
        //   seam=none;
        //   no_claim=what the settings card prints for the stored 64; the window server's pixels (R1 to R3)
        // Arrange: the script wrote border.width 64 into the scratch settings.json, and the first border is built
        var w27 = Expectation()
        let lastRowOfWidest = 8 * scale - 1
        // Act
        let storedWidth = settings.value("border.width")
        let onTheLine = Int(borderImage()?.pixel(64 * scale, lastRowOfWidest).alpha ?? 0)
        let justInside = Int(borderImage()?.pixel(64 * scale, lastRowOfWidest + 1).alpha ?? 255)
        let middle = Int(borderImage()?.pixel(64 * scale, 64 * scale).alpha ?? 255)
        // Assert: settings.json held 64, clamped to 8 on load by SettingsStore.init
        w27.equal(storedWidth, 8, "border.width clamped on load from hand-edited 64")
        w27.equal(onTheLine, 255, "opacity of pixel row \(lastRowOfWidest), the last of an 8 pt line")
        w27.isTrue(justInside < 255, found: "opacity of pixel row \(lastRowOfWidest + 1), just inside an 8 pt line: \(justInside)",
                   expected: "below 255 (the glow, or nothing)")
        w27.equal(middle, 0, "opacity of the image's middle, stretched over the screen")
        // Act: back to the usual 2 pt for the rest of the run, the way the settings card sets it
        settings.set("border.width", 2)
        let rebuilt = reach(within: 1) { (self.borderImage()?.pixel(64 * scale, 2 * scale).alpha ?? 255) < 255 }
        w27.isTrue(rebuilt, found: "opacity of pixel row \(2 * scale) after setting 2 pt: \(borderImage()?.pixel(64 * scale, 2 * scale).alpha ?? 255)",
                   expected: "below 255 (a line of 2 pt)")
        report.record("W27", "a border width edited by hand far above the slider's top is drawn as an 8-point line, and the screen's middle stays clear", w27)

        // W14. Assert: a label for assistive tools, and the bar's own rule for the pointer
        var w14 = Expectation()
        w14.equal(hud.actingLabel.isAccessibilityElement(), true, "the label is an accessibility element")
        w14.equal(hud.actingLabel.accessibilityRole(), .staticText, "role")
        w14.equal(hud.actingLabel.accessibilityLabel(), "状態：Claude が Mac を操作中", "name")
        let plate = hud.screenRect(of: hud.actingLabel), stop = hud.screenRect(of: hud.stopButton)
        w14.equal(hud.barTakesPointer(at: NSPoint(x: plate.midX, y: plate.midY)), false, "the bar takes the pointer at the plate's centre")
        w14.equal(hud.barTakesPointer(at: NSPoint(x: stop.midX, y: stop.midY)), true, "the bar takes the pointer at the stop button's centre")
        report.record("W14", "the label is static text for assistive tools, a click on it goes through the bar, and the stop button takes one", w14)

        // Value: protects=issue 374: the real bar keeps the clicks on its words and labels where it covers the menu bar, and lets
        //   them through again once it is out of there;
        //   fails_when=HUD.barTakesPointer does not ask for the menu bar, asks with the strip of another screen, or counts the
        //   bar directly under the menu bar; seam=the bar's frame is set, not dragged; no_claim=a real click (P31, P32)
        report.test("W525", "over the menu bar the bar keeps the clicks on its words and its label, and directly under it they go through again") { expect in
            // Arrange
            let before = self.hud.panel.frame
            defer { self.hud.setBarFrameSilently(before) }
            guard let screen = self.hud.panel.screen else { return expect.isTrue(false, found: "no screen under the bar", expected: "a screen") }
            /// Whether the bar takes the pointer in the middle of its words and of its acting label, with its upper edge there.
            func takesPointer(top: CGFloat) -> [Bool] {
                self.hud.setBarFrameSilently(NSRect(x: before.minX, y: top - 33, width: before.width, height: 33))
                self.hud.box.layoutSubtreeIfNeeded()
                return [self.hud.sentenceLabel, self.hud.actingLabel].map {
                    let frame = self.hud.screenRect(of: $0)
                    return self.hud.barTakesPointer(at: NSPoint(x: frame.midX, y: frame.midY))
                }
            }
            // Act
            let over = takesPointer(top: screen.frame.maxY)
            let under = takesPointer(top: self.hud.menuBarStrip(on: screen).minY)
            // Assert
            expect.equal(over, [true, true], "the words and the acting label with the bar over the menu bar")
            expect.equal(under, [false, false], "the same with the bar directly under it")
        }

        // W22. Arrange: the agent acted a moment ago. Act: its newest tool call is other work, newer
        // than that action, as when it reads or checks something between two performed steps
        var w22 = Expectation()
        let spokenBeforeThePause = spoken.count
        Session.toolClass("other")
        spin(0.7)
        // Assert: the demonstration is still open, so nothing blinks and nothing is said
        w22.equal(hud.lastActivity, .performing, "state during other work right after an action")
        w22.equal(hud.actingLabel.isHidden, false, "plate hidden during the pause")
        w22.equal(hud.borderTarget, 1, "border wanted during the pause")
        w22.equal(hud.stopButton.isHidden, false, "stop button hidden during the pause")
        w22.equal(Array(spoken[spokenBeforeThePause...]), [], "lines spoken during the pause")
        report.record("W22", "between two performed steps the agent's other work still shows as acting: no blink of the border, the plate or the stop button", w22)
        // The next step: dw acts again
        Session.act()
        spin(0.4)

        // W5 and W6. Act: the clock is set to moments after the label appeared; the HUD's fast timer
        // asks the label for a frame and the view draws it. Assert on what the live view drew
        var w5 = Expectation(), w6 = Expectation()
        let appeared = hud.actingLabel.shownAt
        // (seconds after the label appeared, dots, centre of the band)
        let moments: [(at: Double, dots: Int, centre: Double?)] = [
            (0.2, 0, -0.21 + 1.42 * 200 / 1200), (0.4, 1, -0.21 + 1.42 * 400 / 1200), (0.6, 1, 0.5), (0.8, 2, -0.21 + 1.42 * 800 / 1200),
            (1.2, 3, nil), (1.6, 0, nil), (1.7, 0, nil), (2.0, 1, nil), (2.2, 1, -0.21), (2.8, 3, 0.5),
        ]
        for moment in moments {
            clock.now = appeared + moment.at
            let dots = moment.dots, centre = moment.centre
            reach(within: 1) { self.labelDrew(dots: dots, centre: centre) }
            let drawn = hud.actingLabel.drawn
            if [0.2, 0.4, 0.8, 1.2, 1.6, 2.0].contains(moment.at) {
                w5.equal(drawn?.dots ?? -1, dots, "dots drawn \(moment.at) s after the label appeared")
            }
            if [0.6, 1.7, 2.2, 2.8].contains(moment.at) {
                w6.isTrue(labelDrew(dots: dots, centre: centre), found: "drawn \(moment.at) s after the label appeared: \(labelDrawing)",
                          expected: "band at \(centre.map { String(format: "%.3f", $0) } ?? "none")")
            }
        }
        report.record("W5", "the live label draws its dots one by one, 0.4 seconds each, and starts over", w5)
        report.record("W6", "the live label draws the band across in 1.2 seconds, rests, and starts again at 2.2 seconds", w6)

        // Written by the coverage audit of /gstack-ship.
        // Value: protects=hiding the HUD removes the border at once and stops drawing the label.
        //   Showing the HUD leaves the border off and no demonstration until a new one.
        //   fails_when=the border fades out, the hidden label draws, or unhiding restores the border or the demonstration;
        //   why_new=U17 and U18 hold the two rules as plain functions; nothing hid the running HUD;
        //   seam=none;
        //   no_claim=the shortcut's keys (the scratch HUD registers none) and what the window server shows
        // W24. Arrange: the agent has the Mac, the border is fully shown, and the check's clock stands
        var w24 = Expectation()
        let drawnBeforeHiding = hud.actingLabel.drawn?.at
        // Act: the user hides the HUD (the function its shortcut calls)
        hud.toggleHidden()
        // Assert: the border is gone at once, with no step of the clock
        w24.equal(hud.borderTarget, 0, "border wanted while the HUD is hidden")
        w24.equal(hud.borderOpacity, 0, "opacity the moment the HUD was hidden (the clock stands)")
        w24.equal(bordersOnScreen, 0, "border windows on screen while the HUD is hidden")
        // The clock moves on: a label nobody can see is not drawn again
        clock.now += 0.4
        spin(0.2)
        w24.equal(hud.actingLabel.drawn?.at, drawnBeforeHiding, "clock value of the label's last drawing while the HUD is hidden (drawn again?)")
        // Act: the same shortcut brings the HUD back
        hud.toggleHidden()
        // Assert: unhiding must never resume a demonstration.
        w24.equal(hud.borderTarget, 0, "border wanted after the HUD came back")
        w24.equal(exists(demonstrationPath), false, "demonstration after hiding")
        let restarted = clock.now
        Session.act()
        reach { self.hud.borderTarget == 1 }
        finishFade()
        // A new demonstration unhides actingLabel (restarting shownAt and scheduling one redraw): wait for
        // that redraw to finish here so W8 never observes W24's pending draw after advancing the clock
        let redrewAfterUnhide = reach(within: 1) { self.hud.actingLabel.drawn?.at == self.clock.now }
        w24.equal(hud.actingLabel.shownAt, restarted, "label clock restarted with the new demonstration")
        w24.isTrue(redrewAfterUnhide, found: "last drawing at \(String(describing: hud.actingLabel.drawn?.at))",
                   expected: "a fresh drawing at \(clock.now) after the HUD came back")
        report.record("W24", "hidden with its shortcut while the agent acts, the HUD takes the border away at once and keeps it off until a new demonstration", w24)
    }

    // MARK: C, settings

    private func phaseSettings() {
        // W8. Act: the label's setting, changed the way the settings card changes it
        var w8 = Expectation()
        let animatesBefore = hud.actingLabel.animates
        // Step the clock slightly before flipping animates true -> false so the redraw scheduled by
        // animates.didSet is distinguishable even when the prior frame already had (3 dots, band nil)
        if animatesBefore { clock.now += 0.01 }
        settings.set("bar.shimmer", 0)
        reach(within: 1) {
            !self.hud.actingLabel.animates
                && self.labelDrew(dots: 3, centre: nil)
                && (!animatesBefore || self.hud.actingLabel.drawn?.at == self.clock.now)
        }
        // Assert: three still dots, and no new drawing when the clock moves on
        w8.equal(hud.actingLabel.animates, false, "label animates with the setting off")
        w8.isTrue(labelDrew(dots: 3, centre: nil), found: "drawn with the setting off: \(labelDrawing)", expected: "3 dots, band at none")
        let drawnAt = hud.actingLabel.drawn?.at
        clock.now += 0.4
        spin(0.2)
        w8.equal(hud.actingLabel.drawn?.at, drawnAt, "clock value of the last drawing after the clock moved on (drawn again?)")
        // Act: back on
        settings.set("bar.shimmer", 1)
        reach(within: 1) { self.hud.actingLabel.animates }
        clock.now += 0.4
        let dots = ActingTiming.dotCount(elapsed: clock.now - hud.actingLabel.shownAt)
        let centre = ActingTiming.bandCentre(elapsed: clock.now - hud.actingLabel.shownAt)
        reach(within: 1) { self.labelDrew(dots: dots, centre: centre) }
        // Assert
        w8.equal(hud.actingLabel.animates, true, "label animates with the setting on")
        w8.isTrue(labelDrew(dots: dots, centre: centre), found: "drawn after the setting came back: \(labelDrawing)", expected: "the clock's frame")
        // The setting's entry: with the border's two rows (the three rows of the acting UI sit
        // together, after the bar's own two), in the bar's section, a toggle that is on
        let ids = SettingsStore.registry.map { $0.id }
        let entry = SettingsStore.setting("bar.shimmer")
        let place = ids.firstIndex(of: "bar.shimmer") ?? -1
        w8.equal(Array(ids[max(0, place - 1)...min(ids.count - 1, place + 1)]), ["bar.opacity", "bar.shimmer", "border.performing"],
                 "the rows around bar.shimmer in the registry")
        w8.equal(entry?.title, "Acting label を動かす（光とドット）", "title of bar.shimmer")
        w8.equal(entry?.section, "bar", "section of bar.shimmer")
        w8.equal(entry?.defaultValue, 1, "default of bar.shimmer")
        if let entry, case .toggle = entry.kind {} else { w8.isTrue(false, found: "bar.shimmer is not a toggle", expected: "a toggle") }
        report.record("W8", "the setting for the label's motion stops it at once and starts it again, and sits with the border's settings, on by default", w8)

        // W18. Act: the border's switch
        var w18 = Expectation()
        settings.set("border.performing", 0)
        reach(within: 1) { self.hud.borderTarget == 0 }
        finishFade()
        // Assert
        w18.equal(hud.borderTarget, 0, "border wanted with border.performing off")
        w18.equal(bordersOnScreen, 0, "border windows on screen with border.performing off")
        settings.set("border.performing", 1)
        Session.act()
        reach(within: 1) { self.hud.borderTarget == 1 }
        finishFade()
        w18.equal(bordersOnScreen, 1, "border windows on screen with border.performing on again")
        // Act: the line's width. A pixel 3 pt in is on a line of 4 pt and in the glow of a line of 2 pt
        let scale = max(1, Int((NSScreen.main?.backingScaleFactor ?? 1).rounded(.up)))
        let row = Int(3.25 * Double(scale))
        settings.set("border.width", 4)
        reach(within: 1) { self.borderImage()?.pixel(64 * scale, row).alpha == 255 }
        // Assert
        w18.equal(Int(borderImage()?.pixel(64 * scale, row).alpha ?? 0), 255, "opacity of the image 3 pt in with a line of 4 pt")
        settings.set("border.width", 2)
        reach(within: 1) { (self.borderImage()?.pixel(64 * scale, row).alpha ?? 255) < 255 }
        let inside = Int(borderImage()?.pixel(64 * scale, row).alpha ?? 255)
        w18.isTrue(glowExpected ? (inside > 0 && inside < 255) : inside == 0, found: "opacity of the image 3 pt in with a line of 2 pt: \(inside)",
                   expected: glowExpected ? "the glow, between 1 and 254" : "0 (Reduce transparency: no glow)")
        report.record("W18", "the border's settings reach it at once: its switch takes it away and brings it back, its width builds a new image", w18)

        // W28. Written by the coverage audit of /gstack-ship.
        // Value: protects=the width setting stops at 8 pt, the widest line drawn, and its thinnest line is one physical
        //   pixel on this screen;
        //   fails_when=the slider's top goes back to a literal other than BorderGlow.widestLine (a dead zone above 8), or
        //   screenBorderWidth hands lineWidth a scale of 1 on a Retina screen;
        //   why_new=W18 sets 4 and 2 pt only; Settings.swift and Border.swift are not in the unit build;
        //   seam=none;
        //   no_claim=how NSSlider draws its knob; on a Retina screen the 0.5 pt half also passes with no scale floor at all
        var w28 = Expectation()
        // Act: past the slider's top, the way the settings card sets the width
        settings.set("border.width", 20)
        reach(within: 1) { (self.borderImage()?.pixel(64 * scale, 8 * scale - 1).alpha ?? 0) == 255 }
        // Assert
        w28.equal(settings.value("border.width"), 8, "border.width stored after asking for 20")
        w28.equal(Int(borderImage()?.pixel(64 * scale, 8 * scale - 1).alpha ?? 0), 255, "opacity of pixel row \(8 * scale - 1), the last of an 8 pt line")
        let pastTheTop = Int(borderImage()?.pixel(64 * scale, 8 * scale).alpha ?? 255)
        w28.isTrue(pastTheTop < 255, found: "opacity of pixel row \(8 * scale), just inside an 8 pt line: \(pastTheTop)", expected: "below 255")
        // Act: the slider's bottom. One physical pixel on a Retina screen (0.5 pt) and on a 1x screen (1 pt) alike
        settings.set("border.width", 0.5)
        let solidRows = 1
        reach(within: 1) { (self.borderImage()?.pixel(64 * scale, solidRows).alpha ?? 255) < 255 }
        // Assert
        w28.equal(settings.value("border.width"), 0.5, "border.width stored after asking for 0.5")
        w28.equal(Int(borderImage()?.pixel(64 * scale, solidRows - 1).alpha ?? 0), 255, "opacity of pixel row \(solidRows - 1), the last of the thinnest line")
        let pastTheBottom = Int(borderImage()?.pixel(64 * scale, solidRows).alpha ?? 255)
        w28.isTrue(pastTheBottom < 255, found: "opacity of pixel row \(solidRows), after the thinnest line: \(pastTheBottom)",
                   expected: "below 255: the line is \(solidRows) pixel row(s) wide")
        // Act: back to 2 pt for the rest of the run
        settings.set("border.width", 2)
        let restored = reach(within: 1) {
            (self.borderImage()?.pixel(64 * scale, 2 * scale - 1).alpha ?? 0) == 255 && (self.borderImage()?.pixel(64 * scale, 2 * scale).alpha ?? 255) < 255
        }
        w28.isTrue(restored, found: "pixel rows \(2 * scale - 1) and \(2 * scale) did not show a line of 2 pt", expected: "a line of 2 pt again")
        report.record("W28", "the border's width setting stops at 8 pt, and its thinnest line is one physical pixel", w28)
    }

    // MARK: D, typing

    private func phaseTyping() {
        // Arrange: the Mirror is open, as it is when the user writes in it (a draft in a closed Mirror holds nothing)
        var w7 = Expectation()
        settings.set("mirror.visible", 1)
        reach { self.hud.mirror.isVisible }
        defer {
            settings.set("mirror.visible", 0)
            reach { !self.hud.mirror.isVisible }
        }
        let spokenBefore = spoken.count
        // Act: a draft in the Input box, as a user leaves one
        boxText("a draft")
        let typing = reach { exists(typingPath) && self.hud.lastMode == "typing" && self.hud.actingLabel.isHidden }
        finishFade()
        let saidWhenTypingBegan = Array(spoken[spokenBefore...])
        let spokenBeforeTheEnd = spoken.count
        // Assert
        w7.isTrue(typing, found: "typing file: \(exists(typingPath)), mode \(hud.lastMode), plate hidden: \(hud.actingLabel.isHidden)", expected: "the HUD's own typing file, the mode typing, the plate hidden")
        w7.equal(hud.borderTarget, 0, "border wanted while typing")
        w7.equal(bordersOnScreen, 0, "border windows on screen while typing")
        w7.equal(hud.stopButton.isHidden, true, "stop button hidden while typing")
        w7.equal(exists(demonstrationPath), false, "demonstration after typing")
        // Act: the draft is gone, and a new demonstration. The box looks at an edit a moment later (on the main queue), and
        // only that look drops typing; a refresh that ran first read the request while typing stood and ended it (issue
        // 168: W7, W11 and W207 in 3 of 30 runs on hosted Macs, run 50774242153). The look at the typing flag is taken
        // before the request, and a refresh right after it stands for a tick that comes before the box's own look
        boxText("")
        hud.updateTypingFlag()
        Session.act()
        hud.refresh()
        let back = reach { !exists(typingPath) && self.hud.lastMode == "running" && !self.hud.actingLabel.isHidden && self.hud.borderTarget == 1 }
        // Read the box before another fade tick can hide why an unfocused Draft held typing (issue 98).
        let release = "typing file: \(exists(typingPath)), mode \(hud.lastMode), plate hidden: \(hud.actingLabel.isHidden), border wanted: \(hud.borderTarget)"
            + ", characters \(hud.inputBox.text.count), key window \(hud.mirror.isKeyWindow), first responder \(hud.inputBox.hasFirstResponder)"
            + ", marked \(hud.inputBox.textView.hasMarkedText()), draftHold \(hud.draftHold), announcements \(spoken.count - spokenBeforeTheEnd)"
        finishFade()
        // Assert
        w7.isTrue(back, found: release,
                  expected: "no typing file, the mode running, the plate and the border back")
        w7.equal(bordersOnScreen, 1, "border windows on screen after typing")
        report.record("W7", "while the user types in the Mirror neither the border nor the plate shows, and a demonstration it ended does not come back", w7)

        // W11, in between. Assert: typing takes the Mac away in the mode's own line; when it ends
        // while the agent acts, the takeover is said first, in one line with the status
        // A draft left in the box without its keyboard is a draft that waits (issue 77): its line says so
        handoffSpoken.equal(saidWhenTypingBegan, ["Mirror の Input box に Draft があります。画面操作は 30 秒待ちます"], "lines spoken when the user left a draft")
        handoffSpoken.equal(Array(spoken[spokenBeforeTheEnd...]), ["Claude が Mac を操作します。The acting check is running"],
                            "lines spoken when the user stopped typing while the agent acts")

        // W207. Value: protects=issue 93, taking the keyboard ends permission at once;
        //   fails_when=the refresh misses an empty Input box gaining and losing focus between ticks
        var w207 = Expectation()
        // Arrange: the demonstration that began after W7 is visible.
        let isShown = reach { exists(demonstrationPath) && exists(demonstrationShownPath) }
        let window = KeyWindowStandIn()
        let savedIsKey = hud.mirrorIsKey
        hud.mirrorIsKey = { window.isKey }
        // Act: do not spin the run loop between these two focus changes.
        boxKeyboard(true, window: window)
        let typingBegan = exists(typingPath)
        let revoked = !exists(demonstrationPath) && !exists(demonstrationShownPath)
        boxKeyboard(false, window: window)
        hud.mirrorIsKey = savedIsKey
        // Assert
        w207.equal(isShown, true, "a visible demonstration before focus")
        w207.equal(typingBegan, true, "typing as the empty Input box took the keyboard")
        w207.equal(revoked, true, "request and acknowledgment gone on focus")
        w207.equal(exists(typingPath), false, "typing after the empty Input box gave the keyboard back")
        w207.equal(exists(demonstrationPath), false, "demonstration after focus left")
        w207.equal(exists(demonstrationShownPath), false, "acknowledgment after focus left")
        report.record("W207", "an empty Input box taking and releasing the keyboard between refreshes ends the demonstration", w207)
        // The next check presses Stop during a new demonstration.
        Session.act()
        reach { exists(demonstrationShownPath) }
    }

    // MARK: E, stopped

    private func phaseStopped() {
        // Arrange
        var w15 = Expectation()
        let spokenBefore = spoken.count
        let slotBefore = slotWidth
        // Act: the stop switch goes on while the agent acts
        Session.stop(true)
        let stopped = reach { self.hud.lastActivity == .stopped && self.hud.actingLabel.isHidden }
        finishFade()
        hud.box.layoutSubtreeIfNeeded()
        let saidWhenStopped = Array(spoken[spokenBefore...])
        let spokenBeforeTheEnd = spoken.count
        // Assert
        w15.isTrue(stopped, found: "state \(String(describing: hud.lastActivity)), plate hidden: \(hud.actingLabel.isHidden)", expected: "stopped with the plate hidden")
        w15.equal(hud.stopButton.isHidden, false, "stop button hidden while stopped")
        w15.equal(hud.stopButton.attributedTitle.string.trimmingCharacters(in: .whitespaces), "解除", "the button's title while stopped")
        w15.equal(hud.stateBadge.isHidden, true, "badge hidden while stopped")
        w15.equal(hud.borderTarget, 0, "border wanted while stopped")
        w15.equal(bordersOnScreen, 0, "border windows on screen while stopped")
        w15.equal(slotWidth, slotBefore, "slot while stopped")
        // Act: the stop is cleared
        Session.stop(false)
        w15.equal(exists(demonstrationPath), false, "demonstration after Stop")
        Session.act()
        let back = reach { self.hud.lastActivity == .performing && !self.hud.actingLabel.isHidden && self.hud.borderTarget == 1 }
        finishFade()
        // Assert
        w15.isTrue(back, found: "state \(String(describing: hud.lastActivity)), plate hidden: \(hud.actingLabel.isHidden), border wanted: \(hud.borderTarget)",
                   expected: "performing again with the plate and the border")
        w15.equal(hud.stopButton.attributedTitle.string.trimmingCharacters(in: .whitespaces), "停止", "the button's title after the stop was cleared")
        report.record("W15", "stopped while acting: the 解除 button alone, no border, no plate, and the slot keeps its width", w15)

        // W11, in between. Assert: the stop speaks its own line; the cleared stop, with the agent
        // acting again, says the takeover first
        handoffSpoken.equal(saidWhenStopped, ["停止しました。Mirror の Input box からメッセージを送ると再開します"], "lines spoken when the agent was stopped")
        handoffSpoken.equal(Array(spoken[spokenBeforeTheEnd...]), ["Claude が Mac を操作します。The acting check is running"],
                            "lines spoken when the stop was cleared and the agent acts again")

        // Written by the coverage audit of /gstack-ship.
        // Value: protects=after a stop is cleared, the agent's other work shows the state badge and says no takeover:
        //   a stop ends the six seconds for which acting is held;
        //   fails_when=only a wait ends the hold, so a stop cleared during other work shows the border, the plate and
        //   the stop button and tells VoiceOver that Claude took the Mac;
        //   why_new=W15 clears its stop after a newer action on screen, where the agent acts again whatever the hold
        //   says; W20 covers a wait alone;
        //   seam=none;
        //   no_claim=a real session's timing (the check writes the files a session writes)
        // W23. Arrange: the user stops the agent again, and while it is stopped the agent's newest
        // tool call becomes other work, newer than its last action on screen
        var w23 = Expectation()
        Session.stop(true)
        let stoppedAgain = reach { self.hud.lastActivity == .stopped }
        finishFade()
        Session.toolClass("other")
        let spokenBeforeTheStopCleared = spoken.count
        // Act: the stop is cleared a moment later
        Session.stop(false)
        let named = reach(within: 2) { self.badgeName == "状態：その他作業中" && !self.hud.stateBadge.isHidden }
        // Assert: a stop ends the hold, so the other work that follows it is not acting
        w23.isTrue(stoppedAgain, found: "state \(String(describing: hud.lastActivity))", expected: "stopped")
        w23.isTrue(named, found: "state \(String(describing: hud.lastActivity)), badge \(badgeName), badge hidden: \(hud.stateBadge.isHidden)",
                   expected: "the badge その他作業中: other work after a cleared stop is not acting")
        w23.equal(hud.borderTarget, 0, "border wanted during other work after a cleared stop")
        w23.equal(hud.actingLabel.isHidden, true, "plate hidden during other work after a cleared stop")
        w23.equal(hud.stopButton.isHidden, true, "stop button hidden during other work after a cleared stop")
        w23.equal(Array(spoken[spokenBeforeTheStopCleared...]), ["The acting check is running"], "lines spoken when the stop was cleared during other work")
        report.record("W23", "a stop cleared while the agent does other work leaves the Mac with the user: the badge その他作業中, no border, no plate, no takeover said", w23)

        // W70. Value: protects=issue #7: pressing Stop writes turnId from state.json into control.jsonl, and
        //   pressing Stop shortcut or button again while bridge/stop is on, the turn still runs, and nothing
        //   acknowledged the first stop re-sends it with the same time in control.jsonl and stop-at (issue 83);
        //   fails_when=turnId or at is missing, shortcut ignores the second press, or button clears stop before ack;
        //   no_claim=real Carbon hot key event dispatch (HUD.requestStop and HUD.toggleStop are invoked directly);
        //   detail=a stop the session has not acknowledged is sent again, with the `turnId` of
        //   `bridge/state.json`, by the Stop shortcut and by the Stop button while the turn still runs
        var w70 = Expectation()
        func readControlRecords() -> [NSDictionary] {
            guard let text = try? String(contentsOfFile: controlPath, encoding: .utf8) else { return [] }
            return text.split(separator: "\n").compactMap { line in
                guard let data = line.data(using: .utf8),
                      let obj = try? JSONSerialization.jsonObject(with: data) as? NSDictionary else { return nil }
                return obj
            }
        }
        // Check each press before the next one replaces stop-at.
        func expectedStop() -> NSDictionary {
            let stamp = Int((try? String(contentsOfFile: "\(bridgeDir)/stop-at", encoding: .utf8)) ?? "") ?? -1
            w70.equal(stamp, hud.pendingInput.map { Int($0.at.timeIntervalSince1970 * 1000) }, "stop-at matches the press")
            return ["cmd": "stop", "turnId": "turn-w70", "at": stamp]
        }
        try? FileManager.default.removeItem(atPath: controlPath)
        try? FileManager.default.removeItem(atPath: bridgeAckPath)
        Session.stop(false)
        Session.busy(true, turnId: "turn-w70")
        reach { self.hud.modBusy == true && self.hud.modTurnId == "turn-w70" }
        // Act: first stop, then shortcut and button again while still running and unacknowledged
        let activationsBeforeW70 = mirrorActivations
        hud.requestStop()
        let afterFirst = readControlRecords()
        let first = expectedStop()
        let pendingAfterFirst = hud.pendingInput
        hud.requestStop()
        let afterShortcutResend = readControlRecords()
        let shortcut = expectedStop()
        hud.toggleStop()
        let afterButtonResend = readControlRecords()
        let button = expectedStop()
        let activationsAfterW70 = mirrorActivations
        // Assert
        w70.equal(afterFirst, [first], "first stop record in control.jsonl carries turnId and at")
        w70.equal(pendingAfterFirst?.route == .stop && pendingAfterFirst?.delivered == nil, true, "first stop is pending and unacknowledged")
        w70.equal(afterShortcutResend, [first, shortcut], "Stop shortcut re-sends stop with turnId and at while unacknowledged")
        w70.equal(afterButtonResend, [first, shortcut, button], "Stop button re-sends stop with turnId and at instead of resuming while unacknowledged")
        w70.equal(isStopOn(), true, "bridge/stop stays on across unacknowledged stop re-sends")
        w70.equal(activationsAfterW70, activationsBeforeW70 + 3, "Stop and unacknowledged re-sends each focus the Mirror")
        report.record("W70", "unacknowledged Stop shortcut and button re-send stop with turnId from state.json while the turn still runs", w70)

        // W71. Value: protects=issue #7: once the stop is acknowledged (bridge/ack) or the turn becomes idle,
        //   the Stop button resumes (writes resume and clears bridge/stop) while the shortcut ignores;
        //   fails_when=button cannot resume after ack or idle, or shortcut clears stop;
        //   no_claim=real bridge process polling (bridge/ack and state.json stand in for the bridge)
        var w71 = Expectation()
        // Case 1: bridge acknowledges the stop while the turn still runs
        Session.ack("control")
        let acked = reach { self.hud.pendingInput?.route == .stop && self.hud.pendingInput?.delivered != nil }
        let countBeforeAckShortcut = readControlRecords().count
        let activationsBeforeAckNoFocus = mirrorActivations
        hud.requestStop()
        let countAfterAckShortcut = readControlRecords().count
        let stopStillOnAfterAckShortcut = isStopOn()
        hud.toggleStop()
        let afterAckButton = readControlRecords()
        let stopOffAfterAckButton = !isStopOn()
        let activationsAfterAckNoFocus = mirrorActivations
        // Case 2: stopped again, then turn ends (idle)
        hud.toggleStop()
        Session.busy(false)
        reach { self.hud.modBusy == false }
        let countBeforeIdleShortcut = readControlRecords().count
        let activationsBeforeIdleNoFocus = mirrorActivations
        hud.requestStop()
        let countAfterIdleShortcut = readControlRecords().count
        let stopStillOnAfterIdleShortcut = isStopOn()
        hud.toggleStop()
        let afterIdleButton = readControlRecords()
        let stopOffAfterIdleButton = !isStopOn()
        let activationsAfterIdleNoFocus = mirrorActivations
        // Assert
        w71.equal(acked, true, "pending stop marked delivered after bridge/ack")
        w71.equal(countAfterAckShortcut, countBeforeAckShortcut, "Stop shortcut writes no line once stop was acknowledged")
        w71.equal(stopStillOnAfterAckShortcut, true, "Stop shortcut keeps bridge/stop on after ack")
        w71.equal(afterAckButton.last, ["cmd": "resume"], "Stop button appends resume once stop was acknowledged")
        w71.equal(stopOffAfterAckButton, true, "Stop button clears bridge/stop once stop was acknowledged")
        w71.equal(activationsAfterAckNoFocus, activationsBeforeAckNoFocus, "ignored shortcut and resume after ack do not focus Mirror")
        w71.equal(countAfterIdleShortcut, countBeforeIdleShortcut, "Stop shortcut writes no line when turn is idle")
        w71.equal(stopStillOnAfterIdleShortcut, true, "Stop shortcut keeps bridge/stop on when turn is idle")
        w71.equal(afterIdleButton.last, ["cmd": "resume"], "Stop button appends resume when turn is idle")
        w71.equal(stopOffAfterIdleButton, true, "Stop button clears bridge/stop when turn is idle")
        w71.equal(activationsAfterIdleNoFocus, activationsBeforeIdleNoFocus, "ignored shortcut and resume when idle do not focus Mirror")
        report.record("W71", "once the stop is acknowledged or the turn is idle, the Stop button resumes and the shortcut keeps stop on", w71)

        // Restore the acting check's clean fixture state before the next phase
        settings.set("mirror.visible", 0)
        hud.mirror.makeFirstResponder(nil)
        try? FileManager.default.removeItem(atPath: controlPath)
        try? FileManager.default.removeItem(atPath: bridgeAckPath)
        Session.stop(false)
        Session.busy(true)
        hud.clearPendingStop()
        reach { !self.hud.mirror.isVisible && self.hud.modBusy == true }
        // The next step: dw acts again
        Session.act()
        reach { self.hud.lastActivity == .performing && !self.hud.actingLabel.isHidden && self.hud.borderTarget == 1 }
        finishFade()
    }

    // MARK: F, the bar's size and place

    private func phaseBarSize() {
        // W10, second half. Act: the bar is made too narrow for the label while the agent acts
        let narrowed = placeBar(x: home.minX, y: home.minY, width: 700)
        reach(within: 1) { self.hud.actingLabel.isHidden }
        hud.box.layoutSubtreeIfNeeded()
        // Assert
        narrowBar.isTrue(narrowed, found: "bar \(hud.panel.frame.width) pt wide", expected: "700 pt after the request")
        narrowBar.equal(hud.actingLabel.isHidden, true, "plate hidden on a bar of 700 pt while acting")
        narrowBar.equal(slotWidth, 132, "slot on a bar of 700 pt while acting")
        report.record("W10", "a bar too narrow for the label leaves it out and keeps one slot of 132 points, at rest and while acting", narrowBar)

        // W19. Act: around the threshold, with every fixed part of the bar showing. The prompt
        // button and the status icon are shown through the HUD's own two functions, and read before
        // the next refresh takes the prompt button away again
        var w19 = Expectation()
        func widths(bar: CGFloat) -> (slot: CGFloat, status: CGFloat) {
            placeBar(x: home.minX, y: home.minY, width: bar)
            hud.setDialogButton(shown: true)
            hud.setSentenceIcon("stop.circle.fill", tint: .labelColor)
            hud.box.layoutSubtreeIfNeeded()
            return (slotWidth, hud.sentenceLabel.frame.width)
        }
        let fits = widths(bar: fitThreshold)
        let tooNarrow = widths(bar: fitThreshold - 1)
        hud.setDialogButton(shown: false)
        hud.setSentenceIcon(nil, tint: .labelColor)
        // Assert
        w19.equal(fits.slot, fullSlot, "slot on a bar of \(fitThreshold) pt")
        w19.equal(fits.status, 200, "status line on a bar of \(fitThreshold) pt with the prompt button and the status icon")
        w19.equal(tooNarrow.slot, 132, "slot on a bar of \(fitThreshold - 1) pt")
        w19.equal(tooNarrow.status, fitThreshold - 1 - 293 - 132, "status line on a bar of \(fitThreshold - 1) pt with the prompt button and the status icon")
        report.record("W19", "the label fits from the bar's fixed 293 points, the slot and 200 points of status line on (734 with a plate of 145)", w19)

        // W21. Act: the thinnest bar, set the way its edge handle sets it
        var w21 = Expectation()
        placeBar(x: home.minX, y: home.minY, width: home.width)
        hud.resizeBarHeight(to: NSRect(x: home.minX, y: home.minY, width: home.width, height: 22))
        hud.box.layoutSubtreeIfNeeded()
        // Assert: the controls keep 20 pt, room for their line of text and a target for a press (issue 14)
        w21.equal(hud.panel.frame.height, 22, "bar height")
        w21.equal(hud.stopButton.frame.height, 20, "stop button's height on a bar of 22 pt")
        w21.equal(hud.actingLabel.frame.height, 20, "plate's height on a bar of 22 pt")
        w21.equal(hud.stateBadge.frame.height, 20, "state badge's height on a bar of 22 pt")
        hud.resizeBarHeight(to: NSRect(x: home.minX, y: home.minY, width: home.width, height: home.height))
        hud.box.layoutSubtreeIfNeeded()
        w21.equal(hud.stopButton.frame.height, 36, "stop button's height back on a bar of 60 pt")
        report.record("W21", "on the thinnest bar the stop button, the badge and the acting label keep 20 points for their line of text", w21)

        // W26. Arrange: a label that stands still (its setting is off), drawn at the bar's usual height.
        // The clock then moves on, which by itself draws nothing (W8)
        var w26 = Expectation()
        reach(within: 1) { !self.hud.actingLabel.isHidden }
        settings.set("bar.shimmer", 0)
        reach(within: 1) { !self.hud.actingLabel.animates }
        // Every drawing that is still owed (the setting's, the bar's last change of height) is made
        // and known to be made: the clock takes a small step and the label is asked for a drawing,
        // which carries the clock's new value. After it nothing draws the still label
        clock.now += 0.01
        hud.actingLabel.needsDisplay = true
        reach(within: 1) { self.hud.actingLabel.drawn?.at == self.clock.now && self.labelDrew(dots: 3, centre: nil) }
        clock.now += 0.4
        spin(0.1)
        let drawnBeforeTheResize = hud.actingLabel.drawn?.at
        // Act: the bar is made thin, the way its edge handle does it
        hud.resizeBarHeight(to: NSRect(x: home.minX, y: home.minY, width: home.width, height: 22))
        hud.box.layoutSubtreeIfNeeded()
        let drawnAgain = reach(within: 1) { self.hud.actingLabel.drawn?.at == self.clock.now }
        // Assert: the plate was drawn for its new height, not stretched from its last drawing
        w26.equal(drawnBeforeTheResize == clock.now, false, "the last drawing before the resize is at the clock's present value")
        w26.equal(hud.actingLabel.frame.height, 20, "plate's height on a bar of 22 pt")
        w26.isTrue(drawnAgain, found: "last drawing at \(hud.actingLabel.drawn?.at ?? -1) on a clock at \(clock.now)", expected: "a drawing after the plate's height changed")
        report.record("W26", "a label that stands still is drawn again when the bar's height changes, not stretched from its last drawing", w26)
        // Back to the usual bar and the label's motion
        hud.resizeBarHeight(to: NSRect(x: home.minX, y: home.minY, width: home.width, height: home.height))
        hud.box.layoutSubtreeIfNeeded()
        settings.set("bar.shimmer", 1)
        reach(within: 1) { self.hud.actingLabel.animates }

        // W17. The notch, as this display has it
        var w17 = Expectation()
        placeBar(x: home.minX, y: home.minY, width: home.width)
        reach(within: 1) { !self.hud.actingLabel.isHidden }
        if let notch = hud.notchRect(), let screen = hud.panel.screen {
            let top = screen.frame.maxY - home.height
            // Act: the bar across the notch, so that the plate lies under it (the plate ends 114 pt
            // before the bar's end)
            let underX = notch.midX + 114 + plate / 2 - home.width
            placeBar(x: underX, y: top, width: home.width)
            reach(within: 1) { self.hud.actingLabel.isHidden }
            // Assert
            w17.equal(hud.actingLabel.isHidden, true, "plate hidden with the plate under the notch")
            // Act: the bar across the notch, so that the status line crosses it and the plate is clear
            let crossX = notch.minX - 138
            placeBar(x: crossX, y: top, width: home.width)
            reach(within: 1) { !self.hud.actingLabel.isHidden && self.hud.sentenceLabel.hole != nil }
            hud.box.layoutSubtreeIfNeeded()
            // Assert
            let text = hud.screenRect(of: hud.sentenceLabel)
            w17.equal(hud.actingLabel.isHidden, false, "plate hidden with the plate beside the notch")
            w17.equal(hud.sentenceLabel.hole?.width, notch.width + 20, "width of the status line's hole (the notch and 10 pt on either side)")
            w17.equal(hud.sentenceLabel.hole?.minX, notch.minX - 10 - text.minX, "left end of the status line's hole")
            // Act: the first place again, moved down below the notch
            placeBar(x: underX, y: top - 200, width: home.width)
            reach(within: 1) { !self.hud.actingLabel.isHidden && self.hud.sentenceLabel.hole == nil }
            // Assert
            w17.equal(hud.actingLabel.isHidden, false, "plate hidden below the notch at the same place")
            w17.equal(hud.sentenceLabel.hole == nil, true, "the status line has no hole below the notch")
        } else {
            // Assert: a display without a notch
            w17.equal(hud.sentenceLabel.hole == nil, true, "the status line has no hole on a display without a notch")
            w17.equal(hud.actingLabel.isHidden, false, "plate hidden on a display without a notch")
        }
        report.record("W17", "beside the display notch the status line keeps its hole and a plate under the notch hides; below it both are whole (no notch: no hole)", w17)

        // Back to the wide bar, clear of the notch, for the captures
        placeBar(x: home.minX, y: home.minY, width: home.width)
        reach(within: 1) { !self.hud.actingLabel.isHidden }
        hud.box.layoutSubtreeIfNeeded()
    }

    // MARK: H, giving the Mac back

    private func phaseGivingBack() {
        // W25. Arrange: the agent has the Mac, the border is fully shown, the check's clock stands
        var w25 = Expectation()
        // Act: the turn ends, and the fade out takes two of its four steps
        Session.busy(false)
        reach { self.hud.lastActivity == .waiting && self.hud.borderTarget == 0 }
        let halfway = stepFade(steps: 2)
        // Assert: halfway out, and still on the display
        w25.isTrue(zip(halfway, [0.75, 0.5]).allSatisfy { abs($0 - $1) < 1e-6 }, found: "opacity after two steps of 0.05 s: \(halfway)", expected: "[0.75, 0.5]")
        w25.equal(bordersOnScreen, 1, "border windows on screen halfway through the fade out")
        // Act: the agent acts again before the fade has ended
        Session.busy(true)
        Session.act()
        reach { self.hud.lastActivity == .performing && self.hud.borderTarget == 1 }
        let turned = stepFade(steps: 1)
        // Assert: the fade turns around from where it is
        w25.isTrue(abs((turned.first ?? -1) - 0.75) < 1e-6, found: "opacity one step after the agent acted again: \(turned)", expected: "[0.75]: up from 0.5, not from 0")
        report.record("W25", "a border on its way out stays on screen while it fades, and turns around from where it is when the agent acts again", w25)
        finishFade()

        // Arrange
        var w9 = Expectation()
        let spokenBefore = spoken.count
        // Act: the turn has ended
        Session.busy(false)
        let waiting = reach { self.hud.lastActivity == .waiting && self.hud.borderTarget == 0 }
        // Assert
        w9.isTrue(waiting, found: "state \(String(describing: hud.lastActivity)), border wanted: \(hud.borderTarget)", expected: "waiting with the border not wanted")
        w9.equal(hud.actingLabel.isHidden, true, "plate hidden after the turn ended")
        w9.equal(hud.stateBadge.isHidden, false, "badge hidden after the turn ended")
        w9.equal(badgeName, "状態：待機中", "badge after the turn ended")
        spin(0.15)
        w9.equal(hud.borderOpacity, 1, "opacity while the clock stands")
        let steps = stepFade()
        w9.isTrue(zip(steps, [0.75, 0.5, 0.25, 0]).allSatisfy { abs($0 - $1) < 1e-6 }, found: "opacity after four steps of 0.05 s: \(steps)", expected: "[0.75, 0.5, 0.25, 0.0]")
        w9.equal(bordersOnScreen, 0, "border windows on screen after the fade")
        report.record("W9", "the agent gives the Mac back: the border fades out in equal steps and leaves the screen, the badge takes the plate's place", w9)

        // W11, second half. Standalone give-back is held briefly (ActingRule.giveBackDelay) so an
        // incoming question replaces it instead of cutting it off: advance the check's clock past the hold
        clock.now += ActingRule.giveBackDelay
        reach(within: 1) { self.spoken.count > spokenBefore }
        handoffSpoken.equal(Array(spoken[spokenBefore...]), [ActingRule.givesBackLine], "lines spoken when the agent gave the Mac back")
        report.record("W11", "VoiceOver hears who has the Mac: each takeover (at the start, after typing, after a cleared stop), the give-back, and a mode's own line when it takes the Mac away", handoffSpoken)

        // W20. Arrange: the agent gave the Mac back a moment ago
        var w20 = Expectation()
        let spokenBeforeOtherWork = spoken.count
        // Act: a new turn does other work (its tool call is newer than the last action on screen)
        Session.toolClass("other")
        Session.busy(true)
        let named = reach(within: 2) { self.badgeName == "状態：その他作業中" && !self.hud.stateBadge.isHidden }
        // Assert
        w20.isTrue(named, found: "state \(String(describing: hud.lastActivity)), badge \(badgeName), badge hidden: \(hud.stateBadge.isHidden)",
                   expected: "the badge その他作業中: other work after a wait is not acting")
        w20.equal(hud.borderTarget, 0, "border wanted during other work after a wait")
        w20.equal(hud.actingLabel.isHidden, true, "plate hidden during other work after a wait")
        w20.equal(Array(spoken[spokenBeforeOtherWork...]), [], "lines spoken during other work after a wait")
        report.record("W20", "after the agent gave the Mac back, other work is not shown or spoken as acting", w20)
        Session.busy(false)
        reach { self.hud.lastActivity == .waiting }

        waitingPixels()
    }
}
