// Pure-function rules for the HUD's macOS HIG additions (issue #2):
// - Menu bar NSStatusItem state presentation (SF Symbols and menu labels)
// - Stop and summon-Mirror shortcuts plus macOS standard shortcut conflict detection
// - System notifications for out-of-sight / unanswered prompt cards (trigger, urgency, safe backend, verb defaults)
// - Light and dark system appearance resolution, surface palettes, and Mermaid theme choice
// - Optional Liquid Glass gating and dimming alpha on macOS 26+
// - Parked prompt card strip click and hand-button reveal state machine
// - One line appended to a file that dw and the Bridges write too (the journal, the inbox, the control file)
// - The Prompt card's ask.json taken by rename at a press, and a card that was not pressed put back
// - The Prompt card's row of buttons: on two rows the feedback buttons under the text, the answers at the right
//
// Foundation only: scripts/hud-unit compiles this file alongside ActingRules.swift without AppKit or Carbon.
import Foundation

// MARK: - One Line Appended to a Shared File

/// Appends a whole line to a file that other writers share: the journal of a Walkthrough Record, which
/// `dw` appends to with `>>`, and the Bridge's `inbox.jsonl` and `control.jsonl`.
///
/// Why it exists: the HUD opened those files with `FileHandle(forWritingAtPath:)`, which follows a
/// symbolic link (`dw` refuses a linked journal), sought to the end and wrote, so a line `dw` appended in
/// between could be overwritten; and it returned without a word when a file could not be opened, so a
/// press was counted as sent that never was (issue 71). Called by `appendJournal` and `appendLine` in
/// hud/HUD.swift, the only two writers of those files in the HUD.
enum SharedFile {
    /// Append one line in one `write`, to a regular file only.
    ///
    /// The file is opened for appending, so the kernel puts the line at the end as it is when the line
    /// is written; a link at `path` is not followed, and a pipe is not waited on.
    ///
    /// @param line - The whole line, its newline included.
    /// @param path - The file to append to.
    /// @param create - True for the Bridge's files, made 0600 when missing; false for the journal, which
    ///   `dw` makes with the record and which the HUD never makes.
    /// @returns True only when every byte of the line went into a regular file at `path`.
    ///
    /// A write that stored only a part of a line (a full disk) returns false and leaves that part in the file.
    /// The next line must not be glued to it, or both are lost: every reader would see one line it cannot read.
    /// So a file that does not end with a newline gets one first, and the part is a line of its own.
    ///
    /// @example
    /// ```swift
    /// SharedFile.append("{\"text\":\"次へ\"}\n", to: inboxPath, create: true) // false when the inbox is a link
    /// ```
    static func append(_ line: String, to path: String, create: Bool) -> Bool {
        appendedThrough(line, to: path, create: create) != nil
    }

    /// Append one line as {@link append} does, and say where it ends in the file.
    ///
    /// Why it exists: the Bridge names an inbox line by where it ends (`offset` in `bridge/ack` and in
    /// `bridge/inbox-failed.json`), and the HUD ties each outcome to the input whose line that is (issue 126).
    /// The file is open for appending, so after the write the descriptor stands right behind this line, also
    /// when another process appended at the same moment.
    ///
    /// @returns The file's offset right behind the line (its newline included); nil when not every byte of the
    ///   line went into a regular file at `path`.
    static func appendedThrough(_ line: String, to path: String, create: Bool) -> Int? {
        // O_NOFOLLOW: a link at the path fails the open; O_NONBLOCK: a pipe with no reader fails it at once
        // O_RDWR, not O_WRONLY: the file's last byte is read before the line is written
        let flags = O_RDWR | O_APPEND | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC | (create ? O_CREAT : 0)
        let fd = open(path, flags, 0o600)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        // A pipe with a reader, a device or a socket opens all the same: only a regular file takes the line
        var st = stat()
        guard fstat(fd, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG else { return nil }
        var bytes = Array(line.utf8)
        // What an earlier write left without its newline is ended first, in the same write as the line
        var last: UInt8 = 0
        if st.st_size > 0, pread(fd, &last, 1, st.st_size - 1) == 1, last != UInt8(ascii: "\n") {
            bytes.insert(UInt8(ascii: "\n"), at: 0)
        }
        let count = bytes.withUnsafeBufferPointer { write(fd, $0.baseAddress, $0.count) }
        // A part of the line is no line: the caller handles it as not written
        guard count == bytes.count else { return nil }
        let end = lseek(fd, 0, SEEK_CUR)
        return end >= 0 ? Int(end) : nil
    }
}

// MARK: - The walkthrough's timing log

/// What the HUD writes into the walkthrough's timing log (issue 80): a closed list.
///
/// Why it exists: the log goes into the Walkthrough Record, and it must hold times and names only. An event is one
/// of these, never a text.
enum TimingEvent: String {
    /// The bar was drawn for the first time after launch.
    case hudShown = "hud.shown"
    /// A Note that arrived is on screen: measured, ordered in and not concealed.
    case noteShown = "note.shown"
    /// A button of a Prompt card was pressed and its answer written.
    case cardPress = "card.press"
    /// A message left the Mirror's Input box or the message box.
    case mirrorSent = "mirror.sent"
}

/// What the HUD may say about an event of the timing log: a closed list, so that no text can be given.
///
/// Read by `timing_lines` in scripts/dw, which lets no other detail through.
enum TimingDetail: String {
    /// Nothing more to say.
    case none = ""
    /// The Note is a kept answer.
    case keep = "keep"
    /// The first answer of a reading card (次へ).
    case okRead = "ok read"
    /// The second answer of a reading card (中断).
    case noRead = "no read"
    /// The first answer of any other card.
    case okCard = "ok card"
    /// The second answer of any other card.
    case noCard = "no card"

    /// The detail of a press on a Prompt card.
    ///
    /// @param isFirstAnswer - True for the card's first answer (続ける, 次へ, 完了しました).
    /// @param isReadingCard - True for a card of `dw wait-user --read`.
    /// @returns One of the four `ok`/`no` details.
    ///
    /// @example
    /// ```swift
    /// TimingDetail.press(isFirstAnswer: true, isReadingCard: true) // .okRead: 次へ → the next Note starts here
    /// ```
    static func press(isFirstAnswer: Bool, isReadingCard: Bool) -> TimingDetail {
        switch (isFirstAnswer, isReadingCard) {
        case (true, true): return .okRead
        case (false, true): return .noRead
        case (true, false): return .okCard
        case (false, false): return .noCard
        }
    }
}

/// One line of the timing log, and what the HUD counts as on screen for it.
enum TimingRule {
    /// The line for an event: `<milliseconds since 1970>\t<event>\t<detail>\n`.
    ///
    /// Called by `timingMark` in hud/HUD.swift.
    ///
    /// @param event - What happened.
    /// @param detail - What the HUD says about it.
    /// @param at - When it happened.
    /// @returns The line, its newline included.
    ///
    /// @example
    /// ```swift
    /// TimingRule.line(.cardPress, detail: .okRead, at: Date(timeIntervalSince1970: 1797340000.123))
    /// // "1797340000123\tcard.press\tok read\n"
    /// ```
    static func line(_ event: TimingEvent, detail: TimingDetail, at: Date) -> String {
        "\(Int64((at.timeIntervalSince1970 * 1000).rounded()))\t\(event.rawValue)\t\(detail.rawValue)\n"
    }

    /// The name of the mark a build's first render leaves in `timing/pages/`: the build's id, when it is one.
    ///
    /// The page hands the id back as `dw explain` gave it (a UUID, or `<ms>-<pid>-<number>`); it becomes a file
    /// name, so anything but hex digits and hyphens (a slash, a dot, a text) is refused. Called by
    /// `timingPageRendered` in hud/HUD.swift.
    ///
    /// @param buildId - What the render report names as its build.
    /// @returns The id, or nil for a report without one or with one of another shape.
    ///
    /// @example
    /// ```swift
    /// TimingRule.pageMarkName("0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D") // the same string
    /// TimingRule.pageMarkName("../owner")                              // nil
    /// ```
    static func pageMarkName(_ buildId: String?) -> String? {
        guard let buildId, !buildId.isEmpty, buildId.utf8.count <= 64 else { return nil }
        let isIdShaped = buildId.unicodeScalars.allSatisfy {
            ($0.value >= 48 && $0.value <= 57) || ($0.value >= 65 && $0.value <= 70) || ($0.value >= 97 && $0.value <= 102) || $0 == "-"
        }
        return isIdShaped ? buildId : nil
    }

    /// The name of the mark left when a build is handed to the page's web view: `<id>.in` beside the render mark.
    ///
    /// Called by `timingPageHanded` in hud/HUD.swift. The same id rule as {@link pageMarkName}: a path cannot
    /// become a file name.
    ///
    /// @param buildId - The id embedded in the page, when it has one.
    /// @returns `<id>.in`, or nil when `buildId` is not an id.
    ///
    /// @example
    /// ```swift
    /// TimingRule.handedMarkName("0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D") // "0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D.in"
    /// TimingRule.handedMarkName("../owner")                              // nil
    /// ```
    static func handedMarkName(_ buildId: String?) -> String? {
        guard let name = pageMarkName(buildId) else { return nil }
        return "\(name).in"
    }

