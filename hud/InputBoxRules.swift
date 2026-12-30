// Rules of the Mirror's Input box (issue 98): what a key does, which hint shows, how many lines the box
// has, and when the Draft is written to its file.
// Foundation only: scripts/hud-unit compiles this file without the rest of the HUD (hud-tests/unit).
import Foundation

/// A key the Input box decides about. Every other key is the text view's own.
enum InputKey: Equatable {
    /// `isRepeat` is true for the presses a held Return makes after its first.
    case enter(shift: Bool, option: Bool, isRepeat: Bool = false)
    /// `isRepeat` is true for the presses a held key makes after its first.
    case escape(isRepeat: Bool)
    case up
    case down
}

/// What the Input box does with a key ({@link InputBoxRule.action}).
enum InputAction: Equatable {
    /// Hand the trimmed text to the Bridge.
    case send(String)
    /// Put a line break at the caret; first delete the backslash before it.
    case newline(removingBackslash: Bool)
    /// First Esc on a box with text: mark all of it, select nothing.
    case armClear
    /// Second Esc: empty the box through its own editing, so that undo brings the text back.
    case clear
    /// Stop the running turn.
    case interrupt
    /// Give the keyboard back to the app the user came from.
    case release
    /// History: replace the text, caret at its end.
    case show(String)
    /// The key is taken and does nothing.
    case nothing
    /// The text view does what it always does with the key.
    case passThrough
}

/// What the rule needs to know about the box when a key comes.
struct InputBoxState: Equatable {
    var text: String
    /// Where the selection starts, in UTF-16 units as `NSTextView` counts.
    var caret: Int
    var selectionLength: Int
    /// True when a composition of the input method was open as the key went down: a key that began in one is
    /// the input method's, also when the input method confirms and then forwards it.
    var isComposing: Bool
    /// True while a turn runs.
    var isBusy: Bool
}

/// The Prompts sent from the Input box, walked with Up and Down.
///
/// Why it exists: the terminal's input recalls earlier prompts with the arrow keys, and the Mirror's box does the
/// same for the ones sent from it. It is reached from an empty box only ({@link InputBoxRule.action}), so walking
/// past the newest Prompt leads back to an empty box and no Draft is ever replaced. Kept in memory: a HUD that
/// starts again has none. Held by {@link InputBoxRule}.
struct PromptHistory: Equatable {
    /// How many Prompts are kept.
    static let limit = 100
    private(set) var entries: [String] = []
    /// Which entry is shown; `entries.count` means none.
    private var cursor = 0

    /// True while a recalled Prompt is the one shown.
    var isWalking: Bool { cursor < entries.count }

    /// Remember a sent Prompt and stop walking. A Prompt equal to the newest one is not kept twice.
    mutating func push(_ text: String) {
        if !text.isEmpty, entries.last != text {
            entries.append(text)
            // The oldest go once the limit is passed
            if entries.count > Self.limit { entries.removeFirst(entries.count - Self.limit) }
        }
        reset()
    }

    /// Stop walking: the box holds the user's own text again.
    mutating func reset() { cursor = entries.count }

    /// Step to the Prompt before the one shown.
    ///
    /// @returns The Prompt to show, or nil at the oldest.
    mutating func older() -> String? {
        guard cursor > 0 else { return nil }
        cursor -= 1
        return entries[cursor]
    }

    /// Step to the Prompt after the one shown.
    ///
    /// @returns The Prompt to show, an empty text after the newest (the box was empty when the walk began), or
    ///   nil when no recalled Prompt is shown.
    mutating func newer() -> String? {
        guard cursor < entries.count else { return nil }
        cursor += 1
        return cursor == entries.count ? "" : entries[cursor]
    }
}

