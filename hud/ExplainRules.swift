// A selection on an Explainer page that the agent explains on a stacked page (issue 239): what the page may say about
// it, the message a press on the Explain button sends, where that button stands, how long the wait shows, and which
// pages lie over which. ExplainButton.swift draws the button and sends the press; Explainer.swift holds the pages.
// Plain values: scripts/hud-unit compiles this file without the rest of the HUD.
import CoreGraphics
import Foundation

/// One entry of `explain/index.json`.
struct ExplainPage: Equatable {
    let n: Int
    let title: String
    /// Section name (`dw step`) that was current when the page was written.
    var step = ""
    /// Path of the page relative to `explain/`.
    var file = ""
    /// The page this one was written about (`dw explain --over`); nil for a page of its own.
    var over: Int?
    /// The selection it answers, `4.2` ({@link ExplainRule.nextID}); "" when it answers none.
    var selection = ""

    /// Read one entry; nil without a number or a file.
    init?(_ entry: [String: Any]) {
        guard let n = (entry["n"] as? NSNumber)?.intValue, let file = entry["file"] as? String else { return nil }
        self.init(n: n, title: entry["title"] as? String ?? "", step: entry["step"] as? String ?? "", file: file,
                  over: (entry["over"] as? NSNumber)?.intValue, selection: entry["selection"] as? String ?? "")
    }

    init(n: Int, title: String, step: String = "", file: String = "", over: Int? = nil, selection: String = "") {
        self.n = n
        self.title = title
        self.step = step
        self.file = file
        self.over = over
        self.selection = selection
    }
}

/// Which pages lie over which.
enum ExplainStackRule {
    /// Whether a page is stacked: one whose source the panel does not list is a page like any other.
    static func isStacked(_ n: Int, in pages: [ExplainPage]) -> Bool {
        guard let over = pages.first(where: { $0.n == n })?.over else { return false }
        return pages.contains { $0.n == over }
    }

    /// The pages to show for page `n` when nothing is on screen yet: the one it all began with first, `n` last.
    ///
    /// @example
    /// // page 7 explains a selection of page 6, which explains one of page 4
    /// ExplainStackRule.chain(to: 7, in: pages) // [4, 6, 7]
    static func chain(to n: Int, in pages: [ExplainPage]) -> [Int] {
        var chain = [n]
        while let first = chain.first, isStacked(first, in: pages), let over = pages.first(where: { $0.n == first })?.over,
              !chain.contains(over) {
            chain.insert(over, at: 0)
        }
        return chain
    }

    /// The pages to show, one after the other, for an index that names a new page.
    ///
    /// Why it exists: two answers can come between two looks of the HUD. Each lies over the page on screen, so that closing
    /// the last one shows the one before; a page of its own takes the place of all that came before it.
    ///
    /// @param known - The highest page the index listed at the look before.
    static func arrivals(after known: Int, upTo current: Int, in pages: [ExplainPage]) -> [Int] {
        let new = pages.map(\.n).filter { $0 > known && $0 <= current }
        guard new.last == current else { return [current] }
        return Array(new[(new.lastIndex { !isStacked($0, in: pages) } ?? 0)...])
    }

    /// The page before or after `n` in reading order: 前のページ and 次のページ pass over the stacked ones.
    static func neighbour(of n: Int, by offset: Int, in pages: [ExplainPage]) -> Int? {
        let own = pages.map(\.n).filter { !isStacked($0, in: pages) }
        guard let position = own.firstIndex(of: n), own.indices.contains(position + offset) else { return nil }
        return own[position + offset]
    }
}

/// What the reader selected on an Explainer page, as the page reported it (`startExplainSelection` in
/// explainer/page.html).
///
/// Why it exists: a page can run any script, so what it says is data. It is cut to what a message can hold, without
/// control characters, before the Explain button shows. Made by {@link Explainer} for every `explainSelection` message.
struct ExplainSelection: Equatable {
    let isDiagram: Bool
    /// The selected text, or the parts and arrows of a diagram, one a line.
    let text: String
    /// The heading above it; "" when there is none under the page's title.
    let heading: String
    /// The paragraph, row or code around a selected text.
    let around: String
    let links: [String]
    let parts: [String]
    let arrows: [String]
    /// The Mermaid source of the diagram, or of those a selected text goes over.
    let source: String