    /// The build id a page file embeds in its `dw-data` script, when that id can name a mark.
    ///
    /// `dw explain` writes `"buildId":"<id>"` with no space (`jq -c`) inside `<script id="dw-data">`. The page's
    /// own text can say the same words; only the script is the id. A page with no build (a golden, a handout)
    /// has no key. Called by the Explainer at the moment it gives the file to the web view.
    ///
    /// @param page - The page file's text.
    /// @returns The id in that script, or nil when the script names none or names one that is not an id.
    ///
    /// @example
    /// ```swift
    /// TimingRule.buildId(inPage: "<script id=\"dw-data\">{\"buildId\":\"abcdef01\"}</script>") // "abcdef01"
    /// TimingRule.buildId(inPage: "{\"buildId\":\"abcdef01\"}")                                 // nil: not in the script
    /// ```
    static func buildId(inPage page: String) -> String? {
        guard let open = page.range(of: "<script id=\"dw-data\"") else { return nil }
        let afterOpen = page[open.upperBound...]
        guard let close = afterOpen.range(of: "</script>") else { return nil }
        let script = afterOpen[..<close.lowerBound]
        guard let range = script.range(of: "\"buildId\":\"") else { return nil }
        let rest = script[range.upperBound...]
        guard let end = rest.firstIndex(of: "\"") else { return nil }
        return pageMarkName(String(rest[..<end]))
    }

    /// The events `dw` writes into `dw.tsv` for the stage split, beside the HUD's own events.
    ///
    /// `timing_mark` and `timing_lines` in scripts/dw hold the same three words. `hud.page` is the hand-over
    /// (`timing/pages/<build>.in`); `dw.in` and `dw.out` bracket one command.
    static let stageEvents = ["dw.in", "dw.out", "hud.page"]

    /// Whether the Note that arrived is on screen now: the moment "次へ → the next Note" ends.
    ///
    /// A Note is ordered in once its page said how high it is; a panel that is concealed (the user hid the HUD, or
    /// `dw click-xy` clicks under it) is ordered in and still invisible. Before all hold the user sees nothing of
    /// the Note. Called by the Note panel each time it orders itself in or out.
    ///
    /// @param awaiting - The id of the Note that arrived and was not on screen yet, if any.
    /// @param open - The id of the Note that is open.
    /// @param height - The open Note's measured height in points (0 until its page reported it).
    /// @param isOrderedIn - Whether the panel is ordered in.
    /// @param alpha - The panel's alpha (0 while it is concealed).
    /// @returns True when the awaited Note is the open one, measured, ordered in and drawn.
    ///
    /// @example
    /// ```swift
    /// TimingRule.isNoteOnScreen(awaiting: "n1", open: "n1", height: 120, isOrderedIn: true, alpha: 1) // true
    /// TimingRule.isNoteOnScreen(awaiting: "n1", open: "n1", height: 120, isOrderedIn: true, alpha: 0) // false: hidden
    /// ```
    static func isNoteOnScreen(awaiting: String?, open: String?, height: CGFloat, isOrderedIn: Bool, alpha: CGFloat) -> Bool {
        guard let awaiting, awaiting == open else { return false }
        return height > 0 && isOrderedIn && alpha > 0
    }
}

/// Changes the Explainer can make when its refresh tick picks up a visibility request.
enum ExplainerVisibilityRule: String {
    case hide, show, back

    /// Apply a manual command immediately. A delayed hide from debug_show belongs to one Pause only.
    ///
    /// @param shown - The reader's selection, which can differ from index.json.current.
    /// @param page - Reads that page only if a conditional request names its number.
    /// @returns The action to take, or nil for an invalid request or a Pause no longer selected.
    static func action(for request: String, shown: Int, page: () -> String?) -> Self? {
        let text = request.trimmingCharacters(in: .whitespacesAndNewlines)
        if let manual = Self(rawValue: text) { return manual }
        // A correction can replace the file without changing the number.
        let parts = text.split(separator: " ")
        guard parts.count == 3, parts[0] == "hide-pause", shown > 0, parts[1] == String(shown),
              let build = TimingRule.pageMarkName(String(parts[2])),
              let html = page(), TimingRule.buildId(inPage: html) == build else { return nil }
        return .hide
    }
}

// MARK: - Menu Bar Status Item

/// Compact presentation for the menu bar `NSStatusItem` and its pull-down menu.
///
/// Why it exists: the menu bar extra summarizes whose turn the Mac is as a single monochrome SF Symbol
/// and populates its standard NSMenu (never a popover) without duplicating activity-label logic.
/// Produced by {@link MenuBarStateRule.presentation}; read by `MenuBarItemController`.
struct MenuBarStatePresentation: Equatable {
    /// SF Symbol name for the status bar button (rendered as a template image).
    let symbol: String
    /// VoiceOver accessibility description for the status bar button.
    let accessibilityDescription: String
    /// Disabled status line at the top of the menu.
    let statusTitle: String
    /// Title of the stop / clear-stop menu item.
    let stopTitle: String
    /// Whether the stop / clear-stop item is enabled.
    let stopEnabled: Bool
}

/// Pure mapping from session activity to menu bar `NSStatusItem` presentation.
///
/// Why it exists: keeps compact state icons, VoiceOver descriptions, and menu item titles testable
/// without instantiating `NSStatusBar`. Called by `MenuBarItemController.update`.
enum MenuBarStateRule {
    /// Build the menu bar symbol and menu titles for the current HUD state.
    ///
    /// @param activity - Current session activity from {@link ActivityRule}.
    /// @param stopped - True when `bridge/stop` is `"on"`.
    /// @param hudHidden - True while the user hid HUD surfaces with their shortcut.
    /// @param agentLabel - Active harness name (e.g. `"Claude"` or `"Antigravity"`).
    /// @returns The SF Symbol, VoiceOver label, status line, and stop item configuration.
    static func presentation(activity: Activity, stopped: Bool, hudHidden: Bool,
                             agentLabel: String = AgentIdentity.defaultLabel) -> MenuBarStatePresentation {
        let effective: Activity = stopped ? .stopped : activity
        let symbol: String
        let baseStatus: String
        switch effective {
        case .stopped:
            symbol = "stop.circle.fill"
            baseStatus = "状態：停止中"
        case .performing:
            symbol = "cursorarrow.motionlines"
            baseStatus = "状態：\(agentLabel) が Mac を操作中"
        case .preparing:
            symbol = "ellipsis.circle"
            baseStatus = "状態：\(agentLabel) が次の操作を準備中"
        case .skill:
            symbol = "hammer.fill"
            baseStatus = "状態：スキル更新中"
        case .thinking:
            symbol = "brain"
            baseStatus = "状態：考え中"
        case .other:
            symbol = "gearshape.fill"
            baseStatus = "状態：その他作業中"
        case .waiting:
            symbol = "pause.circle.fill"
            baseStatus = "状態：待機中"
        }
        let statusTitle = hudHidden ? "\(baseStatus)（HUD 非表示）" : baseStatus
        let stopTitle = stopped ? "停止を解除" : "エージェントを停止"
        return MenuBarStatePresentation(
            symbol: symbol,
            accessibilityDescription: statusTitle,
            statusTitle: statusTitle,
            stopTitle: stopTitle,
            stopEnabled: true
        )
    }
}

// MARK: - Global Shortcuts & Standard Conflict Check

/// Outcome of checking whether a recorded shortcut can be assigned to a HUD action.
enum ShortcutValidation: Equatable {
    case ok
    case rejected(String)
}

/// Pure rules for HUD global shortcuts and macOS HIG standard shortcut conflict checks.
///
/// Why it exists: global Carbon hot keys steal chords from every app and from macOS itself.
/// `Control-Option-Command-Period` collided with the HIG standard "Increase screen contrast" shortcut,
/// so stop moved to `Control-Option-Command-S` and summon-Mirror defaults to `Control-Option-Command-M`.
/// Read by `Shortcut`, `ShortcutRecorder`, and `HUD`.
enum ShortcutConflictRule {
    // Carbon modifier masks (match <Carbon/HIToolbox/Events.h>)
    static let cmdFlag = 256       // cmdKey
    static let shiftFlag = 512     // shiftKey
    static let optionFlag = 2048   // optionKey
    static let controlFlag = 4096  // controlKey
    static let commandModifierMask = cmdFlag | controlFlag | optionFlag
    static let controlOptionCommand = controlFlag | optionFlag | cmdFlag

    // Virtual key codes (match <Carbon/HIToolbox/Events.h>)
    static let keyA = 0
    static let keyS = 1
    static let keyF = 3
    static let keyH = 4
    static let keyZ = 6
    static let keyX = 7
    static let keyC = 8
    static let keyV = 9
    static let keyQ = 12
    static let keyW = 13
    static let key3 = 20
    static let key4 = 21
    static let key5 = 23
    static let keyEqual = 24
    static let keyMinus = 27
    static let key8 = 28
    static let keyO = 31
    static let keyP = 35
    static let keyComma = 43
    static let keyN = 45
    static let keyM = 46
    static let keyPeriod = 47
    static let keyTab = 48
    static let keySpace = 49
    static let keyEscape = 53

    /// Stop shortcut: `⌃⌥⌘S` (moved off `⌃⌥⌘.`, which conflicts with HIG Increase screen contrast).
    static let stopKeyCode = keyS
    static let stopModifiers = controlOptionCommand
    static let stopDisplay = "⌃⌥⌘S"

    /// Default shortcut that summons the Mirror on the active Space with the message box focused: `⌃⌥⌘M`.
    static let summonMirrorKeyCode = keyM
    static let summonMirrorModifiers = controlOptionCommand
    static let summonMirrorDisplay = "⌃⌥⌘M"

    /// Copy shortcut used temporarily while a reading surface selection owns Command-C.
    static let copyKeyCode = keyC
    static let copyModifiers = cmdFlag

