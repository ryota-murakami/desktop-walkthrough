import Foundation

/// A new bar mode and a new WebKit load state both need a row in the Navigation tables.
enum BarMode: String, CaseIterable { case running, typing, stopped }
enum CodePreviewPageState: String, CaseIterable { case none, loading, ready, failed }

/// What the reader sees and how to act on it. Keep a reason when a surface asks nothing.
enum NavigationAnswer {
    case words(String)
    case control(String, String)
    case none(String)

    var text: String {
        switch self {
        case .words(let text): return text
        case .control(let mark, let name): return "\(mark) (\(name))"
        case .none(let reason): return "None — \(reason)"
        }
    }

    var isComplete: Bool {
        switch self {
        case .control(let title, let label): return !title.isEmpty && !label.isEmpty
        case .words(let text), .none(let text): return !text.isEmpty
        }
    }
}

/// Each case owns one table of the HUD manual.
enum NavigationSurface: String, CaseIterable {
    case bar = "Status bar", explainer = "Explainer", note = "Note", dialog = "Dialog"
    case mirror = "Mirror", preview = "Code preview", keys = "Key display", annotation = "Annotation", question = "Question field", microphone = "Microphone", menu = "Menu bar item"
}

/// A pair of answers for one state. Slots in angle brackets stand for changing text.
struct NavigationState {
    let id: String
    let place: NavigationAnswer
    let next: NavigationAnswer

    init(_ id: String, _ place: NavigationAnswer, _ next: NavigationAnswer) {
        self.id = id
        self.place = place
        self.next = next
    }
}

/// Shared wording used by HUD refresh, the views, their checks and the generated manual.
enum NavigationRule {
    static let notificationTitle = "\(AgentIdentity.label) からの確認"
    static let loading = "読み込み中…"
    static let codeFailure = "コードを読み込めませんでした。上のパスを押すと GitHub で開きます"
    /// The Status bar's line for a file whose linked rows were not found: the editor opens at the link's own line.
    static func lineUnconfirmed(_ line: String) -> String { "手元のコードと一致する位置を確認できません。リンクの \(line) 行目を開きます" }
    /// The Status bar's line for a link to a whole file that opened another version of it.
    static let anotherVersion = "手元のファイルは、リンクのコミットと内容が違います"
    /// The same when there is no kept code to compare the file with, and its folder is at another commit.
    static let versionUnconfirmed = "手元のファイルが、リンクのコミットと同じ内容か確認できません"
    static let moreNote = "↓ 続きがあります"
    static let openNote = "Note を開く"
    /// The Explainer's close button: the next move on its last and only page, which have no next page.
    static let closeExplainer = "Explainer を閉じる"
    /// The same button while a stacked page lies over another: it closes that one.
    static let closeStacked = "重ねたページを閉じる"
    /// The button over a stacked page: back to the one under it. A long title is cut, so that the button keeps its end.
    static func backToPage(_ page: String) -> String { "‹ \(page.count > 28 ? page.prefix(27) + "…" : page) に戻る" }
    static let stopPending = "停止中…"
    static let resendStop = "停止を再送"
    static let stopping = "停止を送信中です。もう一度押すと再送します"
    static let stopped = "停止しました。Mirror の Input box からメッセージを送ると再開します"

    /// Keep the recovery instruction intact when a Dialog has a long answer.
    static func short(_ label: String) -> String { String(label.prefix(12)) + (label.count > 12 ? "…" : "") }
    static func notSent(_ label: String) -> String { "「\(short(label))」を送れませんでした。もう一度押してください" }
    /// An answer already saved by the HUD retries on each refresh without another press.
    static func retrying(_ label: String) -> String { "「\(short(label))」を送れませんでした。自動で再送します" }
    static let preparedStep = "次の手順を実行中です。停止で中断できます"
    static func failed(_ label: String, restored: Bool?) -> String {
        let why = "「\(short(label))」を送れませんでした。"
        switch restored {
        case true: return why + "Input box に戻しました。Enter で再送"
        case false: return why + "Draft はそのままです。履歴から再送できます"
        case nil: return why + "Mirror から伝えてください"
        }
    }

    static func sending(_ label: String) -> String { "「\(label)」を送信中…" }
    static func delivered(_ label: String) -> String { "「\(label)」が \(AgentIdentity.app) に届きました。応答を待っています…" }
    static func late(_ label: String) -> String { "「\(label)」がまだ届いていません（セッションが別の処理中かもしれません。チャットも確認してください）" }
    static func answered(_ label: String, paused: Bool) -> String {
        paused ? "⏸ 「\(short(label))」と答えました。エージェントは止まって待っています"
            : "✅ 「\(short(label))」と答えました。エージェントが次を準備しています…"
    }

