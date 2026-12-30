// The rules of a spoken Side question (issue 323): when speech begins and ends, when its words are asked and let go, and
// when the microphone is open. Plain functions, Foundation only: scripts/hud-unit compiles this file.
import Foundation

/// What `voice.mode` in the settings may hold.
enum VoiceMode: Int, CaseIterable {
    case off = 0, whileExplaining = 1, always = 2, whileHeld = 3

    /// The words of the choice in the settings.
    var title: String {
        switch self {
        case .off: return "オフ"
        case .whileExplaining: return "説明が出ている間"
        case .always: return "いつも"
        case .whileHeld: return "キーを押している間"
        }
    }
}

/// Whether the microphone is open, and if not, why. Shown by the microphone in the Status bar.
enum VoiceState: Equatable {
    /// The setting is off, or its time has not come: no microphone, and no button for `off`.
    case off, resting
    case listening
    case mutedByUser
    /// Another app records: a call, or a dictation into the Mirror's Input box, which would be heard twice.
    case mutedByRecording
    case notAllowed

    /// Whether the engine runs.
    var isOpen: Bool { self == .listening }

    /// The tooltip of the microphone.
    var tip: String {
        switch self {
        case .listening: return "声を聞いています（押すと切ります）"
        case .resting, .off: return "説明が出ている間、またはキーを押している間に聞きます"
        case .mutedByUser: return "マイクを切っています（押すと聞きます）"
        case .mutedByRecording: return "ほかのアプリが録音中なので、聞いていません"
        case .notAllowed: return "マイクの許可がありません（押すと System Settings を開きます）"
        }
    }
}

/// What became of the last spoken questions (`bridge/side-spoken.json`, written by hooks/side.ts).
struct SpokenVerdicts: Decodable, Equatable {
    struct Verdict: Decodable, Equatable {
        /// The Bridge has it, its words were for nobody here, or they ask for 次へ.
        enum State: String, Decodable { case received, none, next }
        let id: String
        let state: State
        /// The Next dialog that was open as `次` was spoken.
        var dialog: String?
        /// The Bridge's name for it in the file.
        private enum CodingKeys: String, CodingKey { case id, state, dialog = "card" }
    }
    let verdicts: [Verdict]
}

/// The numbers and the plain decisions of listening.
enum VoiceRule {
    /// The setting's name in settings.json.
    static let setting = "voice.mode"
    /// What the transcriber takes: samples a second, one channel.
    static let sampleRate = 16_000
    /// The level is looked at in pieces of 20 ms.
    static let piece = 320
    /// Quiet after the end of speech until the words are let go: a pause inside a sentence is shorter.
    static let quietBeforeCommit = 16_000
    /// How long the transcriber may take for its last word before a new one gets the same samples.
    static let answerLimit = 1.5
    /// How long making a transcriber may take: the first one after the Mac was started loads Apple's model.
    static let makeLimit = 10.0
    /// What CoreAudio said of one process: that it records, that it does not (or is the HUD, or has ended), or nothing.
    enum Recording { case no, yes, unknown }

    /// Whether another app records.
    ///
    /// @returns nil when nobody knows: one process gave no answer, and none of the others records.
    static func isRecording(_ processes: [Recording]) -> Bool? {
        if processes.contains(.yes) { return true }
        return processes.contains(.unknown) ? nil : false
    }

    /// How long the keys are held until the press is a hold.
    static let holdAfter = 0.3

    /// The mode that a value of settings.json stands for. The file can hold any number, 1e20 too: that is off.
    static func mode(_ value: Double) -> VoiceMode { Int(exactly: value).flatMap(VoiceMode.init) ?? .off }

