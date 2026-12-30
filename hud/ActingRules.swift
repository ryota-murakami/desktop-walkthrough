// Rules of the acting UI as plain functions: which state the bar shows, how the acting label's light
// and dots run, when the screen border and the labels show, what VoiceOver hears, and how wide the
// end of the bar is.
// Foundation only: scripts/hud-unit compiles this file without the rest of the HUD (hud-tests/unit).
import Foundation

/// The Status bar passes measured widths here when it lays out a sentence around the notch.
enum StatusLineLayoutRule {
    /// Keep the same half-point tolerance when choosing the row count and drawing the age mark.
    static func fitsAgeMark(width: CGFloat, remaining: CGFloat) -> Bool {
        remaining + 0.5 >= width
    }

    /// The last span reserves the age mark only if the sentence still has room.
    static func sentenceWidth(span: CGFloat, last: Bool, mark: CGFloat) -> CGFloat {
        last && mark > 0 && mark < span ? span - mark : span
    }

    /// Draw a continuation across a wide gap only when some of the sentence needs another span.
    static func showsContinuation(gap: CGFloat, first: Bool, hasNextSpan: Bool, textRemains: Bool) -> Bool {
        gap > 300 && first && hasNextSpan && textRemains
    }
}

/// How loud a sound of the HUD is.
///
/// Why it exists: a check that shows the real HUD plays its sounds too, on this Mac or in a VM beside whoever works or
/// sleeps there (issue 264). scripts/gui-lock, which every such check goes through, sets DW_HUD_MUTE=1; the user's own
/// HUD never has it. Read by {@link SoundPlayer}, the Dialog and its notification.
enum SoundRule {
    /// @param environment - The HUD's own environment.
    static func isMuted(_ environment: [String: String]) -> Bool { environment["DW_HUD_MUTE"] == "1" }

    /// The amplitude of a player: the slider is how loud a sound feels, and a player takes an amplitude.
    static func amplitude(slider: Float, gain: Float, muted: Bool) -> Float { muted ? 0 : slider * slider * gain }
}

/// The HUD names Claude on the Status bar and Claude Code in the Mirror and delivery notices.
enum AgentIdentity {
    static let label = "Claude"
    static let app = "Claude Code"
}

/// The HUD checks the Bridge's inbox ack and list of failed deliveries when refreshing a pending input.
enum BridgeAckRule {
    /// Only an inbox ack newer than the press can show that the Bridge took the message.
    ///
    /// @param lineEnd - The offset just after the message. An earlier ack cannot cover it.
    ///   For older acks without an offset, the kind and time decide.
    static func matches(ackData: Data?, ackMtime: Date?, since: Date, through lineEnd: Int? = nil) -> Bool {
        guard let ackMtime, ackMtime > since else { return false }
        guard let ackData,
              let obj = try? JSONSerialization.jsonObject(with: ackData) as? [String: Any],
              obj["kind"] as? String == "inbox" else { return false }
        if let lineEnd, let readThrough = obj["offset"] as? Int { return readThrough >= lineEnd }
        return true
    }

    /// A message the Bridge gave up: what `bridge/inbox-failed.json` says of it.
    struct FailedDelivery: Equatable {
        /// The message as the Bridge read it from the inbox.
        let text: String
        /// True for a press on a Dialog: its words are the Dialog's, not text the user typed.
        let isDialog: Bool
        /// Where the message's line ends in the inbox.
        let lineEnd: Int
        /// When the Bridge gave it up.
        let at: Date
    }

    /// What `bridge/inbox-failed.json` says of a message the Bridge could not hand to the session (issue 126).
    ///
    /// Why it exists: the Bridge tries a message five times and then goes on to the next. Its only trace was a
    /// row in the feed, and the feed's new row was taken for "the session took it": the bar said the message
    /// had arrived, and the user waited for an answer to a message nobody got. Called by
    /// {@link HUD.noteFailedDeliveries} for a record written since the one it read last.
    ///
    /// @param recordData - The bytes of `bridge/inbox-failed.json`, nil when there is no file.
    /// @returns The deliveries the Bridge gave up, oldest first (one without its line's end or its time is left
    ///   out); nil when the file cannot be read: one that is half written is read again at the next look.
    static func failedDeliveries(recordData: Data?) -> [FailedDelivery]? {
        guard let recordData,
              let obj = try? JSONSerialization.jsonObject(with: recordData) as? [String: Any],
              let failed = obj["failed"] as? [[String: Any]] else { return nil }
        return failed.compactMap { entry in
            guard let lineEnd = entry["offset"] as? Int, let at = entry["at"] as? Double else { return nil }
            return FailedDelivery(text: entry["text"] as? String ?? "", isDialog: entry["card"] as? Bool ?? false,
                                  lineEnd: lineEnd, at: Date(timeIntervalSince1970: at / 1000))
        }
    }

    /// Which of the inputs this HUD sent a failed delivery names.
    ///
    /// Why it exists: the record was taken for the outcome of whatever input was on its way. A message the Bridge
    /// gave up after a button was pressed was said of the button, the second of two equal messages of the first,
    /// which had arrived, and a record another walkthrough left could be said of this one's message. The input is
    /// the one whose line ends where the record says, sent before the Bridge gave it up, with the record's very
    /// text: the place is this inbox's only when the text is the same. The texts are compared byte for byte (`é`
    /// as one code point is another text than `e` with a combining accent, which Swift's `==` takes for the
    /// same), without the blanks around them, which the Bridge takes off. Called by {@link HUD.noteFailedDeliveries}.
    ///
    /// @param failed - What the record says of the delivery.
    /// @param sent - The inputs this HUD sent: each line's text, where it ends in the inbox, and when it was sent.
    /// @returns The index into `sent`, or nil when the record names none of them.
    static func sentInput(named failed: FailedDelivery, among sent: [(inboxText: String, inboxEnd: Int, at: Date)]) -> Int? {
        let named = withoutBlanksAround(failed.text)
        return sent.firstIndex {
            $0.inboxEnd == failed.lineEnd && $0.at < failed.at && withoutBlanksAround($0.inboxText).utf8.elementsEqual(named.utf8)
        }
    }

    /// A text without the blanks and line ends around it, as the Bridge's `trim()` leaves it: that also takes off
    /// a byte order mark (U+FEFF), which Foundation's set of blanks does not hold.
    private static func withoutBlanksAround(_ text: String) -> String {
        text.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}")))
    }
}

/// Which HUD input triggered a stop action.
enum StopTrigger {
    /// The Stop / 解除 button on the status bar: stops, re-sends an unacknowledged stop, or clears a stop.
    case button
    /// A stop-only trigger (`⌃⌥⌘.` global hotkey or Mirror Esc): stops or re-sends an unacknowledged stop, never clears a stop.
    case stopOnly
}

