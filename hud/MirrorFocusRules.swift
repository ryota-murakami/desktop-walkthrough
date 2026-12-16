// Rules for opening and focusing the Mirror's Input box when Stop is pressed, for queuing
// focus while the Mirror's web page is still loading, and for what a draft in the box holds back.
// Foundation only: scripts/hud-unit compiles this file without the rest of the HUD (hud-tests/unit).
import Foundation

/// What pressing Stop (Status bar button, global shortcut, or Mirror interrupt) should do to the Mirror.
///
/// Why it exists: Stop has two opposite directions (stopping vs resuming) and three concealment
/// guards (`hudHidden`, `mirror-suspend`, and the real chat window in front). Modeling the outcome
/// as one value prevents scattered conditionals across `HUD.swift` and `Mirror.swift`.
struct StopMirrorPlan: Equatable {
    /// True when `mirror.visible` should be switched on.
    let openMirror: Bool
    /// True when the HUD should activate the Mirror and focus its Input box.
    let focusInput: Bool
    /// True when any queued `MirrorPage` focus request should be cleared.
    let cancelPendingFocus: Bool
}

/// Pure decision rules for Mirror concealment and Stop-triggered Input box focus.
///
/// Why it exists: `HUD.toggleStop`, `HUD.updateMirrorVisibility`, and `HUD.canFocusMirror` must
/// agree on when the Mirror is concealed and when Stop should open or focus it. Keeping these rules
/// Foundation-only lets `scripts/hud-unit` test every branch without launching AppKit or WebKit.
enum MirrorFocusRule {
    /// True when the Mirror is concealed and must never take keyboard focus.
    ///
    /// Triggered by `HUD.updateMirrorVisibility`, `HUD.canFocusMirror`, and `MirrorFocusRule.stopPlan`.
    ///
    /// @param hudHidden - True while the user hid the entire HUD via its shortcut.
    /// @param mirrorSuspended - True while `mirror-suspend` hides the Mirror for a screen click.
    /// @param claudeInFront - True while the terminal window hosting the chat is frontmost.
    /// @returns True if any concealment condition holds.
    static func isConcealed(hudHidden: Bool, mirrorSuspended: Bool, claudeInFront: Bool) -> Bool {
        hudHidden || mirrorSuspended || claudeInFront
    }

    /// True when the Mirror is visible and allowed to take keyboard focus.
    ///
    /// Called by `HUD.canFocusMirror` before immediate focus and when a pending focus fires on `"ready"`.
    ///
    /// @param mirrorVisible - Value of the `mirror.visible` setting.
    /// @param hudHidden - True while the user hid the entire HUD.
    /// @param mirrorSuspended - True while `mirror-suspend` is present.
    /// @param claudeInFront - True while the chat terminal window is frontmost.
    /// @returns True only when the Mirror is switched on and not concealed.
    static func canFocus(mirrorVisible: Bool, hudHidden: Bool, mirrorSuspended: Bool, claudeInFront: Bool) -> Bool {
        mirrorVisible && !isConcealed(hudHidden: hudHidden, mirrorSuspended: mirrorSuspended, claudeInFront: claudeInFront)
    }

    /// Decide whether a Stop toggle opens the Mirror, focuses its Input box, or cancels pending focus.
    ///
    /// Triggered by {@link MirrorFocusRule.stopPlan(for:hudHidden:mirrorSuspended:claudeInFront:)} and unit tests.
    ///
    /// @param wasStopped - True when Stop was already on (meaning this toggle resumes instead of stopping).
    /// @param hudHidden - True while the entire HUD is hidden.
    /// @param mirrorSuspended - True while `mirror-suspend` is present.
    /// @param claudeInFront - True while the chat terminal window is frontmost.
    /// @returns The {@link StopMirrorPlan} describing every Mirror side effect for this toggle.
    static func stopPlan(wasStopped: Bool, hudHidden: Bool, mirrorSuspended: Bool, claudeInFront: Bool) -> StopMirrorPlan {
        // Resuming from Stop never opens or force-focuses the Mirror and drops any stale pending focus
        if wasStopped {
            return StopMirrorPlan(openMirror: false, focusInput: false, cancelPendingFocus: true)
        }
        // Stopping opens the Mirror, but only activates and focuses it when it is not concealed
        let concealed = isConcealed(hudHidden: hudHidden, mirrorSuspended: mirrorSuspended, claudeInFront: claudeInFront)
        return StopMirrorPlan(openMirror: true, focusInput: !concealed, cancelPendingFocus: concealed)
    }

