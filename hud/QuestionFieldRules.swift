// The rules of the Question field and of a Side answer (issue 320): what a key does, where the field opens, what the HUD says
// while an answer is on its way, and which file of the Bridge is news. Plain functions, Foundation only: scripts/hud-unit
// compiles this file.
import Foundation

/// What the Question field does with a key.
enum QuestionKeyAction: Equatable {
    case send(String)
    case newline(removingBackslash: Bool)
    /// Close it and keep the text for the next opening.
    case close
    /// The key is taken and does nothing.
    case nothing
    /// The text view does what it always does with the key.
    case passThrough
}

/// How far an answer is (`bridge/side-answer.json`, written by hooks/side.ts).
struct SideAnswer: Decodable, Equatable {
    enum State: String, Decodable { case received, writing, looking, done, handed, failed }
    let v: Int
    let id: String
    /// Its number among the copies that wrote for the question: with a new one the text starts over.
    let attempt: Int
    let rev: Int
    let text: String
    let state: State
    var looking: String?
    var status: Int?
    /// The picture of a window that the copy saw, for a place in it (`@x…,…`).
    var picture: AnnotationShot?
}

/// The picture that `@x…,…` counts in: its size in pixels, and where it was taken in points.
struct AnnotationShot: Decodable, Equatable {
    let width: Double
    let height: Double
    let frame: [Double]
    /// The number of its window.
    var window: Int?
    /// Its file, and where the same window lies as it was taken later: a terminal goes on while the copy writes.
    var file: String?
    var now: String?

    /// Whether anybody can say that the window still shows what the picture does: by a second picture, or at least by its place.
    var canBeChecked: Bool { file != nil || window != nil }

    /// A pixel of the picture on the display; nil for one outside it.
    func point(_ pixel: CGPoint) -> CGPoint? {
        guard frame.count == 4, width > 0, height > 0, pixel.x <= width, pixel.y <= height else { return nil }
        return CGPoint(x: frame[0] + pixel.x * frame[2] / width, y: frame[1] + pixel.y * frame[3] / height)
    }
}

enum QuestionFieldRule {
    static let width: CGFloat = 380, height: CGFloat = 44, mostLines = 4
    /// From the pointer to the field's corner.
    static let gap: CGFloat = 12
    static let placeholder = "質問（⏎ で送信・esc で閉じる）"
    /// Behind words whose place was on the screen when the user asked.
    static let notOnScreen = "（今は画面にありません）"
    static let waitsForAct = "操作が終わるのを待っています"

    /// What a key does.
    ///
    /// @param isComposing - A composition of the input method was open as the key went down: the key is its own.
    static func action(for key: InputKey, text: String, caret: Int, selectionLength: Int, isComposing: Bool) -> QuestionKeyAction {
        if isComposing { return .passThrough }
        switch key {
        case let .enter(shift, option, isRepeat):
            if shift || option { return .newline(removingBackslash: false) }
            if InputBoxRule.returnBreaksLine(text: text, caret: caret, selectionLength: selectionLength) { return .newline(removingBackslash: true) }
            // The Return that confirmed a conversion repeats while it is held
            if isRepeat { return .nothing }
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? .nothing : .send(trimmed)
        case let .escape(isRepeat): return isRepeat ? .nothing : .close
        case .up, .down: return .passThrough
        }
    }

    /// Where the field opens: right of and under the pointer, on the other side of it where the area ends. All in points from
    /// the top left of the display.
    static func frame(pointer: CGPoint, height: CGFloat, area: CGRect) -> CGRect {
        var origin = CGPoint(x: pointer.x + gap, y: pointer.y + gap)
        if origin.x + width > area.maxX { origin.x = pointer.x - gap - width }
        if origin.y + height > area.maxY { origin.y = pointer.y - gap - height }
        return CGRect(x: min(max(origin.x, area.minX), area.maxX - width), y: min(max(origin.y, area.minY), area.maxY - height), width: width, height: height)
    }

