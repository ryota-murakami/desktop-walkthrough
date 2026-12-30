// Conversation mirror of the HUD: the feed, folding, zoom, the wiring of the Input box (InputBox.swift) and
// focus hand-back, plus the panel and text classes it uses. Methods of the HUD class; its stored views are in HUD.swift.
import AppKit

/// Panel that can take keyboard input (for the Input box) without activating the app.
final class KeyablePanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

/// The app that was frontmost before the HUD, updated whenever another app activates.
var lastOtherApp: NSRunningApplication? {
    didSet {
        // A trip through the browser leaves the last editor first in a Code preview.
        if let id = lastOtherApp?.bundleIdentifier, CodeEditor.supported.contains(where: { $0.bundleID == id }) {
            lastCodeEditor = id
        }
    }
}
private(set) var lastCodeEditor: String?
private var activationObserver: NSObjectProtocol?

/// Start remembering which app the person was using, so the Input box can hand focus back.
/// Called once at launch.
func startActivationObserver() {
    // Seed with the currently frontmost external app so Stop works even before the user switches apps
    if let front = NSWorkspace.shared.frontmostApplication,
       front.processIdentifier != ProcessInfo.processInfo.processIdentifier {
        lastOtherApp = front
    }
    activationObserver = NSWorkspace.shared.notificationCenter.addObserver(
        forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
    ) { note in
        if let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
           app.processIdentifier != ProcessInfo.processInfo.processIdentifier {
            lastOtherApp = app
        }
    }
}

/// The most recently active non-HUD app while it is still running, or nil if none is available.
///
/// Why it exists: Stop focus, a summon and a direct click in the Input box must refresh from the latest
/// live external app without duplicating termination checks. Called by {@link HUD.buildMirror}
/// (`inputBox.onKeyboardChange`), {@link HUD.mirrorKeyChanged}, {@link HUD.focusMirrorInput} and {@link HUD.summonMirror}.
///
/// @returns `lastOtherApp` when present and not terminated, otherwise `nil`.
func currentOtherApp() -> NSRunningApplication? {
    guard let app = lastOtherApp, !app.isTerminated else { return nil }
    return app
}

/// Conversation view whose folded entries open on the first click, even when the mirror is not key.
final class FeedTextView: NSTextView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// One edge or corner of a HUD panel: dragging it moves only that side, like a normal window border,
/// and the pointer shows the matching resize shape over it.
final class EdgeResizeHandle: HoverCursorView {
    struct Edges: OptionSet { let rawValue: Int
        static let left = Edges(rawValue: 1), right = Edges(rawValue: 2), bottom = Edges(rawValue: 4), top = Edges(rawValue: 8) }
    let edges: Edges
    var onResize: ((NSRect) -> Void)?
    private var start = NSPoint.zero
    private var startFrame = NSRect.zero
    private lazy var resizeCursor = frameResizeCursor(for: edges)
    override var hoverCursor: NSCursor { resizeCursor }
    /// Views the handle leaves the pointer to where it lies over them, nil for none.
    ///
    /// Why it exists: the Status bar's height handles lie along its edges, over the edges of its
    /// buttons on a thin bar, and a press there resized the bar instead of pressing the button. Set
    /// by {@link HUD.buildStatusBar} to the bar's buttons that show; the panels' handles leave it nil.
    var yieldsTo: (() -> [NSView])?
    init(_ edges: Edges) {
        self.edges = edges
        super.init(frame: .zero)
        uiTerm = .resizeHandle
        // Where it leaves the pointer to a button, the button is what lies there
        uiTermArea = { [weak self] point in
            guard let self, let superview = self.superview else { return true }
            return !self.yields(at: self.convert(point, to: superview))
        }
    }
    required init?(coder: NSCoder) { fatalError("not used") }
    /// The first click must start the drag: the panel is never the key window.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    /// True when a point lies on the face of a view the handle yields to.
    ///
    /// @param point - A point in the superview's coordinates, where the yielded views' frames are too.
    private func yields(at point: NSPoint) -> Bool {
        guard let superview, let views = yieldsTo?() else { return false }
        return views.contains { $0.convert($0.bounds, to: superview).contains(point) }
    }
    /// Nothing over a view it yields to: the view under the handle takes the press.
    override func hitTest(_ point: NSPoint) -> NSView? {
        guard let hit = super.hitTest(point), !yields(at: point) else { return nil }
        return hit
    }
    /// The arrow over a view it yields to, where a press reaches that view; the resize cursor elsewhere.
    override func cursor(at point: NSPoint) -> NSCursor {
        guard let superview else { return resizeCursor }
        return yields(at: convert(point, to: superview)) ? .arrow : resizeCursor
    }
    override func mouseDown(with event: NSEvent) {
        // Where the press was made: the pointer has gone on when a busy HUD hears of it, and that way counts too
        start = window?.convertPoint(toScreen: event.locationInWindow) ?? NSEvent.mouseLocation
        startFrame = window?.frame ?? .zero
    }
    override func mouseDragged(with event: NSEvent) {
        resizeCursor.set()
        let p = NSEvent.mouseLocation
        let dx = p.x - start.x, dy = p.y - start.y
        var r = startFrame
        if edges.contains(.left) { r.origin.x += dx; r.size.width -= dx }
        if edges.contains(.right) { r.size.width += dx }
        if edges.contains(.bottom) { r.origin.y += dy; r.size.height -= dy }
        if edges.contains(.top) { r.size.height += dy }
        onResize?(r)
    }
    override func draw(_ dirtyRect: NSRect) {
        // Only the bottom-right corner shows grip lines; the other handles are invisible borders
        guard edges == [.right, .bottom] else { return }
        NSColor.white.withAlphaComponent(0.55).setStroke()
        let path = NSBezierPath()
        path.lineWidth = 1.5
        for d in [4.0, 8.0, 12.0] {
            path.move(to: NSPoint(x: bounds.maxX - d, y: 2))
            path.line(to: NSPoint(x: bounds.maxX - 2, y: d))
        }
        path.stroke()
    }
}

