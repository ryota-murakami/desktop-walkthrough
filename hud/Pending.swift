// Delivery progress of the HUD: after the user presses a button (an answer, a feedback button, stop)
// or sends a message, the bar shows that the input is on its way, that the session took it, and it
// goes away once the agent has visibly reacted; or, when its file could not be written or the Bridge gave its
// delivery up, that it was not sent. Methods of the HUD class; stored state is in HUD.swift.
import AppKit
import Darwin
import QuartzCore

/// Read a file's contents and modification time from the same open file descriptor so an atomic
/// rename by another writer cannot pair old bytes with a newer file's mtime.
func readFileSnapshot(_ path: String) -> (data: Data, mtime: Date)? {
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

/// The bar and Stop read the PID while a background wait runs its prepared command.
/// A process that exited without removing its marker cannot keep the Stop button on.
func preparedStepIsActing() -> Bool {
    let path = "\(bridgeDir)/acting"
    guard exists(path), let text = try? String(contentsOfFile: path, encoding: .utf8),
          let pid = pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines)), pid > 1 else { return false }
    return kill(pid, 0) == 0
}

/// Written by the bridge mod after it handed a HUD message or a stop to the session: `{"kind", "at"}`.
let bridgeAckPath = "\(bridgeDir)/ack"
/// Written by the Claude Code Bridge after it gave a HUD message up (five tries): `{"kind": "inbox-failed", "at",
/// "text", "card"}`. A file of its own: the ack of the message behind it would write over it at once (issue 126).
let bridgeInboxFailedPath = "\(bridgeDir)/inbox-failed.json"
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
    let id: AskNotificationRule.InputID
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
    /// When the session took the input (nil = still on its way).
    var delivered: Date?
    /// True once a turn was seen running after the delivery: its end then counts as the reaction.
    var sawBusy = false
    /// When the agent reacted (nil = not yet); the bar fades out from then.
    var done: Date?
    /// True when the input could not be written for the session ({@link HUD.noteNotSent}): nothing travels,
    /// and the bar says so for a few seconds.
    var notSent = false
    /// For a line in the Bridge's inbox: where it ends there ({@link SentInput.inboxEnd}). The ack that counts
    /// as its delivery says that the Bridge has read that far; nil when the input is no such line.
    var inboxEnd: Int?
    /// Only a typed Prompt gives its delivery line to an Answer. Card presses also use the inbox.
    var isPrompt = false
}

/// An input whose line this HUD wrote into the Bridge's inbox.
///
/// Why it exists: the Bridge names a line of the inbox by where it ends, in its ack and in its record of a
/// delivery it gave up. This says which input that line was: what the bar called it, what the user had written
/// (the line may carry a Playground reminder behind it), and which mark the line used up. Created by
/// {@link HUD.rememberSent}; read by {@link HUD.notePending} and {@link HUD.noteFailedDeliveries}.
struct SentInput {
    /// The text of the line.
    let inboxText: String
    /// Where the line ends in the inbox: the file's offset right behind it.
    let inboxEnd: Int
    /// What the user wrote in the Input box; nil for a press on a card.
    let userText: String?
    /// The words the bar shows for the input ("メッセージ", or a button's words).
    let label: String
    /// When it was sent: the time {@link HUD.notePending} got for it.
    let at: Date
    /// The contents of `ask-playground` that the line used up as its reminder; nil when it carried none.
    let playgroundMark: String?
}

extension HUD {
    // MARK: delivery progress

