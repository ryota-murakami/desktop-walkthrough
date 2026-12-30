// Screen border of the HUD: a glowing blue line around the display while the agent has the Mac,
// the way an agent marks the page it operates. It says "the agent is driving this Mac now: using it
// yourself would collide". The border's shape, colour and fade are plain functions in
// BorderGlow.swift; this file creates a click-through window that shows them.
// Methods of the HUD class.
import AppKit

/// What a border window's image was built for. A window gets a new image only when one of these
/// differs for its screen.
struct BorderImageKey: Equatable {
    /// Pixels per point of the screen.
    let scale: Int
    /// Width of the opaque line, in points.
    let lineWidth: Double
    /// False with "Reduce transparency": the line alone.
    let glow: Bool
    /// The setting `border.glowStrength`.
    let strength: Double
}

extension HUD {
    // MARK: screen border

    /// Decide whether the border shows, and keep its one window on this Mac's display (`NSScreen.main`).
    ///
    /// Why it exists: the user switched to another app in the middle of a performed step, the agent's
    /// keys were refused or went nowhere and the step fell apart; while the agent only waits, edits
    /// its skill or checks something, the user is free to use the Mac. The stop button says the same
    /// at one end of the bar; the border says it wherever the user is looking.
    /// It takes no argument: {@link ActingRule.showsBorder} decides from the state and the mode the
    /// HUD last saw, so every caller gets the same answer. Called by {@link HUD.applyActivity} on
    /// every refresh tick (the display scale can change), and by
    /// {@link HUD.applySetting} and {@link HUD.applyDisplayOptions}.
    /// It only sets what is wanted; {@link HUD.stepBorderFade} moves the opacity there.
    func updateScreenBorder() {
        let settingOn = settings.isOn("border.performing")
        // Asked only while there is one: preparedStepIsActing reads a file
        if borderSample != .none, !ActingRule.allowsBorderSample(activity: lastActivity, preparedStep: preparedStepIsActing(),
                                                                 hudHidden: hudHidden, settingOn: settingOn) { borderSample = .none }
        let wanted = borderSample != .none
            || ActingRule.showsBorder(performing: lastActivity == .performing, typing: lastMode == "typing", hudHidden: hudHidden, settingOn: settingOn)
        let nextTarget = wanted ? 1.0 : 0.0
        // Anchor the fade clock when a fade begins or reverses so a main-thread stall before the
        // change is never charged to the new fade's first tick
        if nextTarget != borderTarget { borderFadeTick = actingClock() }
        borderTarget = nextTarget
        // Hidden or shown with the HUD's shortcut: the border goes and comes at once
        let hiddenChanged = hudHidden != borderHudHidden
        borderHudHidden = hudHidden
        if BorderGlow.fadeDuration(hudHidden: hudHidden || hiddenChanged) == 0 {
            borderOpacity = borderTarget
        }
        // Neither wanted nor on its way out: no window stays on screen
        guard wanted || borderOpacity > 0 else {
            if screenBorder?.isVisible == true { screenBorder?.orderOut(nil) }
            return
        }
        guard let screen = NSScreen.main else { return }
        let window = screenBorder ?? makeBorderWindow()
        screenBorder = window
        if window.frame != screen.frame { window.setFrame(screen.frame, display: true) }
        applyBorderImage(to: window, on: screen)
        window.alphaValue = CGFloat(borderOpacity)
        // Behind the HUD's own windows of its level: a strong light would colour an open settings card. It stays in front
        // of the menu bar and its icons (the window list in the VM)
        if !window.isVisible { window.order(.below, relativeTo: 0) }
    }

    /// Show the border as it now looks, because a slider of its settings moved ({@link BorderSample}).
    ///
    /// The settings card calls it for every move, also one of less than a step: a slider pressed again keeps the sample.
    /// While the agent acts nothing happens here, and the border itself takes the new look ({@link HUD.applySetting}).
    /// Only the border shows: the acting label, 停止 and its shortcut follow the session's state alone.
    func sampleBorder() {
        borderSample = .moved(at: actingClock(), buttonDown: NSEvent.pressedMouseButtons & 1 == 1)
        updateScreenBorder()
    }

