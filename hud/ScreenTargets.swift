// What an Annotation points at in another app (issue 319): found by its accessibility name or by a place, looked at again
// while the Annotation stands beside it, and scrolled into view. Only reads and wheel events: nothing is clicked, no focus
// moves, and the user's pointer stays where it is.
import AppKit
import ApplicationServices

/// A thing in a window of another app, held so that it can be looked at again.
///
/// Why it exists: in the recording of Skydive a text stayed for 47 seconds over seven pages it said nothing about. An
/// Annotation goes with what it is about: the element is gone, is another one now or is out of view, so is the Annotation.
struct ScreenTarget {
    /// Its window, as the window server and agent-desktop number it.
    let window: Int
    let title: String
    let pid: pid_t
    /// nil for a place where accessibility names nothing (a drawing): then the window alone decides.
    let element: AXUIElement?
    let role: String
    let name: String
    /// The place inside the element that is meant, from the element's top left; the whole element without one.
    let part: CGRect?
    /// Where it is, in screen points from the top left.
    var frame: CGRect
    /// What scrolls around it, for a thing on a web page. A browser gives new places only every half second while the page
    /// scrolls, so the stage counts the user's scrolling itself meanwhile ({@link AnnotationStage.scrolled}).
    var page: CGRect?
    /// Texts and buttons around it, which words beside it leave free where they can.
    var around: [CGRect] = []
}

/// How a target can be missing.
///
/// `gone`: it was on the list that the answer was written from, and is not on the screen any more.
/// `asleep`: nobody knows yet, as the app has not said what is on its page. Another try some seconds later finds out.
enum ScreenTargetMiss: String, Error { case notFound, asleep, outOfView, gone }

enum ScreenTargets {
    /// The most elements a search by name reads, and the most time it takes.
    static let mostElements = 3000, longestSearch = 1.0
    /// The pages of apps that draw with Chromium and say nothing yet.
    private static let waits = PageWaits()
    private static let read: [String] = [
        kAXRoleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute, kAXValueAttribute,
        kAXPositionAttribute, kAXSizeAttribute, kAXChildrenAttribute,
    ]

    /// One element as a search reads it.
    private struct Seen {
        let element: AXUIElement
        let role: String
        let names: [String]
        let frame: CGRect?
        let children: [AXUIElement]
    }

    /// Every attribute in one call to the app: a call for each costs a walk of a window its second.
    private static func look(_ element: AXUIElement) -> Seen? {
        var values: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(element, read as CFArray, [], &values) == .success,
              let found = values as? [AnyObject], found.count == read.count else { return nil }
        let role = found[0] as? String ?? ""
        var names = found[1...3].compactMap { $0 as? String }
        // A field's contents are what the user wrote, never its name
        if role == kAXStaticTextRole || role == "AXHeading", let text = found[4] as? String { names.append(text) }
        return Seen(element: element, role: role, names: names.filter { !$0.isEmpty }, frame: rect(found[5], found[6]),
                    children: found[7] as? [AXUIElement] ?? [])
    }

    private static func rect(_ position: AnyObject, _ size: AnyObject) -> CGRect? {
        guard CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
        var origin = CGPoint.zero, extent = CGSize.zero
        guard AXValueGetValue(position as! AXValue, .cgPoint, &origin), AXValueGetValue(size as! AXValue, .cgSize, &extent),
              extent.width > 0, extent.height > 0 else { return nil }
        return CGRect(origin: origin, size: extent)
    }

    // MARK: windows

    /// An ordinary window on the Space in sight.
    struct Window { let number: Int, pid: pid_t, frame: CGRect, title: String }

