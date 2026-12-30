// Enter presses 次へ on a Next dialog (issue 237, the setting "ask.enterNext"): the HUD takes the key from the other apps
// while the next Enter is the Dialog's, and shows ⏎ on the button meanwhile. Whose Enter it is, is decided in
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
    /// Mouse buttons pressed since login, up to the last click whose place the HUD knows, or up to the open Dialog. A
    /// higher count is a click whose place is still on its way: until then Enter is nobody's but the app's.
    var buttonsSeen: UInt32?
    /// The Next dialog the counts are for.
    private(set) var dialog = ""

    /// A new Dialog counts afresh: a click the system never told the HUD of must not take Enter from every later Dialog.
    func follow(dialog id: String) {
        guard dialog != id else { return }
        dialog = id
        buttonsSeen = buttonCount()
    }
    private var monitors: [Any] = []
    /// When the system last refused a key: the HUD asks again a few seconds later, not at every look.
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
    /// Hand an Enter on to the app in front. Lost when the system lets the HUD post no keys; a Dialog is never answered by it.
    var passOn: (Int) -> Void = { keyCode in
        for down in [true, false] {
            CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(keyCode), keyDown: down)?.post(tap: .cgSessionEventTap)
        }
    }

    /// Ask the system for one of the keys, or give it back; true when the HUD has it afterwards. The acting check answers
    /// this one too: it may take no key from the desktop it runs on.
    var register: (HotKey, Bool) -> Bool = { key, wanted in
        key.setEnabled(wanted)
        return key.isEnabled
    }

    /// The HUD has both keys: ⏎ may show.
    private(set) var hasKey = false

    /// Take both keys from the other apps, or give them back. One that the system refuses gives the other back too: the ⏎
    /// on the button speaks for both.
    func take(_ wanted: Bool, now: TimeInterval) {
        guard wanted != hasKey else { return }
        if wanted, let refusedAt, now - refusedAt < 5 { return }
        hasKey = wanted && keys.allSatisfy { register($0, true) }
        if !hasKey { for key in keys { _ = register(key, false) } }
        refusedAt = wanted && !hasKey ? now : nil
    }

    /// Hear clicks while a Next dialog is open.
    ///
    /// @param heard - Called with the click, and whether it came to the HUD; false for one the HUD is only told of.
    func listen(_ wanted: Bool, heard: @escaping (NSEvent, Bool) -> Void) {
        if !wanted {
            monitors.forEach(NSEvent.removeMonitor)
            monitors = []
            return
        }
        guard monitors.isEmpty else { return }
        let buttons: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        let global = NSEvent.addGlobalMonitorForEvents(matching: buttons) { heard($0, false) }
        let local = NSEvent.addLocalMonitorForEvents(matching: buttons) { event in
            heard(event, true)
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
    /// Next dialog it asks the system nothing.
    func updateEnterNext() {
        let isOn = settings.isOn("ask.enterNext")
        // Turned off: nothing is held, and turning it on starts afresh
        if !isOn, enterNext.tracker.isBusy { enterNext.tracker = EnterNextTracker() }
        let wanted = isOn && dialog.isNext && !dialog.id.isEmpty
        enterNext.listen(wanted) { [weak self] in self?.enterNextHearsClick($0, cameToHUD: $1) }
        if wanted { enterNext.follow(dialog: dialog.id) }
        if wanted || enterNext.tracker.isBusy { enterNext.tracker.look(enterNextLook()) }
        enterNext.take(enterNext.tracker.takesEnter, now: actingClock())
        dialog.okButton.showsKeyHint = enterNext.tracker.belongsToDialog && enterNext.hasKey
    }

    /// An Enter reached the HUD: answer the Dialog with it, or hand it on.
    ///
    /// @param keyCode - Which Enter: the app in front gets the same one.
    func enterPressed(_ keyCode: Int) {
        switch enterNext.tracker.press(enterNextLook()) {
        case .answer: dialogOKTapped()
        case .passOn:
            // Given back first: the Enter that is handed on would else come here again
            enterNext.take(false, now: actingClock())
            enterNext.passOn(keyCode)
        case .ignore: break
        }
        dialog.okButton.showsKeyHint = false
    }

    private func enterNextLook() -> EnterNextTracker.Look {
        let allowed = EnterNextRule.isAllowed(optionOn: settings.isOn("ask.enterNext"), hudHidden: hudHidden, stopped: isStopOn(),
                                              performing: lastActivity == .performing,
                                              hudHasKeyboard: inputBox.surface.hasKeyboard || side.field.isOpen || isRecordingShortcut)
        return EnterNextTracker.Look(dialog: dialog.isNext && !dialog.id.isEmpty ? dialog.id : nil,
                                     isReady: allowed && dialogInSight && dialog.okButton.isEnabled && !dialogIgnoresPress()
                                         && enterNext.buttonsSeen == enterNext.buttonCount(),
                                     keys: enterNext.keyCount(), idle: enterNext.secondsSinceKey(), clicks: enterNext.clicks,
                                     isEnterDown: enterNext.isEnterDown())
    }

    /// Sort one click: one in another app ends the Dialog's turn, one on the Dialog beside its buttons gives it back, and one
    /// elsewhere on the HUD, the Explainer included, changes nothing.
    ///
    /// The number of the window that got it decides, not its place: an app's open menu can lie over the Dialog.
    ///
    /// @param cameToHUD - False for a click in another app, and for a press on the empty part of a Dialog or a page: the window
    ///   server takes that one for a drag of the HUD's window. It changes nothing.
    func enterNextHearsClick(_ event: NSEvent, cameToHUD: Bool) {
        let window = NSApp.window(withWindowNumber: event.windowNumber)
        if cameToHUD, window === dialog.panel {
            let root = dialog.panel.contentView
            let hit = root?.hitTest(root?.superview?.convert(event.locationInWindow, from: nil) ?? .zero)
            if !(hit is NSButton) { enterNext.tracker.clickedDialog(enterNextLook()) }
        } else if !cameToHUD, window == nil {
            enterNext.clicks += 1
        }
        // This click's place is known
        enterNext.buttonsSeen = enterNext.buttonCount()
    }
}
