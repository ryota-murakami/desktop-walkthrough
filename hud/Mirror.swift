// Conversation mirror of the HUD: the feed, folding, zoom, the message box and focus hand-back,
// plus the panel and text classes it uses. Methods of the HUD class; its stored views are in HUD.swift.
import AppKit

/// Panel that can take keyboard input (for the message box) without activating the app.
final class KeyablePanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

/// The app that was frontmost before the HUD, updated whenever another app activates.
var lastOtherApp: NSRunningApplication?
private var activationObserver: NSObjectProtocol?

/// Start remembering which app the person was using, so the message box can hand focus back.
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
/// Why it exists: Stop focus and direct clicks in both Mirror inputs must refresh from the latest
/// live external app without duplicating termination checks. Called by {@link MessageField.becomeFirstResponder},
/// {@link HUD.buildMirror} (`mirrorPage.onFocus`), and {@link HUD.focusMirrorInput}.
///
/// @returns `lastOtherApp` when present and not terminated, otherwise `nil`.
private func currentOtherApp() -> NSRunningApplication? {
    guard let app = lastOtherApp, !app.isTerminated else { return nil }
    return app
}

/// Message box that makes the HUD the frontmost app while focused, so dictation tools (Aqua Voice etc.)
/// that insert into the frontmost app's focused element reach it; the previous app gets focus back afterwards.
final class MessageField: NSTextField {
    var previousApp: NSRunningApplication?
    var onCancel: (() -> Void)?
    /// Called immediately when the field gains or releases keyboard focus so the HUD writes or clears
    /// `typing` without waiting up to 0.2 s for the polling timer.
    var onFocusChange: ((Bool) -> Void)?

    override func becomeFirstResponder() -> Bool {
        let accepted = super.becomeFirstResponder()
        if accepted {
            // Refresh from lastOtherApp so returning to the box after switching apps never restores a stale app
            previousApp = currentOtherApp()
            onFocusChange?(true)
        }
        return accepted
    }

    override func cancelOperation(_ sender: Any?) { onCancel?() }

    /// Give focus back to the app the person was using before they clicked the box.
    func returnFocus() {
        window?.makeFirstResponder(nil)
        onFocusChange?(false)
        if let app = previousApp, !app.isTerminated {
            // Cooperative activation (macOS 14+): yield to the app first, then ask it to come forward
            NSApp.yieldActivation(to: app)
            app.activate()
        }
        previousApp = nil
    }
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
    init(_ edges: Edges) { self.edges = edges; super.init(frame: .zero) }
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
        start = NSEvent.mouseLocation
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
        (isDarkEffectiveAppearance ? NSColor.white : NSColor.black).withAlphaComponent(0.55).setStroke()
        let path = NSBezierPath()
        path.lineWidth = 1.5
        for d in [4.0, 8.0, 12.0] {
            path.move(to: NSPoint(x: bounds.maxX - d, y: 2))
            path.line(to: NSPoint(x: bounds.maxX - 2, y: d))
        }
        path.stroke()
    }
}

