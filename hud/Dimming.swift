// Dimming of the HUD: a dark layer over the display while a Dialog or a Note explains something, with a bright place
// for the thing explained and for the surfaces that explain it (issue 236). What is explained and when Dimming goes
// are plain rules in DimmingRules.swift; this file draws them and hears the user's clicks and scrolls.
import AppKit

/// Rectangle of a screen in Cocoa's coordinates, from the `[x, y, w, h]` that `dw` writes.
///
/// Why it exists: accessibility and screenshots count from the top left, AppKit from the bottom left. Called for the
/// anchor of a Note ({@link HeldNote.read}) and of a Dialog ({@link HUD.updateDialog}).
///
/// @returns nil when the value is no list of four numbers.
func cocoaRect(_ value: Any?) -> NSRect? {
    guard let v = (value as? [NSNumber])?.map({ CGFloat($0.doubleValue) }), v.count == 4, let primary = NSScreen.main else { return nil }
    return NSRect(x: v[0], y: primary.frame.height - v[1] - v[3], width: v[2], height: v[3])
}

/// The dark layer and what it follows. Held by the HUD as {@link HUD.dimming}.
final class Dimming {
    var tracker = DimmingTracker()
    /// Which page of the Explainer is explained.
    var page = DimmingPage()
    /// The click-through window with the dark layer. Created on first use.
    private(set) var panel: NSPanel?
    let shape = CAShapeLayer()
    /// What stays bright, in screen coordinates: the target first, then the HUD's own surfaces.
    private(set) var bright: [NSRect] = []
    /// What the shape was made for. Apart, for a Mirror that goes from what covers the page to what is lit is one rectangle
    /// in either.
    private struct Drawn: Equatable {
        let places: [NSRect], covers: [NSRect], isPage: Bool, screen: NSRect
    }
    private var drawn: Drawn?
    /// When the open Note went out of sight, on the acting UI's clock ({@link HUD.explainedNote}).
    var noteUnseenSince: TimeInterval?
    /// 1 while Dimming is wanted, 0 otherwise; {@link Dimming.step} moves the opacity there.
    private(set) var goal = 0.0
    private(set) var opacity = 0.0
    private var lastStep: TimeInterval?
    private var monitors: [Any] = []
    var isListening: Bool { !monitors.isEmpty }
    /// The screen is dark around a page.
    var showsPage: Bool { goal == 1 && tracker.explanation?.isPage == true }
    /// Ordinary windows of other apps and the Explainer's, front to back; nil when the window server gave no list. The
    /// acting check puts its own list here.
    lazy var windows: () -> [DimmingWindow]? = { [weak self] in Dimming.readWindows(explainer: self?.explainer) }
    /// The acting UI's clock ({@link HUD.actingClock}), which the acting check steps by hand.
    var clock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    /// Whether a click at a point of the screen lands on a surface of the HUD that floats over the apps. The Explainer is
    /// none while it stacks with their windows. (`NSWindow.windowNumber(at:)` answered 0 for the Dialog in some runs.)
    /// The acting check answers for itself.
    var landsOnHUD: (NSPoint) -> Bool = { point in
        NSApp.windows.contains {
            $0.isVisible && $0.alphaValue > 0 && !$0.ignoresMouseEvents && $0.level.rawValue > NSWindow.Level.normal.rawValue
                && $0.isOnActiveSpace && $0.frame.contains(point)
        }
    }
    /// The app in front when the screen had gone dark around a page.
    private var darkSince: pid_t?
    /// True once a look found another app in front.
    private var sawAnotherApp = false
    /// The app in front now. The acting check answers for itself.
    var frontApp: () -> pid_t? = { NSWorkspace.shared.frontmostApplication?.processIdentifier }
    /// The Mirror, and the explanation during which the user wrote, clicked or scrolled in it, or opened an Answer.
    weak var mirror: NSWindow?
    private var mirrorUsedFor: String?
    /// The user works with the Mirror while this is explained: it stays lit until the next explanation.
    var isMirrorInUse: Bool { mirrorUsedFor != nil && mirrorUsedFor == tracker.explanation?.id }
    func useMirror() { mirrorUsedFor = tracker.explanation?.id }
    /// The Explainer. Its clicks and scrolls mean that the user reads something else, unless its page is explained.
    weak var explainer: NSWindow?