/// Decision for a HUD stop press ({@link StopControlRule.action}).
enum StopAction: Equatable {
    /// First stop: append stop line with current `turnId`, flip `bridge/stop` to on, track delivery, open Mirror.
    case stop
    /// Re-send stop: `bridge/stop` is already on, the turn still runs, and nothing acknowledged the first stop.
    case resendStop
    /// Clear stop: append resume line and flip `bridge/stop` to off.
    case resume
    /// Do nothing (stop-only trigger while already stopped and either idle or already acknowledged).
    case ignore
}

/// The command that takes the agent's cursor overlay off the screen when the user quits the HUD.
///
/// Why it exists: the HUD runs agent-desktop from the path of `scripts/tools`, as `dw` does, and never looks it up on
/// `PATH` (issue 189): `dw` exports `AGENT_DESKTOP_BIN` when it starts the HUD. Called by {@link HUD.hideCursorOverlay};
/// U490 holds it.
enum CursorOverlayRule {
    /// The program to run, its arguments and its environment.
    ///
    /// @param environment - The HUD's environment: `AGENT_DESKTOP_BIN` names the program, by its absolute path.
    /// @param session - The walkthrough's agent-desktop session (`ad_session`), whose process draws the overlay.
    /// @returns nil without such a program or without a session; else the program, `cursor-overlay disable`, and the
    ///   environment with `AGENT_DESKTOP_SESSION` set to the session.
    static func command(environment: [String: String], session: String)
        -> (program: String, arguments: [String], environment: [String: String])? {
        guard let program = environment["AGENT_DESKTOP_BIN"], program.hasPrefix("/"), !session.isEmpty else { return nil }
        var withSession = environment
        withSession["AGENT_DESKTOP_SESSION"] = session
        return (program, ["cursor-overlay", "disable"], withSession)
    }
}

/// Rules for HUD stop / re-send / resume decisions and `control.jsonl` stop payload construction.
///
/// Why it exists: if the first `control.jsonl` stop line is lost while `bridge/stop` is already on
/// and the turn still runs, pressing Stop again must re-send `{"cmd":"stop","turnId":...}` instead
/// of toggling to resume or being ignored; once the turn is idle or the stop was acknowledged, the
/// button still toggles to resume while shortcuts stay stop-only. Read by {@link HUD.performStop}
/// and {@link HUD.syncModState}; U170–U174 in hud-tests/unit cover every case.
enum StopControlRule {
    /// Decide what a stop trigger should do given the current flag, bridge turn state, and delivery ack.
    ///
    /// @param trigger - Whether the press came from the Stop/解除 button or a stop-only shortcut.
    /// @param stopOn - True when `bridge/stop` is `"on"`.
    /// @param modBusy - `busy` from `bridge/state.json`, or `nil` without a connected bridge.
    /// @param stopAcknowledged - True when an in-flight `.stop` pending input already received delivery acknowledgement.
    /// @returns The action the HUD should perform.
    static func action(trigger: StopTrigger, stopOn: Bool, modBusy: Bool?, stopAcknowledged: Bool) -> StopAction {
        guard stopOn else { return .stop }
        // Re-send when the turn still runs and nothing acknowledged the first stop
        if modBusy == true && !stopAcknowledged { return .resendStop }
        return trigger == .button ? .resume : .ignore
    }

    /// Extract the running turn's `turnId` from parsed `bridge/state.json` fields.
    ///
    /// @param state - Parsed JSON object from `bridge/state.json`.
    /// @returns Non-empty `turnId` when `busy` is not `false`; `nil` when idle, missing, or blank.
    static func turnId(from state: [String: Any]) -> String? {
        if (state["busy"] as? Bool) == false { return nil }
        guard let raw = state["turnId"] as? String,
              !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return raw
    }

    /// Extract the running turn's `turnId` from raw `bridge/state.json` bytes.
    static func turnId(from stateData: Data?) -> String? {
        guard let stateData,
              let obj = try? JSONSerialization.jsonObject(with: stateData) as? [String: Any] else { return nil }
        return turnId(from: obj)
    }

    /// Build the `control.jsonl` object for a stop command, attaching `turnId` when known.
    ///
    /// @param turnId - Current running turn identifier from `bridge/state.json`, if any.
    /// @returns Dictionary suitable for `appendLine(controlPath, ...)`.
    static func stopRecord(turnId: String?) -> [String: String] {
        guard let turnId, !turnId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return ["cmd": "stop"]
        }
        return ["cmd": "stop", "turnId": turnId]
    }
}

/// Header parsing for `bridge/mirror-transcript.json` from a fixed prefix of raw bytes.
///
/// Why it exists: `MirrorPage.sessionOfTranscript()` reads the first 512 bytes of the transcript
/// file to check `sessionId` without loading hundreds of kilobytes. A multi-byte UTF-8 character
/// (such as Japanese text or `✓`) straddling byte 512 makes `String(data:encoding: .utf8)` return
/// `nil`, which silently hides the Mirror web view. Decoding lossily (`String(decoding:as:)`) keeps
/// the ASCII `sessionId` prefix intact regardless of where the 512-byte slice cuts.
enum MirrorTranscriptHeader {
    /// Extract `"sessionId":"..."` from the leading byte prefix of `mirror-transcript.json`.
    static func sessionId(from prefix: Data) -> String? {
        let head = String(decoding: prefix, as: UTF8.self)
        guard let match = head.range(of: #""sessionId":"[^"]+""#, options: .regularExpression) else { return nil }
        return String(head[match].dropFirst(13).dropLast())
    }
}

/// Safe clamping and formatting rules for persisted HUD settings.
///
/// Why it exists: `settings.json` can be edited by hand to out-of-range or huge numbers (e.g.
/// `9.2e18`), which previously bypassed slider bounds on load and trapped `Int(_:)` at launch.
/// Foundation-only so `scripts/hud-unit` tests every edge case without a screen.
enum SettingsValueRule {
    /// Clamp a loaded slider value to `[min, max]`, falling back to `defaultValue` when non-finite.
    static func clampSlider(_ raw: Double, min: Double, max: Double, defaultValue: Double) -> Double {
        guard raw.isFinite else { return defaultValue }
        return Swift.min(max, Swift.max(min, raw))
    }

    /// Convert a Double to Int without trapping on NaN, infinity, or out-of-Int-range values (`>= 2^63`).
    static func safeInt(_ raw: Double) -> Int? {
        guard raw.isFinite else { return nil }
        return Int(exactly: raw.rounded(.towardZero))
    }

    /// Format a percentage (e.g. `0.95 -> "95%"`) without ever trapping `Int(_:)`.
    static func formatPercent(_ value: Double) -> String {
        guard value.isFinite else { return "0%" }
        let scaled = (value * 100).rounded()
        if let whole = Int(exactly: scaled) { return "\(whole)%" }
        return String(format: "%.0f%%", scaled)
    }

