// Delivery and reading of Prompts in the Mirror. The Bridge owns reply blocks.
// The HUD owns the local echo, pages shown, read receipts and the one arrival signal.
import AppKit

private typealias Fields = [String: Any]

/// Read complete Bridge documents only. A concurrent write retries on the next refresh.
private func answerFields(_ path: String) -> Fields? {
    guard let data = FileManager.default.contents(atPath: path) else { return nil }
    return try? JSONSerialization.jsonObject(with: data) as? Fields
}

/// One inbox line with both byte boundaries. A failed delivery names its end, a reply its start.
private struct SentPrompt {
    let id: Int
    let end: Int
    let text: String
    let at: Double
}

/// Durable HUD actions. Stored separately from mirror-live.json, which the Bridge rewrites.
private struct AnswerReceipts: Codable {
    var generation = ""
    var read = Set<Int>()
    var closed = Set<Int>()
    var signalled = Set<Int>()
    var replied = Set<Int>()
    var legacy = Set<Int>()
    var shown = [Int: [String: String]]()
    var acknowledged = 0
    /// The Bridge can advance inbox.offset after delivery. Older receipts lack this field.
    var startOffset: Int?
}

/// The Mirror's view of the current walkthrough. The HUD polls it even with the Mirror off.
final class Answers {
    private var receipts = AnswerReceipts()
    private let path = "\(bridgeDir)/answer-receipts.json"
    private var ownerStamp: Date?
    private var ownerID = ""
    private var initialInboxSize: Int?
    private var offset = 0
    private var prompts: [SentPrompt] = []
    private var failed = Set<Int>()
    private var answers: [Fields] = []
    private var liveStamp: Date?
    private var inboxStamp: Date?
    private var receiptStamp: Date?
    private var failedStamp: Date?
    private var disconnected: Date?
    private var legacyBridge = false
    private var restoredInboxOffset = 0
    private var order = 0
    private var selected: Int?
    private var lastData: Data?
    private var lastSound = Date.distantPast
    private var dirty = false
    private var refreshDue = true
    private var reconsider = Date.distantFuture
    private var surfaceStamp = ""
    private var retrying = Set<Int>()
    private var preparingSince = Date.distantPast
    private var arrivedSince = Date.distantPast
    private(set) var preparing = [Int]()
    private(set) var unread = [Int]()
    private(set) var visible = Set<Int>()
    private(set) var progress = ""
    private(set) var arrival = ""
    /// A deliberate Answer press keeps the Mirror visible until the chat leaves the front.
    var revealedOverChat = false

    /// Route the optional sound through a replaceable closure for an acting check in a muted VM.
    var sound: ((String) -> Void)?

    /// The bar gives a newer sentence priority. The capsule remains until explicitly read.
    func sentence(after written: Date, pendingPrompt: Date?) -> String? {
        // Compare with the receipt at inbox precision. The HUD captures sub-millisecond send times.
        let sent = pendingPrompt.map {
            Date(timeIntervalSince1970: ($0.timeIntervalSince1970 * 1000).rounded(.down) / 1000)
        } ?? .distantPast
        if progressIsNewer, preparingSince > written, preparingSince >= sent { return progress }
        if !unread.isEmpty, arrivedSince > written, arrivedSince >= sent { return arrival }
        return nil
    }

    /// Show the new question on both surfaces while the older Answer keeps its button.
    var progressIsNewer: Bool {
        !preparing.isEmpty && (unread.isEmpty || preparingSince > arrivedSince)
    }

