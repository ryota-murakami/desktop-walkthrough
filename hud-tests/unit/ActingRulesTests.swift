// Unit tests of hud/ActingRules.swift: the label's dots and band (U1 to U7), the end of the bar
// (U9, U10), what shows and what is said while the walkthrough acts (U18, U20 and U21), and which state
// the bar shows between two stretches of a walkthrough (U71 to U77).
// Each test is named by what the user sees and compares with hard-coded values.
import Foundation

/// U1 to U7: how the acting label's dots and light run.
func actingTimingTests(_ report: TestReport) {
    report.test("U1", "the acting label starts with no dots and gains one every 0.4 seconds up to three") { expect in
        // Arrange
        let moments = [0.0, 0.4, 0.8, 1.2]
        // Act
        let dots = moments.map { ActingTiming.dotCount(elapsed: $0) }
        // Assert
        expect.equal(dots, [0, 1, 2, 3], "dots at 0, 0.4, 0.8 and 1.2 s")
    }

    report.test("U2", "the dots start over after the third") { expect in
        // Arrange
        let moments = [1.6, 2.0]
        // Act
        let dots = moments.map { ActingTiming.dotCount(elapsed: $0) }
        // Assert
        expect.equal(dots, [0, 1], "dots at 1.6 and 2.0 s")
    }

    report.test("U3", "a dot does not show before its 0.4 seconds are up, and shows when they are") { expect in
        // Arrange
        let moments = [0.39, 0.79, 1.199, 1.2]
        // Act
        let dots = moments.map { ActingTiming.dotCount(elapsed: $0) }
        // Assert
        expect.equal(dots, [0, 1, 2, 3], "dots at 0.39, 0.79, 1.199 and 1.2 s")
    }

    report.test("U4", "the light enters before the first letter and is at the middle halfway through a pass") { expect in
        // Arrange
        let start = 0.0, halfway = 0.6
        // Act
        let entering = ActingTiming.bandCentre(elapsed: start)
        let middle = ActingTiming.bandCentre(elapsed: halfway)
        // Assert
        expect.near(entering ?? .nan, -0.21, within: 1e-9, "band centre at 0 s")
        expect.near(middle ?? .nan, 0.5, within: 1e-9, "band centre at 0.6 s")
    }

    report.test("U5", "nothing is lit between two passes") { expect in
        // Arrange
        let afterThePass = 1.2, beforeTheNext = 2.19, resting = 1.7
        // Act
        let first = ActingTiming.bandCentre(elapsed: afterThePass)
        let second = ActingTiming.bandCentre(elapsed: beforeTheNext)
        let light = ActingTiming.light(at: 0.5, elapsed: resting)
        // Assert
        expect.isTrue(first == nil, found: "band centre at 1.2 s: \(String(describing: first))", expected: "nil")
        expect.isTrue(second == nil, found: "band centre at 2.19 s: \(String(describing: second))", expected: "nil")
        expect.near(light, 0, within: 1e-9, "light on the middle letter at 1.7 s")
    }

    report.test("U6", "a new pass starts every 2.2 seconds") { expect in
        // Arrange
        let secondStart = 2.2, secondHalfway = 2.8
        // Act
        let entering = ActingTiming.bandCentre(elapsed: secondStart)
        let middle = ActingTiming.bandCentre(elapsed: secondHalfway)
        // Assert
        expect.near(entering ?? .nan, -0.21, within: 1e-9, "band centre at 2.2 s")
        expect.near(middle ?? .nan, 0.5, within: 1e-9, "band centre at 2.8 s")
    }

    report.test("U7", "a letter under the middle of the band is fully lit and one 0.21 of the label away is not") { expect in
        // Arrange
        let halfway = 0.6
        // Act
        let under = ActingTiming.light(at: 0.5, elapsed: halfway)
        let away = ActingTiming.light(at: 0.71, elapsed: halfway)
        let between = ActingTiming.light(at: 0.605, elapsed: halfway)
        // Assert
        expect.near(under, 1, within: 1e-9, "light at 0.5")
        expect.near(away, 0, within: 1e-9, "light at 0.71")
        expect.near(between, 0.5, within: 1e-9, "light at 0.605")
    }
}

/// U9 and U10: the end of the bar keeps one width, and a narrow bar leaves the label out.
func trailingSlotTests(_ report: TestReport) {
    report.test("U9", "the label is left out when the status line would get under 200 points") { expect in
        // Arrange
        let plate = 145.0
        // Act
        let atTheLimit = TrailingSlot.labelFits(barWidth: 734, plateWidth: plate)
        let onePointLess = TrailingSlot.labelFits(barWidth: 733, plateWidth: plate)
        // Assert
        expect.equal(atTheLimit, true, "fits on a bar of 734 pt")
        expect.equal(onePointLess, false, "fits on a bar of 733 pt")
    }

    report.test("U10", "the end of the bar has one width whatever the state") { expect in
        // Arrange
        let textWidth = 124.28
        // Act
        let plate = TrailingSlot.plateWidth(textWidth: textWidth)
        let withLabel = TrailingSlot.width(plateWidth: 145, labelFits: true)
        let withoutLabel = TrailingSlot.width(plateWidth: 145, labelFits: false)
        let shortPlate = TrailingSlot.width(plateWidth: 30, labelFits: true)
        // Assert
        expect.near(plate, 145, within: 1e-9, "plate for a text of 124.28 pt")
        expect.near(withLabel, 241, within: 1e-9, "slot with the label")
        expect.near(withoutLabel, 132, within: 1e-9, "slot without the label")
        expect.near(shortPlate, 132, within: 1e-9, "slot with a plate of 30 pt")
    }
}

/// U18, U20 and U21: every cue agrees about who has the Mac. U461: the age mark and the continuation of the Status
/// bar's sentence. U490: the command that takes the cursor overlay off when the user quits the HUD.
func actingRuleTests(_ report: TestReport) {
    // Value: protects=issue 264: a check's HUD makes no sound, and the user's own HUD sounds as loud as their slider says;
    //   fails_when=the mute is not read, any value of the variable mutes, or an unmuted HUD gets another loudness than
    //   before; seam=the environment passed in; no_claim=what a speaker plays, and that the lock of the GUI checks sets the variable
    //   (packages/checks/src/gui/lock.spec.ts)
    report.test("U587", "a HUD with DW_HUD_MUTE=1 plays at no loudness, and one without it at the slider's") { expect in
        // Arrange
        let slider: Float = 0.5, gain: Float = 0.8
        func amplitude(_ environment: [String: String]) -> Double {
            Double(SoundRule.amplitude(slider: slider, gain: gain, muted: SoundRule.isMuted(environment)))
        }
        // Act and assert
        expect.near(amplitude(["DW_HUD_MUTE": "1"]), 0, within: 0, "a check's HUD")
        expect.near(amplitude([:]), 0.2, within: 0.0001, "the user's HUD")
        expect.near(amplitude(["DW_HUD_MUTE": "0"]), 0.2, within: 0.0001, "a HUD with the variable at 0")
    }

    // Value: protects=issue 189: the HUD takes the cursor overlay off with the agent-desktop that dw exports from
    //   scripts/tools, for the walkthrough's session, and runs nothing it would have to look up;
    //   fails_when=the command looks agent-desktop up on PATH (/usr/bin/env), drops the session or the rest of the
    //   environment, or runs without the variable, with a name that is no path, or without a session;
    //   seam=the environment and the session passed in; no_claim=that the program runs, and that dw exports the
    //   variable (packages/dw/src/hud/launch.spec.ts);
    //   detail=the cursor overlay's command when the user quits the HUD (`CursorOverlayRule`): the agent-desktop `dw`
    //   exports (`AGENT_DESKTOP_BIN`, from `scripts/tools`) with `cursor-overlay disable` and the walkthrough's session
    report.test("U490", "the cursor overlay goes with the agent-desktop dw names, for the walkthrough's session, and nothing runs without either") { expect in
        // Arrange
        let environment = ["AGENT_DESKTOP_BIN": "/opt/tools/agent-desktop", "PATH": "/usr/bin:/bin"]
        // Act
        let command = CursorOverlayRule.command(environment: environment, session: "dw-41")
        let withoutProgram = CursorOverlayRule.command(environment: ["PATH": "/usr/bin:/bin"], session: "dw-41")
        let nameAlone = CursorOverlayRule.command(environment: ["AGENT_DESKTOP_BIN": "agent-desktop"], session: "dw-41")
        let withoutSession = CursorOverlayRule.command(environment: environment, session: "")
        // Assert
        expect.equal(command?.program, "/opt/tools/agent-desktop", "the program dw named")
        expect.equal(command?.arguments, ["cursor-overlay", "disable"], "its arguments")
        expect.equal(command?.environment["AGENT_DESKTOP_SESSION"], "dw-41", "the session")
        expect.equal(command?.environment["PATH"], "/usr/bin:/bin", "the rest of the environment")
        expect.equal([withoutProgram == nil, nameAlone == nil, withoutSession == nil], [true, true, true],
                     "nothing runs without the variable, with a name that is no path, or without a session")
    }

    // Value: protects=the age mark and continuation thresholds without depending on a font
    //   fails_when=an exact fit drops the mark or adds a continuation for the age alone
    //   seam=the measured widths passed by the Status bar; no_claim=Core Text glyph widths
    report.test("U461", "the age mark tolerates half a point and a continuation needs remaining text across a gap over 300 pt") { expect in
        // Arrange
        let rule = StatusLineLayoutRule.self
        // Act
        let exact = rule.fitsAgeMark(width: 40, remaining: 39.5)
        let short = rule.fitsAgeMark(width: 40, remaining: 39.49)
        let continuation = rule.showsContinuation(gap: 301, first: true, hasNextSpan: true, textRemains: true)
        // Assert
        expect.equal(exact, true, "half a point fits")
        expect.equal(short, false, "more than half a point does not fit")
        expect.equal(rule.sentenceWidth(span: 40, last: true, mark: 40), 40, "keep the sentence when the mark would take the entire span")
        expect.equal(rule.sentenceWidth(span: 41, last: true, mark: 40), 1, "reserve the age on the last span")
        expect.equal(rule.sentenceWidth(span: 41, last: false, mark: 40), 41, "an earlier span keeps its full width")
        expect.equal(continuation, true, "a wide gap splits the sentence")
        expect.equal(rule.showsContinuation(gap: 300, first: true, hasNextSpan: true, textRemains: true), false, "300 pt")
        expect.equal(rule.showsContinuation(gap: 301, first: true, hasNextSpan: true, textRemains: false), false, "only the age remains")
    }

    report.test("U18", "neither the border nor the label shows while the user types in the Mirror") { expect in
        // Arrange
        let acting = true
        // Act
        let borderWhileTyping = ActingRule.showsBorder(performing: acting, typing: true, hudHidden: false, settingOn: true)
        let border = ActingRule.showsBorder(performing: acting, typing: false, hudHidden: false, settingOn: true)
        let borderWhileHidden = ActingRule.showsBorder(performing: acting, typing: false, hudHidden: true, settingOn: true)
        let borderSwitchedOff = ActingRule.showsBorder(performing: acting, typing: false, hudHidden: false, settingOn: false)
        let labelWhileTyping = ActingRule.showsLabel(performing: acting, typing: true, fits: true, underNotch: false)
        let label = ActingRule.showsLabel(performing: acting, typing: false, fits: true, underNotch: false)
        let labelWithoutRoom = ActingRule.showsLabel(performing: acting, typing: false, fits: false, underNotch: false)
        let labelUnderNotch = ActingRule.showsLabel(performing: acting, typing: false, fits: true, underNotch: true)
        let labelAtRest = ActingRule.showsLabel(performing: false, typing: false, fits: true, underNotch: false)
        let handoffs = [ActingRule.handoff(performing: true, typing: false), ActingRule.handoff(performing: true, typing: true),
                        ActingRule.handoff(performing: false, typing: false)]
        // Assert
        expect.equal([borderWhileTyping, border, borderWhileHidden, borderSwitchedOff], [false, true, false, false],
                     "border while typing, acting, hidden, switched off")
        expect.equal([labelWhileTyping, label, labelWithoutRoom, labelUnderNotch, labelAtRest], [false, true, false, false, false],
                     "label while typing, acting, without room, under the notch, at rest")
        expect.equal(handoffs, [true, false, false], "the agent has the Mac while acting, while the user types, at rest")
    }

    report.test("U20", "the plate hides when any part of it lies under the notch or within 10 points of it, and shows below it") { expect in
        // Arrange
        let notch = CGRect(x: 771.5, y: 1085, width: 185, height: 32)
        func under(x: Double, y: Double) -> Bool {
            ActingRule.underNotch(plate: CGRect(x: x, y: y, width: 145, height: 36), notch: notch, margin: 10)
        }
        // Act
        let endsAtTheMargin = under(x: 616.5, y: 1081)
        let reachesIntoTheMargin = under(x: 617, y: 1081)
        let startsAtTheMargin = under(x: 966.5, y: 1081)
        let startsInTheMargin = under(x: 966, y: 1081)
        let inside = under(x: 800, y: 1081)
        let below = under(x: 800, y: 1000)
        // Assert
        expect.equal([endsAtTheMargin, reachesIntoTheMargin, startsAtTheMargin, startsInTheMargin, inside, below],
                     [false, true, false, true, true, false],
                     "under the notch: ending at the margin, reaching into it, starting at it, starting in it, inside, below it")
    }

    report.test("U21", "VoiceOver hears one line per change: the handoff each way, and the takeover first when typing ends while the agent acts") { expect in
        // Arrange
        let typing = "入力中：Enter で送信。画面操作は待機中です", narration = "Safari を開きます"
        let cases: [(before: Bool, after: Bool, modeLine: String?)] = [
            (false, true, nil), (true, false, nil), (true, true, nil), (false, false, nil),
            (true, false, typing), (false, true, narration), (false, true, ""), (false, false, typing), (false, false, ""),
        ]
        // Act
        let lines = cases.map { ActingRule.spokenLine(before: $0.before, after: $0.after, modeLine: $0.modeLine) ?? "nothing" }
        // Assert
        expect.equal(lines, [
            "Claude が Mac を操作します", "Claude の操作が終わりました", "nothing", "nothing",
            "入力中：Enter で送信。画面操作は待機中です", "Claude が Mac を操作します。Safari を開きます", "Claude が Mac を操作します",
            "入力中：Enter で送信。画面操作は待機中です", "nothing",
        ], "lines for: taking, giving back, no change while acting, no change at rest; typing takes the Mac away, typing ends while acting (with and without a status line), a mode changes at rest (with and without a line)")
    }
}