    /// Decide what a {@link StopAction} should do to the Mirror: `.stop` and `.resendStop` open and
    /// focus the Mirror unless concealed, `.resume` cancels pending focus without opening or focusing,
    /// and `.ignore` performs no Mirror action at all.
    ///
    /// Triggered by `HUD.performStop` on every Stop button press, global Stop shortcut, or Mirror Esc interrupt.
    ///
    /// @param action - Decision from {@link StopControlRule.action}.
    /// @param hudHidden - True while the entire HUD is hidden.
    /// @param mirrorSuspended - True while `mirror-suspend` is present.
    /// @param claudeInFront - True while the chat terminal window is frontmost.
    /// @returns The {@link StopMirrorPlan} to apply, or `nil` when `action` is `.ignore`.
    static func stopPlan(for action: StopAction, hudHidden: Bool, mirrorSuspended: Bool, claudeInFront: Bool) -> StopMirrorPlan? {
        switch action {
        case .stop, .resendStop:
            return stopPlan(wasStopped: false, hudHidden: hudHidden, mirrorSuspended: mirrorSuspended, claudeInFront: claudeInFront)
        case .resume:
            return stopPlan(wasStopped: true, hudHidden: hudHidden, mirrorSuspended: mirrorSuspended, claudeInFront: claudeInFront)
        case .ignore:
            return nil
        }
    }
}

/// Readiness and queued-focus state machine for `MirrorPage`.
///
/// Why it exists: when Stop opens a closed Mirror whose WKWebView page has not posted `"ready"` yet,
/// `focusInput()` cannot focus the textarea immediately. This value type tracks `isReady` and
/// `pendingFocusInput` across load, focus request, ready arrival, and cancellation (Mirror closed,
/// HUD concealed, or Stop toggled off). Owned by {@link MirrorPage}.
struct MirrorPageFocusState: Equatable {
    /// True once the loaded page has posted `"ready"`.
    private(set) var isReady = false
    /// True when `focusInput()` was requested while `!isReady` and has not been consumed or cancelled.
    private(set) var pendingFocusInput = false

    /// Record that `MirrorPage.load()` started loading a fresh or updated page.
    ///
    /// Keeps `pendingFocusInput` intact so a focus requested right before or during load still fires on `"ready"`.
    mutating func pageDidBeginLoad() {
        isReady = false
    }

    /// Request Input box focus now, or queue it until the page posts `"ready"`.
    ///
    /// Called by `MirrorPage.focusInput()`.
    ///
    /// @returns True when the page is already ready and focus should dispatch immediately; false when queued.
    mutating func requestFocus() -> Bool {
        if isReady {
            pendingFocusInput = false
            return true
        }
        // Page is still loading: consume once `"ready"` arrives
        pendingFocusInput = true
        return false
    }

    /// Record that the page posted `"ready"` and consume any queued focus request.
    ///
    /// Called by `MirrorPage.handlePageMessage` on `"ready"`.
    ///
    /// @param canFocus - True when the Mirror is still visible and unconcealed at the moment `"ready"` arrives.
    /// @returns True when a pending focus was queued and `canFocus` holds, so the caller should dispatch focus now.
    mutating func pageDidReportReady(canFocus: Bool) -> Bool {
        isReady = true
        let shouldFocus = pendingFocusInput && canFocus
        // Always consume pendingFocusInput on ready so a suppressed request never lingers
        pendingFocusInput = false
        return shouldFocus
    }

    /// Clear any queued focus request without changing readiness.
    ///
    /// Triggered when the Mirror closes, becomes concealed, or Stop is toggled off before `"ready"` arrives.
    mutating func cancelPendingFocus() {
        pendingFocusInput = false
    }
}


/// What a draft in the Mirror's Input box does right now: to the agent's screen steps (`typing`) and
/// to the bar (issue 77).
///
/// Why it exists: a box that held text raised `typing` for as long as the text was there, focused or
/// not, so a draft the user could no longer reach kept every `dw` command waiting for good. The box
/// now holds the agent back while it has the keyboard, and for 30 s after a draft lost it; after that
/// the draft waits on its own, shown by a dot on the Mirror's button. Worked out by
/// {@link MirrorFocusRule.draftHold}; read by `HUD.updateTypingFlag` (the `typing` file), the status
/// line and the Mirror's button (Bar.swift).
enum DraftHold: Equatable {
    /// No draft, or a Mirror the user cannot see: nothing is held back and nothing shows.
    case none
    /// The box has the keyboard: the user is typing.
    case typing
    /// A draft lost the keyboard less than 30 s ago: the agent waits, and the bar says why.
    case waiting
    /// A draft lost the keyboard 30 s ago or more: the agent goes on, and the Mirror's button carries a dot.
    case left