    /// Start showing that an input is on its way. Called by every control whose press goes to the session.
    ///
    /// @param label - The words on the pressed control (shown back to the user).
    /// @param route - How it travels (decides what counts as "arrived").
    /// @param at - Timestamp captured before publishing the input so an immediate ack is not rejected as stale.
    /// @param byUser - False when the HUD sends on its own (an answer taken back from a `dw` that ended): the line
    ///   of a delivery that was given up then stays, since the user did nothing that answers it.
    /// @param answerID - Keep the card id when an answer changes from the waiter to the inbox.
    func notePending(_ label: String, route: PendingInput.Route, at: Date = Date(), byUser: Bool = true,
                     answerID: String? = nil) {
        pendingPressID &+= 1
        let id = answerID.map(AskNotificationRule.InputID.answer) ?? .press(pendingPressID)
        if byUser { latestPress = id }
        pendingInput = PendingInput(id: id, label: label, route: route, at: at)
        // A line of the inbox is known by where it ends: remembered for this very send a moment ago
        if route == .message, let sent = sentInputs.last(where: { $0.at == at }) {
            pendingInput?.inboxEnd = sent.inboxEnd
            pendingInput?.isPrompt = sent.userText != nil
        }
        // The line of an earlier delivery that was given up makes way for the input the user has just sent; not
        // for a Stop, which sends nothing in its place
        if byUser, route != .stop { notDeliveredNotice = nil }
        if pendingBar.superlayer == nil {
            pendingBar.anchorPoint = .zero
            pendingBar.zPosition = 10
            box.layer?.addSublayer(pendingBar)
        }
        pendingBar.removeAllAnimations()
        pendingBar.opacity = 1
        updatePending()
        // A late delivery already runs at the beginning of refresh.
        if byUser { refresh() }
    }

    /// Say on the bar, and to VoiceOver, that an input never left the HUD: its file could not be written.
    ///
    /// Why it exists: a press whose line could not be appended was shown as sent and its card hidden, and
    /// the answer was gone without a word (issue 71, point 4). Called by every control whose press goes to
    /// the session, when {@link appendLine} or the answer file says it was not written; the control stays
    /// as it was, so the user can press it again.
    ///
    /// @param label - The words on the pressed control.
    /// @param answerID - A retry keeps the original card id until delivery succeeds.
    func noteNotSent(_ label: String, answerID: String? = nil) {
        pendingPressID &+= 1
        let id = answerID.map(AskNotificationRule.InputID.answer) ?? .press(pendingPressID)
        latestPress = id
        pendingInput = PendingInput(id: id, label: label, route: .message, at: Date(), notSent: true)
        pendingBar.removeAllAnimations()
        pendingBar.removeFromSuperlayer()
        announce(answerID == nil ? NavigationRule.notSent(label) : NavigationRule.retrying(label))
        // Let the next scheduled refresh retry the answer, without recursing here.
        if answerID == nil { refresh() }
    }

    /// Remember an input whose line is in the inbox, for the case that the Bridge gives its delivery up.
    ///
    /// Called by every control that writes a line into the inbox, right after the line is written.
    ///
    /// @param label - The words the bar shows for the input.
    /// @param inboxText - The text of the line.
    /// @param inboxEnd - Where the line ends in the inbox ({@link appendedLineEnd}).
    /// @param userText - What the user wrote in the Input box; nil for a press on a card.
    /// @param playgroundMark - The contents of `ask-playground` the line used up; nil when it carried no reminder.
    /// @param at - When it was sent: the time {@link notePending} gets for it.
    func rememberSent(_ label: String, inboxText: String, inboxEnd: Int, userText: String? = nil, playgroundMark: String? = nil, at: Date) {
        sentInputs.append(SentInput(inboxText: inboxText, inboxEnd: inboxEnd, userText: userText, label: label, at: at,
                                    playgroundMark: playgroundMark))
        if sentInputs.count > 20 { sentInputs.removeFirst(sentInputs.count - 20) }
    }

    /// Look for a delivery the Bridge gave up, and say it of the input it names (issue 126).
    ///
    /// Why it exists: a message that begins with `/` was tried five times and dropped, the bar said it had
    /// arrived, and the text was gone from the box. The look is made whatever is on its way: any row the feed got
    /// during the tries may have counted as the delivery already, and by the fifth try another input may be the
    /// one the bar follows. The record lists the deliveries given up so far: each is said once, since its input
    /// is forgotten when it is said, and one that names no input of this HUD (another walkthrough's, an earlier
    /// run's) is passed over. Called by {@link updatePending}, about thirty times a second: the file is read
    /// only when it was written since the last look.
    func noteFailedDeliveries() {
        guard !sentInputs.isEmpty, let writtenAt = mtime(bridgeInboxFailedPath) else { return }
        if let seen = failedRecordSeen, writtenAt <= seen { return }
        // A record that is half written is read again at the next look
        guard let record = readFileSnapshot(bridgeInboxFailedPath),
              let failed = BridgeAckRule.failedDeliveries(recordData: record.data) else { return }
        failedRecordSeen = record.mtime
        for delivery in failed {
            let sent = sentInputs.map { (inboxText: $0.inboxText, inboxEnd: $0.inboxEnd, at: $0.at) }
            guard let index = BridgeAckRule.sentInput(named: delivery, among: sent) else { continue }
            noteNotDelivered(sentInputs.remove(at: index))
        }
    }