    /// Whether a file of the Bridge says something new about the question that was sent last. A late piece of an older
    /// question, or of a copy whose place another took, never does.
    static func isNews(_ answer: SideAnswer, question: String?, seen: (attempt: Int, rev: Int)?) -> Bool {
        guard answer.v == 1, let question, answer.id == question else { return false }
        guard let seen else { return true }
        return (answer.attempt, answer.rev) > seen
    }

    // MARK: waiting

    /// The Bridge has not said that it has the question: the line is written once more, then the question has failed.
    static let writesAgainAfter = 1.5, isLostAfter = 5.0
    /// The Bridge ends an answer itself after 20 s, and a lookup after 45 s (hooks/side.ts). Nothing for longer: the session
    /// has ended in the middle of it.
    static func isGivenUp(_ state: SideAnswer.State?, silentFor silence: Double) -> Bool {
        switch state {
        case nil: return silence >= isLostAfter
        case .looking: return silence >= 50
        default: return silence >= 25
        }
    }
    /// Without a word of the answer the HUD says that it takes time.
    static let isSlowAfter = 6.0
    /// How long `メインに渡しました` and a failure stay.
    static let handedFor = 2.0, failedFor = 6.0

    /// What stands beside the dot while no word of the answer is there; nil for the dot alone.
    ///
    /// @param waited - Seconds since Return.
    static func note(for answer: SideAnswer?, waited: Double, keys: String) -> String? {
        switch answer?.state {
        case .looking: return "確認中：\(answer?.looking.flatMap { $0.isEmpty ? nil : $0 } ?? "調べています")"
        case .handed: return "メインに渡しました"
        case .failed: return failure(status: answer?.status, keys: keys)
        case nil where isGivenUp(nil, silentFor: waited): return failure(status: nil, keys: keys)
        case nil, .received: return waited >= isSlowAfter ? "時間がかかっています" : nil
        case .writing, .done: return nil
        }
    }

    /// The text is in the field again. It does not open by itself: the user has gone back to their app, and its keys would
    /// land in the field.
    static func failure(status: Int?, keys: String) -> String {
        "答えを取れませんでした\(status.map { "（\($0)）" } ?? "")。\(keys.isEmpty ? "もう一度質問してください" : "\(keys) で同じ質問が出ます")"
    }

    // MARK: what the copy is told of the screen

    /// A block of the page in sight.
    struct Block: Equatable { let number: Int, kind: String, text: String, inView: Bool }

    /// What the user sees, as the copy that answers reads it (`SCREEN` in hooks/sidePrompt.ts).
    ///
    /// @param hud - The HUD's own surfaces in sight, as {@link HUD.surfaceWords} names them.
    /// @param page - The Explainer's page in sight, 0 for none.
    static func screen(app: String, window: String, hud: [String], page: Int, blocks: [Block], selection: String) -> String {
        var lines = ["On screen", "Front app: \(app)\(window.isEmpty ? "" : ", window \"\(oneLine(window, 120))\"")"]
        if !hud.isEmpty { lines.append("HUD: " + hud.joined(separator: ", ")) }
        if page > 0, !blocks.isEmpty {
            lines.append("Blocks of the page:")
            lines += blocks.prefix(60).map { "p\(page).b\($0.number) \($0.kind) \"\(oneLine($0.text, $0.inView ? 1500 : 60))\"" }
        }
        if !selection.isEmpty { lines.append("Selected on the page: \"\(oneLine(selection, 1500))\"") }
        return lines.joined(separator: "\n")
    }

    /// The blocks in view, as `p2.b1 to p2.b4`.
    static func inView(page: Int, blocks: [Block]) -> String {
        let seen = blocks.filter(\.inView).map(\.number)
        guard let first = seen.first, let last = seen.last else { return "" }
        return first == last ? "p\(page).b\(first)" : "p\(page).b\(first) to p\(page).b\(last)"
    }

    static func oneLine(_ text: String, _ limit: Int) -> String {
        let line = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return line.count > limit ? line.prefix(limit) + "…" : line
    }
}