/// Pin resize handles to the borders of a floating panel's root view (6pt sides, 14pt corners).
/// Call it after the content was added, so the handles sit above it. Used by the mirror and the explainer.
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
        guard let data = FileManager.default.contents(atPath: statePath),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            busyLabel.stringValue = "（Mod未接続）"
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
        busyLabel.stringValue = busy ? "● 作業中" : "○ 待機中（メッセージ待ち）"
        busyLabel.textColor = busy ? NSColor.systemGreen : NSColor.systemYellow
    }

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
        busyLabel.font = NSFont.systemFont(ofSize: 12, weight: .medium)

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

        input.placeholderString = "エージェントへのメッセージ（Enterで送信。作業中でも次の手順の合間に届きます）"
        input.font = NSFont.systemFont(ofSize: 14)
        input.target = self
        input.action = #selector(sendMessage)
        input.onCancel = { [weak self] in self?.input.returnFocus() }
        input.onFocusChange = { [weak self] focused in self?.updateTypingFlag(forceEditing: focused) }
        sendButton.bezelStyle = .rounded
        sendButton.target = self
        sendButton.action = #selector(sendMessage)

        zoomLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        zoomLabel.textColor = .secondaryLabelColor
        zoomLabel.alignment = .center
        updateZoomLabel()

        // The page that draws the conversation: under the header, down to the Mirror's lower edge.
        // Hidden until the page and a Transcript are there (see updateMirrorPage)
        mirrorPage.attach()
        mirrorPage.webView.isHidden = true
        mirrorPage.onSubmit = { [weak self] text in
            self?.submitPrompt(text)
            // Release keyboard focus on submit, matching sendMessage(), so the focused Input box
            // does not leave `typing` raised and hold back the agent's next command
            self?.returnMirrorFocus()
        }
        mirrorPage.onInterrupt = { [weak self] in
            // Esc in the terminal stops the running turn (or re-sends an unacknowledged stop): never clears a stop
            self?.requestStop()
        }
        mirrorPage.onRelease = { [weak self] in self?.returnMirrorFocus() }
        mirrorPage.onFocus = { [weak self] focused in
            guard let self else { return }
            // Refresh from lastOtherApp on every focus gain so switching apps without Esc/Enter never restores a stale app
            if focused {
                self.mirrorPreviousApp = currentOtherApp()
            }
            // Raise or clear `typing` immediately when the page's Input box gains or loses focus
            self.updateTypingFlag(forceEditing: focused)
        }
        mirrorPage.canFocusPendingInput = { [weak self] in self?.canFocusMirror() ?? false }
        mirrorPage.onDraft = { [weak self] _ in self?.updateTypingFlag() }
        // For dw timing: "a Mirror question → the quick answer" ends when the page is handed the answer
        mirrorPage.onQuickShown = { timingMark(.quickShown) }

        mirrorGrip.toolTip = "ドラッグでミラーを移動"
        mirrorGrip.onDragEnd = { [weak self] in self?.handleMirrorDragged() }
        // Invisible 6pt borders on every side and 14pt corners: drag any of them to resize
        for h in mirrorHandles { h.onResize = { [weak self] r in self?.resizeMirror(to: r) } }
        // The header labels sit inside the grip so a drag that starts on them moves the mirror too
        for v in [mirrorGrip, scroll, input, sendButton, mirrorPage.webView, zoomIn, zoomOut, zoomLabel, closeButton] as [NSView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(v)
        }
        for v in [mirrorTitle, busyLabel] as [NSView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            mirrorGrip.addSubview(v)
        }
        NSLayoutConstraint.activate([
            mirrorGrip.topAnchor.constraint(equalTo: root.topAnchor),
            mirrorGrip.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            mirrorGrip.trailingAnchor.constraint(equalTo: zoomOut.leadingAnchor, constant: -6),
            mirrorGrip.heightAnchor.constraint(equalToConstant: 36),
            mirrorTitle.centerYAnchor.constraint(equalTo: mirrorGrip.centerYAnchor),
            mirrorTitle.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 10),
            busyLabel.centerYAnchor.constraint(equalTo: mirrorTitle.centerYAnchor),
            busyLabel.leadingAnchor.constraint(equalTo: mirrorTitle.trailingAnchor, constant: 12),

            closeButton.centerYAnchor.constraint(equalTo: mirrorGrip.centerYAnchor),
            closeButton.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -8),
            closeButton.widthAnchor.constraint(equalToConstant: 28),
            closeButton.heightAnchor.constraint(equalToConstant: 28),
            zoomIn.centerYAnchor.constraint(equalTo: mirrorGrip.centerYAnchor),
            zoomIn.trailingAnchor.constraint(equalTo: closeButton.leadingAnchor, constant: -12),
            zoomIn.widthAnchor.constraint(equalToConstant: 28),
            zoomIn.heightAnchor.constraint(equalToConstant: 28),
            zoomLabel.centerYAnchor.constraint(equalTo: mirrorGrip.centerYAnchor),
            zoomLabel.trailingAnchor.constraint(equalTo: zoomIn.leadingAnchor, constant: -2),
            zoomLabel.widthAnchor.constraint(equalToConstant: 42),
            zoomOut.centerYAnchor.constraint(equalTo: mirrorGrip.centerYAnchor),
            zoomOut.trailingAnchor.constraint(equalTo: zoomLabel.leadingAnchor, constant: -2),
            zoomOut.widthAnchor.constraint(equalToConstant: 28),
            zoomOut.heightAnchor.constraint(equalToConstant: 28),

            scroll.topAnchor.constraint(equalTo: mirrorGrip.bottomAnchor, constant: 2),
            scroll.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 4),
            scroll.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -4),
            scroll.bottomAnchor.constraint(equalTo: input.topAnchor, constant: -6),
            input.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 8),
            input.trailingAnchor.constraint(equalTo: sendButton.leadingAnchor, constant: -6),
            input.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -8),
            input.heightAnchor.constraint(equalToConstant: 28),
            mirrorPage.webView.topAnchor.constraint(equalTo: mirrorGrip.bottomAnchor, constant: 2),
            mirrorPage.webView.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 4),
            mirrorPage.webView.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -4),
            mirrorPage.webView.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -6),
            sendButton.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -20),
            sendButton.centerYAnchor.constraint(equalTo: input.centerYAnchor),
            sendButton.widthAnchor.constraint(equalToConstant: 70),
        ])
        // Under the header's buttons, over everything else (see pinEdgeHandles)
        pinEdgeHandles(mirrorHandles, to: root, below: zoomIn)
        mirror.contentView = root
    }

    /// Top-right quarter below the menu bar: the mirror's place until the user moves it.
    ///
    /// Its top edge is 33 points under the screen's top, or lower where the menu bar is taller or the
    /// Status bar lies under it in Default Layout ({@link HUD.usableFrame}); and it keeps clear of a
    /// bar left over its top ({@link LayoutRule.cleared}). Called at launch without a saved frame and
    /// by ミラー → 位置とサイズ → リセット.
    func defaultMirrorFrame(on screen: NSScreen) -> NSRect {
        let f = screen.frame
        let top = min(f.maxY - 33, usableFrame(of: screen).maxY)
        let w = f.width / 2, h = (top - f.minY) / 2
        return LayoutRule.cleared(NSRect(x: f.maxX - w, y: top - h, width: w, height: h),
                                  of: panel.frame, minHeight: 220, inLayout: isInDefaultLayout)
    }

    /// The frame saved by the last drag, if it still fits on a connected screen, cleared of a Default
    /// Layout bar so a restored mirror never starts with its header behind the bar.
    func savedMirrorFrame(on screen: NSScreen) -> NSRect? {
        guard let s = try? String(contentsOfFile: mirrorFramePath, encoding: .utf8) else { return nil }
        let v = s.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        guard v.count == 4 else { return nil }
        let r = NSRect(x: v[0], y: v[1], width: v[2], height: v[3])
        // A display that is no longer attached would leave the mirror unreachable
        guard NSScreen.screens.contains(where: { $0.frame.intersects(r) }) else { return nil }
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

    /// Edge or corner drag: apply the dragged frame, keeping the side opposite the drag in place,
    /// with a usable minimum size and inside the HUD's usable frame of the screen ({@link HUD.usableFrame}).
    func resizeMirror(to proposed: NSRect) {
        var r = proposed
        let old = mirror.frame
        if r.width < 360 { if r.minX != old.minX { r.origin.x = old.maxX - 360 }; r.size.width = 360 }
        if r.height < 220 { if r.minY != old.minY { r.origin.y = old.maxY - 220 }; r.size.height = 220 }
        if let f = (mirror.screen ?? NSScreen.main).map({ usableFrame(of: $0) }) { r = r.intersection(f).isNull ? old : r.intersection(f) }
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
    }

    /// Re-apply the default mirror frame after a display or Dock change when no custom frame is saved.
    func reapplyDefaultMirrorFrame() {
        guard let screen = mirror.screen ?? NSScreen.main else { return }
        suppressMirrorMoveSave = true
        mirror.setFrame(defaultMirrorFrame(on: screen), display: true)
        suppressMirrorMoveSave = false
    }

    /// Tint and outline of the mirror: follows system Light/Dark appearance for the plain feed,
    /// keeps dark appearance when hosting the dark terminal TUI `MirrorPage`, opaque while
    /// "Reduce transparency" is on, and a stronger outline with "Increase contrast".
    func applyMirrorOpacity() {
        let isPaged = !mirrorPage.webView.isHidden
        mirror.appearance = isPaged ? hudDarkAppearance : nil
        let tint = AppearanceRule.mirrorTint(
            isDark: isDarkAppearance,
            isPagedTUI: isPaged,
            opacity: settings.value("mirror.opacity"),
            reduceTransparency: DisplayOptions.reduceTransparency
        )
        mirrorTint.layer?.backgroundColor = NSColor(rgba: tint).cgColor
        mirrorRoot.layer?.borderColor = accent.resolvedCG(for: isPaged ? hudDarkAppearance : hudAppearance)
        mirrorRoot.layer?.borderWidth = surfaceBorderWidth
    }

    /// True when the terminal window hosting the agent's chat is the frontmost normal window.
    ///
    /// Called by {@link HUD.updateMirrorVisibility}, {@link HUD.isMirrorConcealed}, and {@link HUD.toggleStop}.
    func isClaudeInFront() -> Bool {
        guard claudeWindowID != 0,
              let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return false
        }
        let normal = list.first { ($0[kCGWindowLayer as String] as? Int) == 0 }
        return (normal?[kCGWindowNumber as String] as? Int).map { CGWindowID($0) == claudeWindowID } ?? false
    }

    /// True when the Mirror is concealed (HUD hidden, suspended for a click, or chat window in front).
    func isMirrorConcealed() -> Bool {
        MirrorFocusRule.isConcealed(
            hudHidden: hudHidden,
            mirrorSuspended: exists(mirrorSuspendPath),
            claudeInFront: isClaudeInFront()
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

    /// Bring the Mirror forward on the active Space, activate the HUD, and focus the active Input box
    /// (the Mirror page's textarea when available, otherwise the fallback AppKit message field).
    ///
    /// Why it exists: pressing Stop means the user wants to redirect the agent right away via keyboard
    /// or dictation without clicking into the Mirror first. Called by {@link HUD.toggleStop}.
    func focusMirrorInput() {
        guard canFocusMirror() else {
            mirrorPage.cancelPendingFocus()
            return
        }
        // Select web page vs fallback feed first so only the active input records the previous app
        let paged = updateMirrorPage()
        // Refresh only the active input's previous app before activating the HUD so Esc/Enter returns
        // to the app the user was just in, never a stale app from an earlier Stop or mode switch
        let previousApp = currentOtherApp()
        if paged {
            mirrorPreviousApp = previousApp
        } else {
            input.previousApp = previousApp
        }
        activateMirror()
        if paged {
            mirrorPage.focusInput()
        } else {
            mirror.makeFirstResponder(input)
        }
    }

    /// Bring the Mirror onto the user's active desktop and focus its message box (global shortcut
    /// `mirror.summonKey`, default `⌃⌥⌘M`, or menu bar item). Pressing Esc in the box hands focus
    /// back to whichever app was active before summoning.
    @objc func summonMirror() {
        // Capture whichever non-HUD app is frontmost right now so repeated summons from different
        // apps always return focus to the caller (never a stale earlier app)
        let front = NSWorkspace.shared.frontmostApplication
        let callerApp = (front?.processIdentifier != ProcessInfo.processInfo.processIdentifier) ? front : nil
        if let callerApp { lastOtherApp = callerApp }
        // If all HUD surfaces were hidden, reveal them so the summoned Mirror is visible
        if hudHidden { toggleHidden() }
        if !settings.isOn("mirror.visible") { settings.set("mirror.visible", 1) }
        let paged = updateMirrorPage()
        mirror.setConcealed(false)
        activateMirror()
        if !paged {
            if let callerApp, !callerApp.isTerminated {
                input.previousApp = callerApp
            } else if input.previousApp == nil || input.previousApp?.isTerminated == true,
                      let last = currentOtherApp() {
                input.previousApp = last
            }
            mirror.makeFirstResponder(input)
        } else {
            if let callerApp, !callerApp.isTerminated {
                mirrorPreviousApp = callerApp
            } else if mirrorPreviousApp == nil || mirrorPreviousApp?.isTerminated == true,
                      let last = currentOtherApp() {
                mirrorPreviousApp = last
            }
            mirrorPage.focusInput()
        }
    }
    /// Show the mirror unless it is switched off; conceal it while it is suspended for a click or the
    /// real chat window is in front (it comes back on the desktop it was on, not on the one the user
    /// went to next).
    func updateMirrorVisibility() {
        let off = !settings.isOn("mirror.visible")
        let claudeInFront = isClaudeInFront()
        let suspended = exists(mirrorSuspendPath)
        // Concealed before it is ordered in: a mirror that opens while the HUD is hidden never shows
        mirror.setConcealed(claudeInFront || suspended)
        if off || MirrorFocusRule.isConcealed(hudHidden: hudHidden, mirrorSuspended: suspended, claudeInFront: claudeInFront) {
            mirrorPage.cancelPendingFocus()
        }
        if off {
            if mirror.isVisible { mirror.orderOut(nil) }
        } else if !mirror.isVisible {
            mirror.orderFrontRegardless()
        }
    }

    /// Show the Mirror's page in place of the feed and the message box whenever the page and the
    /// Bridge's Transcript are there, and hand the page what changed.
    ///
    /// Why it exists: the page needs a Bridge that writes the Transcript, and a session keeps the
    /// Bridge it loaded until its plugins are reloaded; until then the older feed keeps the Mirror
    /// useful. Called by {@link HUD.reloadFeed} on its timer and {@link HUD.focusMirrorInput}.
    ///
    /// @returns True while the page is what the Mirror shows.
    func updateMirrorPage() -> Bool {
        let paged = mirrorPage.isAvailable
        if mirrorPage.webView.isHidden == paged {
            mirrorPage.webView.isHidden = !paged
            for view in [scroll, input, sendButton] as [NSView] { view.isHidden = paged }
            // Clear the now-hidden input's remembered app so switching modes never leaves stale focus state behind
            if paged { input.previousApp = nil } else { mirrorPreviousApp = nil }
            applyMirrorOpacity()
        }
        if paged {
            updateMirrorSendLine()
            mirrorPage.refresh(zoom: zoom)
        }
        return paged
    }

    /// Follow the Prompt sent last from the Mirror through the bar's own stages, and put its line under the page's
    /// Input box: `送信中…` while it is on its way, `<agent> に届きました` for 4 s from the moment the session took it,
    /// then nothing. A send the bar calls late, and one that failed, show nothing there: the bar's orange line says it.
    ///
    /// Why it exists: the user looks at the Input box as they send, not at the bar (issue 80). It reads the state the
    /// HUD keeps for the bar (`pendingInput`, hud/Pending.swift) and keeps the moment of arrival, which the bar forgets
    /// once the agent reacted. Called by {@link HUD.submitPrompt} and on every refresh of the page
    /// ({@link HUD.updateMirrorPage}).
    func updateMirrorSendLine() {
        guard var send = mirrorPage.send else {
            mirrorPage.sendLine = nil
            return
        }
        let now = actingClock()
        // The bar's own record of this Prompt: the pending input that carries its send time
        let pending = pendingInput.flatMap { $0.route == .message && $0.at == send.sentAt ? $0 : nil }
        if send.deliveredAt == nil, pending?.delivered != nil { send.deliveredAt = now }
        if let deliveredAt = send.deliveredAt {
            let shows = now - deliveredAt < MirrorSend.deliveredShows
            mirrorPage.send = shows ? send : nil
            mirrorPage.sendLine = shows ? "\(agentIdentity.app) に届きました" : nil
        } else if let pending {
            // On its way, until the bar calls it late or it could not be written
            mirrorPage.send = send
            mirrorPage.sendLine = !pending.notSent && Date().timeIntervalSince(pending.at) <= MirrorSend.lateAfter ? "送信中…" : nil
        } else {
            // The bar no longer follows it (another press took its place, or it was given up): nothing to say here
            mirrorPage.send = nil
            mirrorPage.sendLine = nil
        }
    }

    /// What the user looks at as they send a Prompt: the Explainer's page and the open Note, each only while its
    /// panel is on screen (ordered in and drawn, as the timing log counts a Note on screen).
    ///
    /// Why it exists: the Bridge answers a question about them at once from a small model (a Quick answer, issue 80),
    /// and only the HUD knows what is on screen: the index's current page is not always the one shown, and a Note can
    /// be folded or closed. Called by {@link HUD.submitPrompt}, which writes it into the inbox line.
    ///
    /// @returns `page` (the number of the page shown) and `note` (the open Note's id), each only when on screen.
    func lookedAt() -> [String: Any] {
        var fields: [String: Any] = [:]
        if explainer.shown > 0, explainer.panel.isVisible, explainer.panel.alphaValue > 0 { fields["page"] = explainer.shown }
        let note = notePopup.currentID
        if !note.isEmpty, notePopup.panel.isVisible, notePopup.panel.alphaValue > 0 { fields["note"] = note }
        return fields
    }

    /// Give the keyboard back to the app the user came from before the page's Input box took it.
    func returnMirrorFocus() {
        mirrorPage.clearFocus()
        mirror.makeFirstResponder(nil)
        updateTypingFlag()
        if let app = mirrorPreviousApp, !app.isTerminated {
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
                case "agent": return ("\(agentIdentity.label) ", accent, NSColor.labelColor, NSFont.systemFont(ofSize: size))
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

    /// Keep the agent's screen steps waiting (`typing`) while the shown input has the keyboard, and for 30 s after a
    /// draft lost it; not while the Mirror is concealed or the HUD hidden ({@link MirrorFocusRule.draftHold}).
    ///
    /// Why it exists: the agent must not click or type while the user writes a Prompt, and a draft the user left must
    /// not stop it for good: a box that held text once raised `typing` for as long as the text was there, focused or
    /// not (issue 77). The bar's line and the Mirror button's dot read {@link HUD.draftHold}. Called every 0.2 s, when
    /// the box's focus or draft changes, on submit and when the HUD hides.
    ///
    /// @param forceEditing - True when called straight from focus-gained callbacks (`MessageField.becomeFirstResponder`,
    ///   `mirrorPage.onFocus(true)`) before AppKit's key-window state finishes updating, closing the 0.2 s timer lag.
    func updateTypingFlag(forceEditing: Bool = false) {
        // Only the input that is shown counts: the page's Input box, or the older message box while the page is not there
        let paged = !mirrorPage.webView.isHidden
        let fieldEditing = mirrorIsKey() && (mirror.firstResponder as? NSTextView)?.delegate === input
        let hasKeyboard = forceEditing || (paged ? mirrorIsKey() && mirrorPage.isFocused : fieldEditing)
        let hasDraft = paged ? mirrorPage.hasDraft : !input.stringValue.isEmpty
        let unfocusedFor = draftClock.step(hasKeyboard: hasKeyboard, hasDraft: hasDraft, now: actingClock())
        // A Mirror the user closed is out of sight like a concealed one: its draft holds nothing back, and keeps its
        // mark on the bar's button once it was left for the limit
        draftHold = MirrorFocusRule.draftHold(hasKeyboard: hasKeyboard, hasDraft: hasDraft, unfocusedFor: unfocusedFor,
                                              concealed: isMirrorConcealed() || !mirror.isVisible)
        let typing = draftHold.raisesTyping
        if typing && !exists(typingPath) {
            FileManager.default.createFile(atPath: typingPath, contents: Data())
        } else if !typing && exists(typingPath) {
            try? FileManager.default.removeItem(atPath: typingPath)
        }
    }

    func updateZoomLabel() { zoomLabel.stringValue = percentText(Double(zoom)) }

    @objc func zoomInTapped() { settings.set("mirror.zoom", Double(zoom) + 0.1) }
    @objc func zoomOutTapped() { settings.set("mirror.zoom", Double(zoom) - 0.1) }

    /// Hand the typed message to the mod through the inbox file; it reaches the session without any GUI step.
    @objc func sendMessage() {
        let text = input.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        // A Prompt that was not written stays in the box, to be sent again
        guard submitPrompt(text) else { return }
        input.stringValue = ""
        input.returnFocus()
    }

    /// Hand a Prompt to the Bridge through the inbox file; it reaches the Session without any GUI step.
    /// Called for the message box ({@link HUD.sendMessage}) and for the page's Input box.
    ///
    /// The line names the page and the Note on screen as it is sent ({@link HUD.lookedAt}): the Bridge answers from
    /// them at once with a Quick answer.
    ///
    /// @returns False when the inbox line could not be written: the bar says so ({@link HUD.noteNotSent}).
    @discardableResult
    func submitPrompt(_ text: String) -> Bool {
        // Capture send time before publishing so an immediate ack from watch-inbox or a hook is not rejected as stale
        let sentAt = Date()
        // The first Prompt after a Playground press on the open card carries the reminder to check the state
        let playgroundSince = playgroundMarkForPrompt().map { AskNotificationRule.clock($0) }
        let prompt = AskNotificationRule.promptCarryingPlayground(text.trimmingCharacters(in: .whitespacesAndNewlines), since: playgroundSince)
        guard appendLine(inboxPath, lookedAt().merging(["text": prompt]) { _, text in text }) else {
            noteNotSent("メッセージ")
            return false
        }
        // Used up once the line that carries it is written
        if playgroundSince != nil { try? FileManager.default.removeItem(atPath: askPlaygroundPath) }
        timingMark(.mirrorSent, at: sentAt)
        notePending("メッセージ", route: .message, at: sentAt)
        // The line under the page's Input box follows this Prompt from now, and says so at once
        mirrorPage.send = MirrorSend(sentAt: sentAt)
        updateMirrorSendLine()
        mirrorPage.refresh(zoom: zoom)
        // Leave bridge/stop intact here: the Bridge clears Stop only once the session accepts the prompt
        return true
    }
}

/// A main menu with the standard Edit items: their key equivalents make paste/copy/select-all work in the box.
func installEditMenu() {
    let main = NSMenu()
    let appItem = NSMenuItem()
    main.addItem(appItem)
    appItem.submenu = NSMenu(title: "HUD")
    let editItem = NSMenuItem()
    main.addItem(editItem)
    let edit = NSMenu(title: "Edit")
    edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    let redo = edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
    redo.keyEquivalentModifierMask = [.command, .shift]
    edit.addItem(.separator())
    edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editItem.submenu = edit
    NSApp.mainMenu = main
}
