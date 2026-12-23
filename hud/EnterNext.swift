// Enter presses 次へ on a reading card (issue 237, the setting "ask.enterNext"): the HUD takes the key from the other apps
// while the next Enter is the card's, and shows ⏎ on the button meanwhile. Whose Enter it is, is decided in
// EnterNextRules.swift. Methods of the HUD class.
import AppKit
import Carbon.HIToolbox

/// The key, and what the system says about the keyboard and the mouse. Held by the HUD as {@link HUD.enterNext}.
final class EnterNext {
    var tracker = EnterNextTracker()
    /// Enter of the keyboard and of the keypad, without a modifier.
    let keys = [HotKey(id: 5, keyCode: kVK_Return, modifiers: 0), HotKey(id: 6, keyCode: kVK_ANSI_KeypadEnter, modifiers: 0)]
    /// Clicks that went to other apps, since the HUD began to count.
    var clicks = 0
    /// Mouse buttons pressed since login, at the last look.
    var buttonsSeen: UInt32?

    // What the acting check answers for itself. The system's counts need no permission, and a key that a program posts
    // counts like one of the keyboard
    var keyCount: () -> UInt32 = { CGEventSource.counterForEventType(.hidSystemState, eventType: .keyDown) }
    var secondsSinceKey: () -> TimeInterval = { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .keyDown) }
    var isEnterDown: () -> Bool = {
        [kVK_Return, kVK_ANSI_KeypadEnter].contains { CGEventSource.keyState(.hidSystemState, key: CGKeyCode($0)) }
    }
    var buttonCount: () -> UInt32 = {
        [CGEventType.leftMouseDown, .rightMouseDown, .otherMouseDown]
            .reduce(0) { $0 &+ CGEventSource.counterForEventType(.hidSystemState, eventType: $1) }
    }
    var pointer: () -> NSPoint = { NSEvent.mouseLocation }
    /// Hand an Enter on to the app in front. Lost when the system lets the HUD post no keys; a card is never answered by it.
    var passOn: () -> Void = {
        for down in [true, false] {
            CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(kVK_Return), keyDown: down)?.post(tap: .cgSessionEventTap)
        }
    }

    /// Take the key from the other apps, or give it back. The keypad's Enter may be refused alone.
    func take(_ wanted: Bool) { for key in keys where key.isEnabled != wanted { key.setEnabled(wanted) } }

    /// The HUD has the main Enter: ⏎ may show.
    var hasKey: Bool { keys[0].isEnabled }
}

extension HUD {
    /// Look whose Enter the next one is, and take the key or give it back.
    ///
    /// Why it exists: a key the HUD holds is taken from every app, so it holds this one only as long as the user does
    /// nothing else. Called by the fast timer: 0.03 s after the first other key the editor has its Enter.
    func updateEnterNext() {
        guard settings.isOn("ask.enterNext") else {
            // Turned off: nothing is held, and turning it on starts afresh
            if enterNext.tracker.takesEnter || enterNext.hasKey { enterNext.tracker = EnterNextTracker() }
            enterNext.take(false)
            askOK.showsKeyHint = false
            return
        }
        countClicks()
        enterNext.tracker.look(enterNextLook())
        enterNext.take(enterNext.tracker.takesEnter)
        askOK.showsKeyHint = enterNext.tracker.belongsToCard && enterNext.hasKey
    }

    /// An Enter reached the HUD: answer the card with it, or hand it on.
    func enterPressed() {
        switch enterNext.tracker.press(enterNextLook()) {
        case .answer: askOKTapped()
        case .passOn:
            // Given back first: the Enter that is handed on would else come here again
            enterNext.take(false)
            enterNext.passOn()
        case .ignore: break
        }
        askOK.showsKeyHint = false
    }

    private func enterNextLook() -> EnterNextTracker.Look {
        let allowed = EnterNextRule.isAllowed(optionOn: settings.isOn("ask.enterNext"), hudHidden: hudHidden, stopped: isStopOn(),
                                              performing: lastActivity == .performing, inputBoxHasKeyboard: inputBox.surface.hasKeyboard)
        return EnterNextTracker.Look(card: askIsReadingCard && !askID.isEmpty ? askID : nil,
                                     isReady: allowed && askInSight && askOK.isEnabled,
                                     keys: enterNext.keyCount(), idle: enterNext.secondsSinceKey(), clicks: enterNext.clicks,
                                     isEnterDown: enterNext.isEnterDown())
    }

    /// Sort the clicks since the last look: one in another app ends the card's turn, one on the card beside its buttons
    /// gives it back, and one elsewhere on the HUD changes nothing.
    private func countClicks() {
        let buttons = enterNext.buttonCount()
        defer { enterNext.buttonsSeen = buttons }
        guard let seen = enterNext.buttonsSeen, seen != buttons else { return }
        let point = enterNext.pointer()
        guard askPanel.isVisible, askPanel.frame.contains(point), !askTucked else {
            if !dimming.landsOnHUD(point) { enterNext.clicks += 1 }
            return
        }
        let hit = askPanel.contentView.flatMap { view in view.hitTest(view.superview?.convert(askPanel.convertPoint(fromScreen: point), from: nil) ?? .zero) }
        if !(hit is NSButton) { enterNext.tracker.clickedCard(enterNextLook()) }
    }
}
