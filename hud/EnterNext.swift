// Enter presses 次へ on a reading card (issue 237, the setting "ask.enterNext"): the HUD takes the key from the other apps
// while the next Enter is the card's, and shows ⏎ on the button meanwhile. Whose Enter it is, is decided in
// EnterNextRules.swift. Methods of the HUD class.
import AppKit
import Carbon.HIToolbox

/// The key, and what the system says about the keyboard and the mouse. Held by the HUD as {@link HUD.enterNext}.
final class EnterNext {
    var tracker = EnterNextTracker()
    /// Enter of the keyboard, then of the keypad, without a modifier.
    let keys = [HotKey(id: 5, keyCode: kVK_Return, modifiers: 0), HotKey(id: 6, keyCode: kVK_ANSI_KeypadEnter, modifiers: 0)]
    /// Clicks that went to other apps, since the HUD began to count.
    var clicks = 0
    /// Mouse buttons pressed since login, up to the last click whose place the HUD knows, or up to the open card. A
    /// higher count is a click whose place is still on its way: until then Enter is nobody's but the app's.
    var buttonsSeen: UInt32?
    /// The reading card the counts are for.
    private(set) var card = ""

    /// A new card counts afresh: a click the system never told the HUD of must not take Enter from every later card.
    func follow(card id: String) {
        guard card != id else { return }
        card = id
        buttonsSeen = buttonCount()
    }
    private var monitors: [Any] = []
    /// When the system last refused the key: the HUD asks again a few seconds later, not at every look.
    private var refusedAt: TimeInterval?

    // What the acting check answers for itself. The session's counts need no permission and hold the keys that programs
    // post too, whichever way (measured in the VM: those posted into the session are missing in the hardware's counts)
    var keyCount: () -> UInt32 = { CGEventSource.counterForEventType(.combinedSessionState, eventType: .keyDown) }
    var secondsSinceKey: () -> TimeInterval = { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .keyDown) }
    var isEnterDown: () -> Bool = {
        [kVK_Return, kVK_ANSI_KeypadEnter].contains { CGEventSource.keyState(.combinedSessionState, key: CGKeyCode($0)) }
    }
    var buttonCount: () -> UInt32 = {
        [CGEventType.leftMouseDown, .rightMouseDown, .otherMouseDown]
            .reduce(0) { $0 &+ CGEventSource.counterForEventType(.combinedSessionState, eventType: $1) }
    }
    /// Hand an Enter on to the app in front. Lost when the system lets the HUD post no keys; a card is never answered by it.
    var passOn: (Int) -> Void = { keyCode in
        for down in [true, false] {
            CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(keyCode), keyDown: down)?.post(tap: .cgSessionEventTap)
        }
    }

    /// Take the key from the other apps, or give it back. The keypad's Enter comes with the other one or not at all: the
    /// ⏎ on the button speaks for both.
    func take(_ wanted: Bool, now: TimeInterval) {
        guard wanted else {
            for key in keys where key.isEnabled { key.setEnabled(false) }
            return
        }
        if !keys[0].isEnabled {
            if let refusedAt, now - refusedAt < 5 { return }
            keys[0].setEnabled(true)
            refusedAt = keys[0].isEnabled ? nil : now
            guard keys[0].isEnabled else { return }
            keys[1].setEnabled(true)
        }
    }

    /// The HUD has the main Enter: ⏎ may show.
    var hasKey: Bool { keys[0].isEnabled }

    /// Hear clicks, with their places, while a reading card is open.
    ///
    /// @param heard - Called with the click's place on the screen and the HUD's window it went to; nil for another app's.
    func listen(_ wanted: Bool, heard: @escaping (NSPoint, NSWindow?) -> Void) {
        if !wanted {
            monitors.forEach(NSEvent.removeMonitor)
            monitors = []
            return
        }
        guard monitors.isEmpty else { return }
        let buttons: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        let global = NSEvent.addGlobalMonitorForEvents(matching: buttons) { heard($0.window == nil ? $0.locationInWindow : NSEvent.mouseLocation, nil) }
        let local = NSEvent.addLocalMonitorForEvents(matching: buttons) { event in
            if let window = event.window { heard(window.convertPoint(toScreen: event.locationInWindow), window) }
            return event
        }
        monitors = [global, local].compactMap { $0 }
    }
}

