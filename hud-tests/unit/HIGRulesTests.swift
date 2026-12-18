// Unit tests of hud/HIGRules.swift (issue #2, Later HIG additions to the HUD):
// - Menu bar NSStatusItem state presentation (U245 to U247)
// - Stop shortcut move, summon-Mirror default, and macOS HIG shortcut conflict detection (U248 to U250)
// - System notifications for out-of-sight / unanswered Prompt cards, safe backend selection, and verb defaults (U251 to U254)
// - System Light/Dark appearance palettes, TUI Mirror protection, and Mermaid theme choice (U255 to U259)
// - Optional Liquid Glass gating and dark dimming scrim on macOS 26+ (U260 to U261)
// - Parked Prompt card strip click and hand-button reveal state machine (U262 to U265)
// - The message of a Prompt card answer no dw process waits for, with the pause hint of a reading card (U268 to U270)
// - Which ask.json makes a reading card: a JSON boolean true only, as dw reads it (U271 to U273)
// - One line appended to a file dw and the Bridges write too: whole, never through a link or into a pipe (U278 to U280)
// - ask.json taken by rename at a press, a card not pressed put back, a newer card left in place (U281)
// - Which dw waits for which card, and an answer whose dw is gone taken back (U282 and U283)
// - The reading card's Playground button: its message, its mark, its button and its reminder (U284 to U287)
// - The Prompt card's row of buttons on one row and on two (U288 and U289)
// Each test is named by observable behavior and asserts hard-coded expected values.
import Foundation

/// U245 to U247: menu bar NSStatusItem SF Symbols, labels, and stop menu item titles.
func menuBarStateRuleTests(_ report: TestReport) {
    report.test("U245", "menu bar status item shows cursor-motionlines symbol and agent name while acting") { expect in
        // Arrange
        let activity: Activity = .performing
        // Act
        let shown = MenuBarStateRule.presentation(activity: activity, stopped: false, hudHidden: false, agentLabel: "Claude")
        // Assert
        expect.equal(shown.symbol, "cursorarrow.motionlines", "SF Symbol while acting")
        expect.equal(shown.statusTitle, "状態：Claude が Mac を操作中", "menu status title while acting")
        expect.equal(shown.accessibilityDescription, "状態：Claude が Mac を操作中", "VoiceOver description")
        expect.equal(shown.stopTitle, "エージェントを停止", "stop menu item title")
        expect.equal(shown.stopEnabled, true, "stop menu item enabled")
    }

    report.test("U246", "stopped state overrides underlying activity in menu bar and switches action to resume") { expect in
        // Arrange
        let activity: Activity = .performing
        // Act
        let shown = MenuBarStateRule.presentation(activity: activity, stopped: true, hudHidden: false, agentLabel: "Antigravity")
        // Assert
        expect.equal(shown.symbol, "stop.circle.fill", "SF Symbol while stopped")
        expect.equal(shown.statusTitle, "状態：停止中", "menu status title while stopped")
        expect.equal(shown.stopTitle, "停止を解除", "clear-stop menu item title")
    }

    report.test("U247", "hidden HUD appends hidden note in menu bar and maps every non-acting activity to a distinct SF Symbol") { expect in
        // Arrange & Act
        let preparing = MenuBarStateRule.presentation(activity: .preparing, stopped: false, hudHidden: true, agentLabel: "Antigravity")
        let waiting = MenuBarStateRule.presentation(activity: .waiting, stopped: false, hudHidden: false)
        let thinking = MenuBarStateRule.presentation(activity: .thinking, stopped: false, hudHidden: false)
        let skill = MenuBarStateRule.presentation(activity: .skill, stopped: false, hudHidden: false)
        let other = MenuBarStateRule.presentation(activity: .other, stopped: false, hudHidden: false)
        // Assert
        expect.equal(preparing.symbol, "ellipsis.circle", "preparing SF Symbol")
        expect.equal(preparing.statusTitle, "状態：Antigravity が次の操作を準備中（HUD 非表示）", "hidden preparing status title")
        expect.equal(waiting.symbol, "pause.circle.fill", "waiting SF Symbol")
        expect.equal(thinking.symbol, "brain", "thinking SF Symbol")
        expect.equal(skill.symbol, "hammer.fill", "skill SF Symbol")
        expect.equal(other.symbol, "gearshape.fill", "other SF Symbol")
    }
}

/// U248 to U250: stop shortcut move, summon-Mirror default, and HIG standard shortcut conflict checks.
func shortcutConflictRuleTests(_ report: TestReport) {
    report.test("U248", "stop shortcut uses Control-Option-Command-S and summon-Mirror defaults to Control-Option-Command-M, neither conflicting with macOS") { expect in
        // Arrange & Act
        let stopConflict = ShortcutConflictRule.standardConflict(
            keyCode: ShortcutConflictRule.stopKeyCode,
            modifiers: ShortcutConflictRule.stopModifiers
        )
        let summonConflict = ShortcutConflictRule.standardConflict(
            keyCode: ShortcutConflictRule.summonMirrorKeyCode,
            modifiers: ShortcutConflictRule.summonMirrorModifiers
        )
        // Assert
        expect.equal(ShortcutConflictRule.stopKeyCode, 1, "stop key code (kVK_ANSI_S)")
        expect.equal(ShortcutConflictRule.stopModifiers, 6400, "stop modifiers (control | option | command)")
        expect.equal(ShortcutConflictRule.stopDisplay, "⌃⌥⌘S", "stop display text")
        expect.equal(ShortcutConflictRule.summonMirrorKeyCode, 46, "summon-Mirror key code (kVK_ANSI_M)")
        expect.equal(ShortcutConflictRule.summonMirrorModifiers, 6400, "summon-Mirror modifiers (control | option | command)")
        expect.equal(ShortcutConflictRule.summonMirrorDisplay, "⌃⌥⌘M", "summon-Mirror display text")
        expect.equal(stopConflict, nil, "no macOS conflict for ⌃⌥⌘S")
        expect.equal(summonConflict, nil, "no macOS conflict for ⌃⌥⌘M")
    }

    report.test("U249", "Control-Option-Command-Period and standard macOS shortcuts are rejected by the recorder") { expect in
        // Arrange
        let oldStopModifiers = ShortcutConflictRule.controlOptionCommand
        // Act
        let oldStop = ShortcutConflictRule.validate(keyCode: ShortcutConflictRule.keyPeriod, modifiers: oldStopModifiers, isModifiersOnly: false)
        let spotlight = ShortcutConflictRule.validate(keyCode: ShortcutConflictRule.keySpace, modifiers: ShortcutConflictRule.cmdFlag, isModifiersOnly: false)
        let quit = ShortcutConflictRule.validate(keyCode: ShortcutConflictRule.keyQ, modifiers: ShortcutConflictRule.cmdFlag, isModifiersOnly: false)
        let screenshot = ShortcutConflictRule.validate(keyCode: ShortcutConflictRule.key4, modifiers: ShortcutConflictRule.shiftFlag | ShortcutConflictRule.cmdFlag, isModifiersOnly: false)
        // Assert
        expect.equal(oldStop, .rejected("macOS 標準と競合"), "⌃⌥⌘. conflicts with HIG Increase screen contrast")
        expect.equal(spotlight, .rejected("macOS 標準と競合"), "⌘Space conflicts with Spotlight")
        expect.equal(quit, .rejected("macOS 標準と競合"), "⌘Q conflicts with Quit")
        expect.equal(screenshot, .rejected("macOS 標準と競合"), "⇧⌘4 conflicts with Screenshot")
    }

    report.test("U250", "recorder rejects bare keys, fixed stop/copy shortcuts, and sibling HUD shortcuts while accepting free chords") { expect in
        // Arrange
        let assigned = [(label: "HUD を隠す", keyCode: 4, modifiers: ShortcutConflictRule.controlOptionCommand, isModifiersOnly: false)]
        // Act
        let bare = ShortcutConflictRule.validate(keyCode: ShortcutConflictRule.keyM, modifiers: ShortcutConflictRule.shiftFlag, isModifiersOnly: false)
        let stopHit = ShortcutConflictRule.validate(keyCode: ShortcutConflictRule.stopKeyCode, modifiers: ShortcutConflictRule.stopModifiers, isModifiersOnly: false)
        let copyHit = ShortcutConflictRule.validate(keyCode: ShortcutConflictRule.copyKeyCode, modifiers: ShortcutConflictRule.copyModifiers, isModifiersOnly: false)
        let siblingHit = ShortcutConflictRule.validate(keyCode: 4, modifiers: ShortcutConflictRule.controlOptionCommand, isModifiersOnly: false, assigned: assigned)
        let freeSummon = ShortcutConflictRule.validate(keyCode: ShortcutConflictRule.summonMirrorKeyCode, modifiers: ShortcutConflictRule.summonMirrorModifiers, isModifiersOnly: false, assigned: assigned)
        let modifierChord = ShortcutConflictRule.validate(keyCode: 999, modifiers: 0b0010_0010, isModifiersOnly: true, assigned: assigned)
        // Assert
        expect.equal(bare, .rejected("修飾キーが必要"), "shift-only key rejected")
        expect.equal(stopHit, .rejected("停止で使用中"), "fixed stop shortcut rejected")
        expect.equal(copyHit, .rejected("コピーで使用中"), "fixed copy shortcut rejected")
        expect.equal(siblingHit, .rejected("HUD を隠すで使用中"), "sibling HUD shortcut rejected")
        expect.equal(freeSummon, .ok, "⌃⌥⌘M accepted")
        expect.equal(modifierChord, .ok, "modifier-only chord accepted")
    }
}

/// U251 to U254: system notification trigger, urgency, safe backend selection, and verb defaults.
func askNotificationRuleTests(_ report: TestReport) {
    report.test("U251", "default prompt answer label uses verb 続ける instead of OK and falls back on blank strings") { expect in
        // Arrange & Act
        let missing = AskNotificationRule.resolvedLabel(nil, fallback: AskNotificationRule.defaultOKLabel)
        let blank = AskNotificationRule.resolvedLabel("   \n ", fallback: AskNotificationRule.defaultOKLabel)
        let custom = AskNotificationRule.resolvedLabel("  実行する ", fallback: AskNotificationRule.defaultOKLabel)
        // Assert
        expect.equal(AskNotificationRule.defaultOKLabel, "続ける", "default OK label is verb 続ける")
        expect.equal(AskNotificationRule.defaultNoLabel, "キャンセル", "default No label is キャンセル")
        expect.equal(missing, "続ける", "nil falls back to 続ける")
        expect.equal(blank, "続ける", "whitespace falls back to 続ける")
        expect.equal(custom, "実行する", "explicit verb label is trimmed and kept")
    }

    report.test("U252", "notification urgency is time-sensitive only when a walkthrough waiter blocks on the answer") { expect in
        // Arrange & Act
        let blocking = AskNotificationRule.urgency(waiterAlive: true)
        let idle = AskNotificationRule.urgency(waiterAlive: false)
        // Assert
        expect.equal(blocking, .timeSensitive, "active waiter uses time-sensitive")
        expect.equal(idle, .active, "no waiter uses active (respects Focus)")
    }

    report.test("U253", "standalone StatusHUD binary without .app bundle uses osascript fallback instead of crashing UNUserNotificationCenter") { expect in
        // Arrange & Act
        let standalone = AskNotificationRule.backend(bundleIdentifier: nil, bundlePathExtension: "")
        let bareWithId = AskNotificationRule.backend(bundleIdentifier: "dev.dw.hud", bundlePathExtension: "")
        let appNoId = AskNotificationRule.backend(bundleIdentifier: nil, bundlePathExtension: "app")
        let bundledApp = AskNotificationRule.backend(bundleIdentifier: "dev.dw.StatusHUD", bundlePathExtension: "app")
        // Assert
        expect.equal(standalone, .osascriptFallback, "unsigned binary without bundle ID uses safe fallback")
        expect.equal(bareWithId, .osascriptFallback, "non-.app executable uses safe fallback")
        expect.equal(appNoId, .osascriptFallback, ".app without bundle ID uses safe fallback")
        expect.equal(bundledApp, .userNotifications, "proper .app bundle with bundle ID uses UNUserNotificationCenter")
    }

    report.test("U254", "prompt notification fires at most once per question after 2 s out of sight or 30 s unanswered") { expect in
        // Arrange & Act
        let transient = AskNotificationRule.shouldNotify(askID: "q1", alreadyNotifiedID: nil, settingOn: true, outOfSightFor: 1.9, unansweredFor: 5.0)
        let outOfSight = AskNotificationRule.shouldNotify(askID: "q1", alreadyNotifiedID: nil, settingOn: true, outOfSightFor: 2.0, unansweredFor: 5.0)
        let alreadySent = AskNotificationRule.shouldNotify(askID: "q1", alreadyNotifiedID: "q1", settingOn: true, outOfSightFor: 10.0, unansweredFor: 40.0)
        let unanswered = AskNotificationRule.shouldNotify(askID: "q2", alreadyNotifiedID: "q1", settingOn: true, outOfSightFor: 0.0, unansweredFor: 30.0)
        let settingOff = AskNotificationRule.shouldNotify(askID: "q2", alreadyNotifiedID: nil, settingOn: false, outOfSightFor: 10.0, unansweredFor: 60.0)
        let noQuestion = AskNotificationRule.shouldNotify(askID: "", alreadyNotifiedID: nil, settingOn: true, outOfSightFor: 10.0, unansweredFor: 60.0)
        // Assert
        expect.equal(transient, false, "brief 1.9 s flicker does not notify")
        expect.equal(outOfSight, true, "2.0 s out of sight triggers notification")
        expect.equal(alreadySent, false, "same question never notifies twice")
        expect.equal(unanswered, true, "30 s unanswered triggers notification for new question")
        expect.equal(settingOff, false, "ask.notify off suppresses notification")
        expect.equal(noQuestion, false, "empty askID never notifies")
    }

    report.test("U266", "osascript fallback inserts -- before user text so leading dashes are never parsed as CLI flags") { expect in
        // Arrange
        let script = "on run argv\nend run"
        // Act
        let args = AskNotificationRule.osascriptArguments(script: script, question: "-e 確認しますか", title: "Claude からの確認", subtitle: "「続ける」／「キャンセル」")
        // Assert
        expect.equal(args, ["-e", script, "--", "-e 確認しますか", "Claude からの確認", "「続ける」／「キャンセル」"], "argv separates options with -- before payload")
    }
}

