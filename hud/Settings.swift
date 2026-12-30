// Settings model of the HUD: one registry of options that the settings UI is generated from.
import AppKit

/// One user-adjustable option of the HUD.
///
/// Why it exists: the settings UI is generated from these
/// descriptions, so a new option is one entry in {@link SettingsStore.registry} instead of UI code.
/// Read by the settings card and by the shared row views in Controls.swift.
struct Setting {
    enum Kind {
        /// On/off, stored as 1 or 0.
        case toggle
        /// A continuous value snapped to `step`, shown as a percentage, or with the setting's `unit` when it has one.
        case slider(min: Double, max: Double, step: Double)
        /// A one-shot command; `button` is the verb on its control.
        case action(button: String, destructive: Bool)
        /// A keyboard shortcut the user records, stored as one number ({@link Shortcut.packed}; 0 is none).
        case shortcut
        /// One of named options, stored as its index. The row's pull-down button names the option in
        /// effect ({@link SettingsStore.current}); choosing one, the one in effect too, stores its
        /// index and runs the setting's action. The setting's `offTitle` adds an item that turns the
        /// option in effect off.
        case choice(options: [String])
    }
    let id: String
    /// Id of the {@link SettingSection} it is listed under.
    let section: String
    let title: String
    /// SF Symbol name used wherever the option is shown with an icon.
    let symbol: String
    let kind: Kind
    var defaultValue: Double = 0
    /// Short label for tiles and other tight spots (falls back to `title`).
    var short: String? = nil
    /// True when the bar or the mirror header already carries a dedicated control for it.
    var hasDirectControl = false
    /// Unit written after a slider's value, e.g. "pt" (nil: the value is shown as a percentage; empty: the number alone).
    var unit: String? = nil
    /// Id of the switch this setting belongs to: while that is off, the setting's slider cannot be moved.
    var requires: String? = nil
    /// Title of a `.choice` setting's last item, under a separator: it turns the option in effect off.
    /// Enabled while an option is in effect or a previous attempt failed ({@link SettingsStore.retryOff}).
    /// Choosing it runs `<id>.off` without storing a new choice.
    var offTitle: String? = nil
    /// False for a value the HUD keeps here that has no row of its own: the user changes it on the surface it belongs to.
    var isListed = true
}

/// A group of settings with a heading.
struct SettingSection {
    let id: String
    let title: String
    let symbol: String
}

/// Values of every setting, persisted as one JSON file in the state folder.
///
/// Why it exists: options used to be scattered flag files, each with its own read/write code.
/// Created once at launch; the HUD applies values when {@link SettingsStore.changed} fires, and
/// controls call `set`, `toggle` and `perform`.
final class SettingsStore {
    /// Posted after a value changed; `userInfo["id"]` is the setting id.
    static let changed = Notification.Name("dw.settings.changed")

    static let sections: [SettingSection] = [
        // First: where every surface goes. `Layout` is the owner's word, shown as written
        SettingSection(id: "layout", title: "Layout", symbol: "rectangle.3.group"),
        SettingSection(id: "explain", title: "説明", symbol: "book"),
        SettingSection(id: "reading", title: "Reading mark と効果音", symbol: "checkmark.circle"),
        SettingSection(id: "mirror", title: "Mirror", symbol: "bubble.left.and.text.bubble.right"),
        SettingSection(id: "bar", title: "Status bar", symbol: "rectangle.bottomthird.inset.filled"),
        SettingSection(id: "ask", title: "Dialog", symbol: "questionmark.bubble"),
        SettingSection(id: "general", title: "全般", symbol: "gearshape"),
    ]