    /// A new owner starts at inbox.offset. A HUD restart in this walkthrough keeps read receipts.
    private func anchor(_ stamp: Date?) {
        ownerStamp = stamp
        revealedOverChat = false
        let sid =
            (try? String(contentsOfFile: mirrorOwnerPath, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)) ?? ""
        ownerID = sid
        let name = sid + ":" + String(stamp?.timeIntervalSince1970 ?? 0)
        receipts = AnswerReceipts(generation: name)
        if let data = FileManager.default.contents(atPath: path),
            let past = try? JSONDecoder().decode(AnswerReceipts.self, from: data), past.generation == name
        {
            receipts = past
        }
        dirty = false
        initialInboxSize = nil
        offset = max(0, receipts.startOffset ?? 0)
        prompts = []
        answers = []
        failed = []
        selected = nil
        retrying = []
        inboxStamp = nil
        liveStamp = nil
        receiptStamp = nil
        failedStamp = nil
        disconnected = nil
        legacyBridge = false
        restoredInboxOffset = 0
        lastSound = .distantPast
        refreshDue = true
    }

    /// Find this Walkthrough's first byte on refresh or before submitPrompt appends its first line.
    /// Keep the original file size across read errors so a retry still sees that Prompt.
    func prepareInbox() {
        let owner = mtime(mirrorOwnerPath)
        if owner != ownerStamp || receipts.generation.isEmpty { anchor(owner) }
        guard receipts.startOffset == nil else { return }
        if initialInboxSize == nil {
            var info = stat()
            if lstat(inboxPath, &info) == 0 {
                guard (info.st_mode & S_IFMT) == S_IFREG else { return }
                initialInboxSize = Int(info.st_size)
            } else if errno == ENOENT {
                initialInboxSize = 0
            } else { return }
        }
        guard let size = initialInboxSize else { return }
        let data: Data
        do { data = try Data(contentsOf: URL(fileURLWithPath: "\(bridgeDir)/inbox.offset")) }
        catch CocoaError.fileReadNoSuchFile { data = Data() }
        catch { return }
        // The Bridge skips earlier Prompts when dw start could not publish a valid offset.
        let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        if text.utf8.allSatisfy({ (48...57).contains($0) }), let start = Int(text), start <= size {
            offset = start
        } else {
            offset = size
        }
        receipts.startOffset = offset
        dirty = owner != nil
        refreshDue = true
    }

    /// Read only new complete lines. A prompt appears on send, before the next 100 ms Bridge poll.
    private func readInbox() {
        let stamp = mtime(inboxPath)
        guard stamp != inboxStamp, let handle = FileHandle(forReadingAtPath: inboxPath) else { return }
        defer { try? handle.close() }
        guard let size = try? handle.seekToEnd() else { return }
        if size < offset { return }
        do {
            try handle.seek(toOffset: UInt64(offset))
            let data = try handle.readToEnd() ?? Data()
            var i = data.startIndex
            for end in data.indices where data[end] == 10 {
                let id = offset
                offset += end - i + 1
                defer { i = end + 1 }
                guard let line = try? JSONSerialization.jsonObject(with: data[i..<end]) as? Fields,
                    line["card"] as? Bool != true, let text = (line["typed"] ?? line["text"]) as? String
                else { continue }
                let at = line["at"] as? Double ?? (stamp ?? Date()).timeIntervalSince1970 * 1000
                prompts.append(SentPrompt(id: id, end: offset, text: text, at: at))
                selected = nil
                refreshDue = true
            }
            if prompts.count > 400 { prompts.removeFirst(prompts.count - 400) }
            if i == data.endIndex { inboxStamp = stamp }
        } catch { return }
    }

