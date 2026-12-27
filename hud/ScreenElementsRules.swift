// The rules of the list of elements that goes with a Side question (issue 321): what is kept of the window in front, in which
// order, how a line reads, and when a picture has to help. Plain functions, Foundation only: scripts/hud-unit compiles this file.
// Every rectangle is in screen points from the top left of the display, as accessibility gives them.
import Foundation

/// One element of the window in front, or one item of its app's menus, as the list names it.
struct ListedElement: Equatable {
    /// Where it lies in what scrolls around it.
    enum View: String { case inView = "", above = "^", below = "v" }

    let role: String
    let name: String
    let frame: CGRect
    var view = View.inView
    /// It holds other elements of the list, as a tab bar holds its tabs: named for what it is, and nothing to point at. The
    /// middle of a tab bar is mostly empty.
    var isGroup = false
}

/// An item of a menu: `View ▸ Appearance ▸ Panel`, `⌘J`.
struct ListedMenuItem: Equatable {
    let path: [String]
    let shortcut: String
}

/// What makes a window the same window with the same thing in it, some seconds later.
struct WindowStamp: Equatable {
    var number = 0
    var title = ""
    var frame = CGRect.zero
    /// The address of its web page or its document. Two tabs can have one title.
    var address = ""
    /// The names of its first elements, for a window that says no address.
    var names: [String] = []

    /// Whether another look found the same window with the same thing in it.
    ///
    /// A terminal turns a sign in its title while a program works, and a clock in a window goes on: neither makes it another one.
    func isSame(as other: WindowStamp?) -> Bool {
        guard let other, number == other.number, frame == other.frame, address == other.address else { return false }
        // A page can become another one at the same address
        guard Self.plain(title) == Self.plain(other.title) else { return false }
        if !address.isEmpty { return true }
        return names.map(Self.timeless) == other.names.map(Self.timeless)
    }

