// Dimming of the HUD: a dark layer over the display while a card or a Note explains something, with a bright place
// for the thing explained and for the surfaces that explain it (issue 236). What is explained and when Dimming goes
// are plain rules in DimmingRules.swift; this file draws them and hears the user's clicks and scrolls.
import AppKit

/// Rectangle of a screen in Cocoa's coordinates, from the `[x, y, w, h]` that `dw` writes.
///
/// Why it exists: accessibility and screenshots count from the top left, AppKit from the bottom left. Called for the
/// anchor of a Note ({@link HeldNote.read}) and of a Prompt card ({@link HUD.updateAsk}).
///
/// @returns nil when the value is no list of four numbers.
func cocoaRect(_ value: Any?) -> NSRect? {
    guard let v = (value as? [NSNumber])?.map({ CGFloat($0.doubleValue) }), v.count == 4, let primary = NSScreen.main else { return nil }
    return NSRect(x: v[0], y: primary.frame.height - v[1] - v[3], width: v[2], height: v[3])
}

/// The dark layer and what it follows. Held by the HUD as {@link HUD.dimming}.
final class Dimming {
    var tracker = DimmingTracker()
    /// The click-through window with the dark layer. Created on first use.
    private(set) var panel: NSPanel?
    let shape = CAShapeLayer()
    /// What stays bright, in screen coordinates: the target first, then the HUD's own surfaces.
    private(set) var bright: [NSRect] = []
    /// What the shape was made for: the places above, what covers the target, and the display.
    private var drawn: [NSRect] = []
    /// When the open Note went out of sight, on the acting UI's clock ({@link HUD.explainedNote}).
    var noteUnseenSince: TimeInterval?
    /// 1 while Dimming is wanted, 0 otherwise; {@link Dimming.step} moves the opacity there.
    private(set) var goal = 0.0
    private(set) var opacity = 0.0
    private var lastStep: TimeInterval?
    private var monitors: [Any] = []
    var isListening: Bool { !monitors.isEmpty }
    /// Ordinary windows of other apps, front to back; nil when the window server gave no list. The acting check puts its
    /// own list here.
    var windows: () -> [DimmingWindow]? = Dimming.readWindows
    /// The acting UI's clock ({@link HUD.actingClock}), which the acting check steps by hand.
    var clock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    /// Whether a click at a point of the screen lands on a surface of the HUD that floats over the apps. The Explainer is
    /// none while it stacks with their windows. (`NSWindow.windowNumber(at:)` answered 0 for the card in some runs.)
    /// The acting check answers for itself.
    var landsOnHUD: (NSPoint) -> Bool = { point in
        NSApp.windows.contains {
            $0.isVisible && $0.alphaValue > 0 && !$0.ignoresMouseEvents && $0.level.rawValue > NSWindow.Level.normal.rawValue
                && $0.isOnActiveSpace && $0.frame.contains(point)
        }
    }
    /// The panel whose clicks and scrolls mean that the user reads something else (the Explainer).
    weak var otherSurface: NSWindow?

    /// Darken all but these places.
    ///
    /// Called by {@link HUD.showDimming}, on every refresh tick and on the fast timer while Dimming shows.
    ///
    /// @param places - What stays bright, the target first.
    /// @param covers - Windows over a part of the target: they stay dark.
    /// @param depth - How dark the rest is, 0 to 1.
    func show(_ places: [NSRect], under covers: [NSRect], depth: Double, on screen: NSScreen) {
        aim(1)
        let panel = self.panel ?? makePanel()
        self.panel = panel
        if panel.frame != screen.frame { panel.setFrame(screen.frame, display: true) }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        shape.fillColor = CGColor(gray: 0, alpha: CGFloat(depth))
        // The display counts too: a new resolution needs a new shape around the same places
        if drawn != places + covers + [screen.frame] {
            drawn = places + covers + [screen.frame]
            bright = places
            shape.frame = CGRect(origin: .zero, size: screen.frame.size)
            shape.path = Dimming.path(around: places, under: covers, on: screen.frame)
        }
        CATransaction.commit()
        panel.alphaValue = CGFloat(opacity)
        if !panel.isVisible || panel.isOnAnotherSpace { panel.orderFrontOnActiveSpace() }
    }

    /// Let the screen light up again. Needs no display: it may have gone.
    func hide() { aim(0) }