    /// Format a slider value with an optional unit (`"2 pt"`, `"0.5 pt"`, or `"95%"`) without trapping.
    /// An empty unit gives the number alone (`"3.5"`).
    static func formatSliderValue(_ value: Double, unit: String?) -> String {
        guard let unit else { return formatPercent(value) }
        guard !unit.isEmpty else { return value.isFinite ? String(format: "%g", value) : "0" }
        guard value.isFinite else { return "0 \(unit)" }
        if value == value.rounded(), let whole = Int(exactly: value) {
            return "\(whole) \(unit)"
        }
        return "\(String(format: "%g", value)) \(unit)"
    }

    /// Format a finite Double for `settings.json` without ever trapping `Int(_:)`; nil for NaN/Infinity.
    static func formatJSONNumber(_ value: Double) -> String? {
        guard value.isFinite else { return nil }
        if value == value.rounded(), let whole = Int(exactly: value) {
            return String(whole)
        }
        let fixed = String(format: "%.3f", value)
            .replacingOccurrences(of: "0+$", with: "", options: .regularExpression)
        return fixed.hasSuffix(".") ? String(fixed.dropLast()) : fixed
    }
}

/// What the session is doing, as the bar shows it at its trailing end.
///
/// Here, with Foundation only, so the unit tests can replay a sequence of states through
/// {@link ActivityRule}. {@link HUD.currentActivity} works it out on every refresh tick.
enum Activity: String, CaseIterable {
    /// A demonstration is in progress. The stop button shows.
    case performing
    /// The user pressed stop.
    case stopped
    /// The turn has ended, or the agent waits for the user or for something it started.
    case waiting
    /// The agent is changing this skill (the HUD, `dw`, the hooks, the documents).
    case skill
    /// The turn runs and no tool call is running: the model is thinking or writing.
    case thinking
    /// The agent is working on something else (reading, checking).
    case other
    /// The agent prepares the next stretch of a walkthrough: other work or thinking after a dw action. The Mac is the user's: no border, no stop button.
    case preparing
}

/// Which state the bar shows, from the state the files say and when the walkthrough last acted.
///
/// Why it exists: the raw file decision, the preparing state, and the
/// badge settle timer depend on what came before, and a check must be able to replay a sequence
/// without a HUD or a clock. Called by {@link HUD.currentActivity} on every refresh tick.
enum ActivityRule {
    /// Seconds a change between `.thinking` and `.other` must persist unbroken before switching badges.
    static let settleSeconds = 2.0

    /// The state the files say this instant.
    ///
    /// - Parameters:
    ///   - stopped: True when `bridge/stop` is `"on"`.
    ///   - busy: `busy` from `bridge/state.json`, or `nil` when no bridge is connected.
    ///   - toolRunning: `true`/`false` from `bridge/tool-running` when the Bridge reports `tools: true`,
    ///     or `nil` for an older Bridge without `tools: true` (preserves pre-tool-running rules).
    ///   - toolClass: Trimmed contents of `bridge/tool-class` (`"skill"`, `"waiting"`, `"other"`, or `""`).
    ///   - demonstrating: A current demonstration request from dw act.
    ///   - askOpen: True when a Dialog is open.
    ///   - answering: The Next dialog stayed open after a Prompt ended the wait.
    static func raw(stopped: Bool, busy: Bool?, toolRunning: Bool?, toolClass: String,
                    demonstrating: Bool, askOpen: Bool, answering: Bool = false) -> Activity {
        if stopped { return .stopped }
        if busy == false || (askOpen && !(answering && busy == true)) { return .waiting }
        if demonstrating && !askOpen { return .performing }
        guard busy == true else { return .other }
        if toolRunning == false { return .thinking }
        if toolClass == "skill" { return .skill }
        if toolClass == "waiting" { return .waiting }
        return .other
    }

    /// One refresh: a recent step or narration can show preparing, never acting.
    ///
    /// @param raw - The state the files say this instant ({@link ActivityRule.raw}).
    /// @param lastPerformingAt - When the walkthrough last acted since the last wait or stop; nil if never.
    /// @param actedAt - Later of `activity-action` and `activity-narration` mtimes; counts only when strictly after `lastEndedAt`.
    /// @param lastEndedAt - When `.waiting` or `.stopped` last occurred (ends any prior walkthrough stretch).
    /// @param now - This refresh's time.
    /// @param bridge - The bridge reports turns (its state file has `busy`).
    /// @param turnChanged - True when `bridge/state.json` switched to a new `turnId` without an
    ///   intervening `.waiting` tick (a queued turn started within one refresh).
    /// @param turnStartedAt - Timestamp of the new turn's `state.json` (used with `turnChanged` to
    ///   discard stale `actedAt` stamps written during the previous turn).
    static func step(raw: Activity, lastPerformingAt: Date?, actedAt: Date? = nil, lastEndedAt: Date? = nil,
                     now: Date, bridge: Bool, turnChanged: Bool = false, turnStartedAt: Date? = nil)
        -> (shown: Activity, lastPerformingAt: Date?, lastEndedAt: Date?) {
        // A queued turn started within one refresh of the previous turn's end: the prior stretch ended
        // even though no tick observed `.waiting`, so never carry its preparing state into the new turn.
        let priorPerforming = turnChanged ? nil : lastPerformingAt
        let effectiveEndedAt: Date? = {
            guard turnChanged else { return lastEndedAt }
            let boundary = turnStartedAt ?? now
            if let lastEndedAt { return max(lastEndedAt, boundary) }
            return boundary
        }()
        let freshActed: Date? = {
            guard let actedAt else { return nil }
            if turnChanged {
                // On a turn boundary only an action recorded at or after the new turn started counts
                guard let turnStartedAt, actedAt >= turnStartedAt else { return nil }
                return actedAt
            }
            if let effectiveEndedAt, actedAt <= effectiveEndedAt { return nil }
            return actedAt
        }()
        let stretchStart: Date? = {
            switch (priorPerforming, freshActed) {
            case let (last?, acted?): return max(last, acted)
            case let (last?, nil): return last
            case let (nil, acted?): return acted
            case (nil, nil): return nil
            }
        }()
        switch raw {
        case .performing:
            return (.performing, now, effectiveEndedAt)
        // Waiting and stopped mean it: the agent will not touch the screen until the user acts. They
        // end the stretch too: other work or thinking after them is no pause between two performed steps,
        // and showing it as acting would say (and tell VoiceOver) that the agent took the Mac
        case .waiting, .stopped:
            return (raw, nil, now)
        case .skill, .other, .thinking, .preparing:
            let plain: Activity = raw == .skill ? .skill : (raw == .thinking ? .thinking : .other)
            guard let last = stretchStart else { return (plain, nil, effectiveEndedAt) }
            return ((plain == .other || plain == .thinking) && bridge ? .preparing : plain, last, effectiveEndedAt)
        }
    }