extension HUD {
    /// Look whose Enter the next one is, and take the key or give it back.
    ///
    /// Why it exists: a key the HUD holds is taken from every app, so it holds this one only as long as the user does
    /// nothing else. Called by the fast timer: 0.03 s after the first other key the editor has its Enter. Without a
    /// reading card it asks the system nothing.
    func updateEnterNext() {
        let isOn = settings.isOn("ask.enterNext")
        // Turned off: nothing is held, and turning it on starts afresh
        if !isOn, enterNext.tracker.isBusy { enterNext.tracker = EnterNextTracker() }
        let wanted = isOn && askIsReadingCard && !askID.isEmpty
        enterNext.listen(wanted) { [weak self] in self?.enterNextHearsClick(at: $0, in: $1) }
        if wanted { enterNext.follow(card: askID) }
        if wanted || enterNext.tracker.isBusy { enterNext.tracker.look(enterNextLook()) }
        enterNext.take(enterNext.tracker.takesEnter, now: actingClock())
        askOK.showsKeyHint = enterNext.tracker.belongsToCard && enterNext.hasKey
    }

    /// An Enter reached the HUD: answer the card with it, or hand it on.
    ///
    /// @param keyCode - Which Enter: the app in front gets the same one.
    func enterPressed(_ keyCode: Int) {
        switch enterNext.tracker.press(enterNextLook()) {
        case .answer: askOKTapped()
        case .passOn:
            // Given back first: the Enter that is handed on would else come here again
            enterNext.take(false, now: actingClock())
            enterNext.passOn(keyCode)
        case .ignore: break
        }
        askOK.showsKeyHint = false
    }

    private func enterNextLook() -> EnterNextTracker.Look {
        let allowed = EnterNextRule.isAllowed(optionOn: settings.isOn("ask.enterNext"), hudHidden: hudHidden, stopped: isStopOn(),
                                              performing: lastActivity == .performing, inputBoxHasKeyboard: inputBox.surface.hasKeyboard)
        return EnterNextTracker.Look(card: askIsReadingCard && !askID.isEmpty ? askID : nil,
                                     isReady: allowed && askInSight && askOK.isEnabled && !askIgnoresPress()
                                         && enterNext.buttonsSeen == enterNext.buttonCount(),
                                     keys: enterNext.keyCount(), idle: enterNext.secondsSinceKey(), clicks: enterNext.clicks,
                                     isEnterDown: enterNext.isEnterDown())
    }

    /// Sort one click: one in another app ends the card's turn, one on the card beside its buttons gives it back, and one
    /// elsewhere on the HUD, the Explainer included, changes nothing.
    ///
    /// @param window - The HUD's window it went to. A press on the empty part of a card or a page comes without one: the
    ///   window server takes it for a drag. It changes nothing: what lies at that place may as well be an app's menu.
    func enterNextHearsClick(at point: NSPoint, in window: NSWindow?) {
        if window === askPanel {
            let root = askPanel.contentView
            let hit = root?.hitTest(root?.superview?.convert(askPanel.convertPoint(fromScreen: point), from: nil) ?? .zero)
            if !(hit is NSButton) { enterNext.tracker.clickedCard(enterNextLook()) }
        } else if window == nil, !dimming.landsOnHUD(point), !(explainer.isInSight && explainer.panel.frame.contains(point)) {
            enterNext.clicks += 1
        }
        // This click's place is known
        enterNext.buttonsSeen = enterNext.buttonCount()
    }
}