    /// Every option, in display order. Adding a line here adds it to the settings card.
    static let registry: [Setting] = [
        // Its menu applies a layout, the one in effect too, and its last item turns the layout off (issue 75)
        Setting(id: "layout.name", section: "layout", title: "Layout", symbol: "rectangle.topthird.inset.filled",
                kind: .choice(options: LayoutRule.names), defaultValue: 0, short: "Layout", offTitle: "解除（前の配置に戻す）"),
        // The three surfaces that explain (issues 354 and 380). `dw` reads them before it shows anything
        // (`SURFACES` in packages/dw/src/session/surfaces.ts holds the same ids and defaults)
        Setting(id: "explain.on", section: "explain", title: "Explainer", symbol: "book",
                kind: .toggle, defaultValue: 1, short: "Explainer"),
        // Off as installed: the words beside each thing are enough, and text to read tires the user
        Setting(id: "note.on", section: "explain", title: "Note", symbol: "note.text",
                kind: .toggle, defaultValue: 0, short: "Note"),
        // The words of `dw annotate` alone: a Side answer is what the user asked for, and shows all the same
        Setting(id: "annotation.on", section: "explain", title: "Annotation", symbol: "text.bubble",
                kind: .toggle, defaultValue: 1, short: "Annotation"),
        // The switch above is on by the user's 出す to `dw ask --note`, and goes back with the walkthrough
        Setting(id: "note.granted", section: "explain", title: "Note はこの Walkthrough だけ", symbol: "note.text",
                kind: .toggle, defaultValue: 0, isListed: false),
        // Whether the panel is open: the Explainer button and its cross change it
        Setting(id: "explain.visible", section: "explain", title: "Explainer を表示", symbol: "book",
                kind: .toggle, defaultValue: 1, short: "Explainer を表示", hasDirectControl: true, isListed: false),
        Setting(id: "explain.floating", section: "explain", title: "常にほかのウィンドウの手前に表示", symbol: "pin",
                kind: .toggle, defaultValue: 0, short: "常に手前"),
        Setting(id: "explain.zoom", section: "explain", title: "文字サイズ", symbol: "textformat.size",
                kind: .slider(min: 0.6, max: 2.5, step: 0.1), defaultValue: 1, hasDirectControl: true),
        Setting(id: "explain.codePreview", section: "explain", title: "Code link の上で Code preview を表示",
                symbol: "chevron.left.forwardslash.chevron.right", kind: .toggle, defaultValue: 1, short: "Code preview"),
        // While a card or a Note explains something on the screen (issue 236)
        Setting(id: "explain.dimming", section: "explain", title: "説明中の Dimming", symbol: "circle.dashed.inset.filled",
                kind: .toggle, defaultValue: 1, short: "Dimming"),
        Setting(id: "explain.dimmingDepth", section: "explain", title: "Dimming の強さ", symbol: "circle.lefthalf.filled",
                kind: .slider(min: 0.2, max: 0.8, step: 0.05), defaultValue: 0.55, short: "Dimming の強さ", requires: "explain.dimming"),
        // Explainer pages, Notes and Captions (issue 324)
        Setting(id: WritingRule.setting, section: "explain", title: "文を1文字ずつ表示", symbol: "character.cursor.ibeam",
                kind: .toggle, defaultValue: 0, short: "1文字ずつ"),
        // The words beside what they are about (issue 319)
        Setting(id: "annotation.zoom", section: "explain", title: "Annotation の文字サイズ", symbol: "text.bubble",
                kind: .slider(min: 0.6, max: 2, step: 0.1), defaultValue: 1, short: "Annotation の文字"),
        Setting(id: "annotation.dark", section: "explain", title: "Annotation を黒地にする", symbol: "circle.fill",
                kind: .toggle, defaultValue: 0, short: "Annotation を黒地"),
        Setting(id: "explain.reset", section: "explain", title: "位置とサイズ", symbol: "arrow.counterclockwise",
                kind: .action(button: "リセット", destructive: false), short: "Explainer を初期位置へ"),
        Setting(id: "reading.marks", section: "reading", title: "Reading mark と Reading frame", symbol: "checkmark.circle",
                kind: .toggle, defaultValue: 1, short: "Reading mark"),
        Setting(id: "reading.dim", section: "reading", title: "これから読むところを薄くする", symbol: "circle.lefthalf.filled",
                kind: .toggle, defaultValue: 1, short: "先を薄く"),
        Setting(id: "feedback.effects", section: "reading", title: "達成の演出（Clear banner、Achievement）", symbol: "sparkles",
                kind: .toggle, defaultValue: 1, short: "達成の演出"),
        Setting(id: "feedback.sound", section: "reading", title: "効果音", symbol: "speaker.wave.2",
                kind: .toggle, defaultValue: 1, short: "効果音"),
        Setting(id: "feedback.volume", section: "reading", title: "効果音の音量", symbol: "speaker.wave.3",
                kind: .slider(min: 0, max: 1, step: 0.05), defaultValue: 0.7),
        Setting(id: "mirror.visible", section: "mirror", title: "Mirror を表示", symbol: "bubble.left.and.text.bubble.right",
                kind: .toggle, defaultValue: 1, short: "Mirror を表示", hasDirectControl: true),
        Setting(id: "mirror.fold", section: "mirror", title: "長いコマンドを折りたたむ", symbol: "list.bullet.indent",
                kind: .toggle, defaultValue: 1, short: "折りたたみ"),
        Setting(id: "mirror.zoom", section: "mirror", title: "文字サイズ", symbol: "textformat.size",
                kind: .slider(min: 0.6, max: 2.5, step: 0.1), defaultValue: 1, hasDirectControl: true),
        Setting(id: "mirror.opacity", section: "mirror", title: "背景の不透明度", symbol: "circle.lefthalf.filled",
                kind: .slider(min: 0.3, max: 1, step: 0.05), defaultValue: 0.95, short: "Mirror の不透明度"),
        Setting(id: "mirror.reset", section: "mirror", title: "位置とサイズ", symbol: "arrow.counterclockwise",
                kind: .action(button: "リセット", destructive: false), short: "Mirror を初期位置へ"),
        Setting(id: "bar.flash", section: "bar", title: "文字が切り替わったときの Flash", symbol: "sparkles",
                kind: .toggle, defaultValue: 1, short: "Flash"),
        // For a sentence alone: the coloured flash of Stop does not follow it (issue 247)
        Setting(id: "bar.flashStrength", section: "bar", title: "Flash の強さ", symbol: "bolt",
                kind: .slider(min: 1, max: BarChangeEffectRule.strongestFlash, step: 0.1), defaultValue: 1, unit: "倍", requires: "bar.flash"),
        Setting(id: "bar.opacity", section: "bar", title: "背景の不透明度", symbol: "circle.lefthalf.filled",
                kind: .slider(min: 0.2, max: 1, step: 0.05), defaultValue: 0.42, short: "Status bar の不透明度"),
        Setting(id: "bar.shimmer", section: "bar", title: "Acting label を動かす（光とドット）", symbol: "wand.and.stars",
                kind: .toggle, defaultValue: 1, short: "Acting label の動き"),
        Setting(id: "border.performing", section: "bar", title: "Demonstration 中に Screen border を表示", symbol: "rectangle.dashed",
                kind: .toggle, defaultValue: 1, short: "Screen border"),
        Setting(id: "border.width", section: "bar", title: "Screen border の太さ", symbol: "lineweight",
                kind: .slider(min: 0.5, max: BorderGlow.widestLine, step: 0.5), defaultValue: 2, short: "Screen border の太さ", unit: "pt", requires: "border.performing"),
        Setting(id: "border.glowStrength", section: "bar", title: "Screen border の光の強さ", symbol: "sun.max",
                kind: .slider(min: 1, max: BorderGlow.strongest, step: 0.5), defaultValue: 1, unit: "", requires: "border.performing"),
        Setting(id: "bar.menuBarItem", section: "bar", title: "Menu bar item を表示", symbol: "menubar.rectangle",
                kind: .toggle, defaultValue: 0, short: "Menu bar item"),
        Setting(id: "bar.liquidGlass", section: "bar", title: "Status bar に Liquid Glass を使う", symbol: "sparkles.rectangle.stack",
                kind: .toggle, defaultValue: 0, short: "Liquid Glass"),
        // On, a sentence clear of the notch leaves no gap for a window that hangs from the notch (issue 227)
        Setting(id: "bar.plainOutsideNotch", section: "bar", title: "ノッチの外では、ノッチに合わせず文を表示", symbol: "text.alignleft",
                kind: .toggle, defaultValue: 1, short: "ノッチの外はそのまま"),
        Setting(id: "bar.reset", section: "bar", title: "位置と幅", symbol: "arrow.counterclockwise",
                kind: .action(button: "リセット", destructive: false), short: "Status bar を初期位置へ"),
        Setting(id: "ask.sound", section: "ask", title: "Dialog が出たらサウンドを鳴らす", symbol: "speaker.wave.2",
                kind: .toggle, defaultValue: 1, short: "サウンド"),
        Setting(id: "ask.notify", section: "ask", title: "見えない Dialog を通知で届ける", symbol: "bell.badge",
                kind: .toggle, defaultValue: 1, short: "Dialog の通知"),
        // Off until the user wants it: Enter is then taken from the app in front while a card to read is open (issue 237)
        Setting(id: "ask.enterNext", section: "ask", title: "Enter キーで「次へ」を押す", symbol: "return",
                kind: .toggle, defaultValue: 0, short: "Enter で次へ"),
        Setting(id: "ask.reset", section: "ask", title: "位置（ドラッグで移動できます）", symbol: "arrow.counterclockwise",
                kind: .action(button: "リセット", destructive: false), short: "Dialog を初期位置へ"),
        Setting(id: "stop.hotkey", section: "general", title: "停止のショートカット \(ShortcutConflictRule.stopDisplay)", symbol: "keyboard",
                kind: .toggle, defaultValue: 1, short: "停止キー"),
        Setting(id: "keycast.show", section: "general", title: "Key display（エージェントが送ったキーを左下に大きく表示）", symbol: "command",
                kind: .toggle, defaultValue: 1, short: "Key display"),
        Setting(id: "hud.toggleKey", section: "general", title: "HUD の表示／非表示", symbol: "eye.slash",
                kind: .shortcut, defaultValue: Shortcut.toggleDefault.packed, short: "表示／非表示キー"),
        Setting(id: "mirror.summonKey", section: "general", title: "Mirror を呼び出して入力", symbol: "bubble.left.and.text.bubble.right",
                kind: .shortcut, defaultValue: Shortcut.summonMirrorDefault.packed, short: "Mirror 呼出キー"),
        // A field at the pointer: a copy of the conversation answers beside the work (issue 320)
        Setting(id: "side.askKey", section: "general", title: "Side question", symbol: "questionmark.bubble",
                kind: .shortcut, defaultValue: Shortcut.askDefault.packed, short: "Side question キー"),
        // On this Mac alone; the words go to the session as a Side question (issue 323)
        Setting(id: VoiceRule.setting, section: "general", title: "Spoken question", symbol: "microphone",
                kind: .choice(options: VoiceMode.allCases.map(\.title)), defaultValue: 0, short: "Spoken question"),
        // The owner's words for it, shown as written (issue 356)
        Setting(id: UITermRule.setting, section: "general", title: "show UI term on hover", symbol: "character.cursor.ibeam",
                kind: .toggle, defaultValue: 0, short: "UI term"),
        Setting(id: "hud.about", section: "general", title: "About window", symbol: "info.circle",
                kind: .action(button: "開く", destructive: false)),
        Setting(id: "hud.quit", section: "general", title: "HUD", symbol: "power",
                kind: .action(button: "終了", destructive: true), short: "HUDを終了"),
    ]