extension HUD {
    /// Show the resize cursor on the border of the Explainer, the Mirror and the Code previews, and take it away once the
    /// pointer has left the border.
    ///
    /// Why it exists (issue 329): the window server gives most moves of the pointer to the app in front, and the tracking area
    /// of a handle ({@link HoverCursorView}) works from the few that the HUD gets itself. So a border 6 pt wide was often
    /// reached with the arrow still on. A drag makes the areas anew, and the exit that follows is for one that is gone: the
    /// resize cursor then stayed over the page. Called by {@link HUD.pointerMoveWatcher}, which hears every move.
    func updateEdgeCursor() {
        // A drag keeps the shape it began with, also where the pointer runs ahead of the edge
        guard NSEvent.pressedMouseButtons == 0 else { return }
        let mouse = NSEvent.mouseLocation
        let panels = [explainer.panel, mirror] + codePreviews.panels.map(\.panel)
        guard panelEdgeHovered || panels.contains(where: { $0.isVisible && PanelEdgeRule.isOnBorder(mouse, of: $0.frame) }) else { return }
        // Whatever lies over the panel, or beside it, sets its own shape
        let front = NSWindow.windowNumber(at: mouse, belowWindowWithWindowNumber: 0)
        guard let panel = panels.first(where: { $0.windowNumber == front }), let root = panel.contentView else {
            panelEdgeHovered = false
            return
        }
        let place = panel.convertPoint(fromScreen: mouse)
        var view = root.hitTest(root.superview?.convert(place, from: nil) ?? place)
        while let inner = view, !(inner is HoverCursorView) { view = inner.superview }
        let surface = view as? HoverCursorView
        let isOnEdge = surface is EdgeResizeHandle
        // Beside the handles the page and the buttons set their own shapes: one word when the pointer leaves an edge, and no more
        if isOnEdge || panelEdgeHovered { (surface.map { $0.cursor(at: $0.convert(place, from: nil)) } ?? .arrow).set() }
        panelEdgeHovered = isOnEdge
    }
}

/// Pin resize handles to the borders of a floating panel's root view (6pt sides, 14pt corners).
/// Call it after the content was added, so the handles sit above it. Used by the mirror, the explainer
/// and the code previews.
///
/// @param sibling - A subview the handles go under (the first button of the header): a corner
///   handle that lay over the close button turned a click near the corner into a resize.
func pinEdgeHandles(_ handles: [EdgeResizeHandle], to root: NSView, below sibling: NSView? = nil) {
    let edge: CGFloat = 6, corner: CGFloat = 14
    for h in handles {
        h.translatesAutoresizingMaskIntoConstraints = false
        if let sibling { root.addSubview(h, positioned: .below, relativeTo: sibling) } else { root.addSubview(h) }
        let e = h.edges
        var c: [NSLayoutConstraint] = []
        let isCorner = (e.contains(.left) || e.contains(.right)) && (e.contains(.top) || e.contains(.bottom))
        if e.contains(.left) { c.append(h.leadingAnchor.constraint(equalTo: root.leadingAnchor)) }
        if e.contains(.right) { c.append(h.trailingAnchor.constraint(equalTo: root.trailingAnchor)) }
        if e.contains(.top) { c.append(h.topAnchor.constraint(equalTo: root.topAnchor)) }
        if e.contains(.bottom) { c.append(h.bottomAnchor.constraint(equalTo: root.bottomAnchor)) }
        if isCorner {
            c += [h.widthAnchor.constraint(equalToConstant: corner), h.heightAnchor.constraint(equalToConstant: corner)]
        } else if e.contains(.left) || e.contains(.right) {
            c += [h.widthAnchor.constraint(equalToConstant: edge), h.topAnchor.constraint(equalTo: root.topAnchor, constant: corner),
                  h.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -corner)]
        } else {
            c += [h.heightAnchor.constraint(equalToConstant: edge), h.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: corner),
                  h.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -corner)]
        }
        NSLayoutConstraint.activate(c)
    }
}

extension HUD {
    // MARK: mirror

    @objc func closeMirror() { settings.set("mirror.visible", 0) }