/// U268 to U270: the message a Prompt card answer sends when no `dw` process waits for it (issue 63).
func lateAnswerMessageTests(_ report: TestReport) {
    // Value: protects=issue 63: a 中断 pressed on a reading card after the dw wait ended tells the agent it is a pause,
    //   so it asks nothing and waits; a reading card whose second answer was renamed with --no says the same;
    //   fails_when=lateAnswerMessage drops or rewords the hint, or adds it only when the label reads 中断;
    //   no_claim=that answerAsk passes the card's read flag and the pressed answer (W86 in hud-acting-check)
    report.test("U268", "a late 中断 on a reading card tells the agent to ask nothing and wait for the user's signal") { expect in
        // Arrange
        let question = "🙋 解説 2 を読んでください"
        // Act
        let paused = AskNotificationRule.lateAnswerMessage(question: question, label: "中断", secondAnswer: true, readingCard: true)
        let renamed = AskNotificationRule.lateAnswerMessage(question: question, label: "あとで", secondAnswer: true, readingCard: true)
        // Assert
        expect.equal(paused, "[HUD] 🙋 解説 2 を読んでください → 「中断」を押しました（読むのを中断：何も聞かずに、続きの合図を待つ）",
                     "message for 中断 on a reading card")
        expect.equal(renamed, "[HUD] 🙋 解説 2 を読んでください → 「あとで」を押しました（読むのを中断：何も聞かずに、続きの合図を待つ）",
                     "message for a reading card's second answer renamed with --no")
    }

    // Value: protects=issue 63: a late 次へ on a reading card reaches the agent as the plain message it always was;
    //   fails_when=lateAnswerMessage adds the pause hint to the first answer;
    //   no_claim=that answerAsk tells the first answer from the second (W86 in hud-acting-check)
    report.test("U269", "a late 次へ on a reading card reaches the agent as the plain message, without the pause hint") { expect in
        // Arrange
        let question = "🙋 解説 2 を読んでください"
        // Act
        let next = AskNotificationRule.lateAnswerMessage(question: question, label: "次へ", secondAnswer: false, readingCard: true)
        // Assert
        expect.equal(next, "[HUD] 🙋 解説 2 を読んでください → 「次へ」を押しました", "message for 次へ on a reading card")
    }

    // Value: protects=issue 63: the second answer of any card that is not a reading card (dw wait-user without --read,
    //   dw ask) reaches the agent as the plain message, even when its label holds the word 中断;
    //   fails_when=lateAnswerMessage adds the pause hint without the read flag, or keys it on the label's words;
    //   no_claim=that the HUD reads "read" from ask.json and forgets it with the card (W86 in hud-acting-check)
    report.test("U270", "a late second answer on a card that is not a reading card reaches the agent as the plain message, without the pause hint") { expect in
        // Arrange
        let handOver = "🙋 設定を開いてください"
        let approval = "❓ このファイルを消しますか"
        // Act
        let cannot = AskNotificationRule.lateAnswerMessage(question: handOver, label: "できない・中断", secondAnswer: true, readingCard: false)
        let cancel = AskNotificationRule.lateAnswerMessage(question: approval, label: "キャンセル", secondAnswer: true, readingCard: false)
        // Assert
        expect.equal(cannot, "[HUD] 🙋 設定を開いてください → 「できない・中断」を押しました", "message for できない・中断 on a dw wait-user card")
        expect.equal(cancel, "[HUD] ❓ このファイルを消しますか → 「キャンセル」を押しました", "message for キャンセル on a dw ask card")
    }
}

/// The object `JSONSerialization` makes of an `ask.json` text, as `HUD.updateAsk` parses the file.
///
/// Why it exists: U271 to U273 feed {@link AskNotificationRule.isReadingCard} the values the HUD gets,
/// where a JSON `1` and a JSON `true` are both `NSNumber`s; Swift literals would not be.
///
/// @param json - The text of an `ask.json`.
/// @returns Its keys and values, or an empty object when the text is no JSON object.
private func askJSON(_ json: String) -> [String: Any] {
    ((try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any]) ?? [:]
}

