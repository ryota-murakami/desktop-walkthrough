// The elements of the window in front, for a Side question (issue 321): read by accessibility in the HUD's own process, off the
// main thread, and kept so that the answer can point at any of them. Only reads: nothing is pressed and no menu opens.
import AppKit
import ApplicationServices

/// What was read of one window: the list that the copy gets, and the elements behind its refs.
final class ElementList {
    let window: ScreenTargets.Window
    /// The bundle id of its app.
    let app: String
    let stamp: WindowStamp
    let elements: [ListedElement]
    let isCut: Bool
    /// A page is there and says nothing of what is on it: its app draws with Chromium and has not built that tree yet.
    let isAsleep: Bool
    let menus: [ListedMenuItem]
    /// When it was read, on the system's clock.
    let at: TimeInterval
    fileprivate let behind: [AXUIElement]
    /// Of each menu item, the title in the menu bar over it.
    fileprivate let titles: [AXUIElement]

    init(window: ScreenTargets.Window, app: String, stamp: WindowStamp, elements: [ListedElement], behind: [AXUIElement], isCut: Bool, isAsleep: Bool = false,
         menus: [ListedMenuItem] = [], titles: [AXUIElement] = [], at: TimeInterval = ProcessInfo.processInfo.systemUptime) {
        (self.window, self.app, self.stamp, self.elements, self.behind) = (window, app, stamp, elements, behind)
        (self.isCut, self.isAsleep, self.menus, self.titles, self.at) = (isCut, isAsleep, menus, titles, at)
    }

    var words: String { ScreenElementsRule.words(elements: elements, isCut: isCut, menus: menus) }
    var needsPicture: Bool { isAsleep || ScreenElementsRule.needsPicture(elements: elements.count, app: app) }

    /// What a ref of the list stands for: `e10`, `m4`.
    enum Found {
        case element(ScreenTarget)
        /// The title in the menu bar over a menu item: the menu stays closed.
        case menu(CGRect)
        /// It was there when the user asked, and is not any more.
        case gone
        /// The list has no such ref.
        case unknown
    }

    /// Look a ref up again: the same element, with its role and name, in the same window that shows the same thing.
    ///
    /// Called off the main thread.
    func find(_ ref: String) -> Found {
        guard let kind = ref.first, let number = Int(ref.dropFirst()), number > 0 else { return .unknown }
        if kind == "m" {
            guard titles.indices.contains(number - 1) else { return .unknown }
            // The menu bar is another app's as soon as that one comes to the front. The HUD's own windows leave it as it is
            let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
            guard front == window.pid || front == getpid() else { return .gone }
            return ScreenElements.frame(titles[number - 1]).map { .menu($0) } ?? .gone
        }
        guard kind == "e", elements.indices.contains(number - 1) else { return .unknown }
        let listed = elements[number - 1], element = behind[number - 1]
        guard let now = ScreenElements.again(element), now.role == listed.role, now.name == listed.name,
              let still = ScreenElements.stamp(pid: window.pid), still.number == stamp.number, still.address == stamp.address else { return .gone }
        // What words beside it leave free where they can
        let around = elements.enumerated().filter { $0.offset != number - 1 && $0.element.view == .inView && $0.element.frame.height <= 80 }.map(\.element.frame)
            .filter { $0 != now.frame && !$0.contains(now.frame) && !now.frame.contains($0) && $0.intersects(now.frame.insetBy(dx: -640, dy: -240)) }
        return .element(ScreenTarget(window: window.number, title: still.title, pid: window.pid, element: element, role: now.axRole, name: now.fullName,
                                     part: nil, frame: now.frame, page: ScreenTargets.page(around: element), around: around))
    }
}

enum ScreenElements {
    private static let read: [String] = [
        kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute,
        kAXPositionAttribute, kAXSizeAttribute, kAXChildrenAttribute,
    ]