    /// The mod's state says busy/idle.
    func syncModState() {
        // The Input box's hint names what Esc does, and that depends on whether a turn runs
        let wasBusy = modBusy
        defer {
            if wasBusy != modBusy { inputBox.refresh() }
            showMirrorState()
        }
        guard let data = FileManager.default.contents(atPath: statePath),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            modBusy = nil
            modTurnId = nil
            modTurnStartedAt = nil
            modReportsTools = false
            return
        }
        let busy = obj["busy"] as? Bool ?? false
        modBusy = busy
        modReportsTools = (obj["tools"] as? Bool) == true
        let turnId = StopControlRule.turnId(from: obj)
        if turnId != modTurnId {
            modTurnId = turnId
            if turnId != nil {
                if let ms = obj["at"] as? Double, ms > 0 {
                    modTurnStartedAt = Date(timeIntervalSince1970: ms / 1000.0)
                } else if let ms = obj["at"] as? Int, ms > 0 {
                    modTurnStartedAt = Date(timeIntervalSince1970: Double(ms) / 1000.0)
                } else {
                    modTurnStartedAt = mtime(statePath) ?? Date()
                }
            } else {
                modTurnStartedAt = nil
            }
        }
    }

    /// Say in the Mirror's header what the session does, in the longest words that end before the zoom buttons.
    ///
    /// Why it exists: on a Mirror of 397 pt the words of a waiting session ran under the − button. Called at every look at the
    /// Bridge's state, so that they are whole again once the Mirror is wide.
    private func showMirrorState() {
        let words: [String], colour: NSColor
        switch modBusy {
        case true?: (words, colour) = (["● 作業中"], .systemGreen)
        case false?: (words, colour) = (["○ 待機中（メッセージ待ち）", "○ 待機中"], .systemYellow)
        case nil: (words, colour) = (["（Bridge 未接続）", "Bridge 未接続"], .labelColor)
        }
        let room = mirrorZoomOut.frame.minX - Self.mirrorStateGap - mirrorStateLabel.frame.minX
        let font = mirrorStateLabel.font ?? NSFont.systemFont(ofSize: 12, weight: .medium)
        // A text field keeps 2 pt free on each side of its text. A Mirror that was never laid out has no room to go by
        let text = words.first { room <= 0 || ceil(($0 as NSString).size(withAttributes: [.font: font]).width) + 4 <= room } ?? words[words.count - 1]
        guard mirrorStateLabel.stringValue != text || mirrorStateLabel.textColor != colour else { return }
        mirrorStateLabel.stringValue = text
        mirrorStateLabel.textColor = colour
    }

    /// Room between the Mirror's state and the zoom buttons.
    private static let mirrorStateGap: CGFloat = 4

    func buildMirror() {
        guard let screen = NSScreen.main else { return }
        suppressMirrorMoveSave = true
        mirror.setFrame(savedMirrorFrame(on: screen) ?? defaultMirrorFrame(on: screen), display: false)
        suppressMirrorMoveSave = false
        mirror.delegate = self
        mirror.level = .floating
        mirror.collectionBehavior = stageCollectionBehavior
        mirror.isOpaque = false
        mirror.backgroundColor = .clear
        mirror.hasShadow = true
        mirror.becomesKeyOnlyIfNeeded = false
        mirror.hidesOnDeactivate = false

        let root = mirrorRoot
        root.wantsLayer = true
        root.layer?.cornerRadius = surfaceCornerRadius
        root.layer?.masksToBounds = true
        // Under everything: a material that blurs what the mirror covers, then the mirror's own
        // colour as a tint, as see-through as the user chose
        mirrorTint.wantsLayer = true
        for layer in [mirrorMaterial, mirrorTint] as [NSView] {
            layer.frame = root.bounds
            layer.autoresizingMask = [.width, .height]
            root.addSubview(layer)
        }
        applyMirrorOpacity()

        mirrorTitle.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        mirrorTitle.textColor = .labelColor
        mirrorStateLabel.font = NSFont.systemFont(ofSize: 12, weight: .medium)

        textView.delegate = self
        textView.isEditable = false
        textView.isSelectable = true
        textView.drawsBackground = false
        textView.textContainerInset = NSSize(width: 8, height: 6)
        textView.isVerticallyResizable = true
        textView.autoresizingMask = [.width]
        textView.textContainer?.widthTracksTextView = true
        scroll.documentView = textView
        scroll.hasVerticalScroller = true
        scroll.drawsBackground = false
        scroll.borderType = .noBorder

        // The Input box (InputBox.swift): the one place to type, under the page and under the feed alike
        inputBox.zoom = { [unowned self] in self.zoom }
        inputBox.clock = { [unowned self] in self.actingClock() }
        inputBox.isBusy = { [unowned self] in self.modBusy == true }
        inputBox.windowIsKey = { [unowned self] in self.mirrorIsKey() }
        inputBox.mirrorHeight = { [unowned self] in self.mirror.frame.height }
        inputBox.announce = { [unowned self] line in self.announce(line) }
        inputBox.onSend = { [unowned self] text in self.submitPrompt(text) }
        // Esc in an empty box stops the running turn (or re-sends an unacknowledged stop): never clears a stop
        inputBox.onInterrupt = { [unowned self] in self.requestStop() }
        inputBox.onAskAside = { [unowned self] in self.askAside($0) }
        inputBox.onFocusAnswers = { [unowned self] in self.focusAnswers() }
        inputBox.onRelease = { [unowned self] in self.returnMirrorFocus() }
        inputBox.onKeyboardChange = { [unowned self] hasKeyboard in
            // Read again each time the box takes the keyboard, also at a click: switching apps in between never
            // leaves a stale app to give the keyboard back to
            if hasKeyboard { self.mirrorPreviousApp = currentOtherApp() }
            // Raise or clear `typing` at once, without waiting up to 0.2 s for the polling timer
            self.updateTypingFlag(forceEditing: hasKeyboard)
        }
        inputBox.onDraftChange = { [unowned self] in self.updateTypingFlag() }
        inputBox.aroundHeightChange = { [unowned self] apply in
            // A feed that follows its end keeps following it; one scrolled back keeps its first line (the clip
            // view keeps its origin). The page does the same by itself
            let clip = self.scroll.contentView
            let followsEnd = clip.bounds.maxY >= (self.scroll.documentView?.frame.maxY ?? 0) - 2
            apply()
            self.mirrorRoot.layoutSubtreeIfNeeded()
            if followsEnd, !self.scroll.isHidden { self.textView.scrollToEndOfDocument(nil) }
        }
        inputBox.build()
        for (part, term) in [(mirrorRoot, .mirror), (scroll, .transcript), (inputBox, .inputBox), (mirrorStateLabel, .mirrorState), (mirrorZoomIn, .zoomButtons),
                             (mirrorZoomOut, .zoomButtons), (mirrorZoomLabel, .zoomButtons), (mirrorCloseButton, .closeButton)] as [(NSView, UITerm)] { part.uiTerm = term }

        mirrorZoomLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        mirrorZoomLabel.textColor = .secondaryLabelColor
        mirrorZoomLabel.alignment = .center
        updateZoomLabel()

        // The page that draws the conversation: under the header, down to the Input box's grip.
        // Hidden until the page and a Transcript are there (see updateMirrorPage)
        mirrorPage.attach()
        mirrorPage.webView.isHidden = true

        mirrorGrip.helpText = "ドラッグで Mirror を移動"
        mirrorGrip.onDragEnd = { [weak self] in self?.handleMirrorDragged() }
        // Invisible 6pt borders on every side and 14pt corners: drag any of them to resize
        for h in mirrorResizeHandles { h.onResize = { [weak self] r in self?.resizeMirror(to: r) } }
        // The header labels sit inside the grip so a drag that starts on them moves the mirror too
        for v in [mirrorGrip, scroll, mirrorPage.webView, inputBox, mirrorZoomIn, mirrorZoomOut, mirrorZoomLabel, mirrorCloseButton] as [NSView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(v)
        }
        for v in [mirrorTitle, mirrorStateLabel] as [NSView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            mirrorGrip.addSubview(v)
        }
        NSLayoutConstraint.activate([
            mirrorGrip.topAnchor.constraint(equalTo: root.topAnchor),
            mirrorGrip.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            mirrorGrip.trailingAnchor.constraint(equalTo: mirrorZoomOut.leadingAnchor, constant: -6),
            mirrorGrip.heightAnchor.constraint(equalToConstant: 36),
            mirrorTitle.centerYAnchor.constraint(equalTo: mirrorGrip.centerYAnchor),
            mirrorTitle.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 10),
            mirrorStateLabel.centerYAnchor.constraint(equalTo: mirrorTitle.centerYAnchor),
            mirrorStateLabel.leadingAnchor.constraint(equalTo: mirrorTitle.trailingAnchor, constant: 12),

            mirrorCloseButton.centerYAnchor.constraint(equalTo: mirrorGrip.centerYAnchor),
            mirrorCloseButton.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -8),
            mirrorCloseButton.widthAnchor.constraint(equalToConstant: 28),
            mirrorCloseButton.heightAnchor.constraint(equalToConstant: 28),
            mirrorZoomIn.centerYAnchor.constraint(equalTo: mirrorGrip.centerYAnchor),
            mirrorZoomIn.trailingAnchor.constraint(equalTo: mirrorCloseButton.leadingAnchor, constant: -12),
            mirrorZoomIn.widthAnchor.constraint(equalToConstant: 28),
            mirrorZoomIn.heightAnchor.constraint(equalToConstant: 28),
            mirrorZoomLabel.centerYAnchor.constraint(equalTo: mirrorGrip.centerYAnchor),
            mirrorZoomLabel.trailingAnchor.constraint(equalTo: mirrorZoomIn.leadingAnchor, constant: -2),
            mirrorZoomLabel.widthAnchor.constraint(equalToConstant: 42),
            mirrorZoomOut.centerYAnchor.constraint(equalTo: mirrorGrip.centerYAnchor),
            mirrorZoomOut.trailingAnchor.constraint(equalTo: mirrorZoomLabel.leadingAnchor, constant: -2),
            mirrorZoomOut.widthAnchor.constraint(equalToConstant: 28),
            mirrorZoomOut.heightAnchor.constraint(equalToConstant: 28),

            scroll.topAnchor.constraint(equalTo: mirrorGrip.bottomAnchor, constant: CGFloat(InputBoxRule.headerGap)),
            scroll.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 4),
            scroll.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -4),
            scroll.bottomAnchor.constraint(equalTo: inputBox.topAnchor),
            mirrorPage.webView.topAnchor.constraint(equalTo: mirrorGrip.bottomAnchor, constant: CGFloat(InputBoxRule.headerGap)),
            mirrorPage.webView.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 4),
            mirrorPage.webView.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -4),
            mirrorPage.webView.bottomAnchor.constraint(equalTo: inputBox.topAnchor),
            // The box is fixed to the Mirror's lower edge and grows upward; its height is its own (InputBox.layoutLines)
            inputBox.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: CGFloat(InputBoxRule.edgeGap)),
            inputBox.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -CGFloat(InputBoxRule.edgeGap)),
            inputBox.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -CGFloat(InputBoxRule.edgeGap)),
        ])
        // Under the header's buttons, over everything else (see pinEdgeHandles)
        pinEdgeHandles(mirrorResizeHandles, to: root, below: mirrorZoomIn)
        mirror.contentView = root
        // A frame saved at a smaller zoom may be too low for the zoom the HUD starts with
        holdMirrorLeastHeight()
    }

    /// Top-right quarter below the menu bar: the mirror's place until the user moves it.
    ///
    /// Its top edge is 33 points under the screen's top, or lower where the menu bar is taller or the
    /// Status bar lies under it in Default Layout ({@link HUD.usableFrame}); and it keeps clear of a
    /// bar left over its top ({@link LayoutRule.cleared}). Called at launch without a saved frame and
    /// by Mirror → 位置とサイズ → リセット.
    /// @param restoringBar - The bar after leaving Default Layout, before the animation begins.
    func defaultMirrorFrame(on screen: NSScreen, restoringBar: NSRect? = nil) -> NSRect {
        let f = screen.frame
        let top = min(f.maxY - 33, usableFrame(of: screen, ignoringBar: restoringBar != nil).maxY)
        let w = f.width / 2, h = (top - f.minY) / 2
        return LayoutRule.cleared(NSRect(x: f.maxX - w, y: top - h, width: w, height: h),
                                  of: restoringBar ?? panel.frame, minHeight: 220, inLayout: restoringBar == nil && isInDefaultLayout)
    }

    /// The frame saved by the last drag, if it still fits on screen, cleared of a Default
    /// Layout bar so a restored mirror never starts with its header behind the bar.
    func savedMirrorFrame(on screen: NSScreen) -> NSRect? {
        guard let s = try? String(contentsOfFile: mirrorFramePath, encoding: .utf8) else { return nil }
        let v = s.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        guard v.count == 4 else { return nil }
        let r = NSRect(x: v[0], y: v[1], width: v[2], height: v[3])
        // A display that is no longer attached would leave the mirror unreachable
        guard NSScreen.main?.frame.intersects(r) == true else { return nil }
        return isInDefaultLayout ? LayoutRule.cleared(r, of: panel.frame, minHeight: 220, inLayout: true) : r
    }

    /// Save the mirror's frame to `mirror-frame`.
    ///
    /// @returns True when the write succeeded.
    @discardableResult
    func saveMirrorFrame() -> Bool {
        let r = mirror.frame
        do {
            try "\(r.minX),\(r.minY),\(r.width),\(r.height)".write(toFile: mirrorFramePath, atomically: true, encoding: .utf8)
            return true
        } catch {
            return false
        }
    }

    /// Hold a dragged mirror under a Default Layout bar at drag release, then save its frame.
    func handleMirrorDragged() {
        if let screen = mirror.screen ?? NSScreen.main {
            let held = LayoutRule.heldUnderBar(mirror.frame, bar: panel.frame, usable: usableFrame(of: screen),
                                               inLayout: isInDefaultLayout, minHeight: 220)
            if held != mirror.frame {
                suppressMirrorMoveSave = true
                mirror.setFrame(held, display: true)
                suppressMirrorMoveSave = false
            }
        }
        saveMirrorFrame()
    }

    /// The least height of the Mirror at the zoom now: one whole line of the Input box and the conversation's
    /// room ({@link InputBoxRule.mirrorLeastHeight}).
    var mirrorLeastHeight: CGFloat {
        CGFloat(InputBoxRule.mirrorLeastHeight(lineHeight: Double(inputBox.lineHeight), zoom: Double(zoom)))
    }

    /// Make a Mirror that is lower than its least height that high. Its header stays where it is and the Mirror
    /// grows downward, inside the HUD's usable frame of the screen ({@link HUD.usableFrame}).
    ///
    /// Why it exists: the least height grows with the zoom, and only a drag of the Mirror's edge held it
    /// ({@link resizeMirror}). A zoom of 250 % in a Mirror sized at 100 % left the conversation no room (issue
    /// 98's design review of the built box). Called when `mirror.zoom` changes, once at launch after the saved
    /// frame was applied, when a layout's frames are put back or Default Layout is turned off, and after the
    /// Mirror took its default frame. The frame goes to `mirror-frame` only when the user's own frame is there
    /// already: a frame the HUD derives is derived again at the next launch.
    func holdMirrorLeastHeight() {
        let visible = (mirror.screen ?? NSScreen.main).map { usableFrame(of: $0) }
        let r = mirrorFrameHoldingLeastHeight(mirror.frame, in: visible)
        guard r != mirror.frame else { return }
        suppressMirrorMoveSave = true
        mirror.setFrame(r, display: true)
        suppressMirrorMoveSave = false
        // Not while the first launch still owes the earlier frames their copy ({@link HUD.framesOwed}): the
        // next launch keeps the file as the user left it
        if exists(mirrorFramePath), !framesOwed { saveMirrorFrame() }
    }

    /// Compute the zoom-dependent minimum before a layout move and after a zoom change.
    func mirrorFrameHoldingLeastHeight(_ proposed: NSRect, in visible: NSRect?) -> NSRect {
        let least = mirrorLeastHeight
        var r = proposed
        guard r.height < least else { return r }
        r.origin.y = r.maxY - least
        r.size.height = least
        if let f = visible {
            // Not under the usable frame's lower edge: the Mirror moves up as far as it must
            if r.minY < f.minY { r.origin.y = f.minY }
            // A usable frame lower than the least height: the Mirror is as high as it
            if r.height > f.height { r.size.height = f.height }
        }
        return r
    }

    /// Edge or corner drag: apply the dragged frame, keeping the side opposite the drag in place,
    /// with a usable minimum size and inside the HUD's usable frame of the screen ({@link HUD.usableFrame}).
    /// The least height holds one whole line of the Input box and the conversation's room at every zoom
    /// ({@link mirrorLeastHeight}).
    func resizeMirror(to proposed: NSRect) {
        var r = proposed
        let old = mirror.frame
        let least = mirrorLeastHeight
        if r.width < 360 { if r.minX != old.minX { r.origin.x = old.maxX - 360 }; r.size.width = 360 }
        if r.height < least { if r.minY != old.minY { r.origin.y = old.maxY - least }; r.size.height = least }
        if let f = (mirror.screen ?? NSScreen.main).map({ usableFrame(of: $0) }) {
            r = r.intersection(f).isNull ? old : r.intersection(f)
            // The cut may take the least size away again (a Mirror that reaches under a Dock that came to stay):
            // where the usable frame has room for it, the Mirror keeps that size and moves inside
            if r.height < least, f.height >= least {
                r.size.height = least
                r.origin.y = min(max(r.minY, f.minY), f.maxY - least)
            }
            if r.width < 360, f.width >= 360 {
                r.size.width = 360
                r.origin.x = min(max(r.minX, f.minX), f.maxX - 360)
            }
        }
        suppressMirrorMoveSave = true
        mirror.setFrame(r, display: true)
        suppressMirrorMoveSave = false
        saveMirrorFrame()
    }

    @objc func resetMirrorFrame() {
        guard let screen = NSScreen.main else { return }
        try? FileManager.default.removeItem(atPath: mirrorFramePath)
        suppressMirrorMoveSave = true
        mirror.setFrame(defaultMirrorFrame(on: screen), display: true)
        suppressMirrorMoveSave = false
        // Half a low screen is less than the least height of a high zoom
        holdMirrorLeastHeight()
    }

    /// Re-apply the default mirror frame after a display or Dock change when no custom frame is saved.
    func reapplyDefaultMirrorFrame() {
        guard let screen = mirror.screen ?? NSScreen.main else { return }
        suppressMirrorMoveSave = true
        mirror.setFrame(defaultMirrorFrame(on: screen), display: true)
        suppressMirrorMoveSave = false
        holdMirrorLeastHeight()
    }

    /// Tint and outline of the mirror: dark under the plain feed and under the terminal page
    /// (`MirrorPage`) alike, opaque while "Reduce transparency" is on.
    func applyMirrorOpacity() {
        let tint = AppearanceRule.mirrorTint(
            opacity: settings.value("mirror.opacity"),
            reduceTransparency: DisplayOptions.reduceTransparency
        )
        mirrorTint.layer?.backgroundColor = NSColor(rgba: tint).cgColor
        mirrorRoot.layer?.borderColor = accent.hudCG
        mirrorRoot.layer?.borderWidth = surfaceBorderWidth
    }

    /// True when the terminal window hosting the agent's chat is the frontmost normal window.
    ///
    /// Called by {@link HUD.updateMirrorVisibility}, {@link HUD.isMirrorConcealed}, and {@link HUD.toggleStop}.
    func chatWindowIsFrontmost() -> Bool {
        guard claudeWindowID != 0,
              let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return false
        }
        let normal = list.first { ($0[kCGWindowLayer as String] as? Int) == 0 }
        return (normal?[kCGWindowNumber as String] as? Int).map { CGWindowID($0) == claudeWindowID } ?? false
    }

    /// Keep the focused Input box visible, including when summoned over the chat. A click
    /// that requests suspension meanwhile sees typing at its last check and yields (issue 107).
    /// Hiding the whole HUD gives the keyboard back first.
    func isMirrorConcealed() -> Bool {
        // End the explicit reveal when the owner hides the Mirror or switches away from the chat.
        if answers.revealedOverChat && (hudHidden || !settings.isOn("mirror.visible") || !isClaudeInFront()) {
            answers.revealedOverChat = false
        }
        return MirrorFocusRule.isConcealed(
            hudHidden: hudHidden,
            mirrorSuspended: exists(mirrorSuspendPath),
            claudeInFront: !answers.revealedOverChat && isClaudeInFront(),
            inputFocused: !hudHidden && mirrorIsKey() && inputBox.hasFirstResponder
        )
    }

    /// True when the Mirror is switched on and not concealed, so it may take keyboard focus.
    func canFocusMirror() -> Bool {
        MirrorFocusRule.canFocus(
            mirrorVisible: settings.isOn("mirror.visible"),
            hudHidden: hudHidden,
            mirrorSuspended: exists(mirrorSuspendPath),
            claudeInFront: isClaudeInFront()
        )
    }

    /// Bring the Mirror forward on the active Space, activate the HUD, and put the keyboard in the Input box.
    ///
    /// Why it exists: pressing Stop means the user wants to redirect the agent right away via keyboard
    /// or dictation without clicking into the Mirror first. Called by {@link HUD.toggleStop}.
    func focusMirrorInput() {
        guard canFocusMirror() else { return }
        inputBox.pendingAnswerFocus = nil
        // The page or the feed, whichever is there: the box is under both
        _ = updateMirrorPage()
        // Read before activating the HUD so Esc/Enter returns to the app the user was just in, never a
        // stale app from an earlier Stop
        mirrorPreviousApp = currentOtherApp()
        activateMirror()
        mirror.makeFirstResponder(inputBox.textView)
    }

    /// Shift+Tab in the Input box leaves the Draft and the keyboard where they are until the page has an Answers area.
    /// A later key, click or focus change cancels the transfer while WebKit checks the page.
    ///
    /// @returns True to consume Shift+Tab even if no Answer is available.
    private func focusAnswers() -> Bool {
        let web = mirrorPage.webView
        // Passing this key to NSTextView while the feed is showing inserts a tab in the Draft.
        guard mirrorPage.isReady, !web.isHidden else { return true }
        let request = UUID()
        inputBox.pendingAnswerFocus = request
        web.evaluateJavaScript("!!document.querySelector('.answers')") { [weak self] result, _ in
            guard let self, self.inputBox.pendingAnswerFocus == request else { return }
            self.inputBox.pendingAnswerFocus = nil
            guard result as? Bool == true, self.mirrorPage.isReady, !web.isHidden,
                  self.mirrorIsKey(), self.inputBox.hasFirstResponder, !self.inputBox.textView.hasMarkedText(),
                  self.mirror.isVisible, settings.isOn("mirror.visible"), !hudHidden, !exists(mirrorSuspendPath) else { return }
            // Resigning the Input box updates visibility immediately, before makeFirstResponder returns.
            let previous = self.answers.revealedOverChat
            self.answers.revealedOverChat = self.isClaudeInFront()
            guard self.mirror.makeFirstResponder(web) else {
                self.answers.revealedOverChat = previous
                return
            }
            web.evaluateJavaScript("document.querySelector('.answers')?.focus()")
        }
        return true
    }

    /// Bring the Mirror onto the user's active desktop and focus its Input box (global shortcut
    /// `mirror.summonKey`, default `⌃⌥⌘M`, or menu bar item). Pressing Esc in the box hands focus
    /// back to whichever app was active before summoning.
    @objc func summonMirror() {
        if let id = answers.unread.first { answers.select(id); answers.refresh(self) }
        showMirrorInput()
    }

    /// Open the box for typing. A question or retry leaves every unread Answer unread.
    func showMirrorInput() {
        inputBox.pendingAnswerFocus = nil
        // Capture whichever non-HUD app is frontmost right now so repeated summons from different
        // apps always return focus to the caller (never a stale earlier app)
        let front = NSWorkspace.shared.frontmostApplication
        let callerApp = (front?.processIdentifier != ProcessInfo.processInfo.processIdentifier) ? front : nil
        if let callerApp { lastOtherApp = callerApp }
        // If all HUD surfaces were hidden, reveal them so the summoned Mirror is visible
        if hudHidden { toggleHidden() }
        if !settings.isOn("mirror.visible") { settings.set("mirror.visible", 1) }
        _ = updateMirrorPage()
        mirror.setConcealed(false)
        activateMirror()
        if let callerApp, !callerApp.isTerminated {
            mirrorPreviousApp = callerApp
        } else if mirrorPreviousApp == nil || mirrorPreviousApp?.isTerminated == true,
                  let last = currentOtherApp() {
            mirrorPreviousApp = last
        }
        mirror.makeFirstResponder(inputBox.textView)
    }

    /// The Mirror became or stopped being the key window: the Input box's border and `typing` follow, and
    /// a Mirror that became key reads the app to give the keyboard back to.
    ///
    /// Why it exists: a click on the Mirror's header or its send button makes the Mirror key without the box
    /// taking the keyboard anew, and the app the user came from is the one before that click. Called by
    /// {@link HUD.windowDidBecomeKey} and {@link HUD.windowDidResignKey}.
    ///
    /// @param isKey - True when the Mirror became the key window.
    func mirrorKeyChanged(isKey: Bool) {
        if isKey, let app = currentOtherApp() { mirrorPreviousApp = app }
        inputBox.keyboardChanged()
        updateTypingFlag()
    }
    /// Hide the Mirror when switched off. While the HUD is visible, keep the Mirror
    /// on its desktop and conceal it for dw click-xy or the foreground chat window
    /// unless the Input box has the keyboard.
    func updateMirrorVisibility() {
        let off = !settings.isOn("mirror.visible")
        // Use the same decision for the panel and the typing flag.
        mirror.setConcealed(isMirrorConcealed())
        if off {
            if mirror.isVisible { mirror.orderOut(nil) }
        } else if !mirror.isVisible {
            mirror.orderFrontRegardless()
        }
    }

    /// Show the Mirror's page in place of the feed whenever the page and the Bridge's Transcript are
    /// there, and hand the page what changed. The Input box stays under both.
    ///
    /// Why it exists: the page needs a Bridge that writes the Transcript, and a session keeps the
    /// Bridge it loaded until its plugins are reloaded; until then the older feed keeps the Mirror
    /// useful. Called by {@link HUD.reloadFeed} on its timer and {@link HUD.focusMirrorInput}.
    ///
    /// @returns True while the page is what the Mirror shows.
    func updateMirrorPage() -> Bool {
        let paged = mirrorPage.refresh(zoom: zoom)
        if mirrorPage.webView.isHidden == paged {
            mirrorPage.webView.isHidden = !paged
            scroll.isHidden = paged
            applyMirrorOpacity()
        }
        return paged
    }

    /// Put the Draft that an earlier HUD kept on disk back into the Input box (issue 98).
    ///
    /// Why it exists: a restart of the HUD lost what the user had typed and not sent. The Draft that comes
    /// back holds the agent back for no second: it counts as left for the whole hold already, so `typing` is
    /// not raised and the Mirror's button carries its dot at once. Called once by `HUD.init`, after
    /// {@link HUD.buildMirror}.
    func restoreMirrorDraft() {
        guard inputBox.restoreDraft() else { return }
        draftClock = DraftClock(leftAt: actingClock())
        updateTypingFlag()
    }

    /// Give the keyboard back to the app the user came from before the Input box took it. The Draft stays:
    /// text still in the box after the keyboard was given back still counts (issue 77).
    func returnMirrorFocus() {
        mirror.makeFirstResponder(nil)
        updateTypingFlag()
        if let app = mirrorPreviousApp, !app.isTerminated {
            // The page the question was about stays before the user
            if dimming.page.isExplained, explainer.isInSight { explainer.stayInFront() }
            // Cooperative activation (macOS 14+): yield to the app first, then ask it to come forward
            NSApp.yieldActivation(to: app)
            app.activate()
        }
        mirrorPreviousApp = nil
    }

    /// Re-render the conversation when the mod rewrote the feed (or an option changed).
    /// `keepScroll` keeps the reader's position (used when an entry is folded or unfolded).
    func reloadFeed(force: Bool, keepScroll: Bool = false) {
        // The page draws the conversation when it can: the feed below is what shows until then
        if updateMirrorPage() { return }
        let stamp = mtime(feedPath)
        guard force || stamp != feedStamp else { return }
        feedStamp = stamp
        guard let data = FileManager.default.contents(atPath: feedPath), let text = String(data: data, encoding: .utf8) else { return }
        let size = 13 * zoom
        let fold = settings.isOn("mirror.fold")
        let out = NSMutableAttributedString()
        let para = NSMutableParagraphStyle()
        para.paragraphSpacing = 6 * zoom
        para.lineBreakMode = .byWordWrapping
        for line in text.split(separator: "\n") {
            guard let d = line.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                  let role = obj["role"] as? String, let body = obj["text"] as? String else { continue }
            let (tag, tagColor, bodyColor, bodyFont): (String, NSColor, NSColor, NSFont) = {
                switch role {
                case "you": return ("あなた ", NSColor.systemGreen, NSColor.labelColor, NSFont.systemFont(ofSize: size, weight: .semibold))
                case "agent": return ("\(AgentIdentity.label) ", accent, NSColor.labelColor, NSFont.systemFont(ofSize: size))
                case "tool": return ("  ▸ ", NSColor.systemGray, NSColor.systemGray, NSFont.monospacedSystemFont(ofSize: size * 0.85, weight: .regular))
                default: return ("HUD ", NSColor.systemOrange, NSColor.systemOrange, NSFont.systemFont(ofSize: size, weight: .semibold))
                }
            }()
            let lines = body.components(separatedBy: "\n")
            let isLong = role == "tool" && (lines.count > 3 || body.count > 280)
            // Long tool entries behave like <details>: a one-line summary that opens on click
            if isLong && fold {
                let key = "\((obj["ts"] as? NSNumber)?.stringValue ?? "")-\(body.hashValue)"
                let open = expandedEntries.contains(key)
                let link = URL(string: "dwfold:" + (key.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? key))!
                let marker = open ? "  ▼ " : "  ▶ "
                let summary = open ? body : (lines.first ?? "") + "  … (\(lines.count)行・\(body.count)文字)"
                out.append(NSAttributedString(string: marker, attributes: [.font: NSFont.systemFont(ofSize: size * 0.85, weight: .bold), .foregroundColor: accent, .link: link, .paragraphStyle: para]))
                out.append(NSAttributedString(string: summary + "\n", attributes: [.font: bodyFont, .foregroundColor: bodyColor, .paragraphStyle: para, .link: link]))
                continue
            }
            out.append(NSAttributedString(string: tag, attributes: [.font: NSFont.systemFont(ofSize: size * 0.85, weight: .bold), .foregroundColor: tagColor, .paragraphStyle: para]))
            out.append(NSAttributedString(string: body + "\n", attributes: [.font: bodyFont, .foregroundColor: bodyColor, .paragraphStyle: para]))
        }
        // Links look like the surrounding text, not blue underlined web links
        textView.linkTextAttributes = [.cursor: NSCursor.pointingHand]
        let visible = scroll.contentView.bounds.origin
        textView.textStorage?.setAttributedString(out)
        if keepScroll { scroll.contentView.scroll(to: visible); scroll.reflectScrolledClipView(scroll.contentView) }
        else { textView.scrollToEndOfDocument(nil) }
    }

    /// Click on a folded entry: open or close it, keeping the scroll position.
    func textView(_ textView: NSTextView, clickedOnLink link: Any, at charIndex: Int) -> Bool {
        guard let url = link as? URL, url.scheme == "dwfold" else { return false }
        let key = url.absoluteString.dropFirst("dwfold:".count).removingPercentEncoding ?? ""
        if expandedEntries.contains(key) { expandedEntries.remove(key) } else { expandedEntries.insert(key) }
        reloadFeed(force: true, keepScroll: true)
        return true
    }

    /// Keep the agent's screen steps waiting (`typing`) while the Input box has the keyboard, and for 30 s after a
    /// draft lost it; not while the Mirror is concealed or the HUD hidden ({@link MirrorFocusRule.draftHold}).
    ///
    /// Why it exists: the agent must not click or type while the user writes a Prompt, and a draft the user left must
    /// not stop it for good: a box that held text once raised `typing` for as long as the text was there, focused or
    /// not (issue 77). The bar's line and the Mirror button's dot read {@link HUD.draftHold}. Called every 0.2 s, when
    /// the box's focus or draft changes, on submit and when the HUD hides.
    ///
    /// @param forceEditing - True when called straight from the box taking the keyboard (`inputBox.onKeyboardChange`)
    ///   before AppKit's key-window state finishes updating, closing the 0.2 s timer lag.
    func updateTypingFlag(forceEditing: Bool = false) {
        // The box's own word for "first responder": AppKit still names the old one while a responder resigns
        let hasKeyboard = forceEditing || (mirrorIsKey() && inputBox.hasFirstResponder)
        // Text the input method still composes counts: the user is writing
        let hasDraft = !inputBox.text.isEmpty
        let unfocusedFor = draftClock.step(hasKeyboard: hasKeyboard, hasDraft: hasDraft, now: actingClock())
        // A Mirror the user closed is out of sight like a concealed one: its draft holds nothing back, and keeps its
        // mark on the bar's button once it was left for the limit
        let concealed = isMirrorConcealed()
        draftHold = MirrorFocusRule.draftHold(hasKeyboard: hasKeyboard, hasDraft: hasDraft, unfocusedFor: unfocusedFor,
                                              concealed: concealed || !mirror.isVisible)
        let typing = draftHold.raisesTyping
        if typing && !exists(typingPath) {
            FileManager.default.createFile(atPath: typingPath, contents: Data())
            // An empty Input box can give the keyboard back before the next refresh sees typing.
            endDemonstration()
        } else if !typing && exists(typingPath) {
            // Focus can leave between refreshes. Step aside before dw can send the waiting click.
            if concealed { mirror.setConcealed(true) }
            try? FileManager.default.removeItem(atPath: typingPath)
        }
    }

    func updateZoomLabel() { mirrorZoomLabel.stringValue = percentText(Double(zoom)) }

    @objc func zoomInTapped() { settings.set("mirror.zoom", Double(zoom) + 0.1) }
    @objc func zoomOutTapped() { settings.set("mirror.zoom", Double(zoom) - 0.1) }

    /// Hand a Prompt to the Bridge through the inbox file; it reaches the Session without any GUI step.
    /// Called by the Input box (`inputBox.onSend`).
    ///
    /// @returns False when the inbox line could not be written: the bar says so ({@link HUD.noteNotSent}).
    @discardableResult
    func submitPrompt(_ text: String) -> Bool {
        // Capture the send time before publishing so an immediate Bridge ack counts.
        let sentAt = Date()
        let prompt = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var line: [String: Any] = promptContext()
        line["text"] = prompt
        line["at"] = Int(sentAt.timeIntervalSince1970 * 1000)
        // A missing inbox.offset makes the current end the start of this Walkthrough.
        answers.prepareInbox()
        guard let lineEnd = appendedLineEnd(inboxPath, line) else {
            noteNotSent("メッセージ")
            return false
        }
        answers.refresh(self)
        // A local echo can be the first thing the page has to show.
        _ = updateMirrorPage()
        timingMark(.mirrorSent, at: sentAt)
        // The user's text goes back into the box when the Bridge cannot hand the line to the session
        rememberSent("メッセージ", inboxText: prompt, inboxEnd: lineEnd, userText: prompt, at: sentAt)
        notePending("メッセージ", route: .message, at: sentAt)
        // Leave bridge/stop intact here: the Bridge clears Stop only once the session accepts the prompt
        return true
    }
}