    /// What the bar says as the setting is switched on: where the sound stays, and what goes to the session.
    static let whatIsSent = "音声はこの Mac の中で文字にします。\(AgentIdentity.app) に送るのは、その文字と前面のウィンドウの内容です"
    /// What it says when nothing came of a spoken question. The answer on the screen stays.
    static let unanswered = "Spoken question の答えを取れませんでした"
    /// What the bar says when a wish was spoken during Stop, which only a hand lifts, and when `次` pressed nothing.
    static let stopped = "停止中です。再開は Mirror の Input box から", notPressed = "次へを押せませんでした"
    /// The tooltip while the HUD cannot listen, by the reason macOS gave.
    static func failure(_ reason: String) -> String { "声を聞けません：\(reason)（押すともう一度試します）" }

    /// Where spoken words stand: clear of the answer that the user may be reading while they talk. Under it, or over it where
    /// the area ends below; where neither has room, in the place they had.
    ///
    /// @param taken - The Annotations on the screen, as `frame` from the top left of the display.
    static func clear(_ frame: CGRect, of taken: [CGRect], in area: CGRect) -> CGRect {
        var under = frame, over = frame
        // Clear of one, they can lie on the next
        for _ in taken {
            if let hit = taken.first(where: { $0.intersects(under) }) { under.origin.y = hit.maxY + 8 }
            if let hit = taken.first(where: { $0.intersects(over) }) { over.origin.y = hit.minY - 8 - over.height }
        }
        if under.maxY <= area.maxY { return under }
        return over.minY >= area.minY ? over : frame
    }

    /// Samples for a time.
    static func samples(ms: Int) -> Int { sampleRate * ms / 1000 }

    /// The level of a piece of sound in dBFS: 0 is the loudest there is, silence −120.
    static func level(_ sound: ArraySlice<Int16>) -> Double {
        guard !sound.isEmpty else { return -120 }
        let power = sound.reduce(0.0) { $0 + Double($1) * Double($1) } / Double(sound.count)
        return max(-120, 10 * log10(max(power, 1e-12) / (32_768 * 32_768)))
    }

    /// Whether a text holds a word. The transcriber gives `。` alone for a knock or a cough.
    static func hasWords(_ text: String) -> Bool { text.unicodeScalars.contains { CharacterSet.alphanumerics.contains($0) } }

    /// The texts of one question, spoken with pauses between them. A blank stands only between two Latin words.
    ///
    /// The transcriber ends every text as a sentence, and writes a blank before `？`. In the middle of a question its `。`
    /// is a pause: `この関数は。` and `どこから呼ばれているの ？` give `この関数は、どこから呼ばれているの？`.
    static func joined(_ texts: [String]) -> String {
        let parts = texts.map { $0.replacingOccurrences(of: " ？", with: "？").trimmingCharacters(in: .whitespacesAndNewlines) }.filter(hasWords)
        return parts.reduce("") { whole, next in
            let isLatin = { (one: Character?) in one.map { $0.isASCII && ($0.isLetter || $0.isNumber) } ?? false }
            let start = whole.hasSuffix("。") ? whole.dropLast() + "、" : whole
            return start + (isLatin(start.last) && isLatin(next.first) ? " " : "") + next
        }
    }

    /// Whether the microphone is open now.
    ///
    /// @param isExplaining - A page, a Note, a Dialog, an Annotation or a Demonstration is on the screen.
    /// @param isHidden - The user has hidden the HUD: no answer would show, so nothing is heard. A hold shows it again first; the
    ///   HUD hidden during one hears nothing either.
    /// @param isHeld - The keys of `side.askKey` are held: the user asks for it with the hand, so neither the mute nor
    ///   another recording stands in the way.
    /// @param isStopped - Stop was pressed. It ends a hold, and nothing else.
    /// @returns The state, in the order of what the user should know first.
    static func state(mode: VoiceMode, isExplaining: Bool, isHidden: Bool, isHeld: Bool, isMuted: Bool, isRecordingElsewhere: Bool, isStopped: Bool,
                      isAllowed: Bool) -> VoiceState {
        guard mode != .off else { return .off }
        guard isAllowed else { return .notAllowed }
        if isHeld, !isStopped, !isHidden { return .listening }
        if isMuted { return .mutedByUser }
        if isRecordingElsewhere { return .mutedByRecording }
        if isHidden { return .resting }
        switch mode {
        case .always: return .listening
        case .whileExplaining: return isExplaining ? .listening : .resting
        case .off, .whileHeld: return .resting
        }
    }
}

