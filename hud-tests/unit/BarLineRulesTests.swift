// Unit tests of hud/BarLineRules.swift (issue 80): which line the Status bar shows after a press, also while the user
// types (U331, U332), that a card's own line does not come back once the card was answered (U333), the order of the
// bar's lines (U334), and the words of the line that asks for a message after 中断 (U335).
// Each test is named by what the user sees and compares with hard-coded values.
import Foundation

/// U331 to U335: the Status bar's line.
func barLineRuleTests(_ report: TestReport) {
    // Value: protects=issue 80: the owner pressed 中断, began to type a question and saw only the typing line for 64 s;
    //   the line of a press now stands over the typing line, and over the Draft's notice, for the first 4 s after the
    //   press, and the typing line comes back after them;
    //   fails_when=the rule hides a press's line while the user types (as HUD.refresh did), or keeps it there for good;
    //   seam=none: the rule with words in place of the HUD's lines;
    //   no_claim=the HUD's clock and refresh (W131 and W132 in hud-acting-check)
    report.test("U331", "while the user types, a press's line stands over the typing line and the Draft's notice for 4 s after the press, then the typing line comes back") { expect in
        // Arrange
        let typingAt = { (seconds: TimeInterval) in
            BarLineRule.line(mode: .typing, press: BarPressLine(line: "「中断」を送信中…", secondsSincePress: seconds), notice: nil, messageAsk: nil,
                             typing: "入力中のため、エージェントの画面操作は待機しています", stopped: "停止しました。ミラーの入力欄からメッセージを送ると再開します",
                             agent: "ページ 3 を開きます", agentRetired: false, lastPress: nil)
        }
        let draftAt = { (seconds: TimeInterval) in
            BarLineRule.line(mode: .typing, press: BarPressLine(line: "「次へ」が Claude Code に届きました。応答を待っています…", secondsSincePress: seconds),
                             notice: nil, messageAsk: nil, typing: "ミラーの入力欄に書きかけがあります。画面操作は 30 秒待ちます",
                             stopped: "停止しました。ミラーの入力欄からメッセージを送ると再開します", agent: "ページ 3 を開きます", agentRetired: false, lastPress: nil)
        }
        // Act
        let typing = [typingAt(0), typingAt(3.99), typingAt(4), typingAt(60)]
        let draft = [draftAt(0.5), draftAt(4.5)]
        // Assert
        expect.equal(typing, ["「中断」を送信中…", "「中断」を送信中…", "入力中のため、エージェントの画面操作は待機しています", "入力中のため、エージェントの画面操作は待機しています"],
                     "the bar's line 0, 3.99, 4 and 60 s after the press, while the Input box has the keyboard")
        expect.equal(draft, ["「次へ」が Claude Code に届きました。応答を待っています…", "ミラーの入力欄に書きかけがあります。画面操作は 30 秒待ちます"],
                     "the bar's line 0.5 and 4.5 s after the press, while a Draft waits")
    }

    // Value: protects=issue 80: after 中断 of a reading card the bar asks for the user's message, with no time limit,
    //   and while the user types it stands over the typing line for the first 4 s after the press like any press's line;
    //   fails_when=the rule drops the line that asks for a message, gives it a time limit, or hides it while the user
    //   types right after the press;
    //   seam=none: the rule with words in place of the HUD's lines;
    //   no_claim=when the HUD makes or ends the request (W135 in hud-acting-check)
    report.test("U332", "after 中断 the line that asks for a message stays with no time limit, and stands over the typing line for 4 s after the press") { expect in
        // Arrange
        let ask = "「中断」が Claude Code に届きました。ミラーの入力欄からメッセージを送ってください（⌃⌥⌘M）"
        let lineAt = { (mode: BarMode, seconds: TimeInterval) in
            BarLineRule.line(mode: mode, press: nil, notice: nil, messageAsk: BarPressLine(line: ask, secondsSincePress: seconds),
                             typing: "入力中のため、エージェントの画面操作は待機しています", stopped: "停止しました。ミラーの入力欄からメッセージを送ると再開します",
                             agent: "🙋 あなたの番：ページ 3 を読んでください（終わったらHUDの「次へ」）", agentRetired: false, lastPress: nil)
        }
        // Act
        let running = [lineAt(.running, 0.5), lineAt(.running, 3600)]
        let typing = [lineAt(.typing, 3), lineAt(.typing, 5)]
        // Assert
        expect.equal(running, ["「中断」が Claude Code に届きました。ミラーの入力欄からメッセージを送ってください（⌃⌥⌘M）",
                               "「中断」が Claude Code に届きました。ミラーの入力欄からメッセージを送ってください（⌃⌥⌘M）"],
                     "the bar's line 0.5 s and an hour after the press, while the user does not type")
        expect.equal(typing, ["「中断」が Claude Code に届きました。ミラーの入力欄からメッセージを送ってください（⌃⌥⌘M）", "入力中のため、エージェントの画面操作は待機しています"],
                     "the bar's line 3 and 5 s after the press, while the user types")
    }

    // Value: protects=issue 80: dw wait-user writes the card's own line (あなたの番：…（終わったらHUDの「次へ」）) and the
    //   agent's next dw say used to replace it; with the receipt on the HUD that line came back after the press's line
    //   and asked for a press on a card that is gone: while status.txt still holds it, the press's last line stands in;
    //   once status.txt changed, the agent's line shows;
    //   fails_when=the rule shows status.txt's line whatever it held when the card was answered;
    //   seam=none: the rule with words in place of the HUD's lines;
    //   no_claim=how the HUD tells a retired line (status.txt's stamp at the press, W136 in hud-acting-check)
    report.test("U333", "a card's own line from before its answer does not come back: the press's last line stands in until status.txt changes") { expect in
        // Arrange
        let lineWith = { (agent: String, retired: Bool) in
            BarLineRule.line(mode: .running, press: nil, notice: nil, messageAsk: nil, typing: "入力中のため、エージェントの画面操作は待機しています",
                             stopped: "停止しました。ミラーの入力欄からメッセージを送ると再開します", agent: agent, agentRetired: retired,
                             lastPress: "「次へ」が Claude Code に届きました。応答を待っています…")
        }
        // Act
        let retired = lineWith("🙋 あなたの番：ページ 3 を読んでください（終わったらHUDの「次へ」）", true)
        let changed = lineWith("ページ 4 を開きます", false)
        // Assert
        expect.equal(retired, "「次へ」が Claude Code に届きました。応答を待っています…", "the bar's line while status.txt holds the card's own line")
        expect.equal(changed, "ページ 4 を開きます", "the bar's line once status.txt holds the agent's next line")
    }

    // Value: protects=issue 80: the order of the bar's lines: Stop first; then a press's line, a notice of the moment, the
    //   line that asks for a message, and the agent's line; while the user types, a fresh press's line, a notice and a
    //   fresh request for a message come before the typing line;
    //   fails_when=a line with no time limit (the request for a message) hides a press's line or a notice, or Stop's
    //   line gives way to any other;
    //   seam=none: the rule with words in place of the HUD's lines;
    //   no_claim=the notices' own 4 s (W44 and W112 in hud-acting-check)
    report.test("U334", "the bar shows Stop first, then a press's line, a notice, the request for a message and the agent's line, in that order") { expect in
        // Arrange
        let press = BarPressLine(line: "「次へ」を送信中…", secondsSincePress: 1)
        let ask = BarPressLine(line: "「中断」が Claude Code に届きました。ミラーの入力欄からメッセージを送ってください", secondsSincePress: 1)
        let lineOf = { (mode: BarMode, press: BarPressLine<String>?, notice: String?, ask: BarPressLine<String>?) in
            BarLineRule.line(mode: mode, press: press, notice: notice, messageAsk: ask, typing: "入力中のため、エージェントの画面操作は待機しています",
                             stopped: "停止しました。ミラーの入力欄からメッセージを送ると再開します", agent: "ページ 3 を開きます", agentRetired: false, lastPress: nil)
        }
        // Act
        let running = [lineOf(.stopped, press, "Default Layout を適用しました（設定 → Layout）", ask),
                       lineOf(.running, press, "Default Layout を適用しました（設定 → Layout）", ask),
                       lineOf(.running, nil, "Default Layout を適用しました（設定 → Layout）", ask),
                       lineOf(.running, nil, nil, ask),
                       lineOf(.running, nil, nil, nil)]
        let typing = [lineOf(.typing, press, "古いメモ「最初の質問」を閉じました", ask),
                      lineOf(.typing, nil, "古いメモ「最初の質問」を閉じました", ask),
                      lineOf(.typing, nil, nil, ask)]
        // Assert
        expect.equal(running, ["停止しました。ミラーの入力欄からメッセージを送ると再開します", "「次へ」を送信中…", "Default Layout を適用しました（設定 → Layout）",
                               "「中断」が Claude Code に届きました。ミラーの入力欄からメッセージを送ってください", "ページ 3 を開きます"],
                     "the bar's line stopped, then running with one line fewer each time")
        expect.equal(typing, ["「次へ」を送信中…", "古いメモ「最初の質問」を閉じました", "「中断」が Claude Code に届きました。ミラーの入力欄からメッセージを送ってください"],
                     "the bar's line while the user types, with one line fewer each time")
    }

    // Value: protects=issue 80: the words of the line that asks for a message after 中断 of a reading card name the
    //   agent's app and, while a shortcut summons the Mirror, that shortcut as the bar shows it elsewhere;
    //   fails_when=the words change, name no app, or name a shortcut that is not set;
    //   seam=none;
    //   no_claim=how the HUD reads the shortcut from settings.json (HUD.typingStatusText reads it the same way)
    report.test("U335", "the line after 中断 asks for a message from the Mirror's Input box and names the shortcut that summons it, when one is set") { expect in
        // Arrange & Act
        let withShortcut = BarLineRule.messageAskText(label: "中断", agent: "Claude Code", summon: "⌃⌥⌘M")
        let withoutShortcut = BarLineRule.messageAskText(label: "中断", agent: "Antigravity", summon: nil)
        // Assert
        expect.equal(withShortcut, "「中断」が Claude Code に届きました。ミラーの入力欄からメッセージを送ってください（⌃⌥⌘M）", "the line with ⌃⌥⌘M set")
        expect.equal(withoutShortcut, "「中断」が Antigravity に届きました。ミラーの入力欄からメッセージを送ってください", "the line with no shortcut set")
    }
}