/// U271 to U273: which `ask.json` makes a reading card, the same for the HUD as for `dw` (issue 65).
func readingCardTests(_ report: TestReport) {
    // Value: protects=issue 65: the card dw wait-user --read writes ("read": true) is a reading card, so a late 中断 on it
    //   carries the pause hint, and "read": false is not one;
    //   fails_when=isReadingCard rejects a JSON true (a type test that never matches) or reads false as true;
    //   no_claim=that updateAsk calls it on every parse and forgets the flag with the card (W86 and W88 in hud-acting-check)
    report.test("U271", "a card whose ask.json says \"read\": true is a reading card, and one that says \"read\": false is not") { expect in
        // Arrange
        let reading = askJSON(#"{"id":"r-1","read":true,"text":"解説 2 を読んでください"}"#)
        let notReading = askJSON(#"{"id":"r-2","read":false,"text":"解説 2 を読んでください"}"#)
        // Act
        let readingIsReadingCard = AskNotificationRule.isReadingCard(read: reading["read"])
        let notReadingIsReadingCard = AskNotificationRule.isReadingCard(read: notReading["read"])
        // Assert
        expect.equal(readingIsReadingCard, true, "reading card for \"read\": true")
        expect.equal(notReadingIsReadingCard, false, "reading card for \"read\": false")
    }

    // Value: protects=issue 65: "read": 1 or 1.0, which JSONSerialization hands over as an NSNumber that as? Bool reads as
    //   true, makes no reading card, as jq's .read == true says in dw wait-user --wait, so the HUD adds no pause hint
    //   that the waiting dw would not print;
    //   fails_when=isReadingCard casts with as? Bool or reads the number's value;
    //   no_claim=that a writer emits a number (cmd_ask writes true or no key)
    report.test("U272", "a card whose ask.json says \"read\": 1 or 1.0 is not a reading card, as dw wait-user --wait reads it") { expect in
        // Arrange
        let one = askJSON(#"{"id":"r-3","read":1,"text":"解説 2 を読んでください"}"#)
        let onePointZero = askJSON(#"{"id":"r-4","read":1.0,"text":"解説 2 を読んでください"}"#)
        // Act
        let oneIsReadingCard = AskNotificationRule.isReadingCard(read: one["read"])
        let onePointZeroIsReadingCard = AskNotificationRule.isReadingCard(read: onePointZero["read"])
        // Assert
        expect.equal(oneIsReadingCard, false, "reading card for \"read\": 1")
        expect.equal(onePointZeroIsReadingCard, false, "reading card for \"read\": 1.0")
    }

    // Value: protects=issue 65: "read" as the string "true", as null, or no "read" at all makes no reading card, as jq's
    //   .read == true says in dw wait-user --wait;
    //   fails_when=isReadingCard reads the words of a string, or takes null or a missing key for true;
    //   no_claim=that a writer emits a string or null (cmd_ask writes true or no key)
    report.test("U273", "a card whose ask.json says \"read\": \"true\" or null, or has no \"read\", is not a reading card") { expect in
        // Arrange
        let text = askJSON(#"{"id":"r-5","read":"true","text":"解説 2 を読んでください"}"#)
        let null = askJSON(#"{"id":"r-6","read":null,"text":"解説 2 を読んでください"}"#)
        let missing = askJSON(#"{"id":"r-7","text":"設定を開いてください"}"#)
        // Act
        let textIsReadingCard = AskNotificationRule.isReadingCard(read: text["read"])
        let nullIsReadingCard = AskNotificationRule.isReadingCard(read: null["read"])
        let missingIsReadingCard = AskNotificationRule.isReadingCard(read: missing["read"])
        // Assert
        expect.equal(textIsReadingCard, false, "reading card for \"read\": \"true\"")
        expect.equal(nullIsReadingCard, false, "reading card for \"read\": null")
        expect.equal(missingIsReadingCard, false, "reading card without \"read\"")
    }
}

/// U274 to U277: where a press on a Prompt card goes once `dw` may have replaced the card (issue 68), the journal
/// line of an answer that went to the inbox, and what a press on a replaced card leaves out.
func answerRouteTests(_ report: TestReport) {
    // Value: protects=after a press on a card dw had replaced, a press within one double-click interval is passed over,
    //   so the second click of a double click is no answer to the card that opened in its place; a press after the
    //   interval, and any press when the last one was on the open card, counts;
    //   fails_when=ignoresPress stops reading the time since the press on the replaced card, passes presses over with
    //   no such press before, or takes the end of the interval for inside it;
    //   why_new=the new card opens at once under the pointer since issue 68 (it was removed before), found by the
    //   adversarial review of /gstack-ship;
    //   seam=none;
    //   no_claim=that answerAsk asks the rule first (W90 in hud-acting-check)
    report.test("U276", "the second click of a double click on a replaced Prompt card is no answer to the card that opens in its place") { expect in
        // Arrange
        let pressed = Date(timeIntervalSince1970: 1_000)
        // Act
        let secondClick = AskNotificationRule.ignoresPress(at: pressed.addingTimeInterval(0.2), afterPressOnReplacedCardAt: pressed, doubleClickInterval: 0.5)
        let atTheInterval = AskNotificationRule.ignoresPress(at: pressed.addingTimeInterval(0.5), afterPressOnReplacedCardAt: pressed, doubleClickInterval: 0.5)
        let later = AskNotificationRule.ignoresPress(at: pressed.addingTimeInterval(2), afterPressOnReplacedCardAt: pressed, doubleClickInterval: 0.5)
        let noReplacedPress = AskNotificationRule.ignoresPress(at: pressed, afterPressOnReplacedCardAt: nil, doubleClickInterval: 0.5)
        // Assert
        expect.equal(secondClick, true, "a press 0.2 s after a press on a replaced card is passed over")
        expect.equal(atTheInterval, false, "a press exactly one double-click interval later counts")
        expect.equal(later, false, "a press 2 s later counts")
        expect.equal(noReplacedPress, false, "a press with no press on a replaced card before it counts")
    }

    // Value: protects=the first answer of a card clears the page in front, except on a card dw has replaced, whose page
    //   may no longer be the one in front; the second answer clears nothing;
    //   fails_when=celebratesClear lets a press on a replaced card clear the page in front (it would be marked read for
    //   a press that was about the page before), or stops clearing on the open card;
    //   why_new=answerAsk cleared before it knew the route, found by the Codex review of /gstack-ship;
    //   seam=none;
    //   no_claim=what celebrateClear draws and writes (it needs a page in front)
    report.test("U277", "the first answer on a Prompt card dw has replaced does not mark the page in front as read") { expect in
        // Act
        let openCard = AskNotificationRule.celebratesClear(firstAnswer: true, route: .answer)
        let lateOnOpenCard = AskNotificationRule.celebratesClear(firstAnswer: true, route: .lateAnswer)
        let replacedCard = AskNotificationRule.celebratesClear(firstAnswer: true, route: .lateAnswerToReplacedCard)
        let secondAnswer = AskNotificationRule.celebratesClear(firstAnswer: false, route: .answer)
        // Assert
        expect.equal(openCard, true, "first answer on the open card, dw waiting")
        expect.equal(lateOnOpenCard, true, "first answer on the open card, no dw waiting")
        expect.equal(replacedCard, false, "first answer on a card dw replaced")
        expect.equal(secondAnswer, false, "second answer on the open card")
    }

    // Value: protects=the Walkthrough Record's journal line of an answer that went to the inbox: a late answer to the
    //   open card keeps the plain line; a press on a card dw replaced or withdrew names the question it answers and says
    //   which of the two happened;
    //   fails_when=lateAnswerJournalLine drops the question of a replaced or withdrawn card (the line then reads as the
    //   answer to the next question in the journal), mixes up replaced and withdrawn, or adds the question to a plain
    //   late answer;
    //   why_new=the line named no question and said replaced for a withdrawn card, found by the review of /gstack-ship;
    //   seam=none;
    //   no_claim=that answerAsk appends the line to journal.md (the acting check sets no record folder)
    report.test("U275", "the journal line of a late answer names the question pressed when the card was replaced or withdrawn, and says which") { expect in
        // Act
        let late = AskNotificationRule.lateAnswerJournalLine(question: "❓ このファイルを消しますか", label: "続ける",
                                                             route: .lateAnswer, replacedByAnotherCard: false)
        let replaced = AskNotificationRule.lateAnswerJournalLine(question: "❓ このファイルを消しますか", label: "続ける",
                                                                 route: .lateAnswerToReplacedCard, replacedByAnotherCard: true)
        let withdrawn = AskNotificationRule.lateAnswerJournalLine(question: "🙋 設定を開いてください", label: "できない・中断",
                                                                  route: .lateAnswerToReplacedCard, replacedByAnotherCard: false)
        // Assert
        expect.equal(late, "  → 「続ける」（待ち受けが無かったので、メッセージで届けた）", "journal line of a late answer to the open card")
        expect.equal(replaced, "  → 「続ける」（「❓ このファイルを消しますか」への答え。確認が差し替わっていたので、メッセージで届けた）",
                     "journal line of a press on a card dw replaced")
        expect.equal(withdrawn, "  → 「できない・中断」（「🙋 設定を開いてください」への答え。確認が取り下げられていたので、メッセージで届けた）",
                     "journal line of a press on a card dw withdrew")
    }

    // Value: protects=issue 68: a press on a card whose ask.json dw has rewritten with another id, or removed, goes to the
    //   inbox and keeps ask.json, even while a dw process waits, and with none waiting yet (dw truncates ask.json before it
    //   writes the next card and publishes ask-waiter after); a press on the card ask.json still holds goes to ask-answer
    //   with a waiter and to the inbox without one, and its ask.json goes;
    //   fails_when=answerRoute ignores the id in ask.json, takes a missing ask.json for the card pressed, hands a missing
    //   ask.json with no waiter to the route that removes ask.json (the card dw is writing goes), or stops telling a live
    //   waiter from none;
    //   why_new=the row of a missing ask.json with no waiter, written by the coverage audit of /gstack-ship: the rows
    //   before it put a waiter with the missing id, so none reaches that pair;
    //   seam=none;
    //   no_claim=that answerAsk reads ask.json at the press and follows the route (W90 in hud-acting-check)
    report.test("U274", "a press on a Prompt card that dw has replaced or withdrawn goes to the inbox and keeps ask.json, even with dw waiting") { expect in
        // Act
        let replacedWithWaiter = AskNotificationRule.answerRoute(cardID: "1-1", idInAskJSON: "2-2", waiterAlive: true)
        let replacedWithoutWaiter = AskNotificationRule.answerRoute(cardID: "1-1", idInAskJSON: "2-2", waiterAlive: false)
        let withdrawnWithWaiter = AskNotificationRule.answerRoute(cardID: "1-1", idInAskJSON: nil, waiterAlive: true)
        let withdrawnWithoutWaiter = AskNotificationRule.answerRoute(cardID: "1-1", idInAskJSON: nil, waiterAlive: false)
        let sameWithWaiter = AskNotificationRule.answerRoute(cardID: "1-1", idInAskJSON: "1-1", waiterAlive: true)
        let sameWithoutWaiter = AskNotificationRule.answerRoute(cardID: "1-1", idInAskJSON: "1-1", waiterAlive: false)
        // Assert
        expect.equal(replacedWithWaiter, .lateAnswerToReplacedCard, "route for a card replaced in ask.json, with dw waiting")
        expect.equal(replacedWithoutWaiter, .lateAnswerToReplacedCard, "route for a card replaced in ask.json, with no dw waiting")
        expect.equal(withdrawnWithWaiter, .lateAnswerToReplacedCard, "route for a card whose ask.json is gone, with dw waiting")
        expect.equal(withdrawnWithoutWaiter, .lateAnswerToReplacedCard, "route for a card whose ask.json is gone, with no dw waiting")
        expect.equal(sameWithWaiter, .answer, "route for the card ask.json still holds, with dw waiting")
        expect.equal(sameWithoutWaiter, .lateAnswer, "route for the card ask.json still holds, with no dw waiting")
    }
}

/// U255 to U259: system Light/Dark appearance palettes, TUI Mirror protection, and Mermaid theme choice.
func appearanceRuleTests(_ report: TestReport) {
    report.test("U255", "appearance helper classifies Light and Dark Aqua and resolves Increase contrast variants") { expect in
        // Arrange & Act & Assert
        expect.equal(AppearanceRule.isDark(appearanceName: "NSAppearanceNameDarkAqua"), true, "DarkAqua is dark")
        expect.equal(AppearanceRule.isDark(appearanceName: "NSAppearanceNameAqua"), false, "Aqua is light")
        expect.equal(AppearanceRule.isDark(appearanceName: nil), true, "nil falls back to dark")
        expect.equal(AppearanceRule.resolvedAppearanceName(isDark: true, increaseContrast: false), "NSAppearanceNameDarkAqua", "dark normal")
        expect.equal(AppearanceRule.resolvedAppearanceName(isDark: true, increaseContrast: true), "NSAppearanceNameAccessibilityHighContrastDarkAqua", "dark high contrast")
        expect.equal(AppearanceRule.resolvedAppearanceName(isDark: false, increaseContrast: false), "NSAppearanceNameAqua", "light normal")
        expect.equal(AppearanceRule.resolvedAppearanceName(isDark: false, increaseContrast: true), "NSAppearanceNameAccessibilityHighContrastAqua", "light high contrast")
    }

    report.test("U256", "reading and floating surfaces switch to light backgrounds in Light Mode and stay opaque under Reduce transparency") { expect in
        // Arrange & Act
        let explainerLight = AppearanceRule.explainerBackground(isDark: false)
        let explainerDark = AppearanceRule.explainerBackground(isDark: true)
        let noteLight = AppearanceRule.noteBackground(isDark: false)
        let settingsLight = AppearanceRule.settingsBackground(isDark: false, reduceTransparency: false)
        let settingsOpaque = AppearanceRule.settingsBackground(isDark: false, reduceTransparency: true)
        let askLight = AppearanceRule.askBackground(isDark: false, reduceTransparency: false)
        let askDark = AppearanceRule.askBackground(isDark: true, reduceTransparency: false)
        // Assert
        expect.equal(explainerLight, .white(0.98), "light explainer background")
        expect.equal(explainerDark, .white(0.07), "dark explainer background")
        expect.equal(noteLight, .white(0.98), "light note background")
        expect.equal(settingsLight, .white(0.96, alpha: 0.97), "light translucent settings background")
        expect.equal(settingsOpaque, .white(0.96, alpha: 1.0), "light opaque settings under Reduce transparency")
        expect.equal(askLight, .white(0.98, alpha: 0.96), "light prompt card background")
        expect.equal(askDark, .white(0.08, alpha: 0.96), "dark prompt card background")
    }

    report.test("U257", "Mirror tint follows Light Mode for the plain feed but stays dark while hosting dark terminal TUI MirrorPage") { expect in
        // Arrange & Act
        let feedLight = AppearanceRule.mirrorTint(isDark: false, isPagedTUI: false, opacity: 0.72, reduceTransparency: false)
        let tuiLight = AppearanceRule.mirrorTint(isDark: false, isPagedTUI: true, opacity: 0.72, reduceTransparency: false)
        let tuiOpaque = AppearanceRule.mirrorTint(isDark: false, isPagedTUI: true, opacity: 0.72, reduceTransparency: true)
        // Assert
        expect.equal(feedLight, .white(0.96, alpha: 0.72), "plain feed uses light tint in Light Mode")
        expect.equal(tuiLight, .white(0.07, alpha: 0.72), "dark TUI Mirror stays dark in Light Mode")
        expect.equal(tuiOpaque, .white(0.07, alpha: 1.0), "Reduce transparency makes TUI Mirror opaque")
    }

    report.test("U258", "Explainer Mermaid theme switches to default in Light Mode for live HUD pages while Handouts always stay dark") { expect in
        // Arrange & Act & Assert
        expect.equal(AppearanceRule.mermaidTheme(isDark: false, isHandout: false), "default", "live HUD Light Mode uses default Mermaid theme")
        expect.equal(AppearanceRule.mermaidTheme(isDark: true, isHandout: false), "dark", "live HUD Dark Mode uses dark Mermaid theme")
        expect.equal(AppearanceRule.mermaidTheme(isDark: false, isHandout: true), "dark", "Handout stays dark even in Light Mode")
    }

    report.test("U259", "Explainer accent and Note heading darken in Light Mode so they stay legible on light panels") { expect in
        // Arrange & Act
        let darkAccent = AppearanceRule.explainAccent(isDark: true, increaseContrast: false)
        let lightAccent = AppearanceRule.explainAccent(isDark: false, increaseContrast: false)
        let lightContrastAccent = AppearanceRule.explainAccent(isDark: false, increaseContrast: true)
        let darkNote = AppearanceRule.noteHeadingColor(isDark: true)
        let lightNote = AppearanceRule.noteHeadingColor(isDark: false)
        // Assert
        expect.isTrue(lightAccent.green < darkAccent.green, found: "\(lightAccent.green) vs \(darkAccent.green)", expected: "darker green in Light Mode")
        expect.isTrue(lightContrastAccent.green < lightAccent.green, found: "\(lightContrastAccent.green) vs \(lightAccent.green)", expected: "even darker green under Light Mode + Increase contrast")
        expect.isTrue(lightNote.green < darkNote.green, found: "\(lightNote.green) vs \(darkNote.green)", expected: "deep amber heading in Light Mode")
    }
}

/// U260 to U261: optional Liquid Glass gating and dark dimming scrim on macOS 26+.
func liquidGlassRuleTests(_ report: TestReport) {
    report.test("U260", "Liquid Glass activates only when opt-in toggle is on, macOS 26+ class exists, and Reduce transparency is off") { expect in
        // Arrange & Act & Assert
        expect.equal(LiquidGlassRule.usesGlass(settingOn: false, macOS26OrLater: true, reduceTransparency: false), false, "off by default")
        expect.equal(LiquidGlassRule.usesGlass(settingOn: true, macOS26OrLater: false, reduceTransparency: false), false, "off on macOS < 26")
        expect.equal(LiquidGlassRule.usesGlass(settingOn: true, macOS26OrLater: true, reduceTransparency: true), false, "falls back under Reduce transparency")
        expect.equal(LiquidGlassRule.usesGlass(settingOn: true, macOS26OrLater: true, reduceTransparency: false, glassClassAvailable: false), false, "off when runtime class missing")
        expect.equal(LiquidGlassRule.usesGlass(settingOn: true, macOS26OrLater: true, reduceTransparency: false, glassClassAvailable: true), true, "active when all prerequisites hold")
    }

    report.test("U261", "Liquid Glass dimming scrim keeps dark backing for legible white text and strengthens for stopped and Increase contrast") { expect in
        // Arrange & Act
        let lowOpacity = LiquidGlassRule.dimmingAlpha(barOpacity: 0.2, stopped: false, increaseContrast: false)
        let defaultOpacity = LiquidGlassRule.dimmingAlpha(barOpacity: 0.72, stopped: false, increaseContrast: false)
        let stoppedAlpha = LiquidGlassRule.dimmingAlpha(barOpacity: 0.4, stopped: true, increaseContrast: false)
        let contrastAlpha = LiquidGlassRule.dimmingAlpha(barOpacity: 0.5, stopped: false, increaseContrast: true)
        let runningTint = LiquidGlassRule.tintRGBA(stopped: false)
        let stoppedTint = LiquidGlassRule.tintRGBA(stopped: true)
        // Assert
        expect.near(lowOpacity, 0.32, within: 0.001, "minimum dimming floor")
        expect.near(defaultOpacity, 0.612, within: 0.001, "calibrated dimming at 0.72 bar opacity")
        expect.near(stoppedAlpha, 0.66, within: 0.001, "stronger red dimming while stopped")
        expect.near(contrastAlpha, 0.72, within: 0.001, "stronger dimming under Increase contrast")
        expect.isTrue(stoppedTint.red > runningTint.red, found: "stopped red \(stoppedTint.red) vs running \(runningTint.red)", expected: "red glass tint while stopped")
    }

    report.test("U267", "Liquid Glass bar corner radius matches thin bars down to 22 pt and caps at 22 pt on tall bars") { expect in
        // Arrange & Act & Assert
        expect.equal(LiquidGlassRule.barCornerRadius(height: 0), 14, "pre-layout zero height falls back to 14")
        expect.equal(LiquidGlassRule.barCornerRadius(height: 22), 11, "22 pt min bar height uses 11 pt radius")
        expect.equal(LiquidGlassRule.barCornerRadius(height: 24), 12, "24 pt Default Layout bar uses 12 pt radius")
        expect.equal(LiquidGlassRule.barCornerRadius(height: 38), 19, "38 pt bar uses 19 pt radius")
        expect.equal(LiquidGlassRule.barCornerRadius(height: 60), 22, "60 pt bar caps at 22 pt radius")
    }
}

/// U262 to U265: parked Prompt card strip click and hand-button reveal state machine.
func parkedPromptRuleTests(_ report: TestReport) {
    report.test("U262", "a parked prompt card counts as shown in full only when hovered or pinned open") { expect in
        // Arrange & Act & Assert
        expect.equal(ParkedPromptRule.isShownInFull(parked: false, hoverRevealed: false, pinnedOpen: false), true, "unparked card is always shown in full")
        expect.equal(ParkedPromptRule.isShownInFull(parked: true, hoverRevealed: false, pinnedOpen: false), false, "parked collapsed strip is not shown in full")
        expect.equal(ParkedPromptRule.isShownInFull(parked: true, hoverRevealed: true, pinnedOpen: false), true, "hover-revealed parked card is shown in full")
        expect.equal(ParkedPromptRule.isShownInFull(parked: true, hoverRevealed: false, pinnedOpen: true), true, "click-pinned parked card is shown in full")
    }

    report.test("U263", "hand button opens a parked collapsed strip in full and collapses a pinned parked card back to its strip") { expect in
        // Arrange & Act
        let openAction = ParkedPromptRule.handButtonAction(
            visibleOnActiveSpace: true, tucked: false, parked: true,
            shownInFull: false, summoned: false, stageElsewhere: false
        )
        let collapseAction = ParkedPromptRule.handButtonAction(
            visibleOnActiveSpace: true, tucked: false, parked: true,
            shownInFull: true, summoned: false, stageElsewhere: false
        )
        // Assert
        expect.equal(openAction, .revealParked, "pressing hand button on collapsed parked strip reveals card")
        expect.equal(collapseAction, .collapseParked, "pressing hand button on expanded parked card collapses back to strip")
    }

    report.test("U264", "hand button summons an out-of-sight card and pins it open when parked, or returns a summoned card to its stage") { expect in
        // Arrange & Act
        let showParkedHidden = ParkedPromptRule.handButtonAction(
            visibleOnActiveSpace: false, tucked: false, parked: true,
            shownInFull: false, summoned: false, stageElsewhere: true
        )
        let raiseTucked = ParkedPromptRule.handButtonAction(
            visibleOnActiveSpace: true, tucked: true, parked: false,
            shownInFull: true, summoned: false, stageElsewhere: false
        )
        let returnStage = ParkedPromptRule.handButtonAction(
            visibleOnActiveSpace: true, tucked: false, parked: true,
            shownInFull: true, summoned: true, stageElsewhere: true
        )
        let putAwayNormal = ParkedPromptRule.handButtonAction(
            visibleOnActiveSpace: true, tucked: false, parked: false,
            shownInFull: true, summoned: false, stageElsewhere: false
        )
        // Assert
        expect.equal(showParkedHidden, .show(summon: true, pinOpen: true), "summons from other Space and pins parked card open")
        expect.equal(raiseTucked, .show(summon: false, pinOpen: false), "raises tucked card above Explainer")
        expect.equal(returnStage, .returnToStage, "returns summoned card to its stage Space")
        expect.equal(putAwayNormal, .putAway, "puts away ordinary on-screen card")
    }

    report.test("U265", "hover leave keeps a click-pinned parked card open while unpinned hover waits until pointer leaves the strip once") { expect in
        // Arrange & Act
        let pinnedAway = ParkedPromptRule.nextHoverState(
            parked: true, pinnedOpen: true, hoverRevealed: true, revealArmed: true,
            onStrip: false, onExpandedCard: false
        )
        let rightAfterPark = ParkedPromptRule.nextHoverState(
            parked: true, pinnedOpen: false, hoverRevealed: false, revealArmed: false,
            onStrip: true, onExpandedCard: true
        )
        let pointerLeft = ParkedPromptRule.nextHoverState(
            parked: true, pinnedOpen: false, hoverRevealed: false, revealArmed: false,
            onStrip: false, onExpandedCard: false
        )
        let pointerReturned = ParkedPromptRule.nextHoverState(
            parked: true, pinnedOpen: false, hoverRevealed: false, revealArmed: true,
            onStrip: true, onExpandedCard: true
        )
        let unpinnedLeft = ParkedPromptRule.nextHoverState(
            parked: true, pinnedOpen: false, hoverRevealed: true, revealArmed: true,
            onStrip: false, onExpandedCard: false
        )
        // Assert
        expect.equal(pinnedAway.hoverRevealed, true, "pinned card stays open when pointer moves away")
        expect.equal(rightAfterPark.hoverRevealed, false, "unarmed hover does not jump open immediately after parking")
        expect.equal(rightAfterPark.revealArmed, false, "remains unarmed while pointer still rests on strip")
        expect.equal(pointerLeft.revealArmed, true, "arms hover once pointer leaves strip")
        expect.equal(pointerReturned.hoverRevealed, true, "armed hover reveals card on strip entry")
        expect.equal(unpinnedLeft.hoverRevealed, false, "unpinned hover collapses when pointer leaves expanded card")
    }
}

/// A scratch folder of the run's own, removed by the caller.
///
/// @param tag - What the folder is for, in its name.
/// @returns The folder's path.
private func scratchFolder(_ tag: String) -> String {
    let folder = NSTemporaryDirectory() + "dw-\(tag)-\(UUID().uuidString)"
    try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
    return folder
}

/// The lines of a file, without their newlines; none for a file that is missing.
private func lines(of path: String) -> [String] {
    ((try? String(contentsOfFile: path, encoding: .utf8)) ?? "").split(separator: "\n").map(String.init)
}

/// U278 to U280: one line appended to a file that `dw` and the Bridges write too (issue 71).
func sharedFileTests(_ report: TestReport) {
    // Value: protects=issue 71: a journal line the HUD writes while dw appends its own lines with >> overwrites none of
    //   them: 100 lines from each writer, all 200 are in the file;
    //   fails_when=SharedFile.append seeks to the end and writes without O_APPEND, so a line dw appended between the seek
    //   and the write is written over;
    //   seam=a /bin/sh loop appends with >> as journal_to in scripts/dw does, started first and running while the HUD's
    //   lines go out; the file read back;
    //   no_claim=a journal on a network volume, where O_APPEND may not hold; that every round makes the writers meet (the
    //   HUD's lines are spread over dw's, and five rounds run, to make it likely)
    report.test("U278", "a journal line the HUD writes while dw appends its own is never overwritten: 100 lines each, all 200 found") { expect in
        // Arrange
        let folder = scratchFolder("u278")
        defer { try? FileManager.default.removeItem(atPath: folder) }
        // Five rounds: the writers meet in most rounds, so a lost line shows in nearly every run
        var rounds: [(written: Int, found: [String])] = []
        // Act
        for round in 0..<5 {
            let journal = "\(folder)/journal-\(round).md"
            FileManager.default.createFile(atPath: journal, contents: nil)
            let dw = Process()
            dw.executableURL = URL(fileURLWithPath: "/bin/sh")
            dw.arguments = ["-c", "i=0; while [ \"$i\" -lt 100 ]; do printf -- '- dw %s\\n' \"$i\" >> \"$1\"; i=$((i + 1)); done", "sh", journal]
            try? dw.run()
            // dw's first line is there before the HUD's: the two writers run at the same time
            let started = Date()
            while lines(of: journal).isEmpty, Date().timeIntervalSince(started) < 5 { usleep(200) }
            var written = 0
            for index in 0..<100 {
                if SharedFile.append("- hud \(index)\n", to: journal, create: false) { written += 1 }
                usleep(50)
            }
            dw.waitUntilExit()
            rounds.append((written, lines(of: journal)))
        }
        // Assert
        for (round, result) in rounds.enumerated() {
            expect.equal(result.written, 100, "round \(round + 1): lines the HUD's appends said they wrote")
            expect.equal(result.found.count, 200, "round \(round + 1): lines in the journal")
            expect.equal(Set(result.found.filter { $0.hasPrefix("- dw ") }), Set((0..<100).map { "- dw \($0)" }), "round \(round + 1): dw's 100 lines")
            expect.equal(Set(result.found.filter { $0.hasPrefix("- hud ") }), Set((0..<100).map { "- hud \($0)" }), "round \(round + 1): the HUD's 100 lines")
        }
    }

    // Value: protects=issue 71: the HUD writes nothing through a link at journal.md, as dw refuses one (journal_writable);
    //   a pipe at a Bridge file is not waited on, a pipe that has a reader and a folder take nothing; each says it was
    //   not written;
    //   fails_when=SharedFile.append follows a link, opens a pipe without O_NONBLOCK (it waits for a reader for good),
    //   writes into whatever opens without asking fstat for a regular file, or reports a line it could not write as
    //   written;
    //   seam=a link, a pipe and a folder made in a scratch folder; the link's target read back;
    //   no_claim=a link in a folder above the file (only the last part of the path is not followed, as dw's test reads it)
    report.test("U279", "the HUD writes nothing through a link at journal.md, waits on no pipe and writes into no folder, and says so") { expect in
        // Arrange
        let folder = scratchFolder("u279")
        defer { try? FileManager.default.removeItem(atPath: folder) }
        let elsewhere = "\(folder)/elsewhere.md"
        try? "kept\n".write(toFile: elsewhere, atomically: true, encoding: .utf8)
        try? FileManager.default.createSymbolicLink(atPath: "\(folder)/journal.md", withDestinationPath: elsewhere)
        _ = mkfifo("\(folder)/inbox.jsonl", 0o600)
        try? FileManager.default.createDirectory(atPath: "\(folder)/control.jsonl", withIntermediateDirectories: false)
        // Act
        let throughLink = SharedFile.append("- 09:00:00 💬 フィードバック「読んでいます」\n", to: "\(folder)/journal.md", create: false)
        // On a thread of its own: an append that waits for a reader of the pipe would hold the test for good
        var intoPipe: Bool?
        let pipeDone = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            intoPipe = SharedFile.append("{\"text\":\"次へ\"}\n", to: "\(folder)/inbox.jsonl", create: true)
            pipeDone.signal()
        }
        let pipeAnswered = pipeDone.wait(timeout: .now() + 2) == .success
        // The same pipe with a reader: it opens, and only fstat tells it from a file
        let reader = open("\(folder)/inbox.jsonl", O_RDONLY | O_NONBLOCK)
        let intoReadPipe = SharedFile.append("{\"text\":\"次へ\"}\n", to: "\(folder)/inbox.jsonl", create: true)
        var buffer = [UInt8](repeating: 0, count: 64)
        let bytesInPipe = read(reader, &buffer, buffer.count)
        close(reader)
        let intoFolder = SharedFile.append("{\"cmd\":\"stop\"}\n", to: "\(folder)/control.jsonl", create: true)
        // Assert
        expect.equal(throughLink, false, "written through the link at journal.md")
        expect.equal(lines(of: elsewhere), ["kept"], "the lines of the file the link points to")
        expect.equal(pipeAnswered, true, "the append to a pipe nobody reads came back within 2 s")
        expect.equal(intoPipe, false, "written into the pipe")
        expect.equal(intoReadPipe, false, "written into the pipe that has a reader")
        expect.equal(max(bytesInPipe, 0), 0, "bytes the reader of the pipe got")
        expect.equal(intoFolder, false, "written into the folder")
    }

    // Value: protects=issue 71: the first press of a walkthrough finds no inbox.jsonl and makes it, readable by its owner
    //   only; a journal that is missing is not made by the HUD (dw makes it with the record), and the line says it was
    //   not written;
    //   fails_when=SharedFile.append opens without O_CREAT for the Bridge's files (the first press is lost), with O_CREAT
    //   for the journal (a record dw never made gets a journal), or with a mode others can read;
    //   seam=missing files in a scratch folder; the file, its bytes and its mode read back;
    //   no_claim=the umask of the HUD's process (0600 holds under every umask, which only removes bits)
    report.test("U280", "the HUD makes a missing inbox readable by its owner only, and makes no journal that is missing") { expect in
        // Arrange
        let folder = scratchFolder("u280")
        defer { try? FileManager.default.removeItem(atPath: folder) }
        let inbox = "\(folder)/inbox.jsonl"
        let journal = "\(folder)/journal.md"
        // Act
        let intoInbox = SharedFile.append("{\"text\":\"次へ\"}\n", to: inbox, create: true)
        let intoJournal = SharedFile.append("- 09:00:00 💬 フィードバック「読んでいます」\n", to: journal, create: false)
        let mode = ((try? FileManager.default.attributesOfItem(atPath: inbox))?[.posixPermissions] as? NSNumber)?.intValue ?? -1
        // Assert
        expect.equal(intoInbox, true, "the line written into the missing inbox")
        expect.equal(lines(of: inbox), ["{\"text\":\"次へ\"}"], "the lines of the inbox")
        expect.equal(String(mode, radix: 8), "600", "the inbox's mode")
        expect.equal(intoJournal, false, "the line written into the missing journal")
        expect.equal(FileManager.default.fileExists(atPath: journal), false, "a journal made by the HUD")
    }

    // Value: protects=a press pressed again after a write that stored only a part of its line (a full disk) reaches the
    //   Bridge: the part is ended first, so the new line is a line of its own, and a file that ends with a newline (or
    //   is empty) gets no empty line;
    //   fails_when=SharedFile.append writes the line right after the part: both Bridges then read one line they cannot
    //   parse and skip it, while the HUD says the press was sent and closes the card;
    //   seam=an inbox whose last line has no newline, as a short write leaves it; the file's bytes read back;
    //   no_claim=that a short write happens (a full disk is not made here), and the Bridges' reading of the lines
    //   (hooks/register.test.ts)
    report.test("U319", "a line appended after a part of a line starts on a line of its own") { expect in
        // Arrange
        let folder = scratchFolder("u319")
        defer { try? FileManager.default.removeItem(atPath: folder) }
        let cut = "\(folder)/cut.jsonl"
        let whole = "\(folder)/whole.jsonl"
        let empty = "\(folder)/empty.jsonl"
        FileManager.default.createFile(atPath: cut, contents: Data("{\"text\":\"読んでいます\"}\n{\"text\":\"次".utf8))
        FileManager.default.createFile(atPath: whole, contents: Data("{\"text\":\"読んでいます\"}\n".utf8))
        FileManager.default.createFile(atPath: empty, contents: Data())
        // Act
        let afterCut = SharedFile.append("{\"text\":\"次へ\"}\n", to: cut, create: true)
        let afterWhole = SharedFile.append("{\"text\":\"次へ\"}\n", to: whole, create: true)
        let intoEmpty = SharedFile.append("{\"text\":\"次へ\"}\n", to: empty, create: true)
        // Assert
        expect.equal(afterCut, true, "the line written after a part of a line")
        expect.equal(String(decoding: FileManager.default.contents(atPath: cut) ?? Data(), as: UTF8.self),
                     "{\"text\":\"読んでいます\"}\n{\"text\":\"次\n{\"text\":\"次へ\"}\n", "the file that ended with a part of a line")
        expect.equal(afterWhole, true, "the line written after a whole line")
        expect.equal(String(decoding: FileManager.default.contents(atPath: whole) ?? Data(), as: UTF8.self),
                     "{\"text\":\"読んでいます\"}\n{\"text\":\"次へ\"}\n", "the file that ended with a newline")
        expect.equal(intoEmpty, true, "the line written into an empty file")
        expect.equal(String(decoding: FileManager.default.contents(atPath: empty) ?? Data(), as: UTF8.self),
                     "{\"text\":\"次へ\"}\n", "the file that was empty")
    }

    // Value: protects=issue 80: a line the HUD writes into the walkthrough's timing log is a time in milliseconds, an
    //   event of a closed list and a detail of a closed list: a title, a question or a message cannot be given as a
    //   detail at all (the detail is a type, not a string), so the log, which goes into the Walkthrough Record, holds
    //   no text; and a press on a card is one of four details, of which "ok read" alone starts "次へ → the next Note";
    //   fails_when=the time is in seconds or not rounded (dw timing sorts by milliseconds), an event or a detail is
    //   spelled otherwise than scripts/dw's timing_lines lets through (the line would be dropped), or 中断 on a
    //   reading card is written as "ok read";
    //   seam=the rule alone; no_claim=that the HUD calls it where the user sees a thing (the bench in the VM), and
    //   dw's and the Bridge's own lines (scripts/dw-check, hooks/register.test.ts)
    report.test("U321", "a line of the timing log is a time in milliseconds, an event and a detail of closed lists") { expect in
        // Arrange
        let at = Date(timeIntervalSince1970: 1_797_340_000.1234)
        // Act
        let press = TimingRule.line(.cardPress, detail: .press(isFirstAnswer: true, isReadingCard: true), at: at)
        let shown = TimingRule.line(.hudShown, detail: .none, at: at)
        let kept = TimingRule.line(.noteShown, detail: .keep, at: at)
        let presses = [(true, true), (false, true), (true, false), (false, false)]
            .map { TimingDetail.press(isFirstAnswer: $0.0, isReadingCard: $0.1).rawValue }
        // Assert
        expect.equal(press, "1797340000123\tcard.press\tok read\n", "a press of 次へ on a reading card")
        expect.equal(shown, "1797340000123\thud.shown\t\n", "the bar's first drawing")
        expect.equal(kept, "1797340000123\tnote.shown\tkeep\n", "a kept answer on screen")
        expect.equal(presses, ["ok read", "no read", "ok card", "no card"], "the four presses")
        expect.equal([TimingEvent.hudShown, .noteShown, .cardPress, .mirrorSent].map(\.rawValue),
                     ["hud.shown", "note.shown", "card.press", "mirror.sent"], "the events the HUD writes")
        expect.equal([TimingDetail.none, .keep, .okRead, .noRead, .okCard, .noCard].map(\.rawValue),
                     ["", "keep", "ok read", "no read", "ok card", "no card"], "the details the HUD writes")
    }

    // Value: protects=issue 80: "次へ → the next Note" ends when the user can see the Note: it is the open one,
    //   its page said how high it is, the panel is ordered in, and the panel is drawn (its alpha is 0 while the user
    //   has hidden the HUD or a click goes under it, though it is ordered in);
    //   fails_when=a Note counts while its panel is still ordered out or invisible (the measure ended before the user
    //   saw the Note), before it was measured, or for a row the reader opened in place of the one that arrived;
    //   seam=the rule alone; no_claim=that the Note panel calls it with the panel's own state (the bench in the VM
    //   reads the line it writes), and a real hidden HUD
    report.test("U322", "a Note counts as on screen when it is the open one, measured, ordered in and drawn") { expect in
        // Arrange
        let height: CGFloat = 120
        // Act
        let onScreen = TimingRule.isNoteOnScreen(awaiting: "n1", open: "n1", height: height, isOrderedIn: true, alpha: 1)
        let orderedOut = TimingRule.isNoteOnScreen(awaiting: "n1", open: "n1", height: height, isOrderedIn: false, alpha: 1)
        let hidden = TimingRule.isNoteOnScreen(awaiting: "n1", open: "n1", height: height, isOrderedIn: true, alpha: 0)
        let unmeasured = TimingRule.isNoteOnScreen(awaiting: "n1", open: "n1", height: 0, isOrderedIn: true, alpha: 1)
        let anotherRow = TimingRule.isNoteOnScreen(awaiting: "n1", open: "n2", height: height, isOrderedIn: true, alpha: 1)
        let noneAwaited = TimingRule.isNoteOnScreen(awaiting: nil, open: "n1", height: height, isOrderedIn: true, alpha: 1)
        // Assert
        expect.equal([onScreen, orderedOut, hidden, unmeasured, anotherRow, noneAwaited],
                     [true, false, false, false, false, false], "a Note that arrived")
    }

    // Value: protects=issue 80: the mark a page's first render leaves for dw timing is a file named after the build's
    //   id, and only an id becomes a name: a UUID as dw explain makes it, or its fallback of digits and hyphens;
    //   fails_when=a report whose build is "../owner", a path, a text or 65 characters long makes a file of that name
    //   (the page's own words would name a file beside the walkthrough's state), or a real id is refused (no page
    //   would ever end a stretch);
    //   seam=the rule alone; no_claim=that the HUD makes the mark once and dw reads and removes it (scripts/dw-check
    //   "a page gets a line", and the bench in the VM)
    report.test("U323", "only a build's id names the mark of a page's first render") { expect in
        // Arrange
        let ids = ["0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D", "1797340000123-4242-7", "abcdef01"]
        let others: [String?] = [nil, "", "../owner", "a/b", "build.json", "ビルド", "a b", String(repeating: "a", count: 65)]
        // Act
        let named = ids.map { TimingRule.pageMarkName($0) }
        let refused = others.map { TimingRule.pageMarkName($0) }
        // Assert
        expect.equal(named, ids.map { Optional($0) }, "ids")
        expect.equal(refused, others.map { _ in String?.none }, "what is no id")
    }

    // Value: protects=issue 80: the mark of a page handed to its web view is named <build>.in, and only an id becomes
    //   that name; the id is the one inside the page file's dw-data script, and a page with none, with one that is a
    //   path, or with a real id written only outside that script hands nothing over; the three stage words dw writes
    //   (dw.in, dw.out, hud.page) are the closed list timing_mark and timing_lines hold;
    //   fails_when=a hand-over is filed under another name (dw would not find it beside the render mark), a page
    //   whose build is "../owner" names a file, a page that carries a real id in dw-data is read as having none, or
    //   an id written in the page's text before that script is taken for the build;
    //   seam=the rule alone; no_claim=that the Explainer leaves the file when it loads the page (W179)
    report.test("U370", "a page's hand-over mark is named after the build id the page file embeds") { expect in
        // Arrange
        let id = "0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D"
        let page = "{\"buildId\":\"abcdef01\"}<script id=\"dw-data\" type=\"application/json\">{\"n\":1,\"buildId\":\"\(id)\"}</script>{\"buildId\":\"abcdef01\"}"
        let plain = "<script id=\"dw-data\" type=\"application/json\">{\"n\":1}</script>"
        let outside = "<script>{\"buildId\":\"abcdef01\"}</script>"
        let bad = "<script id=\"dw-data\">{\"buildId\":\"../owner\"}</script>"
        // Act
        let handed = TimingRule.handedMarkName(id)
        let fromPage = TimingRule.buildId(inPage: page)
        let fromPlain = TimingRule.buildId(inPage: plain)
        let fromOutside = TimingRule.buildId(inPage: outside)
        let fromBad = TimingRule.buildId(inPage: bad)
        // Assert
        expect.equal(handed, Optional("\(id).in"), "the hand-over file's name")
        expect.equal(TimingRule.handedMarkName("../owner"), String?.none, "a path is no mark")
        expect.equal(fromPage, Optional(id), "the id in dw-data, not one written earlier in the page")
        expect.equal(fromPlain, String?.none, "a page with no build")
        expect.equal(fromOutside, String?.none, "an id outside dw-data")
        expect.equal(fromBad, String?.none, "a build that is a path")
        expect.equal(TimingRule.stageEvents, ["dw.in", "dw.out", "hud.page"], "the stage words")
    }

    // Value: protects=issue 159, only the Pause that is still selected may close the Explainer;
    //   fails_when=the HUD trusts index.json.current, reuses a number after a correction or hides on a read failure;
    //   seam=visibility requests and the selected page's dw-data; no_claim=WebKit display timing
    report.test("U435", "a delayed hide leaves the reader's selection and a corrected Pause visible") { expect in
        // Arrange
        let request = "hide-pause 3 abc-123\n"
        let pause = #"<script id="dw-data">{"n":3,"buildId":"abc-123"}</script>"#
        let corrected = #"<script id="dw-data">{"n":3,"buildId":"abc-456"}</script>"#
        // Act
        let same = ExplainerVisibilityRule.action(for: request, shown: 3) { pause }
        let replacement = ExplainerVisibilityRule.action(for: request, shown: 3) { corrected }
        let unreadable = ExplainerVisibilityRule.action(for: request, shown: 3) { nil }
        var reads = 0
        let previous = ExplainerVisibilityRule.action(for: request, shown: 2) { reads += 1; return pause }
        // Assert
        expect.equal(same, .hide, "the acknowledged Pause")
        expect.equal(replacement, nil, "a correction with the same page number")
        expect.equal(unreadable, nil, "no page file")
        expect.equal(previous, nil, "the previous page selected by the reader")
        expect.equal(reads, 0, "a different selection requires no page read")
    }

    // Value: protects=manual visibility commands stay independent of Pause receipts;
    //   fails_when=manual requests read the page or a broken request changes visibility;
    //   seam=the HUD's visibility decision; no_claim=the panel's ordering on screen
    report.test("U436", "manual hide, show and back work without a page and malformed requests do nothing") { expect in
        // Arrange
        var reads = 0
        let requests = ["hide", "show", "back", "hide-pause", "hide-pause 3 /", "hide-pause 3 abc extra", ""]
        // Act
        let actions = requests.map { request in
            ExplainerVisibilityRule.action(for: request, shown: 3) { reads += 1; return nil }
        }
        // Assert
        expect.equal(actions, [.hide, .show, .back, nil, nil, nil, nil], "only explicit commands apply")
        expect.equal(reads, 0, "no page needed")
    }
}

/// U281: `ask.json` taken by rename at a press, and a card that was not pressed put back (issue 71).
func askHandoverTests(_ report: TestReport) {
    // Value: protects=issue 71, point 6: a press takes ask.json whole by rename, so a card dw writes after it lands
    //   beside what the HUD holds instead of being read and then removed; a card that was not pressed goes back byte for
    //   byte; when a newer card already stands at ask.json, the held one is dropped and the newer one stays;
    //   fails_when=take reads ask.json and leaves it in place (a card written next is removed with it), take reports a
    //   card when none was there, putBack overwrites a newer card (a plain rename) or leaves the held file behind;
    //   seam=ask.json and the held name in a scratch folder, read back after each step;
    //   no_claim=that answerAsk takes ask.json before it decides the route (W90 and W93 in hud-acting-check); a card dw
    //   writes in the instant between take and putBack (the newer-card case stands in for it)
    report.test("U281", "a press takes ask.json whole, puts back a card it did not press byte for byte, and lets a newer card win") { expect in
        // Arrange
        let folder = scratchFolder("u281")
        defer { try? FileManager.default.removeItem(atPath: folder) }
        let ask = "\(folder)/ask.json"
        let held = "\(folder)/.ask-pressed.json"
        let older = #"{"id":"1-1","text":"このファイルを消しますか"}"#
        let newer = #"{"id":"2-2","text":"この変更を送りますか"}"#
        // Act: nothing to take
        let none = AskHandover.take(ask, holdingAt: held)
        // Act: a card taken and put back
        try? older.write(toFile: ask, atomically: true, encoding: .utf8)
        let taken = AskHandover.take(ask, holdingAt: held)
        let askWhileHeld = FileManager.default.fileExists(atPath: ask)
        let backAlone = taken.map { AskHandover.putBack($0, to: ask) }
        let askAfterPutBack = try? String(contentsOfFile: ask, encoding: .utf8)
        let heldAfterPutBack = FileManager.default.fileExists(atPath: held)
        // Act: a card taken while a newer one is written at ask.json
        let takenAgain = AskHandover.take(ask, holdingAt: held)
        try? newer.write(toFile: ask, atomically: true, encoding: .utf8)
        let backOverNewer = takenAgain.map { AskHandover.putBack($0, to: ask) }
        let askAfterNewer = try? String(contentsOfFile: ask, encoding: .utf8)
        let heldAfterNewer = FileManager.default.fileExists(atPath: held)
        // Act: an empty ask.json, as a writer cut short leaves it
        try? "".write(toFile: ask, atomically: true, encoding: .utf8)
        let empty = AskHandover.take(ask, holdingAt: held)
        // Assert
        expect.equal(none, nil, "the card taken when there is no ask.json")
        expect.equal(taken, HeldCard(path: held, id: "1-1"), "the card taken from ask.json")
        expect.equal(askWhileHeld, false, "ask.json there while the card is held")
        expect.equal(backAlone, true, "put back with no card at ask.json")
        expect.equal(askAfterPutBack, older, "ask.json after the card was put back")
        expect.equal(heldAfterPutBack, false, "the held file after the card was put back")
        expect.equal(backOverNewer, false, "put back with a newer card at ask.json")
        expect.equal(askAfterNewer, newer, "ask.json after a put-back met a newer card")
        expect.equal(heldAfterNewer, false, "the held file after a put-back met a newer card")
        expect.equal(empty, HeldCard(path: held, id: nil), "the card taken from an empty ask.json")
    }
}

/// U282 and U283: which `dw` waits for which card, and what becomes of an answer written for one (issue 71).
func askWaiterTests(_ report: TestReport) {
    // Value: protects=issue 71: ask-waiter counts for the card it names only: "<pid> <card id>" gives both, and a pid
    //   alone (as dw wrote it before), a pid that is no number, a line without a card or an empty file give no waiter,
    //   so the HUD never hands one card's answer to the dw of another;
    //   fails_when=waiter reads a pid alone as a waiter of any card, or drops the card id;
    //   seam=none;
    //   no_claim=that the pid lives (HUD.askWaiterAlive(for:) asks kill(pid, 0)); dw's side (scripts/dw-check)
    report.test("U282", "ask-waiter names the dw and the card it waits for, and anything else is no waiter") { expect in
        // Act
        let named = AskNotificationRule.waiter(contents: "4242 1765780800-4242")
        let withNewline = AskNotificationRule.waiter(contents: "4242 1765780800-4242\n")
        let pidAlone = AskNotificationRule.waiter(contents: "4242")
        let notANumber = AskNotificationRule.waiter(contents: "abc 1765780800-4242")
        let empty = AskNotificationRule.waiter(contents: "")
        // Assert
        expect.equal(named.map { "\($0.pid) \($0.cardID)" }, "4242 1765780800-4242", "the waiter of \"4242 1765780800-4242\"")
        expect.equal(withNewline.map { "\($0.pid) \($0.cardID)" }, "4242 1765780800-4242", "the waiter of the same line with a newline")
        expect.equal(pidAlone.map { "\($0.pid) \($0.cardID)" }, nil, "the waiter of a pid alone")
        expect.equal(notANumber.map { "\($0.pid) \($0.cardID)" }, nil, "the waiter of a pid that is no number")
        expect.equal(empty.map { "\($0.pid) \($0.cardID)" }, nil, "the waiter of an empty file")
    }

    // Value: protects=issue 71, point 1: an answer the HUD wrote for a waiting dw is delivered once: gone means dw took
    //   it; there with its dw still waiting means look again; there with no dw waiting for that card means the HUD takes
    //   it back and sends it as a late answer;
    //   fails_when=answerFollowUp waits for good on an answer whose dw is gone (the press is lost), or takes back an
    //   answer dw already took or still waits for (it would be delivered twice);
    //   seam=none;
    //   no_claim=the race between the HUD's removal and dw's rename (W94 in hud-acting-check, and scripts/dw-check)
    report.test("U283", "an answer whose dw is gone is taken back, one dw took is done, and one dw still waits for stays") { expect in
        // Act
        let taken = AskNotificationRule.answerFollowUp(answerFileExists: false, waiterAliveForCard: false)
        let takenWhileWaiting = AskNotificationRule.answerFollowUp(answerFileExists: false, waiterAliveForCard: true)
        let waiting = AskNotificationRule.answerFollowUp(answerFileExists: true, waiterAliveForCard: true)
        let left = AskNotificationRule.answerFollowUp(answerFileExists: true, waiterAliveForCard: false)
        // Assert
        expect.equal(taken, .taken, "an answer file gone, no waiter")
        expect.equal(takenWhileWaiting, .taken, "an answer file gone, its dw still alive")
        expect.equal(waiting, .waiting, "an answer file there, its dw waiting")
        expect.equal(left, .takeBack, "an answer file there, no dw waiting for its card")
    }

    // Value: protects=issue 83, only the current answer may replace its status on the bar
    //   fails_when=an older answer overwrites a typed Prompt or another card with the same label
    //   seam=the input id the HUD checks before updating the bar
    //   no_claim=the file handoff to dw
    report.test("U443", "an older answer that settles leaves a newer Prompt's not-sent line") { expect in
        // Arrange
        let answer = AskNotificationRule.InputID.answer("card")
        let prompt = AskNotificationRule.InputID.press(1)
        // Act
        let same = answer.belongsToAnswer("card")
        let other = answer.belongsToAnswer("other")
        let typed = prompt.belongsToAnswer("card")
        // Assert
        expect.equal(same, true, "the same card updates its line")
        expect.equal(other, false, "a different card keeps its line")
        expect.equal(typed, false, "a typed Prompt keeps its line")
    }
}

/// U284 to U287: the reading card's Playground button and the reminder that follows a press on it (issue 74).
func playgroundTests(_ report: TestReport) {
    // Value: protects=issue 74: a press on Playground on a reading card tells the agent, in a second line, that the user
    //   left to try things in their own editor, may be away long, and has probably changed what the walkthrough set up;
    //   読んでいます keeps its one line, and a --button "Playground" on another card is a plain label;
    //   fails_when=feedbackMessage drops or rewords the second line, adds it to every feedback press, or adds it on a card
    //   that is not a reading card;
    //   seam=none;
    //   no_claim=that askExtraTapped sends this text (W96 in hud-acting-check)
    report.test("U284", "Playground on a reading card sends a second line that says the user went to try things themselves; other presses send one") { expect in
        // Arrange
        let question = "🙋 ページ 4 を読んでください"
        // Act
        let playground = AskNotificationRule.feedbackMessage(question: question, label: "Playground", readingCard: true)
        let reading = AskNotificationRule.feedbackMessage(question: question, label: "読んでいます", readingCard: true)
        let elsewhere = AskNotificationRule.feedbackMessage(question: "🙋 設定を開いてください", label: "Playground", readingCard: false)
        // Assert
        expect.equal(playground, "[HUD] フィードバック「Playground」（確認「🙋 ページ 4 を読んでください」は開いたままです）\n利用者は、自分のエディタとローカル環境で試しに行きました。長い時間戻らないことがあります。このウォークスルーが用意した状態（ブランチ、ファイル、起動したサービス、止めたデバッガ、データ、ウィンドウ）は、戻ったときには変わっているか、無くなっている見込みです。何も聞かず、何も操作せずに待ち、続ける前に状態を確かめ直してください。",
                     "message of Playground on a reading card")
        expect.equal(reading, "[HUD] フィードバック「読んでいます」（確認「🙋 ページ 4 を読んでください」は開いたままです）", "message of 読んでいます on a reading card")
        expect.equal(elsewhere, "[HUD] フィードバック「Playground」（確認「🙋 設定を開いてください」は開いたままです）",
                     "message of a --button Playground on a card that is not a reading card")
    }

    // Value: protects=issue 74: an answer that reaches the agent as a late answer after a Playground press ends with the
    //   reminder to check the state, after the pause hint on 中断; an answer with no press is the message it always was;
    //   fails_when=lateAnswerMessage drops the reminder, puts it before the pause hint, or adds it without a press;
    //   seam=none;
    //   no_claim=that answerAsk reads the mark of the card pressed and removes it (W97 in hud-acting-check)
    report.test("U285", "a late answer after a Playground press ends with the reminder to check what the walkthrough set up") { expect in
        // Arrange
        let question = "🙋 ページ 4 を読んでください"
        // Act
        let next = AskNotificationRule.lateAnswerMessage(question: question, label: "次へ", secondAnswer: false, readingCard: true, playgroundSince: "14:05")
        let paused = AskNotificationRule.lateAnswerMessage(question: question, label: "中断", secondAnswer: true, readingCard: true, playgroundSince: "14:05")
        let noPress = AskNotificationRule.lateAnswerMessage(question: question, label: "次へ", secondAnswer: false, readingCard: true, playgroundSince: nil)
        // Assert
        expect.equal(next, "[HUD] 🙋 ページ 4 を読んでください → 「次へ」を押しました\n↩ 14:05 から Playground に行っていました。続ける前に、このウォークスルーが用意した状態（ブランチ、ファイル、起動したサービス、止めたデバッガ、データ、ウィンドウ）を確かめ直してください。",
                     "late 次へ after a Playground press at 14:05")
        expect.equal(paused, "[HUD] 🙋 ページ 4 を読んでください → 「中断」を押しました（読むのを中断：何も聞かずに、続きの合図を待つ）\n↩ 14:05 から Playground に行っていました。続ける前に、このウォークスルーが用意した状態（ブランチ、ファイル、起動したサービス、止めたデバッガ、データ、ウィンドウ）を確かめ直してください。",
                     "late 中断 after a Playground press at 14:05")
        expect.equal(noPress, "[HUD] 🙋 ページ 4 を読んでください → 「次へ」を押しました", "late 次へ with no Playground press")
    }

    // Value: protects=issue 74: ask-playground counts for the card it names: "<card id> <epoch>" gives the time of the
    //   press; a mark of another card, a mark without a time or with one that is no whole number, more than two parts,
    //   and an empty file give none, so no reminder is made up for a card that was not pressed;
    //   fails_when=playgroundMark ignores the card id, reads a time that is no number, or reads a part of the line;
    //   seam=none;
    //   no_claim=dw's reading of the same file (scripts/dw-check)
    report.test("U286", "the Playground mark gives the time of the press for its own card, and nothing for another card or a malformed line") { expect in
        // Act
        let own = AskNotificationRule.playgroundMark(contents: "1765780800-4242 1765781100\n", cardID: "1765780800-4242")
        let other = AskNotificationRule.playgroundMark(contents: "1765780800-4242 1765781100", cardID: "1765780900-4343")
        let noTime = AskNotificationRule.playgroundMark(contents: "1765780800-4242", cardID: "1765780800-4242")
        let notANumber = AskNotificationRule.playgroundMark(contents: "1765780800-4242 14:05", cardID: "1765780800-4242")
        let threeParts = AskNotificationRule.playgroundMark(contents: "1765780800-4242 1765781100 9", cardID: "1765780800-4242")
        let empty = AskNotificationRule.playgroundMark(contents: "", cardID: "1765780800-4242")
        // Assert
        expect.equal(own, Date(timeIntervalSince1970: 1_765_781_100), "the mark of the card itself")
        expect.equal(other, nil, "the mark of another card")
        expect.equal(noTime, nil, "a mark without a time")
        expect.equal(notANumber, nil, "a mark whose time is no whole number")
        expect.equal(threeParts, nil, "a mark of three parts")
        expect.equal(empty, nil, "an empty mark")
    }

    // Value: protects=issue 74: the time of the press reads HH:MM on the reader's clock, the pressed button reads
    //   ✓ Playground 14:05, and the first Prompt after the press carries the same reminder line as a late answer, after
    //   the user's own words;
    //   fails_when=the clock takes another time zone or format, the button's words change, or the Prompt's reminder
    //   differs from the late answer's or comes before the user's words;
    //   seam=a fixed time zone (Asia/Tokyo) instead of the Mac's own;
    //   no_claim=that the HUD sends the Prompt with it once (W97 in hud-acting-check)
    report.test("U287", "a Playground press at 14:05 reads ✓ Playground 14:05 on its button, and the first Prompt after it carries the reminder") { expect in
        // Arrange
        let tokyo = TimeZone(identifier: "Asia/Tokyo")!
        let pressedAt = Date(timeIntervalSince1970: 1_765_775_100)
        // Act
        let since = AskNotificationRule.clock(pressedAt, timeZone: tokyo)
        let title = AskNotificationRule.playgroundPressedTitle(since: since)
        let prompt = AskNotificationRule.promptCarryingPlayground("この関数は何を返しますか", since: since)
        let promptNoPress = AskNotificationRule.promptCarryingPlayground("この関数は何を返しますか", since: nil)
        // Assert
        expect.equal(since, "14:05", "the clock of the press in Tokyo")
        expect.equal(title, "✓ Playground 14:05", "the button's title after the press")
        expect.equal(prompt, "この関数は何を返しますか\n↩ 14:05 から Playground に行っていました。続ける前に、このウォークスルーが用意した状態（ブランチ、ファイル、起動したサービス、止めたデバッガ、データ、ウィンドウ）を確かめ直してください。",
                     "the first Prompt after the press")
        expect.equal(promptNoPress, "この関数は何を返しますか", "a Prompt with no press before it")
    }
}

/// U288 and U289: where the buttons of a Prompt card go along their row (issue 74).
func promptCardLayoutTests(_ report: TestReport) {
    // Value: protects=issue 74: on a card of two rows the feedback buttons stand at the left edge of the text and the
    //   answers at the right edge, at least 20 pt apart, and the row asks for that much width; a card made wider by its
    //   question keeps the answers at the right and the gap grows;
    //   fails_when=buttonXs keeps the feedback buttons beside the answers on two rows, or buttonRowWidth leaves less than
    //   20 pt between them;
    //   seam=widths of the reading card's buttons as numbers (読んでいます 112, Playground 104 with its time, 中断 96, 次へ 84);
    //   no_claim=the widths AppKit gives the real buttons, and the picture (W98 in hud-acting-check, and its capture)
    report.test("U288", "on two rows the feedback buttons stand under the text's left edge and the answers at the right, at least 20 pt apart") { expect in
        // Arrange
        let feedback = 112.0 + 6 + 104, no = 96.0, ok = 84.0, gap = 8.0, textX = 58.0, pad = 14.0
        // Act
        let rowWidth = PromptCardLayoutRule.buttonRowWidth(feedbackWidth: feedback, noWidth: no, okWidth: ok, gap: gap, twoRows: true)
        let tight = PromptCardLayoutRule.buttonXs(cardWidth: textX + rowWidth + pad, textX: textX, pad: pad, gap: gap,
                                                  feedbackWidth: feedback, noWidth: no, okWidth: ok, twoRows: true)
        let wide = PromptCardLayoutRule.buttonXs(cardWidth: 620, textX: textX, pad: pad, gap: gap,
                                                 feedbackWidth: feedback, noWidth: no, okWidth: ok, twoRows: true)
        // Assert
        expect.equal(rowWidth, 222 + 20 + 96 + 8 + 84, "the width of the row of two-row buttons")
        expect.equal("\(tight.feedback) \(tight.no) \(tight.ok)", "58.0 300.0 404.0", "x of the feedback buttons, 中断 and 次へ on the narrowest card")
        expect.equal(tight.no - (tight.feedback + feedback), 20, "space between the feedback buttons and 中断 on the narrowest card")
        expect.equal("\(wide.feedback) \(wide.no) \(wide.ok)", "58.0 418.0 522.0", "x of the feedback buttons, 中断 and 次へ on a card 620 pt wide")
    }

    // Value: protects=issue 74: a card of one row keeps the order it had: the feedback buttons right before the answers,
    //   12 pt from them, all at the right; a card without feedback buttons has its answers alone;
    //   fails_when=the rule moves the feedback buttons of a one-row card to the left, or counts a gap for buttons it does
    //   not have;
    //   seam=widths as numbers;
    //   no_claim=when a card takes one row (HUD.layoutAsk compares the row with the widest card, 620 pt)
    report.test("U289", "on one row the feedback buttons stay right before the answers, and a card without them has its answers alone") { expect in
        // Arrange
        let feedback = 112.0, no = 96.0, ok = 84.0, gap = 8.0
        // Act
        let rowWidth = PromptCardLayoutRule.buttonRowWidth(feedbackWidth: feedback, noWidth: no, okWidth: ok, gap: gap, twoRows: false)
        let oneRow = PromptCardLayoutRule.buttonXs(cardWidth: 500, textX: 58, pad: 14, gap: gap,
                                                   feedbackWidth: feedback, noWidth: no, okWidth: ok, twoRows: false)
        let answersOnly = PromptCardLayoutRule.buttonRowWidth(feedbackWidth: 0, noWidth: no, okWidth: ok, gap: gap, twoRows: true)
        // Assert
        expect.equal(rowWidth, 112 + 12 + 96 + 8 + 84, "the width of a one-row card's buttons")
        expect.equal("\(oneRow.feedback) \(oneRow.no) \(oneRow.ok)", "174.0 298.0 402.0", "x of the feedback buttons, the second and the first answer on one row")
        expect.equal(answersOnly, 96 + 8 + 84, "the width of a row without feedback buttons")
    }
}

/// U325 to U327: where the Prompt card of an open question shows, and the hand button's look (`AskStageRule`).
func askStageRuleTests(_ report: TestReport) {
    // Value: protects=issue 84, the card over the user's chat on one desktop while its page was on another: a question
    //   belongs with its open Note first, then with the Explainer's page, and stands alone only with neither open;
    //   fails_when=the stage is the active desktop again (nil with a page open), or the page wins over the Note beside it;
    //   why_new=HUD.askStage read the panels itself and no case had a card with a Note or a page open on another desktop;
    //   seam=whether each panel is on screen, as HUD.askStage hands it over;
    //   no_claim=which desktop a window is on (the window server's), and the card's frame
    report.test("U325", "an open question's card belongs with the open Note before the Explainer's page, and stands alone with neither") { expect in
        // Arrange & Act & Assert
        expect.equal(AskStageRule.stage(noteOpen: true, pageOpen: true), .note, "the stage with a Note and a page open")
        expect.equal(AskStageRule.stage(noteOpen: false, pageOpen: true), .page, "the stage with a page open")
        expect.equal(AskStageRule.stage(noteOpen: true, pageOpen: false), .note, "the stage with a Note open")
        expect.equal(AskStageRule.stage(noteOpen: false, pageOpen: false), nil, "the stage with neither open")
    }

    // Value: protects=issue 84, the same incident: a card whose Note or page is open on another desktop waits there and
    //   leaves the desktop the user is on clear, unless the hand button called it here; a card put away shows nowhere;
    //   a card with its stage here or with no stage shows here;
    //   fails_when=updateAsk orders the card in on the active desktop while its page is on another (the incident), or a
    //   card the user called with the hand button goes back to waiting;
    //   seam=the three flags HUD.updateAsk hands over;
    //   no_claim=the orderOut and orderFrontRegardless calls themselves
    report.test("U326", "a card whose Note or page is open on another desktop waits there unless the hand button called it, and a card put away shows nowhere") { expect in
        // Arrange & Act & Assert
        expect.equal(AskStageRule.showing(putAway: false, summoned: false, stageOnAnotherSpace: true), .waitsWithStage, "its page on another desktop")
        expect.equal(AskStageRule.showing(putAway: false, summoned: true, stageOnAnotherSpace: true), .shown, "its page on another desktop, called here with the hand button")
        expect.equal(AskStageRule.showing(putAway: false, summoned: false, stageOnAnotherSpace: false), .shown, "its page here, or no page")
        expect.equal(AskStageRule.showing(putAway: true, summoned: true, stageOnAnotherSpace: true), .putAway, "put away with the hand button")
        expect.equal(AskStageRule.showing(putAway: true, summoned: false, stageOnAnotherSpace: false), .putAway, "put away with its page here")
    }

    // Value: protects=issue 84, the hand button orange where the card was not and grey where it was: the button is lit
    //   only while the card is before the user in full, and carries the dot while the question waits on another desktop,
    //   behind the Explainer, collapsed to its parked strip, hidden with the HUD or put away;
    //   fails_when=the look is inverted again (lit while out of sight), or a card on another desktop counts as in sight;
    //   seam=the flags HUD.askInSight hands over;
    //   no_claim=the button's drawing (W125 reads the running bar's button)
    report.test("U327", "the hand button is lit only while the card is before the user in full, and carries a dot while the question waits out of sight") { expect in
        // Arrange
        func inSight(hidden: Bool = false, visible: Bool = true, here: Bool = true, tucked: Bool = false, full: Bool = true) -> Bool {
            AskStageRule.inSight(questionOpen: true, hudHidden: hidden, cardVisible: visible, cardOnActiveSpace: here, tucked: tucked, shownInFull: full)
        }
        // Act
        let before = inSight()
        let elsewhere = inSight(here: false)
        // Assert
        expect.equal(before, true, "a card on this desktop in full")
        expect.equal(elsewhere, false, "a card on another desktop")
        expect.equal(inSight(tucked: true), false, "a card behind the Explainer")
        expect.equal(inSight(full: false), false, "a parked card showing its strip")
        expect.equal(inSight(hidden: true), false, "a card while the HUD is hidden")
        expect.equal(inSight(visible: false, here: false), false, "a card put away")
        expect.equal(AskStageRule.inSight(questionOpen: false, hudHidden: false, cardVisible: true, cardOnActiveSpace: true, tucked: false, shownInFull: true),
                     false, "no question open")
        let lit = AskStageRule.handButton(inSight: before), waiting = AskStageRule.handButton(inSight: elsewhere)
        expect.equal("\(lit.lit) \(lit.dot)", "true false", "lit and dot of the hand button with the card before the user")
        expect.equal("\(waiting.lit) \(waiting.dot)", "false true", "lit and dot of the hand button with the card on another desktop")
    }
}

/// U328: what the Status bar plays when its line changes (`BarChangeEffectRule`).
func barChangeEffectTests(_ report: TestReport) {
    // Value: protects=issue 84 and issue 123: a new sentence fades in (0.2 s) and flashes (0.3 s) when bar.flash is
    //   on; a change of mode flashes in the mode's colour; the first line fades and does not flash; with Reduce
    //   motion the fade is 0.15 s and nothing flashes; with bar.flash off nothing flashes;
    //   fails_when=a changed sentence does not flash, a flash plays under Reduce motion or with bar.flash off,
    //   the first line flashes, or the fade goes;
    //   why_new=the choice lived in HUD.playChangeEffect, which no case ran; issue 123 adds the sentence;
    //   seam=the inputs HUD.playChangeEffect hands over; it plays exactly the list returned;
    //   no_claim=Core Animation's drawing of the fade and the flash, and the age mark, which is not a change
    report.test("U328", "a changed sentence and a changed mode flash when bar.flash is on, the first line only fades, and nothing flashes under Reduce motion or with bar.flash off") { expect in
        // Arrange & Act & Assert
        expect.equal(BarChangeEffectRule.animations(modeChanged: false, sentenceChanged: false, flashSettingOn: true, reduceMotion: false),
                     [.fade(seconds: 0.2)], "the first line")
        expect.equal(BarChangeEffectRule.animations(modeChanged: false, sentenceChanged: true, flashSettingOn: true, reduceMotion: false),
                     [.fade(seconds: 0.2), .flash(seconds: 0.3)], "a new sentence in the same mode")
        expect.equal(BarChangeEffectRule.animations(modeChanged: false, sentenceChanged: true, flashSettingOn: false, reduceMotion: false),
                     [.fade(seconds: 0.2)], "a new sentence with bar.flash off")
        expect.equal(BarChangeEffectRule.animations(modeChanged: false, sentenceChanged: true, flashSettingOn: true, reduceMotion: true),
                     [.fade(seconds: 0.15)], "a new sentence with Reduce motion")
        expect.equal(BarChangeEffectRule.animations(modeChanged: true, sentenceChanged: false, flashSettingOn: true, reduceMotion: false),
                     [.fade(seconds: 0.2), .flash(seconds: 0.3)], "a change of mode")
        expect.equal(BarChangeEffectRule.animations(modeChanged: true, sentenceChanged: true, flashSettingOn: true, reduceMotion: false),
                     [.fade(seconds: 0.2), .flash(seconds: 0.3)], "a change of mode and of sentence")
        expect.equal(BarChangeEffectRule.animations(modeChanged: true, sentenceChanged: false, flashSettingOn: true, reduceMotion: true),
                     [.fade(seconds: 0.15)], "a change of mode with Reduce motion")
        expect.equal(BarChangeEffectRule.animations(modeChanged: true, sentenceChanged: false, flashSettingOn: false, reduceMotion: false),
                     [.fade(seconds: 0.2)], "a change of mode with bar.flash off")
        expect.equal(BarChangeEffectRule.animations(modeChanged: true, sentenceChanged: true, flashSettingOn: true, reduceMotion: true),
                     [.fade(seconds: 0.15)], "a mode and sentence change with Reduce motion")
        expect.equal(BarChangeEffectRule.animations(modeChanged: true, sentenceChanged: true, flashSettingOn: false, reduceMotion: false),
                     [.fade(seconds: 0.2)], "a mode and sentence change with bar.flash off")
        expect.equal(BarChangeEffectRule.flashColor(modeChanged: true), .mode, "a mode's flash colour")
        expect.equal(BarChangeEffectRule.flashColor(modeChanged: false), .sentence, "a sentence's flash colour")
    }
}

/// U373: which sentence the bar shows, and the age mark (`StatusLineRule`).
func statusLineRuleTests(_ report: TestReport) {
    // Value: protects=issue 83, a delivery failure in running mode with an older Answer;
    //   fails_when=Answer progress replaces the warning or the warning symbol goes missing;
    //   seam=the lines available to HUD.refresh; no_claim=the VoiceOver announcement
    report.test("U462", "an unread or preparing Answer cannot hide a failed delivery on the Status bar") { expect in
        // Arrange
        let failure = (symbol: "exclamationmark.triangle.fill", sentence: "送れませんでした")
        for progress in ["回答が届きました", "質問の回答を準備中"] {
            // Act
            let line = StatusLineRule.line(mode: "running", notDelivered: failure,
                pending: ("text.bubble.fill", progress), layoutNotice: nil, noteNotice: nil,
                cardLine: nil, statusText: "前の手順", statusWritten: nil, now: Date(), flowText: nil, typingSentence: "")
            // Assert
            expect.equal(line, StatusLineChoice(symbol: "exclamationmark.triangle.fill", sentence: "送れませんでした", mark: nil), progress)
        }
    }

    // Value: protects=issue 83, a blocked frame write while an unread Answer is on the bar;
    //   fails_when=the restore warning expires behind the Answer or routine notices replace progress;
    //   seam=the two kinds of Layout notice; no_claim=the file write
    report.test("U463", "a failed Layout restore takes priority over Answer progress while an ordinary notice waits") { expect in
        // Arrange
        let progress = (symbol: "text.bubble.fill", sentence: "回答が届きました")
        // Act
        let warning = StatusLineRule.line(mode: "running", notDelivered: nil, pending: progress,
            layoutNotice: "前の配置に戻せませんでした", layoutSymbol: "exclamationmark.triangle.fill",
            noteNotice: nil, cardLine: nil, statusText: "", statusWritten: nil, now: Date(), flowText: nil, typingSentence: "")
        let ordinary = StatusLineRule.line(mode: "running", notDelivered: nil, pending: progress,
            layoutNotice: "解除しました", noteNotice: nil, cardLine: nil, statusText: "", statusWritten: nil,
            now: Date(), flowText: nil, typingSentence: "")
        // Assert
        expect.equal(warning, StatusLineChoice(symbol: "exclamationmark.triangle.fill", sentence: "前の配置に戻せませんでした", mark: nil), "failure")
        expect.equal(ordinary.sentence, "回答が届きました", "ordinary notice")
    }

    // Value: protects=issue 132, a sentence staying as if it were current, and issue 124's card: the bar shows the
    //   open card's line and returns to status.txt when no card is open; a sentence from status.txt carries
    //   （N 分前） from 120 s, and a card, a notice, the typing line, a Stop line and a not-delivered line carry none;
    //   fails_when=the mark appears before 120 s or on a card, Stop loses to the card or to an old sentence, or an
    //   input that was not delivered loses to the typing line;
    //   why_new=the choice lived in HUD.refresh;
    //   seam=the values HUD.refresh reads; it shows the sentence and the mark returned;
    //   no_claim=the label's drawing of the mark (the acting check)
    report.test("U373", "a sentence from status.txt carries （N 分前） from 120 s, and a card, a notice, Stop and a not-delivered line carry none") { expect in
        // Arrange
        let written = Date(timeIntervalSince1970: 1_000)
        let stop = "停止しました。ミラーの入力欄からメッセージを送ると再開します"
        let notDelivered = (symbol: "exclamationmark.triangle.fill", sentence: "「送信」を送れませんでした。Claude Code には届いていません")
        // Act
        let at119 = StatusLineRule.age(written: written, now: written.addingTimeInterval(119))
        let at120 = StatusLineRule.age(written: written, now: written.addingTimeInterval(120))
        let at300 = StatusLineRule.age(written: written, now: written.addingTimeInterval(300))
        let future = StatusLineRule.age(written: written, now: written.addingTimeInterval(-1))
        let aged = StatusLineRule.line(mode: "running", notDelivered: nil, pending: nil, layoutNotice: nil, noteNotice: nil,
                                       cardLine: nil, statusText: "A", statusWritten: written, now: written.addingTimeInterval(300), flowText: nil, typingSentence: "入力中")
        let card = StatusLineRule.line(mode: "running", notDelivered: nil, pending: nil, layoutNotice: nil, noteNotice: nil,
                                       cardLine: "❓ 確認待ち：見えますか", statusText: "A", statusWritten: written,
                                       now: written.addingTimeInterval(300), flowText: nil, typingSentence: "入力中")
        let notice = StatusLineRule.line(mode: "running", notDelivered: nil, pending: nil, layoutNotice: "配置しました", noteNotice: nil,
                                         cardLine: "card", statusText: "A", statusWritten: written, now: written, flowText: nil, typingSentence: "入力中")
        let stopped = StatusLineRule.line(mode: "stopped", notDelivered: nil, pending: nil, layoutNotice: nil, noteNotice: nil,
                                          cardLine: "card", statusText: "A", statusWritten: written, now: written.addingTimeInterval(300), flowText: nil, typingSentence: "入力中")
        let stoppedUndelivered = StatusLineRule.line(mode: "stopped", notDelivered: notDelivered, pending: nil, layoutNotice: nil,
                                                     noteNotice: nil, cardLine: "card", statusText: "A", statusWritten: written,
                                                     now: written.addingTimeInterval(300), flowText: nil, typingSentence: "入力中")
        let typingUndelivered = StatusLineRule.line(mode: "typing", notDelivered: notDelivered, pending: nil, layoutNotice: "配置しました",
                                                    noteNotice: nil, cardLine: "card", statusText: "A", statusWritten: written,
                                                    now: written, flowText: nil, typingSentence: "入力中")
        let typing = StatusLineRule.line(mode: "typing", notDelivered: nil, pending: nil, layoutNotice: nil, noteNotice: nil,
                                         cardLine: nil, statusText: "A", statusWritten: written, now: written.addingTimeInterval(300), flowText: nil, typingSentence: "入力中")
        let empty = StatusLineRule.line(mode: "running", notDelivered: nil, pending: nil, layoutNotice: nil, noteNotice: nil,
                                        cardLine: nil, statusText: "", statusWritten: written, now: written.addingTimeInterval(300), flowText: nil, typingSentence: "入力中")
        // Assert
        expect.equal(at119, nil, "119 s")
        expect.equal(at120, "（2 分前）", "120 s")
        expect.equal(at300, "（5 分前）", "300 s")
        expect.equal(future, nil, "a time in the future")
        expect.equal(aged, StatusLineChoice(symbol: nil, sentence: "A", mark: "（5 分前）"), "a sentence from status.txt")
        expect.equal(card.sentence, "❓ 確認待ち：見えますか", "an open card")
        expect.equal(card.mark, nil, "a card's line carries no mark")
        expect.equal(notice.sentence, "配置しました", "a notice stands in front of the card")
        expect.equal(notice.mark, nil, "a notice carries no mark")
        expect.equal(stopped.sentence, stop, "Stop stands in front of the card and of an old sentence")
        expect.equal(stopped.mark, nil, "a Stop line carries no mark")
        expect.equal(stoppedUndelivered.sentence, notDelivered.sentence, "an input that was not delivered stands in front of Stop")
        expect.equal(typingUndelivered.sentence, notDelivered.sentence, "an input that was not delivered stands in front of the typing line")
        expect.equal(typing.sentence, "入力中", "the typing line")
        expect.equal(typing.mark, nil, "the typing line carries no mark")
        expect.equal(empty, StatusLineChoice(symbol: nil, sentence: "", mark: nil), "an empty status.txt")
    }

    // Value: protects=issue 131 and issue 132: a sentence under two minutes stays, and from 120 s the section's
    //   flow replaces it with no age mark; with no flow the sentence stays and carries the mark;
    //   fails_when=the flow replaces a sentence that is still current, the flow carries （N 分前）, or an old
    //   sentence with no flow loses its mark;
    //   why_new=the flow is a sentence of its own, and U373 has no flow;
    //   seam=the text of flow.txt and the time of status.txt, as HUD.refresh reads them;
    //   no_claim=the flash when the sentence gives way to the flow (W183)
    report.test("U372", "from 120 s the section's flow replaces the sentence with no mark, and without a flow the sentence carries （2 分前）") { expect in
        let written = Date(timeIntervalSince1970: 1_000)
        let flow = "【A】 x → y"
        let at119 = StatusLineRule.line(mode: "running", notDelivered: nil, pending: nil, layoutNotice: nil, noteNotice: nil,
                                        cardLine: nil, statusText: "A", statusWritten: written,
                                        now: written.addingTimeInterval(119), flowText: flow, typingSentence: "入力中")
        let at120 = StatusLineRule.line(mode: "running", notDelivered: nil, pending: nil, layoutNotice: nil, noteNotice: nil,
                                        cardLine: nil, statusText: "A", statusWritten: written,
                                        now: written.addingTimeInterval(120), flowText: flow, typingSentence: "入力中")
        let noFlow = StatusLineRule.line(mode: "running", notDelivered: nil, pending: nil, layoutNotice: nil, noteNotice: nil,
                                         cardLine: nil, statusText: "A", statusWritten: written,
                                         now: written.addingTimeInterval(120), flowText: nil, typingSentence: "入力中")
        // A recent but empty status must not blank the flow before a complete sentence arrives.
        let blank = StatusLineRule.line(mode: "running", notDelivered: nil, pending: nil, layoutNotice: nil, noteNotice: nil,
                                        cardLine: nil, statusText: "", statusWritten: written,
                                        now: written, flowText: flow, typingSentence: "入力中")
        expect.equal(blank, StatusLineChoice(symbol: nil, sentence: "【A】 x → y", mark: nil), "fresh empty status")
        expect.equal(at119, StatusLineChoice(symbol: nil, sentence: "A", mark: nil), "119 s, the sentence stays")
        expect.equal(at120, StatusLineChoice(symbol: nil, sentence: flow, mark: nil), "120 s, the flow, no mark")
        expect.equal(noFlow, StatusLineChoice(symbol: nil, sentence: "A", mark: "（2 分前）"), "120 s without a flow")
    }
}

/// U329: a shortcut of modifier keys alone, as the recorder takes it (`ShortcutCaptureRule`).
func shortcutCaptureTests(_ report: TestReport) {
    // Value: protects=issue 84, Right Option by itself could not be recorded as the shortcut that hides the HUD (the
    //   recorder showed 右⌥… and went back to waiting): one modifier pressed and let go alone is taken as a shortcut,
    //   two together are taken as one, and modifiers that served a key press are not;
    //   fails_when=the recorder asks for two modifiers or more again, takes a modifier before it is let go, or records
    //   the modifiers of a key press as a shortcut of their own;
    //   why_new=U250 validates a chord of modifiers alone, but nothing ran the recorder's capture of one;
    //   seam=ModifierKeys bits as numbers (right Option 0x40, right Command 0x10, left Command 0x8), as
    //   ShortcutRecorder.flagsChanged hands them over;
    //   no_claim=how the chord is shown (ModifierKeys.display: 右⌥) and the events AppKit delivers
    report.test("U329", "Right Option pressed and let go by itself is recorded as a shortcut, two modifiers together are recorded as one, and modifiers of a key press are not") { expect in
        // Arrange
        let rightOption = 0x40, rightCommand = 0x10, leftCommand = 0x8
        // Act: Right Option down, then up
        let optionDown = ShortcutCaptureRule.flagsChanged(held: rightOption, capture: ModifierCapture())
        let optionUp = ShortcutCaptureRule.flagsChanged(held: 0, capture: optionDown.capture)
        // Act: Right Option, then Right Command with it, Right Option up first, then Right Command
        let first = ShortcutCaptureRule.flagsChanged(held: rightOption, capture: ModifierCapture())
        let both = ShortcutCaptureRule.flagsChanged(held: rightOption | rightCommand, capture: first.capture)
        let oneLeft = ShortcutCaptureRule.flagsChanged(held: rightCommand, capture: both.capture)
        let allUp = ShortcutCaptureRule.flagsChanged(held: 0, capture: oneLeft.capture)
        // Act: Left Command held for a key press (the recorder marks the hold spent), then let go
        let commandDown = ShortcutCaptureRule.flagsChanged(held: leftCommand, capture: ModifierCapture())
        var spent = commandDown.capture
        spent.spent = true
        let afterKey = ShortcutCaptureRule.flagsChanged(held: 0, capture: spent)
        // Assert
        expect.equal(optionDown.chord, nil, "a shortcut while Right Option is still down")
        expect.equal(optionUp.chord, rightOption, "the shortcut after Right Option was let go by itself")
        expect.equal([first.chord, both.chord, oneLeft.chord], [nil, nil, nil], "a shortcut while a key of the chord is still down")
        expect.equal(allUp.chord, rightOption | rightCommand, "the shortcut after Right Option and Right Command were let go")
        expect.equal(afterKey.chord, nil, "a shortcut after Left Command served a key press")
        expect.equal(afterKey.capture, ModifierCapture(), "what the recorder holds once every modifier is up")
    }
}