    /// Say on the bar, and to VoiceOver, that the Bridge could not hand an input to the session, put a typed
    /// message back into the Input box, and put back the Playground mark its line used up (issue 126).
    ///
    /// The line stays for 6 s ahead of whatever else is on its way: another input sent since keeps its own
    /// progress and shows it afterwards. Called by {@link noteFailedDeliveries}.
    ///
    /// @param input - The input the Bridge gave up.
    func noteNotDelivered(_ input: SentInput) {
        // The input the bar follows is this one: nothing travels any more
        if let pending = pendingInput, pending.route == .message, pending.inboxEnd == input.inboxEnd {
            pendingInput = nil
            pendingBar.removeAllAnimations()
            pendingBar.removeFromSuperlayer()
        }
        let restored = input.userText.map { inputBox.restoreUnsent($0, inboxEnd: input.inboxEnd) }
        let text = NavigationRule.failed(input.label, restored: restored)
        notDeliveredNotice = (text: text, at: Date())
        // The reminder the line carried never arrived: the next Prompt or answer carries it. A mark written since
        // is a newer press and stays
        if let mark = input.playgroundMark, !exists(askPlaygroundPath) {
            try? mark.write(toFile: askPlaygroundPath, atomically: true, encoding: .utf8)
        }
        announce(text)
        refresh()
    }

    /// The status of an input that never left the HUD, or that the Bridge gave up, for the 6 s its line shows;
    /// nil otherwise.
    ///
    /// Called by {@link pendingStatus}, and by {@link HUD.refresh} ahead of the typing line and of the stopped
    /// line: a press on a card takes no keyboard from the Mirror's Input box, so `typing` is still on when the
    /// press fails, and a message sent to go on after a Stop is given up while Stop is on.
    func notSentStatus() -> (symbol: String?, tint: NSColor, text: String)? {
        if let notice = notDeliveredNotice {
            return ("exclamationmark.triangle.fill", .systemOrange, notice.text)
        }
        guard let pending = pendingInput, pending.notSent else { return nil }
        let text: String
        switch pending.id {
        case .answer: text = NavigationRule.retrying(pending.label)
        case .press: text = NavigationRule.notSent(pending.label)
        }
        return ("exclamationmark.triangle.fill", .systemOrange, text)
    }

    /// Drop an in-flight stop progress bar when the user explicitly clears the stop.
    func clearPendingStop() {
        guard pendingInput?.route == .stop else { return }
        pendingInput = nil
        pendingBar.removeAllAnimations()
        pendingBar.removeFromSuperlayer()
    }

    /// Status line while an input is on its way or waits for the agent's reaction, with the symbol
    /// that goes before it (nil = nothing pending, or a stop: the stopped bar says it all).
    func pendingStatus() -> (symbol: String?, tint: NSColor, text: String)? {
        // First: a delivery that was given up is said also when nothing, or another input, is on its way
        if let notSent = notSentStatus() { return notSent }
        guard let pending = pendingInput, pending.done == nil, pending.route != .stop else { return nil }
        if pending.delivered != nil {
            return ("tray.and.arrow.down.fill", .labelColor, NavigationRule.delivered(pending.label, app: agentIdentity.app))
        }
        // Long on its way: the session is probably busy with something that cannot be interrupted
        if Date().timeIntervalSince(pending.at) > 20 {
            return ("exclamationmark.triangle.fill", .systemOrange,
                    NavigationRule.late(pending.label))
        }
        return ("paperplane.fill", .labelColor, NavigationRule.sending(pending.label))
    }