/// The one line under the text of the Input box: what the keys do now, or what just happened.
///
/// Why it exists: several of these can hold at once (a Prompt that was not sent while the box waits for the
/// second Esc), and a row built case by case would say false things. The cases are in the order they win; {@link
/// InputBoxRule.hint} gives the first that holds. What the next key does comes first (a composition, the armed
/// clear, a Return that breaks the line), then what a key just did to the text (the clear, with its way back),
/// then the two failures, then the notices, then the everyday hints: a failure stays until it is over, so it is
/// back as soon as the moment before it has passed, and it never hides what the next Esc or Return will do
/// (issue 98's design review of the built box). Shown by `InputBox` (hud/InputBox.swift), which also gives it to
/// VoiceOver as the box's help.
enum InputHint: Equatable, CaseIterable {
    /// The input method composes: Return confirms, it does not send.
    case composing
    /// The box waits for the second Esc.
    case escAgain
    /// The caret stands right after a backslash: Return breaks the line there, and the send button sends.
    case returnBreaksLine
    /// The box was cleared a moment ago.
    case cleared
    /// A Prompt could not be written into the inbox, or came back because the Bridge could not hand it over.
    case notSent
    /// The Draft could not be written to its file.
    case draftNotSaved
    /// A picture on the pasteboard needs more than 20 MB as PNG, or the HUD could not save it.
    case imageTooLarge, imageNotSaved
    /// The text is a Draft from before this start of the HUD.
    case draftRestored
    /// A Prompt was sent a moment ago.
    case sent
    /// The box holds text.
    case holdsText
    /// The box is empty and a turn runs.
    case emptyWhileBusy
    /// The box is empty and no turn runs.
    case emptyWhileIdle

    /// The words of the hint.
    var text: String {
        switch self {
        case .notSent: return "送信できませんでした · ⏎ でもう一度"
        case .draftNotSaved: return "Draft を保存できませんでした"
        case .imageTooLarge: return "画像が大きすぎます（20 MB まで）"
        case .imageNotSaved: return "画像を保存できませんでした"
        case .composing: return "変換中 · ⏎ で確定"
        case .escAgain: return "もう一度 Esc で消去"
        case .returnBreaksLine: return "\\ の直後 · ⏎ で改行 · 送信はボタン"
        case .cleared: return "消去しました · ⌘Z で元に戻す"
        case .draftRestored: return "Draft を復元しました"
        case .sent: return "送信しました"
        case .holdsText: return "⇧⏎ 改行 · Esc 2 回で消去"
        case .emptyWhileBusy: return "⇧⏎ 改行 · Esc で中断"
        case .emptyWhileIdle: return "⇧⏎ 改行 · Esc で戻る"
        }
    }

    /// The words for a box with room for more than {@link text}: every way to send what it holds. Short enough for a Mirror of
    /// 380 pt at the zoom 1.2: with `Esc 2 回で消去` a Mirror of 397 pt, this Mac's, is 1 pt too narrow for them.
    var longText: String { self == .holdsText ? "⌘⏎ Side question · ⇧⏎ 改行 · Esc×2 消去" : text }

    /// The words for a box too narrow for {@link text}: the three everyday hints keep the part after ` · `, and
    /// the hint of a Return that breaks the line loses how to send.
    var shortText: String {
        switch self {
        case .returnBreaksLine: return "\\ の直後 · ⏎ で改行"
        case .holdsText: return "Esc 2 回で消去"
        case .emptyWhileBusy: return "Esc で中断"
        case .emptyWhileIdle: return "Esc で戻る"
        default: return text
        }
    }

    /// What VoiceOver hears once when the hint appears, nil for a hint that is not said. A Prompt that was not
    /// sent is said by the bar (`HUD.noteNotSent`), so the row does not say it a second time.
    var announcement: String? {
        switch self {
        case .imageTooLarge, .imageNotSaved: return text
        case .draftNotSaved: return "Draft を保存できませんでした"
        case .cleared: return "消去しました"
        case .draftRestored: return "Draft を復元しました"
        default: return nil
        }
    }
}

/// What the keys of the Input box do, and which hint shows.
///
/// Why it exists: Return sends, but not in a conversion; Esc clears, but only at its second press; Up recalls a
/// Prompt, but never over a Draft. These rules lived in the page's `InputBox.tsx` and move here with the box, so
/// that `scripts/hud-unit` can try every row without a window. It owns no timer: each call takes the HUD's clock
/// as `now`, and {@link nextChange} says when its answers next change by themselves. Owned by `InputBox`
/// (hud/InputBox.swift), which asks it from `InputTextView.doCommand(by:)` and tells it of every change.
struct InputBoxRule: Equatable {
    /// How long the box waits for the second Esc, in seconds.
    static let secondEscWait: TimeInterval = 3
    /// For how long after a clear Esc does nothing (a third press of the same hand is no stop), and how long the
    /// hint says that the box was cleared.
    static let afterClear: TimeInterval = 2
    /// How long the hint says that a Prompt was sent.
    static let sentNotice: TimeInterval = 2