    /// Prevent rapid badge flicker between `.thinking` (`考え中`) and `.other` (`その他作業中`) when
    /// short tool calls come and go. Every other state transition takes effect immediately.
    ///
    /// @param raw - The stepped activity from {@link ActivityRule.step}.
    /// @param shown - The activity currently displayed on the bar (nil on first refresh).
    /// @param differsSince - When `raw` first diverged from `shown` across `.thinking`/`.other`.
    /// @param now - This refresh's time.
    static func settle(raw: Activity, shown: Activity?, differsSince: Date?, now: Date)
        -> (shown: Activity, differsSince: Date?) {
        guard let shown else { return (raw, nil) }
        if raw == shown { return (shown, nil) }
        let isDebouncedPair = (shown == .thinking && raw == .other) || (shown == .other && raw == .thinking)
        guard isDebouncedPair else { return (raw, nil) }
        let since = differsSince ?? now
        if now.timeIntervalSince(since) >= settleSeconds {
            return (raw, nil)
        }
        return (shown, since)
    }

    /// Which activity `StateBadge` draws when the bar shows the badge (including while `.preparing`
    /// cannot fit its plate on a narrow bar or under the notch).
    ///
    /// While `.preparing`, a bar without room for the plate shows `.thinking` (`考え中`) when no tool
    /// call is running (`toolRunning == false`), and `.other` (`その他作業中`) when one is (or for an
    /// older Bridge without `tools: true`).
    static func badgeActivity(for shown: Activity, toolRunning: Bool?) -> Activity {
        guard shown == .preparing else { return shown }
        return toolRunning == false ? .thinking : .other
    }
}

/// Timing and colours of the acting label ("Claude using Mac" with dots and a band of light).
///
/// Why it exists: the numbers were measured from the owner's reference capture, and a check must be
/// able to ask "what shows 1.2 seconds in" without a screen or a clock. Read by {@link ActingLabel}
/// for every drawing; U1 to U7 in hud-tests/unit hold its timing, and V1, V2, V6 and V7 its colours.
enum ActingTiming {
    /// The label's words; the dots follow them without a space.
    static let words = "Claude using Mac"
    /// The words of the preparing label, which runs the same way between two stretches of a walkthrough.
    static let preparingWords = "Claude preparing"
    /// VoiceOver reads the same names on the plates and in the menu bar.
    static let spokenActingName = "状態：Claude が Mac を操作中"
    static let spokenPreparingName = "状態：Claude が次の操作を準備中"
    /// Seconds from the start of one pass of the band to the start of the next.
    static let period = 2.2
    /// Seconds the band takes to cross the label; nothing is lit for the rest of the period.
    static let sweep = 1.2
    /// How far the band reaches to either side of its centre, as a fraction of the label's width.
    static let bandHalfWidth = 0.21
    /// Seconds each number of dots stays.
    static let dotStep = 0.4
    /// Most dots after the words; the label's width is always that of the words with all of them.
    static let dotLimit = 3

    /// The lit colour as sRGB bytes.
    static let litColour: (red: UInt8, green: UInt8, blue: UInt8) = (255, 255, 255)
    /// The plate's fill as sRGB bytes: the dark pill the reference's text sits on.
    static let plateColour: (red: UInt8, green: UInt8, blue: UInt8) = (25, 31, 47)

    /// Whole milliseconds of `elapsed` seconds, never negative.
    ///
    /// Why it exists: in floating point 1.2 / 0.4 is just under 3, so a rule written in seconds showed
    /// two dots at 1.2 s. Every rule below counts in these whole numbers instead.
    ///
    /// @param elapsed - Seconds since the label last went from hidden to shown.
    /// @returns The elapsed time in milliseconds, rounded to the nearest one.
    private static func milliseconds(_ elapsed: Double) -> Int {
        max(0, Int((elapsed * 1000).rounded()))
    }

    /// Dots after the words: 0, 1, 2, 3, 0, … one step every 0.4 s.
    ///
    /// Called by {@link ActingLabel} for every drawing while it animates.
    ///
    /// @param elapsed - Seconds since the label last went from hidden to shown.
    /// @returns The number of dots to draw, 0 to {@link ActingTiming.dotLimit}.
    static func dotCount(elapsed: Double) -> Int {
        let step = Int((dotStep * 1000).rounded())
        return (milliseconds(elapsed) / step) % (dotLimit + 1)
    }

    /// Centre of the band of light as a fraction of the label's width.
    ///
    /// The band enters from before the first letter (−0.21) and leaves after the last (1.21), so a
    /// pass begins and ends with nothing lit.
    ///
    /// @param elapsed - Seconds since the label last went from hidden to shown.
    /// @returns The centre while a pass runs; nil between two passes.
    static func bandCentre(elapsed: Double) -> Double? {
        let phase = milliseconds(elapsed) % Int((period * 1000).rounded())
        let sweepTime = Int((sweep * 1000).rounded())
        guard phase < sweepTime else { return nil }
        return -bandHalfWidth + (1 + 2 * bandHalfWidth) * Double(phase) / Double(sweepTime)
    }

    /// How lit a point of the label is: 1 under the middle of the band, falling in a straight line
    /// to 0 at {@link ActingTiming.bandHalfWidth} away from it.
    ///
    /// Called by {@link ActingLabel} once per character, with the character's horizontal centre.
    ///
    /// @param x - The point as a fraction of the label's width (0 is its left end).
    /// @param elapsed - Seconds since the label last went from hidden to shown.
    /// @returns 0 (the resting colour) to 1 (the lit colour).
    static func light(at x: Double, elapsed: Double) -> Double {
        guard let centre = bandCentre(elapsed: elapsed) else { return 0 }
        return max(0, 1 - abs(x - centre) / bandHalfWidth)
    }

    /// The label's colour at rest as sRGB bytes: the reference's dim blue-grey.
    static let restingColour: (red: UInt8, green: UInt8, blue: UInt8) = (150, 159, 180)
}

/// What shows, and what is said, while the walkthrough acts.
///
/// Why it exists: the screen border, the acting label and VoiceOver must agree about who has the
/// Mac, and each used to be decided where it was drawn. Asked by {@link HUD.updateScreenBorder}
/// and {@link HUD.applyActivity} on every refresh tick; U18, U20 and U21 hold each rule.
enum ActingRule {
    /// What VoiceOver hears when the agent takes the Mac.
    static let takesLine = "Claude が Mac を操作します"
    /// What VoiceOver hears when the agent gives the Mac back.
    static let givesBackLine = "Claude の操作が終わりました"
    /// Points kept clear on either side of the display notch (the status line's hole uses it too).
    static let notchMargin = 10.0
    /// Seconds to hold a VoiceOver give-back line so a question arriving in the same or next refresh
    /// replaces it cleanly instead of cutting it off mid-speech.
    static let giveBackDelay = 0.5