    /// Lookup key for matching a virtual key code and Carbon modifier bitmask.
    private struct KeyChord: Hashable {
        let keyCode: Int
        let modifiers: Int
    }

    /// Standard macOS HIG system, accessibility, and app-level shortcuts that a global HUD shortcut must not steal.
    private static let standardShortcuts: [KeyChord: String] = [
        // Accessibility Display (HIG: Keyboards / Accessibility)
        KeyChord(keyCode: keyPeriod, modifiers: controlOptionCommand): "画面のコントラストを上げる（macOS 標準）",
        KeyChord(keyCode: keyComma, modifiers: controlOptionCommand): "画面のコントラストを下げる（macOS 標準）",
        KeyChord(keyCode: key8, modifiers: controlOptionCommand): "カラー反転（macOS 標準）",
        KeyChord(keyCode: key8, modifiers: optionFlag | cmdFlag): "ズームの切り替え（macOS 標準）",
        KeyChord(keyCode: keyEqual, modifiers: optionFlag | cmdFlag): "ズームイン（macOS 標準）",
        KeyChord(keyCode: keyMinus, modifiers: optionFlag | cmdFlag): "ズームアウト（macOS 標準）",
        // System-wide macOS shortcuts
        KeyChord(keyCode: keySpace, modifiers: cmdFlag): "Spotlight（macOS 標準）",
        KeyChord(keyCode: keyTab, modifiers: cmdFlag): "アプリ切り替え（macOS 標準）",
        KeyChord(keyCode: keyEscape, modifiers: optionFlag | cmdFlag): "強制終了（macOS 標準）",
        KeyChord(keyCode: keyQ, modifiers: controlFlag | cmdFlag): "画面をロック（macOS 標準）",
        KeyChord(keyCode: keyF, modifiers: controlFlag | cmdFlag): "フルスクリーン（macOS 標準）",
        KeyChord(keyCode: key3, modifiers: shiftFlag | cmdFlag): "スクリーンショット（macOS 標準）",
        KeyChord(keyCode: key4, modifiers: shiftFlag | cmdFlag): "スクリーンショット（macOS 標準）",
        KeyChord(keyCode: key5, modifiers: shiftFlag | cmdFlag): "スクリーンショット（macOS 標準）",
        // Standard App / File / Edit / Window shortcuts
        KeyChord(keyCode: keyQ, modifiers: cmdFlag): "アプリを終了（macOS 標準）",
        KeyChord(keyCode: keyH, modifiers: cmdFlag): "アプリを隠す（macOS 標準）",
        KeyChord(keyCode: keyH, modifiers: optionFlag | cmdFlag): "ほかを隠す（macOS 標準）",
        KeyChord(keyCode: keyM, modifiers: cmdFlag): "しまう（macOS 標準）",
        KeyChord(keyCode: keyW, modifiers: cmdFlag): "ウィンドウを閉じる（macOS 標準）",
        KeyChord(keyCode: keyComma, modifiers: cmdFlag): "設定（macOS 標準）",
        KeyChord(keyCode: keyN, modifiers: cmdFlag): "新規（macOS 標準）",
        KeyChord(keyCode: keyO, modifiers: cmdFlag): "開く（macOS 標準）",
        KeyChord(keyCode: keyS, modifiers: cmdFlag): "保存（macOS 標準）",
        KeyChord(keyCode: keyS, modifiers: shiftFlag | cmdFlag): "別名で保存（macOS 標準）",
        KeyChord(keyCode: keyP, modifiers: cmdFlag): "プリント（macOS 標準）",
        KeyChord(keyCode: keyZ, modifiers: cmdFlag): "取り消す（macOS 標準）",
        KeyChord(keyCode: keyZ, modifiers: shiftFlag | cmdFlag): "やり直す（macOS 標準）",
        KeyChord(keyCode: keyX, modifiers: cmdFlag): "カット（macOS 標準）",
        KeyChord(keyCode: keyV, modifiers: cmdFlag): "ペースト（macOS 標準）",
        KeyChord(keyCode: keyA, modifiers: cmdFlag): "すべてを選択（macOS 標準）",
        KeyChord(keyCode: keyF, modifiers: cmdFlag): "検索（macOS 標準）",
    ]

    /// Name of the macOS standard shortcut that uses this chord, or nil when free.
    ///
    /// @param keyCode - Carbon virtual key code.
    /// @param modifiers - Carbon modifier bitmask (`cmdFlag`, `shiftFlag`, `optionFlag`, `controlFlag`).
    /// @returns Human-readable conflict description, or nil if not a standard macOS shortcut.
    static func standardConflict(keyCode: Int, modifiers: Int) -> String? {
        standardShortcuts[KeyChord(keyCode: keyCode, modifiers: modifiers)]
    }

    /// Validate a candidate shortcut against command-modifier rules, fixed HUD shortcuts,
    /// other user-configured HUD shortcuts, and macOS HIG standard shortcuts.
    ///
    /// @param keyCode - Virtual key code (or `999` for modifier-only chords).
    /// @param modifiers - Carbon modifier bitmask, or `ModifierKeys` bits when `isModifiersOnly` is true.
    /// @param isModifiersOnly - True for modifier-only chords (left/right side bits).
    /// @param assigned - Other HUD shortcuts currently bound to other settings.
    /// @returns `.ok` when acceptable, or `.rejected(reason)` for the recorder's inline hint.
    static func validate(keyCode: Int, modifiers: Int, isModifiersOnly: Bool,
                         assigned: [(label: String, keyCode: Int, modifiers: Int, isModifiersOnly: Bool)] = []) -> ShortcutValidation {
        if !isModifiersOnly {
            if modifiers & commandModifierMask == 0 {
                return .rejected("修飾キーが必要")
            }
            if keyCode == stopKeyCode && modifiers == stopModifiers {
                return .rejected("停止で使用中")
            }
            if keyCode == copyKeyCode && modifiers == copyModifiers {
                return .rejected("コピーで使用中")
            }
            if standardConflict(keyCode: keyCode, modifiers: modifiers) != nil {
                return .rejected("macOS 標準と競合")
            }
        }
        // Reject collisions with another HUD setting (e.g. toggle HUD vs summon Mirror)
        if let hit = assigned.first(where: { $0.isModifiersOnly == isModifiersOnly && $0.keyCode == keyCode && $0.modifiers == modifiers }) {
            return .rejected("\(hit.label)で使用中")
        }
        return .ok
    }
}

/// What the shortcut recorder holds of the modifier keys while it records (`ShortcutRecorder`).
struct ModifierCapture: Equatable {
    /// Every modifier key held since all of them were last up (`ModifierKeys` bits): the shortcut, if
    /// they are let go without a key.
    var chord = 0
    /// True after a key was pressed until every modifier is up again: those modifiers belonged to that
    /// key press and are no shortcut of their own.
    var spent = false
}

/// How the shortcut recorder takes a shortcut of modifier keys alone.
///
/// Why it exists: the recorder took modifier keys alone only when two or more had been held, so Right
/// Option by itself could not be recorded as the shortcut that hides the HUD: it showed `右⌥…` and went
/// back to waiting. One modifier key let go by itself is a shortcut too. Read by
/// `ShortcutRecorder.flagsChanged`, which validates the chord ({@link ShortcutConflictRule.validate}).
enum ShortcutCaptureRule {
    /// Follow one change of the modifier keys while the recorder records.
    ///
    /// @param held - The modifier keys down now (`ModifierKeys` bits); 0 once all are up.
    /// @param capture - What the recorder held before the change.
    /// @returns What it holds after the change, and the keys of the shortcut when every modifier was let
    ///   go with no key pressed meanwhile (one key or several), nil otherwise.
    static func flagsChanged(held: Int, capture: ModifierCapture) -> (capture: ModifierCapture, chord: Int?) {
        // Keys still down: each one joins the chord, unless a key press spent this hold
        if held != 0 {
            var next = capture
            if !capture.spent { next.chord |= held }
            return (next, nil)
        }
        // Every modifier is up again: the keys that were held are a shortcut, also a single one (right Option by itself)
        let chord = capture.spent ? 0 : capture.chord
        return (ModifierCapture(), chord.nonzeroBitCount >= 1 ? chord : nil)
    }
}

// MARK: - The Prompt Card's ask.json Taken at a Press

/// A card a press took from `ask.json`, held under a name only the HUD uses until it is removed or put back.
struct HeldCard: Equatable {
    /// Where the card is held.
    let path: String
    /// The id it holds; nil when the file is no JSON object with a string id (empty, or cut short).
    let id: String?
}

/// How a press hands `ask.json` over between `dw` and the HUD, without a lock they share.
///
/// Why it exists: a press read the id in `ask.json` and removed the file in two steps, so a card `dw`
/// wrote between them was lost (issue 71, point 6). A rename takes the file whole: what the HUD holds is
/// the card that was there at that instant, and a card `dw` writes afterwards lands at `ask.json` beside
/// it. Called by `HUD.answerAsk` and by the HUD's look at Stop.
enum AskHandover {
    /// Take `ask.json` by rename.
    ///
    /// @param path - `ask.json`.
    /// @param held - The name the card is held under.
    /// @returns The held card, or nil when there was none to take.
    ///
    /// @example
    /// ```swift
    /// AskHandover.take(askPath, holdingAt: askHeldPath)?.id // "1765780800-4242"
    /// ```
    static func take(_ path: String, holdingAt held: String) -> HeldCard? {
        // One rename: dw's next card, written by its own rename, can only land beside what is held here
        guard rename(path, held) == 0 else { return nil }
        return HeldCard(path: held, id: id(at: held))
    }