    /// Advance the receipt and reply snapshots independently. A Stop ack never erases delivery.
    private func readDocuments() {
        let ack = mtime(bridgeAckPath)
        if ack != receiptStamp, let record = answerFields(bridgeAckPath) {
            if record["kind"] as? String == "inbox", let end = record["offset"] as? Int, end > receipts.acknowledged {
                receipts.acknowledged = end
                dirty = true
                refreshDue = true
            }
            receiptStamp = ack
        }
        let failures = mtime(bridgeInboxFailedPath)
        if failures != failedStamp, let list = answerFields(bridgeInboxFailedPath)?["failed"] as? [Fields] {
            failed.formUnion(list.compactMap { $0["offset"] as? Int })
            failedStamp = failures
            refreshDue = true
        }
        let stamp = mtime(mirrorLivePath)
        if stamp != liveStamp, let live = answerFields(mirrorLivePath), (stamp ?? .distantPast) >= (ownerStamp ?? .distantPast) {
            // The previous Bridge can finish an asynchronous write just after the owner changes.
            if let writer = live["answerOwner"] as? String, let ownerStamp {
                guard writer.hasPrefix(ownerID + ":"),
                    let ms = Double(writer.dropFirst(ownerID.count + 1)),
                    abs(ms - ownerStamp.timeIntervalSince1970 * 1000) < 1
                else { return }
            }
            let incoming = live["answers"] as? [Fields]
            let restored = live["restoredInboxOffset"] as? Int ?? 0
            let changed = restored != restoredInboxOffset || liveStamp == nil || legacyBridge != (incoming == nil)
                || !NSArray(array: answers).isEqual(to: incoming ?? [])
            restoredInboxOffset = restored
            answers = incoming ?? []
            legacyBridge = incoming == nil
            liveStamp = stamp
            if changed { refreshDue = true }
        }
    }

    /// Check the saved page again on a press, even if the Mirror still displays an earlier index.
    private func linkedPage(_ key: String, hud: HUD, onPress: Bool = false) -> Int? {
        let parts = key.split(separator: ":")
        guard hud.explainer.isOn, parts.count == 3, parts[0] == "page", let n = Int(parts[1]),
            hud.explainer.answerPageKey(n, onPress: onPress) == key else { return nil }
        return n
    }

    /// A page or kept Note is related material only within the interval the Bridge reported.
    private func surfaces(_ hud: HUD) -> [(String, String, Date)] {
        var shown: [(String, String, Date)] = []
        if hud.explainer.isOn, hud.explainer.shown > 0, let stamp = mtime(explainIndexPath),
            let key = hud.explainer.answerPageKey(hud.explainer.shown) {
            let page = hud.explainer.shown
            shown.append((key, "ページ \(page) を開く", stamp))
        }
        for note in hud.notePanel.rows where note.kept && settings.isOn("note.on") {
            if let stamp = mtime("\(noteKeptDir)/\(note.id).json") {
                shown.append(("note:" + note.id, "Note「\(note.title.prefix(12))」を開く", stamp))
            }
        }
        return shown
    }

    /// Update durable state before sending any sound or notification. Mirrors the page protocol.
    func refresh(_ hud: HUD, now: Date = Date()) {
        prepareInbox()
        if receipts.startOffset != nil { readInbox() }
        if !prompts.isEmpty {
            readDocuments()
            // A dead owner can leave a readable busy state for the HUD's entire grace period.
            if hud.modBusy == nil || hud.ownerGoneSince != nil {
                if disconnected == nil {
                    disconnected = now
                    reconsider = min(reconsider, now.addingTimeInterval(120))
                }
            } else if disconnected != nil {
                disconnected = nil
                refreshDue = true
            }
        }
        let stamp =
            "\(mtime(explainIndexPath)?.timeIntervalSince1970 ?? 0)/\(mtime(noteKeptDir)?.timeIntervalSince1970 ?? 0)/\(hud.explainer.shown)/\(hud.explainer.isOn)/\(settings.isOn("note.on"))"
        if surfaceStamp != stamp {
            surfaceStamp = stamp
            refreshDue = true
        }
        if legacyBridge, !preparing.isEmpty, hud.modBusy == false { refreshDue = true }
        if refreshDue || now >= reconsider { build(hud, now: now) }
        // The web process can reload independently of the HUD.
        if let data = lastData { hud.mirrorPage.updateAnswers(data) }
    }