    /// True when the user is told that the agent has the Mac.
    ///
    /// While the user types in the Mirror the status line says that the agent's screen actions
    /// wait, so no cue may say the opposite.
    ///
    /// @param performing - The session state is `.performing`.
    /// @param typing - The HUD's mode is `typing`.
    /// @returns True while the agent acts and the user is not typing.
    static func handoff(performing: Bool, typing: Bool) -> Bool {
        performing && !typing
    }

    /// True when the border around every screen is wanted.
    ///
    /// @param performing - The session state is `.performing`.
    /// @param typing - The HUD's mode is `typing`.
    /// @param hudHidden - The user has hidden the HUD with its shortcut.
    /// @param settingOn - The value of the setting `border.performing`.
    /// @returns True while the agent has the Mac, the HUD is in sight and the setting is on.
    static func showsBorder(performing: Bool, typing: Bool, hudHidden: Bool, settingOn: Bool) -> Bool {
        handoff(performing: performing, typing: typing) && !hudHidden && settingOn
    }

    /// True when a slider of the border's settings may show the border as a sample ({@link BorderSample}).
    ///
    /// The border says that the agent has the Mac, so a sample never stands beside a demonstration (its end must be
    /// seen) or beside a Stop, and it goes with the HUD.
    ///
    /// @param activity - The session's state; nil before the first refresh.
    /// @param preparedStep - A step begun with 次へ runs: 停止 shows on the bar though the state is none of the two.
    /// @param hudHidden - The user has hidden the HUD with its shortcut.
    /// @param settingOn - The value of the setting `border.performing`.
    static func allowsBorderSample(activity: Activity?, preparedStep: Bool, hudHidden: Bool, settingOn: Bool) -> Bool {
        activity != .performing && activity != .stopped && !preparedStep && !hudHidden && settingOn
    }

    /// True when the plate and its label show on the bar.
    ///
    /// @param performing - The session state is `.performing`.
    /// @param typing - The HUD's mode is `typing`.
    /// @param fits - The bar is wide enough for the label ({@link TrailingSlot.labelFits}).
    /// @param underNotch - The plate lies under the display notch ({@link ActingRule.underNotch}).
    /// @param hudHidden - The user has hidden the HUD with its shortcut (hiding resets the label clock on re-show).
    /// @returns True while the agent has the Mac, the HUD is in sight, and the plate has room in a readable place.
    static func showsLabel(performing: Bool, typing: Bool, fits: Bool, underNotch: Bool, hudHidden: Bool = false) -> Bool {
        !hudHidden && handoff(performing: performing, typing: typing) && fits && !underNotch
    }

    /// True when the compact ownership mark beside the stop button shows on a narrow bar or when the
    /// full plate is hidden under the display notch.
    ///
    /// @param performing - The session state is `.performing`.
    /// @param typing - The HUD's mode is `typing`.
    /// @param labelShown - True when the full acting plate is already visible.
    /// @param markUnderNotch - True when the Compact acting mark itself lies under a display notch.
    /// @param hudHidden - True while the HUD is hidden with its shortcut.
    /// @returns True while the agent has the Mac, the full plate is hidden, and the mark is visible.
    static func showsCompactMark(performing: Bool, typing: Bool, labelShown: Bool, markUnderNotch: Bool, hudHidden: Bool = false) -> Bool {
        !hudHidden && handoff(performing: performing, typing: typing) && !labelShown && !markUnderNotch
    }

    /// True when the preparing plate shows on the bar.
    ///
    /// The plate does not say that the agent has the Mac, so typing in the Mirror does not hide it.
    ///
    /// @param preparing - The session state is `.preparing`.
    /// @param fits - The bar is wide enough for the acting label ({@link TrailingSlot.labelFits}); the
    ///   slot is then 241 points wide, and the 142-point preparing plate fits in it (V10).
    /// @param underNotch - The preparing plate lies under the display notch ({@link ActingRule.underNotch}).
    /// @param hudHidden - The user has hidden the HUD with its shortcut (hiding resets the label clock on re-show).
    /// @returns True while preparing, with room, away from the notch, and HUD in sight. While preparing
    ///   without it, the state badge shows その他作業中 / 考え中 in the plate's place.
    ///
    /// @example
    /// ```swift
    /// ActingRule.showsPreparingLabel(preparing: true, fits: true, underNotch: false)  // true
    /// ActingRule.showsPreparingLabel(preparing: true, fits: false, underNotch: false) // false: the badge shows
    /// ```
    static func showsPreparingLabel(preparing: Bool, fits: Bool, underNotch: Bool, hudHidden: Bool = false) -> Bool {
        !hudHidden && preparing && fits && !underNotch
    }

    /// True when the plate lies under the display notch widened by `margin` on its left and its right.
    ///
    /// Touching the widened notch is not under it: a plate that ends where the margin begins shows,
    /// and so does a plate on a bar below the notch. Called by {@link HUD.applyActivity} on every
    /// refresh tick with the plate's place on screen.
    ///
    /// @param plate - The plate's rectangle, in screen points.
    /// @param notch - The notch's rectangle, in screen points.
    /// @param margin - Points kept clear on either side of the notch.
    /// @returns True when any part of the plate is under the notch or within the margin beside it.
    static func underNotch(plate: CGRect, notch: CGRect, margin: Double) -> Bool {
        plate.intersects(notch.insetBy(dx: -margin, dy: 0))
    }

    /// True when `rect` lies under any display's notch (a bar spanning two displays checks every display it touches).
    static func underAnyNotch(rect: CGRect, notches: [CGRect], margin: Double = notchMargin) -> Bool {
        notches.contains { underNotch(plate: rect, notch: $0, margin: margin) }
    }

    /// The part of the status line a display notch would hide, in the label's own coordinates (origin
    /// at its top left), widened by {@link ActingRule.notchMargin} on either side.
    ///
    /// Why it exists: with the bar at the top of a MacBook's screen the status line ran under the notch
    /// and part of it could not be read. `SentenceLabel` leaves this span empty and goes on after it.
    /// Called by {@link HUD.notchHole} at every refresh.
    ///
    /// @param text - The status label's rectangle on screen, in screen points (bottom-left origin).
    /// @param notches - The notches of the displays the bar touches, in screen points.
    /// @returns The span to leave empty, or nil when no notch crosses the text.
    static func notchHole(text: CGRect, notches: [CGRect]) -> CGRect? {
        // The first notch the text crosses: a bar spans two displays at most, and one notch lies in its row
        guard let notch = notches.first(where: { text.intersects($0) }) else { return nil }
        let margin = CGFloat(notchMargin)
        return CGRect(x: notch.minX - margin - text.minX, y: text.maxY - notch.maxY, width: notch.width + margin * 2, height: notch.height)
    }
}

/// A window another app has drawn across the menu-bar band, and the hole it forces on the status line.
///
/// Why it exists: on this Mac a window can sit in front of the hardware notch and cover the status
/// line, which `safeAreaInsets` does not report. `HUD.textCover` reads the on-screen windows and
/// `HUD.refresh` gives the cover to {@link NotchBandRule.hole}. The hardware notch stays the hole
/// when no window qualifies, and when the cover would leave less than 160 pt of the row free in one piece.
enum NotchBandRule {
    /// One on-screen window, already in AppKit points (origin at the bottom left).
    struct Window {
        var pid: Int32
        /// The window's rectangle.
        var rect: CGRect
        /// True for the HUD's own bar panel.
        var isBar: Bool
    }

