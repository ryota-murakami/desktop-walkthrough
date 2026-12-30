// Unit tests of hud/MirrorFocusRules.swift (issue 28): Stop-triggered Mirror open/focus decisions
// (U160 to U163). Issue 77: what a draft in the Input box holds back and for how long (U167 to U169,
// U300), and what the bar says meanwhile (U301). U164 to U166 held a focus queued until the Mirror's page
// was ready; they went with that queue when the Input box became the HUD's own (issue 98).
// Each test is named by observable behavior and compares with hard-coded values.
import Foundation

/// U160 to U163: Stop plan and Mirror concealment / focus eligibility rules.
func mirrorFocusRuleTests(_ report: TestReport) {
    // Value: protects=issue 28: pressing Stop when unconcealed opens the Mirror and focuses the Input box;
    //   fails_when=stopPlan leaves openMirror or focusInput false;
    //   no_claim=AppKit window ordering (covered by W60 to W63 in hud-acting-check);
    //   detail=a stop and a stop sent again open and focus, a resume does neither, and an ignored press asks nothing
    report.test("U160", "pressing Stop when unconcealed opens the Mirror and requests Input box focus") { expect in
        // Arrange
        let wasStopped = false
        // Act
        let plan = MirrorFocusRule.stopPlan(wasStopped: wasStopped, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        // Assert
        expect.equal(plan, StopMirrorPlan(openMirror: true, focusInput: true),
                     "stop plan when stopping while HUD and Mirror are unconcealed")
    }

    // Value: protects=issue 28: pressing Stop again (resuming) never opens or force-focuses the Mirror;
    //   fails_when=resuming opens or steals focus to the Mirror;
    //   no_claim=AppKit firstResponder (covered by W60 in hud-acting-check)
    report.test("U161", "pressing Stop again to resume does not open or focus the Mirror") { expect in
        // Arrange
        let wasStopped = true
        // Act
        let unconcealed = MirrorFocusRule.stopPlan(wasStopped: wasStopped, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        let hidden = MirrorFocusRule.stopPlan(wasStopped: wasStopped, hudHidden: true, mirrorSuspended: false, claudeInFront: false)
        // Assert
        expect.equal(unconcealed, StopMirrorPlan(openMirror: false, focusInput: false),
                     "stop plan when resuming while unconcealed")
        expect.equal(hidden, StopMirrorPlan(openMirror: false, focusInput: false),
                     "stop plan when resuming while HUD is hidden")
    }

    // Value: protects=issue 28: pressing Stop while HUD is hidden, Mirror is suspended, or chat window is in front never focuses the Mirror;
    //   fails_when=any of the three concealment guards still requests focus;
    //   no_claim=CGWindowList querying (covered by HUD.isClaudeInFront)
    report.test("U162", "pressing Stop while concealed opens the Mirror and never focuses it") { expect in
        // Arrange & Act
        let whenHudHidden = MirrorFocusRule.stopPlan(wasStopped: false, hudHidden: true, mirrorSuspended: false, claudeInFront: false)
        let whenSuspended = MirrorFocusRule.stopPlan(wasStopped: false, hudHidden: false, mirrorSuspended: true, claudeInFront: false)
        let whenClaudeInFront = MirrorFocusRule.stopPlan(wasStopped: false, hudHidden: false, mirrorSuspended: false, claudeInFront: true)
        let expected = StopMirrorPlan(openMirror: true, focusInput: false)
        // Assert
        expect.equal(whenHudHidden, expected, "stop plan when hudHidden is true")
        expect.equal(whenSuspended, expected, "stop plan when mirror-suspend exists")
        expect.equal(whenClaudeInFront, expected, "stop plan when real chat window is in front")
    }

    // Value: protects=issue 28: focus is allowed only when mirror.visible is on and no concealment guard holds;
    //   fails_when=a closed or concealed Mirror passes canFocus;
    //   no_claim=AppKit window alpha state;
    //   detail=An Input box that already has the keyboard stays visible over the chat and during a click request until
    //   the HUD is hidden (`MirrorFocusRule.isConcealed`); The three cases that followed it (U164, U165, U166) held a
    //   focus queued until the Mirror's page was ready; they went with that queue when the Input box became the HUD's
    //   own (issue 98)
    report.test("U163", "MirrorFocusRule.canFocus allows focus only when Mirror is visible and unconcealed") { expect in
        // Arrange & Act
        let visibleClear = MirrorFocusRule.canFocus(mirrorVisible: true, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        let closed = MirrorFocusRule.canFocus(mirrorVisible: false, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        let hudHidden = MirrorFocusRule.canFocus(mirrorVisible: true, hudHidden: true, mirrorSuspended: false, claudeInFront: false)
        let suspended = MirrorFocusRule.canFocus(mirrorVisible: true, hudHidden: false, mirrorSuspended: true, claudeInFront: false)
        let claudeFront = MirrorFocusRule.canFocus(mirrorVisible: true, hudHidden: false, mirrorSuspended: false, claudeInFront: true)
        // With the chat in front an existing focus stays visible, but the Mirror cannot take new focus.
        let typingDuringClick = MirrorFocusRule.isConcealed(hudHidden: false, mirrorSuspended: true, claudeInFront: false, inputFocused: true)
        let overChat = MirrorFocusRule.isConcealed(hudHidden: false, mirrorSuspended: false, claudeInFront: true, inputFocused: true)
        let hidingHUD = MirrorFocusRule.isConcealed(hudHidden: true, mirrorSuspended: false, claudeInFront: true, inputFocused: true)
        // Assert
        expect.equal(typingDuringClick, false, "a click cannot conceal a focused Input box")
        expect.equal(overChat, false, "the summoned Mirror stays visible while typing over the chat")
        expect.equal(hidingHUD, true, "hiding the HUD still conceals the focused Mirror")
        expect.equal([visibleClear, closed, hudHidden, suspended, claudeFront],
                     [true, false, false, false, false],
                     "canFocus for visible+clear, closed, hudHidden, mirror-suspend, claudeInFront")
    }
}

/// U167 to U169, U300, U301: what a draft in the Mirror's Input box holds back, for how long, and what the bar says (issue 77).
func mirrorDraftHoldTests(_ report: TestReport) {
    // Value: protects=the Draft notice when the mode stays typing
    //   fails_when=the notice is silent or repeated every refresh
    //   no_claim=VoiceOver audio playback
    report.test("U441", "the Draft notice replaces the typing line once and typing again announces the return") { expect in
        // Arrange and Act
        let left = BarAnnounceRule.typingChanged(from: .typing, to: .waiting)
        let stillAway = BarAnnounceRule.typingChanged(from: .waiting, to: .waiting)
        let back = BarAnnounceRule.typingChanged(from: .waiting, to: .typing)
        let visibleTyping = BarAnnounceRule.typingChanged(from: nil, to: .typing)
        let visibleDraft = BarAnnounceRule.typingChanged(from: nil, to: .waiting)
        let covered = BarAnnounceRule.typingChanged(from: .typing, to: nil)
        let expired = BarAnnounceRule.typingChanged(from: .waiting, to: .left)
        // Assert
        expect.equal([left, stillAway, back], [true, false, true], "within the same mode")
        expect.equal([visibleTyping, visibleDraft], [true, true], "the first visible line after another notice")
        expect.equal([covered, expired], [false, false], "no visible typing line")
    }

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
    //   no_claim=when the count starts (U300) and the HUD's own clock (W100);
    //   detail=a draft that lost the keyboard keeps the agent waiting for 30 s (29.9 s yes, 30 s no), then lets it go
    //   and marks the Mirror's button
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
        expect.equal(waiting, "Mirror の Input box に Draft があります。画面操作は 30 秒待ちます（⌃⌥⌘M で戻る）", "the line while a draft waits")
        expect.equal(noShortcut, "Mirror の Input box に Draft があります。画面操作は 30 秒待ちます", "the line while a draft waits and no shortcut summons the Mirror")
        expect.equal(typing, "入力中：Enter で送信。画面操作は待機中です", "the line while the box has the keyboard")
    }
}