    /// Join by byte id, never by the words of a Prompt. Repeated questions stay separate.
    private func build(_ hud: HUD, now: Date) {
        refreshDue = false
        reconsider = .distantFuture
        var delivery = [Int: String]()
        // A grouped Answer can outlive its first local echo. Keep the Bridge's groups
        // within this walkthrough's complete inbox records, even after the 400-row trim.
        var views = answers.filter { containsAnswer($0["id"] as? Int) }
        var seen = Set<Int>()
        let shown = surfaces(hud)
        let lost = disconnected.map { now.timeIntervalSince($0) >= 120 } ?? false
        // A later rebuild (such as the eight-second delivery warning) must not cancel this deadline.
        if let disconnected, !lost { reconsider = disconnected.addingTimeInterval(120) }
        for answer in views {
            for item in answer["items"] as? [Fields] ?? [] {
                if let id = item["id"] as? Int { seen.insert(id) }
            }
        }
        // The interval after publication and before delivery belongs to the HUD.
        for prompt in prompts
        where !seen.contains(prompt.id) && (receipts.legacy.contains(prompt.id) || !receipts.replied.contains(prompt.id)) {
            let at = Date(timeIntervalSince1970: prompt.at / 1000)
            let givenUp = failed.contains(prompt.end)
            let acked = prompt.end <= receipts.acknowledged
            let missing = !legacyBridge && prompt.end <= restoredInboxOffset
            // A later Answer can follow a missed live write. Keep recovery available until eviction.
            if !givenUp && !legacyBridge && (missing ? answers.count >= 5 : acked),
                prompt.id < (answers.first?["id"] as? Int ?? 0) { continue }
            var item: Fields = [
                "kind": "prompt", "id": prompt.id, "text": String(prompt.text.prefix(2000)),
                "deliveredAt": prompt.at, "sentAt": prompt.at,
            ]
            var answer: Fields = ["id": prompt.id]
            if givenUp {
                answer["state"] = "failed"
            } else if missing {
                // The Bridge saves its cursor before the ack. A control ack can also replace it.
                answer["state"] = "lost"
            } else if !acked {
                answer["state"] = "sending"
            } else if legacyBridge {
                let since = receiptStamp ?? at
                let idle = hud.modBusy == false && (mtime(statePath) ?? .distantPast) >= since
                let waiting =
                    (mtime(toolClassPath) ?? .distantPast) >= since
                    && (try? String(contentsOfFile: toolClassPath, encoding: .utf8)) == "waiting"
                if idle || waiting || (mtime(dialogPath) ?? .distantPast) >= since || shown.contains(where: { $0.2 >= since }) {
                    if receipts.legacy.insert(prompt.id).inserted { dirty = true }
                }
                if receipts.legacy.contains(prompt.id) {
                    item["readAt"] = prompt.at
                    answer["end"] = ["at": since.timeIntervalSince1970 * 1000, "reason": "turn"]
                }
            }
            answer["items"] = [item]
            views.append(answer)
        }
        views.sort { ($0["id"] as? Int ?? 0) < ($1["id"] as? Int ?? 0) }
        var list: [Fields] = []
        var arrivals = [Int]()
        preparing = []
        unread = []
        // Every Prompt needs a delivery line. Only the five reachable Answers may signal or show progress.
        visible = Set(views.compactMap { $0["id"] as? Int }.filter { !receipts.closed.contains($0) }.suffix(5))
        for var view in views {
            guard let id = view["id"] as? Int, let items = view["items"] as? [Fields],
                let first = items.first, let text = first["text"] as? String
            else { continue }
            let inPager = visible.contains(id)
            let end = view["end"] as? Fields
            let when = end?["at"] as? Double ?? .greatestFiniteMagnitude
            let sent = (first["sentAt"] as? Double ?? first["deliveredAt"] as? Double ?? 0) / 1000
            let elapsed = max(0, Int(now.timeIntervalSince1970 - sent))
            if let start = view["readAt"] as? Double {
                for (key, title, date) in shown
                where date.timeIntervalSince1970 * 1000 >= start && date.timeIntervalSince1970 * 1000 <= when {
                    if receipts.shown[id]?[key] == nil {
                        receipts.shown[id, default: [:]][key] = title
                        dirty = true
                    }
                }
            }
            let links = (receipts.shown[id] ?? [:]).compactMap { key, title -> [String: String]? in
                if key.hasPrefix("page:"), linkedPage(key, hud: hud) == nil { return nil }
                if key.hasPrefix("note:") && !shown.contains(where: { $0.0 == key }) { return nil }
                return ["key": key, "title": title]
            }.sorted { ($0["key"] ?? "") < ($1["key"] ?? "") }
            let replies = items.contains { $0["kind"] as? String == "reply" }
            let legacy = receipts.legacy.contains(id)
            var state = view["state"] as? String ?? ""
            var label = ""
            if state == "failed" {
                label = "⚠ \(AgentIdentity.app) に渡せませんでした"
            } else if end?["reason"] as? String == "stop" {
                state = "stopped"
                label = "停止しました（返事は途中までです）"
            } else if end != nil {
                if replies || !links.isEmpty || legacy {
                    state = "there"
                    label = legacy ? "\(AgentIdentity.label) が答えました（Mirror の Transcript にあります）" : "Answer が届きました"
                    if inPager && !receipts.read.contains(id) {
                        unread.append(id)
                        // Older unread Answers keep their place without dating a later arrival.
                        let arrived = Date(timeIntervalSince1970: when / 1000)
                        if unread.count == 1 || arrived > arrivedSince {
                            arrival = legacy ? label : "Answer が届きました：Mirror の Answers area"
                            arrivedSince = arrived
                        }
                    }
                    if inPager && receipts.signalled.insert(id).inserted {
                        dirty = true
                        arrivals.append(id)
                    }
                } else {
                    state = "empty"
                    label = "文章での返事はありません"
                }
            } else if state == "lost" {
                label = "Answer を復元できませんでした。チャットを確認してください"
            } else if lost {
                state = "lost"
                label = "\(AgentIdentity.app) との接続が切れました。チャットを確認してください"
            } else if state == "sending" {
                label = elapsed >= 8 ? "まだ届いていません（\(AgentIdentity.app) が別の処理中かもしれません）" : "送信中…"
                if elapsed < 8 { reconsider = min(reconsider, Date(timeIntervalSince1970: sent + 8)) }
            } else {
                state = replies ? "writing" : "preparing"
                label = replies ? "Answer を書いています…" : "Answer を準備中"
                if elapsed >= 30 { label += "（\(elapsed / 60) 分 \(elapsed % 60) 秒）" }
                if inPager {
                    reconsider = min(reconsider, now.addingTimeInterval(1))
                    preparing.append(id)
                }
                if inPager && preparing.count == 1 {
                    let short = String(text.prefix(16)).replacingOccurrences(of: "\n", with: " ") + (text.count > 16 ? "…" : "")
                    progress = (replies ? "Answer を書いています" : "質問の Answer を準備中") + "：「\(short)」"
                    let count = items.filter { $0["kind"] as? String == "prompt" }.count
                    if count > 1 { progress += " ほか \(count - 1) 件" }
                    preparingSince = Date(timeIntervalSince1970: sent)
                }
            }
            for item in items {
                guard let prompt = item["id"] as? Int else { continue }
                if state == "there" {
                    delivery[prompt] = inPager ? "回答済み・Mirror の Answers area" : "回答済み"
                    if receipts.replied.insert(prompt).inserted { dirty = true }
                } else if ["preparing", "writing"].contains(state) {
                    delivery[prompt] = item["readAt"] == nil ? "届きました" : "既読"
                } else {
                    delivery[prompt] = label
                }
            }
            guard inPager else { continue }
            view["shown"] = links
            view["label"] = label
            view["state"] = state
            view["unread"] = unread.contains(id)
            list.append(view)
        }
        let rows: [Fields] = prompts.map { p in
            // Closing or paging past an Answer must not turn a failed send into a delivery receipt.
            let fallback = failed.contains(p.end) ? "⚠ \(AgentIdentity.app) に渡せませんでした"
                : (receipts.replied.contains(p.id) ? "回答済み" : "届きました")
            return [
                "id": p.id, "at": p.at, "text": p.text,
                "delivery": delivery[p.id] ?? fallback,
            ]
        }
        var document: Fields = ["generation": receipts.generation, "prompts": rows, "answers": list]
        if let selected { document["show"] = ["id": selected, "request": order] }
        lastData = try? JSONSerialization.data(withJSONObject: document, options: .sortedKeys)
        if dirty {
            do {
                let data = try JSONEncoder().encode(receipts)
                try data.write(to: URL(fileURLWithPath: path), options: .atomic)
                dirty = false
            } catch {
                // Publish the Answer now, but retry the receipt before announcing it even once.
                receipts.signalled.subtract(arrivals)
                refreshDue = true
                return
            }
        }
        if let id = arrivals.first {
            if now.timeIntervalSince(lastSound) >= 3 {
                lastSound = now
                sound?("answer")
            }
            hud.pendingGiveBack = nil
            if !hudHidden { hud.announce("Answer が届きました") }
            if hudHidden {
                let group = list.first { $0["id"] as? Int == id }
                let question = (group?["items"] as? [Fields])?.first?["text"] as? String ?? ""
                hud.deliverDialogNotification(
                    DialogNotificationPayload(
                        dialogID: "answer:\(id)", title: "Answer が届きました",
                        question: String(question.prefix(16)), okLabel: "Answers area を開く", noLabel: "",
                        urgency: DialogNotificationRule.urgency(waiterAlive: false)))
            }
        }
    }