    /// The smallest rectangle that holds the hardware notch and every window that covers its middle.
    ///
    /// A window qualifies when it comes before the bar, its pid is not the HUD's, its top is within
    /// 1 pt of the screen's top, its x-range holds the middle of the hardware notch, and it is
    /// narrower than the screen by at least 40 pt. No window in front of the bar means no cover.
    ///
    /// @param notch - The hardware notch. Nil on a display without one.
    /// @param screen - The screen's frame.
    /// @param windows - On-screen windows, front to back.
    /// @param hudPid - The HUD's pid. Its windows do not qualify.
    /// @returns The cover, or nil when nothing qualifies. The measured window that contains the notch
    ///   returns that window's rectangle.
    static func cover(notch: CGRect?, screen: CGRect, windows: [Window], hudPid: Int32) -> CGRect? {
        guard let notch, let barIndex = windows.firstIndex(where: { $0.isBar }) else { return nil }
        let midX = notch.midX
        let qualifying = windows.prefix(barIndex).filter { window in
            window.pid != hudPid
                && abs(window.rect.maxY - screen.maxY) <= 1
                && window.rect.minX <= midX && window.rect.maxX >= midX
                && window.rect.width <= screen.width - 40
        }
        guard !qualifying.isEmpty else { return nil }
        return qualifying.reduce(notch) { $0.union($1.rect) }
    }

    /// The hole in the status label: the cover when one piece of the row stays at least 160 pt, else the hardware notch.
    ///
    /// With `plainOutsideNotch` a label that crosses no hardware notch has no hole, whatever window lies over it
    /// (issue 227): such a window's frame also counts where the window draws nothing.
    ///
    /// @param text - The label's rectangle on screen.
    /// @param cover - {@link NotchBandRule.cover}. Nil uses the hardware notches only. Read only when it can matter:
    ///   the HUD reads the list of on-screen windows for it.
    /// @param hardwareNotches - The display notches, as {@link HUD.notchRects} returns them.
    /// @param plainOutsideNotch - The setting `bar.plainOutsideNotch`.
    /// @returns The span {@link ActingRule.notchHole} would leave empty, in the label's coordinates.
    static func hole(text: CGRect, cover: @autoclosure () -> CGRect?, hardwareNotches: [CGRect], plainOutsideNotch: Bool) -> CGRect? {
        let hardware = ActingRule.notchHole(text: text, notches: hardwareNotches)
        // Clear of every notch the sentence is shown plainly, unless the user turned that off
        if hardware == nil, plainOutsideNotch { return nil }
        if let cover = cover(), let covered = ActingRule.notchHole(text: text, notches: [cover]) {
            let left = max(0, covered.minX)
            let right = max(0, text.width - covered.maxX)
            // A cover that eats the row is not used: the hardware notch's hole stays
            if max(left, right) >= 160 { return covered }
        }
        return hardware
    }
}

extension ActingRule {
    /// True when this transition is a standalone give-back (eligible for the short question-coalescing hold).
    static func isGiveBack(before: Bool, after: Bool, modeLine: String?, hudHidden: Bool = false) -> Bool {
        !hudHidden && before && !after && modeLine == nil
    }

    /// The one line VoiceOver hears at a refresh: control of the Mac changing hands, a changed
    /// mode's own line, or both in one sentence.
    ///
    /// Why one line: two announcements in the same refresh talk over each other. A mode that takes
    /// the Mac away (the user types, the user stops the agent) says so in its own line, so the
    /// handoff's line is left out. A mode that gives it back (typing ended while the agent still
    /// acts) only brings the agent's status line, which does not say who has the Mac: the takeover
    /// is said first, because the agent's next key press may be a moment away.
    /// Called by {@link HUD.applyActivity} on every refresh tick.
    ///
    /// @param before - {@link ActingRule.handoff} at the previous refresh.
    /// @param after - {@link ActingRule.handoff} now.
    /// @param modeLine - The status line of a mode that changed in this refresh; nil when the mode did not change.
    /// @param hudHidden - True while the HUD is hidden with its shortcut: stay silent so announcements
    ///   never talk over "HUD を隠しました" or fire out of sight.
    /// @returns The line to announce, or nil when there is nothing to say.
    ///
    /// @example
    /// ```swift
    /// ActingRule.spokenLine(before: false, after: true, modeLine: "Safari を開きます")
    /// // "Claude が Mac を操作します。Safari を開きます"
    /// ```
    static func spokenLine(before: Bool, after: Bool, modeLine: String?, hudHidden: Bool = false) -> String? {
        guard !hudHidden else { return nil }
        let takes = !before && after
        // The mode did not change: only a change of hands is said
        guard let modeLine else {
            if takes { return takesLine }
            return before && !after ? givesBackLine : nil
        }
        // The mode changed and the agent takes the Mac: the takeover first, then the mode's line
        if takes { return modeLine.isEmpty ? takesLine : takesLine + "。" + modeLine }
        // The mode changed otherwise: its own line says what happened
        return modeLine.isEmpty ? nil : modeLine
    }
}

/// Which words the Status bar's Answer buttons carry: 質問の Answer を準備中 and Answer が届きました, or 準備中 and Answer.
///
/// Why it exists: the buttons grow to the left from the Dialog button or the Explainer's button, and on a bar beside the display
/// notch the long words of both reached under it (issue 353). Asked by {@link HUD.updateAnswerButtons} at every refresh.
enum AnswerWordsRule {
    /// True when the long words have room.
    ///
    /// @param bar - The bar's frame, in screen points.
    /// @param trailing - Where the buttons end, in screen points.
    /// @param width - Width of the buttons that show with the long words, and of ⌄ with its gap also while ⌄ is hidden:
    ///   the words then stay the same when it comes and goes, and it cannot come and go because of them.
    /// @param notches - The display notches, as {@link HUD.notchRects} returns them.
    /// @returns False on a bar of 980 pt or less, and where the buttons would reach under a notch or its margin.
    static func areLong(bar: CGRect, trailing: Double, width: Double, notches: [CGRect]) -> Bool {
        guard bar.width > 980 else { return false }
        let place = CGRect(x: trailing - width, y: Double(bar.minY), width: width, height: Double(bar.height))
        return !ActingRule.underAnyNotch(rect: place, notches: notches)
    }
}

/// Where the Answer buttons and ⌄ stand beside the display notch.
///
/// Why it exists: on a bar narrower than Default Layout's they reached under the notch even with the short words, as
/// {@link TrailingSlot.plan} knows nothing of them (issue 358). Asked by {@link HUD.placeAnswerButtons}, for the buttons that show.
enum AnswerPlaceRule {
    /// Room between two buttons that stand side by side, as the bar's other buttons have it.
    static let spacing = 6.0
    /// From the bar's left end to where an Answer button may begin: the grip, the sentence's symbol with its gaps, and the gap
    /// between the sentence and the buttons.
    static let sentenceStart = 78.0