/// U71 to U77: between two stretches of a walkthrough the bar says Claude is preparing, not
/// その他作業中, and nowhere else.
func activityRuleTests(_ report: TestReport) {
    /// The moment of the last dw action in every test below.
    let actedAt = Date(timeIntervalSinceReferenceDate: 0)

    // Value: protects=other work 6 s after a dw action shows "Claude preparing" instead of ⚙ その他作業中;
    //   fails_when=the bar falls back to その他作業中, or keeps saying Claude using Mac, after the demonstration ends;
    //   no_claim=that the HUD calls the rule (W29 does)
    report.test("U71", "the bar says Claude preparing after a demonstration") { expect in
        // Arrange
        let now = actedAt.addingTimeInterval(6.0)
        // Act
        let step = ActivityRule.step(raw: .other, lastPerformingAt: actedAt, now: now, bridge: true)
        // Assert
        expect.equal(step.shown, .preparing, "state 6.0 s after a dw action")
        expect.equal(step.lastPerformingAt, actedAt, "the dw action is kept")
    }

    // Value: protects=only an explicit demonstration can keep the display on;
    //   fails_when=the bar still shows acting for other work or a skill edit;
    //   no_claim=none beyond protects
    report.test("U72", "the bar drops Claude using Mac as soon as a demonstration ends") { expect in
        // Arrange
        let now = actedAt.addingTimeInterval(0.1)
        // Act
        let other = ActivityRule.step(raw: .other, lastPerformingAt: actedAt, now: now, bridge: true).shown
        let skill = ActivityRule.step(raw: .skill, lastPerformingAt: actedAt, now: now, bridge: true).shown
        let acting = ActivityRule.step(raw: .performing, lastPerformingAt: actedAt, now: now, bridge: true)
        // Assert
        expect.equal([other, skill], [.preparing, .skill], "other work and a skill edit immediately after a demonstration")
        expect.equal(acting.shown, .performing, "a dw action")
        expect.equal(acting.lastPerformingAt, now, "a dw action is remembered at its own moment")
    }

    // Value: protects=work with no dw action since the last wait or stop still says ⚙ その他作業中;
    //   fails_when=plain work outside a walkthrough is shown as Claude preparing;
    //   no_claim=none beyond protects
    report.test("U73", "plain work with no dw action since the last wait still says その他作業中") { expect in
        // Arrange
        let now = actedAt.addingTimeInterval(60)
        // Act
        let step = ActivityRule.step(raw: .other, lastPerformingAt: nil, now: now, bridge: true)
        // Assert
        expect.equal(step.shown, .other, "state of other work with no dw action")
        expect.equal(step.lastPerformingAt, nil, "no dw action is made up")
    }

    // Value: protects=a skill edit in the middle of a walkthrough shows スキル更新中, and other work after it is
    //   Claude preparing again;
    //   fails_when=the skill edit forgets the dw action, so the next preparation reads その他作業中;
    //   no_claim=none beyond protects
    report.test("U74", "after a skill edit mid-walkthrough the bar goes back to Claude preparing") { expect in
        // Arrange
        let acted = ActivityRule.step(raw: .performing, lastPerformingAt: nil, now: actedAt, bridge: true)
        // Act
        let skill = ActivityRule.step(raw: .skill, lastPerformingAt: acted.lastPerformingAt, now: actedAt.addingTimeInterval(10), bridge: true)
        let other = ActivityRule.step(raw: .other, lastPerformingAt: skill.lastPerformingAt, now: actedAt.addingTimeInterval(20), bridge: true)
        // Assert
        expect.equal([acted.shown, skill.shown, other.shown], [.performing, .skill, .preparing],
                     "a dw action, a skill edit 10 s later, other work 20 s later")
    }

    // Value: protects=a wait (待機中) or a stop ends the stretch: other work after either says ⚙ その他作業中;
    //   fails_when=the dw action survives a wait or a stop, so the next turn's plain work reads Claude preparing;
    //   no_claim=that the bridge reports the end of a turn as a wait (the bridge's own tests do)
    report.test("U75", "a wait or a stop ends the walkthrough stretch: plain work after it says その他作業中") { expect in
        // Arrange
        let later = actedAt.addingTimeInterval(30), after = actedAt.addingTimeInterval(40)
        // Act
        let waited = ActivityRule.step(raw: .waiting, lastPerformingAt: actedAt, now: later, bridge: true)
        let afterWait = ActivityRule.step(raw: .other, lastPerformingAt: waited.lastPerformingAt, now: after, bridge: true)
        let stopped = ActivityRule.step(raw: .stopped, lastPerformingAt: actedAt, now: later, bridge: true)
        let afterStop = ActivityRule.step(raw: .other, lastPerformingAt: stopped.lastPerformingAt, now: after, bridge: true)
        // Assert
        expect.equal([waited.shown, afterWait.shown], [.waiting, .other], "a wait, then other work")
        expect.equal([stopped.shown, afterStop.shown], [.stopped, .other], "a stop, then other work")
    }

    // Value: protects=without the bridge (no turns) the bar never says Claude preparing;
    //   fails_when=a HUD without the bridge says Claude preparing for ever after its first dw action;
    //   no_claim=none beyond protects
    report.test("U76", "without the bridge the bar never says Claude preparing") { expect in
        // Arrange
        let now = actedAt.addingTimeInterval(60)
        // Act
        let step = ActivityRule.step(raw: .other, lastPerformingAt: actedAt, now: now, bridge: false)
        // Assert
        expect.equal(step.shown, .other, "state of other work 60 s after a dw action, without the bridge")
    }

    // Value: protects=the preparing plate shows only while preparing, on a bar wide enough, away from the notch,
    //   and typing in the Mirror does not hide it;
    //   fails_when=any of the five rows is inverted;
    //   no_claim=which badge shows in its place (W31 reads that)
    report.test("U77", "the preparing plate shows only while preparing, on a bar wide enough, away from the notch") { expect in
        // Arrange
        let cases: [(preparing: Bool, fits: Bool, underNotch: Bool)] = [
            (true, true, false), (true, false, false), (true, true, true), (false, true, false), (false, false, true),
        ]
        // Act
        let shows = cases.map { ActingRule.showsPreparingLabel(preparing: $0.preparing, fits: $0.fits, underNotch: $0.underNotch) }
        // Assert
        expect.equal(shows, [true, false, false, false, false],
                     "plate while preparing with room, on a narrow bar, under the notch; at rest; at rest on a narrow bar under the notch")
    }

    // Value: protects=the Dialog's notification title names Claude and the delivery notice names Claude Code;
    //   fails_when=either text names another agent or loses the name;
    //   no_claim=what Notification Center draws
    report.test("U138", "the Dialog names Claude and the delivery notice names Claude Code") { expect in
        // Arrange & Act
        let title = NavigationRule.notificationTitle
        let delivery = NavigationRule.delivered("次へ")
        // Assert
        expect.equal(title, "Claude からの確認", "notification title")
        expect.equal(delivery, "「次へ」が Claude Code に届きました。応答を待っています…", "delivery notice")
    }

    // Value: protects=the Acting and Preparing labels read "Claude using Mac" and "Claude preparing", and VoiceOver
    //   hears the same states in Japanese;
    //   fails_when=a label or its spoken name changes or names another agent;
    //   no_claim=real VoiceOver speech output
    report.test("U139", "the Acting and Preparing labels name Claude visually and in VoiceOver") { expect in
        // Arrange & Act
        let acting = ActingLabel.acting()
        let preparing = ActingLabel.preparing()
        // Assert
        expect.equal(acting.words, "Claude using Mac", "Acting label")
        expect.equal(acting.accessibilityLabel(), "状態：Claude が Mac を操作中", "Acting label in VoiceOver")
        expect.equal(preparing.words, "Claude preparing", "Preparing label")
        expect.equal(preparing.accessibilityLabel(), "状態：Claude が次の操作を準備中", "Preparing label in VoiceOver")
    }

    // An ack for an earlier message or for Stop must never mark a later message as delivered.
    report.test("U141", "only a newer inbox ack covering the pending message marks it delivered") { expect in
        // Arrange
        let pressedAt = Date(timeIntervalSinceReferenceDate: 100)
        let afterPress = Date(timeIntervalSinceReferenceDate: 101)
        let beforePress = Date(timeIntervalSinceReferenceDate: 99)
        let inboxAck = "{\"kind\":\"inbox\",\"at\":101000}".data(using: .utf8)
        let controlAck = "{\"kind\":\"control\",\"at\":101000}".data(using: .utf8)
        let corruptAck = "not-json".data(using: .utf8)
        // Act & Assert
        expect.equal(BridgeAckRule.matches(ackData: inboxAck, ackMtime: afterPress, since: pressedAt), true, "newer inbox ack matches message")
        expect.equal(BridgeAckRule.matches(ackData: controlAck, ackMtime: afterPress, since: pressedAt), false, "control ack must not satisfy message")
        expect.equal(BridgeAckRule.matches(ackData: inboxAck, ackMtime: pressedAt, since: pressedAt), false, "an ack at the time of the press is not newer")
        expect.equal(BridgeAckRule.matches(ackData: inboxAck, ackMtime: beforePress, since: pressedAt), false, "stale ack before press must be rejected")
        expect.equal(BridgeAckRule.matches(ackData: corruptAck, ackMtime: afterPress, since: pressedAt), false, "malformed ack JSON must be rejected")
        // The ack of the line that ends at byte 72
        let ackThrough72 = "{\"kind\":\"inbox\",\"at\":101000,\"startOffset\":39,\"offset\":72}".data(using: .utf8)
        expect.equal(BridgeAckRule.matches(ackData: ackThrough72, ackMtime: afterPress, since: pressedAt, through: 72), true,
                     "an ack that says the Bridge has read through the message's line")
        expect.equal(BridgeAckRule.matches(ackData: ackThrough72, ackMtime: afterPress, since: pressedAt, through: 39), true,
                     "an ack of a later line: the Bridge has passed the message's line")
        expect.equal(BridgeAckRule.matches(ackData: ackThrough72, ackMtime: afterPress, since: pressedAt, through: 105), false,
                     "the ack of an earlier line is not the message's")
        expect.equal(BridgeAckRule.matches(ackData: inboxAck, ackMtime: afterPress, since: pressedAt, through: 105), true,
                     "an ack that names no place counts by its kind and its time")
    }

    // Value: protects=issue 126: bridge/inbox-failed.json is read as the list of the deliveries the Bridge gave up, each
    //   with the message's text, whether it was a Dialog's press, where its line ends in the inbox and when it was given up;
    //   fails_when=a failed delivery is taken for nothing, one without its line's end is taken for some input, an
    //   ordinary ack (inbox, control) or a half-written file is taken for an empty list (the HUD would not look again),
    //   or a list with no failure is taken for a file that cannot be read;
    //   no_claim=which input a failure names (U369), what the HUD does with it (W177, W178), and that the Bridge writes
    //   it (hooks/register.test.ts);
    //   detail=the bar said `届きました` of a message the Bridge had dropped: the feed's row for the failure was taken for
    //   the delivery
    report.test("U368", "BridgeAckRule reads bridge/inbox-failed.json as the deliveries the Bridge gave up, each with its text, its line's end and its time") { expect in
        // Arrange
        let record = "{\"failed\":[{\"at\":101000,\"startOffset\":0,\"offset\":39,\"text\":\"/Users/me/a.png 見て\",\"card\":false},"
            + "{\"at\":102000,\"startOffset\":72,\"offset\":120,\"text\":\"[HUD] フィードバック「読んでいます」\",\"card\":true},"
            + "{\"at\":103000,\"text\":\"場所のない行\",\"card\":false}]}"
        let none = "{\"failed\":[]}".data(using: .utf8)
        let delivered = "{\"kind\":\"inbox\",\"at\":101000,\"offset\":39}".data(using: .utf8)
        let halfWritten = String(record.prefix(60)).data(using: .utf8)
        // Act
        let read = BridgeAckRule.failedDeliveries(recordData: record.data(using: .utf8))
        let readNone = BridgeAckRule.failedDeliveries(recordData: none)
        let arrival = BridgeAckRule.failedDeliveries(recordData: delivered)
        let broken = BridgeAckRule.failedDeliveries(recordData: halfWritten)
        let noFile = BridgeAckRule.failedDeliveries(recordData: nil)
        // Assert
        expect.equal(read, [
            BridgeAckRule.FailedDelivery(text: "/Users/me/a.png 見て", isDialog: false, lineEnd: 39, at: Date(timeIntervalSince1970: 101)),
            BridgeAckRule.FailedDelivery(text: "[HUD] フィードバック「読んでいます」", isDialog: true, lineEnd: 120, at: Date(timeIntervalSince1970: 102)),
        ], "a typed message and a Dialog's press the Bridge gave up; the entry without its line's end is left out")
        expect.equal(readNone, [], "a record that lists no failure")
        expect.equal([arrival == nil, broken == nil, noFile == nil], [true, true, true],
                     "nothing is read from an ack, from a half-written file, or from no file")
    }

    // Value: protects=issue 126: a failed delivery is said of the input it names: the one whose line ends where the
    //   record says, sent before the Bridge gave it up, with the record's very text;
    //   fails_when=the record is taken for whatever input is on its way (a message given up after a button was
    //   pressed was said of the button), the first of two equal messages is taken for the second (the first had
    //   arrived), a record of another inbox (the same place with another text, or given up before this input was
    //   sent) is taken for this one's, or two texts that differ only in how a letter is composed are taken for one;
    //   no_claim=what the HUD does with the input (W177, W178)
    report.test("U369", "BridgeAckRule finds the input a failed delivery names by where its line ends, with the record's very text, sent before it was given up") { expect in
        // Arrange: é as one code point, and as e with a combining accent
        let composed = "caf\u{E9} を見て"
        let decomposed = "cafe\u{301} を見て"
        let sent: [(inboxText: String, inboxEnd: Int, at: Date)] = [
            (inboxText: "同じ文", inboxEnd: 30, at: Date(timeIntervalSince1970: 100)),
            (inboxText: decomposed, inboxEnd: 70, at: Date(timeIntervalSince1970: 101)),
            (inboxText: composed, inboxEnd: 110, at: Date(timeIntervalSince1970: 102)),
            (inboxText: "同じ文", inboxEnd: 140, at: Date(timeIntervalSince1970: 103)),
        ]
        /// A delivery the Bridge gave up at second 105, or at another time.
        func failed(_ text: String, _ lineEnd: Int, at seconds: TimeInterval = 105) -> BridgeAckRule.FailedDelivery {
            BridgeAckRule.FailedDelivery(text: text, isDialog: false, lineEnd: lineEnd, at: Date(timeIntervalSince1970: seconds))
        }
        // Act
        let secondOfTwo = BridgeAckRule.sentInput(named: failed("同じ文", 140), among: sent)
        let firstOfTwo = BridgeAckRule.sentInput(named: failed("同じ文", 30), among: sent)
        let byBytes = BridgeAckRule.sentInput(named: failed(composed, 110), among: sent)
        let otherSpelling = BridgeAckRule.sentInput(named: failed(composed, 70), among: sent)
        let withBlanks = BridgeAckRule.sentInput(named: failed("\u{FEFF} 同じ文\n", 30), among: sent)
        let anotherText = BridgeAckRule.sentInput(named: failed("前の walkthrough の文", 30), among: sent)
        let noSuchPlace = BridgeAckRule.sentInput(named: failed("同じ文", 999), among: sent)
        let givenUpBefore = BridgeAckRule.sentInput(named: failed("同じ文", 30, at: 99), among: sent)
        let nothingSent = BridgeAckRule.sentInput(named: failed("同じ文", 30), among: [])
        // Assert
        expect.equal([secondOfTwo, firstOfTwo], [3, 0], "the indexes of the second and of the first of two inputs with one text, by their lines' ends")
        expect.equal(byBytes, 2, "the index of the input for é in one code point")
        expect.equal(withBlanks, 0, "the index of the input for a text with a byte order mark, a blank and a line end around it")
        expect.equal([otherSpelling == nil, anotherText == nil, noSuchPlace == nil, givenUpBefore == nil, nothingSent == nil],
                     [true, true, true, true, true],
                     "no input is named by the other spelling at that place, by another text at a known place, by a place no line ends at, by a record from before the input was sent, or when nothing was sent")
    }

    // Value: protects=MirrorPage extracts sessionId from the first 512 bytes of mirror-transcript.json even when a multi-byte UTF-8 character straddles byte 512;
    //   fails_when=strict UTF-8 decoding returns nil on a split trailing character and causes MirrorPage to hide the web view;
    //   no_claim=WKWebView rendering of the transcript document (verified in Cua VM visual QA)
    report.test("U142", "MirrorTranscriptHeader extracts sessionId even when byte 512 splits a multi-byte UTF-8 character") { expect in
        // Arrange: pad ASCII to 511 bytes so the 3-byte UTF-8 checkmark (E2 9C 93) starts at byte 511
        let prefix = "{\"v\":1,\"sessionId\":\"conv-utf8-split\",\"text\":\""
        let padCount = 511 - prefix.utf8.count
        let json = prefix + String(repeating: "a", count: padCount) + "✓日本語\"}"
        let first512 = Data(json.utf8.prefix(512))
        // Act
        let strictDecode = String(data: first512, encoding: .utf8)
        let extracted = MirrorTranscriptHeader.sessionId(from: first512)
        // Assert
        expect.isTrue(strictDecode == nil, found: "strictDecode=\(String(describing: strictDecode))", expected: "nil (proving byte 512 splits UTF-8)")
        expect.equal(extracted ?? "", "conv-utf8-split", "extracted sessionId from split-UTF8 512-byte prefix")
    }

    // Value: protects=ActivityRule.raw covers all six running-turn rows (dw action, thinking after dw say, running tool, thinking alone, other tool alone, waiting);
    //   fails_when=any row returns the wrong raw activity;
    //   no_claim=file reading in HUD.swift (verified in hud-acting-check)
    report.test("U143", "ActivityRule.raw distinguishes thinking, running tools, skill edits, waiting and dw actions") { expect in
        // Arrange & Act
        let acting = ActivityRule.raw(stopped: false, busy: true, toolRunning: true, toolClass: "other", demonstrating: true, askOpen: false)
        let thinking = ActivityRule.raw(stopped: false, busy: true, toolRunning: false, toolClass: "other", demonstrating: false, askOpen: false)
        let runningOther = ActivityRule.raw(stopped: false, busy: true, toolRunning: true, toolClass: "other", demonstrating: false, askOpen: false)
        let runningSkill = ActivityRule.raw(stopped: false, busy: true, toolRunning: true, toolClass: "skill", demonstrating: false, askOpen: false)
        let runningWait = ActivityRule.raw(stopped: false, busy: true, toolRunning: true, toolClass: "waiting", demonstrating: false, askOpen: false)
        let reading = ActivityRule.raw(stopped: false, busy: true, toolRunning: true, toolClass: "waiting", demonstrating: false, askOpen: true)
        let answering = ActivityRule.raw(stopped: false, busy: true, toolRunning: false, toolClass: "waiting", demonstrating: false, askOpen: true, answering: true)
        let idle = ActivityRule.raw(stopped: false, busy: false, toolRunning: false, toolClass: "other", demonstrating: false, askOpen: false)
        let stopped = ActivityRule.raw(stopped: true, busy: true, toolRunning: true, toolClass: "other", demonstrating: true, askOpen: false)
        // Assert
        expect.equal([reading, answering], [.waiting, .thinking], "the Next dialog stays open while Claude answers")
        expect.equal([acting, thinking, runningOther, runningSkill, runningWait, idle, stopped],
                     [.performing, .thinking, .other, .skill, .waiting, .waiting, .stopped],
                     "raw activities across running, thinking, tool classes, idle and stopped")
    }

    // Value: protects=with an older Bridge (toolRunning == nil), only a demonstration takes the Mac;
    //   fails_when=an older Bridge without tools: true returns .thinking or breaks no-bridge fallback;
    //   no_claim=reading tools: true from state.json (HUD.swift / Mirror.swift)
    report.test("U144", "ActivityRule.raw requires a demonstration to show acting when toolRunning is nil (older Bridge or no Bridge)") { expect in
        // Arrange & Act
        let legacyDemonstration = ActivityRule.raw(stopped: false, busy: true, toolRunning: nil, toolClass: "other", demonstrating: true, askOpen: false)
        let legacyOther = ActivityRule.raw(stopped: false, busy: true, toolRunning: nil, toolClass: "other", demonstrating: false, askOpen: false)
        let noBridgeActed = ActivityRule.raw(stopped: false, busy: nil, toolRunning: nil, toolClass: "", demonstrating: true, askOpen: false)
        let noBridgeAsk = ActivityRule.raw(stopped: false, busy: nil, toolRunning: nil, toolClass: "", demonstrating: false, askOpen: true)
        let noBridgeIdle = ActivityRule.raw(stopped: false, busy: nil, toolRunning: nil, toolClass: "", demonstrating: false, askOpen: false)
        // Assert
        expect.equal([legacyDemonstration, legacyOther, noBridgeActed, noBridgeAsk, noBridgeIdle],
                     [.performing, .other, .performing, .waiting, .other],
                     "older Bridge and no-Bridge raw states")
    }

    // Value: protects=a brief dw say that began and ended between refreshes leaves the Mac with the user;
    //   fails_when=actedAt is ignored when raw is .thinking, or a stale actedAt from before waiting/stopped leaks into the next turn;
    //   no_claim=how long the model itself takes to respond
    report.test("U145", "ActivityRule.step shows preparing after dw say, then clears preparing at a wait") { expect in
        // Arrange: dw say wrote narration at t=0 and its tool call ended before the refresh
        let sayAt = Date(timeIntervalSinceReferenceDate: 100)
        let prevWait = sayAt.addingTimeInterval(-10)
        // Act: 1 s later, 7 s later, and after a wait ends the stretch
        let at1s = ActivityRule.step(raw: .thinking, lastPerformingAt: nil, actedAt: sayAt, lastEndedAt: prevWait, now: sayAt.addingTimeInterval(1), bridge: true)
        let at7s = ActivityRule.step(raw: .thinking, lastPerformingAt: at1s.lastPerformingAt, actedAt: sayAt, lastEndedAt: at1s.lastEndedAt, now: sayAt.addingTimeInterval(7), bridge: true)
        let waited = ActivityRule.step(raw: .waiting, lastPerformingAt: at7s.lastPerformingAt, actedAt: sayAt, lastEndedAt: at7s.lastEndedAt, now: sayAt.addingTimeInterval(10), bridge: true)
        let afterWait = ActivityRule.step(raw: .thinking, lastPerformingAt: waited.lastPerformingAt, actedAt: sayAt, lastEndedAt: waited.lastEndedAt, now: sayAt.addingTimeInterval(12), bridge: true)
        // Assert
        expect.equal([at1s.shown, at7s.shown, waited.shown, afterWait.shown],
                     [.preparing, .preparing, .waiting, .thinking],
                     "1 s after dw say -> preparing, 7 s -> preparing, wait -> waiting, next turn thinking -> thinking")
    }

    // Value: protects=60 s replay at 0.25 s refreshes after a dw say with no tool call shows preparing throughout;
    //   fails_when=the bar says Claude using Mac for even one tick;
    //   no_claim=how long the model itself takes to respond
    report.test("U146", "replayed at 0.25 s refreshes, dw say then 60 s thinking shows preparing throughout") { expect in
        // Arrange
        let t0 = Date(timeIntervalSinceReferenceDate: 200)
        var lastPerforming: Date? = nil
        var lastEnded: Date? = t0.addingTimeInterval(-1)
        var performingTicks = 0
        var preparingTicks = 0
        var firstPreparingAt: Double? = nil
        // Act: 240 refreshes across 60.0 s (0.25 s each)
        for tick in 0..<240 {
            let elapsed = Double(tick) * 0.25
            let now = t0.addingTimeInterval(elapsed)
            let raw = ActivityRule.raw(stopped: false, busy: true, toolRunning: false, toolClass: "other", demonstrating: false, askOpen: false)
            let step = ActivityRule.step(raw: raw, lastPerformingAt: lastPerforming, actedAt: t0, lastEndedAt: lastEnded, now: now, bridge: true)
            lastPerforming = step.lastPerformingAt
            lastEnded = step.lastEndedAt
            if step.shown == .performing { performingTicks += 1 }
            if step.shown == .preparing {
                preparingTicks += 1
                if firstPreparingAt == nil { firstPreparingAt = elapsed }
            }
        }
        // Assert
        expect.equal(performingTicks, 0, "a narration alone never takes the Mac")
        expect.equal(preparingTicks, 240, "preparing ticks")
        expect.near(firstPreparingAt ?? -1, 0, within: 0.01, "moment preparing starts")
    }

    // Value: protects=short 1 s tool calls alternating with 1 s thinking for 20 s never flicker the badge;
    //   fails_when=ActivityRule.settle switches before 2 s unbroken duration;
    //   no_claim=real macOS display refresh
    report.test("U147", "ActivityRule.settle keeps one badge across 20 s of alternating 1 s tool calls and 1 s thinking") { expect in
        // Arrange
        let t0 = Date(timeIntervalSinceReferenceDate: 300)
        var shown: Activity? = nil
        var differsSince: Date? = nil
        var seen: Set<Activity> = []
        // Act: 80 ticks (20 s at 0.25 s): even seconds thinking, odd seconds other
        for tick in 0..<80 {
            let elapsed = Double(tick) * 0.25
            let raw: Activity = Int(elapsed) % 2 == 0 ? .thinking : .other
            let res = ActivityRule.settle(raw: raw, shown: shown, differsSince: differsSince, now: t0.addingTimeInterval(elapsed))
            shown = res.shown
            differsSince = res.differsSince
            seen.insert(res.shown)
        }
        // Assert
        expect.equal(Array(seen), [.thinking], "badge stays thinking across all 20 s of 1 s bursts")
    }

    // Value: protects=a 3 s tool call switches from thinking to other at 2 s after start, and back to thinking 2 s after ending;
    //   fails_when=the switch occurs early, never occurs, or fails to return 2 s after ending;
    //   no_claim=none beyond protects
    report.test("U148", "ActivityRule.settle switches to other 2 s into a 3 s tool call and back to thinking 2 s after it ends") { expect in
        // Arrange
        let t0 = Date(timeIntervalSinceReferenceDate: 400)
        var shown: Activity? = .thinking
        var differsSince: Date? = nil
        var switchedToOtherAt: Double? = nil
        var switchedBackAt: Double? = nil
        // Act: tool runs from 0.0 s to 3.0 s (raw = .other for ticks 0..<12, then .thinking for ticks 12..<28)
        for tick in 0..<28 {
            let elapsed = Double(tick) * 0.25
            let raw: Activity = elapsed < 3.0 ? .other : .thinking
            let res = ActivityRule.settle(raw: raw, shown: shown, differsSince: differsSince, now: t0.addingTimeInterval(elapsed))
            shown = res.shown
            differsSince = res.differsSince
            if res.shown == .other && switchedToOtherAt == nil { switchedToOtherAt = elapsed }
            if switchedToOtherAt != nil && res.shown == .thinking && switchedBackAt == nil { switchedBackAt = elapsed }
        }
        // Assert
        expect.near(switchedToOtherAt ?? -1, 2.0, within: 0.25, "moment badge switches to other")
        expect.near(switchedBackAt ?? -1, 5.0, within: 0.25, "moment badge returns to thinking (2 s after 3 s end)")
    }

    // Value: protects=stopped, waiting, performing, skill and preparing transitions bypass the 2 s settle delay;
    //   fails_when=urgent or distinct state changes are delayed by settle;
    //   no_claim=none beyond protects
    report.test("U149", "ActivityRule.settle applies stopped, waiting, performing, skill and preparing immediately") { expect in
        // Arrange
        let now = Date(timeIntervalSinceReferenceDate: 500)
        let targets: [Activity] = [.stopped, .waiting, .performing, .skill, .preparing]
        // Act
        let fromThinking = targets.map { ActivityRule.settle(raw: $0, shown: .thinking, differsSince: nil, now: now).shown }
        let fromOther = targets.map { ActivityRule.settle(raw: $0, shown: .other, differsSince: nil, now: now).shown }
        let fromWaitingToThinking = ActivityRule.settle(raw: .thinking, shown: .waiting, differsSince: nil, now: now).shown
        // Assert
        expect.equal(fromThinking, targets, "immediate transitions from thinking")
        expect.equal(fromOther, targets, "immediate transitions from other")
        expect.equal(fromWaitingToThinking, .thinking, "immediate transition from waiting to thinking")
    }

    // Value: protects=a narrow bar showing preparing falls back to 考え中 when no tool runs and その他作業中 when a tool runs (or older Bridge);
    //   fails_when=preparing always shows その他作業中 on a narrow bar regardless of toolRunning;
    //   no_claim=actual AppKit label width layout (verified in hud-acting-check)
    report.test("U150", "ActivityRule.badgeActivity maps preparing to thinking when no tool runs and other when a tool runs") { expect in
        // Arrange & Act
        let prepThinking = ActivityRule.badgeActivity(for: .preparing, toolRunning: false)
        let prepRunning = ActivityRule.badgeActivity(for: .preparing, toolRunning: true)
        let prepLegacy = ActivityRule.badgeActivity(for: .preparing, toolRunning: nil)
        let plainThinking = ActivityRule.badgeActivity(for: .thinking, toolRunning: false)
        let plainSkill = ActivityRule.badgeActivity(for: .skill, toolRunning: true)
        // Assert
        expect.equal([prepThinking, prepRunning, prepLegacy, plainThinking, plainSkill],
                     [.thinking, .other, .other, .thinking, .skill],
                     "narrow-bar badge mapping for preparing (no tool, tool running, legacy) and non-preparing states")
    }

    // Value: protects=thinking after performing shows preparing even with an old action timestamp
    //   fails_when=an old action revives a demonstration or the Status bar drops preparation
    //   no_claim=when dw front ends or gives back the Mac
    report.test("U151", "thinking after performing shows preparing at the next refresh and six seconds later") { expect in
        // Arrange: the last action began at t=0
        let startedAt = Date(timeIntervalSinceReferenceDate: 600)
        let prevWait = startedAt.addingTimeInterval(-10)
        // Act: still performing at t=8, then ends at t=8.25 (.thinking), and still thinking at t=14.25
        let at8s = ActivityRule.step(raw: .performing, lastPerformingAt: startedAt, actedAt: startedAt, lastEndedAt: prevWait, now: startedAt.addingTimeInterval(8), bridge: true)
        let rightAfter = ActivityRule.step(raw: .thinking, lastPerformingAt: at8s.lastPerformingAt, actedAt: startedAt, lastEndedAt: at8s.lastEndedAt, now: startedAt.addingTimeInterval(8.25), bridge: true)
        let later = ActivityRule.step(raw: .thinking, lastPerformingAt: rightAfter.lastPerformingAt, actedAt: startedAt, lastEndedAt: rightAfter.lastEndedAt, now: startedAt.addingTimeInterval(14.25), bridge: true)
        // Assert
        expect.equal([at8s.shown, rightAfter.shown, later.shown], [.performing, .preparing, .preparing],
                     "performing at 8 s, preparing 0.25 s after ending and at 14.25 s")
    }
}

