// Unit tests of hud/MirrorFocusRules.swift (issue 28): Stop-triggered Mirror open/focus decisions
// (U160 to U163) and MirrorPage pending-focus state transitions across load, ready, and cancel
// (U164 to U166). Issue 77: what a draft in the Input box holds back and for how long (U167 to U169,
// U300), and what the bar says meanwhile (U301).
// Each test is named by observable behavior and compares with hard-coded values.
import Foundation

/// U160 to U163: Stop plan and Mirror concealment / focus eligibility rules.
func mirrorFocusRuleTests(_ report: TestReport) {
    // Value: protects=issue 28: pressing Stop when unconcealed opens the Mirror and focuses the Input box;
    //   fails_when=stopPlan leaves openMirror or focusInput false, or drops pending focus prematurely;
    //   no_claim=AppKit window ordering (covered by W60 to W63 in hud-acting-check)
    report.test("U160", "pressing Stop when unconcealed opens the Mirror and requests Input box focus") { expect in
        // Arrange
        let wasStopped = false
        // Act
        let plan = MirrorFocusRule.stopPlan(wasStopped: wasStopped, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        // Assert
        expect.equal(plan, StopMirrorPlan(openMirror: true, focusInput: true, cancelPendingFocus: false),
                     "stop plan when stopping while HUD and Mirror are unconcealed")
    }

    // Value: protects=issue 28: pressing Stop again (resuming) never force-focuses the Mirror and clears pending focus;
    //   fails_when=resuming opens or steals focus to the Mirror or leaves a queued focus armed;
    //   no_claim=AppKit firstResponder (covered by W60 in hud-acting-check)
    report.test("U161", "pressing Stop again to resume does not open or focus the Mirror and cancels pending focus") { expect in
        // Arrange
        let wasStopped = true
        // Act
        let unconcealed = MirrorFocusRule.stopPlan(wasStopped: wasStopped, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        let hidden = MirrorFocusRule.stopPlan(wasStopped: wasStopped, hudHidden: true, mirrorSuspended: false, claudeInFront: false)
        // Assert
        expect.equal(unconcealed, StopMirrorPlan(openMirror: false, focusInput: false, cancelPendingFocus: true),
                     "stop plan when resuming while unconcealed")
        expect.equal(hidden, StopMirrorPlan(openMirror: false, focusInput: false, cancelPendingFocus: true),
                     "stop plan when resuming while HUD is hidden")
    }

    // Value: protects=issue 28: pressing Stop while HUD is hidden, Mirror is suspended, or chat window is in front never focuses the Mirror;
    //   fails_when=any of the three concealment guards still requests focus or leaves pending focus armed;
    //   no_claim=CGWindowList querying (covered by HUD.isClaudeInFront)
    report.test("U162", "pressing Stop while concealed never focuses the Mirror and cancels pending focus") { expect in
        // Arrange & Act
        let whenHudHidden = MirrorFocusRule.stopPlan(wasStopped: false, hudHidden: true, mirrorSuspended: false, claudeInFront: false)
        let whenSuspended = MirrorFocusRule.stopPlan(wasStopped: false, hudHidden: false, mirrorSuspended: true, claudeInFront: false)
        let whenClaudeInFront = MirrorFocusRule.stopPlan(wasStopped: false, hudHidden: false, mirrorSuspended: false, claudeInFront: true)
        let expected = StopMirrorPlan(openMirror: true, focusInput: false, cancelPendingFocus: true)
        // Assert
        expect.equal(whenHudHidden, expected, "stop plan when hudHidden is true")
        expect.equal(whenSuspended, expected, "stop plan when mirror-suspend exists")
        expect.equal(whenClaudeInFront, expected, "stop plan when real chat window is in front")
    }

    // Value: protects=issue 28: focus is allowed only when mirror.visible is on and no concealment guard holds;
    //   fails_when=a closed or concealed Mirror passes canFocus;
    //   no_claim=AppKit window alpha state
    report.test("U163", "MirrorFocusRule.canFocus allows focus only when Mirror is visible and unconcealed") { expect in
        // Arrange & Act
        let visibleClear = MirrorFocusRule.canFocus(mirrorVisible: true, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        let closed = MirrorFocusRule.canFocus(mirrorVisible: false, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        let hudHidden = MirrorFocusRule.canFocus(mirrorVisible: true, hudHidden: true, mirrorSuspended: false, claudeInFront: false)
        let suspended = MirrorFocusRule.canFocus(mirrorVisible: true, hudHidden: false, mirrorSuspended: true, claudeInFront: false)
        let claudeFront = MirrorFocusRule.canFocus(mirrorVisible: true, hudHidden: false, mirrorSuspended: false, claudeInFront: true)
        // Assert
        expect.equal([visibleClear, closed, hudHidden, suspended, claudeFront],
                     [true, false, false, false, false],
                     "canFocus for visible+clear, closed, hudHidden, mirror-suspend, claudeInFront")
    }
}

/// U164 to U166: MirrorPage pending-focus state machine across load, ready, and cancellation.
func mirrorPageFocusStateTests(_ report: TestReport) {
    // Value: protects=issue 28: Stop opening a cold MirrorPage queues pendingFocusInput and fires once on "ready";
    //   fails_when=focus is dropped while !isReady, fires immediately before ready, or fires twice on a second ready;
    //   no_claim=WKWebView JavaScript evaluation
    report.test("U164", "MirrorPageFocusState queues focus before ready and fires exactly once when ready arrives") { expect in
        // Arrange
        var state = MirrorPageFocusState()
        state.pageDidBeginLoad()
        // Act
        let immediate = state.requestFocus()
        let pendingBeforeReady = state.pendingFocusInput
        let firedOnReady = state.pageDidReportReady(canFocus: true)
        let pendingAfterReady = state.pendingFocusInput
        let firedOnSecondReady = state.pageDidReportReady(canFocus: true)
        // Assert
        expect.equal(immediate, false, "focus does not dispatch before page is ready")
        expect.equal(pendingBeforeReady, true, "pendingFocusInput queued while loading")
        expect.equal(firedOnReady, true, "queued focus dispatches when ready arrives")
        expect.equal(pendingAfterReady, false, "pendingFocusInput cleared after firing")
        expect.equal(state.isReady, true, "page marked ready")
        expect.equal(firedOnSecondReady, false, "second ready without a new request does not re-focus")
    }

    // Value: protects=issue 28: Stop when MirrorPage is already open/ready focuses immediately, and reloads re-queue cleanly;
    //   fails_when=ready state still defers focus or page reload leaves isReady stuck true;
    //   no_claim=WKWebView JavaScript evaluation
    report.test("U165", "MirrorPageFocusState focuses immediately when already ready and re-queues across a page reload") { expect in
        // Arrange
        var state = MirrorPageFocusState()
        _ = state.pageDidReportReady(canFocus: true)
        // Act: already ready -> immediate dispatch
        let immediateWhileReady = state.requestFocus()
        let pendingWhileReady = state.pendingFocusInput
        // Act: page begins reloading -> focus queues until next ready
        state.pageDidBeginLoad()
        let immediateDuringReload = state.requestFocus()
        let firedAfterReload = state.pageDidReportReady(canFocus: true)
        // Assert
        expect.equal(immediateWhileReady, true, "focus dispatches immediately when already ready")
        expect.equal(pendingWhileReady, false, "no pending flag left when focused immediately")
        expect.equal(immediateDuringReload, false, "focus queues again while page reloads")
        expect.equal(firedAfterReload, true, "queued focus dispatches when reloaded page reports ready")
    }

    // Value: protects=issue 28: closing Mirror, toggling Stop off, or concealing HUD before "ready" cancels queued focus;
    //   fails_when=queued focus still fires on "ready" after cancellation or while concealed;
    //   no_claim=AppKit visibility observation
    report.test("U166", "MirrorPageFocusState suppresses queued focus when cancelled or concealed before ready") { expect in
        // Arrange: cancel before ready (Mirror closed or Stop toggled off)
        var cancelled = MirrorPageFocusState()
        cancelled.pageDidBeginLoad()
        _ = cancelled.requestFocus()
        // Act
        cancelled.cancelPendingFocus()
        let pendingAfterCancel = cancelled.pendingFocusInput
        let firedAfterCancel = cancelled.pageDidReportReady(canFocus: true)

        // Arrange: concealed right when ready arrives (canFocus == false)
        var concealedAtReady = MirrorPageFocusState()
        concealedAtReady.pageDidBeginLoad()
        _ = concealedAtReady.requestFocus()
        // Act
        let firedWhileConcealed = concealedAtReady.pageDidReportReady(canFocus: false)
        let pendingAfterSuppressedReady = concealedAtReady.pendingFocusInput
        // Assert
        expect.equal(pendingAfterCancel, false, "pendingFocusInput cleared by cancelPendingFocus")
        expect.equal(firedAfterCancel, false, "ready after cancel does not focus")
        expect.equal(firedWhileConcealed, false, "ready while concealed does not focus")
        expect.equal(pendingAfterSuppressedReady, false, "suppressed pendingFocusInput does not linger after ready")
        expect.equal(concealedAtReady.isReady, true, "page still transitions to ready even when focus was suppressed")
    }
}

/// U167 to U169, U300, U301: what a draft in the Mirror's Input box holds back, for how long, and what the bar says (issue 77).
func mirrorDraftHoldTests(_ report: TestReport) {
    // Value: protects=issue 77: the box the user writes in keeps the agent's screen steps waiting for as long as it has
    //   the keyboard, empty or not, also past the 30 s a draft left behind gets;
    //   fails_when=the keyboard no longer counts, or the 30 s cut a box that still has the keyboard;
    //   no_claim=whether the Mirror really is the key window (W101 in hud-acting-check)
    report.test("U167", "the Input box that has the keyboard keeps the agent waiting, with or without a draft, also past 30 s") { expect in
        // Arrange & Act
        let empty = MirrorFocusRule.draftHold(hasKeyboard: true, hasDraft: false, unfocusedFor: nil, concealed: false)
        let drafted = MirrorFocusRule.draftHold(hasKeyboard: true, hasDraft: true, unfocusedFor: nil, concealed: false)
        let long = MirrorFocusRule.draftHold(hasKeyboard: true, hasDraft: true, unfocusedFor: 300, concealed: false)
        // Assert
        expect.equal([empty, drafted, long], [.typing, .typing, .typing], "hold of an empty box, a draft, a draft with a stale count of 300 s")
        expect.equal([empty.raisesTyping, drafted.raisesTyping, long.raisesTyping], [true, true, true], "typing raised")
    }

    // Value: protects=issue 77: a draft the user left in a box without the keyboard holds the agent back for 30 s, then
    //   lets it go on and marks the Mirror's button instead, so a draft nobody can see no longer stops dw for good;
    //   fails_when=the limit moves off 30 s, a draft left over it still raises typing, or a box with nothing in it holds;
    //   no_claim=when the count starts (U300) and the HUD's own clock (W100)
    report.test("U168", "a draft that lost the keyboard keeps the agent waiting for 30 s, then lets it go and marks the Mirror's button") { expect in
        // Arrange
        let times: [TimeInterval] = [0, 29.9, 30, 300]
        // Act
        let holds = times.map { MirrorFocusRule.draftHold(hasKeyboard: false, hasDraft: true, unfocusedFor: $0, concealed: false) }
        let nothing = MirrorFocusRule.draftHold(hasKeyboard: false, hasDraft: false, unfocusedFor: nil, concealed: false)
        // Assert
        expect.equal(holds, [.waiting, .waiting, .left, .left], "hold of a draft without the keyboard at 0, 29.9, 30 and 300 s")
        expect.equal(holds.map(\.raisesTyping), [true, true, false, false], "typing raised at 0, 29.9, 30 and 300 s")
        expect.equal(MirrorFocusRule.draftHoldSeconds, 30, "seconds a draft without the keyboard holds the agent back")
        expect.equal(nothing, .none, "hold of an empty box without the keyboard")
    }

    // Value: protects=issue 77: a Mirror the user cannot see (HUD hidden, suspended for a click, the chat in front) holds
    //   nothing back, whatever its box holds; a draft left over 30 s still marks the Mirror's button there;
    //   fails_when=a concealed Mirror raises typing, or a concealed draft loses its mark;
    //   no_claim=how concealment is read (MirrorFocusRule.isConcealed, U162)
    report.test("U169", "a concealed Mirror keeps nothing waiting, focused or not, and a draft left over 30 s keeps its mark") { expect in
        // Arrange & Act
        let focused = MirrorFocusRule.draftHold(hasKeyboard: true, hasDraft: true, unfocusedFor: nil, concealed: true)
        let fresh = MirrorFocusRule.draftHold(hasKeyboard: false, hasDraft: true, unfocusedFor: 5, concealed: true)
        let old = MirrorFocusRule.draftHold(hasKeyboard: false, hasDraft: true, unfocusedFor: 31, concealed: true)
        // Assert
        expect.equal([focused, fresh, old], [.none, .none, .left], "hold while concealed: the box with the keyboard, a draft of 5 s, a draft of 31 s")
    }

    // Value: protects=issue 77 and finding 9 of the plan: the 30 s count from the moment a draft lost the keyboard, start
    //   over when the box takes it back or is emptied, and run on while the box stays without it, as when the HUD is
    //   hidden and shown (giving the keyboard back is not emptying the box);
    //   fails_when=the count restarts on every look, never restarts, or a draft that lost the keyboard counts as none;
    //   no_claim=the HUD's calls of the clock every 0.2 s (W100, W103)
    report.test("U300", "the 30 s count from the moment a draft lost the keyboard, start over when the box takes it back or empties, and run on across hide and show") { expect in
        // Arrange
        var clock = DraftClock()
        // Act
        let typing = clock.step(hasKeyboard: true, hasDraft: true, now: 100)
        let lost = clock.step(hasKeyboard: false, hasDraft: true, now: 101)
        let later = clock.step(hasKeyboard: false, hasDraft: true, now: 120)
        let back = clock.step(hasKeyboard: true, hasDraft: true, now: 121)
        let lostAgain = clock.step(hasKeyboard: false, hasDraft: true, now: 130)
        let emptied = clock.step(hasKeyboard: false, hasDraft: false, now: 131)
        let pasted = clock.step(hasKeyboard: false, hasDraft: true, now: 140)
        let afterHideAndShow = clock.step(hasKeyboard: false, hasDraft: true, now: 175)
        // Assert
        expect.equal([typing, lost, later, back, lostAgain, emptied, pasted, afterHideAndShow],
                     [nil, 0, 19, nil, 0, nil, 0, 35],
                     "seconds without the keyboard: typing, lost, 19 s on, back, lost again, emptied, a draft without it, 35 s on")
    }

    // Value: protects=issue 77: while a draft waits the bar says where it is and, with the shortcut that summons the
    //   Mirror as the settings show it, how to get back to it, without a countdown (VoiceOver would read every second);
    //   with no such shortcut the line names none; while the box has the keyboard the bar says the user is typing, as before;
    //   fails_when=the words change, the waiting draft is called typing, or the line names a key that does nothing;
    //   no_claim=the bar's label and what VoiceOver hears (W100)
    report.test("U301", "while a draft waits the bar says it waits in the Mirror and how to get back, and while the box has the keyboard that the user types") { expect in
        // Arrange & Act
        let waiting = MirrorFocusRule.typingLine(for: .waiting, summon: "⌃⌥⌘M")
        let noShortcut = MirrorFocusRule.typingLine(for: .waiting, summon: nil)
        let typing = MirrorFocusRule.typingLine(for: .typing, summon: "⌃⌥⌘M")
        // Assert
        expect.equal(waiting, "ミラーの入力欄に書きかけがあります。画面操作は 30 秒待ちます（⌃⌥⌘M で戻る）", "the line while a draft waits")
        expect.equal(noShortcut, "ミラーの入力欄に書きかけがあります。画面操作は 30 秒待ちます", "the line while a draft waits and no shortcut summons the Mirror")
        expect.equal(typing, "入力中のため、エージェントの画面操作は待機しています", "the line while the box has the keyboard")
    }
}