    /// The gap on the right of each button.
    ///
    /// Each stands {@link AnswerPlaceRule.spacing} from the one on its right. One that would reach under a notch or its
    /// margin goes to the left of that notch, and those left of it follow: what is clear of the notch stays where it was.
    ///
    /// @param widths - Widths of the buttons that show, from the right one to the left one.
    /// @param trailing - Where the button beside them begins, in screen points.
    /// @param leading - The first place a button may begin at: left of it is the sentence.
    /// @param bar - The bar's frame, in screen points.
    /// @param notches - The display notches, as {@link HUD.notchRects} returns them.
    /// @returns One gap for each width. A button with no room left of the notch stays beside the one on its right.
    ///
    /// @example
    /// ```swift
    /// // Three buttons end at 1000 beside a notch that takes 761.5 to 966.5
    /// AnswerPlaceRule.gaps(widths: [42, 55, 26], trailing: 1020, leading: 80, bar: bar, notches: [notch]) // [6, 211, 6]
    /// ```
    static func gaps(widths: [Double], trailing: Double, leading: Double, bar: CGRect, notches: [CGRect]) -> [Double] {
        var beside = trailing
        return widths.map { width in
            var end = beside - spacing
            let place = CGRect(x: end - width, y: Double(bar.minY), width: width, height: Double(bar.height))
            if let notch = notches.first(where: { ActingRule.underNotch(plate: place, notch: $0, margin: ActingRule.notchMargin) }) {
                // A whole point: between two pixels the button would be drawn into the margin
                let left = min(end, (Double(notch.minX) - ActingRule.notchMargin).rounded(.down))
                if left - width >= leading { end = left }
            }
            defer { beside = end - width }
            return beside - end
        }
    }

    /// True when every button has a place clear of the notches and right of where the sentence begins.
    static func haveRoom(widths: [Double], trailing: Double, leading: Double, bar: CGRect, notches: [CGRect]) -> Bool {
        var beside = trailing
        return zip(widths, gaps(widths: widths, trailing: trailing, leading: leading, bar: bar, notches: notches)).allSatisfy { width, gap in
            beside -= gap + width
            let place = CGRect(x: beside, y: Double(bar.minY), width: width, height: Double(bar.height))
            return beside >= leading && !ActingRule.underAnyNotch(rect: place, notches: notches)
        }
    }
}

/// Widths at the trailing end of the bar: the slot that holds the acting label with the stop
/// button, or the state badge.
///
/// Why it exists: the slot used to be 88 points wide for the stop button and 132 for the badge, so
/// the divider and the three icon buttons jumped by 44 points at every change of state. It now has
/// one width in every state. Read by {@link HUD.buildStatusBar} and {@link HUD.layoutBarForHeight};
/// U9 and U10 hold the rules, and the acting check reads the real layout against them (W4, W10).
enum TrailingSlot {
    /// Width of the stop button.
    static let stopWidth = 88.0
    /// Width of the state badge: its longest label fits.
    static let badgeWidth = 132.0
    /// Gap between the plate and the stop button.
    static let gap = 8.0
    /// Room of the plate on either side of its text.
    static let plateInset = 10.0
    /// Point size of the type in the slot: the state badge and the acting label, both semibold.
    static let typeSize = 13.0
    /// The bar's fixed parts with the prompt button and the status icon showing: the grip, the
    /// icon and its gaps, the four buttons and their gaps, the divider and the resize handle.
    static let fixedChrome = 293.0
    /// The least width the status line keeps, whatever else shows.
    static let minimumStatusWidth = 200.0

    /// Width of the plate for a text of a given width.
    ///
    /// @param textWidth - Width of the words with all their dots, in points.
    /// @returns The text rounded up to a whole point, and the plate's room on both sides.
    static func plateWidth(textWidth: Double) -> Double {
        textWidth.rounded(.up) + 2 * plateInset
    }

    /// True when the status line keeps its least width with the label on the bar.
    ///
    /// @param barWidth - Width of the bar, in points.
    /// @param plateWidth - Width of the plate ({@link TrailingSlot.plateWidth}).
    /// @returns False on a bar too narrow for the label; the label is then never shown.
    static func labelFits(barWidth: Double, plateWidth: Double) -> Bool {
        barWidth - fixedChrome - width(plateWidth: plateWidth, labelFits: true) >= minimumStatusWidth
    }

    /// Width of the slot, the same in every state of the session.
    ///
    /// @param plateWidth - Width of the plate ({@link TrailingSlot.plateWidth}).
    /// @param labelFits - Whether the bar has room for the label ({@link TrailingSlot.labelFits}).
    /// @returns The plate, the gap and the stop button, never less than the badge; the badge's
    ///   width when the label does not fit.
    static func width(plateWidth: Double, labelFits: Bool) -> Double {
        labelFits ? max(badgeWidth, plateWidth + gap + stopWidth) : badgeWidth
    }

    /// Notch-clearance plan for the bar's trailing controls: whether the full plate slot is used
    /// and any extra horizontal offsets needed to keep the stop button and icon buttons clear of a
    /// display notch.
    struct NotchControlPlan: Equatable {
        /// True when the trailing slot keeps the full width (241 pt+); false for compact (132 pt).
        let useFullSlot: Bool
        /// Extra points between `trailingSlot` and `barResizeHandle` to move the stop button clear of a notch.
        let slotTrailingInset: Double
        /// Extra points between `settingsButton` and `divider` to move the icon buttons clear of a notch.
        let controlsExtraGap: Double
    }