    /// True while the agent's screen steps wait for the user (`typing` is on file).
    var raisesTyping: Bool { self == .typing || self == .waiting }
}

/// When the draft in the Mirror's Input box lost the keyboard, on the HUD's clock (issue 77).
///
/// Why it exists: the 30 s a draft holds the agent back count from that moment, and only the box
/// taking the keyboard back or being emptied starts them over. Giving the keyboard back is not
/// emptying the box: a draft still there after the HUD was hidden and shown counts on. Owned by
/// {@link HUD}, stepped by `HUD.updateTypingFlag` every 0.2 s.
struct DraftClock: Equatable {
    /// The HUD's clock when the draft was last seen to lose the keyboard; nil while there is none to count for.
    private(set) var unfocusedSince: TimeInterval?

    /// A clock with nothing to count for.
    init() {}

    /// A clock for a Draft restored when the HUD starts (issue 98): it counts as left for the whole hold already,
    /// so it keeps the agent waiting for no second and the Mirror's button carries its dot at once.
    ///
    /// @param now - The HUD's clock at the start, in seconds.
    init(leftAt now: TimeInterval) {
        unfocusedSince = now - MirrorFocusRule.draftHoldSeconds
    }

    /// Look at the box once.
    ///
    /// @param hasKeyboard - True while the box has the keyboard.
    /// @param hasDraft - True while the box holds text.
    /// @param now - The HUD's clock, in seconds.
    /// @returns Seconds the draft has been without the keyboard, or nil while the box has the keyboard or no draft.
    mutating func step(hasKeyboard: Bool, hasDraft: Bool, now: TimeInterval) -> TimeInterval? {
        // The box has the keyboard, or nothing is in it: the next draft without the keyboard counts from zero
        guard hasDraft, !hasKeyboard else {
            unfocusedSince = nil
            return nil
        }
        let since = unfocusedSince ?? now
        unfocusedSince = since
        return now - since
    }
}

extension MirrorFocusRule {
    /// How long a draft without the keyboard holds the agent's screen steps back.
    static let draftHoldSeconds: TimeInterval = 30

    /// What the draft in the Input box does now ({@link DraftHold}).
    ///
    /// Called by `HUD.updateTypingFlag` every 0.2 s.
    ///
    /// @param hasKeyboard - True while the box has the keyboard.
    /// @param hasDraft - True while the box holds text.
    /// @param unfocusedFor - Seconds the draft has been without the keyboard ({@link DraftClock.step}), nil when it has it.
    /// @param concealed - True while the user cannot see the Mirror ({@link MirrorFocusRule.isConcealed}).
    /// @returns The hold.
    static func draftHold(hasKeyboard: Bool, hasDraft: Bool, unfocusedFor: TimeInterval?, concealed: Bool) -> DraftHold {
        let left = hasDraft && !hasKeyboard && (unfocusedFor ?? 0) >= draftHoldSeconds
        // Out of sight nothing waits for the user, and a draft left over the limit keeps its mark
        if concealed { return left ? .left : .none }
        if hasKeyboard { return .typing }
        guard hasDraft else { return .none }
        return left ? .left : .waiting
    }

    /// The status line while `typing` is on file.
    ///
    /// Called by `HUD.typingStatusText` (Bar.swift) for the line of the mode `typing`. The words of the
    /// waiting draft are fixed: a countdown in them would be read by VoiceOver every second.
    ///
    /// @param hold - What the draft does now.
    /// @param summon - The shortcut that summons the Mirror as the settings show it (`⌃⌥⌘M`), or nil without one.
    /// @returns The waiting draft's line for {@link DraftHold.waiting}, the typing line otherwise.
    static func typingLine(for hold: DraftHold, summon: String?) -> String {
        guard hold == .waiting else { return "入力中のため、エージェントの画面操作は待機しています" }
        // The way back is named only while a shortcut summons the Mirror
        return "ミラーの入力欄に書きかけがあります。画面操作は 30 秒待ちます" + (summon.map { "（\($0) で戻る）" } ?? "")
    }
}