/// Finds speech in sound by its level.
///
/// Why it exists: left alone, the transcriber calls a text final 3 s after the end of speech. Told where speech ends, it
/// takes 0.4 s. Everything is counted in samples, never by a clock, so a busy Mac judges the same sound the same way.
/// Fed by {@link Voice} with every piece the microphone gives.
struct VoiceGate {
    enum Event: Equatable {
        /// Speech has begun. `first` is its first loud sample; what is handed on begins at `from`, a little before it.
        case began(first: Int, from: Int)
        /// Speech is over. `last` is the sample after its last loud one; what is handed on ends at `through`.
        case ended(last: Int, through: Int)
    }

    /// How far above the background speech begins, and how far it may fall before it counts as quiet, in dB.
    static let beginAbove = 12.0, stayAbove = 6.0
    /// Loud pieces that make a beginning, among as many in a row.
    static let loudToBegin = 3, among = 4
    /// Quiet pieces that make an end (300 ms), and pieces handed on from before the beginning (300 ms).
    static let quietToEnd = 15, keptBefore = 15
    /// The longest utterance: 20 s.
    static let longest = 1_000
    /// The background is looked for in the last 5 s without speech; in the first second there is not enough to look at.
    static let remembered = 250, known = 50
    /// A sound that rises and falls by less than 6 dB for 2 s is no voice, which does by 10 dB at least: a fan that was
    /// switched on. It is the background from then on.
    static let steadyFor = 100, steadyWithin = 6.0
    static let assumedBackground = -50.0, loudestBackground = -30.0

    /// The levels without speech. Speech is left out: a long sentence would become the silence it is measured against.
    private var levels: [Double] = []
    /// The levels of the speech that goes on.
    private var spoken: [Double] = []
    private var recent: [(at: Int, isLoud: Bool)] = []
    /// Pieces heard since the start.
    private var count = 0
    private var beganAt: Int?
    private var lastLoud = 0

    /// Whether speech goes on.
    var isOpen: Bool { beganAt != nil }
    /// The samples judged so far.
    var judged: Int { count * VoiceRule.piece }

    /// The first loud sample of what may turn out to be speech: three of four pieces are not together yet. The words
    /// before it must not be let go until that is known.
    var pending: Int? {
        guard beganAt == nil else { return nil }
        return recent.first { $0.isLoud && $0.at > count - Self.among }.map { $0.at * VoiceRule.piece }
    }

    /// The level that counts as silence: the 20th percentile of the last 5 s.
    var background: Double {
        guard levels.count >= Self.known else { return Self.assumedBackground }
        return min(levels.sorted()[levels.count / 5], Self.loudestBackground)
    }

    private var isSteadyNoise: Bool {
        guard spoken.count == Self.steadyFor else { return false }
        let sorted = spoken.sorted()
        return sorted[Self.steadyFor * 9 / 10] - sorted[Self.steadyFor / 10] < Self.steadyWithin
    }

    /// End the speech that goes on: found by {@link VoiceGate.hear}, or because the user let the keys go.
    mutating func end() -> Event? {
        guard beganAt != nil else { return nil }
        beganAt = nil
        recent = []
        return .ended(last: (lastLoud + 1) * VoiceRule.piece, through: count * VoiceRule.piece)
    }