/// U170 to U174, U180: HUD stop re-send rules, `turnId` extraction for `control.jsonl`, and Stop Mirror focus mapping.
func stopControlRuleTests(_ report: TestReport) {
    // Value: protects=pressing the Stop button or stop-only shortcut while bridge/stop is off always starts a stop;
    //   fails_when=first stop press is ignored or resumes while bridge/stop is off;
    //   no_claim=writing bridge/stop or control.jsonl on disk (verified in hud-acting-check W70)
    report.test("U170", "pressing Stop button or shortcut while bridge/stop is off always starts a stop") { expect in
        // Arrange
        let states: [(trigger: StopTrigger, busy: Bool?, acked: Bool)] = [
            (.button, true, false), (.button, false, false), (.button, nil, false),
            (.stopOnly, true, false), (.stopOnly, false, false), (.stopOnly, nil, false),
        ]
        // Act
        let actions = states.map { StopControlRule.action(trigger: $0.trigger, stopOn: false, modBusy: $0.busy, stopAcknowledged: $0.acked) }
        // Assert
        expect.equal(actions, [.stop, .stop, .stop, .stop, .stop, .stop],
                     "button and shortcut while stop is off across busy, idle and no-bridge states")
    }

    // Value: protects=pressing Stop button or shortcut while bridge/stop is on, the turn still runs, and nothing acknowledged the first stop re-sends stop instead of resuming or ignoring;
    //   fails_when=Stop button toggles to resume or Stop shortcut ignores an unacknowledged stop while the turn still runs;
    //   no_claim=bridge ack file polling in Pending.swift (U141 and W70/W71 cover that)
    report.test("U171", "pressing Stop button or shortcut while stop is on, turn still runs, and unacknowledged re-sends stop") { expect in
        // Arrange
        let stopOn = true, modBusy: Bool? = true, stopAcknowledged = false
        // Act
        let buttonAction = StopControlRule.action(trigger: .button, stopOn: stopOn, modBusy: modBusy, stopAcknowledged: stopAcknowledged)
        let shortcutAction = StopControlRule.action(trigger: .stopOnly, stopOn: stopOn, modBusy: modBusy, stopAcknowledged: stopAcknowledged)
        // Assert
        expect.equal(buttonAction, .resendStop, "Stop button re-sends stop when busy and unacknowledged")
        expect.equal(shortcutAction, .resendStop, "Stop shortcut re-sends stop when busy and unacknowledged")
    }

    // Value: protects=once the turn is idle, no bridge is connected, or the first stop was acknowledged, the button still resumes and stop-only shortcuts stay stop-only (ignore);
    //   fails_when=解除 button stays stuck re-sending after ack/idle or shortcut clears a stop by accident;
    //   no_claim=none beyond protects
    report.test("U172", "once the turn is idle, unbridged, or the stop was acknowledged, the button resumes and shortcuts ignore") { expect in
        // Arrange
        let cases: [(busy: Bool?, acked: Bool)] = [(false, false), (false, true), (nil, false), (true, true)]
        // Act
        let buttonActions = cases.map { StopControlRule.action(trigger: .button, stopOn: true, modBusy: $0.busy, stopAcknowledged: $0.acked) }
        let shortcutActions = cases.map { StopControlRule.action(trigger: .stopOnly, stopOn: true, modBusy: $0.busy, stopAcknowledged: $0.acked) }
        // Assert
        expect.equal(buttonActions, [.resume, .resume, .resume, .resume],
                     "button resumes when idle (unacked/acked), no bridge, or already acknowledged")
        expect.equal(shortcutActions, [.ignore, .ignore, .ignore, .ignore],
                     "stop-only shortcut ignores when idle (unacked/acked), no bridge, or already acknowledged")
    }

    // Value: protects=StopControlRule.turnId reads turnId from busy bridge/state.json and returns nil when idle, missing, blank, or invalid JSON;
    //   fails_when=stale turnId leaks from idle state.json or valid busy turnId is dropped;
    //   no_claim=file read timing in HUD.syncModState
    report.test("U173", "StopControlRule.turnId extracts turnId from busy state.json and returns nil when idle, absent, blank, or invalid") { expect in
        // Arrange
        let busyData = "{\"busy\":true,\"turnId\":\"turn-42\"}".data(using: .utf8)
        let idleData = "{\"busy\":false,\"turnId\":\"turn-old\"}".data(using: .utf8)
        let missingData = "{\"busy\":true}".data(using: .utf8)
        let blankData = "{\"busy\":true,\"turnId\":\"   \"}".data(using: .utf8)
        let corruptData = "not-json".data(using: .utf8)
        // Act
        let results = [busyData, idleData, missingData, blankData, corruptData, nil].map { StopControlRule.turnId(from: $0) }
        // Assert
        expect.equal(results, ["turn-42", nil, nil, nil, nil, nil],
                     "turnId from busy, idle, missing-turnId, blank-turnId, corrupt, and nil state.json")
    }

    // Value: protects=StopControlRule.stopRecord includes turnId when non-empty and omits it when nil or blank;
    //   fails_when=control.jsonl stop record drops turnId or emits an empty turnId key;
    //   no_claim=JSONSerialization formatting in appendLine
    report.test("U174", "StopControlRule.stopRecord includes non-empty turnId and omits it when nil or blank") { expect in
        // Arrange & Act
        let withId = StopControlRule.stopRecord(turnId: "turn-99")
        let withoutId = StopControlRule.stopRecord(turnId: nil)
        let withBlank = StopControlRule.stopRecord(turnId: "  \n")
        // Assert
        expect.equal(withId, ["cmd": "stop", "turnId": "turn-99"], "stop record with active turnId")
        expect.equal(withoutId, ["cmd": "stop"], "stop record without turnId")
        expect.equal(withBlank, ["cmd": "stop"], "stop record with blank turnId omits turnId")
    }

    // Value: protects=issues #7 and #28: .stop and .resendStop apply MirrorFocusRule open/focus (open alone when concealed),
    //   .resume neither opens nor focuses, and .ignore returns nil (no Mirror action);
    //   fails_when=.resendStop is misclassified as resume because bridge/stop is already on, or .ignore touches the Mirror;
    //   no_claim=AppKit window ordering (covered by W60 to W63 and W70 to W71 in hud-acting-check)
    report.test("U180", "MirrorFocusRule.stopPlan(for:) maps stop and resendStop to open/focus, resume to neither, and ignore to nil") { expect in
        // Arrange & Act
        let stopClear = MirrorFocusRule.stopPlan(for: .stop, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        let resendClear = MirrorFocusRule.stopPlan(for: .resendStop, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        let resendHidden = MirrorFocusRule.stopPlan(for: .resendStop, hudHidden: true, mirrorSuspended: false, claudeInFront: false)
        let resumeClear = MirrorFocusRule.stopPlan(for: .resume, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        let ignoreClear = MirrorFocusRule.stopPlan(for: .ignore, hudHidden: false, mirrorSuspended: false, claudeInFront: false)
        // Assert
        expect.equal(stopClear, StopMirrorPlan(openMirror: true, focusInput: true),
                     "stop plan for .stop while unconcealed")
        expect.equal(resendClear, StopMirrorPlan(openMirror: true, focusInput: true),
                     "stop plan for .resendStop while unconcealed")
        expect.equal(resendHidden, StopMirrorPlan(openMirror: true, focusInput: false),
                     "stop plan for .resendStop while concealed")
        expect.equal(resumeClear, StopMirrorPlan(openMirror: false, focusInput: false),
                     "stop plan for .resume neither opens nor focuses")
        expect.equal(ignoreClear, nil, "stop plan for .ignore performs no Mirror action")
    }
}

/// U232 to U239: follow-ups for settings clamping, hidden-HUD silence/clock reset, turn-boundary hold
/// drop, compact ownership mark, multi-display notches, and notch-safe trailing control layout.
func actingFollowupTests(_ report: TestReport) {
    // Value: protects=hand-edited settings.json values (including 9.2e18, NaN, Infinity) are clamped to slider
    //   bounds on load and formatted without ever trapping Int(_:);
    //   fails_when=clampSlider lets out-of-range numbers through or safeInt/formatters trap on 9.2e18;
    //   no_claim=SettingsStore disk I/O (covered by W27)
    report.test("U232", "SettingsValueRule clamps out-of-range slider values and never traps on 9.2e18, Infinity or NaN") { expect in
        // Arrange: 9.2e18 overflows Int after *100 in formatPercent; 1e19 / -1e19 exceed Int.max / Int.min directly
        let huge = 9.2e18
        let pastIntMax = 1e19
        let pastIntMin = -1e19
        // Act
        let clampedHuge = SettingsValueRule.clampSlider(huge, min: 0.5, max: 8, defaultValue: 2)
        let clampedLow = SettingsValueRule.clampSlider(0.1, min: 0.5, max: 8, defaultValue: 2)
        let clampedNaN = SettingsValueRule.clampSlider(.nan, min: 0.5, max: 8, defaultValue: 2)
        let clampedInf = SettingsValueRule.clampSlider(.infinity, min: 0.5, max: 8, defaultValue: 2)
        let clampedNormal = SettingsValueRule.clampSlider(3.5, min: 0.5, max: 8, defaultValue: 2)
        let intPastMax = SettingsValueRule.safeInt(pastIntMax)
        let intPastMin = SettingsValueRule.safeInt(pastIntMin)
        let intNaN = SettingsValueRule.safeInt(.nan)
        let intNormal = SettingsValueRule.safeInt(42.0)
        let pctHuge = SettingsValueRule.formatPercent(huge)
        let pctNormal = SettingsValueRule.formatPercent(0.95)
        let pctNaN = SettingsValueRule.formatPercent(.nan)
        let sliderHuge = SettingsValueRule.formatSliderValue(pastIntMax, unit: "pt")
        let sliderHalf = SettingsValueRule.formatSliderValue(1.5, unit: "pt")
        let sliderWhole = SettingsValueRule.formatSliderValue(2.0, unit: "pt")
        let jsonHuge = SettingsValueRule.formatJSONNumber(pastIntMax)
        let jsonNaN = SettingsValueRule.formatJSONNumber(.nan)
        let jsonHalf = SettingsValueRule.formatJSONNumber(1.5)
        let jsonWhole = SettingsValueRule.formatJSONNumber(8.0)
        // Assert
        expect.near(clampedHuge, 8, within: 1e-9, "9.2e18 clamped to border max 8")
        expect.near(clampedLow, 0.5, within: 1e-9, "0.1 clamped to border min 0.5")
        expect.near(clampedNaN, 2, within: 1e-9, "NaN falls back to default 2")
        expect.near(clampedInf, 2, within: 1e-9, "Infinity falls back to default 2")
        expect.near(clampedNormal, 3.5, within: 1e-9, "in-range 3.5 preserved")
        expect.isTrue(intPastMax == nil && intPastMin == nil && intNaN == nil,
                      found: "safeInt pastMax=\(String(describing: intPastMax)), pastMin=\(String(describing: intPastMin)), nan=\(String(describing: intNaN))",
                      expected: "all nil without trapping")
        expect.equal(intNormal ?? -1, 42, "safeInt on 42.0")
        expect.isTrue(pctHuge.hasSuffix("%"), found: "formatPercent(9.2e18)=\(pctHuge)", expected: "formatted string ending in %")
        expect.equal(pctNormal, "95%", "formatPercent(0.95)")
        expect.equal(pctNaN, "0%", "formatPercent(NaN)")
        expect.isTrue(sliderHuge.hasSuffix(" pt"), found: "formatSliderValue(1e19)=\(sliderHuge)", expected: "formatted string ending in pt")
        expect.equal(sliderHalf, "1.5 pt", "formatSliderValue(1.5, pt)")
        expect.equal(sliderWhole, "2 pt", "formatSliderValue(2.0, pt)")
        expect.isTrue(jsonHuge != nil && !(jsonHuge ?? "").isEmpty, found: "formatJSONNumber(1e19)=\(String(describing: jsonHuge))", expected: "non-empty number string")
        expect.isTrue(jsonNaN == nil, found: "formatJSONNumber(NaN)=\(String(describing: jsonNaN))", expected: "nil")
        expect.equal(jsonHalf ?? "", "1.5", "formatJSONNumber(1.5)")
        expect.equal(jsonWhole ?? "", "8", "formatJSONNumber(8.0)")
    }

    // Value: protects=hiding the HUD suppresses VoiceOver handoff announcements, give-back queuing, and
    //   hides the acting/preparing plates so re-showing restarts their animation clock;
    //   fails_when=hudHidden is ignored by spokenLine, isGiveBack, showsLabel or showsPreparingLabel;
    //   no_claim=real VoiceOver output
    report.test("U233", "while the HUD is hidden, VoiceOver stays silent and both plates report hidden so re-show restarts the clock") { expect in
        // Arrange & Act
        let spokenTake = ActingRule.spokenLine(before: false, after: true, modeLine: nil, hudHidden: true)
        let spokenGiveBack = ActingRule.spokenLine(before: true, after: false, modeLine: nil, hudHidden: true)
        let spokenMode = ActingRule.spokenLine(before: false, after: false, modeLine: "入力中", hudHidden: true)
        let giveBackHidden = ActingRule.isGiveBack(before: true, after: false, modeLine: nil, hudHidden: true)
        let giveBackVisible = ActingRule.isGiveBack(before: true, after: false, modeLine: nil, hudHidden: false)
        let giveBackWithMode = ActingRule.isGiveBack(before: true, after: false, modeLine: "停止", hudHidden: false)
        let labelHidden = ActingRule.showsLabel(performing: true, typing: false, fits: true, underNotch: false, hudHidden: true)
        let prepHidden = ActingRule.showsPreparingLabel(preparing: true, fits: true, underNotch: false, hudHidden: true)
        // Assert
        expect.isTrue(spokenTake == nil && spokenGiveBack == nil && spokenMode == nil,
                      found: "spoken while hidden: \(String(describing: [spokenTake, spokenGiveBack, spokenMode]))",
                      expected: "all nil")
        expect.equal([giveBackHidden, giveBackVisible, giveBackWithMode], [false, true, false],
                     "isGiveBack: hidden, visible standalone, visible with modeLine")
        expect.equal([labelHidden, prepHidden], [false, false], "acting and preparing plates hidden when HUD is hidden")
    }

    // Value: protects=a queued turn starting within one refresh drops the previous turn's preparation
    //   even when no refresh observed .waiting in between;
    //   fails_when=turnChanged carries lastPerformingAt or a previous-turn actedAt into the new turn;
    //   no_claim=state.json parsing (HUD/Mirror)
    report.test("U234", "a queued turn drops the previous turn's preparation and can start its own") { expect in
        // Arrange: previous turn acted at t=0, new turn started at t=1.0, refresh runs at t=1.2
        let oldActed = Date(timeIntervalSinceReferenceDate: 1000)
        let newTurnAt = oldActed.addingTimeInterval(1.0)
        let now = oldActed.addingTimeInterval(1.2)
        // Act: new turn is .other or .thinking with old actedAt -> cannot keep preparing;
        //      new turn with a fresh action at t=1.1 -> shows preparing
        let newOther = ActivityRule.step(raw: .other, lastPerformingAt: oldActed, actedAt: oldActed, lastEndedAt: nil,
                                         now: now, bridge: true, turnChanged: true, turnStartedAt: newTurnAt)
        let newThinking = ActivityRule.step(raw: .thinking, lastPerformingAt: oldActed, actedAt: oldActed, lastEndedAt: nil,
                                            now: now, bridge: true, turnChanged: true, turnStartedAt: newTurnAt)
        let freshActed = ActivityRule.step(raw: .thinking, lastPerformingAt: oldActed, actedAt: newTurnAt.addingTimeInterval(0.1),
                                           lastEndedAt: nil, now: now, bridge: true, turnChanged: true, turnStartedAt: newTurnAt)
        // Assert
        expect.equal(newOther.shown, .other, "new turn .other drops previous turn's hold")
        expect.equal(newOther.lastPerformingAt, nil, "new turn clears prior lastPerformingAt")
        expect.equal(newThinking.shown, .thinking, "new turn .thinking drops previous turn's hold")
        expect.equal(freshActed.shown, .preparing, "new turn with action at >= turnStartedAt shows preparing")
    }

    // Value: protects=the compact ownership mark shows beside the stop button iff the agent has the Mac,
    //   the full plate is hidden, the mark itself is clear of the notch, and the HUD is visible;
    //   fails_when=the Compact acting mark shows alongside the full plate, while typing, under the notch, or while hidden;
    //   no_claim=actual pixel drawing (U240 checks that)
    report.test("U235", "the compact ownership mark shows only while acting when the full plate cannot show") { expect in
        // Arrange & Act
        let narrowActing = ActingRule.showsCompactMark(performing: true, typing: false, labelShown: false, markUnderNotch: false, hudHidden: false)
        let withFullPlate = ActingRule.showsCompactMark(performing: true, typing: false, labelShown: true, markUnderNotch: false, hudHidden: false)
        let whileTyping = ActingRule.showsCompactMark(performing: true, typing: true, labelShown: false, markUnderNotch: false, hudHidden: false)
        let underNotch = ActingRule.showsCompactMark(performing: true, typing: false, labelShown: false, markUnderNotch: true, hudHidden: false)
        let whileHidden = ActingRule.showsCompactMark(performing: true, typing: false, labelShown: false, markUnderNotch: false, hudHidden: true)
        let atRest = ActingRule.showsCompactMark(performing: false, typing: false, labelShown: false, markUnderNotch: false, hudHidden: false)
        // Assert
        expect.equal([narrowActing, withFullPlate, whileTyping, underNotch, whileHidden, atRest],
                     [true, false, false, false, false, false],
                     "Compact acting mark: narrow acting, full plate shown, typing, under notch, hidden, at rest")
    }

    // Value: protects=a bar straddling two displays detects the notch on a secondary display too;
    //   fails_when=only one display's notch is checked;
    //   no_claim=NSScreen.screens enumeration on multi-display hardware
    report.test("U236", "ActingRule.underAnyNotch detects a notch on a second display when a bar spans two screens") { expect in
        // Arrange: left display notch at x=771..956, right display notch at x=2500..2685
        let notches = [
            CGRect(x: 771.5, y: 1085, width: 185, height: 32),
            CGRect(x: 2500, y: 1085, width: 185, height: 32),
        ]
        // Act
        let hitsSecond = ActingRule.underAnyNotch(rect: CGRect(x: 2450, y: 1081, width: 145, height: 36), notches: notches)
        let clearsBoth = ActingRule.underAnyNotch(rect: CGRect(x: 1500, y: 1081, width: 145, height: 36), notches: notches)
        // Assert
        expect.equal([hitsSecond, clearsBoth], [true, false], "hits second display notch, clears both notches")
    }

    // Value: protects=Devin Review's 1000 pt bar at x=270..1270 switches to the compact slot so Explainer, Mirror
    //   and Settings move clear of the notch instead of hiding behind the camera housing;
    //   fails_when=TrailingSlot.plan keeps the 241 pt full slot and puts the three icon buttons at x=860..986 under the notch;
    //   no_claim=live AppKit constraint layout on a notched MacBook
    report.test("U237", "TrailingSlot.plan switches a 1000 pt bar centred over the notch to the compact slot so icon buttons clear the notch") { expect in
        // Arrange: notch [771.5, 956.5] (widened [761.5, 966.5]); 1000 pt bar [270, 1270] at notch height
        let bar = CGRect(x: 270, y: 1081, width: 1000, height: 36)
        let notches = [CGRect(x: 771.5, y: 1085, width: 185, height: 32)]
        // Act
        let plan = TrailingSlot.plan(barFrame: bar, plateWidth: 145, hasDialogButton: false, notches: notches)
        // Assert: compact slot moves icon buttons from [860, 986] to [969, 1095], clear of 966.5
        expect.equal(plan, TrailingSlot.NotchControlPlan(useFullSlot: false, slotTrailingInset: 0, controlsExtraGap: 0),
                     "compact slot clears icon buttons from the notch with no extra offsets")
    }

    // Value: protects=issue 353: the buttons about the user's questions stay out from under the notch of this Mac's Default
    //   Layout: 準備中 and Answer take the place of the long words where those would reach under it;
    //   fails_when=the Dialog button pushes 質問の Answer を準備中 under the camera housing, the margin beside the notch is left
    //   out, the short words show where the long ones have room, or a bar of 980 pt gets the long ones;
    //   seam=the numbers of the bar and the notch by hand; no_claim=the width of the real words (W499)
    report.test("U693", "the long words of the Answer buttons show on a wide bar unless they would reach under the notch") { expect in
        // Arrange: the notch [771.5, 956.5], widened [761.5, 966.5]; buttons of 320 pt with the long words
        let bar = CGRect(x: 0, y: 1085, width: 1728, height: 32)
        let notches = [CGRect(x: 771.5, y: 1085, width: 185, height: 32)]
        func long(_ bar: CGRect, to trailing: Double, notches: [CGRect]) -> Bool {
            AnswerWordsRule.areLong(bar: bar, trailing: trailing, width: 320, notches: notches)
        }
        // Act: they end beside the Explainer's button, beside the Dialog button, and where they touch the margin
        let besideExplainer = long(bar, to: 1312, notches: notches)
        let besideHand = long(bar, to: 1268, notches: notches)
        let touching = long(bar, to: 1286.5, notches: notches), inMargin = long(bar, to: 1286, notches: notches)
        let below = long(bar.offsetBy(dx: 0, dy: -200), to: 1268, notches: notches), noNotch = long(bar, to: 1268, notches: [])
        let narrow = long(CGRect(x: 0, y: 500, width: 980, height: 32), to: 600, notches: [])
        // Assert
        expect.equal([besideExplainer, besideHand], [true, false], "from 992, clear of the notch, and from 948, under it")
        expect.equal([touching, inMargin], [true, false], "from 966.5 and from 966")
        expect.equal([below, noNotch], [true, true], "a bar below the notch, and a display without one")
        expect.equal(narrow, false, "a bar of 980 pt")
    }

    // Value: protects=issue 358: on every bar of 980 pt or more beside this Mac's notch, wherever it stands on the display, no
    //   Answer button and not ⌄ lies under the camera housing, and one of them with ⌄ leaves the sentence its place;
    //   fails_when=the buttons grow to the left as if there were no notch (on a bar of 1592.8 pt at x 5 with the Dialog button
    //   準備中 begins at 944.8 and ⌄ at 912.8, both under it), or the full slot stays on a bar that begins beside the notch and
    //   leaves them no place;
    //   seam=the numbers of the bar and the notch by hand, TrailingSlot.plan as the bar asks it; no_claim=the real views (W527)
    report.test("U704", "no Answer button lies under the notch on any bar of 980 pt or more, wherever the bar stands") { expect in
        // Arrange: the notch [771.5, 956.5]; ⌄ alone, with Answer, with 準備中, with both, and with both and their numbers
        let notches = [CGRect(x: 771.5, y: 1085, width: 185, height: 32)]
        let shown: [[Double]] = [[26], [65, 26], [55, 26], [65, 55, 26], [76, 67, 26]]
        let parts: [(hand: Bool, voice: Bool, plate: Double)] = [(false, false, 145), (true, false, 145), (true, true, 145), (true, true, 241)]
        var under: [String] = [], overGrip: [String] = []
        for width in stride(from: 980.0, through: 1728, by: 4) {
            for x in stride(from: 0.0, through: 1728 - width, by: 4) {
                let bar = CGRect(x: x, y: 1084, width: width, height: 33)
                for part in parts {
                    for widths in shown {
                        // Act
                        let plan = TrailingSlot.plan(barFrame: bar, plateWidth: part.plate, hasDialogButton: part.hand, hasVoiceButton: part.voice,
                                                     answers: widths, notches: notches)
                        let slot = TrailingSlot.width(plateWidth: part.plate, labelFits: plan.useFullSlot)
                        let icons = 126 + (part.hand ? 44.0 : 0) + (part.voice ? 44.0 : 0)
                        let end = Double(bar.maxX) - 18 - plan.slotTrailingInset
                        let trailing = end - slot - 25 - plan.controlsExtraGap - icons, leading = x + AnswerPlaceRule.sentenceStart
                        var right = trailing
                        for (button, gap) in zip(widths, AnswerPlaceRule.gaps(widths: widths, trailing: trailing, leading: leading, bar: bar, notches: notches)) {
                            right -= gap + button
                            let what = "\(widths) on \(width) pt at \(x), \(part): from \(right)"
                            if ActingRule.underAnyNotch(rect: CGRect(x: right, y: 1084, width: button, height: 33), notches: notches) { under.append(what) }
                            // On six of these bars the 12 pt between the sentence and the buttons shrink, to 6.5 at least
                            if widths.count < 3, right < leading - 6 { overGrip.append(what) }
                        }
                    }
                }
            }
        }
        // Assert
        expect.equal(Array(under.prefix(5)), [], "\(under.count) under the notch")
        expect.equal(Array(overGrip.prefix(5)), [], "\(overGrip.count) over the grip or the sentence's symbol")
    }

    // Value: protects=issue 358: a button that is clear of the notch stays where it was: in Default Layout nothing moves, and of a
    //   row that reaches the notch only what lies under it goes to its other side;
    //   fails_when=the whole row jumps, a bar below the notch or a display without one moves its buttons, or a button is put
    //   over the grip where there is no room left of the notch;
    //   seam=the numbers by hand; no_claim=the real views (W527)
    report.test("U705", "an Answer button goes to the left of the notch only when it would lie under it and has room there") { expect in
        // Arrange
        let notches = [CGRect(x: 771.5, y: 1085, width: 185, height: 32)]
        let bar = CGRect(x: 5, y: 1084, width: 1592.8, height: 33)
        let widths = [42.0, 55, 26]
        func gaps(to trailing: Double, bar: CGRect = bar, leading: Double = 83, notches: [CGRect]) -> [Double] {
            AnswerPlaceRule.gaps(widths: widths, trailing: trailing, leading: leading, bar: bar, notches: notches)
        }
        func slot(_ answers: [Double], x: Double = 0, width: Double = 1728) -> Bool {
            TrailingSlot.plan(barFrame: CGRect(x: x, y: 1084, width: width, height: 33), plateWidth: 241, hasDialogButton: true, hasVoiceButton: true,
                              answers: answers, notches: notches).useFullSlot
        }
        // Act
        let defaultLayout = gaps(to: 1268, notches: notches)
        let oneRight = gaps(to: 1020, notches: notches), touching = gaps(to: 1107.5, notches: notches), inMargin = gaps(to: 1107, notches: notches)
        let below = gaps(to: 1020, bar: bar.offsetBy(dx: 0, dy: -200), notches: notches), noNotch = gaps(to: 1020, notches: [])
        let noRoom = gaps(to: 1020, bar: CGRect(x: 700, y: 1084, width: 1028, height: 33), leading: 778, notches: notches)
        let fullSlot = [slot([26]), slot(widths), slot([26], x: 648, width: 984), slot(widths, x: 648, width: 984)]
        // Assert
        expect.equal(defaultLayout, [6, 6, 6], "Default Layout with the Dialog button")
        expect.equal(fullSlot, [true, true, true, false], "the full slot in Default Layout without and with questions, and on a bar of 984 pt that begins beside the notch")
        expect.equal(oneRight, [6, 211, 6], "the right one stays, from 972; the next one ends at 761, and ⌄ beside it")
        expect.equal([touching, inMargin], [[6, 6, 6], [6, 6, 237]], "⌄ from 966.5, and from 966")
        expect.equal([below, noNotch], [[6, 6, 6], [6, 6, 6]], "a bar below the notch, and a display without one")
        expect.equal(noRoom, [6, 6, 6], "a bar that begins beside the notch")
    }

    // Value: protects=when the stop button or compact icon buttons still intersect the notch, TrailingSlot.plan
    //   shifts them left of the notch with exact slotTrailingInset or controlsExtraGap;
    //   fails_when=stop or icon buttons remain behind the camera housing;
    //   no_claim=live AppKit constraint layout
    report.test("U238", "TrailingSlot.plan shifts the stop button or compact icon buttons left when they intersect a notch") { expect in
        // Arrange
        let notches = [CGRect(x: 771.5, y: 1085, width: 185, height: 32)]
        let stopUnderNotchBar = CGRect(x: 0, y: 1081, width: 900, height: 36)
        let iconsUnderNotchBar = CGRect(x: 200, y: 1081, width: 920, height: 36)
        // Act
        let stopPlan = TrailingSlot.plan(barFrame: stopUnderNotchBar, plateWidth: 145, hasDialogButton: false, notches: notches)
        let iconsPlan = TrailingSlot.plan(barFrame: iconsUnderNotchBar, plateWidth: 145, hasDialogButton: false, notches: notches)
        // Assert: stop [794, 882] needs inset 882 - 761.5 = 120.5; icons [819, 945] need gap 945 - 761.5 = 183.5
        expect.equal(stopPlan.useFullSlot, false, "stop-under-notch uses compact slot")
        expect.near(stopPlan.slotTrailingInset, 120.5, within: 1e-9, "trailing inset moving stop button left of notch")
        expect.near(stopPlan.controlsExtraGap, 0, within: 1e-9, "no extra divider gap needed when slot shifted")
        expect.equal(iconsPlan.useFullSlot, false, "icons-under-notch uses compact slot")
        expect.near(iconsPlan.slotTrailingInset, 0, within: 1e-9, "stop button already clears notch")
        expect.near(iconsPlan.controlsExtraGap, 183.5, within: 1e-9, "extra divider gap moving icon buttons left of notch")
    }

    // Value: protects=when the full slot leaves both status spans beside the notch <= 24 pt while the compact slot
    //   opens a readable span, TrailingSlot.plan switches to compact; a bar clear of the notch stays unchanged;
    //   fails_when=status text vanishes completely under the notch or a bar below the notch shrinks unnecessarily;
    //   no_claim=AppKit text drawing
    report.test("U239", "TrailingSlot.plan yields the full slot to open a readable status span beside a notch, and leaves clear bars unchanged") { expect in
        // Arrange: notch [771.5, 956.5] (widened [761.5, 966.5])
        // Bar [715, 1450] with ask button: statusMinX=753 (leftSpan=8.5 <= 24), full statusMaxX=984 (rightSpan=17.5 <= 24),
        // compact statusMaxX=1093 (rightSpan=126.5 > 24), while fullIcons [996, 1166] itself clears the notch
        let notches = [CGRect(x: 771.5, y: 1085, width: 185, height: 32)]
        let swallowedStatusBar = CGRect(x: 715, y: 1081, width: 735, height: 36)
        let belowNotchBar = CGRect(x: 270, y: 1000, width: 1000, height: 36)
        // Act
        let swallowedPlan = TrailingSlot.plan(barFrame: swallowedStatusBar, plateWidth: 145, hasDialogButton: true, notches: notches)
        let clearPlan = TrailingSlot.plan(barFrame: belowNotchBar, plateWidth: 145, hasDialogButton: false, notches: notches)
        // Assert
        expect.equal(swallowedPlan, TrailingSlot.NotchControlPlan(useFullSlot: false, slotTrailingInset: 0, controlsExtraGap: 0),
                     "yields full slot so status line gets a 126.5 pt readable span")
        expect.equal(clearPlan, TrailingSlot.NotchControlPlan(useFullSlot: true, slotTrailingInset: 0, controlsExtraGap: 0),
                     "bar below the notch keeps full slot with zero offsets")
    }
}

/// U324: the span of the status line a display notch hides (`ActingRule.notchHole`).
func notchHoleTests(_ report: TestReport) {
    // Value: protects=issue 84, the status line under the MacBook's notch: with the bar at the top of the screen the
    //   status line leaves the notch's span and 10 pt on either side empty and goes on after it, on the display whose
    //   notch the text crosses, and leaves no hole on a bar clear of every notch;
    //   fails_when=the hole loses its margin or its place (the text runs under the camera again), a notch the text does
    //   not cross makes a hole, or a bar beside a second display's notch gets none;
    //   why_new=W17 checks the hole only on a display with a notch, which the VM and CI have none of;
    //   seam=rectangles as numbers, as HUD.notchHole hands them over;
    //   no_claim=how SentenceLabel draws around the hole, and AppKit's notch areas (auxiliaryTopLeftArea)
    report.test("U324", "the status line leaves a display notch's span and 10 pt on either side empty, and no span on a bar clear of the notch") { expect in
        // Arrange: a notch 200 pt wide at the top of a display 1117 pt high, and a status line in the bar's row
        let notch = CGRect(x: 812, y: 1085, width: 200, height: 32)
        let text = CGRect(x: 500, y: 1090, width: 700, height: 20)
        let belowTheNotch = CGRect(x: 500, y: 1000, width: 700, height: 20)
        let otherDisplay = CGRect(x: -1200, y: 1085, width: 200, height: 32)
        // Act
        let hole = ActingRule.notchHole(text: text, notches: [notch])
        let none = ActingRule.notchHole(text: belowTheNotch, notches: [notch])
        let secondDisplay = ActingRule.notchHole(text: text, notches: [otherDisplay, notch])
        // Assert: x = 812 - 10 - 500, the text's top 7 pt under the notch's top, 200 + 10 + 10 wide
        expect.equal(hole, CGRect(x: 302, y: -7, width: 220, height: 32), "the hole of a line crossing the notch, in the label's coordinates")
        expect.equal(none, nil, "the hole of a line below the notch")
        expect.equal(secondDisplay, CGRect(x: 302, y: -7, width: 220, height: 32), "the hole when the bar touches a display whose notch the line does not cross")
    }
}

/// U371 and U505: a window hanging from the notch, and the hole it forces (`NotchBandRule`).
func notchBandTests(_ report: TestReport) {
    // Value: protects=issue 125: the status line stays clear of a window another app has drawn across the notch,
    //   measured from that window and not from a fixed width, and a narrow bar behind the window keeps today's hole;
    //   fails_when=no window returns a cover, a window behind the bar or beside the notch or as wide as the screen
    //   widens the hole, or a cover that leaves no 160 pt piece replaces the hardware notch;
    //   why_new=notchHole sees hardware rectangles only;
    //   seam=rectangles as numbers, the window measured on this Mac (x 520, 688 by 207 pt, top at the screen's top)
    //   and the notch at x 771.5 to 956.5;
    //   no_claim=the window list CoreGraphics returns, and how the line is drawn (the acting check)
    report.test("U371", "a window in front of the bar that hangs from the notch is the hole, and one that leaves the line no room is not") { expect in
        // Arrange: this Mac's screen and notch, the measured window, and the bar at the back of the list
        let screen = CGRect(x: 0, y: 0, width: 1728, height: 1117)
        let notch = CGRect(x: 771.5, y: 1085, width: 185, height: 32)
        let measured = CGRect(x: 520, y: 910, width: 688, height: 207)
        let bar = NotchBandRule.Window(pid: 1, rect: CGRect(x: 0, y: 1087, width: 1728, height: 30), isBar: true)
        let hudPid: Int32 = 42
        func window(_ rect: CGRect, pid: Int32 = 7) -> NotchBandRule.Window {
            NotchBandRule.Window(pid: pid, rect: rect, isBar: false)
        }
        let wide = CGRect(x: 20, y: 1090, width: 1430, height: 20)
        let narrow = CGRect(x: 600, y: 1090, width: 480, height: 20)
        // Act
        let none = NotchBandRule.cover(notch: notch, screen: screen, windows: [bar], hudPid: hudPid)
        let front = NotchBandRule.cover(notch: notch, screen: screen, windows: [window(measured), bar], hudPid: hudPid)
        let behind = NotchBandRule.cover(notch: notch, screen: screen, windows: [bar, window(measured)], hudPid: hudPid)
        let fullWidth = NotchBandRule.cover(notch: notch, screen: screen, windows: [window(CGRect(x: 0, y: 910, width: 1728, height: 207)), bar], hudPid: hudPid)
        let low = NotchBandRule.cover(notch: notch, screen: screen, windows: [window(CGRect(x: 520, y: 870, width: 688, height: 207)), bar], hudPid: hudPid)
        let beside = NotchBandRule.cover(notch: notch, screen: screen, windows: [window(CGRect(x: 100, y: 910, width: 200, height: 207)), bar], hudPid: hudPid)
        let own = NotchBandRule.cover(notch: notch, screen: screen, windows: [window(measured, pid: hudPid), bar], hudPid: hudPid)
        let two = NotchBandRule.cover(notch: notch, screen: screen, windows: [
            window(CGRect(x: 500, y: 910, width: 400, height: 207)),
            window(CGRect(x: 800, y: 910, width: 500, height: 207)),
            bar,
        ], hudPid: hudPid)
        let wideHole = NotchBandRule.hole(text: wide, cover: front, hardwareNotches: [notch], plainOutsideNotch: true)
        let narrowHole = NotchBandRule.hole(text: narrow, cover: front, hardwareNotches: [notch], plainOutsideNotch: true)
        let hardware = ActingRule.notchHole(text: narrow, notches: [notch])
        // Assert
        expect.equal(none, nil, "no window")
        expect.equal(front, measured, "the measured window in front of the bar")
        expect.equal(behind, nil, "the same window behind the bar")
        expect.equal(fullWidth, nil, "a window as wide as the screen")
        expect.equal(low, nil, "a window whose top is 40 pt below the screen's top")
        expect.equal(beside, nil, "a window beside the notch")
        expect.equal(own, nil, "a window of the HUD's own pid")
        expect.equal(two, CGRect(x: 500, y: 910, width: 800, height: 207), "two windows and the notch")
        expect.equal(wide.minX + (wideHole?.minX ?? 0), 510, "the wide line's hole starts 10 pt before the window")
        expect.equal(wide.minX + (wideHole?.maxX ?? 0), 1218, "the wide line's hole ends 10 pt after the window")
        expect.equal(narrowHole, hardware, "a narrow line behind the window keeps the hardware notch")
    }

    // Value: protects=issue 227: under the menu bar, clear of the notch, the sentence uses the whole width of the label
    //   although another app's window reaches down over it, and the setting off gives issue 125's gap back;
    //   fails_when=that window still cuts the sentence with the setting on, the setting off leaves text under the
    //   window, or the setting changes a bar that crosses the notch or a display without one;
    //   why_new=U371 has the bar in the notch's row alone;
    //   seam=rectangles as numbers, measured on this Mac on 2026-12-22 and turned to AppKit's bottom-left origin;
    //   no_claim=the switch in the settings card and the drawn sentence (W301);
    //   detail=with the bar under the menu bar, clear of the notch, that window makes no hole while
    //   `bar.plainOutsideNotch` is on and its hole while it is off
    report.test("U505", "a sentence clear of the notch has no gap, one with the setting off keeps the window's gap, and one that crosses the notch keeps it either way") { expect in
        // Arrange: the notch, the window at 520 to 1208, and the label of a bar at 0 to 1482, 33 to 66 pt from the top
        let screen = CGRect(x: 0, y: 0, width: 1728, height: 1117)
        let notch = CGRect(x: 771.5, y: 1085, width: 185, height: 32)
        let windows = [
            NotchBandRule.Window(pid: 7, rect: CGRect(x: 520, y: 910, width: 688, height: 207), isBar: false),
            NotchBandRule.Window(pid: 42, rect: CGRect(x: 0, y: 1051, width: 1482, height: 33), isBar: true),
        ]
        let underMenuBar = CGRect(x: 38, y: 1051, width: 1022, height: 33)
        let besideNotch = CGRect(x: 38, y: 1084, width: 1022, height: 33)
        /// The gap from its left to its right end, in screen points; nil for a sentence without one.
        func gap(_ text: CGRect, notch: CGRect?, plain: Bool) -> [CGFloat]? {
            NotchBandRule.hole(text: text, cover: NotchBandRule.cover(notch: notch, screen: screen, windows: windows, hudPid: 42),
                               hardwareNotches: notch.map { [$0] } ?? [], plainOutsideNotch: plain)
                .map { [text.minX + $0.minX, text.minX + $0.maxX] }
        }
        // Act and assert
        expect.equal(gap(underMenuBar, notch: notch, plain: true), nil, "under the menu bar, setting on")
        expect.equal(gap(underMenuBar, notch: notch, plain: false), [510, 1218], "under the menu bar, setting off")
        expect.equal(gap(besideNotch, notch: notch, plain: true), [510, 1218], "across the notch, setting on")
        expect.equal(gap(besideNotch, notch: notch, plain: false), [510, 1218], "across the notch, setting off")
        expect.equal(gap(underMenuBar, notch: nil, plain: true), nil, "a display without a notch, setting on")
        expect.equal(gap(underMenuBar, notch: nil, plain: false), nil, "a display without a notch, setting off")
    }
}
