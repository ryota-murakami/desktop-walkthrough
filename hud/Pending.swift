// Delivery progress of the HUD: after the user presses a button (an answer, a feedback button, stop)
// or sends a message, the bar shows that the input is on its way, that the session took it, and it
// goes away once the agent has visibly reacted; or, when its file could not be written, that it was not sent.
// After 中断 of a reading card the bar then asks for the user's message, and a card's own line in status.txt is not
// shown again once the card was answered (issue 80). Methods of the HUD class; stored state is in HUD.swift.
import AppKit
import Darwin
import QuartzCore

/// Read a file's contents and modification time from the same open file descriptor so an atomic
/// rename by another writer cannot pair old bytes with a newer file's mtime.
private func readFileSnapshot(_ path: String) -> (data: Data, mtime: Date)? {
    guard let handle = FileHandle(forReadingAtPath: path) else { return nil }
    defer { try? handle.close() }
    var st = stat()
    guard fstat(handle.fileDescriptor, &st) == 0 else { return nil }
    let data = handle.readDataToEndOfFile()
    let mtime = Date(
        timeIntervalSince1970: Double(st.st_mtimespec.tv_sec) + Double(st.st_mtimespec.tv_nsec) / 1_000_000_000
    )
    return (data, mtime)
}

/// Written by the bridge mod after it handed a HUD message or a stop to the session: `{"kind", "at"}`.
let bridgeAckPath = "\(bridgeDir)/ack"
/// Active harness written by `scripts/dw start` (`"claude"` or `"antigravity"`).
let bridgeHarnessPath = "\(bridgeDir)/harness"
/// Rewritten by the bridge mod at every tool call of the owning session: the agent is doing something.
let toolAtPath = "\(bridgeDir)/tool-at"

/// An input the user gave on the HUD that the session has not visibly acted on yet.
///
/// Why it exists: between a press and the agent's reaction there are seconds in which nothing on
/// screen changes (the session is polled, a turn starts, the model thinks), and the user could not
/// tell whether the press had registered. Created by {@link HUD.notePending}; advanced and removed
/// by {@link HUD.updatePending}.
struct PendingInput {
    /// How the input travels to the session.
    enum Route {
        /// An answer the waiting `dw ask` / `dw wait-user` process picks up (it polls the answer file).
        case answer
        /// A line in the bridge's inbox: feedback buttons, the message box, an answer nobody waited for.
        case message
        /// The stop switch and the bridge's control file.
        case stop
    }
    let label: String
    let route: Route
    let at: Date
    /// The press on the HUD's clock ({@link HUD.actingClock}): its line stands over the typing line for 4 s from here
    /// ({@link BarLineRule.line}).
    let clockAt: TimeInterval
    /// True for 中断 of a reading card: the agent is told to ask nothing and wait, so once the session took the press
    /// the bar asks for the user's message ({@link MessageAsk}) instead of waiting for the agent.
    var asksForMessage = false
    /// When the session took the input (nil = still on its way).
    var delivered: Date?
    /// True once a turn was seen running after the delivery: its end then counts as the reaction.
    var sawBusy = false
    /// When the agent reacted (nil = not yet); the bar fades out from then.
    var done: Date?
    /// True when the input could not be written for the session ({@link HUD.noteNotSent}): nothing travels,
    /// and the bar says so for a few seconds.
    var notSent = false
}

/// One line of the Status bar: the symbol before it (nil for the agent's own line), its tint and its words.
typealias BarLine = (symbol: String?, tint: NSColor, text: String)

/// The bar's request for the user's message after 中断 of a reading card reached the session.
///
/// Why it exists: 中断 of a reading card tells the agent to ask nothing and wait for the user's message, and the
/// agent's own `dw say` of it reached the bar 64 s after the press in the owner's walkthrough of 2026-12-16 (issue 80).
/// The HUD asks for the message itself, with no time limit, until a message is sent, a new card opens or a narration
/// arrives. Made by {@link HUD.updatePending}; read and ended by {@link HUD.messageAskLine}, {@link HUD.notePending}
/// and {@link HUD.updateAsk}.
struct MessageAsk {
    /// The words on the pressed answer (中断).
    let label: String
    /// The press on the HUD's clock: the line stands over the typing line for 4 s from it.
    let clockAt: TimeInterval
    /// The press on the wall clock: a narration written after it ends the request.
    let at: Date
}

/// What `status.txt` held when a card was answered: that line belongs to the card, and the bar does not show it again.
///
/// Why it exists: `dw wait-user` writes the card's own line (`あなたの番：…（終わったらHUDの「次へ」）`) and the agent's
/// next `dw say` used to replace it. With the receipt on the HUD the agent says none, and the line came back after the
/// press's line, asking for a press on a card that is gone (issue 80). Made by {@link HUD.answerAsk}; ended by
/// {@link HUD.refresh} once `status.txt` changed.
struct RetiredStatus {
    /// `status.txt`'s modification time at the press (nil: there was no file).
    let stamp: Date?
    /// The last line the press showed: the bar keeps it in place of the retired line.
    var lastLine: BarLine?
}