    /// Check the inbox bounds shared by the Bridge snapshot and its actions, including undo.
    private func containsAnswer(_ id: Int?) -> Bool {
        guard let id, let start = receipts.startOffset else { return false }
        return start <= id && id < offset
    }

    /// Only a deliberate interaction reads an Answer. Never take focus for a new reply.
    func select(_ id: Int) {
        order += 1
        selected = id
        if unread.contains(id) {
            receipts.read.insert(id)
            dirty = true
        }
        refreshDue = true
    }

    /// A page action names only an Answer and optionally a surface listed in it.
    func receive(_ message: [String: Any], hud: HUD) {
        guard let id = message["id"] as? Int, message["generation"] as? String == receipts.generation,
            let action = message["action"] as? String
        else { return }
        if action == "input" {
            if hud.mirror.isKeyWindow { hud.mirror.makeFirstResponder(hud.inputBox.textView) }
            return
        }
        let prompt = prompts.first { $0.id == id }
        guard prompt != nil || (containsAnswer(id) && answers.contains { $0["id"] as? Int == id }) else { return }
        switch action {
        case "read": if unread.contains(id) { receipts.read.insert(id) }
        case "close":
            receipts.closed.insert(id)
            receipts.read.insert(id)
        case "undo": receipts.closed.remove(id)
        case "restore":
            guard let prompt else { return }
            hud.showMirrorInput()
            hud.inputBox.recallPrompt(prompt.text)
        case "retry":
            guard let prompt, failed.contains(prompt.end), retrying.insert(id).inserted else { return }
            if !hud.submitPrompt(prompt.text) {
                retrying.remove(id)
                return
            }
            hud.inputBox.didRetry(prompt.text, inboxEnd: prompt.end)
            receipts.closed.insert(id)
        case "surface":
            guard let key = message["key"] as? String, receipts.shown[id]?[key] != nil else { return }
            if key.hasPrefix("page:") {
                guard let n = linkedPage(key, hud: hud, onPress: true) else { return }
                settings.set("explain.visible", 1)
                hud.explainer.show(n)
                hud.explainer.bringToFront()
            } else if key.hasPrefix("note:") {
                hud.notePanel.open(String(key.dropFirst(5)))
            }
            receipts.read.insert(id)
        default: return
        }
        dirty = true
        refreshDue = true
        refresh(hud)
    }
}