    private(set) var history = PromptHistory()
    /// The recalled Prompt the box shows, until the user edits it.
    private(set) var recalled: String?
    /// Until when the box waits for the second Esc; nil while it does not.
    private(set) var escWaitEnds: TimeInterval?
    /// When the second Esc last cleared the box.
    private(set) var clearedAt: TimeInterval?
    /// When a Prompt was last sent.
    private(set) var sentAt: TimeInterval?
    /// True from a Prompt that could not be written until the next change of the text or a sent Prompt.
    private(set) var wasNotSent = false
    /// True while the last write of the Draft failed. Set by the box after each write.
    var draftNotSaved = false
    /// A picture that could not be inserted. The existing hint timer ends the notice.
    private var imageFailure: AttachmentRule.Failure?
    private var imageNoticeEnds: TimeInterval?
    /// True from a Draft restored at start until the first change of the text or a sent Prompt.
    private(set) var draftRestored = false

    /// True while the box waits for the second Esc.
    func awaitsSecondEsc(now: TimeInterval) -> Bool {
        guard let ends = escWaitEnds else { return false }
        return now < ends
    }

    /// What a key does.
    ///
    /// @param key - Return, Esc, Up or Down as the text view got it.
    /// @param state - The box as the key went down.
    /// @param now - The HUD's clock, in seconds.
    /// @returns
    /// - `passThrough` for a key that began in a composition, and for Up or Down in a box with the user's own text
    /// - `newline` for Return with Shift or Option, and for Return right after a backslash
    /// - `nothing` for Return in a box that is empty after trimming, for a repeated Esc, for Esc within 2 s
    ///   after a clear, and for Up at the oldest Prompt
    /// - `send` with the trimmed text otherwise for Return
    /// - `armClear` for the first Esc on a box that is not empty, `clear` for the second within 3 s
    /// - `interrupt` or `release` for Esc on an empty box, by whether a turn runs
    /// - `show` for Up or Down in an empty box or on a recalled Prompt that was not edited
    ///
    /// @example
    /// ```swift
    /// var rule = InputBoxRule()
    /// let state = InputBoxState(text: "調べて", caret: 3, selectionLength: 0, isComposing: false, isBusy: false)
    /// rule.action(for: .enter(shift: false, option: false), state: state, now: 10) // .send("調べて")
    /// rule.action(for: .escape(isRepeat: false), state: state, now: 10)            // .armClear
    /// rule.action(for: .escape(isRepeat: false), state: state, now: 11)            // .clear
    /// ```
    mutating func action(for key: InputKey, state: InputBoxState, now: TimeInterval) -> InputAction {
        // A key that began in a composition confirms or cancels it: never the box's
        if state.isComposing { return .passThrough }
        switch key {
        case let .enter(shift, option, isRepeat):
            escWaitEnds = nil
            if shift || option { return .newline(removingBackslash: false) }
            // A backslash before the caret turns Return into a line break, as in the terminal
            if Self.returnBreaksLine(text: state.text, caret: state.caret, selectionLength: state.selectionLength) {
                return .newline(removingBackslash: true)
            }
            // A held Return never sends: the press that confirmed a conversion, or that broke the line after a
            // backslash, repeats with no composition and no backslash left, and would send a Prompt half written
            if isRepeat { return .nothing }
            let text = state.text.trimmingCharacters(in: .whitespacesAndNewlines)
            // Nothing to send in a box that holds white space at most
            return text.isEmpty ? .nothing : .send(text)
        case let .escape(isRepeat):
            // A held key repeats: one press stays one press
            if isRepeat { return .nothing }
            if !state.text.isEmpty {
                if awaitsSecondEsc(now: now) {
                    escWaitEnds = nil
                    clearedAt = now
                    return .clear
                }
                escWaitEnds = now + Self.secondEscWait
                return .armClear
            }
            // Right after a clear, a third press is the same hand: no stop
            if let clearedAt, now - clearedAt < Self.afterClear { return .nothing }
            return state.isBusy ? .interrupt : .release
        case .up, .down:
            escWaitEnds = nil
            // History is for an empty box and for a recalled Prompt nobody edited: in the user's own text the
            // arrows move the caret
            let showsRecalled = recalled != nil && state.text == recalled
            guard state.text.isEmpty || showsRecalled else { return .passThrough }
            if key == .down, !showsRecalled { return .passThrough }
            guard let next = key == .up ? history.older() : history.newer() else { return .nothing }
            recalled = next.isEmpty ? nil : next
            return .show(next)
        }
    }