    /// One element as a walk reads it, in one call to its app.
    private struct Seen {
        let element: AXUIElement
        let axRole: String, subrole: String, role: String
        let title: String, description: String, help: String
        /// A browser gives what is out of view no height: the place counts all the same.
        let frame: CGRect?
        let children: [AXUIElement]
        /// What it shows, asked for a text alone: the content of an editor can be megabytes, and is the user's.
        var value: String {
            axRole == kAXStaticTextRole || axRole == "AXHeading" ? axValue(element, kAXValueAttribute) as? String ?? "" : ""
        }
        var name: String? { ScreenElementsRule.windowButton(subrole) ?? ScreenElementsRule.name(role: axRole, title: title, description: description, help: help, value: title.isEmpty && description.isEmpty && help.isEmpty ? value : "") }
    }

    private static func look(_ element: AXUIElement) -> Seen? {
        var values: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(element, read as CFArray, [], &values) == .success,
              let found = values as? [AnyObject], found.count == read.count else { return nil }
        let role = found[0] as? String ?? "", subrole = found[1] as? String ?? ""
        return Seen(element: element, axRole: role, subrole: subrole, role: ScreenElementsRule.role(role, subrole: subrole), title: found[2] as? String ?? "",
                    description: found[3] as? String ?? "", help: found[4] as? String ?? "", frame: rect(found[5], found[6]), children: found[7] as? [AXUIElement] ?? [])
    }