    /// Darken all but these places.
    ///
    /// Called by {@link HUD.showDimming}, on every refresh tick and on the fast timer while Dimming shows.
    ///
    /// @param places - What stays bright, the target first.
    /// @param covers - Windows over a part of the target: they stay dark.
    /// @param isPage - Whether the target is the Explainer, whose outline the light follows.
    /// @param depth - How dark the rest is, 0 to 1.
    func show(_ places: [NSRect], under covers: [NSRect], isPage: Bool, depth: Double, on screen: NSScreen) {
        aim(1)
        let panel = self.panel ?? makePanel()
        self.panel = panel
        if panel.frame != screen.frame { panel.setFrame(screen.frame, display: true) }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        shape.fillColor = CGColor(gray: 0, alpha: CGFloat(depth))
        // The display counts too: a new resolution needs a new shape around the same places
        let wanted = Drawn(places: places, covers: covers, isPage: isPage, screen: screen.frame)
        if drawn != wanted {
            drawn = wanted
            bright = places
            shape.frame = CGRect(origin: .zero, size: screen.frame.size)
            shape.path = Dimming.path(around: places, under: covers, isPage: isPage, on: screen.frame)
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
    static func path(around places: [NSRect], under covers: [NSRect], isPage: Bool, on screen: NSRect) -> CGPath {
        var clear = CGMutablePath() as CGPath
        for (index, place) in places.enumerated() {
            // A surface of the HUD, the Explainer too, has an outline of its own; a thing in an app gets a little room
            let hasRoom = index == 0 && !isPage
            let rect = (hasRoom ? place.insetBy(dx: -DimmingRule.margin, dy: -DimmingRule.margin) : place)
                .offsetBy(dx: -screen.minX, dy: -screen.minY)
            let radius = min(hasRoom ? 6 : surfaceCornerRadius, rect.width / 2, rect.height / 2)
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
    /// HUD's own Dialogs and Notes end nothing; the Explainer is heard through the local one.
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
            self?.hear(in: event.window)
            return event
        }
        monitors = [global, local].compactMap { $0 }
    }

    /// Take one click or scroll that went to a window of the HUD: in the Explainer the user reads something else, unless
    /// its page is what is explained. The Mirror lights up.
    func hear(in window: NSWindow?) {
        if let mirror, window === mirror { useMirror() }
        if let explainer, window === explainer, tracker.explanation?.isPage != true { userEnded(tracker.end()) }
    }

    /// Take one mouse event that went to another app.
    ///
    /// A press on the empty part of a Dialog or a Note comes here too: the window server takes it for a drag of the window
    /// and never hands it to the HUD. The user has not turned to another app then. The same goes for the header of a lit page.
    func hear(_ type: NSEvent.EventType, at point: NSPoint) {
        guard !landsOnHUD(point), let windows = windows(), !tracker.isInPage(point, windows: windows) else { return }
        switch type {
        case .leftMouseDown, .rightMouseDown, .otherMouseDown: tracker.press(windows: windows)
        case .leftMouseUp, .rightMouseUp, .otherMouseUp: userEnded(tracker.release(windows: windows))
        case .scrollWheel: userEnded(tracker.scroll(at: point, windows: windows))
        default: break
        }
    }

    /// Notice that the user turned from the page to another app without a click (⌘Tab).
    ///
    /// Why it exists: the app they use now would stay dark. A question written in the Mirror gives the keyboard back to the
    /// app from before, which is no other one. A change of the Space brings another app in front too, a moment before or
    /// after the window server names the new Space: so the app counts from when the screen is fully dark, and another one
    /// at the second look, with the page still on the Space. Called by {@link HUD.updateDimming} on every refresh tick.
    func followFrontApp() {
        guard tracker.explanation?.isPage == true, goal == 1, opacity == 1, explainer?.isOnActiveSpace == true else {
            (darkSince, sawAnotherApp) = (nil, false)
            return
        }
        guard let app = frontApp(), app != ProcessInfo.processInfo.processIdentifier else { return }
        guard let darkSince, darkSince != app else {
            (darkSince, sawAnotherApp) = (app, false)
            return
        }
        if sawAnotherApp { userEnded(tracker.end()) }
        sawAnotherApp = true
    }

    /// Fade out at once, without waiting for the next refresh tick.
    private func userEnded(_ ended: Bool) {
        if ended { aim(0) }
    }

    /// Ordinary windows of other apps and the Explainer's on the active Space, front to back, in Cocoa's coordinates; nil
    /// when the window server gives no list. Of apps with a place in the Dock only: a helper's full-screen see-through
    /// window (the pointer Cua Driver draws) covers nothing.
    static func readWindows(explainer: NSWindow?) -> [DimmingWindow]? {
        guard let primary = NSScreen.main,
              let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        let apps = Set(NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.map(\.processIdentifier))
        let me = ProcessInfo.processInfo.processIdentifier
        return list.compactMap { info in
            guard let owner = (info[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value,
                  let number = (info[kCGWindowNumber as String] as? NSNumber)?.intValue else { return nil }
            // The Explainer at whatever level it is: 常に手前 puts it over every window here
            let isExplainer = owner == me && number == explainer?.windowNumber
            guard isExplainer || ((info[kCGWindowLayer as String] as? NSNumber)?.intValue == 0 && owner != me && apps.contains(owner)),
                  let dict = info[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: dict) else { return nil }
            return DimmingWindow(number: number, frame: NSRect(x: bounds.minX, y: primary.frame.height - bounds.maxY,
                                                               width: bounds.width, height: bounds.height), isExplainer: isExplainer)
        }
    }

    private func makePanel() -> NSPanel {
        let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        // Over every app, the Explainer, the Mirror and the Note (whose place is cut out), under the bar and the Dialog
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
        content.uiTerm = .dimming
        // Only where the screen is dark: not in the bright places, and not while it lights up
        content.uiTermArea = { [weak self] point in self.map { $0.goal == 1 && $0.shape.path?.contains(point, using: .evenOdd) == true } ?? false }
        return panel
    }
}

extension HUD {
    /// Decide what is explained now and show Dimming around it.
    ///
    /// Why it exists: a Dialog or a Note over an editor full of code left the reader to look for the lines it meant.
    /// Called by {@link HUD.applyActivity} on every refresh tick and by {@link HUD.applySetting}.
    func updateDimming() {
        let allowed = DimmingRule.isAllowed(settingOn: settings.isOn("explain.dimming"), hudHidden: hudHidden,
                                            performing: lastActivity == .performing, stopped: isStopOn())
        guard let screen = NSScreen.main else {
            dimming.listen(false)
            dimming.hide()
            return
        }
        dimming.followFrontApp()
        let next = dimming.tracker.newest(of: DimmingRule.explanations(dialog: dialogInSight ? (dialog.id, dialog.anchor) : nil,
                                                                       note: explainedNote(), page: explainedPage(),
                                                                       annotation: explainedAnnotation(on: screen), on: screen.frame))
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
        if notePanel.panel.isVisible {
            dimming.noteUnseenSince = nil
        } else {
            guard settings.isOn("note.on") else { return nil }
            let since = dimming.noteUnseenSince ?? actingClock()
            dimming.noteUnseenSince = since
            guard dimming.goal == 1, actingClock() - since < 2 else { return nil }
        }
        return notePanel.explained
    }

    /// The page that is explained and the Explainer's frame, for {@link HUD.updateDimming}: once the page came for its Dialog
    /// ({@link HUD.bringPageForDialog}), and while the next page takes its place ({@link DimmingPage}). The user goes on
    /// reading behind a Dialog that a click in the page sent back ({@link HUD.tuckDialog}) or that waits as a strip at the edge.
    private func explainedPage() -> (id: String, anchor: NSRect?)? {
        let panel = explainer.panel
        // The user stopped the agent, or the Dialog was answered and the agent turned to an app or the user closed the page:
        // the next Dialog starts afresh
        if isStopOn() || (dialog.id.isEmpty && (explainer.isAside || !panel.isVisible)) {
            dimming.page = DimmingPage()
            return nil
        }
        // A Dialog answered before its page came explained none: nothing goes dark after 次へ
        guard let explained = dimming.page.look(dialog: dialog.id.isEmpty ? nil : dialog.id, isForPage: dialog.isForPage && dialog.pageCameFor == dialog.id,
                                           arrivals: explainer.arrivals, stepRuns: preparedStepIsActing, now: actingClock()),
              dialog.id.isEmpty || (dialog.panel.isVisible && dialog.panel.isOnActiveSpace),
              panel.isVisible, panel.alphaValue > 0, panel.isOnActiveSpace else { return nil }
        return (explained, panel.frame)
    }

    /// Follow the HUD's own surfaces between two refresh ticks: a Note being dragged, a Code preview that opens or goes, the
    /// Explainer moved or resized while its page is lit.
    /// Called by the fast timer; it does nothing unless Dimming shows on the Space the user looks at. Only the refresh tick,
    /// which knows whether the explanation is on this Space, brings the layer to one.
    func followSurfacesWithDimming() {
        guard dimming.goal == 1, let panel = dimming.panel, panel.isVisible, panel.isOnActiveSpace,
              let screen = NSScreen.main else { return }
        showDimming(on: screen)
    }

    /// The Mirror stands over the Explainer: always, but with 常に手前 on, where a click puts either one in front.
    private func mirrorIsOverPage() -> Bool {
        guard explainer.panel.level.rawValue >= mirror.level.rawValue else { return true }
        // Front to back
        let order = (NSWindow.windowNumbers(options: []) ?? []).map(\.intValue)
        guard let above = order.firstIndex(of: mirror.windowNumber), let page = order.firstIndex(of: explainer.panel.windowNumber) else { return true }
        return above < page
    }

    private func showDimming(on screen: NSScreen) {
        guard let shown = dimming.tracker.shown else { return }
        let isPage = dimming.tracker.explanation?.isPage == true
        var own = codePreviews.panelsOnScreen
        own.append(notePanel.panel)
        // Behind the page it lies under the dark layer: what shows of it stays readable
        if isPage, dialog.isTucked { own.append(dialog.panel) }
        // The user writes a question about the target, waits for its Answer or reads in the Mirror
        if inputBox.surface.hasKeyboard { dimming.useMirror() }
        let mirrorIsLit = dimming.isMirrorInUse || !answers.preparing.isEmpty || !answers.unread.isEmpty
        if mirrorIsLit { own.append(mirror) }
        let places = own.filter { $0.isVisible && $0.alphaValue > 0 && $0.isOnActiveSpace }.map(\.frame)
        var covers = dimming.tracker.covers
        // The Mirror floats over the page where both stand at the right: else dark as a whole, not cut in two by the page's light
        if isPage, !mirrorIsLit, mirror.isVisible, mirror.alphaValue > 0, mirror.isOnActiveSpace, mirrorIsOverPage() { covers.append(mirror.frame) }
        dimming.show([isPage ? explainer.panel.frame : shown] + places, under: covers, isPage: isPage,
                     depth: settings.value("explain.dimmingDepth"), on: screen)
    }
}