    /// The text changed, by typing, a paste, a dictation or anything else.
    ///
    /// Called by `InputBox` for every change of the text storage. It ends the wait for the second Esc, makes a
    /// recalled Prompt the user's own once it differs, and takes the notices of a Prompt that was not sent and
    /// of a restored Draft away. Text in the box ends the notices of a clear and of a sent Prompt: they are
    /// about an empty box.
    ///
    /// @param text - The text now.
    mutating func textChanged(to text: String) {
        escWaitEnds = nil
        // Text is there again (the clear was undone, the user typed on, a Prompt was recalled): the row no longer
        // says the box was cleared, and `送信しました` never stands under a text that was not sent
        if !text.isEmpty {
            clearedAt = nil
            sentAt = nil
        }
        // Another text is in the box: what the row said about the one before is over, also when the history put
        // the new one in (a recalled Prompt that could not be sent, then Up: the notice stood under another Prompt)
        wasNotSent = false
        draftRestored = false
        // The text the history itself put in is no edit
        if let recalled, text == recalled { return }
        recalled = nil
        history.reset()
    }

    /// The wait for the second Esc ends without a clear: the keyboard left the box, the user clicked in it, or a
    /// composition began. Called by `InputBox`.
    mutating func endEscWait() { escWaitEnds = nil }

    /// A Prompt was written into the inbox. Called by `InputBox` after `HUD.submitPrompt` returned true.
    ///
    /// @param text - The Prompt as sent.
    /// @param now - The HUD's clock, in seconds.
    mutating func didSend(_ text: String, now: TimeInterval) {
        history.push(text)
        recalled = nil
        escWaitEnds = nil
        sentAt = now
        wasNotSent = false
        draftRestored = false
        imageNoticeEnds = nil
    }

    /// A failed paste needs an explanation. A successful retry clears it immediately.
    /// Called by the Input box when it reads a picture or file URLs.
    mutating func didReadAttachment(_ failure: AttachmentRule.Failure?, now: TimeInterval) {
        imageFailure = failure
        imageNoticeEnds = failure == nil ? nil : now + 4
    }

    /// A Prompt could not be written into the inbox, or the Bridge gave its delivery up and the text is back in
    /// the box. Called by `InputBox` after `HUD.submitPrompt` returned false, and by `InputBox.restoreUnsent`.
    mutating func didNotSend() { wasNotSent = true }

    /// The box was filled with the Draft of an earlier run. Called by `InputBox` once, at the HUD's start.
    mutating func didRestoreDraft() { draftRestored = true }

    /// True when a plain Return breaks the line in place of the backslash before the caret, as in the terminal:
    /// nothing is selected and the caret stands right after a backslash. Asked by {@link action} for the key and
    /// by `InputBox.refresh` for the hint, so the row never says Return sends while it does not.
    ///
    /// @param text - The box's text.
    /// @param caret - The caret's place, in UTF-16 units.
    /// @param selectionLength - The length of the selection, 0 for a caret.
    static func returnBreaksLine(text: String, caret: Int, selectionLength: Int) -> Bool {
        selectionLength == 0 && endsWithBackslash(text, before: caret)
    }

    /// The hint to show: the first of {@link InputHint}'s cases that holds.
    ///
    /// @param text - The box's text.
    /// @param isComposing - True while the input method holds text that is not confirmed.
    /// @param isBusy - True while a turn runs.
    /// @param returnBreaksLine - True while a plain Return would break the line ({@link returnBreaksLine}).
    /// @param now - The HUD's clock, in seconds.
    func hint(text: String, isComposing: Bool, isBusy: Bool, returnBreaksLine: Bool = false, now: TimeInterval) -> InputHint {
        // What the next key does
        if isComposing { return .composing }
        if awaitsSecondEsc(now: now) { return .escAgain }
        if returnBreaksLine { return .returnBreaksLine }
        // What a key just did to the text, with its way back
        if let clearedAt, now - clearedAt < Self.afterClear { return .cleared }
        // The failures: they stay until they are over
        if wasNotSent { return .notSent }
        if draftNotSaved { return .draftNotSaved }
        if let imageFailure, let imageNoticeEnds, now < imageNoticeEnds {
            return imageFailure == .tooLarge ? .imageTooLarge : .imageNotSaved
        }
        if draftRestored { return .draftRestored }
        if let sentAt, now - sentAt < Self.sentNotice { return .sent }
        if !text.isEmpty { return .holdsText }
        return isBusy ? .emptyWhileBusy : .emptyWhileIdle
    }