    private static func rect(_ position: AnyObject, _ size: AnyObject) -> CGRect? {
        guard CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
        var origin = CGPoint.zero, extent = CGSize.zero
        guard AXValueGetValue(position as! AXValue, .cgPoint, &origin), AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return nil }
        return CGRect(origin: origin, size: extent)
    }

    fileprivate static func frame(_ element: AXUIElement) -> CGRect? {
        look(element)?.frame.flatMap { $0.width > 0 && $0.height > 0 ? $0 : nil }
    }

    /// An element of a list as it is now; nil when it is gone.
    fileprivate static func again(_ element: AXUIElement) -> (role: String, name: String, axRole: String, fullName: String, frame: CGRect)? {
        guard let seen = look(element), let name = seen.name, let frame = seen.frame else { return nil }
        let full = [seen.title, seen.description, seen.help, seen.value].first { !$0.isEmpty } ?? name
        return (seen.role, name, seen.axRole, full, frame)
    }

    // MARK: the window

    private static func app(_ pid: pid_t) -> AXUIElement {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.25)
        return app
    }

    /// The main window of an app, as accessibility and as the window server have it.
    private static func mainWindow(_ pid: pid_t) -> (element: AXUIElement, window: ScreenTargets.Window)? {
        let app = app(pid), own = ScreenTargets.windows().filter { $0.pid == pid }
        for attribute in [kAXMainWindowAttribute, kAXFocusedWindowAttribute] {
            guard let value = axValue(app, attribute), CFGetTypeID(value) == AXUIElementGetTypeID() else { continue }
            let element = value as! AXUIElement
            guard let frame = look(element)?.frame else { continue }
            if let window = own.first(where: { abs($0.frame.minX - frame.minX) < 2 && abs($0.frame.minY - frame.minY) < 2 && abs($0.frame.width - frame.width) < 2 && abs($0.frame.height - frame.height) < 2 }) {
                return (element, window)
            }
        }
        return nil
    }

    /// What tells the window in front of an app from another one, or from itself with another thing in it. A few milliseconds.
    static func stamp(pid: pid_t) -> WindowStamp? {
        guard let (root, window) = mainWindow(pid) else { return nil }
        return stamp(root, window)
    }

    private static func stamp(_ root: AXUIElement, _ window: ScreenTargets.Window) -> WindowStamp {
        var stamp = WindowStamp(number: window.number, title: axValue(root, kAXTitleAttribute) as? String ?? window.title, frame: window.frame)
        var queue = [root], next = 0, document = axValue(root, kAXDocumentAttribute) as? String ?? ""
        // A page stands a few levels down; the window's own document says less than its address
        while next < queue.count, next < 150 {
            defer { next += 1 }
            guard let seen = look(queue[next]) else { continue }
            if seen.axRole == "AXWebArea" {
                document = (axValue(seen.element, kAXURLAttribute) as? URL)?.absoluteString ?? document
                break
            }
            queue += seen.children
            if next > 0, stamp.names.count < 40, let name = seen.name { stamp.names.append(name) }
        }
        stamp.address = document
        return stamp
    }

    // MARK: the list

    /// Read the window in front of an app: what is in view and what scrolls into view, with its place, and the app's menus.
    ///
    /// Called off the main thread.
    ///
    /// @param pointer - The user's pointer: of a window with too much, what is near it is kept.
    static func list(pid: pid_t, bundle: String, pointer: CGPoint, limit: Double = ScreenElementsRule.longestRead) -> ElementList? {
        let began = CFAbsoluteTimeGetCurrent()
        guard let (root, window) = mainWindow(pid) else { return nil }
        let stamp = stamp(root, window)
        struct Way { let element: AXUIElement, shown: CGRect, scrolls: Bool, above: String?, group: Int?, isInField: Bool }
        // What a long list shows is read first: the rest of its rows waits in `later`
        var queue = [Way(element: root, shown: window.frame, scrolls: false, above: nil, group: nil, isInField: false)], later: [Way] = [], next = 0
        var elements: [ListedElement] = [], behind: [AXUIElement] = [], outOfView = 0, isCut = false, isRoot = true, hasPage = false
        while true {
            if next >= queue.count {
                guard !later.isEmpty else { break }
                (queue, later, next) = (later, [], 0)
            }
            if CFAbsoluteTimeGetCurrent() - began > limit || elements.count >= ScreenElementsRule.mostElements * 3 { isCut = true; break }
            let way = queue[next]
            next += 1
            guard let seen = look(way.element) else { continue }
            if seen.axRole == "AXWebArea", !seen.children.isEmpty { hasPage = true }
            var name = way.above, shown = way.shown, scrolls = way.scrolls, group = way.group
            let isInField = way.isInField || ScreenElementsRule.fields.contains(seen.role)
            if seen.axRole == kAXScrollAreaRole, let frame = seen.frame { (shown, scrolls) = (shown.intersection(frame), true) }
            if !isRoot, let frame = seen.frame {
                let isEmpty = frame.width <= 0 && frame.height <= 0
                let view = isEmpty ? nil : ScreenElementsRule.view(of: frame, in: way.shown, scrolls: way.scrolls)
                // Nothing in it can be brought into view
                if !isEmpty, view == nil { continue }
                if view == .above || view == .below, outOfView >= ScreenElementsRule.mostOutOfView { isCut = true; continue }
                // The text in a button says what the button says
                if let view, ScreenElementsRule.isListed(seen.role, inField: way.isInField), let own = seen.name, own != way.above, !ScreenElementsRule.isHolder(seen.role, frame, window: window.frame) {
                    name = own
                    elements.append(ListedElement(role: seen.role, name: own, frame: frame, view: view))
                    behind.append(seen.element)
                    if let above = way.group { elements[above].isGroup = true }
                    group = ScreenElementsRule.groups.contains(seen.role) ? elements.count - 1 : way.group
                    if view != .inView { outOfView += 1 }
                }
            }
            isRoot = false
            var children = seen.children, visible: [AXUIElement] = []
            if [kAXOutlineRole, kAXTableRole, kAXListRole].contains(seen.axRole), children.count > 40 {
                visible = (axValue(seen.element, kAXVisibleRowsAttribute) ?? axValue(seen.element, kAXVisibleChildrenAttribute)) as? [AXUIElement] ?? []
                children = children.filter { child in !visible.contains { CFEqual($0, child) } }
                queue += visible.map { Way(element: $0, shown: shown, scrolls: scrolls, above: name, group: group, isInField: isInField) }
                later += children.prefix(200).map { Way(element: $0, shown: shown, scrolls: scrolls, above: name, group: group, isInField: isInField) }
            } else {
                queue += children.map { Way(element: $0, shown: shown, scrolls: scrolls, above: name, group: group, isInField: isInField) }
            }
        }
        // Another tab may have come while it was read: a list of two of them says nothing true of either
        guard stamp.isSame(as: Self.stamp(root, window)) else { return nil }
        let kept = ScreenElementsRule.kept(elements, pointer: pointer)
        let menus = menus(pid)
        return ElementList(window: window, app: bundle, stamp: stamp, elements: kept.indices.map { elements[$0] }, behind: kept.indices.map { behind[$0] },
                           isCut: isCut || kept.isCut, isAsleep: !hasPage && ScreenTargets.isChromium(pid), menus: menus.items, titles: menus.titles)
    }

    // MARK: menus

    /// The menus of each app: they are the same as long as it runs. One that is still starting has a part of them, so they are
    /// read again until two reads some seconds apart found as many. Only touched on the reader's queue.
    private static var menusOf: [pid_t: (items: [ListedMenuItem], titles: [AXUIElement], count: Int, at: TimeInterval, isWhole: Bool)] = [:]

    /// The items of an app's menu bar with their shortcuts, read without opening a menu.
    private static func menus(_ pid: pid_t) -> (items: [ListedMenuItem], titles: [AXUIElement]) {
        let known = menusOf[pid], now = ProcessInfo.processInfo.systemUptime
        if let known, known.isWhole || now - known.at < 3 { return (known.items, known.titles) }
        menusOf = menusOf.filter { NSRunningApplication(processIdentifier: $0.key) != nil }
        guard let bar = axValue(app(pid), kAXMenuBarAttribute), CFGetTypeID(bar) == AXUIElementGetTypeID() else { return (known?.items ?? [], known?.titles ?? []) }
        let asked = [kAXTitleAttribute, kAXMenuItemCmdCharAttribute, kAXMenuItemCmdModifiersAttribute, kAXMenuItemCmdGlyphAttribute, kAXChildrenAttribute]
        var found: [(item: ListedMenuItem, title: AXUIElement)] = []
        let began = CFAbsoluteTimeGetCurrent()
        // The Apple menu is the same everywhere, and no app's
        for title in (axValue(bar as! AXUIElement, kAXChildrenAttribute) as? [AXUIElement] ?? []).dropFirst() {
            guard let name = axValue(title, kAXTitleAttribute) as? String, !name.isEmpty else { continue }
            var queue = (axValue(title, kAXChildrenAttribute) as? [AXUIElement] ?? []).map { (element: $0, path: [name]) }, next = 0
            while next < queue.count, found.count < 600, CFAbsoluteTimeGetCurrent() - began < 1 {
                let (element, path) = queue[next]
                next += 1
                var values: CFArray?
                guard AXUIElementCopyMultipleAttributeValues(element, asked as CFArray, [], &values) == .success, let read = values as? [AnyObject], read.count == asked.count else { continue }
                let own = read[0] as? String ?? "", children = read[4] as? [AXUIElement] ?? []
                let here = own.isEmpty ? path : path + [own]
                if ScreenElementsRule.isRecent(own) { continue }
                if !own.isEmpty, children.isEmpty {
                    let shortcut = ScreenElementsRule.shortcut(key: read[1] as? String ?? "", modifiers: (read[2] as? NSNumber)?.intValue ?? 0, glyph: (read[3] as? NSNumber)?.intValue)
                    found.append((ListedMenuItem(path: here, shortcut: shortcut), title))
                }
                if here.count < 4 { queue += children.map { ($0, here) } }
            }
        }
        let count = found.count
        // Of too many, those with a shortcut say more: they are what the user would learn
        if found.count > ScreenElementsRule.mostMenuItems {
            let order = found.indices.sorted { (found[$0].item.shortcut.isEmpty ? 1 : 0, found[$0].item.path.count, $0) < (found[$1].item.shortcut.isEmpty ? 1 : 0, found[$1].item.path.count, $1) }
            found = order.prefix(ScreenElementsRule.mostMenuItems).sorted().map { found[$0] }
        }
        let menus = (found.map(\.item), found.map(\.title))
        if count > 0 { menusOf[pid] = (menus.0, menus.1, count, now, known?.count == count) }
        return menus
    }
}