    static func setting(_ id: String) -> Setting? { registry.first { $0.id == id } }

    private let path: String
    private var values: [String: Double] = [:]
    /// True when `settings.json` existed at load time but did not parse as a JSON object: kept aside
    /// before the first save so the user's values are never silently overwritten with `{"layout.applied": 1}`.
    private(set) var unparseableOnLoad = false
    /// Handlers of `.action` settings, of `.slider` settings (run at every move of the slider, also one that stores
    /// nothing new) and of `.choice` settings (run when an option is chosen, and under `<id>.off` when the item of their
    /// `offTitle` is chosen), registered by the HUD at launch.
    var actions: [String: () -> Void] = [:]
    /// Which option of a `.choice` setting is in effect now, by setting id; nil when none is.
    ///
    /// Why it exists: the option in effect can change without the setting changing (the Status bar
    /// dragged out of Default Layout), and its row must say what is true, not what was chosen last.
    /// Registered by the HUD at launch; read by the row ({@link SettingRow.sync}). A `.choice` setting
    /// without one shows its stored value.
    var current: [String: () -> Int?] = [:]
    /// A failed off action can need a retry even when no option remains selected.
    var retryOff: [String: () -> Bool] = [:]

    /// - Parameter stateDir: Folder shared with `dw`; `settings.json` lives directly in it.
    init(stateDir: String) {
        path = "\(stateDir)/settings.json"
        if FileManager.default.fileExists(atPath: path) {
            loadExisting()
        } else {
            // First launch with this format: carry over what the flag files said
            migrateLegacyFlags(in: stateDir)
        }
    }