extension HUD {
    /// Snapshot the context at the key press, before a later page can take its place.
    func promptContext() -> [String: String] {
        var fields: [String: String] = [:]
        if let step = try? String(contentsOfFile: "\(stateDir)/step", encoding: .utf8), !step.isEmpty {
            fields["step"] = "手順「\(step)」"
        }
        if explainer.isInSight, explainer.shown > 0 {
            fields["page"] = "ページ \(explainer.shown)「\(explainer.title(of:explainer.shown).prefix(20))」"
        }
        if notePanel.isOpenAndPlaced { fields["note"] = "Note「\(notePanel.title.prefix(20))」" }
        return fields
    }

    /// A press shows one Answer on this Space. Unlike a summon it leaves focus where it is.
    @objc func showAnswer(_ sender: NSButton) {
        let showsProgress = sender === answerPreparingButton || (sender === dialog.answerLine && answers.progressIsNewer)
        let target = showsProgress ? answers.preparing.first : answers.unread.first ?? answers.preparing.first
        if let target { revealAnswer(target) }
    }

    /// Both notification callbacks name a particular Answer, which may already have been read.
    func showNotifiedAnswer(_ notification: String) {
        guard let id = Int(notification.dropFirst("answer:".count)) else { return }
        answers.refresh(self)
        revealAnswer(id)
    }