/// The one place that holds the newest list of the window in front.
///
/// Why it exists: reading a window takes up to a quarter of a second, and a question must not wait that long. So the list is
/// read before it is needed: when an app comes to the front, when a question begins, and again and again while one is written.
final class ScreenSnapshot {
    private(set) var newest: ElementList?
    private let queue = DispatchQueue(label: "screen.elements", qos: .userInitiated)
    private var isReading = false
    /// Hear of the next list of an app that is there.
    private var waiting: [(app: NSRunningApplication, then: (ElementList?) -> Void)] = []

    /// The acting check puts its own in place.
    var read: (NSRunningApplication, CGPoint) -> ElementList? = { ScreenElements.list(pid: $0.processIdentifier, bundle: $0.bundleIdentifier ?? "", pointer: $1) }
    var stamp: (NSRunningApplication) -> WindowStamp? = { ScreenElements.stamp(pid: $0.processIdentifier) }
    var pointer: () -> CGPoint = { CGEvent(source: nil)?.location ?? .zero }

    /// Read the window in front of an app, beside whatever goes on.
    ///
    /// @param then - Told of the list on the main thread. While this app is read already, of that read's list; while another one
    ///   is, this app comes next.
    func refresh(_ app: NSRunningApplication, _ then: @escaping (ElementList?) -> Void = { _ in }) {
        waiting.append((app, then))
        guard !isReading else { return }
        isReading = true
        let read = read, pointer = pointer()
        queue.async {
            let list = read(app, pointer)
            // An app that draws with Chromium says what is on its page only some seconds after somebody asked for it
            if list?.isAsleep == true { ScreenTargets.ask(app.processIdentifier) }
            DispatchQueue.main.async {
                self.isReading = false
                if let list { self.newest = list }
                let told = self.waiting.filter { $0.app.processIdentifier == app.processIdentifier }
                self.waiting.removeAll { $0.app.processIdentifier == app.processIdentifier }
                told.forEach { $0.then(list) }
                // The user went to another app meanwhile
                if !self.isReading, let next = self.waiting.last?.app { self.refresh(next) }
            }
        }
    }