    /// When the rule's answers next change with no key and no edit: the end of the wait for the second Esc, of
    /// the notice of a clear, or of the notice of a sent Prompt.
    ///
    /// Called by `InputBox`, which keeps one timer set to this moment.
    ///
    /// @param now - The HUD's clock, in seconds.
    /// @returns The earliest such moment after `now`, or nil when nothing is due.
    func nextChange(after now: TimeInterval) -> TimeInterval? {
        let moments = [escWaitEnds, imageNoticeEnds, clearedAt.map { $0 + Self.afterClear }, sentAt.map { $0 + Self.sentNotice }]
        return moments.compactMap { $0 }.filter { $0 > now }.min()
    }

    /// True when the UTF-16 unit before `offset` is a backslash.
    private static func endsWithBackslash(_ text: String, before offset: Int) -> Bool {
        let units = text as NSString
        guard offset > 0, offset <= units.length else { return false }
        return units.character(at: offset - 1) == 0x5C
    }
}

/// The Input box inserts paths as ordinary text. InputAttachments uses these rules for the PNG
/// it saves on paste and the files it can remove when a HUD starts (issue 98).
enum AttachmentRule {
    static let maxBytes = 20 * 1024 * 1024
    enum Failure: Error { case tooLarge, notSaved }

    /// A local timestamp and a counter distinguish pictures pasted in the same second.
    /// @param index - The first unused index, starting at one.
    static func fileName(at date: Date, index: Int) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        return "\(formatter.string(from: date))-\(index).png"
    }

    /// Keep a paste or drop in order, with a space inside quotes belonging to one file.
    static func textFor(paths: [String]) -> String {
        paths.map { $0.contains(" ") ? "\"\($0)\"" : $0 }.joined(separator: " ")
    }

    /// Keep paths separate from the Draft in the single edit made by InputTextView.readSelection.
    /// @param text - The attachment paths. A saved PNG already ends with a space.
    /// @param selection - The UTF-16 range the paste or drop replaces.
    static func insertion(_ text: String, replacing selection: NSRange, in draft: String) -> String {
        guard let range = Range(selection, in: draft) else { return text }
        let before = draft[..<range.lowerBound].last
        let after = draft[range.upperBound...].first
        let prefix = before?.isWhitespace == false ? " " : ""
        let suffix = after?.isWhitespace == false && text.last?.isWhitespace == false ? " " : ""
        return prefix + text + suffix
    }

    /// A picture stays for seven days after its last use. The Draft can keep it longer.
    static func isExpired(modified: Date, now: Date) -> Bool {
        now.timeIntervalSince(modified) >= 7 * 24 * 60 * 60
    }
}

/// How many lines the Input box shows, how high it is, and how low the Mirror may get.
///
/// Why it exists: the box grows with its text, but the page above must keep its place, and in a low Mirror the
/// two wishes meet. One rule says who gives way: the box shows one whole line at least and never fewer; the page
/// keeps 120 pt times the Mirror's zoom as long as the box has more than one line to give; and the Mirror cannot
/// be made lower than both need. Called by `InputBox.layoutLines`, `HUD.resizeMirror` and
/// `HUD.holdMirrorLeastHeight`.
extension InputBoxRule {
    /// Lines of an empty box.
    static let leastLines = 3
    /// Lines beyond which the text scrolls.
    static let mostLines = 12
    /// The Mirror's header, in points.
    static let headerHeight: Double = 36
    /// The gap between the header and the conversation under it, in points.
    static let headerGap: Double = 2
    /// The grip over the box, in points.
    static let gripHeight: Double = 10
    /// The gap between the box and the Mirror's edges, in points.
    static let edgeGap: Double = 8
    /// The row of the hint and the send button, in points.
    static let hintRowHeight: Double = 24
    /// The room between the box's border and its text, above and below together, in points.
    static let textInsets: Double = 12
    /// The box's border, above and below together, in points.
    static let border: Double = 2
    /// What the page keeps while the box can give way at a zoom of 100 % and below, in points.
    static let pageHeight: Double = 120
    /// What the Mirror holds besides the page and the box's lines, in points.
    static let fixedHeight: Double = headerHeight + headerGap + gripHeight + edgeGap + hintRowHeight + textInsets + border