    /// The id of the card in a file, without taking it.
    ///
    /// @param path - `ask.json`, or the name a card is held under.
    /// @returns The string `id`, or nil when the file is missing or is no JSON object with one.
    static func id(at path: String) -> String? {
        guard let data = FileManager.default.contents(atPath: path) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["id"] as? String
    }

    /// Put a held card back at `ask.json`, unless a card stands there now: that one is newer and wins.
    ///
    /// @param card - The card {@link take} held.
    /// @param path - `ask.json`.
    /// @returns True when the held card is back at `path`; false when a newer card was there, and the held one is gone.
    @discardableResult
    static func putBack(_ card: HeldCard, to path: String) -> Bool {
        // RENAME_EXCL: the rename fails instead of replacing a card dw wrote while this one was held
        if renamex_np(card.path, path, UInt32(RENAME_EXCL)) == 0 { return true }
        unlink(card.path)
        return false
    }
}

// MARK: - The Prompt Card's Row of Buttons

/// Where the buttons of a Prompt card go along their row.
///
/// Why it exists: a reading card carries two answers and two feedback buttons (読んでいます and Playground),
/// about 434 pt in one row, so most reading cards take two rows; there the feedback buttons stood right
/// beside the answers. On two rows they stand at the left edge of the text and the answers at the right,
/// at least {@link twoRowGap} apart, so a press meant for one does not land on the other (issue 74). One
/// row keeps today's order: the feedback buttons right before the answers. Called by `HUD.layoutAsk`.
enum PromptCardLayoutRule {
    /// Least space between the feedback buttons and the answers on a card of two rows.
    static let twoRowGap: Double = 20

    /// The width the row of buttons needs, from its first button to its last.
    ///
    /// @param feedbackWidth - The width of the feedback buttons together; 0 for a card without any.
    /// @param noWidth - The width of the second answer.
    /// @param okWidth - The width of the first answer.
    /// @param gap - The space between the two answers.
    /// @param twoRows - True when the buttons have a row of their own under the question.
    static func buttonRowWidth(feedbackWidth: Double, noWidth: Double, okWidth: Double, gap: Double, twoRows: Bool) -> Double {
        let answers = noWidth + gap + okWidth
        guard feedbackWidth > 0 else { return answers }
        return feedbackWidth + (twoRows ? twoRowGap : gap + 4) + answers
    }

    /// The left edges of the feedback buttons, the second answer and the first answer.
    ///
    /// @param cardWidth - The card's width.
    /// @param textX - Where the question's text starts.
    /// @param pad - The card's padding at its right edge.
    /// @returns The answers from the right edge; the feedback buttons right before them on one row, under the
    ///   text's left edge on two.
    ///
    /// @example
    /// ```swift
    /// PromptCardLayoutRule.buttonXs(cardWidth: 620, textX: 58, pad: 14, gap: 8, feedbackWidth: 222,
    ///                               noWidth: 96, okWidth: 84, twoRows: true) // (58, 418, 522)
    /// ```
    static func buttonXs(cardWidth: Double, textX: Double, pad: Double, gap: Double, feedbackWidth: Double,
                         noWidth: Double, okWidth: Double, twoRows: Bool) -> (feedback: Double, no: Double, ok: Double) {
        let ok = cardWidth - pad - okWidth
        let no = ok - gap - noWidth
        return (twoRows ? textX : no - gap - 4 - feedbackWidth, no, ok)
    }
}

// MARK: - System Notifications for Prompt Card

/// Pure rules for sending a system notification when a prompt card waits out of sight or unanswered,
/// and for where an answer goes and the message of an answer nobody waited for.
///
/// Why it exists: the standalone `StatusHUD` binary has no `.app` bundle, so calling
/// `UNUserNotificationCenter.current()` unconditionally throws an uncaught Objective-C exception.
/// Keeping trigger timing, once-per-question dedup, urgency, verb defaults, backend selection, the
/// answer's route and the late answer's message as plain functions guarantees safety and testability.
/// Read by `AskNotifier`, `HUD.updateAsk` and `HUD.answerAsk`.
enum AskNotificationRule {
    /// Default primary answer label: a verb for the outcome, never "OK" (HIG: Alerts).
    static let defaultOKLabel = "続ける"
    /// Default secondary answer label.
    static let defaultNoLabel = "キャンセル"
    /// Seconds the prompt card stays out of sight before notifying (avoids transient Space/layout flickers).
    static let outOfSightGrace: Double = 2.0
    /// Seconds an open question stays unanswered before notifying even while in sight.
    static let unansweredDelay: Double = 30.0

    /// Notification interruption level mapped from whether active work is blocked on the question.
    enum Urgency: Equatable {
        /// Standard notification that respects Focus modes.
        case active
        /// Time-sensitive notification when running walkthrough work is actively waiting for an answer.
        case timeSensitive
    }

    /// Which OS delivery path is safe for the current process packaging.
    enum DeliveryBackend: Equatable {
        /// Full `UNUserNotificationCenter` with action buttons (requires a real `.app` bundle).
        case userNotifications
        /// Safe non-crashing fallback via `/usr/bin/osascript` for standalone unsigned binaries.
        case osascriptFallback
    }

    /// Resolve an answer label from `ask.json`, falling back to a verb when missing or blank.
    static func resolvedLabel(_ raw: String?, fallback: String) -> String {
        let trimmed = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? fallback : trimmed
    }

    /// Choose notification urgency: time-sensitive only when a `dw ask`/`dw wait-user` waiter blocks on it.
    static func urgency(waiterAlive: Bool) -> Urgency {
        waiterAlive ? .timeSensitive : .active
    }

    /// True only when the current executable lives inside a `.app` bundle with a non-empty bundle ID.
    ///
    /// Calling `UNUserNotificationCenter.current()` when this returns false crashes macOS processes with
    /// an uncaught `NSInternalInconsistencyException` (`bundleProxyForCurrentProcess is nil`).
    static func canUseUserNotifications(bundleIdentifier: String?, bundlePathExtension: String) -> Bool {
        let id = (bundleIdentifier ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return !id.isEmpty && bundlePathExtension.lowercased() == "app"
    }

    /// Select the safe notification delivery backend for this process.
    static func backend(bundleIdentifier: String?, bundlePathExtension: String) -> DeliveryBackend {
        canUseUserNotifications(bundleIdentifier: bundleIdentifier, bundlePathExtension: bundlePathExtension)
            ? .userNotifications
            : .osascriptFallback
    }

    /// Decide whether to send a notification for the currently open question.
    ///
    /// Guarantees at most one notification per `askID`.
    ///
    /// @param askID - Id of the open question (empty means no open question).
    /// @param alreadyNotifiedID - Id of the question already notified, if any.
    /// @param settingOn - Value of the `ask.notify` setting.
    /// @param outOfSightFor - Seconds the card has continuously been out of sight (0 while in sight).
    /// @param unansweredFor - Seconds since the question arrived.
    /// @returns True when a notification should be delivered right now.
    static func shouldNotify(askID: String, alreadyNotifiedID: String?, settingOn: Bool,
                             outOfSightFor: Double, unansweredFor: Double) -> Bool {
        guard !askID.isEmpty, settingOn, alreadyNotifiedID != askID else { return false }
        return outOfSightFor >= outOfSightGrace || unansweredFor >= unansweredDelay
    }

    /// Build argv for `/usr/bin/osascript`, terminating options with `"--"` so a question starting
    /// with `"-"` (e.g. `"-e ..."` or `"- 確認"`) is always passed as `item 1 of argv`, never parsed as flags.
    static func osascriptArguments(script: String, question: String, title: String, subtitle: String) -> [String] {
        ["-e", script, "--", question, title, subtitle]
    }

    /// Whether a Prompt card is a reading card, from the raw value of `"read"` in its `ask.json`.
    ///
    /// Why it exists: `dw wait-user --wait` reads the flag with jq's `.read == true`, true only for a
    /// JSON boolean. `JSONSerialization` hands a JSON `1` over as an `NSNumber` that `as? Bool` also
    /// reads as true, so a cast alone could make the HUD call a card a reading card that `dw` does not
    /// (issue 65). Called by `HUD.updateAsk` each time it parses `ask.json`.
    ///
    /// @param raw - The value of the key `read` as `JSONSerialization` gives it; nil when the key is missing.
    /// @returns True only for a JSON boolean `true`: a number, a string, null and a missing key are false.
    ///
    /// @example
    /// ```swift
    /// let card = try JSONSerialization.jsonObject(with: Data(#"{"read":1}"#.utf8)) as! [String: Any]
    /// AskNotificationRule.isReadingCard(read: card["read"]) // false, as jq's .read == true says
    /// ```
    static func isReadingCard(read raw: Any?) -> Bool {
        // JSON true and 1 both cast to Bool; only CoreFoundation's type id tells a boolean from a number
        guard let number = raw as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return false }
        return number.boolValue
    }

