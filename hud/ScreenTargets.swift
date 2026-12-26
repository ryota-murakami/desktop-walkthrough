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
}

/// How a target can be missing.
enum ScreenTargetMiss: String, Error { case notFound, outOfView }

enum ScreenTargets {
    /// The most elements a search by name reads, and the most time it takes.
    static let mostElements = 3000, longestSearch = 1.0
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
        if role == kAXStaticTextRole, let text = found[4] as? String { names.append(text) }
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
    private static func element(of window: Window) -> AXUIElement? {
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

    /// The element with an accessibility name in a window: the `nth` in view in reading order, else the `nth` of all.
    ///
    /// @param number - The window; nil for the frontmost one.
    /// @returns The target, or why there is none with up to three names like it.
    static func find(_ name: String, nth: Int, in number: Int?) -> Result<ScreenTarget, Missing> {
        let windows = windows()
        guard let window = number.map({ n in windows.first { $0.number == n } }) ?? windows.first, let root = element(of: window) else {
            return .failure(Missing(miss: .notFound, near: []))
        }
        let began = CFAbsoluteTimeGetCurrent()
        var queue = [root], next = 0, matches: [Seen] = [], names: Set<String> = []
        while next < queue.count, next < mostElements, CFAbsoluteTimeGetCurrent() - began < longestSearch {
            defer { next += 1 }
            guard let seen = look(queue[next]) else { continue }
            queue.append(contentsOf: seen.children)
            guard seen.frame != nil else { continue }
            if seen.names.contains(name) { matches.append(seen) } else { names.formUnion(seen.names.filter { $0.count <= 60 }) }
        }
        // A button and the text in it have one name: the outer one is meant
        let outer = matches.filter { inner in
            !matches.contains { $0.element != inner.element && $0.frame != inner.frame && $0.frame?.contains(inner.frame ?? .null) == true }
        }
        let inOrder = outer.sorted { one, other in
            guard let a = one.frame, let b = other.frame else { return false }
            return abs(a.minY - b.minY) > 4 ? a.minY < b.minY : a.minX < b.minX
        }
        let inView = inOrder.filter { isInView($0.element, $0.frame ?? .null, window.frame) }
        let chosen = inView.count >= nth ? inView[nth - 1] : inOrder.count >= nth ? inOrder[nth - 1] : nil
        guard let chosen, let frame = chosen.frame else {
            return .failure(Missing(miss: .notFound, near: AnnotationRule.near(name, among: names)))
        }
        return .success(ScreenTarget(window: window.number, title: window.title, pid: window.pid, element: chosen.element, role: chosen.role,
                                     name: name, part: nil, frame: frame))
    }

    struct Missing: Error { let miss: ScreenTargetMiss, near: [String] }

    /// What lies at a place: the element at its middle, and the place in it.
    static func at(_ place: CGRect) -> ScreenTarget? {
        guard let window = windows().first(where: { $0.frame.contains(CGPoint(x: place.midX, y: place.midY)) }) else { return nil }
        let app = AXUIElementCreateApplication(window.pid)
        AXUIElementSetMessagingTimeout(app, 0.5)
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(app, Float(place.midX), Float(place.midY), &hit) == .success, let hit, let seen = look(hit),
              let frame = seen.frame else {
            return ScreenTarget(window: window.number, title: window.title, pid: window.pid, element: nil, role: "", name: "",
                                part: place.offsetBy(dx: -window.frame.minX, dy: -window.frame.minY), frame: place)
        }
        return ScreenTarget(window: window.number, title: window.title, pid: window.pid, element: hit, role: seen.role, name: seen.names.first ?? "",
                            part: place.offsetBy(dx: -frame.minX, dy: -frame.minY), frame: place)
    }

    // MARK: looking again

    /// Where a target is now.
    ///
    /// Called ten times a second for each Annotation that is out, off the main thread: an app can take its time to answer.
    static func look(at target: ScreenTarget) -> AnnotationLookResult {
        let windows = windows()
        guard let position = windows.firstIndex(where: { $0.number == target.window }) else {
            // On another Space it comes back; closed or in the Dock it is gone
            let isThere = (CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(target.window)) as? [[String: Any]])?.isEmpty == false
            let window = target.element.flatMap { axValue($0, kAXWindowAttribute) }
            let isMinimized = window.map { CFGetTypeID($0) == AXUIElementGetTypeID() && axValue($0 as! AXUIElement, kAXMinimizedAttribute) as? Bool == true } ?? false
            return isThere && !isMinimized ? .covered : .gone
        }
        let window = windows[position]
        let place: CGRect
        if let element = target.element {
            guard let seen = look(element), seen.role == target.role, target.name.isEmpty || seen.names.contains(target.name), let frame = seen.frame else { return .gone }
            place = target.part.map { $0.offsetBy(dx: frame.minX, dy: frame.minY) } ?? frame
            guard isInView(element, place, window.frame) else { return .outOfView }
        } else {
            // Nothing named: the same window with the same title
            guard window.title == target.title, let part = target.part else { return .gone }
            place = part.offsetBy(dx: window.frame.minX, dy: window.frame.minY)
        }
        let rest = AnnotationRule.rest(on: place)
        return windows[..<position].contains { $0.frame.contains(rest) } ? .covered : .at(place)
    }