    /// @returns nil when nothing is selected, or the report has another form.
    init?(_ report: [String: Any]) {
        guard let kind = report["kind"] as? String, kind == "text" || kind == "diagram" else { return nil }
        func words(_ key: String, _ limit: Int) -> String { Self.clean(report[key] as? String ?? "", limit) }
        func list(_ key: String, _ count: Int, _ limit: Int) -> [String] {
            (report[key] as? [Any] ?? []).prefix(count).compactMap { $0 as? String }.map { Self.oneLine($0, limit) }.filter { !$0.isEmpty }
        }
        isDiagram = kind == "diagram"
        text = words("text", 2000)
        heading = Self.oneLine(report["heading"] as? String ?? "", 80)
        around = words("around", 1200)
        links = list("links", 5, 500)
        parts = list("parts", 40, 120)
        arrows = list("arrows", 40, 240)
        source = words("source", 6000)
        guard !text.isEmpty else { return nil }
    }

    /// The selection in one line of `limit` characters: the bar, the message's first line, the Record.
    func inOneLine(_ limit: Int) -> String {
        let names = parts.isEmpty ? arrows : parts
        return Self.oneLine(isDiagram ? names.joined(separator: "、") : text, limit)
    }

    private static func oneLine(_ text: String, _ limit: Int) -> String {
        clean(text.split(whereSeparator: \.isWhitespace).joined(separator: " "), limit)
    }

    /// Without control characters but tabs and line ends, and cut with `…`.
    private static func clean(_ text: String, _ limit: Int) -> String {
        let kept = String(text.replacingOccurrences(of: "\r\n", with: "\n").unicodeScalars.filter {
            $0 == "\n" || $0 == "\t" || !CharacterSet.controlCharacters.contains($0)
        }).trimmingCharacters(in: .whitespacesAndNewlines)
        return kept.count > limit ? kept.prefix(limit - 1) + "…" : kept
    }
}

enum ExplainRule {
    /// The words on the button. The owner's, and the name of the press on the bar and in the journal.
    static let label = "Explain"

    /// The name of the next selection of a page: `4.2` is the second one of page 4 that was asked about.
    ///
    /// Why it exists: two presses on one page may wait at the same time, and the page that comes has to say which one it
    /// answers. `dw explain --over 4.2` takes it.
    ///
    /// @param files - The names in `explain/selections/`.
    static func nextID(page: Int, files: [String]) -> String {
        let taken = files.compactMap { name -> Int? in
            let parts = name.split(separator: ".")
            return parts.count == 3 && parts[0] == "\(page)" && parts[2] == "json" ? Int(parts[1]) : nil
        }
        return "\(page).\((taken.max() ?? 0) + 1)"
    }

    /// The message a press sends to the agent.
    ///
    /// Why it exists: the agent acts on it without the manual in view, so it holds the selection, what stands around it
    /// and the command that answers. Called by {@link HUD.explainPressed}.
    ///
    /// @param id - The selection's name ({@link nextID}).
    /// @param title - The title of the page it is on.
    /// @param dialog - The question of the Dialog that is open; nil without one.
    /// @returns The `text` of the inbox line.
    ///
    /// @example
    /// // [HUD] Explain「部分適用」（ページ 4「Cart の合計」の「値の流れ」）
    /// // 選んだ所だけを説明する 1 ページを書き、dw explain - --over 4.2 で上に重ねて出してください。
    static func message(_ selection: ExplainSelection, id: String, page: Int, title: String, dialog: String?) -> String {
        let short = selection.inOneLine(60)
        let place = "ページ \(page)「\(title)」" + (selection.heading.isEmpty ? "" : "の「\(selection.heading)」") + (selection.isDiagram ? "の図" : "")
        var lines = ["[HUD] \(label)「\(short)」（\(place)）",
                     "選んだ所だけを説明する 1 ページを書き、dw explain - --over \(id) で上に重ねて出してください。"]
        if let dialog { lines.append("Dialog「\(dialog)」は開いたままです。") }
        /// A part of its own under its name, when there is anything to say.
        func add(_ name: String, _ text: String) { if !text.isEmpty { lines += ["", name + "：", text] } }
        if selection.isDiagram {
            add("選んだ部分", selection.parts.map { "- \($0)" }.joined(separator: "\n"))
            add("つながり", selection.arrows.map { "- \($0)" }.joined(separator: "\n"))
        } else {
            // One line that stands above already is not said twice
            if selection.text != short { add("選んだ所", selection.text) }
            if selection.around != selection.text { add("前後の文", selection.around) }
            add("リンク", selection.links.joined(separator: "\n"))
        }
        add("図の元の文", selection.source)
        return lines.joined(separator: "\n")
    }