    /// The chat message for an answer pressed while no `dw ask` / `dw wait-user` process waits for it.
    ///
    /// Why it exists: once the bounded wait has ended, the press reaches the agent only as this line
    /// in `bridge/inbox.jsonl`. The second answer of a reading card (`dw wait-user --read`) is a pause,
    /// as the CLI's `⏸` reply says while a `dw` process waits; without the same hint here the agent
    /// may ask why (issue 63). Called by `HUD.answerAsk` on every route but `.answer` ({@link answerRoute}).
    ///
    /// @param question - The question as the session is told about it: its icon as text, then the words.
    /// @param label - The words on the pressed answer.
    /// @param secondAnswer - True for the second answer (`--no`, 中断 on a reading card), false for the first.
    /// @param readingCard - True when the card's `ask.json` holds `"read": true` ({@link isReadingCard}).
    /// @param playgroundSince - The time of a Playground press on the card ({@link clock}), whose reminder this
    ///   answer carries as its last line (issue 74); nil when there is none.
    /// @returns The `text` of the inbox line.
    ///
    /// @example
    /// ```swift
    /// lateAnswerMessage(question: "🙋 解説 2 を読む", label: "中断", secondAnswer: true, readingCard: true)
    /// // "[HUD] 🙋 解説 2 を読む → 「中断」を押しました（読むのを中断：何も聞かずに、続きの合図を待つ）"
    /// ```
    static func lateAnswerMessage(question: String, label: String, secondAnswer: Bool, readingCard: Bool,
                                  playgroundSince: String? = nil) -> String {
        let pressed = "[HUD] \(question) → 「\(label)」を押しました"
        // Only a reading card's second answer is a pause; every other press keeps the plain message
        let answered = secondAnswer && readingCard ? pressed + "（読むのを中断：何も聞かずに、続きの合図を待つ）" : pressed
        // After a Playground press, the last line reminds the agent to check what the walkthrough set up
        return playgroundSince.map { answered + "\n" + playgroundReminder(since: $0) } ?? answered
    }

    /// The reading card's second feedback button, after 読んでいます: the user leaves the pages to try things in
    /// their own editor and local environment (issue 74). `dw wait-user --read` puts it on every reading card.
    static let playgroundLabel = "Playground"

    /// The Playground button's tooltip.
    static let playgroundToolTip = "自分のエディタで試してきます。Claude は何も触らずに待ちます。戻ったら「次へ」"

    /// The second line of a Playground press on a reading card: what the press means for the agent.
    static let playgroundPressLine = "利用者は、自分のエディタとローカル環境で試しに行きました。長い時間戻らないことがあります。このウォークスルーが用意した状態（ブランチ、ファイル、起動したサービス、止めたデバッガ、データ、ウィンドウ）は、戻ったときには変わっているか、無くなっている見込みです。何も聞かず、何も操作せずに待ち、続ける前に状態を確かめ直してください。"

    /// The message a feedback button sends to the agent.
    ///
    /// Why it exists: a Playground press says three things the label alone does not (the user tries things
    /// themselves, may be away long, and may change what the walkthrough set up), so that the agent acts on
    /// it without the manual in view, as the reply to 中断 does (issue 74). Called by `HUD.askExtraTapped`.
    ///
    /// @param question - The question as the session is told about it: its icon as text, then the words.
    /// @param label - The words on the pressed button.
    /// @param readingCard - True on a reading card ({@link isReadingCard}): only there is Playground the built-in button.
    /// @returns The `text` of the inbox line: one line, and a second for Playground on a reading card.
    ///
    /// @example
    /// ```swift
    /// AskNotificationRule.feedbackMessage(question: "🙋 ページ 4 を読んでください", label: "読んでいます", readingCard: true)
    /// // "[HUD] フィードバック「読んでいます」（確認「🙋 ページ 4 を読んでください」は開いたままです）"
    /// ```
    static func feedbackMessage(question: String, label: String, readingCard: Bool) -> String {
        let pressed = "[HUD] フィードバック「\(label)」（確認「\(question)」は開いたままです）"
        // A --button "Playground" an agent puts on another card stays a plain label
        guard readingCard, label == playgroundLabel else { return pressed }
        return pressed + "\n" + playgroundPressLine
    }

    /// The time of a Playground press on a card, from `ask-playground`.
    ///
    /// Why it exists: the HUD writes `<card id> <epoch>` at the first press, and the answer that follows on
    /// that card, by `dw` or as a late answer, or the first Prompt, carries a reminder with its time
    /// (issue 74). A mark of another card makes no reminder. Called by `HUD.updateAsk`, `HUD.answerAsk` and
    /// `HUD.submitPrompt`.
    ///
    /// @param contents - The text of `ask-playground`.
    /// @param cardID - The card asked about.
    /// @returns When the press was, or nil for a mark of another card or a line of any other shape.
    ///
    /// @example
    /// ```swift
    /// AskNotificationRule.playgroundMark(contents: "1765780800-4242 1765781100", cardID: "1765780800-4242") // 2025-12-15 06:45 UTC
    /// ```
    static func playgroundMark(contents: String, cardID: String) -> Date? {
        let parts = contents.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ")
        guard parts.count == 2, String(parts[0]) == cardID, let epoch = Int(parts[1]), epoch > 0 else { return nil }
        return Date(timeIntervalSince1970: TimeInterval(epoch))
    }

    /// A time as `HH:MM`, the way the button and the reminder show the time of a press.
    ///
    /// @param date - The time.
    /// @param timeZone - The clock it is read on: the Mac's own, or a fixed one in a test.
    static func clock(_ date: Date, timeZone: TimeZone = .current) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }

    /// The Playground button after the press, until the card closes: `✓ Playground 14:05`.
    ///
    /// @param since - The time of the first press, as {@link clock} writes it.
    static func playgroundPressedTitle(since: String) -> String { "✓ \(playgroundLabel) \(since)" }

    /// The last line of what reaches the agent after a Playground press: the late answer on that card, or
    /// the first Prompt from the Mirror.
    ///
    /// @param since - The time of the press, as {@link clock} writes it.
    static func playgroundReminder(since: String) -> String {
        "↩ \(since) から Playground に行っていました。続ける前に、このウォークスルーが用意した状態（ブランチ、ファイル、起動したサービス、止めたデバッガ、データ、ウィンドウ）を確かめ直してください。"
    }

    /// A Prompt from the Mirror, with the Playground reminder after the user's words when a press is not
    /// yet followed by anything that carried it.
    ///
    /// Why it exists: the reader may come back by writing in the Mirror instead of pressing 次へ, and the
    /// agent must check the state before it answers (issue 74). Called by `HUD.submitPrompt`.
    ///
    /// @param text - The Prompt as typed.
    /// @param since - The time of the press, or nil when there is no reminder to carry.
    static func promptCarryingPlayground(_ text: String, since: String?) -> String {
        since.map { text + "\n" + playgroundReminder(since: $0) } ?? text
    }

    /// Where a press on a Prompt card goes, and whether the card's `ask.json` goes with it.
    enum AnswerRoute: Equatable {
        /// A `dw ask` / `dw wait-user` process waits for this card: `"<id> <answer>"` goes to
        /// `ask-answer.<id>`, and `ask.json` is removed.
        case answer
        /// No process waits: the late answer goes to `bridge/inbox.jsonl`, and `ask.json` is removed.
        case lateAnswer
        /// `dw` replaced `ask.json` with another card, or removed it, since the HUD last read it: the
        /// late answer goes to `bridge/inbox.jsonl`, and `ask.json` stays as it is.
        case lateAnswerToReplacedCard
    }

    /// The line the Walkthrough Record's journal gets for an answer that went to the inbox.
    ///
    /// Why it exists: the journal is read in order, and a repeat follows its questions and answers.
    /// A press on a card that is no longer the open one lands under the entry of the next question,
    /// so its line names the question it answers and says why it went as a message. Called by
    /// `HUD.answerAsk` on the routes `.lateAnswer` and `.lateAnswerToReplacedCard`.
    ///
    /// @param question - The question of the card pressed, as the session is told about it.
    /// @param label - The words on the pressed answer.
    /// @param route - `.lateAnswer` or `.lateAnswerToReplacedCard`.
    /// @param replacedByAnotherCard - True when `ask.json` is there (another card, or one `dw` is still writing), false when it is gone.
    /// @returns One journal line, indented as the answers `dw` writes.
    ///
    /// @example
    /// ```swift
    /// AskNotificationRule.lateAnswerJournalLine(question: "❓ 消しますか", label: "続ける", route: .lateAnswer, replacedByAnotherCard: false)
    /// // "  → 「続ける」（待ち受けが無かったので、メッセージで届けた）"
    /// ```
    static func lateAnswerJournalLine(question: String, label: String, route: AnswerRoute, replacedByAnotherCard: Bool) -> String {
        // The open card answered late: the last question entry above it in the journal is its own
        guard route == .lateAnswerToReplacedCard else { return "  → 「\(label)」（待ち受けが無かったので、メッセージで届けた）" }
        let why = replacedByAnotherCard ? "確認が差し替わっていた" : "確認が取り下げられていた"
        return "  → 「\(label)」（「\(question)」への答え。\(why)ので、メッセージで届けた）"
    }

    /// Whether a press is passed over because it follows a press on a card `dw` had replaced.
    ///
    /// Why it exists: after such a press the new card opens at once where the old one was, so the
    /// second click of a double click would land on its first answer, and the waiting `dw` would take
    /// a yes to a question the user never read. Called by `HUD.answerAsk` at the start of every press.
    ///
    /// @param now - The time of the press.
    /// @param afterPressOnReplacedCardAt - When a replaced card was last pressed; nil when the last press was on the open card.
    /// @param doubleClickInterval - The system's double-click time (`NSEvent.doubleClickInterval`), in seconds.
    /// @returns True while less than one double-click interval has passed since that press.
    ///
    /// @example
    /// ```swift
    /// AskNotificationRule.ignoresPress(at: t.addingTimeInterval(0.2), afterPressOnReplacedCardAt: t, doubleClickInterval: 0.5) // true
    /// ```
    static func ignoresPress(at now: Date, afterPressOnReplacedCardAt: Date?, doubleClickInterval: TimeInterval) -> Bool {
        // No press on a replaced card came before: every press counts
        guard let pressedAt = afterPressOnReplacedCardAt else { return false }
        return now.timeIntervalSince(pressedAt) < doubleClickInterval
    }