    /// Whether the middle of a place lies in its window and in every scroll area around it.
    private static func isInView(_ element: AXUIElement, _ place: CGRect, _ window: CGRect) -> Bool {
        guard !place.isNull else { return false }
        // Of a target higher or wider than its view the part in view counts
        let shown = area(around: element).map { place.intersection($0) } ?? place, inWindow = shown.intersection(window)
        return !inWindow.isNull && inWindow.width >= min(place.width, 8) && inWindow.height >= min(place.height, 8)
            && (place.height > window.height / 2 || inWindow.height >= place.height / 2)
    }

    /// The view of the nearest scroll area or web page around an element.
    private static func area(around element: AXUIElement) -> CGRect? { scroller(of: element)?.view }

    private static func scroller(of element: AXUIElement) -> (element: AXUIElement, view: CGRect)? {
        var parent = axValue(element, kAXParentAttribute)
        for _ in 0..<40 {
            guard let found = parent, CFGetTypeID(found) == AXUIElementGetTypeID() else { return nil }
            let holder = found as! AXUIElement
            guard let seen = look(holder) else { return nil }
            if seen.role == kAXScrollAreaRole, let view = seen.frame { return (holder, view) }
            if seen.role == kAXWindowRole { return nil }
            parent = axValue(holder, kAXParentAttribute)
        }
        return nil
    }

    // MARK: scrolling

    /// Scroll a target to the middle of its view, softly.
    ///
    /// Why wheel events: a page scrolls with them as under the user's fingers, and sent to the app alone they leave the
    /// user's pointer where it is. An app that ignores them is asked by accessibility, which jumps in one frame.
    /// Called off the main thread, only for the user's own question or inside an approved Demonstration.
    ///
    /// @returns Where the target is then; nil when it could not be brought into view.
    static func scrollIntoView(_ target: ScreenTarget) -> CGRect? {
        guard let element = target.element, let scroller = scroller(of: element) else { return nil }
        let view = scroller.view
        func place() -> CGRect? { look(element)?.frame.map { frame in target.part.map { $0.offsetBy(dx: frame.minX, dy: frame.minY) } ?? frame } }
        guard var at = place() else { return nil }
        var isIgnored = false
        // A long way takes more than one go: a page can load more as it scrolls
        for _ in 0..<4 {
            let way = at.midY - view.midY
            guard abs(way) > view.height * 0.1 else { break }
            let before = at
            var sent = 0.0
            for step in 1...10 {
                let due = Double(way) * AnnotationRule.smooth(Double(step) / 10)
                let wheel = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: Int32((sent - due).rounded()), wheel2: 0, wheel3: 0)
                wheel?.location = CGPoint(x: view.midX, y: view.midY)
                wheel?.postToPid(target.pid)
                sent = due
                usleep(25_000)
                if step == 3, let now = place(), abs(now.minY - before.minY) < 1 { isIgnored = true; break }
            }
            usleep(60_000)
            guard let now = place() else { return nil }
            at = now
            // The end of the page, or an app that takes no wheel from another one
            if isIgnored || abs(now.minY - before.minY) < 1 { break }
        }
        if isIgnored {
            AXUIElementPerformAction(element, "AXScrollToVisible" as CFString)
            usleep(120_000)
            guard let now = place() else { return nil }
            at = now
        }
        return isInView(element, at, view) ? at : nil
    }
}