extension HUD {
    // MARK: delivery progress

    /// Start showing that an input is on its way. Called by every control whose press goes to the session.
    ///
    /// @param label - The words on the pressed control (shown back to the user).
    /// @param route - How it travels (decides what counts as "arrived").
    /// @param at - Timestamp captured before publishing the input so an immediate ack is not rejected as stale.
    /// @param asksForMessage - True for 中断 of a reading card: once the session took it, the bar asks for the user's message.
    /// @param spokenAtPress - True for a press on a card or on its notification: VoiceOver hears the bar's line for it
    ///   once, at the refresh below, by the bar's rule for a changed mode's line ({@link HUD.refresh}).
    func notePending(_ label: String, route: PendingInput.Route, at: Date = Date(), asksForMessage: Bool = false, spokenAtPress: Bool = false) {
        pendingInput = PendingInput(label: label, route: route, at: at, clockAt: actingClock(), asksForMessage: asksForMessage)
        // Anything the user gives now, a message above all, ends the request for a message; Stop says it in its own line
        if route != .stop { messageAsk = nil }
        pressLineToSpeak = spokenAtPress
        if pendingBar.superlayer == nil {
            pendingBar.anchorPoint = .zero
            pendingBar.zPosition = 10
            box.layer?.addSublayer(pendingBar)
        }
        pendingBar.removeAllAnimations()
        pendingBar.opacity = 1
        updatePending()
        refresh()
    }

    /// Say on the bar, and to VoiceOver, that an input never left the HUD: its file could not be written.
    ///
    /// Why it exists: a press whose line could not be appended was shown as sent and its card hidden, and
    /// the answer was gone without a word (issue 71, point 4). Called by every control whose press goes to
    /// the session, when {@link appendLine} or the answer file says it was not written; the control stays
    /// as it was, so the user can press it again.
    ///
    /// @param label - The words on the pressed control.
    func noteNotSent(_ label: String) {
        pendingInput = PendingInput(label: label, route: .message, at: Date(), clockAt: actingClock(), notSent: true)
        pendingBar.removeAllAnimations()
        pendingBar.removeFromSuperlayer()
        announce(notSentLine(label))
        refresh()
    }

    /// The bar's line for an input that never left the HUD.
    private func notSentLine(_ label: String) -> String {
        "「\(label)」を送れませんでした。\(agentIdentity.app) には届いていません"
    }

    /// Drop an in-flight stop progress bar when the user explicitly clears the stop.
    func clearPendingStop() {
        guard pendingInput?.route == .stop else { return }
        pendingInput = nil
        pendingBar.removeAllAnimations()
        pendingBar.removeFromSuperlayer()
    }

    /// Status line while an input is on its way or waits for the agent's reaction, or for the 6 s after it could not
    /// be written, with the symbol that goes before it (nil = nothing pending, or a stop: the stopped bar says it all).
    func pendingStatus() -> BarLine? {
        guard let pending = pendingInput, pending.done == nil, pending.route != .stop else { return nil }
        if pending.notSent { return ("exclamationmark.triangle.fill", .systemOrange, notSentLine(pending.label)) }
        if pending.delivered != nil {
            return ("tray.and.arrow.down.fill", .labelColor, "「\(pending.label)」が \(agentIdentity.app) に届きました。応答を待っています…")
        }
        // Long on its way: the session is probably busy with something that cannot be interrupted
        if Date().timeIntervalSince(pending.at) > 20 {
            return ("exclamationmark.triangle.fill", .systemOrange,
                    "「\(pending.label)」がまだ届いていません（セッションが別の処理中かもしれません。チャットも確認してください）")
        }
        return ("paperplane.fill", .labelColor, "「\(pending.label)」を送信中…")
    }

    /// The line of the input on its way ({@link HUD.pendingStatus}), with the time since its press on the HUD's clock.
    ///
    /// Called by {@link HUD.refresh}: while the user types, the line stands over the typing line for the first 4 s
    /// after the press ({@link BarLineRule.line}).
    func pressLine() -> BarPressLine<BarLine>? {
        guard let line = pendingStatus(), let pending = pendingInput else { return nil }
        return BarPressLine(line: line, secondsSincePress: actingClock() - pending.clockAt)
    }

    /// The line that asks for the user's message after 中断 of a reading card, with the time since the press; nil while
    /// there is no request.
    ///
    /// Called by {@link HUD.refresh} on every tick. A narration written after the press ends the request here: the agent
    /// speaks again, and its line says what happens now.
    func messageAskLine() -> BarPressLine<BarLine>? {
        guard let ask = messageAsk else { return nil }
        if let narrated = mtime(narrationStampPath), narrated > ask.at {
            messageAsk = nil
            return nil
        }
        let text = BarLineRule.messageAskText(label: ask.label, agent: agentIdentity.app,
                                              summon: Shortcut(packed: settings.value("mirror.summonKey"))?.display)
        return BarPressLine(line: ("tray.and.arrow.down.fill", .labelColor, text), secondsSincePress: actingClock() - ask.clockAt)
    }

