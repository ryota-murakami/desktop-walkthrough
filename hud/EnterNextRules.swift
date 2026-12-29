// Enter presses 次へ on a Next dialog, as long as the user did nothing else since the Dialog came (issue 237). This file
// decides whom Enter belongs to; EnterNext.swift takes the key and draws the ⏎. Plain values: scripts/hud-unit compiles
// this file without the rest of the HUD.
import Foundation

enum EnterNextRule {
    /// Seconds without a key before a Dialog that Enter may answer at once: whoever was typing when it came goes on typing.
    static let quietBefore = 2.0

    /// Whether Enter may be taken at all.
    ///
    /// Why it exists: a plain Enter taken from another app is a line break lost or an answer nobody gave.
    ///
    /// @param hudHasKeyboard - The user writes a Prompt, which Enter sends, or presses the keys of a new shortcut.
    /// @returns False with the option off, the HUD hidden, Stop on, the agent acting, or the user typing into the HUD.
    static func isAllowed(optionOn: Bool, hudHidden: Bool, stopped: Bool, performing: Bool, hudHasKeyboard: Bool) -> Bool {
        optionOn && !hudHidden && !stopped && !performing && !hudHasKeyboard
    }
}

/// Tells whether the next Enter answers the Dialog or belongs to the app in front.
///
/// Why it exists: the HUD sees no keys of other apps without a permission, but the system counts them. An Enter answers
/// the Dialog when it is the first key since the Dialog came. Held by {@link HUD.enterNext}, asked every 0.03 s.
struct EnterNextTracker {
    /// What an Enter that reached the HUD is.
    enum Press: Equatable {
        /// It answers the Dialog.
        case answer
        /// It was meant for the app in front: another key or a click came before it, or the Dialog has just gone.
        case passOn
        /// The Enter that answered a Dialog, still down.
        case ignore
    }

    /// What the system and the HUD say at one moment.
    struct Look {
        /// The open Next dialog whose 次へ can be pressed; nil without one.
        var dialog: String?
        /// It is before the user in full, and {@link EnterNextRule.isAllowed}.
        var isReady: Bool
        /// Keys pressed since login, and the seconds since the last one.
        var keys: UInt32
        var idle: TimeInterval
        /// Clicks in other apps since the HUD began to count.
        var clicks: Int
        /// Enter, of the keyboard or the keypad, is down.
        var isEnterDown: Bool
    }

    private var dialog: String?
    private var keys: UInt32 = 0
    private var clicks = 0
    /// The user was typing when the Dialog came.
    private var wasTyping = false
    /// The count of keys with the Enter that answered a Dialog: that one is no typing.
    private var answeredAt: UInt32?
    /// An Enter answered a Dialog and is still down: its repeats must reach no app and no other Dialog.
    private(set) var isHeld = false
    /// The next Enter answers the Dialog: 次へ shows ⏎.
    private(set) var belongsToDialog = false

    /// The HUD takes the key: for a Dialog, or until an Enter that answered one is let go.
    var takesEnter: Bool { belongsToDialog || isHeld }
    /// There is something to follow: a Dialog, or an Enter that is down.
    var isBusy: Bool { dialog != nil || isHeld }

    /// Take in one moment. Called by the HUD's fast timer.
    mutating func look(_ now: Look) {
        if !now.isEnterDown { isHeld = false }
        if now.dialog != dialog {
            dialog = now.dialog
            keys = now.keys
            clicks = now.clicks
            wasTyping = now.idle < EnterNextRule.quietBefore && now.keys != answeredAt
        }
        // The one new key may be the Enter itself, on its way to the HUD
        let onlyEnter = now.keys == keys &+ 1 && now.isEnterDown
        belongsToDialog = !isHeld && dialog != nil && now.isReady && !wasTyping && now.clicks == clicks && (now.keys == keys || onlyEnter)
    }

    /// The user clicked the Dialog outside its buttons: Enter is the Dialog's again.
    mutating func clickedDialog(_ now: Look) {
        guard dialog != nil else { return }
        keys = now.keys
        clicks = now.clicks
        wasTyping = false
    }

    /// An Enter reached the HUD.
    ///
    /// Decided by the counts, not by the last look: another key or a click can come between that look and the Enter.
    mutating func press(_ now: Look) -> Press {
        guard !isHeld else { return .ignore }
        guard let dialog, dialog == now.dialog, now.isReady, !wasTyping, now.clicks == clicks, now.keys &- keys <= 1 else {
            belongsToDialog = false
            return .passOn
        }
        isHeld = true
        answeredAt = now.keys
        // A Dialog whose answer could not be written stays: once this Enter is let go, the next one is the Dialog's too
        keys = now.keys
        belongsToDialog = false
        return .answer
    }
}