    /// Set what the opacity goes to. The clock starts with the fade: a slow moment before it is no part of it.
    private func aim(_ next: Double) {
        if next != goal { lastStep = clock() }
        goal = next
    }

    /// Move the opacity one step toward what is wanted. Called by the HUD's fast timer.
    func step() {
        let now = clock()
        let passed = now - (lastStep ?? now)
        lastStep = now
        guard opacity != goal else { return }
        opacity = BorderGlow.fadeStep(current: opacity, target: goal, dt: passed, duration: DimmingRule.fade)
        panel?.alphaValue = CGFloat(opacity)
        if opacity == 0, goal == 0 { panel?.orderOut(nil) }
    }

    /// The dark shape: the whole screen without the union of the bright places, so that where two overlap is bright too.
    static func path(around places: [NSRect], under covers: [NSRect], on screen: NSRect) -> CGPath {
        var clear = CGMutablePath() as CGPath
        for (index, place) in places.enumerated() {
            let rect = (index == 0 ? place.insetBy(dx: -DimmingRule.margin, dy: -DimmingRule.margin) : place)
                .offsetBy(dx: -screen.minX, dy: -screen.minY)
            let radius = min(index == 0 ? 6 : surfaceCornerRadius, rect.width / 2, rect.height / 2)
            clear = clear.union(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
            // The target comes first: only what lies over it is taken out, not the HUD's own surfaces
            if index == 0 {
                for cover in covers { clear = clear.subtracting(CGPath(rect: cover.offsetBy(dx: -screen.minX, dy: -screen.minY), transform: nil)) }
            }
        }
        return CGPath(rect: CGRect(origin: .zero, size: screen.size), transform: nil).subtracting(clear)
    }

    /// Hear the user's clicks and scrolls while something is explained: they end Dimming for this explanation. Also while
    /// the target is covered: a scroll then moves it all the same.
    ///
    /// Why it exists: a click in another app says that the user looks at something else, and after a scroll the target is
    /// somewhere else. A global monitor needs no permission for the mouse and hears other apps' events alone, so the
    /// HUD's own cards and Notes end nothing; the Explainer is heard through the local one.
    func listen(_ wanted: Bool) {
        if !wanted {
            monitors.forEach(NSEvent.removeMonitor)
            monitors = []
            return
        }
        guard monitors.isEmpty else { return }
        let mouse: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown, .leftMouseUp, .rightMouseUp, .otherMouseUp, .scrollWheel]
        let global = NSEvent.addGlobalMonitorForEvents(matching: mouse) { [weak self] event in
            // Where the event was, not where the pointer is by now. An event of another app has no window: its place is
            // the screen's
            self?.hear(event.type, at: event.window == nil ? event.locationInWindow : NSEvent.mouseLocation)
        }
        let local = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .scrollWheel]) { [weak self] event in
            if let self, let other = self.otherSurface, event.window === other { self.userEnded(self.tracker.end()) }
            return event
        }
        monitors = [global, local].compactMap { $0 }
    }

    /// Take one mouse event that went to another app.
    ///
    /// A press on the empty part of a card or a Note comes here too: the window server takes it for a drag of the window
    /// and never hands it to the HUD. The user has not turned to another app then.
    func hear(_ type: NSEvent.EventType, at point: NSPoint) {
        guard !landsOnHUD(point), let windows = windows() else { return }
        switch type {
        case .leftMouseDown, .rightMouseDown, .otherMouseDown: tracker.press(windows: windows)
        case .leftMouseUp, .rightMouseUp, .otherMouseUp: userEnded(tracker.release(windows: windows))
        case .scrollWheel: userEnded(tracker.scroll(at: point, windows: windows))
        default: break
        }
    }

    /// Fade out at once, without waiting for the next refresh tick.
    private func userEnded(_ ended: Bool) {
        if ended { aim(0) }
    }

    /// Ordinary windows of other apps on the active Space, front to back, in Cocoa's coordinates; nil when the window
    /// server gives no list. Of apps with a place in the Dock only: a helper's full-screen see-through window (the pointer
    /// Cua Driver draws) covers nothing.
    static func readWindows() -> [DimmingWindow]? {
        guard let primary = NSScreen.main,
              let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        let apps = Set(NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.map(\.processIdentifier))
        let me = ProcessInfo.processInfo.processIdentifier
        return list.compactMap { info in
            guard (info[kCGWindowLayer as String] as? NSNumber)?.intValue == 0,
                  let owner = (info[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value, owner != me, apps.contains(owner),
                  let number = (info[kCGWindowNumber as String] as? NSNumber)?.intValue,
                  let dict = info[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: dict) else { return nil }
            return DimmingWindow(number: number, frame: NSRect(x: bounds.minX, y: primary.frame.height - bounds.maxY,
                                                               width: bounds.width, height: bounds.height))
        }
    }

    private func makePanel() -> NSPanel {
        let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        // Over every app, the Explainer, the Mirror and the Note (whose place is cut out), under the bar and the card
        panel.level = .mainMenu
        // On the Space of the explanation alone, unlike the bar
        panel.collectionBehavior = [.fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.alphaValue = 0
        let content = NSView()
        content.layer = CALayer()
        content.wantsLayer = true
        content.layer?.addSublayer(shape)
        panel.contentView = content
        return panel
    }
}

extension HUD {
    /// Decide what is explained now and show Dimming around it.
    ///
    /// Why it exists: a card or a Note over an editor full of code left the reader to look for the lines it meant.
    /// Called by {@link HUD.applyActivity} on every refresh tick and by {@link HUD.applySetting}.
    func updateDimming() {
        let allowed = DimmingRule.isAllowed(settingOn: settings.isOn("explain.dimming"), hudHidden: hudHidden,
                                            performing: lastActivity == .performing, stopped: isStopOn())
        guard let screen = NSScreen.main else {
            dimming.listen(false)
            dimming.hide()
            return
        }
        let next = dimming.tracker.newest(of: DimmingRule.explanations(card: askInSight ? (askID, askAnchor) : nil,
                                                                       note: explainedNote(), on: screen.frame))
        // The windows are read only while they can change something
        var isKnown = true
        if next == nil {
            dimming.tracker.look(at: nil, windows: [])
        } else if allowed, next != dimming.tracker.explanation || dimming.tracker.needsWindows {
            // Without a list nobody knows what lies at the target: nothing is lit until the next one
            if let windows = dimming.windows() { dimming.tracker.look(at: next, windows: windows) } else { isKnown = false }
        }
        // Also with the HUD hidden, during Stop or with the setting off: who scrolls then has moved the target too. Not
        // while the agent acts, whose clicks and scrolls say nothing about the user
        dimming.listen(lastActivity != .performing && dimming.tracker.needsWindows)
        if allowed, isKnown, dimming.tracker.shown?.intersects(screen.frame) == true { showDimming(on: screen) } else { dimming.hide() }
    }

    /// The open Note and its anchor, for {@link HUD.updateDimming}: once it is on screen, and for two seconds while the
    /// next one draws its page in its place, so that nothing lights up between two Notes. A Note whose page never comes
    /// must not leave the screen dark.
    private func explainedNote() -> (id: String, anchor: NSRect?)? {
        if notePopup.panel.isVisible {
            dimming.noteUnseenSince = nil
        } else {
            let since = dimming.noteUnseenSince ?? actingClock()
            dimming.noteUnseenSince = since
            guard dimming.goal == 1, actingClock() - since < 2 else { return nil }
        }
        return notePopup.explained
    }

    /// Follow the HUD's own surfaces between two refresh ticks: a Note being dragged, a Code preview that opens or goes.
    /// Called by the fast timer; it does nothing unless Dimming shows on the Space the user looks at. Only the refresh tick,
    /// which knows whether the explanation is on this Space, brings the layer to one.
    func followSurfacesWithDimming() {
        guard dimming.goal == 1, let panel = dimming.panel, panel.isVisible, panel.isOnActiveSpace,
              let screen = NSScreen.main else { return }
        showDimming(on: screen)
    }

    private func showDimming(on screen: NSScreen) {
        guard let target = dimming.tracker.shown else { return }
        var own = codePreviews.panelsOnScreen
        own.append(notePopup.panel)
        // The user writes a question about the target
        if inputBox.surface.hasKeyboard { own.append(mirror) }
        let places = own.filter { $0.isVisible && $0.alphaValue > 0 && $0.isOnActiveSpace }.map(\.frame)
        dimming.show([target] + places, under: dimming.tracker.covers, depth: settings.value("explain.dimmingDepth"), on: screen)
    }
}