    /// Whether a press marks what the card was about as done (`HUD.celebrateClear`).
    ///
    /// Why it exists: the first answer of a hand-over card clears the page in front. A card `dw` has
    /// replaced was about the page before, which may no longer be the one in front, so its press
    /// clears nothing. Called by `HUD.answerAsk` once the route is known.
    ///
    /// @param firstAnswer - True for the first answer, false for the second.
    /// @param route - Where the press goes ({@link answerRoute}).
    /// @returns True for a first answer on any route but `.lateAnswerToReplacedCard`.
    ///
    /// @example
    /// ```swift
    /// AskNotificationRule.celebratesClear(firstAnswer: true, route: .lateAnswerToReplacedCard) // false
    /// ```
    static func celebratesClear(firstAnswer: Bool, route: AnswerRoute) -> Bool {
        firstAnswer && route != .lateAnswerToReplacedCard
    }

    /// The `dw` process `ask-waiter` names, and the card it waits for.
    ///
    /// Why it exists: two `dw` may wait at once, the second having written its card over the first's;
    /// a waiter counts only for its own card, so the HUD never hands one card's answer to the `dw` of
    /// another, nor takes the second's answer back when the first ends (issue 71). Called by
    /// `HUD.askWaiterAlive(for:)`.
    ///
    /// @param contents - The text of `ask-waiter`, as `cmd_ask` writes it: `<pid> <card id>`.
    /// @returns The pid and the card id, or nil for anything else (a pid alone, a pid that is no number).
    ///
    /// @example
    /// ```swift
    /// AskNotificationRule.waiter(contents: "4242 1765780800-4242") // (pid: 4242, cardID: "1765780800-4242")
    /// ```
    static func waiter(contents: String) -> (pid: Int32, cardID: String)? {
        let parts = contents.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ", maxSplits: 1)
        // A pid alone names no card: it waits for none the HUD could answer
        guard parts.count == 2, let pid = Int32(parts[0]), pid > 0 else { return nil }
        return (pid, String(parts[1]))
    }

    /// Identifies the press shown on the bar while an older answer may still be waiting for delivery.
    enum InputID: Equatable {
        case answer(String)
        case press(UInt64)

        /// Called by the HUD before a late answer replaces a pending or failed input on the bar.
        func belongsToAnswer(_ cardID: String) -> Bool { self == .answer(cardID) }
    }

    /// What the HUD does, at a refresh, about an answer it wrote to `ask-answer.<id>` for a waiting `dw`.
    enum AnswerFollowUp: Equatable {
        /// The file is gone: `dw` took it. Nothing more to do.
        case taken
        /// The file is there and its `dw` still waits: look again at the next refresh.
        case waiting
        /// No waiter remains. Claim the answer by rename and keep it until the inbox accepts its line.
        case takeBack
    }

    /// Decide what becomes of an answer the HUD wrote for a waiting `dw`.
    ///
    /// Why it exists: a `dw` that was killed, or that ended its wait because a message arrived, between
    /// the HUD's look at the waiter and its write, never takes the answer, and the press was lost (issue
    /// 71, point 1). The HUD looks again at every refresh until the file is gone. Called by
    /// `HUD.followAskAnswer`.
    ///
    /// @param answerFileExists - True while `ask-answer.<id>` is there.
    /// @param waiterAliveForCard - True while the pid in `ask-waiter` lives and names this card.
    /// @returns `.taken`, `.waiting` or `.takeBack`.
    ///
    /// @example
    /// ```swift
    /// AskNotificationRule.answerFollowUp(answerFileExists: true, waiterAliveForCard: false) // .takeBack
    /// ```
    static func answerFollowUp(answerFileExists: Bool, waiterAliveForCard: Bool) -> AnswerFollowUp {
        // dw removes ask-waiter before its last look for the answer, so a file still there with no waiter is left for good
        guard answerFileExists else { return .taken }
        return waiterAliveForCard ? .waiting : .takeBack
    }

    /// Decide where a press on a Prompt card goes.
    ///
    /// Why it exists: the HUD reads `ask.json` every 0.25 s, so `dw` may have put another card in its
    /// place by the time the user presses the card on screen. Writing the old id's answer then
    /// leaves the new card's waiter without an answer, and removing `ask.json` takes the new card away
    /// before the user saw it (issue 68). Called by `HUD.answerAsk` on every press.
    ///
    /// @param cardID - The id of the card pressed, as the HUD last read it.
    /// @param idInAskJSON - The id `ask.json` holds at the press; nil when the file is gone or holds no id.
    /// @param waiterAlive - True while the pid in `ask-waiter` lives and names the card pressed.
    /// @returns `.answer` only for the card `ask.json` still holds and a live waiter.
    ///
    /// @example
    /// ```swift
    /// AskNotificationRule.answerRoute(cardID: "1-1", idInAskJSON: "2-2", waiterAlive: true) // .lateAnswerToReplacedCard
    /// ```
    static func answerRoute(cardID: String, idInAskJSON: String?, waiterAlive: Bool) -> AnswerRoute {
        // Another card's ask.json, or none: a live waiter waits for that card, not for the one pressed
        guard idInAskJSON == cardID else { return .lateAnswerToReplacedCard }
        return waiterAlive ? .answer : .lateAnswer
    }
}

// MARK: - System Light / Dark Appearance & Surface Palettes

/// Pure rules for following the system's Light and Dark appearance across HUD surfaces and pages.
///
/// Why it exists: the HUD used to pin every window to `.darkAqua`. Dropping the pin requires each
/// surface to pick a balanced light or dark background, border, and accent while keeping the status
/// bar and TUI Mirror readable. Read by `Appearance.swift`, `SettingsCard.swift`, `AskPrompt.swift`,
/// `Mirror.swift`, `Explainer.swift`, `Note.swift`, and `Controls.swift`.
enum AppearanceRule {
    /// Device-independent sRGB colour value used by pure rules and unit tests.
    struct RGBAColor: Equatable {
        let red: Double
        let green: Double
        let blue: Double
        let alpha: Double

        /// Greyscale convenience constructor.
        static func white(_ level: Double, alpha: Double = 1.0) -> RGBAColor {
            RGBAColor(red: level, green: level, blue: level, alpha: alpha)
        }
    }

    /// Whether an `NSAppearance.Name` raw value represents a dark appearance.
    ///
    /// Defaults to dark when unknown so fallback rendering stays high-contrast.
    static func isDark(appearanceName: String?) -> Bool {
        guard let name = appearanceName, !name.isEmpty else { return true }
        return name.localizedCaseInsensitiveContains("dark")
    }

    /// `NSAppearance.Name` raw value matching the system light/dark mode and Increase contrast setting.
    static func resolvedAppearanceName(isDark: Bool, increaseContrast: Bool) -> String {
        switch (isDark, increaseContrast) {
        case (true, true): return "NSAppearanceNameAccessibilityHighContrastDarkAqua"
        case (true, false): return "NSAppearanceNameDarkAqua"
        case (false, true): return "NSAppearanceNameAccessibilityHighContrastAqua"
        case (false, false): return "NSAppearanceNameAqua"
        }
    }

    /// Mermaid theme name for explainer pages.
    ///
    /// Handouts always keep the dark theme because `handout.css` paints a dark `#121212` panel.
    static func mermaidTheme(isDark: Bool, isHandout: Bool) -> String {
        (!isHandout && !isDark) ? "default" : "dark"
    }

    /// Surface opacity obeying "Reduce transparency".
    static func surfaceAlpha(_ wanted: Double, reduceTransparency: Bool) -> Double {
        reduceTransparency ? 1.0 : wanted
    }

    /// Opaque background of the Explainer panel.
    static func explainerBackground(isDark: Bool) -> RGBAColor {
        isDark ? .white(0.07) : .white(0.98)
    }

    /// Opaque background of the Note popup.
    static func noteBackground(isDark: Bool) -> RGBAColor {
        isDark ? .white(0.09) : .white(0.98)
    }

    /// Background of the Settings card.
    static func settingsBackground(isDark: Bool, reduceTransparency: Bool) -> RGBAColor {
        let alpha = surfaceAlpha(0.97, reduceTransparency: reduceTransparency)
        return isDark ? .white(0.09, alpha: alpha) : .white(0.96, alpha: alpha)
    }

    /// Background of the Prompt card.
    static func askBackground(isDark: Bool, reduceTransparency: Bool) -> RGBAColor {
        let alpha = surfaceAlpha(0.96, reduceTransparency: reduceTransparency)
        return isDark ? .white(0.08, alpha: alpha) : .white(0.98, alpha: alpha)
    }

    /// Tint over the Mirror's material.
    ///
    /// When the Mirror renders `MirrorPage` (Claude Code's dark terminal TUI with white text), the
    /// tint stays dark so terminal output never turns white-on-white in Light Mode.
    static func mirrorTint(isDark: Bool, isPagedTUI: Bool, opacity: Double, reduceTransparency: Bool) -> RGBAColor {
        let alpha = surfaceAlpha(opacity, reduceTransparency: reduceTransparency)
        return (isDark || isPagedTUI) ? .white(0.07, alpha: alpha) : .white(0.96, alpha: alpha)
    }