    /// Judge the next 20 ms.
    ///
    /// @param level - Their level in dBFS ({@link VoiceRule.level}).
    /// @returns What they decided, if anything.
    mutating func hear(_ level: Double) -> Event? {
        let quiet = background, at = count
        count += 1
        if let begin = beganAt {
            spoken.append(level)
            if spoken.count > Self.steadyFor { spoken.removeFirst() }
            if level > quiet + Self.stayAbove { lastLoud = at }
            let isSteady = isSteadyNoise
            guard at - lastLoud >= Self.quietToEnd || at - begin + 1 >= Self.longest || isSteady else { return nil }
            if isSteady { levels = spoken }
            return end()
        }
        levels.append(level)
        if levels.count > Self.remembered { levels.removeFirst() }
        recent.append((at, level > quiet + Self.beginAbove))
        if recent.count > Self.among { recent.removeFirst() }
        let loud = recent.filter(\.isLoud)
        guard loud.count >= Self.loudToBegin, let first = loud.first?.at, let last = loud.last?.at else { return nil }
        beganAt = first
        lastLoud = last
        spoken = []
        return .began(first: first * VoiceRule.piece, from: max(0, first - Self.keptBefore) * VoiceRule.piece)
    }
}

/// From utterances to one Side question.
///
/// Why it exists: a pause falls in the middle of a sentence too. The words are asked at once, as a draft, so that the
/// answer is on its way; they are let go a second after the end of speech, when nothing more was said. A draft that is
/// not let go has no effect but its request. Kept by {@link Voice}; times are samples since the microphone opened.
struct VoiceTurn {
    enum Step: Equatable {
        /// Ask these words as a draft, and show them grey.
        case ask(id: Int, text: String)
        /// The question is complete: its answer may show.
        case commit(id: Int)
        /// More was said, or the user pressed esc: nothing of the draft is left.
        case cancel(id: Int)
    }

    private struct Utterance {
        var end: Int?
        /// nil: the transcriber has not answered yet. Empty: no words.
        var text: String?
    }

    /// The question that goes on.
    private var said: [Int: Utterance] = [:]
    /// Questions that are over and whose words are still on their way, the earliest first: each is asked and let go once they are there.
    private var over: [[Int: Utterance]] = []
    private var draft: Int?
    private var lastDraft = 0
    /// The first utterance of each of the questions asked last, by their numbers.
    private(set) var firstUtterance: [Int: Int] = [:]
    /// Those of them whose words came after they were over: the user may look at something else by then.
    private(set) var late: Set<Int> = []

    /// Whether nothing is being spoken, written down or waited for.
    var isEmpty: Bool { said.isEmpty && over.isEmpty }
    /// Whether an utterance is in a question that is over and waits for its words.
    func isOver(_ utterance: Int) -> Bool { over.contains { $0[utterance] != nil } }
    /// Whether the next utterance begins a question, and does not go on with one.
    var beginsQuestion: Bool { said.isEmpty }

    /// An utterance has begun: a draft that is out is not the whole question.
    mutating func began(_ utterance: Int) -> [Step] {
        said[utterance] = Utterance()
        defer { draft = nil }
        return draft.map { [.cancel(id: $0)] } ?? []
    }

    /// An utterance has ended at a sample.
    mutating func ended(_ utterance: Int, at sample: Int) { said[utterance]?.end = sample }

    /// The transcriber's last word on an utterance; nil for none in time.
    mutating func wrote(_ text: String?, for utterance: Int) -> [Step] {
        let words = text.map { VoiceRule.hasWords($0) ? $0 : "" } ?? ""
        if let at = over.firstIndex(where: { $0[utterance] != nil }) {
            over[at][utterance]?.text = words
        } else if said[utterance] != nil {
            said[utterance]?.text = words
        } else {
            // From before an esc: its words are not wanted any more
            return []
        }
        return ask()
    }

    private mutating func number(_ question: [Int: Utterance]) -> Int {
        lastDraft += 1
        firstUtterance[lastDraft] = question.keys.min()
        // Far more than can wait for their words at once
        firstUtterance[lastDraft - 100] = nil
        late.remove(lastDraft - 100)
        return lastDraft
    }