    /// A title without the sign that a program turns before it in a terminal while it works: Braille dots, stars, a dot, a circle, a
    /// line (`TURNING_SIGN` in hooks/sidePicture.ts). `.env` keeps its dot, and `🔒 Notes` its lock.
    private static func plain(_ title: String) -> String {
        title.replacingOccurrences(of: #"^[\u2800-\u28FF\u2722-\u274B·∙*◐-◓|/\\-]\s+"#, with: "", options: .regularExpression)
    }

    /// A name without what goes on by itself in it: a clock, a time that something took, a percentage. `retry2.ts` keeps its number.
    private static func timeless(_ name: String) -> String {
        plain(name).replacingOccurrences(of: #"\b[0-9]+(:[0-9]{2})+\b|\b[0-9]+([.,][0-9]+)? ?(ms|s|sec|m|min|h|秒|分|時間|%)(?![\p{L}\p{N}])"#, with: "0", options: .regularExpression)
    }
}

enum ScreenElementsRule {
    /// The most lines of a list, and the most of them that are out of view.
    static let mostElements = 400, mostOutOfView = 60, mostMenuItems = 100
    /// How long a window is read, in seconds. One that has more to say is cut.
    static let longestRead = 0.25
    /// A list this old, in seconds, goes with a question without another read.
    static let freshFor = 1.0
    /// How long a question waits for a new list, in seconds.
    static let longestWait = 0.1
    static let nameLength = 60
    /// Fewer named elements than this say too little about a window: a picture goes along.
    static let fewElements = 15
    /// Apps whose windows are one text without elements.
    static let terminals: Set<String> = ["com.apple.Terminal", "com.mitchellh.ghostty", "com.superlogical.rex", "dev.warp.Warp-Stable"]

    // MARK: one element

    /// The word for a role, as people and the model call it. A role without one keeps its own name in small letters.
    ///
    /// @example
    /// ```swift
    /// ScreenElementsRule.role("AXRadioButton", subrole: "AXTabButton") // "tab"
    /// ScreenElementsRule.role("AXStaticText", subrole: "")              // "text"
    /// ```
    static func role(_ role: String, subrole: String) -> String {
        switch (role, subrole) {
        case (_, "AXTabButton"), ("AXTab", _): "tab"
        case ("AXRow", "AXOutlineRow"), ("AXOutlineRow", _), (_, "AXTreeItem"): "treeitem"
        case ("AXStaticText", _): "text"
        case ("AXTextField", "AXSearchField"): "searchfield"
        case ("AXPopUpButton", _): "popup"
        case ("AXDisclosureTriangle", _): "disclosure"
        default: role.replacingOccurrences(of: "AX", with: "").lowercased()
        }
    }

    /// The names of a window's own buttons, whose help says what else they do.
    static func windowButton(_ subrole: String) -> String? {
        ["AXCloseButton": "Close window", "AXMinimizeButton": "Minimize window", "AXZoomButton": "Zoom window", "AXFullScreenButton": "Full screen"][subrole]
    }

    /// The name of an element: its title, else its description, else its help, else the text it shows. For a field the user
    /// writes in, never what is in it.
    static func name(role: String, title: String, description: String, help: String, value: String) -> String? {
        let own = [title, description, help].map(oneLine).first { !$0.isEmpty }
        guard let whole = own ?? (role == "AXStaticText" || role == "AXHeading" ? oneLine(value) : nil), !whole.isEmpty else { return nil }
        let name = lasting(whole)
        return name.count > nameLength ? String(name.prefix(nameLength)) + "…" : name
    }

    /// Roles that show other elements side by side.
    static let groups: Set<String> = ["tabgroup", "toolbar", "outline", "list", "table", "radiogroup", "group", "browser", "splitgroup"]

    /// Whether an element only holds others and says nothing the user would ask for: the window itself, or half of it.
    static func isHolder(_ role: String, _ frame: CGRect, window: CGRect) -> Bool {
        ["group", "webarea", "scrollarea", "splitgroup", "window", "layoutarea"].contains(role) && frame.width * frame.height > window.width * window.height * 0.3
    }

    /// A name without what changes by itself: Chrome says of a tab how much memory it has now, `High memory usage` of a big one.
    static func lasting(_ name: String) -> String {
        name.replacingOccurrences(of: #" - (High memory|Memory) usage - [\d.,]+ [KMG]B$"#, with: "", options: .regularExpression)
    }

    /// Roles that hold what the user writes. In a page the words in such a field are elements of their own: they stay on this
    /// Mac, and only what can be pressed in it is listed.
    static let fields: Set<String> = ["textfield", "searchfield", "textarea", "combobox"]
    static func isListed(_ role: String, inField: Bool) -> Bool { !inField || ["button", "menubutton", "popup"].contains(role) }

    /// Of an element that is partly or wholly outside what is in view around it: where it is. nil for one that is out to the
    /// side, or out of a window that does not scroll: nothing brings that into view.
    ///
    /// @param frame - A browser cuts it at the edge of its page: what is out of view has no height there.
    static func view(of frame: CGRect, in shown: CGRect, scrolls: Bool) -> ListedElement.View? {
        let seen = frame.intersection(shown)
        if !seen.isNull, seen.width >= 2, seen.height >= 2 { return .inView }
        guard scrolls, frame.maxX > shown.minX, frame.minX < shown.maxX else { return nil }
        if frame.minY >= shown.maxY - 2 { return .below }
        if frame.maxY <= shown.minY + 2 { return .above }
        return nil
    }

    // MARK: the list

    /// What of the elements goes into the list, in the order of reading. Of more than {@link mostElements}, what can be pressed
    /// comes first, then headings, then text, each from the pointer outward.
    ///
    /// @returns The places in `elements`, and whether some were left out.
    static func kept(_ elements: [ListedElement], pointer: CGPoint, most: Int = mostElements) -> (indices: [Int], isCut: Bool) {
        var chosen = Array(elements.indices)
        if elements.count > most {
            func way(_ index: Int) -> CGFloat {
                let frame = elements[index].frame
                let dx = max(frame.minX - pointer.x, 0, pointer.x - frame.maxX), dy = max(frame.minY - pointer.y, 0, pointer.y - frame.maxY)
                return hypot(dx, dy)
            }
            chosen = Array(chosen.sorted { (rank(elements[$0].role), way($0), $0) < (rank(elements[$1].role), way($1), $1) }.prefix(most))
        }
        // A browser gives all that is out of view one place at the edge: the page's own order says more
        func outOfView(_ view: ListedElement.View) -> [Int] { chosen.filter { elements[$0].view == view }.sorted() }
        // In rows: what begins within four points of a row's first element stands in it
        var rows: [[Int]] = []
        for index in chosen.filter({ elements[$0].view == .inView }).sorted(by: { (elements[$0].frame.minY, $0) < (elements[$1].frame.minY, $1) }) {
            if let first = rows.last?.first, elements[index].frame.minY - elements[first].frame.minY <= 4 { rows[rows.count - 1].append(index) } else { rows.append([index]) }
        }
        let inOrder = outOfView(.above) + rows.flatMap { $0.sorted { (elements[$0].frame.minX, $0) < (elements[$1].frame.minX, $1) } } + outOfView(.below)
        return (inOrder, elements.count > most)
    }

    private static func rank(_ role: String) -> Int {
        switch role {
        case "text", "image", "group", "cell", "row", "list", "table", "outline": 2
        case "heading": 1
        default: 0
        }
    }

    /// A line of the list: `@e9 treeitem "package.json" 60,460,240,22 v`.
    static func line(_ element: ListedElement, number: Int) -> String {
        let frame = [element.frame.minX, element.frame.minY, element.frame.width, element.frame.height].map { String(Int($0.rounded())) }.joined(separator: ",")
        return "\(element.isGroup ? "-" : "@e\(number)") \(element.role) \"\(quoted(element.name))\" \(frame)\(element.view == .inView ? "" : " \(element.view.rawValue)")"
    }

    /// A line of the menus: `@m4 "View ▸ Appearance ▸ Panel" ⌘J`.
    static func line(_ item: ListedMenuItem, number: Int) -> String {
        "@m\(number) \"\(quoted(item.path.joined(separator: " ▸ ")))\"\(item.shortcut.isEmpty ? "" : " \(item.shortcut)")"
    }

    /// The lists as the copy gets them.
    ///
    /// @param elements - nil when the window could not be read in time.
    static func words(elements: [ListedElement]?, isCut: Bool, menus: [ListedMenuItem]) -> String {
        guard let elements else { return "The list of elements is not there." }
        var lines: [String] = []
        if !elements.isEmpty {
            lines.append("Elements of the front window (ref role \"name\" x,y,w,h; ^ or v: out of view above or below; - for a group: point at what is in it)")
            lines += elements.enumerated().map { line($1, number: $0 + 1) }
            if isCut { lines.append("(The window has more than this list.)") }
        }
        if !menus.isEmpty {
            lines.append("Menu items (ref \"path\" shortcut)")
            lines += menus.enumerated().map { line($1, number: $0 + 1) }
        }
        return lines.joined(separator: "\n")
    }

    /// Whether a menu holds what was opened last: names of the user's files, other ones each day.
    static func isRecent(_ title: String) -> Bool {
        title.range(of: "^(Open |Reopen )?(Recent|Recently)\\b|^最近", options: .regularExpression) != nil
    }

    /// The shortcut of a menu item as macOS draws it.
    ///
    /// @param modifiers - `AXMenuItemCmdModifiers`: Shift 1, Option 2, Control 4, 8 for one without Command, 16 for the Globe key.
    /// @param glyph - `AXMenuItemCmdGlyph`, for keys without a letter.
    ///
    /// @example
    /// ```swift
    /// ScreenElementsRule.shortcut(key: "j", modifiers: 0, glyph: nil) // "⌘J"
    /// ScreenElementsRule.shortcut(key: "p", modifiers: 1, glyph: nil) // "⇧⌘P"
    /// ```
    static func shortcut(key: String, modifiers: Int, glyph: Int?) -> String {
        let glyphs: [Int: String] = [2: "⇥", 3: "⇤", 4: "⌅", 9: "Space", 10: "⌦", 11: "⏎", 23: "⌫", 27: "⎋", 98: "⇞", 99: "⇪", 100: "←", 101: "→", 104: "↑", 106: "↓", 107: "⇟"]
        let functionKey = glyph.flatMap { (111...122).contains($0) ? "F\($0 - 110)" : nil }
        let sign = functionKey ?? glyph.flatMap { glyphs[$0] } ?? key.trimmingCharacters(in: .controlCharacters).uppercased()
        guard !sign.isEmpty else { return "" }
        return (modifiers & 16 != 0 ? "🌐" : "") + (modifiers & 4 != 0 ? "⌃" : "") + (modifiers & 2 != 0 ? "⌥" : "") + (modifiers & 1 != 0 ? "⇧" : "") + (modifiers & 8 == 0 ? "⌘" : "") + sign
    }

    // MARK: a picture

    /// Whether the list says too little about a window.
    static func needsPicture(elements: Int, app: String) -> Bool { elements < fewElements || terminals.contains(app) }

    /// How much of two pictures of one place differs, from 0 to 1. A JPEG is never the same twice: small differences of
    /// brightness count for nothing.
    ///
    /// @param one, other - The brightness of each pixel.
    static func change(_ one: [UInt8], _ other: [UInt8]) -> Double {
        guard one.count == other.count, !one.isEmpty else { return 1 }
        return Double(zip(one, other).filter { abs(Int($0) - Int($1)) > 40 }.count) / Double(one.count)
    }

    /// More than this of the pixels around a place changed: it shows something else now.
    static let mostChange = 0.05
    /// The pixels around a place that are looked at.
    static let lookedAt = CGSize(width: 160, height: 48)

    // MARK: words

    private static func oneLine(_ text: String) -> String { text.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
    private static func quoted(_ text: String) -> String { text.replacingOccurrences(of: "\"", with: "'") }
}
