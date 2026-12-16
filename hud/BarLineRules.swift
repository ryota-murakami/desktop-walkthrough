// The Status bar's line (issue 80): which one of the lines the HUD has at a refresh is shown. HUD.refresh works out
// each line (the stopped line, the line of the user's last press, a notice, the line that asks for a message after
// 中断, the typing line, the agent's line in status.txt); the choice between them is here, as one plain function that
// the U tests call with words in place of the HUD's lines.
import Foundation

/// What the user is doing, as far as the Status bar's line goes: {@link HUD.mode} as a type.
enum BarMode: String {
    /// Stop is on.
    case stopped
    /// The Mirror's Input box has the keyboard, or a Draft left there holds the agent's screen steps (`typing`).
    case typing
    /// Neither.
    case running
}

/// A line about a press of the user's, with the time since the press.
///
/// Why it exists: a press's line stands over the typing line for its first seconds only ({@link BarLineRule.line}),
/// so the line travels with the age of its press. Made by {@link HUD.pressLine} and {@link HUD.messageAskLine}.
struct BarPressLine<Line> {
    /// The line itself.
    let line: Line
    /// Seconds since the press, on the HUD's clock ({@link HUD.actingClock}).
    let secondsSincePress: TimeInterval
}

/// The choice of the Status bar's line, and the words of the line that asks for a message after 中断.
///
/// Why it exists: in the owner's walkthrough of 2026-12-16 a press of 中断 was followed by the typing line alone for
/// 64 s, because the bar hid the line of a press while the user typed; and a card's own line
/// (`あなたの番：…（終わったらHUDの「次へ」）`) came back once its card was answered. Called by {@link HUD.refresh} on
/// every tick and by {@link HUD.messageAskLine}; U331 to U335 call it with words.
enum BarLineRule {
    /// How long a press's line stands over the typing line, from the press: as long as a feedback button keeps its `✓`.
    static let pressOverTypingSeconds: TimeInterval = 4

    /// The line the Status bar shows.
    ///
    /// Stopped, the stopped line. Typing, the line of a press for its first 4 s, then the typing line: it is what says
    /// why the agent waits. Otherwise the line of a press on its way, a notice, the line that asks for the user's
    /// message, and last the agent's line; a line `status.txt` held when a card was answered asks for a press on a
    /// card that is gone, and the press's last line stands in for it.
    ///
    /// @param mode - Stopped, typing or running.
    /// @param press - The line of the input on its way (sending, arrived, not arrived yet, not sent); nil when none.
    /// @param notice - A notice of the moment (Default Layout applied or turned off, the oldest Note closed); nil when none.
    /// @param messageAsk - The line that asks for the user's message after 中断 of a reading card; nil when none.
    /// @param typing - The typing line, or the Draft's notice.
    /// @param stopped - The stopped line.
    /// @param agent - The agent's line, from `status.txt`.
    /// @param agentRetired - True while `status.txt` still holds the line it held when a card was answered.
    /// @param lastPress - The last line of the user's last press: it stands in for a retired agent line.
    /// @returns The line to show.
    ///
    /// @example
    /// ```swift
    /// BarLineRule.line(mode: .typing, press: BarPressLine(line: "「中断」を送信中…", secondsSincePress: 1), notice: nil,
    ///                  messageAsk: nil, typing: "入力中…", stopped: "停止しました…", agent: "…", agentRetired: false, lastPress: nil)
    /// // "「中断」を送信中…"
    /// ```
    static func line<Line>(mode: BarMode, press: BarPressLine<Line>?, notice: Line?, messageAsk: BarPressLine<Line>?,
                           typing: Line, stopped: Line, agent: Line, agentRetired: Bool, lastPress: Line?) -> Line {
        switch mode {
        case .stopped:
            return stopped
        case .typing:
            // Only the first seconds of a press stand over the typing line
            func fresh(_ press: BarPressLine<Line>?) -> Line? {
                guard let press, press.secondsSincePress < pressOverTypingSeconds else { return nil }
                return press.line
            }
            return fresh(press) ?? notice ?? fresh(messageAsk) ?? typing
        case .running:
            // A line written before a card was answered belongs to that card: the press's last line stands in for it
            let agentLine = agentRetired ? lastPress ?? agent : agent
            return press?.line ?? notice ?? messageAsk?.line ?? agentLine
        }
    }

    /// The words of the line that asks for the user's message once 中断 of a reading card reached the session.
    ///
    /// @param label - The words on the pressed answer (中断).
    /// @param agent - The agent's app as the bar names it (`Claude Code`).
    /// @param summon - The shortcut that summons the Mirror as the bar shows it (`⌃⌥⌘M`); nil without one.
    /// @returns The line's words.
    static func messageAskText(label: String, agent: String, summon: String?) -> String {
        // The shortcut is named only while one summons the Mirror, as in the Draft's notice
        "「\(label)」が \(agent) に届きました。ミラーの入力欄からメッセージを送ってください" + (summon.map { "（\($0)）" } ?? "")
    }
}