    /// The words of a question once each of its utterances has its text; nil until then. Empty for noises alone.
    private static func whole(_ question: [Int: Utterance]) -> String? {
        guard question.values.allSatisfy({ $0.end != nil && $0.text != nil }) else { return nil }
        return VoiceRule.joined(question.sorted { $0.key < $1.key }.compactMap(\.value.text))
    }

    /// Ask what was said once every utterance has its text, the questions in their order.
    private mutating func ask() -> [Step] {
        var steps: [Step] = []
        while let first = over.first, let text = Self.whole(first) {
            over.removeFirst()
            guard !text.isEmpty else { continue }
            let id = number(first)
            late.insert(id)
            steps += [.ask(id: id, text: text), .commit(id: id)]
        }
        guard over.isEmpty, draft == nil, !said.isEmpty, let text = Self.whole(said) else { return steps }
        // Noises alone
        guard !text.isEmpty else { said = [:]; return steps }
        let id = number(said)
        draft = id
        return steps + [.ask(id: id, text: text)]
    }

    /// The microphone was closed: there is no second of quiet to wait for, and what is said after it is another question. Speech
    /// that was not over is dropped; words that are still being written down are asked and let go when they come.
    mutating func close() -> [Step] {
        let ended = said.filter { $0.value.end != nil }
        said = [:]
        if let id = draft {
            draft = nil
            return [.commit(id: id)]
        }
        if !ended.isEmpty { over.append(ended) }
        return ask()
    }

    /// Let the draft go once a second of quiet has been judged after the end of speech. A question whose words are not there by
    /// then is over as well: it goes when they come, and what is said meanwhile is another one.
    ///
    /// @param through - The samples the gate has judged.
    /// @param pending - The first loud sample of what may be speech ({@link VoiceGate.pending}): speech that begins within
    ///   the second stops the commit before a word of it is known.
    mutating func judged(through: Int, pending: Int?) -> [Step] {
        guard said.values.allSatisfy({ $0.end != nil }), let end = said.values.compactMap(\.end).max() else { return [] }
        let due = end + VoiceRule.quietBeforeCommit
        guard through >= due, pending.map({ $0 >= due }) ?? true else { return [] }
        defer { (said, draft) = ([:], nil) }
        if let id = draft { return [.commit(id: id)] }
        over.append(said)
        return []
    }

    /// The user pressed esc, muted, or the question's walkthrough ended: nothing said so far is asked.
    mutating func drop() -> [Step] {
        defer { (said, over, draft) = ([:], [], nil) }
        return draft.map { [.cancel(id: $0)] } ?? []
    }
}

/// Tells a short press of the keys from a hold.
///
/// Why it exists: the same keys open the Question field with a press and listen while they are held. A hold never opens the
/// field when the keys are let go, and a short press never opens the microphone.
struct VoicePress {
    enum Event: Equatable { case pressed, holdBegan, holdEnded }

    private var downAt: TimeInterval?
    private var isHold = false

    /// The keys, and nothing else, are down.
    mutating func down(at time: TimeInterval) { downAt = time; isHold = false }

    /// The clock went on while the keys are down.
    mutating func tick(at time: TimeInterval) -> Event? {
        guard let downAt, !isHold, time - downAt >= VoiceRule.holdAfter else { return nil }
        isHold = true
        return .holdBegan
    }

    /// The keys were let go.
    mutating func up(at time: TimeInterval) -> Event? {
        guard let downAt else { return nil }
        defer { self.downAt = nil; isHold = false }
        if isHold { return .holdEnded }
        // Let go after the limit with no tick in between: late for a press, and nothing was heard
        return time - downAt < VoiceRule.holdAfter ? .pressed : nil
    }

    /// Another key came, or Stop: the keys mean something else. A hold ends.
    mutating func broken() -> Event? {
        defer { downAt = nil; isHold = false }
        return isHold ? .holdEnded : nil
    }
}