    /// Re-read `settings.json` from disk if it exists. Called under the first-launch lock so a second
    /// HUD starting concurrently sees the `layout.applied` written by the first HUD.
    func reload() {
        guard FileManager.default.fileExists(atPath: path) else { return }
        values = [:]
        unparseableOnLoad = false
        loadExisting()
    }

    /// Parse an existing `settings.json`, marking `unparseableOnLoad` instead of dropping its contents.
    private func loadExisting() {
        if let data = FileManager.default.contents(atPath: path),
           let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            for (key, value) in object {
                guard let number = value as? NSNumber else { continue }
                let raw = number.doubleValue
                guard raw.isFinite else { continue }
                values[key] = Self.clampLoaded(key, raw)
            }
        } else {
            unparseableOnLoad = true
        }
    }

    /// Clamp a loaded slider setting to its declared range so hand-edited out-of-range values
    /// (including huge numbers like 9.2e18) never leak into the UI or draw paths.
    private static func clampLoaded(_ id: String, _ raw: Double) -> Double {
        guard let setting = setting(id), case let .slider(min, max, _) = setting.kind else { return raw }
        return SettingsValueRule.clampSlider(raw, min: min, max: max, defaultValue: setting.defaultValue)
    }

    /// Current value, or the registry default when it was never changed.
    func value(_ id: String) -> Double { values[id] ?? (Self.setting(id)?.defaultValue ?? 0) }

    func isOn(_ id: String) -> Bool { value(id) >= 0.5 }

    /// Store a value (sliders are clamped and snapped to their step) and tell observers.
    func set(_ id: String, _ raw: Double) {
        guard raw.isFinite else { return }
        var next = raw
        if let setting = Self.setting(id), case let .slider(min, max, step) = setting.kind {
            next = Swift.min(max, Swift.max(min, (raw / step).rounded() * step))
        }
        next = (next * 1000).rounded() / 1000
        guard next.isFinite, abs(value(id) - next) > 0.0001 else { return }
        values[id] = next
        save()
        NotificationCenter.default.post(name: Self.changed, object: self, userInfo: ["id": id])
    }

    /// Store several settings with one write, or none of them: what reads settings.json never sees half of it.
    ///
    /// @returns False when the file could not be written: the values stay as they were.
    func setTogether(_ next: [String: Double]) -> Bool {
        let before = values
        let moved = next.filter { abs(value($0.key) - $0.value) > 0.0001 }.map(\.key).sorted()
        values.merge(next) { _, new in new }
        guard save() else {
            values = before
            return false
        }
        for id in moved { NotificationCenter.default.post(name: Self.changed, object: self, userInfo: ["id": id]) }
        return true
    }

    func toggle(_ id: String) { set(id, isOn(id) ? 0 : 1) }

    /// Run the command behind an `.action` setting, a slider that moved, or a `.choice` setting once an option was chosen.
    func perform(_ id: String) { actions[id]?() }

    /// Write the values as small, stable JSON (sorted keys, at most three decimals). False when that failed.
    @discardableResult
    private func save() -> Bool {
        // Keep an unparseable settings.json aside before the first save overwrites it
        if unparseableOnLoad, FileManager.default.fileExists(atPath: path) {
            let base = "\(path).broken"
            let backup = FileManager.default.fileExists(atPath: base)
                ? "\(base).\(Int(Date().timeIntervalSince1970))-\(ProcessInfo.processInfo.processIdentifier)"
                : base
            do {
                try FileManager.default.copyItem(atPath: path, toPath: backup)
                unparseableOnLoad = false
            } catch {
                // Never overwrite the unparseable file if we could not keep a copy aside
                FileHandle.standardError.write("desktop-walkthrough HUD: could not keep unparseable \(path) aside (\(error.localizedDescription)); leaving it untouched\n".data(using: .utf8)!)
                return false
            }
        }
        let lines = values.sorted { $0.key < $1.key }.compactMap { key, value -> String? in
            // Avoid Int(value) trapping on huge hand-edited values like 1e20 or 9.2e18
            guard let text = SettingsValueRule.formatJSONNumber(value) else { return nil }
            return "  \"\(key)\": \(text)"
        }
        let json = "{\n" + lines.joined(separator: ",\n") + "\n}\n"
        return (try? json.write(toFile: path, atomically: true, encoding: .utf8)) != nil
    }

    /// One-time import of the flag files earlier versions used, so nobody loses their choices.
    private func migrateLegacyFlags(in dir: String) {
        let fm = FileManager.default
        func number(_ name: String) -> Double? {
            (try? String(contentsOfFile: "\(dir)/\(name)", encoding: .utf8))
                .flatMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
                .flatMap { $0.isFinite ? $0 : nil }
        }
        if fm.fileExists(atPath: "\(dir)/mirror-off") { values["mirror.visible"] = 0 }
        if fm.fileExists(atPath: "\(dir)/mirror-fold-off") { values["mirror.fold"] = 0 }
        if fm.fileExists(atPath: "\(dir)/hud-flash-off") { values["bar.flash"] = 0 }
        if let opacity = number("mirror-opacity") { values["mirror.opacity"] = Self.clampLoaded("mirror.opacity", opacity) }
        if let zoom = number("mirror-zoom") { values["mirror.zoom"] = Self.clampLoaded("mirror.zoom", zoom) }
        if !values.isEmpty { save() }
        // The flag files are superseded by settings.json
        for name in ["mirror-off", "mirror-fold-off", "hud-flash-off", "mirror-opacity", "mirror-zoom"] {
            try? fm.removeItem(atPath: "\(dir)/\(name)")
        }
    }
}
