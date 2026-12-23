// Enter presses 次へ on a reading card, as long as the user did nothing else since the card came (issue 237). This file
// decides whom Enter belongs to; EnterNext.swift takes the key and draws the ⏎. Plain values: scripts/hud-unit compiles
// this file without the rest of the HUD.
import Foundation

enum EnterNextRule {
    /// Seconds without a key before a card that Enter may answer at once: whoever was typing when it came goes on typing.
    static let quietBefore = 2.0

    /// Whether Enter may be taken at all.
    ///
    /// Why it exists: a plain Enter taken from another app is a line break lost or an answer nobody gave.
    ///
    /// @param inputBoxHasKeyboard - The user writes a Prompt: Enter sends it.
    /// @returns False with the option off, the HUD hidden, Stop on, the agent acting, or the Input box in use.
    static func isAllowed(optionOn: Bool, hudHidden: Bool, stopped: Bool, performing: Bool, inputBoxHasKeyboard: Bool) -> Bool {
        optionOn && !hudHidden && !stopped && !performing && !inputBoxHasKeyboard
    }
}

/// Tells whether the next Enter answers the card or belongs to the app in front.
///
/// Why it exists: the HUD sees no keys of other apps without a permission, but the system counts them. An Enter answers
/// the card when it is the first key since the card came. Held by {@link HUD.enterNext}, asked every 0.03 s.
struct EnterNextTracker {
    /// What an Enter that reached the HUD is.
    enum Press: Equatable {
        /// It answers the card.
        case answer
        /// Another key came with it: it was meant for the app in front.
        case passOn
        /// No card waits for it.
        case ignore
    }

    /// What the system and the HUD say at one moment.
    struct Look {
        /// The open reading card whose 次へ can be pressed; nil without one.
        var card: String?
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

    private var card: String?
    private var keys: UInt32 = 0
    private var clicks = 0
    /// The user was typing when the card came.
    private var wasTyping = false
    /// The count of keys after the Enter that answered a card: that one is no typing.
    private var answeredAt: UInt32?
    /// An Enter answered a card and is still down: its repeats must reach no app and no other card.
    private(set) var isHeld = false
    /// The next Enter answers the card: 次へ shows ⏎.
    private(set) var belongsToCard = false

    /// The HUD takes the key: for a card, or until an Enter that answered one is let go.
    var takesEnter: Bool { belongsToCard || isHeld }

    /// Take in one moment. Called by the HUD's fast timer.
    mutating func look(_ now: Look) {
        if isHeld {
            // A card that comes meanwhile is looked at once the key is up
            guard !now.isEnterDown else { return }
            isHeld = false
            answeredAt = now.keys
            card = nil
        }
        if now.card != card {
            card = now.card
            keys = now.keys
            clicks = now.clicks
            wasTyping = now.idle < EnterNextRule.quietBefore && now.keys != answeredAt
        }
        // The one new key may be the Enter itself, on its way to the HUD
        let onlyEnter = now.keys == keys &+ 1 && now.isEnterDown
        belongsToCard = card != nil && now.isReady && !wasTyping && now.clicks == clicks && (now.keys == keys || onlyEnter)
    }

    /// The user clicked the card outside its buttons: Enter is the card's again.
    mutating func clickedCard(_ now: Look) {
        guard card != nil else { return }
        keys = now.keys
        clicks = now.clicks
        wasTyping = false
    }

    /// An Enter reached the HUD.
    ///
    /// Decided by the count of keys, not by the last look: another key can come between that look and the Enter.
    mutating func press(_ now: Look) -> Press {
        guard !isHeld, let card, card == now.card else { return .ignore }
        guard now.isReady, !wasTyping, now.clicks == clicks, now.keys &- keys <= 1 else {
            belongsToCard = false
            return .passOn
        }
        isHeld = true
        belongsToCard = false
        return .answer
    }
}