    /// Move the border's opacity one step toward what is wanted, and let a sample end.
    ///
    /// Why it exists: the border fades in and out over 0.2 s, and the fade is plain state stepped by
    /// a timer, not an animation of the window server: a change of mind turns it around from where
    /// it is, and a check can read it. Called by the fast timer; the time passed is read from
    /// {@link HUD.actingClock}.
    func stepBorderFade() {
        let now = actingClock()
        let sample = borderSample.stepped(at: now, buttonDown: NSEvent.pressedMouseButtons & 1 == 1)
        // A demonstration that began since the last refresh is about to take the border over: no fade out before it does
        if sample != borderSample, sample != .none || !exists(demonstrationPath) {
            borderSample = sample
            updateScreenBorder()
        }
        let passed = now - (borderFadeTick ?? now)
        borderFadeTick = now
        guard borderOpacity != borderTarget else { return }
        let duration = BorderGlow.fadeDuration(hudHidden: hudHidden)
        borderOpacity = BorderGlow.fadeStep(current: borderOpacity, target: borderTarget, dt: passed, duration: duration)
        screenBorder?.alphaValue = CGFloat(borderOpacity)
        // Faded out: the window leaves the screen. Not at the start of a fade in, which is at 0 too
        if borderOpacity == 0, borderTarget == 0 {
            if screenBorder?.isVisible == true { screenBorder?.orderOut(nil) }
        }
    }

    /// Give one border window the image for its screen, when the one it has was built for something else.
    ///
    /// @param window - The click-through panel that surrounds the display.
    /// @param screen - The screen the window surrounds.
    private func applyBorderImage(to window: NSPanel, on screen: NSScreen) {
        let glow = BorderGlow.glows(reduceTransparency: DisplayOptions.reduceTransparency)
        let key = BorderImageKey(scale: max(1, Int(screen.backingScaleFactor.rounded(.up))),
                                 lineWidth: Double(screenBorderWidth(on: screen)),
                                 glow: glow, strength: glow ? settings.value("border.glowStrength") : 1)
        guard screenBorderImage != key, let layer = window.contentView?.layer else { return }
        let points = BorderGlow.side(strength: key.strength), side = Int(points) * key.scale
        let bytes = Data(BorderGlow.pixels(scale: key.scale, lineWidth: key.lineWidth, glow: key.glow, strength: key.strength))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB), let provider = CGDataProvider(data: bytes as CFData),
              let image = CGImage(width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: side * 4,
                                  space: space, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                                  provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent) else { return }
        // At once: a hosted layer animates each change by itself, and an image stretched by the caps of another
        // colours the middle of the screen on the way
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.contents = image
        // A hosted layer's scale is ours to keep: it says how many of the image's pixels are one point
        layer.contentsScale = CGFloat(key.scale)
        // The image's corners and edges keep their size, and only the one point in its middle grows
        let cap = CGFloat((points - 1) / 2 / points)
        layer.contentsCenter = CGRect(x: cap, y: cap, width: CGFloat(1 / points), height: CGFloat(1 / points))
        CATransaction.commit()
        screenBorderImage = key
    }

    /// Width of the line on one screen, in points.
    ///
    /// Why it exists: the setting and the screen are read here, and {@link BorderGlow.lineWidth}
    /// bounds the width. Called by {@link HUD.applyBorderImage}
    /// on every refresh tick and when the setting changes.
    ///
    /// @param screen - The screen the line surrounds; its scale gives the size of one physical pixel.
    /// @returns The width {@link BorderGlow.lineWidth} gives for the setting on this screen.
    private func screenBorderWidth(on screen: NSScreen) -> CGFloat {
        CGFloat(BorderGlow.lineWidth(chosen: settings.value("border.width"), scale: Double(screen.backingScaleFactor)))
    }

    /// A transparent window that only shows the border's image and lets every click through.
    private func makeBorderWindow() -> NSPanel {
        let window = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        // Above the menu bar and the Dock, like the bar; not screen-saver level (that blocks Space switching)
        window.level = .statusBar
        window.collectionBehavior = hudCollectionBehavior
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = false
        window.ignoresMouseEvents = true
        window.hidesOnDeactivate = false
        let outline = NSView()
        // A layer of its own, given before wantsLayer: AppKit may replace the contents of a layer it
        // manages. One small image is stretched over the screen (applyBorderImage)
        let layer = CALayer()
        layer.contentsGravity = .resize
        outline.layer = layer
        outline.wantsLayer = true
        window.contentView = outline
        outline.uiTerm = .screenBorder
        // The window is as large as the display: only the line and what is close beside it are the border
        outline.uiTermArea = { [weak self, weak outline] point in
            guard let self, let outline, let screen = outline.window?.screen else { return false }
            return UITermRule.isOnBorder(point, of: outline.bounds.size, lineWidth: Double(self.screenBorderWidth(on: screen)))
        }
        return window
    }
}