    /// Compute notch-safe trailing slot and control offsets for a bar at `barFrame`.
    ///
    /// Why it exists: the notch rules previously covered only the status text and the acting plate,
    /// leaving the icon buttons and stop button behind the camera housing when the bar was dragged
    /// near the notch (and leaving a narrow status span completely blank under the notch). Called
    /// by {@link HUD.layoutBarForHeight} and {@link HUD.windowDidMove}.
    ///
    /// @param barFrame - The bar's frame in screen points.
    /// @param plateWidth - Wider of the acting and preparing plate widths.
    /// @param hasDialogButton - True while the prompt Dialog button is shown on the bar.
    /// @param hasVoiceButton - True while the microphone is (`voice.mode`, issue 323).
    /// @param answers - Widths of the Answer buttons that show, with the short words, and of ⌄, from the right one to the left
    ///   one: the full slot gives way where they would have no place beside a notch (issue 358).
    /// @param notches - Notch rectangles of every display the bar touches, in screen points.
    /// @param margin - Horizontal clearance around each notch ({@link ActingRule.notchMargin}).
    /// @returns Plan describing whether to keep the full slot and any notch-avoidance offsets.
    static func plan(barFrame: CGRect, plateWidth: Double, hasDialogButton: Bool, hasVoiceButton: Bool = false, answers: [Double] = [],
                     notches: [CGRect], margin: Double = ActingRule.notchMargin) -> NotchControlPlan {
        // fixedChrome has room for the Dialog button, not for the microphone
        let baseFits = labelFits(barWidth: Double(barFrame.width) - (hasVoiceButton ? 44 : 0), plateWidth: plateWidth)
        let activeNotches = notches.filter { barFrame.minY < $0.maxY && barFrame.maxY > $0.minY }
        guard !activeNotches.isEmpty else {
            return NotchControlPlan(useFullSlot: baseFits, slotTrailingInset: 0, controlsExtraGap: 0)
        }

        // Fixed bar layout constants matching buildStatusBar():
        // barResizeHandle(12) + gap(6) + slot + gap(12) + divider(1) + gap(12) + icons(126, and 44 for each of the Dialog button and the microphone) + gap(12) + status + gap(4) + grip(34)
        let iconsWidth = 126.0 + (hasDialogButton ? 44.0 : 0.0) + (hasVoiceButton ? 44.0 : 0.0)
        let minControlsX = Double(barFrame.minX) + 34.0 + 4.0 + 12.0

        func stopRect(trailingInset: Double) -> CGRect {
            let slotMaxX = Double(barFrame.maxX) - 18.0 - trailingInset
            return CGRect(x: slotMaxX - stopWidth, y: Double(barFrame.minY), width: stopWidth, height: Double(barFrame.height))
        }

        func iconsRect(slotW: Double, trailingInset: Double, extraGap: Double) -> CGRect {
            let slotMaxX = Double(barFrame.maxX) - 18.0 - trailingInset
            let iconsMaxX = slotMaxX - slotW - 25.0 - extraGap
            return CGRect(x: iconsMaxX - iconsWidth, y: Double(barFrame.minY), width: iconsWidth, height: Double(barFrame.height))
        }

        func statusHasReadableSpan(slotW: Double, trailingInset: Double, extraGap: Double) -> Bool {
            let statusMinX = Double(barFrame.minX) + 38.0
            let statusMaxX = Double(iconsRect(slotW: slotW, trailingInset: trailingInset, extraGap: extraGap).minX) - 12.0
            guard statusMaxX > statusMinX + 24.0 else { return false }
            // Check every notch against the status span using SentenceLabel's 24 pt minimum readable span
            for notch in activeNotches {
                let holeMin = Double(notch.minX) - margin
                let holeMax = Double(notch.maxX) + margin
                if holeMin < statusMaxX && holeMax > statusMinX {
                    let leftSpan = max(0, holeMin - statusMinX)
                    let rightSpan = max(0, statusMaxX - holeMax)
                    if leftSpan <= 24.0 && rightSpan <= 24.0 { return false }
                }
            }
            return true
        }

        func answersHaveRoom(slotW: Double) -> Bool {
            AnswerPlaceRule.haveRoom(widths: answers, trailing: Double(iconsRect(slotW: slotW, trailingInset: 0, extraGap: 0).minX),
                                     leading: Double(barFrame.minX) + AnswerPlaceRule.sentenceStart, bar: barFrame, notches: activeNotches)
        }

        // 1. If the stop button lies under a notch, shift the trailing slot left of that notch
        let rawStop = stopRect(trailingInset: 0)
        if let hitNotch = activeNotches.first(where: { ActingRule.underNotch(plate: rawStop, notch: $0, margin: margin) }) {
            let neededInset = max(0, Double(rawStop.maxX) - (Double(hitNotch.minX) - margin))
            let shiftedIcons = iconsRect(slotW: badgeWidth, trailingInset: neededInset, extraGap: 0)
            if Double(shiftedIcons.minX) >= minControlsX {
                return NotchControlPlan(useFullSlot: false, slotTrailingInset: neededInset, controlsExtraGap: 0)
            }
        }

        // 2. Stop button clears the notch: check whether full slot pushes icon buttons into a notch, leaves the status line
        //    completely swallowed by the notch, or leaves the Answer buttons no place beside it
        var useFull = baseFits
        let fullW = width(plateWidth: plateWidth, labelFits: true)
        if useFull {
            let fullIcons = iconsRect(slotW: fullW, trailingInset: 0, extraGap: 0)
            let fullIconsHit = activeNotches.contains { ActingRule.underNotch(plate: fullIcons, notch: $0, margin: margin) }
            let fullStatusBlocked = !statusHasReadableSpan(slotW: fullW, trailingInset: 0, extraGap: 0)
                && statusHasReadableSpan(slotW: badgeWidth, trailingInset: 0, extraGap: 0)
            let answersBlocked = !answersHaveRoom(slotW: fullW) && answersHaveRoom(slotW: badgeWidth)
            if fullIconsHit || fullStatusBlocked || answersBlocked {
                useFull = false
            }
        }

        // 3. If the icon buttons STILL lie under a notch in the chosen slot, bridge them left of it
        let chosenSlotW = width(plateWidth: plateWidth, labelFits: useFull)
        let currentIcons = iconsRect(slotW: chosenSlotW, trailingInset: 0, extraGap: 0)
        if let hitNotch = activeNotches.first(where: { ActingRule.underNotch(plate: currentIcons, notch: $0, margin: margin) }) {
            // Re-evaluate against compact slot first so the divider stays as close as possible
            let compactIcons = iconsRect(slotW: badgeWidth, trailingInset: 0, extraGap: 0)
            let neededGap = max(0, Double(compactIcons.maxX) - (Double(hitNotch.minX) - margin))
            let shiftedIcons = iconsRect(slotW: badgeWidth, trailingInset: 0, extraGap: neededGap)
            if Double(shiftedIcons.minX) >= minControlsX {
                return NotchControlPlan(useFullSlot: false, slotTrailingInset: 0, controlsExtraGap: neededGap)
            }
        }

        return NotchControlPlan(useFullSlot: useFull, slotTrailingInset: 0, controlsExtraGap: 0)
    }
}