    /// A disabled shortcut has no visible hint.
    static func waitingIdle(_ shortcut: String?) -> String {
        "エージェントは待機中です。Mirror からメッセージを送れます" + (shortcut.map { "（\($0)）" } ?? "")
    }
    static func draftLeft(_ shortcut: String?) -> String {
        "・Mirror に Draft があります" + (shortcut.map { "（\($0)）" } ?? "")
    }
    static func preparing(_ shortcut: String?) -> String {
        ActingTiming.preparingWords + (shortcut.map { "（\($0) で停止）" } ?? "")
    }

    /// Place and next move in each state. HTML wording is checked against the running WebKit page.
    static func states(_ surface: NavigationSurface) -> [NavigationState] {
        let wait = NavigationAnswer.none("The agent proceeds without a press")
        let hidden = NavigationAnswer.none("No content is on screen")
        let mirror = NavigationAnswer.control("bubble.left.and.text.bubble.right", "Mirror を表示／隠す")
        let stop = NavigationAnswer.control("停止", "エージェントを停止")
        let nextPage = NavigationAnswer.control("chevron.right", "次のページ")
        let closePanel = NavigationAnswer.control("xmark", closeExplainer)
        let github = NavigationAnswer.control("<path>", "<path>、GitHub で開く")
        let message = NavigationAnswer.words("Enter")
        switch surface {
        case .bar:
            return [
                .init("starting", .words("準備中…"), wait),
                .init("narration", .words("<sentence>"), wait),
                .init("flow", .words("<section>"), wait),
                .init("aged", .words("<sentence> <age>"), wait),
                .init("wholeLine", .words("<sentence>"), .control("⌄", "全文を表示")),
                .init("askOpen", .words("<icon> 確認待ち：<question>"), .words("（HUDの <ok>／<no> で答えてください）")),
                .init("waitUserOpen", .words("<icon> あなたの番：<step>"), .words("（終わったらHUDの「<ok>」）")),
                .init("answered", .words(answered("<label>", paused: false)), wait),
                .init("paused", .words(answered("<label>", paused: true)), mirror),
                .init("chatQuestion", .words("💬 チャットで質問しています。"), .words("ターミナルで答えてください")),
                .init("stopped", .words(stopped), .control("解除", "停止を解除")),
                .init("stopPending", .words(stopping), .control(stopPending, resendStop)),
                .init("typing", .words(MirrorFocusRule.typingLine(for: .typing, summon: nil)), message),
                .init("draftWaiting", .words(MirrorFocusRule.typingLine(for: .waiting, summon: "<shortcut>")), mirror),
                .init("draftLeft", .words(draftLeft("<shortcut>")), mirror),
                .init("sending", .words(sending("<label>")), wait),
                .init("delivered", .words(delivered("<label>")), wait),
                .init("late", .words(late("<label>")), .words("チャットも確認してください")),
                .init("notSent", .words(notSent("<label>")), .words("もう一度押してください")),
                .init("retrying", .words(retrying("<label>")), .none("The HUD retries the saved answer")),
                .init("restored", .words(failed("<label>", restored: true)), message),
                .init("keptDraft", .words(failed("<label>", restored: false)), mirror),
                .init("dialogFailed", .words(failed("<label>", restored: nil)), mirror),
                .init("layoutApplied", .words(LayoutNotice.applied.line), .control("slider.horizontal.3", "Settings card を表示／隠す")),
                .init("layoutTurnedOff", .words(LayoutNotice.turnedOff.line), .control("slider.horizontal.3", "Settings card を表示／隠す")),
                .init("layoutRestoreFailed", .words(LayoutNotice.restoreFailed(file: "<file>", more: 0).line), .control("slider.horizontal.3", "Settings card を表示／隠す")),
                .init("noteClosedNotice", .words(NoteRule.oldestClosedLine(title: "<title>")), .none("The oldest Note has closed")),
                .init("waitingIdle", .words(waitingIdle("<shortcut>")), mirror),
                .init("preparedStep", .words(preparedStep), stop),
                .init("performing", .words(ActingTiming.words), stop),
                .init("caption", .words("<sentence>"), .none("A Caption follows the Demonstration")),
                .init("preparing", .words(preparing("<shortcut>")), .words("エージェントを停止")),
                .init("compactPreparing", .words("その他作業中"), .words("エージェントを停止")),
                .init("other", .words("その他作業中"), wait),
                .init("thinking", .words("考え中"), wait),
                .init("skillUpdating", .words("スキル更新中"), wait),
                .init("waiting", .words("待機中"), mirror),
                .init("answerPreparing", .words("質問の Answer を準備中"), .words("Mirror の Answers area")),
                .init("answerArrived", .words("Answer が届きました"), .words("Mirror の Answers area")),
            ]
        case .explainer:
            return [
                .init("none", hidden, hidden),
                .init("loading", .words("<page>/<total> <title>"), .words(loading)),
                .init("page", .words("<page>/<total> <title>"), nextPage),
                .init("last", .words("<page>/<total> <title>"), .control("chevron.left", "前のページ")),
                .init("single", .words("1/1 <title>"), .words("次へ")),
                .init("allRead", .words("<read>/<total>"), .words("次へ")),
                // A page shown as its source says why; where no next page follows (the last and the only page), the
                // move the panel offers is its close button (issue 177)
                .init("renderError", .words("この図は描けませんでした。下は元の文です"), nextPage),
                .init("renderErrorLast", .words("この図は描けませんでした。下は元の文です"), closePanel),
                .init("librariesMissing", .words("表示の部品が足りないため、文のまま表示しています"), nextPage),
                .init("librariesMissingLast", .words("表示の部品が足りないため、文のまま表示しています"), closePanel),
                .init("stacked", .words("<page>/<total> <title>"), .words(backToPage("<page below>"))),
                .init("selected", .words("<selection>"), .words("Explain")),
                .init("explainSending", .words("「<selection>」を送信中…"), wait),
                .init("explainWriting", .words("「<selection>」の説明を書いています…"), wait),
                .init("closed", hidden, .control("book", "Explainer を表示／隠す")),
                .init("coveredByApp", hidden, .control("book", "Explainer を表示／隠す")),
                .init("cleared", hidden, hidden),
                .init("celebrate", .words("<Clear banner>"), .none("The Clear banner leaves by itself")),
            ]
        case .note:
            return [
                .init("shown", .words("<title>"), .words("理解した")),
                .init("stepper", .words("Stepper <current>/<total>"), .words("<step>")),
                .init("stepperEarlier", .words("ステップ <step> を表示中"), .words("現在のステップ <current> に戻る")),
                .init("stepperSelectionElsewhere", .words("エディタの選択はステップ <selection> のまま"), .words("<step>")),
                .init("stepperFolded", .words("Stepper <current>/<total>"), .control("<from>〜<to> を表示", "ステップ <from> から <to> を表示")),
                .init("stepperExpanded", .words("Stepper <current>/<total>"), .words("たたむ")),
                .init("folded", .words("<title>"), .control("chevron.right", openNote)),
                .init("understood", .words("✓ 理解"), .none("The Note is already understood")),
                .init("cut", .words("<title>"), .words(moreNote)),
                .init("codeLink", .words("<link>"), .words("Code preview")),
                .init("editorLocationUnconfirmed", .words(lineUnconfirmed("<line>")), .words("Code preview")),
                .init("editorFileOfAnotherVersion", .words(anotherVersion), .words("Code preview")),
                .init("editorFileUnconfirmed", .words(versionUnconfirmed), .words("Code preview")),
                .init("codeLinkUnverified", .words("<lines> 未確認"), .words("理解した")),
            ]
        case .dialog:
            return [
                .init("question", .words("<question>"), .words("<ok>／<no>")),
                .init("userStep", .words("<step>"), .words("<ok>")),
                .init("reading", .words("<question>"), .words("次へ")),
                .init("readingStep", .words("<step>"), .words("次へ")),
                .init("feedbackPressed", .words("✓ <feedback>"), .words("次へ")),
                .init("outOfSight", .words("hand.raised"), .control("hand.raised", "Dialog を表示／隠す")),
                .init("notified", .words(notificationTitle), .words("<ok>")),
                .init("timedOut", .words("<question>"), .words("<ok>")),
                .init("waiterGone", .words("<question>"), .words("<ok>")),
                .init("answered", hidden, .none("Delivery status moves to the Status bar")),
                .init("withdrawnByStop", hidden, .control("解除", "停止を解除")),
            ]
        case .mirror:
            return [
                .init("empty", .words(AgentIdentity.app), message),
                .init("draft", .words("<draft>"), message),
                .init("scrolledUp", .words("↓ 新しい行"), .control("↓ 新しい行", "新しい行へ移動")),
                .init("working", .words("● 作業中"), message),
                .init("waiting", .words("○ 待機中（メッセージ待ち）"), message),
                .init("notConnected", .words("（Bridge 未接続）"), .none("Wait for the Bridge")),
                .init("prompt", .words("<question>"), .words("送信中…")),
                .init("sending", .words("送信中…"), wait),
                .init("preparing", .words("Answer を準備中"), wait),
                .init("writing", .words("Answer を書いています…"), wait),
                .init("there", .words("Answer が届きました"), .words("Answers area")),
                .init("emptyAnswer", .words("文章での返事はありません"), .words("Input box に戻す")),
                .init("stopped", .words("停止しました（返事は途中までです）"), .words("Input box に戻す")),
                .init("failed", .words("⚠ \(AgentIdentity.app) に渡せませんでした"), .words("もう一度送る")),
                .init("lost", .words("\(AgentIdentity.app) との接続が切れました。チャットを確認してください"), .words("チャットを確認してください")),
                .init("unread", .words("● 未読 <count>"), .words("次の Answer")),
                .init("pager", .words("<index>/<count>"), .words("前の Answer／次の Answer")),
                .init("closed", .words("Answer を閉じました"), .words("元に戻す")),
            ]
        case .preview:
            return [
                .init("none", hidden, hidden),
                .init("loading", .words(loading), github),
                .init("ready", .words("<path>"), .control("pin", "Code preview をピン留め")),
                .init("editor", .words("<path>"), .control("<editor>", "<editor> で開く")),
                .init("pinned", .words("<path>"), .control("pin.fill", "ピン留めを外す")),
                .init("notice", .words("<notice>"), github),
                .init("loadFailed", .words(codeFailure), github),
            ]
        case .keys:
            return [.init("showing", .words("<keys>"), .none("The Key display fades after 2.5 s"))]
        case .annotation:
            // It takes no click: what to do next stands on the bar or on a Dialog
            return [
                .init("writing", .words("<words beside the target>"), .none("The words come at 73 characters a second")),
                .init("written", .words("<words beside the target>"), .none("The next one follows after its reading time; a click in the target's app takes a read one away")),
                .init("noPlace", .none("No free place beside the target"), .none("The agent is told and says it another way")),
            ]
        case .question:
            // Its own words, so that the tables and the field never disagree
            return [
                .init("open", .words(QuestionFieldRule.placeholder), .words("⏎ で送信、esc で閉じる")),
                .init("waits", .words(QuestionFieldRule.waitsForAct), .none("It takes the keyboard when the agent's act is over")),
                .init("sent", .none("The dot stands where the field was"), .none("The answer is written there or beside what it is about")),
                .init("slow", .words("時間がかかっています"), .none("The answer still comes")),
                .init("looking", .words("確認中：<what is looked up>"), .none("The answer still comes, and the walkthrough goes on")),
                .init("handed", .words("メインに渡しました"), .none("The main conversation answers it as a Prompt")),
                .init("failed", .words(QuestionFieldRule.failure(status: nil, keys: "<shortcut>")), .words("<shortcut>")),
            ]
        case .microphone:
            // The button left of the Mirror's in the Status bar, and what a spoken question shows on its way
            return [
                .init("off", hidden, .words("Spoken question")),
                .init("listening", .control("microphone", VoiceState.listening.tip), .none("Speak: the button fills with the voice")),
                .init("resting", .control("microphone", VoiceState.resting.tip), .none("It listens once something is explained or the keys are held")),
                .init("spoken", .words("「<what was understood>」"), .none("Asked after a second of quiet; esc takes it back, and saying more asks the whole")),
                .init("mutedByUser", .control("microphone.slash", VoiceState.mutedByUser.tip), .words("⌃⌥⌘V")),
                .init("mutedByRecording", .control("microphone.slash", VoiceState.mutedByRecording.tip), .none("It listens again a second after the recording ends")),
                .init("notAllowed", .control("microphone.slash", VoiceState.notAllowed.tip), .words("System Settings → Privacy & Security → Microphone")),
                .init("failed", .control("microphone.slash", VoiceRule.failure("<reason>")), .control("microphone.slash", "Spoken question")),
                .init("stopped", .words(VoiceRule.stopped), .words("Input box")),
                .init("notPressed", .words(VoiceRule.notPressed), .words("次へ")),
            ]
        case .menu:
            return [
                .init("statusRow", .words("状態：<activity>"), .none("Read-only menu heading")),
                .init("menu", .words("状態：<activity>"), .words("エージェントを停止")),
                .init("stopped", .words("状態：停止中"), .words("停止を解除")),
                .init("hidden", .words("状態：<activity>"), .words("HUD を表示")),
            ]
        }
    }

    /// Render exactly the section checked by hud-unit, preserving Markdown table cells.
    static func tables() -> String {
        var lines = ["<!-- navigation: generated -->", "## Navigation", "",
                     "Angle brackets stand for current values. Shortcut hints disappear when the shortcut is off."]
        for surface in NavigationSurface.allCases {
            lines += ["", "### " + surface.rawValue, "", "| State | Place | Next move |", "| --- | --- | --- |"]
            for state in states(surface) {
                let cells = [state.id, state.place.text, state.next.text].map {
                    $0.replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: "|", with: "&#124;")
                }
                lines.append("| " + cells.joined(separator: " | ") + " |")
            }
        }
        return (lines + ["<!-- /navigation -->"]).joined(separator: "\n")
    }
}