    /// Accent colour of the Explainer panel, with higher contrast in Light Mode and under Increase contrast.
    static func explainAccent(isDark: Bool, increaseContrast: Bool) -> RGBAColor {
        switch (isDark, increaseContrast) {
        case (true, true): return RGBAColor(red: 0.53, green: 0.92, blue: 0.77, alpha: 1)
        case (true, false): return RGBAColor(red: 0.36, green: 0.80, blue: 0.62, alpha: 1)
        case (false, true): return RGBAColor(red: 0.05, green: 0.43, blue: 0.28, alpha: 1)
        case (false, false): return RGBAColor(red: 0.10, green: 0.56, blue: 0.39, alpha: 1)
        }
    }

    /// Heading colour for the Note popup (systemYellow is legible on dark surfaces; light needs deep amber).
    static func noteHeadingColor(isDark: Bool) -> RGBAColor {
        isDark
            ? RGBAColor(red: 1.0, green: 0.84, blue: 0.04, alpha: 1)
            : RGBAColor(red: 0.62, green: 0.42, blue: 0.0, alpha: 1)
    }
}

// MARK: - Optional Liquid Glass (macOS 26+)

/// Pure rules for opting the Status bar into `NSGlassEffectView` on macOS 26+.
///
/// Why it exists: Liquid Glass belongs only to the control layer (never content surfaces like the
/// Explainer, Note, or Mirror), is opt-in, and falls back to opaque standard material under
/// "Reduce transparency" or on macOS versions prior to 26. Read by `Appearance.swift` and `Bar.swift`.
enum LiquidGlassRule {
    /// Raw value of `NSGlassEffectViewStyleRegular` (`NSGlassEffectView.Style.regular`).
    static let regularStyleRawValue = 0

    /// True when the Status bar should mount `NSGlassEffectView` instead of `NSVisualEffectView`.
    ///
    /// @param settingOn - Value of `bar.liquidGlass`.
    /// @param macOS26OrLater - Runtime OS version check (`#available(macOS 26, *)`).
    /// @param reduceTransparency - System "Reduce transparency" display setting.
    /// @param glassClassAvailable - Whether `NSClassFromString("NSGlassEffectView")` resolved.
    static func usesGlass(settingOn: Bool, macOS26OrLater: Bool, reduceTransparency: Bool,
                          glassClassAvailable: Bool = true) -> Bool {
        settingOn && macOS26OrLater && !reduceTransparency && glassClassAvailable
    }

    /// Opacity of the dark dimming layer placed over Liquid Glass so white status text stays readable
    /// even over a bright window or wallpaper.
    ///
    /// @param barOpacity - Stored `bar.opacity` setting (0.2…1.0).
    /// @param stopped - True while stopped (red state needs stronger backing).
    /// @param increaseContrast - System "Increase contrast" display setting.
    static func dimmingAlpha(barOpacity: Double, stopped: Bool, increaseContrast: Bool) -> Double {
        let clamped = min(1.0, max(0.2, barOpacity))
        if stopped { return max(0.66, clamped) }
        // Under Increase contrast, strengthen dimming so white text meets high contrast over bright glass
        if increaseContrast { return max(0.72, clamped) }
        // Keep enough dark scrim for legible white text while letting glass refraction show through
        return max(0.32, min(0.75, clamped * 0.85))
    }

    /// Tint colour applied to `NSGlassEffectView.tintColor` for running vs stopped states.
    static func tintRGBA(stopped: Bool) -> AppearanceRule.RGBAColor {
        stopped
            ? AppearanceRule.RGBAColor(red: 0.70, green: 0.08, blue: 0.10, alpha: 0.55)
            : AppearanceRule.RGBAColor(red: 0.03, green: 0.04, blue: 0.08, alpha: 0.45)
    }

    /// Corner radius matching the Status bar's capsule rule (`min(height / 2, 22)`), falling back to
    /// `14` before the bar has a non-zero frame (e.g. during initial build before `placeStatusBar`).
    static func barCornerRadius(height: Double) -> Double {
        height > 0 ? min(height / 2, 22) : 14
    }
}

// MARK: - Parked Prompt Card Reveal Rules

/// Pure state transitions for a Prompt card parked at a screen edge.
///
/// Why it exists: a parked card used to show in full only while hovering its 44 pt strip; clicking the
/// strip or pressing the bar's hand button should also open it in full and keep it open until
/// dismissed, collapsed, dragged, or answered. Read by `HUD.askFrame`, `HUD.showAsk`, and `HUD.updateAsk`.
enum ParkedPromptRule {
    /// Action the bar's hand button takes for the current card state.
    enum HandButtonAction: Equatable {
        /// Bring a hidden, tucked, or other-Space card onto the active Space (pinning it open if parked).
        case show(summon: Bool, pinOpen: Bool)
        /// Open a parked card that is currently showing only its 44 pt strip on the active Space.
        case revealParked
        /// Collapse a parked card that was pinned open back to its screen-edge strip.
        case collapseParked
        /// Return a card summoned from another Space back to its stage Space.
        case returnToStage
        /// Hide an ordinary on-screen card until the user presses the hand button again.
        case putAway
    }

    /// True when the whole card (including its answer buttons) is shown on screen.
    static func isShownInFull(parked: Bool, hoverRevealed: Bool, pinnedOpen: Bool) -> Bool {
        !parked || hoverRevealed || pinnedOpen
    }

    /// Decide what clicking the bar's hand button does.
    ///
    /// @param visibleOnActiveSpace - Card window is visible on the user's current Space.
    /// @param tucked - Card is currently tucked behind the Explainer.
    /// @param parked - Card's saved position is parked partly off-screen.
    /// @param shownInFull - Whole card is currently expanded on screen ({@link isShownInFull}).
    /// @param summoned - Card was summoned away from its stage Space.
    /// @param stageElsewhere - The Explainer or Note the question belongs to is on another Space.
    static func handButtonAction(visibleOnActiveSpace: Bool, tucked: Bool, parked: Bool,
                                 shownInFull: Bool, summoned: Bool, stageElsewhere: Bool) -> HandButtonAction {
        let onStageHere = visibleOnActiveSpace && !tucked
        if !onStageHere {
            return .show(summon: stageElsewhere, pinOpen: parked)
        }
        if parked {
            return shownInFull ? (summoned && stageElsewhere ? .returnToStage : .collapseParked) : .revealParked
        }
        if summoned && stageElsewhere {
            return .returnToStage
        }
        return .putAway
    }

    /// Advance hover-reveal state for a parked card on each frame check.
    ///
    /// When `pinnedOpen` is true (opened via strip click or hand button), hover never collapses the card.
    static func nextHoverState(parked: Bool, pinnedOpen: Bool, hoverRevealed: Bool, revealArmed: Bool,
                               onStrip: Bool, onExpandedCard: Bool) -> (hoverRevealed: Bool, revealArmed: Bool) {
        guard parked else { return (false, revealArmed) }
        if pinnedOpen { return (true, true) }
        if hoverRevealed {
            return (onExpandedCard, revealArmed)
        }
        let nextArmed = revealArmed || !onStrip
        return (nextArmed && onStrip, nextArmed)
    }
}

// MARK: - Where the Prompt Card Shows

/// Where the Prompt card of an open question shows: with the Note or the page it asks about, and
/// whether the hand button on the bar is lit or carries a dot.
///
/// Why it exists: a question appeared on whichever desktop was active when `dw` asked or when the HUD
/// launched, apart from its page, and sat over the user's chat on one desktop while the page it asked
/// to read was open on another. The card now goes where its Note or page is and shows only there; on
/// other desktops the hand button carries a dot and calls it. Read by `HUD.askStage`, `HUD.updateAsk`
/// and `HUD.askInSight`.
enum AskStageRule {
    /// The surface a question is about.
    enum Stage: Equatable {
        /// The Note beside the code it explains.
        case note
        /// The Explainer's page.
        case page
    }

    /// What the card does on the desktop the user is looking at, at a refresh.
    enum Showing: Equatable {
        /// Put away with the hand button: on no desktop until the next press or the next question.
        case putAway
        /// Its Note or page is open on another desktop: the card waits there, and this desktop stays clear.
        case waitsWithStage
        /// On this desktop: with its Note or page here, standing alone, or called here with the hand button.
        case shown
    }

    /// The surface the open question belongs with.
    ///
    /// @param noteOpen - True while the Note panel is on screen (on any desktop).
    /// @param pageOpen - True while the Explainer is on screen (on any desktop).
    /// @returns The Note before the page; nil while neither is open: the question then stands alone and
    ///   appears where the user is looking.
    static func stage(noteOpen: Bool, pageOpen: Bool) -> Stage? {
        if noteOpen { return .note }
        if pageOpen { return .page }
        return nil
    }

    /// What the card does on the active desktop.
    ///
    /// @param putAway - True after the hand button put the card away.
    /// @param summoned - True after the hand button called the card to a desktop other than its stage's.
    /// @param stageOnAnotherSpace - True while its Note or page is open on a desktop the user is not looking at.
    /// @returns Put away before anything else; waiting with its stage unless called here; shown otherwise.
    static func showing(putAway: Bool, summoned: Bool, stageOnAnotherSpace: Bool) -> Showing {
        if putAway { return .putAway }
        if !summoned, stageOnAnotherSpace { return .waitsWithStage }
        return .shown
    }

    /// True while the card of the open question is before the user in full.
    ///
    /// @param questionOpen - True while a question is open (`ask.json` read).
    /// @param hudHidden - True while the user has hidden the whole HUD.
    /// @param cardVisible - True while the card's window is on screen (on any desktop).
    /// @param cardOnActiveSpace - True while that window is on the desktop the user is looking at.
    /// @param tucked - True while a click in the Explainer has sent the card behind it.
    /// @param shownInFull - False while a parked card shows its strip alone ({@link ParkedPromptRule.isShownInFull}).
    /// @returns True only when every one of those says the user can read and press the card.
    static func inSight(questionOpen: Bool, hudHidden: Bool, cardVisible: Bool, cardOnActiveSpace: Bool,
                        tucked: Bool, shownInFull: Bool) -> Bool {
        questionOpen && !hudHidden && cardVisible && cardOnActiveSpace && !tucked && shownInFull
    }