    /// Advance the delivery progress: has the session taken the input, has the agent reacted, how far
    /// is the bar. Called about thirty times a second; returns at once when nothing is pending.
    func updatePending() {
        guard var pending = pendingInput else { return }
        let now = Date()
        // Nothing travels: the line stays for 6 s, then the bar goes back to the agent's line
        if pending.notSent {
            if now.timeIntervalSince(pending.at) > 6 {
                pendingInput = nil
                refresh()
            }
            return
        }
        /// True when a file was written after the press.
        func written(_ path: String) -> Bool { mtime(path).map { $0 > pending.at } ?? false }
        let stageBefore = (pending.delivered != nil, pending.done != nil)

        if pending.delivered == nil {
            let harness = (try? String(contentsOfFile: bridgeHarnessPath, encoding: .utf8))?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let isAntigravity = harness == "antigravity"
            let taken: Bool
            switch pending.route {
            // The waiting process takes the answer file away when it has read it
            case .answer: taken = askAnswerOut.map { !exists($0.path) } ?? true
            // Under Antigravity, transcript sync rewrites feed.jsonl on every tool call, so only a matching
            // bridge/ack proves delivery; Claude Code keeps the legacy feedPath fallback.
            case .message:
                if isAntigravity {
                    let ack = readFileSnapshot(bridgeAckPath)
                    taken = BridgeAckRule.matches(
                        ackData: ack?.data,
                        ackMtime: ack?.mtime,
                        since: pending.at,
                        expectedKind: BridgeAckRule.expectedAckKind(isStop: false)
                    )
                } else {
                    taken = written(bridgeAckPath) || written(feedPath)
                }
            case .stop:
                if isAntigravity {
                    let ack = readFileSnapshot(bridgeAckPath)
                    taken = BridgeAckRule.matches(
                        ackData: ack?.data,
                        ackMtime: ack?.mtime,
                        since: pending.at,
                        expectedKind: BridgeAckRule.expectedAckKind(isStop: true)
                    ) || modBusy == false
                } else {
                    taken = written(bridgeAckPath) || written(feedPath) || modBusy == false
                }
            }
            if taken {
                pending.delivered = now
                // 中断 of a reading card: the agent was told to ask nothing and wait, so from here the bar asks for the
                // user's message, and the press is done (its progress line fills and goes)
                if pending.asksForMessage {
                    messageAsk = MessageAsk(label: pending.label, clockAt: pending.clockAt, at: pending.at)
                    pending.done = now
                }
            }
        }
        if let delivered = pending.delivered, pending.done == nil {
            if modBusy == true { pending.sawBusy = true }
            let reacted: Bool
            switch pending.route {
            // A stop is done when the turn is over (or was never running)
            case .stop: reacted = modBusy != true
            // The agent called a tool or narrated, or its turn ended after answering in the chat
            default:
                reacted = written(toolAtPath) || written(statusPath) || written(actionStampPath) || written(narrationStampPath)
                    || (pending.sawBusy && modBusy == false)
                    || (modBusy == nil && now.timeIntervalSince(delivered) > 3)
            }
            if reacted { pending.done = now }
        }
        // Nothing came of it for two minutes: stop showing it
        if pending.done == nil, now.timeIntervalSince(pending.at) > 120 { pending.done = now }

        // The bar creeps while waiting (toward 60% on the way, toward 95% once taken) and fills at the reaction
        let width = box.bounds.width
        var progress: CGFloat
        if pending.done != nil {
            progress = 1
        } else if let delivered = pending.delivered {
            progress = 0.6 + 0.35 * (1 - CGFloat(exp(-now.timeIntervalSince(delivered) / 3.0)))
        } else {
            progress = 0.6 * (1 - CGFloat(exp(-now.timeIntervalSince(pending.at) / 1.2)))
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        pendingBar.frame = CGRect(x: 0, y: 0, width: width * progress, height: 4)
        let late = pending.delivered == nil && now.timeIntervalSince(pending.at) > 20
        // One colour for the way there and for the wait (the line's symbol and words tell the stage);
        // the explainer's green means the explainer
        pendingBar.backgroundColor = (late ? NSColor.systemOrange : primaryFill).hudCG
        CATransaction.commit()

        if let done = pending.done {
            // Full for a moment, then gone
            let since = now.timeIntervalSince(done)
            pendingBar.opacity = Float(max(0, 1 - max(0, since - 0.25) / 0.45))
            if since > 0.7 {
                pendingInput = nil
                pendingBar.removeFromSuperlayer()
                refresh()
                return
            }
        }
        pendingInput = pending
        // The status text follows each stage as it is reached, not at the next slow tick
        if stageBefore != (pending.delivered != nil, pending.done != nil) { refresh() }
    }
}