    /// Advance the delivery progress: has the Bridge given a delivery up, has the session taken the input, has
    /// the agent reacted, how far is the bar. Called about thirty times a second; with nothing sent and nothing
    /// pending it returns at once.
    func updatePending() {
        // The ack is read before the list of failed deliveries. The Bridge writes the list first and the ack
        // after it, so the list this look reads next holds every failure the ack reaches past. Read the other
        // way round, a list and an ack that are both written between the two reads would show 届きました for
        // one look (issue 140)
        let followsAMessage = pendingInput.map { $0.route == .message && $0.delivered == nil && !$0.notSent } ?? false
        let messageAck = followsAMessage ? readFileSnapshot(bridgeAckPath) : nil
        noteFailedDeliveries()
        let now = Date()
        // The line of a delivery that was given up stays for 6 s, then the bar goes back to what it showed
        if let notice = notDeliveredNotice, now.timeIntervalSince(notice.at) > 6 {
            notDeliveredNotice = nil
            refresh()
        }
        guard var pending = pendingInput else { return }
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
            case .answer: taken = !askAnswersOut.contains { pending.id.belongsToAnswer($0.cardID) }
            // Only the Bridge's ack of a message proves that it handed the line over, on both harnesses, and only
            // an ack that says the Bridge has read through this very line. The feed gets rows for other reasons
            // (the conversation's own, and the row of a delivery that was given up), and a new row was once taken
            // for the delivery: the bar said that a dropped message had arrived (issue 126)
            case .message:
                taken = BridgeAckRule.matches(
                    ackData: messageAck?.data,
                    ackMtime: messageAck?.mtime,
                    since: pending.at,
                    expectedKind: BridgeAckRule.expectedAckKind(isStop: false),
                    through: pending.inboxEnd
                )
            // Under Antigravity, transcript sync rewrites feed.jsonl on every tool call, so only a matching
            // bridge/ack proves that a stop was taken; Claude Code keeps the feed's row of the stop as well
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
            if taken { pending.delivered = now }
        }
        if let delivered = pending.delivered, pending.done == nil {
            if modBusy == true { pending.sawBusy = true }
            let reacted: Bool
            switch pending.route {
            // A background step can still be running after the model turn ends.
            case .stop: reacted = modBusy != true && !preparedStepIsActing()
            // The agent called a tool or narrated, or its turn ended after answering in the chat
            default:
                reacted = written(toolAtPath) || written(statusPath) || written(actionStampPath) || written(narrationStampPath) || written(askPath)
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

extension HUD {
    /// Show only the current card's receipt or an idle turn newer than narration.
    /// HUD.refresh calls this after reading the card and the Bridge's activity together.
    func navigationReceipt(after status: Date?, activity: Activity, shortcut: String?) -> String? {
        guard askID.isEmpty, !exists(askPath), !exists(demonstrationPath) else { return nil }
        // A --then command can outlive its agent turn without taking the Mac.
        if preparedStepIsActing() { return NavigationRule.preparedStep }
        let stamp = status ?? .distantPast
        let path = "\(bridgeDir)/answered.json"
        var receipt: (date: Date, line: String)?
        if let when = mtime(path), when > stamp, Date().timeIntervalSince(when) < 20,
           let data = FileManager.default.contents(atPath: path),
           let item = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let id = item["id"] as? String, !id.isEmpty,
           id == (try? String(contentsOfFile: "\(bridgeDir)/status-card", encoding: .utf8)),
           let label = item["label"] as? String {
            receipt = (when, NavigationRule.answered(label, paused: item["paused"] as? Bool == true))
        }
        // No invitation during a live handover, between tools, or while the state file is absent.
        guard activity == .waiting, modBusy == false, lastToolRunning != true,
              pendingInput == nil || pendingInput?.done != nil,
              let raw = try? String(contentsOfFile: "\(bridgeDir)/idle-since", encoding: .utf8),
              let ms = Double(raw), ms.isFinite,
              ms > max(stamp, receipt?.date ?? .distantPast).timeIntervalSince1970 * 1000 else { return receipt?.line }
        if let line = try? String(contentsOfFile: askWaiterPath, encoding: .utf8),
           let waiter = AskNotificationRule.waiter(contents: line), kill(waiter.pid, 0) == 0 { return nil }
        return NavigationRule.waitingIdle(shortcut)
    }
}