    /// What the page keeps while the box can give way, at a zoom.
    ///
    /// Why it exists: 120 pt hold the page's Spinner line, its footer and three lines of the Transcript at 100 %.
    /// The page's lines grow with the zoom, and at 250 % the Spinner line and the footer alone are taller than
    /// 120 pt: the conversation was gone (issue 98's design review of the built box). So the room grows with the
    /// zoom above 100 %; below it the 120 pt stay.
    ///
    /// @param zoom - The Mirror's zoom (`mirror.zoom`), 1 for 100 %.
    /// @returns 120 pt times the zoom, 120 pt at least.
    ///
    /// @example
    /// ```swift
    /// InputBoxRule.pageHeight(zoom: 1) // 120
    /// InputBoxRule.pageHeight(zoom: 2.5) // 300
    /// InputBoxRule.pageHeight(zoom: 0.6) // 120
    /// ```
    static func pageHeight(zoom: Double) -> Double { pageHeight * max(1, zoom) }

    /// The lines the box shows.
    ///
    /// @param wrapped - The lines the text wraps to (a trailing empty line counts).
    /// @param userLeast - The least number of lines the user chose with the grip, nil for none.
    /// @param mirrorHeight - The Mirror's height, in points.
    /// @param lineHeight - The height of one line of the box's font, in points.
    /// @param zoom - The Mirror's zoom (`mirror.zoom`), 1 for 100 %.
    /// @returns 3 to 12 by the text and the user's choice, fewer where the page's room ({@link pageHeight}) needs
    ///   it, 1 at least.
    ///
    /// @example
    /// ```swift
    /// InputBoxRule.lines(wrapped: 1, userLeast: nil, mirrorHeight: 600, lineHeight: 19, zoom: 1) // 3
    /// InputBoxRule.lines(wrapped: 20, userLeast: nil, mirrorHeight: 600, lineHeight: 19, zoom: 1) // 12
    /// InputBoxRule.lines(wrapped: 5, userLeast: nil, mirrorHeight: 240, lineHeight: 19, zoom: 1) // 1
    /// ```
    static func lines(wrapped: Int, userLeast: Int?, mirrorHeight: Double, lineHeight: Double, zoom: Double) -> Int {
        let wanted = min(mostLines, max(leastLines, userLeast ?? 0, wrapped))
        guard lineHeight > 0 else { return wanted }
        let room = Int(((mirrorHeight - fixedHeight - pageHeight(zoom: zoom)) / lineHeight).rounded(.down))
        return max(1, min(wanted, room))
    }

    /// The height of the box with its grip, from the grip's top to the box's lower edge.
    ///
    /// @param lines - The lines the box shows.
    /// @param lineHeight - The height of one line of the box's font, in points.
    static func height(lines: Int, lineHeight: Double) -> Double {
        gripHeight + border + textInsets + Double(lines) * lineHeight + hintRowHeight
    }

    /// The least height the Mirror may have: what one line of the box and the page's room need, and never less
    /// than the 220 pt it always had.
    ///
    /// @param lineHeight - The height of one line of the box's font, in points.
    /// @param zoom - The Mirror's zoom (`mirror.zoom`), 1 for 100 %.
    ///
    /// @example
    /// ```swift
    /// InputBoxRule.mirrorLeastHeight(lineHeight: 21, zoom: 1) // 235
    /// InputBoxRule.mirrorLeastHeight(lineHeight: 47, zoom: 2.5) // 441
    /// ```
    static func mirrorLeastHeight(lineHeight: Double, zoom: Double) -> Double {
        max(220, fixedHeight + pageHeight(zoom: zoom) + lineHeight)
    }

    /// The size of the box's text, in points: the Explainer's 15 pt times the Mirror's zoom, 12 pt at least.
    ///
    /// Why the least: the zoom goes down to 60 %, where 15 pt would be 9 pt: smaller than the hint under it, and
    /// hard to read for the one text the user writes (issue 98's design review of the built box).
    ///
    /// @param zoom - The Mirror's zoom (`mirror.zoom`), 1 for 100 %.
    static func textSize(zoom: Double) -> Double { max(12, 15 * zoom) }

    /// The size of the hint and of the send button's title, in points: 12 pt times the zoom, held between 11 and
    /// 14 pt, so that the row under the text keeps its 24 pt.
    ///
    /// @param zoom - The Mirror's zoom (`mirror.zoom`), 1 for 100 %.
    static func hintSize(zoom: Double) -> Double { min(14, max(11, 12 * zoom)) }