    /// The ordinary windows of other apps in sight, front to back.
    static func windows() -> [Window] {
        let me = ProcessInfo.processInfo.processIdentifier
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
        return list.compactMap { info in
            guard (info[kCGWindowLayer as String] as? NSNumber)?.intValue == 0, let pid = (info[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value, pid != me,
                  let number = (info[kCGWindowNumber as String] as? NSNumber)?.intValue,
                  let bounds = (info[kCGWindowBounds as String] as? NSDictionary).flatMap({ CGRect(dictionaryRepresentation: $0) }) else { return nil }
            return Window(number: number, pid: pid, frame: bounds, title: info[kCGWindowName as String] as? String ?? "")
        }
    }

    /// The accessibility element of a window: the one of its app that lies exactly there.
    static func element(of window: Window) -> AXUIElement? {
        let app = AXUIElementCreateApplication(window.pid)
        AXUIElementSetMessagingTimeout(app, 1)
        guard let all = axValue(app, kAXWindowsAttribute) as? [AXUIElement] else { return nil }
        return all.first { candidate in
            guard let frame = look(candidate)?.frame else { return false }
            return abs(frame.minX - window.frame.minX) < 2 && abs(frame.minY - window.frame.minY) < 2
                && abs(frame.width - window.frame.width) < 2 && abs(frame.height - window.frame.height) < 2
        }
    }

    // MARK: finding

    /// A name to look for, and which of the elements that have it is meant.
    struct Wanted { let name: String, nth: Int }

    /// Find the elements with these accessibility names, each the `nth` in view in reading order, else the `nth` of all.
    ///
    /// Why it takes several: a script asks for the names after its first one before the first words are out, and a search for
    /// each read the whole window again (issue 394). Each gets what a search for it alone would give.
    ///
    /// @param number - The window to look in. Without one the windows of the app in front are searched from front to back, as
    ///   a small one (a message, a panel) often lies over the one that is meant, then those of the other apps.
    /// @param tell - Gets each name's place in `wanted` with its target, or why there is none with up to three names like it. A
    ///   name in view is told as soon as a look finds it: one that is not there takes the time of five windows, and the wait for a page.
    ///
    /// @example
    /// ```swift
    /// ScreenTargets.find([.init(name: "Save", nth: 1), .init(name: "Close", nth: 2)], in: nil) { index, result in … }
    /// ```
    static func find(_ wanted: [Wanted], in number: Int?, tell: (Int, Result<ScreenTarget, Missing>) -> Void) {
        let all = windows(), front = NSWorkspace.shared.frontmostApplication?.processIdentifier
        let windows = number.map { n in all.filter { $0.number == n } } ?? (all.filter { $0.pid == front } + all.filter { $0.pid != front })
        var open = Array(wanted.indices), seen: [Seen] = [], outOfView: [Int: ScreenTarget] = [:], asleep: Set<Int> = [], left = PageWaits.longest
        for window in windows.prefix(5) where !open.isEmpty {
            guard let root = element(of: window) else { continue }
            /// Tell the names that a look at the window found in view, and keep the others for the windows behind it.
            func settle(_ found: Search) {
                open.removeAll { index in
                    guard let (target, isInView) = choose(wanted[index], of: found.matches(wanted[index].name), in: window, texts: found.texts) else { return false }
                    if isInView { tell(index, .success(target)) } else { outOfView[index] = outOfView[index] ?? target }
                    return isInView
                }
            }
            let first = search(root), missing = open.filter { first.matches(wanted[$0].name).isEmpty }
            seen += first.named
            settle(first)
            // A look that finds the page goes there too: a window that was given up may say nothing again, as its next page loads
            guard isChromium(window.pid) else { continue }
            let names = Set(missing.map { wanted[$0].name })
            let last = waits.look(at: window.number, left: &left, first: first.look(for: names), ask: { ask(window.pid) }, again: {
                // One that is there now does not wait for the others
                let found = search(root)
                settle(found)
                return found.look(for: names)
            })
            guard !missing.isEmpty else { continue }
            seen += last.found.named
            // The page still says nothing: a name that is missing may be on it all the same
            if !last.hasPage, waits.isWorthAWait(window.number) { asleep.formUnion(missing.filter { last.found.matches(wanted[$0].name).isEmpty }) }
        }
        for index in open {
            if let target = outOfView[index] { tell(index, .success(target)); continue }
            let name = wanted[index].name, names = Set(seen.lazy.filter { !$0.names.contains(name) }.flatMap(\.names).filter { $0.count <= 60 })
            tell(index, .failure(Missing(miss: asleep.contains(index) ? .asleep : .notFound, near: AnnotationRule.near(name, among: names))))
        }
    }

    /// The element that is meant among those of a window with one name, and whether it is in view.
    private static func choose(_ wanted: Wanted, of matches: [Seen], in window: Window, texts: [CGRect]) -> (target: ScreenTarget, isInView: Bool)? {
        // A button and the text in it have one name: the outer one is meant
        let outer = matches.filter { inner in
            !matches.contains { $0.element != inner.element && $0.frame != inner.frame && $0.frame?.contains(inner.frame ?? .null) == true }
        }
        let inOrder = outer.sorted { one, other in
            guard let a = one.frame, let b = other.frame else { return false }
            return abs(a.minY - b.minY) > 4 ? a.minY < b.minY : a.minX < b.minX
        }
        let inView = inOrder.filter { isInView($0.element, $0.frame ?? .null, window.frame) }, nth = wanted.nth
        guard let chosen = inView.count >= nth ? inView[nth - 1] : inOrder.count >= nth ? inOrder[nth - 1] : nil, let frame = chosen.frame else { return nil }
        let target = ScreenTarget(window: window.number, title: window.title, pid: window.pid, element: chosen.element, role: chosen.role,
                                  name: wanted.name, part: nil, frame: frame, page: page(around: chosen.element),
                                  around: texts.filter { $0 != frame && !$0.contains(frame) && !frame.contains($0) && $0.intersects(frame.insetBy(dx: -640, dy: -240)) })
        return (target, inView.count >= nth)
    }

    /// What a search of a window found.
    private struct Search {
        /// Its elements that have a name and a place.
        var named: [Seen] = []
        /// Where its texts and buttons are.
        var texts: [CGRect] = []
        /// How many elements were read, and whether a web page among them says what is on it.
        var count = 0, hasPage = false

        func matches(_ name: String) -> [Seen] { named.filter { $0.names.contains(name) } }

        /// The search as {@link PageWaits} takes it: what is looked for is there once every name is.
        func look(for names: Set<String>) -> PageLook<Search> {
            PageLook(found: self, isThere: names.allSatisfy { name in named.contains { $0.names.contains(name) } }, hasPage: hasPage, count: count)
        }
    }

    /// Read a window's elements, those near its top first.
    private static func search(_ root: AXUIElement) -> Search {
        let began = CFAbsoluteTimeGetCurrent()
        var queue = [root], next = 0, found = Search()
        while next < queue.count, next < mostElements, CFAbsoluteTimeGetCurrent() - began < longestSearch {
            defer { next += 1 }
            guard let seen = look(queue[next]) else { continue }
            queue.append(contentsOf: seen.children)
            if seen.role == "AXWebArea", !seen.children.isEmpty { found.hasPage = true }
            // The window itself has the name of its document
            guard next > 0, let frame = seen.frame else { continue }
            // A line of text or a control, not a paragraph's box or a whole list
            if words.contains(seen.role), frame.height >= 6, frame.height <= 80 { found.texts.append(frame) }
            if !seen.names.isEmpty { found.named.append(seen) }
        }
        found.count = next
        return found
    }

    /// Roles that show the user something to read or to press.
    private static let words: Set<String> = [
        kAXStaticTextRole, kAXButtonRole, "AXLink", kAXTextFieldRole, kAXCheckBoxRole, kAXRadioButtonRole, kAXPopUpButtonRole, kAXMenuButtonRole, "AXHeading",
    ]

    /// When each app was asked last. Only touched under its lock: the stage and the snapshot ask on queues of their own.
    private static var asked: [pid_t: TimeInterval] = [:]
    private static var chromium: [pid_t: Bool] = [:]
    private static let askedLock = NSLock()

    /// Ask an app that draws with Chromium to tell what is on its page. Electron listens to the first attribute, Chrome to the
    /// second, though it answers that it does not know it.
    ///
    /// Also again: one that was still starting when it was asked forgets it. Not more often than every five seconds: Chrome
    /// begins two seconds after it was asked last, and an ask in between starts them over.
    static func ask(_ pid: pid_t) {
        let now = ProcessInfo.processInfo.systemUptime
        guard askedLock.withLock({
            guard now - (asked[pid] ?? -10) > 5 else { return false }
            asked[pid] = now
            return true
        }) else { return }
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    }

    /// Whether an app draws with Chromium. Every one of them carries this helper, whatever its framework is called.
    static func isChromium(_ pid: pid_t) -> Bool {
        if let known = askedLock.withLock({ chromium[pid] }) { return known }
        guard let bundle = NSRunningApplication(processIdentifier: pid)?.bundleURL else { return false }
        let frameworks = bundle.appendingPathComponent("Contents/Frameworks")
        let names = (try? FileManager.default.contentsOfDirectory(atPath: frameworks.path)) ?? []
        let isOne = names.contains { exists("\(frameworks.path)/\($0)/Helpers/chrome_crashpad_handler") }
        askedLock.withLock { chromium[pid] = isOne }
        return isOne
    }

    struct Missing: Error { let miss: ScreenTargetMiss, near: [String] }

    /// What lies at a place: the element at the point that is meant, and the place in it.
    static func at(_ place: CGRect, point: CGPoint) -> ScreenTarget? {
        guard let window = windows().first(where: { $0.frame.contains(point) }) else { return nil }
        let app = AXUIElementCreateApplication(window.pid)
        AXUIElementSetMessagingTimeout(app, 0.5)
        func hit() -> Seen? {
            var element: AXUIElement?
            guard AXUIElementCopyElementAtPosition(app, Float(point.x), Float(point.y), &element) == .success else { return nil }
            return element.flatMap(look)
        }
        /// The same with what its page says. A thing that holds others says nothing about what the user sees there.
        func hit(in root: AXUIElement) -> PageLook<Seen?> {
            let page = search(root), seen = hit()
            return PageLook(found: seen, isThere: seen.map { !holders.contains($0.role) } ?? false, hasPage: page.hasPage, count: page.count)
        }
        var seen = hit()
        // A page that has not told yet what is in it: the element found now would be another one a moment later
        if let role = seen?.role, holders.contains(role), isChromium(window.pid), let root = element(of: window) {
            var left = PageWaits.longest
            seen = waits.look(at: window.number, left: &left, first: hit(in: root), ask: { ask(window.pid) }, again: { hit(in: root) }).found
        }
        guard let seen, let frame = seen.frame else {
            return ScreenTarget(window: window.number, title: window.title, pid: window.pid, element: nil, role: "", name: "",
                                part: place.offsetBy(dx: -window.frame.minX, dy: -window.frame.minY), frame: place)
        }
        return ScreenTarget(window: window.number, title: window.title, pid: window.pid, element: seen.element, role: seen.role, name: seen.names.first ?? "",
                            part: place.offsetBy(dx: -frame.minX, dy: -frame.minY), frame: place, page: page(around: seen.element))
    }

    /// Roles that say nothing about what the user sees at a place.
    private static let holders: Set<String> = [kAXWindowRole, kAXGroupRole, kAXScrollAreaRole, "AXWebArea", kAXUnknownRole, ""]

    // MARK: looking again

    /// Where a target is now.
    ///
    /// Called ten times a second for each Annotation that is out, off the main thread: an app can take its time to answer.
    ///
    /// @returns Also the page it is on, as far as that is in view: it moves with its window.
    static func look(at target: ScreenTarget) -> (result: AnnotationLookResult, page: CGRect?) {
        let windows = windows()
        guard let position = windows.firstIndex(where: { $0.number == target.window }) else {
            // On another Space it comes back; closed or in the Dock it is gone
            let isThere = (CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(target.window)) as? [[String: Any]])?.isEmpty == false
            let window = target.element.flatMap { axValue($0, kAXWindowAttribute) }
            let isMinimized = window.map { CFGetTypeID($0) == AXUIElementGetTypeID() && axValue($0 as! AXUIElement, kAXMinimizedAttribute) as? Bool == true } ?? false
            return (isThere && !isMinimized ? .covered : .gone, nil)
        }
        let window = windows[position]
        let place: CGRect
        var page: CGRect?
        if let element = target.element {
            guard let seen = look(element), seen.role == target.role, target.name.isEmpty || seen.names.contains(where: { ScreenElementsRule.lasting($0) == ScreenElementsRule.lasting(target.name) }), let frame = seen.frame else { return (.gone, nil) }
            place = target.part.map { $0.offsetBy(dx: frame.minX, dy: frame.minY) } ?? frame
            // A browser cuts a place at the edge of its page: half of it is left, or a strip of a point
            let scroller = scroller(of: element)
            page = scroller.flatMap { $0.isPage ? $0.view : nil }
            guard isInView(place, scroller?.view, window.frame), target.part != nil || frame.height >= target.frame.height / 2 else { return (.outOfView, page) }
        } else {
            // Nothing named: the same window with the same title
            guard window.title == target.title, let part = target.part else { return (.gone, nil) }
            place = part.offsetBy(dx: window.frame.minX, dy: window.frame.minY)
        }
        let rest = AnnotationRule.rest(on: place)
        return (windows[..<position].contains { $0.frame.contains(rest) } ? .covered : .at(place), page)
    }

    /// Whether a place, or enough of it, lies in its window and in the scroll area around it.
    private static func isInView(_ element: AXUIElement, _ place: CGRect, _ window: CGRect) -> Bool {
        isInView(place, scroller(of: element)?.view, window)
    }

    private static func isInView(_ place: CGRect, _ view: CGRect?, _ window: CGRect) -> Bool {
        guard !place.isNull, place.width >= 2, place.height >= 2 else { return false }
        // Of a target higher or wider than its view the part in view counts
        let shown = view.map { place.intersection($0) } ?? place, inWindow = shown.intersection(window)
        return !inWindow.isNull && inWindow.width >= min(place.width, 8) && inWindow.height >= min(place.height, 8)
            && (place.height > window.height / 2 || inWindow.height >= place.height / 2)
    }

    /// The nearest scroll area around an element, and whether what scrolls in it is a web page.
    private static func scroller(of element: AXUIElement) -> (element: AXUIElement, view: CGRect, isPage: Bool)? {
        var parent = axValue(element, kAXParentAttribute), isPage = false
        for _ in 0..<60 {
            guard let found = parent, CFGetTypeID(found) == AXUIElementGetTypeID() else { return nil }
            let holder = found as! AXUIElement
            guard let seen = look(holder) else { return nil }
            if seen.role == "AXWebArea" { isPage = true }
            if seen.role == kAXScrollAreaRole, let view = seen.frame { return (holder, view, isPage) }
            if seen.role == kAXWindowRole { return nil }
            parent = axValue(holder, kAXParentAttribute)
        }
        return nil
    }

    static func page(around element: AXUIElement) -> CGRect? {
        scroller(of: element).flatMap { $0.isPage ? $0.view : nil }
    }

    /// Where a thing that is out of view would come from: a small place at that edge of what scrolls around it.
    static func edge(of target: ScreenTarget) -> CGRect? {
        guard let element = target.element, let frame = look(element)?.frame ?? Optional(target.frame),
              let view = scroller(of: element)?.view ?? windows().first(where: { $0.number == target.window })?.frame else { return nil }
        let x = min(max(frame.midX, view.minX + 16), view.maxX - 16), isBelow = frame.midY >= view.midY
        return CGRect(x: x - 12, y: isBelow ? view.maxY - 24 : view.minY, width: 24, height: 24)
    }

    // MARK: scrolling

    /// Scroll a target to the middle of its view, softly.
    ///
    /// Why three ways (tried on 2026-12-27 in Chrome, System Settings and VS Code): wheel events sent to an app alone
    /// (`postToPid`) moved nothing in any of them. A scroll area of AppKit has a scroll bar whose value can be set, which
    /// needs no event. A browser has none: there the wheel turns at the place of the pointer, which goes back afterwards. What
    /// is left is asked by accessibility, which jumps in one frame.
    /// Called off the main thread: for a script only inside a Demonstration, for a Side answer only outside one.
    ///
    /// @param mayGoOn - Asked before each step: Stop or a Demonstration may come while the page moves.
    /// @param planned - Called before the scroll when it is known where the target will stand, so that the pointer and the dot
    ///   set off with it: a browser says the new place up to half a second after the scroll.
    /// @returns Where the target is then; nil when it could not be brought into view.
    static func scrollIntoView(_ target: ScreenTarget, while mayGoOn: () -> Bool, planned: (CGRect) -> Void = { _ in }) -> CGRect? {
        guard let element = target.element, let scroller = scroller(of: element) else { return nil }
        let view = scroller.view
        func place() -> CGRect? { look(element)?.frame.map { frame in target.part.map { $0.offsetBy(dx: frame.minX, dy: frame.minY) } ?? frame } }
        guard let cut = place() else { return nil }
        var hasScrolled = false
        if let bar = axValue(scroller.element, kAXVerticalScrollBarAttribute), CFGetTypeID(bar) == AXUIElementGetTypeID() {
            if abs(cut.midY - view.midY) > view.height * 0.1 {
                turn(bar as! AXUIElement, by: cut.midY - view.midY, while: mayGoOn, { place()?.midY }) { way in planned(cut.offsetBy(dx: 0, dy: -way)) }
                hasScrolled = true
            }
        } else if let start = scroller.isPage ? wholePlace(element, cut: cut) : (cut, true), let point = free(view, of: target.window) {
            let way = start.place.midY - view.midY
            if abs(way) > view.height * 0.1 {
                // Near the page's end nobody knows how far it goes
                if start.isSure, !isNearEnd(element, way: way, view: view) { planned(start.place.offsetBy(dx: 0, dy: -way)) }
                wheel(by: way, at: point, while: mayGoOn)
                hasScrolled = true
            }
        }
        guard mayGoOn() else { return nil }
        var at = hasScrolled ? settled(scroller.isPage, place) : cut
        if at.map({ isInView(element, $0, view) }) != true, mayGoOn() {
            AXUIElementPerformAction(element, "AXScrollToVisible" as CFString)
            usleep(150_000)
            at = settled(scroller.isPage, place)
        }
        return at.flatMap { isInView(element, $0, view) ? $0 : nil }
    }

    /// Whether a page ends before a way is scrolled: its first and its last text say how far it reaches.
    private static func isNearEnd(_ element: AXUIElement, way: CGFloat, view: CGRect) -> Bool {
        var parent: AnyObject? = element
        while let holder = parent, CFGetTypeID(holder) == AXUIElementGetTypeID(), axValue(holder as! AXUIElement, kAXRoleAttribute) as? String != "AXWebArea" {
            parent = axValue(holder as! AXUIElement, kAXParentAttribute)
        }
        guard let page = parent, CFGetTypeID(page) == AXUIElementGetTypeID(),
              let blocks = axValue(page as! AXUIElement, kAXChildrenAttribute) as? [AXUIElement] else { return true }
        guard let edge = way > 0 ? blocks.reversed().prefix(4).lazy.compactMap({ textBounds([$0]) }).first
            : blocks.prefix(4).lazy.compactMap({ textBounds([$0]) }).first else { return true }
        // A page may have a margin of about this much around its text
        return way > 0 ? edge.maxY - way < view.maxY : edge.minY - way > view.minY - 40
    }

    /// The place of a thing on a web page that lies out of view. A browser cuts `AXFrame` at the edge of the page, and gives
    /// the bounds of a text whole. A button or a picture has no text to ask: the texts before and after it say where it is.
    ///
    /// @param cut - The element's place as the browser gives it: how high it stands is lost, not where from left to right.
    /// @returns The place, and whether it is near enough to send the pointer there.
    private static func wholePlace(_ element: AXUIElement, cut: CGRect) -> (place: CGRect, isSure: Bool)? {
        if let own = textBounds([element]) { return (own, true) }
        let before = neighbour(of: element, step: -1), after = neighbour(of: element, step: 1)
        let height = max(cut.height, 24)
        func at(_ middle: CGFloat) -> CGRect { CGRect(x: cut.minX, y: middle - height / 2, width: cut.width, height: height) }
        switch (before, after) {
        case (let before?, let after?):
            // In one line with it, or between two lines. Farther apart nobody knows where between them
            if abs(before.midY - after.midY) < 12 { return (at(before.midY), true) }
            // Right of its label, or a box left of it: in the label's line. What stands under a text begins further left
            if cut.minX >= before.maxX { return (at(before.midY), true) }
            if cut.maxX <= after.minX { return (at(after.midY), true) }
            return (at((before.maxY + after.minY) / 2), after.minY - before.maxY < 90)
        case (let near?, nil), (nil, let near?): return (at(near.midY), false)
        case (nil, nil): return nil
        }
    }

    /// The nearest text before or after an element in its page.
    private static func neighbour(of element: AXUIElement, step: Int) -> CGRect? {
        var child = element
        for _ in 0..<5 {
            guard let parent = axValue(child, kAXParentAttribute), CFGetTypeID(parent) == AXUIElementGetTypeID(),
                  let children = axValue(parent as! AXUIElement, kAXChildrenAttribute) as? [AXUIElement], let own = children.firstIndex(of: child) else { return nil }
            var index = own + step
            while children.indices.contains(index), abs(index - own) <= 4 {
                if let near = textBounds([children[index]]) { return near }
                index += step
            }
            child = parent as! AXUIElement
        }
        return nil
    }

    /// The bounds of the first text in some elements.
    private static func textBounds(_ elements: [AXUIElement]) -> CGRect? {
        var queue = elements, next = 0
        while next < queue.count, next < 20 {
            defer { next += 1 }
            guard let seen = look(queue[next]) else { continue }
            queue += seen.children
            guard seen.role == kAXStaticTextRole, let text = axValue(seen.element, kAXValueAttribute) as? String, !text.isEmpty else { continue }
            var range = CFRange(location: 0, length: (text as NSString).length)
            guard let asked = AXValueCreate(.cfRange, &range) else { continue }
            if let whole = bounds(seen.element, kAXBoundsForRangeParameterizedAttribute, asked) { return whole }
        }
        return nil
    }

    private static func parameterized(_ element: AXUIElement, _ attribute: String, _ parameter: AnyObject) -> AnyObject? {
        var value: AnyObject?
        guard AXUIElementCopyParameterizedAttributeValue(element, attribute as CFString, parameter, &value) == .success else { return nil }
        return value
    }

    private static func bounds(_ element: AXUIElement, _ attribute: String, _ parameter: AnyObject) -> CGRect? {
        guard let value = parameterized(element, attribute, parameter), CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
        var rect = CGRect.zero
        return AXValueGetValue(value as! AXValue, .cgRect, &rect) && rect.width > 0 && rect.height > 0 ? rect : nil
    }

    /// Set a scroll bar step by step. How far a step goes is measured with a first small one.
    ///
    /// @param planned - Called once that is known, with the way the content will go in the end.
    private static func turn(_ bar: AXUIElement, by way: CGFloat, while mayGoOn: () -> Bool, _ middle: () -> CGFloat?, planned: (CGFloat) -> Void) {
        guard let from = (axValue(bar, kAXValueAttribute) as? NSNumber)?.doubleValue, let before = middle(), mayGoOn() else { return }
        func set(_ value: Double) { AXUIElementSetAttributeValue(bar, kAXValueAttribute as CFString, min(max(value, 0), 1) as CFNumber) }
        let first = way > 0 ? 0.01 : -0.01
        set(from + first)
        usleep(20_000)
        guard let after = middle(), abs(after - before) > 0.5 else { return }
        // The end of the content stops it earlier
        let end = min(max(from + first * Double(way / (before - after)), 0), 1)
        planned((before - after) * CGFloat((end - from) / first))
        for step in 1...14 where mayGoOn() {
            set(from + first + (end - from - first) * AnnotationRule.smooth(Double(step) / 14))
            usleep(17_000)
        }
    }

    /// What the HUD's own turns of the wheel carry, so that it does not take them for the user's ({@link AnnotationStage.scrolled}).
    static let ownWheel: Int64 = 0x6477_7363

    /// Turn the wheel in small steps where the pointer is, or carry the pointer there and back.
    private static func wheel(by way: CGFloat, at point: CGPoint, while mayGoOn: () -> Bool) {
        let before = CGEvent(source: nil)?.location ?? point
        var sent = 0.0
        for step in 1...14 {
            // The pointer goes back all the same
            guard mayGoOn() else { break }
            let due = Double(way) * AnnotationRule.smooth(Double(step) / 14)
            let turn = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: Int32((sent - due).rounded()), wheel2: 0, wheel3: 0)
            turn?.location = point
            turn?.setIntegerValueField(.eventSourceUserData, value: ownWheel)
            turn?.post(tap: .cghidEventTap)
            sent += ((due - sent)).rounded()
            usleep(17_000)
        }
        // Somebody who moved it meanwhile keeps it
        if let now = CGEvent(source: nil)?.location, before != point, abs(now.x - point.x) < 2, abs(now.y - point.y) < 2 { CGWarpMouseCursorPosition(before) }
    }

    /// A place in a view where the wheel reaches its window: where the pointer is already, else one that nothing covers.
    private static func free(_ view: CGRect, of window: Int) -> CGPoint? {
        let pointer = CGEvent(source: nil)?.location
        let places = [pointer.flatMap { view.contains($0) ? $0 : nil }].compactMap { $0 }
            + [(0.5, 0.5), (0.5, 0.25), (0.5, 0.75), (0.25, 0.5), (0.75, 0.5)].map { CGPoint(x: view.minX + view.width * $0.0, y: view.minY + view.height * $0.1) }
        return DispatchQueue.main.sync {
            guard let height = NSScreen.main?.frame.maxY else { return nil }
            return places.first { NSWindow.windowNumber(at: NSPoint(x: $0.x, y: height - $0.y), belowWindowWithWindowNumber: 0) == window }
        }
    }

    /// A place that no longer changes. A browser gives the new one up to half a second after the scroll.
    private static func settled(_ isPage: Bool, _ place: () -> CGRect?) -> CGRect? {
        guard isPage else { return place() }
        let first = place()
        for _ in 0..<12 {
            usleep(50_000)
            let now = place()
            if now != first { return now }
        }
        return first
    }
}