    /// The hand button's look, like the book and chat buttons beside it: lit while its card is before the
    /// user, a dot on the unlit button while the question waits out of sight.
    ///
    /// @param inSight - {@link AskStageRule.inSight}.
    /// @returns Whether the button is lit, and whether it carries the dot.
    static func handButton(inSight: Bool) -> (lit: Bool, dot: Bool) { (inSight, !inSight) }
}

// MARK: - The Status Bar's Change Effect

/// One animation the Status bar plays when its line changes.
enum BarChangeAnimation: Equatable {
    /// The new line and its symbol fade in over these seconds.
    case fade(seconds: Double)
    /// The bar's tint flashes the new mode's colour and comes back over these seconds.
    case flash(seconds: Double)
}

/// Which colour a flash of the Status bar uses.
enum BarFlashColor: Equatable {
    /// The mode's colour: red while stopped, orange otherwise.
    case mode
    /// A neutral colour, for a sentence that changed while the mode stayed.
    case sentence
}

/// What the Status bar plays when its line changes.
///
/// Why it exists: the bar is at the edge of the user's vision all day and its line changes many times a
/// minute. Every change fades in. The bar also flashes when the mode changes or the sentence changes,
/// and nothing flashes while "Reduce motion" is on or `bar.flash` is off. The age mark is not a change.
/// Read by `HUD.playChangeEffect`, which plays exactly what this returns.
enum BarChangeEffectRule {
    /// The animations of one change of the line, in the order `HUD.playChangeEffect` adds them (they start together).
    ///
    /// @param modeChanged - True when the mode changed (stopped, the user typing).
    /// @param sentenceChanged - True when the sentence on the label changed. The age mark is not part of it.
    /// @param flashSettingOn - The setting `bar.flash`.
    /// @param reduceMotion - The system's "Reduce motion".
    /// @returns A fade always (0.2 s, 0.15 s with Reduce motion). A flash of 0.3 s with it when the setting
    ///   is on, Reduce motion is off, and the mode or the sentence changed. The first line (both false) fades only.
    ///
    /// @example
    /// ```swift
    /// BarChangeEffectRule.animations(modeChanged: false, sentenceChanged: true, flashSettingOn: true, reduceMotion: false)
    /// // [.fade(seconds: 0.2), .flash(seconds: 0.3)]
    /// ```
    static func animations(modeChanged: Bool, sentenceChanged: Bool, flashSettingOn: Bool, reduceMotion: Bool) -> [BarChangeAnimation] {
        var animations: [BarChangeAnimation] = [.fade(seconds: reduceMotion ? 0.15 : 0.2)]
        // A flash moves the whole bar: a new sentence or a new mode, never the age mark, never with Reduce motion
        if (modeChanged || sentenceChanged), flashSettingOn, !reduceMotion { animations.append(.flash(seconds: 0.3)) }
        return animations
    }

    /// The flash's colour. A mode change wins when the sentence changed in the same look.
    ///
    /// @param modeChanged - True when the mode changed.
    /// @returns `.mode` when the mode changed, `.sentence` when only the sentence did.
    static func flashColor(modeChanged: Bool) -> BarFlashColor {
        modeChanged ? .mode : .sentence
    }
}

/// The sentence the Status bar shows, and the age mark beside a sentence from `status.txt`.
struct StatusLineChoice: Equatable {
    /// SF Symbol before the sentence. Nil for the agent's own narration, a card and a notice.
    var symbol: String?
    /// The words, without the age mark.
    var sentence: String
    /// `（N 分前）` beside a sentence from `status.txt` that is at least 120 s old. Nil otherwise.
    var mark: String?
}

/// Which sentence the Status bar shows, and when a sentence from `status.txt` carries an age mark.
///
/// Why it exists: the bar used to keep a sentence after the step that wrote it was over, and a card
/// wrote over `status.txt`, so the sentence came back wrong once the card was gone. `HUD.refresh`
/// hands over what it has read and shows what this returns. Nothing here stands in front of a Stop
/// line or a line for an input that was not delivered.
enum StatusLineRule {
    /// Seconds before a sentence from `status.txt` carries `（N 分前）`.
    static let ageAfterSeconds = 120.0

    /// The age mark for a file written at `written`, read at `now`.
    ///
    /// @param written - When `status.txt` was last written.
    /// @param now - When the bar is reading it.
    /// @returns Nil under 120 s and for a time in the future. Otherwise `（N 分前）` with N = whole minutes, at least 2.
    ///
    /// @example
    /// ```swift
    /// StatusLineRule.age(written: Date(timeIntervalSince1970: 0), now: Date(timeIntervalSince1970: 300)) // "（5 分前）"
    /// ```
    static func age(written: Date, now: Date) -> String? {
        let seconds = now.timeIntervalSince(written)
        // A clock behind the file, or a sentence newer than two minutes, carries no mark
        guard seconds >= ageAfterSeconds else { return nil }
        return "（\(Int(seconds / 60)) 分前）"
    }

    /// The line for one look.
    ///
    /// @param mode - `stopped`, `typing`, or anything else (the walkthrough is running).
    /// @param notDelivered - The line for an input that was not delivered, when there is one.
    /// @param pending - The line for an input on its way, when `pendingStatus` has one. Used only while running.
    /// @param layoutNotice - The layout's short notice, when it is showing.
    /// @param layoutSymbol - The warning symbol when frame restoration failed.
    /// @param noteNotice - A note's notice, when it is showing.
    /// @param cardLine - The open card's `line`, when the card has one.
    /// @param statusText - The text of `status.txt`, already trimmed. Empty stays empty.
    /// @param statusWritten - When `status.txt` was written. Nil when the file is missing.
    /// @param now - When the bar is reading.
    /// @param flowText - The section's flow (`flow.txt`), when the file holds one. It takes the place of a
    ///   sentence that is 120 s old or older, and it carries no mark: the flow is current for the whole section.
    /// @param typingSentence - The typing line.
    /// @param receipt - The line that says an answer was taken, while the card it belongs to was the last one.
    /// @param stopPending - Whether a Stop is still on its way to the agent: the stopped line then says so.
    /// @returns Delivery failures first, then Stop. A restore failure precedes typing and pending Answer progress.
    ///   Then come routine notices, the card, the receipt of an answer, then `status.txt` while it
    ///   is younger than 120 s, then the flow, then `status.txt` with its age mark.
    ///   The mark is set only for a non-empty sentence from `status.txt`.
    static func line(
        mode: String,
        notDelivered: (symbol: String, sentence: String)?,
        pending: (symbol: String?, sentence: String)?,
        layoutNotice: String?,
        layoutSymbol: String? = nil,
        noteNotice: String?,
        cardLine: String?,
        statusText: String,
        statusWritten: Date?,
        now: Date,
        flowText: String?,
        typingSentence: String,
        receipt: String? = nil,
        stopPending: Bool = false
    ) -> StatusLineChoice {
        // A failed delivery stays visible even while another Answer is arriving.
        if let notDelivered {
            return StatusLineChoice(symbol: notDelivered.symbol, sentence: notDelivered.sentence, mark: nil)
        }
        switch mode {
        case "stopped":
            return StatusLineChoice(symbol: "stop.circle.fill",
                                    sentence: stopPending ? NavigationRule.stopping : NavigationRule.stopped, mark: nil)
        case "typing":
            if let layoutNotice { return StatusLineChoice(symbol: layoutSymbol, sentence: layoutNotice, mark: nil) }
            if let noteNotice { return StatusLineChoice(symbol: nil, sentence: noteNotice, mark: nil) }
            return StatusLineChoice(symbol: "keyboard", sentence: typingSentence, mark: nil)
        default:
            // A restore warning has only four seconds. The Answer buttons remain available throughout.
            if let layoutNotice, let layoutSymbol {
                return StatusLineChoice(symbol: layoutSymbol, sentence: layoutNotice, mark: nil)
            }
            if let pending { return StatusLineChoice(symbol: pending.symbol, sentence: pending.sentence, mark: nil) }
            if let layoutNotice { return StatusLineChoice(symbol: layoutSymbol, sentence: layoutNotice, mark: nil) }
            if let noteNotice { return StatusLineChoice(symbol: nil, sentence: noteNotice, mark: nil) }
            if let cardLine { return StatusLineChoice(symbol: nil, sentence: cardLine, mark: nil) }
            if let receipt { return StatusLineChoice(symbol: nil, sentence: receipt, mark: nil) }
            // A sentence under two minutes is what was just said. After that the section's flow, when there is
            // one, is the current line and is not called old. With no flow the sentence stays and carries the mark
            let seconds = statusWritten.map { now.timeIntervalSince($0) }
            let young = seconds.map { $0 < ageAfterSeconds } ?? true
            if !statusText.isEmpty && young {
                return StatusLineChoice(symbol: nil, sentence: statusText, mark: nil)
            }
            if let flowText, !flowText.isEmpty {
                return StatusLineChoice(symbol: nil, sentence: flowText, mark: nil)
            }
            let mark = statusText.isEmpty ? nil : statusWritten.flatMap { age(written: $0, now: now) }
            return StatusLineChoice(symbol: nil, sentence: statusText, mark: mark)
        }
    }
}