    /// Read again and again, as long as somebody writes a question: the list is then a second old at most when it is sent.
    ///
    /// @param isOver - Told once, when nobody does any more.
    func keepFresh(_ app: @escaping () -> NSRunningApplication?, while isNeeded: @escaping () -> Bool, _ each: @escaping (ElementList) -> Void, isOver: @escaping () -> Void) {
        guard isNeeded(), let front = app() else { isOver(); return }
        refresh(front) { [weak self] list in
            if let list { each(list) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self?.keepFresh(app, while: isNeeded, each, isOver: isOver) }
        }
    }

    /// The list for a question that goes out now: the newest one when it is fresh and the window shows the same, else a new one
    /// that is there within {@link ScreenElementsRule.longestWait}, else an older one of the same.
    ///
    /// @param then - Told once, on the main thread; nil when there is none. Never a list of something else.
    func forQuestion(_ app: NSRunningApplication, _ then: @escaping (ElementList?) -> Void) {
        let newest = newest, stamp = stamp
        var isTold = false
        func tell(_ list: ElementList?) {
            guard !isTold else { return }
            isTold = true
            then(list)
        }
        var same: ElementList?
        DispatchQueue.main.asyncAfter(deadline: .now() + ScreenElementsRule.longestWait) { tell(same) }
        // Its own queue: a read under way would hold it
        DispatchQueue.global(qos: .userInteractive).async {
            let now = stamp(app)
            DispatchQueue.main.async {
                same = newest.flatMap { $0.window.pid == app.processIdentifier && $0.stamp.isSame(as: now) ? $0 : nil }
                if let same, ProcessInfo.processInfo.systemUptime - same.at <= ScreenElementsRule.freshFor { return tell(same) }
                func isRight(_ list: ElementList?) -> Bool { list?.stamp.isSame(as: now) == true }
                self.refresh(app) { list in
                    if isRight(list) { return tell(list) }
                    // That read began over another window of the app
                    self.refresh(app) { tell(isRight($0) ? $0 : same) }
                }
            }
        }
    }
}