    /// Where the button stands: beside the end of the selection, on its line; without room there under it (over it, when
    /// the drag went backwards), or on the other side of it at the page's edge; always inside the page.
    ///
    /// @param size - The button's.
    /// @param end - The end of the selection: a box without width, from the top left of the page's view.
    /// @param before - The drag went backwards: its end is the start of the text.
    /// @param bounds - The page's view.
    static func buttonFrame(size: CGSize, end: CGRect, before: Bool, in bounds: CGRect) -> CGRect {
        let gap: CGFloat = 8
        let room = bounds.insetBy(dx: gap, dy: gap)
        var frame = CGRect(x: before ? end.minX - gap - size.width : end.maxX + gap, y: end.midY - size.height / 2, width: size.width, height: size.height)
        // No room on the line: the next one, or the one before
        if frame.maxX > room.maxX || frame.minX < room.minX {
            let over = end.minY - gap - size.height, under = end.maxY + gap
            let fits = before ? over >= room.minY : under + size.height <= room.maxY
            frame.origin.y = before == fits ? over : under
        }
        frame.origin.x = max(room.minX, min(frame.minX, room.maxX - size.width))
        frame.origin.y = max(room.minY, min(frame.minY, room.maxY - size.height))
        return frame
    }

    /// What the panel says at its foot while pages are being written; nil when none is.
    static func waitingLine(_ requests: [ExplainRequest]) -> String? {
        guard let last = requests.last else { return nil }
        let others = requests.count > 1 ? "ほか \(requests.count - 1) 件" : ""
        return "「\(last.label)」\(others)\(last.isDelivered ? "の" : "を")\(last.words)"
    }
}

/// A press on the Explain button whose page is not there yet.
///
/// Why it exists: between the press and the page lie seconds, up to a minute. The panel says that the press is on its way
/// and then that the page is being written, until the page comes or it is clear that none will. Made by
/// {@link HUD.explainPressed}, looked at on every refresh.
struct ExplainRequest: Equatable {
    /// What is known at one moment.
    struct Look {
        var now: Date
        /// The Bridge has handed the message to the session.
        var isTaken: Bool
        /// A turn runs; nil when nobody says.
        var isBusy: Bool?
        /// The page is in the panel.
        var isAnswered: Bool
        var isStopped: Bool
    }

    /// The selection's name, `4.2`.
    let id: String
    /// The selection in a few characters.
    let label: String
    /// The page the selection is on, and the newest page there was at the press.
    let page: Int
    let newest: Int
    /// Where the message's line ends in the inbox.
    let inboxEnd: Int
    let at: Date
    private(set) var isDelivered = false
    /// A turn ran since the delivery.
    private var sawBusy = false
    private var idleSince: Date?

    init(id: String, label: String, page: Int, newest: Int, inboxEnd: Int, at: Date) {
        self.id = id
        self.label = label
        self.page = page
        self.newest = newest
        self.inboxEnd = inboxEnd
        self.at = at
    }

    /// Whether the panel lists the page that answers it: one that names the selection, or a newer one about the same page
    /// that names none (`dw explain --over 4`).
    func isAnswered(by pages: [ExplainPage]) -> Bool {
        pages.contains { $0.selection == id || ($0.selection.isEmpty && $0.over == page && $0.n > newest) }
    }

    /// What the button and the panel's foot say.
    var words: String { isDelivered ? "説明を書いています…" : "送信中…" }

    /// Take in what is known now.
    ///
    /// The page of a turn that ended comes no more. A turn that ended a moment ago may be the one the message waited for:
    /// its own starts right behind it.
    ///
    /// @returns True once there is nothing to wait for any more.
    mutating func look(_ look: Look) -> Bool {
        if look.isTaken { isDelivered = true }
        if isDelivered, look.isBusy == true { sawBusy = true }
        idleSince = look.isBusy == false ? idleSince ?? look.now : nil
        let turnIsOver = sawBusy && idleSince.map { look.now.timeIntervalSince($0) >= 3 } == true
        return look.isAnswered || look.isStopped || turnIsOver || look.now.timeIntervalSince(at) > 600
    }
}