    /// The user's least number of lines as read from `mirror-input-height`, held to what the box can show.
    ///
    /// @param stored - The file's text.
    /// @returns 3 to 12, or nil for a text that is no whole number.
    static func userLeast(from stored: String) -> Int? {
        guard let value = Int(stored.trimmingCharacters(in: .whitespacesAndNewlines)) else { return nil }
        return min(mostLines, max(leastLines, value))
    }
}

/// When the Draft goes to its file.
///
/// Why it exists: "after a pause of 0.5 s" alone never writes while the user types on, and a write that waits
/// for the input method to finish never writes while one composition follows the next: a restart then loses a
/// whole sentence (issue 98's review). So the file follows the committed text (the text as it was the last time
/// it was settled, {@link committed}), 0.5 s after it last changed and 2 s after its first change not yet on file
/// at the latest. Called by `InputBox`, which also writes at once when the box loses the keyboard and when the
/// HUD ends.
enum DraftSaveRule {
    /// The pause after which the committed text is written, in seconds.
    static let pause: TimeInterval = 0.5
    /// The longest a change of the committed text waits for its write, in seconds.
    static let longestWait: TimeInterval = 2
    /// The largest Draft that is written and read back, in bytes of UTF-8.
    static let largestFile = 1_048_576

    /// True for a Draft the file may hold. One that is larger is not written: the HUD's next start would not
    /// read it back (a file of that size at the Draft's path is nothing the box wrote), and the box would come
    /// up empty with no word about it.
    ///
    /// @param text - The committed text.
    static func fits(_ text: String) -> Bool { text.utf8.count <= largestFile }

    /// The committed text after a change: the box's text as it was the last time it was settled.
    ///
    /// Settled means no composition was open: at the box's look at its text after an edit, and right after the
    /// input method (or a tool) put text in with `insertText` and left nothing marked (`InputBox.textSettled`).
    /// That second moment matters: the Japanese input method confirms one phrase and opens the next in the
    /// same key, so the box's own look, a moment later, finds a composition again, and without it a whole
    /// sentence stayed off the file (the review before the pull request). While a composition is open the
    /// settled text stands, whatever the composition does to the text meanwhile: a conversion of committed text
    /// done again takes that text out and puts it back as marked text, and typing over a selection replaces it.
    ///
    /// @param text - The box's text now.
    /// @param isComposing - True while the input method holds text that is not confirmed, also over text that
    ///   was confirmed before and is converted again.
    /// @param previous - The committed text so far.
    /// @returns `text` while no composition is open, `previous` otherwise.
    ///
    /// @example
    /// ```swift
    /// DraftSaveRule.committed(text: "日本語を", isComposing: false, previous: "日本語") // "日本語を"
    /// DraftSaveRule.committed(text: "にほんごを", isComposing: true, previous: "日本語を") // "日本語を"
    /// ```
    static func committed(text: String, isComposing: Bool, previous: String) -> String {
        isComposing ? previous : text
    }

    /// True when two texts are the same bytes of UTF-8.
    ///
    /// Why it exists: Swift's `==` takes a letter written in one code point and the same letter written in two
    /// (an `e` and a combining accent) for equal. An edit from one to the other then counted as no change, never
    /// reached the Draft file, and a restart gave the old bytes back, which matters for a name that must be exact
    /// (CodeRabbit on the pull request). Called by `InputBox` wherever it asks whether the Draft changed or is on file.
    ///
    /// @example
    /// ```swift
    /// DraftSaveRule.sameBytes("caf\u{E9}", "cafe\u{301}") // false, though "caf\u{E9}" == "cafe\u{301}"
    /// ```
    static func sameBytes(_ one: String, _ other: String) -> Bool {
        one.utf8.elementsEqual(other.utf8)
    }

    /// When the committed text must be written.
    ///
    /// @param lastChange - When the committed text last changed, nil when the file holds it.
    /// @param firstUnsaved - When it first changed since the last write, nil when the file holds it.
    /// @returns The moment of the write, or nil when nothing waits.
    static func due(lastChange: TimeInterval?, firstUnsaved: TimeInterval?) -> TimeInterval? {
        guard let lastChange, let firstUnsaved else { return nil }
        return min(lastChange + pause, firstUnsaved + longestWait)
    }
}