    /// Show only the requested Answer. An old notification must never open another one.
    private func revealAnswer(_ id: Int) {
        guard answers.visible.contains(id), !exists(mirrorSuspendPath) else { return }
        inputBox.pendingAnswerFocus = nil
        if hudHidden { toggleHidden() }
        if !settings.isOn("mirror.visible") { settings.set("mirror.visible", 1) }
        answers.revealedOverChat = isClaudeInFront()
        answers.select(id)
        answers.refresh(self)
        _ = updateMirrorPage()
        mirror.setConcealed(false)
        mirror.orderFrontOnActiveSpace()
        dimming.useMirror()
    }

    /// One line under the Dialog, even when several questions overlap.
    func updateDialogAnswer() {
        guard !dialog.id.isEmpty else { return }
        let ready = !answers.unread.isEmpty
        let title: String
        if answers.progressIsNewer {
            title = answers.progress
        } else if ready {
            title = answers.arrival + "（押すと開きます）"
        } else {
            title = ""
        }
        guard dialog.answerLine.title != title || dialog.answerLine.isHidden != title.isEmpty else { return }
        dialog.answerLine.title = title
        dialog.answerLine.isHidden = title.isEmpty
        dialog.answerLine.isEnabled = ready || !answers.preparing.isEmpty
        dialog.size = dialog.layout()
    }

    /// Two small controls keep unread Answers reachable after a new Status bar sentence.
    func updateAnswerButtons() {
        let buttons = [
            (button: answerPreparingButton, title: "質問の Answer を準備中", short: "準備中", count: answers.preparing.count),
            (button: answerArrivedButton, title: "Answer が届きました", short: "Answer", count: answers.unread.count),
        ]
        /// The words with their number, which one alone does not need.
        func words(_ text: String, _ count: Int) -> String { text + (count > 1 ? " \(count)" : "") }
        let shown = buttons.filter { $0.count > 0 }
        let widths = shown.reversed().map { Double(AnswerButton.width(of: words($0.short, $0.count))) } + [Double(Self.wholeLineButtonWidth)]
        if widths != answerWidths {
            answerWidths = widths
            // Beside a notch the slot at the bar's end gives way to them
            if !sentenceNotches().isEmpty { layoutBarForHeight() }
        }
        let long = shown.map { AnswerButton.width(of: words($0.title, $0.count)) + answerButtons.spacing }
        var wide = true
        if !long.isEmpty {
            // The Dialog button may have come or gone in this refresh
            box.layoutSubtreeIfNeeded()
            let beside = screenRect(of: besideAnswers)
            wide = AnswerWordsRule.areLong(bar: panel.frame, trailing: Double(beside.minX - answerButtons.spacing),
                                           width: Double(long.reduce(Self.wholeLineButtonWidth, +)), notches: sentenceNotches())
        }
        for (button, title, short, count) in buttons {
            let text = words(wide ? title : short, count)
            if button.title != text {
                button.title = text
                button.helpText = title + "・Mirror の Answers area"
                button.setAccessibilityLabel(button.helpText)
            }
            if button.isHidden != (count == 0) { button.isHidden = count == 0 }
        }
        placeAnswerButtons()
    }
}
