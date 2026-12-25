// The HUD program's windowless modes for `dw act` (issue 244): the way to a window on another desktop, the way out of
// full screen, and what lies over the windows a demonstration needs. They start no HUD, open no window and touch no
// state folder: {@link runEditorModeIfAsked} calls them before anything else, and they end the process.
import AppKit
import ApplicationServices

/// One window as the window server lists it, front to back.
struct ListedWindow: Equatable {
    var number: Int
    var pid: pid_t
    var app: String
    var layer: Int
    var frame: CGRect
}

/// A window that lies over one a demonstration needs, and how much of that one it takes.
struct CoveringWindow: Equatable {
    var number: Int
    /// Percent of the places looked at.
    var share: Int
}

/// The places in a window where {@link coveringWindows} asks what is there: 12 × 12 of them over the whole window, the
/// outer ones 8 pt inside its edges, so that a window that lies over an edge alone is found too.
func placesToLook(in frame: CGRect) -> [CGPoint] {
    let count = 12, inside = frame.insetBy(dx: min(8, frame.width / 2), dy: min(8, frame.height / 2))
    return (0..<count * count).map { index in
        CGPoint(x: inside.minX + inside.width * CGFloat(index % count) / CGFloat(count - 1),
                y: inside.minY + inside.height * CGFloat(index / count) / CGFloat(count - 1))
    }
}

/// The windows that take the user's view of one window, and a click meant for it.
///
/// Why it exists: overlapping frames say too little. A dictation tool or a cursor overlay keeps a see-through window
/// over the whole screen, and no click lands on it: `dw act` would refuse every demonstration. So the window server is
/// asked which window takes a click at each place. One listed below the window counts for nothing: it shows through a
/// part the window leaves empty. Called by {@link printWindowsOver}.
///
/// @param number - The window that should be in view.
/// @param windows - The windows on screen, front to back.
/// @param hit - The number of the window that takes a click at a place (points from the top-left corner); 0 for none.
/// @returns The covering windows, the largest share first; nil when the window is not on screen.
func coveringWindows(over number: Int, among windows: [ListedWindow], hit: (CGPoint) -> Int) -> [CoveringWindow]? {
    guard let own = windows.firstIndex(where: { $0.number == number }) else { return nil }
    let places = placesToLook(in: windows[own].frame)
    var hits: [Int: Int] = [:]
    for place in places {
        let taker = hit(place)
        // In front of it only, by the window server's order
        if windows[..<own].contains(where: { $0.number == taker }) { hits[taker, default: 0] += 1 }
    }
    return hits.map { CoveringWindow(number: $0.key, share: max(1, $0.value * 100 / places.count)) }
        .sorted { ($0.share, $1.number) > ($1.share, $0.number) }
}

/// The windows on screen, front to back. One that is wholly transparent is left out: the HUD conceals its surfaces so.
private func windowsOnScreen() -> [ListedWindow] {
    let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
    return list.compactMap { info in
        guard let number = (info[kCGWindowNumber as String] as? NSNumber)?.intValue,
              let pid = (info[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value,
              let layer = (info[kCGWindowLayer as String] as? NSNumber)?.intValue,
              ((info[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1) > 0,
              let bounds = info[kCGWindowBounds as String] as? NSDictionary,
              let frame = CGRect(dictionaryRepresentation: bounds) else { return nil }
        return ListedWindow(number: number, pid: pid, app: info[kCGWindowOwnerName as String] as? String ?? "", layer: layer, frame: frame)
    }
}

/// `StatusHUD --windows-over <w-ID> | <pid>:<x>,<y>,<width>,<height> …`: one line of JSON per window, in the order given:
/// `{"id", "onScreen", "pid", "x", "y", "width", "height", "over": [{"id", "app", "pid", "layer", "share"}]}`. The
/// second form names a window of the HUD, which no list of `dw` holds, by its process and frame. Points from the
/// top-left corner.
func printWindowsOver(_ targets: [String]) -> Int32 {
    // Without an application the window lookup answers 0. This process ends before main starts AppKit
    NSApplication.shared.setActivationPolicy(.prohibited)
    guard let primary = NSScreen.main else { return 1 }
    let windows = windowsOnScreen()
    for target in targets {
        guard let number = windowNumber(named: target, among: windows) else { return 64 }
        var line: [String: Any] = ["id": target, "onScreen": false]
        if let window = windows.first(where: { $0.number == number }),
           let over = coveringWindows(over: number, among: windows, hit: {
               // AppKit counts from the bottom of the primary display
               NSWindow.windowNumber(at: NSPoint(x: $0.x, y: primary.frame.maxY - $0.y), belowWindowWithWindowNumber: 0)
           }) {
            line["onScreen"] = true
            line["pid"] = Int(window.pid)
            for (key, value) in [("x", window.frame.minX), ("y", window.frame.minY), ("width", window.frame.width), ("height", window.frame.height)] { line[key] = Double(value) }
            line["over"] = over.compactMap { cover -> [String: Any]? in
                guard let window = windows.first(where: { $0.number == cover.number }) else { return nil }
                return ["id": "w-\(cover.number)", "app": window.app, "pid": Int(window.pid), "layer": window.layer, "share": cover.share]
            }
        }
        guard let data = try? JSONSerialization.data(withJSONObject: line, options: [.sortedKeys]) else { return 1 }
        FileHandle.standardOutput.write(data + Data("\n".utf8))
    }
    return 0
}

/// The window a target of `--windows-over` names: 0 when no window on screen has that process and frame, nil when the
/// target reads as neither form.
func windowNumber(named target: String, among windows: [ListedWindow]) -> Int? {
    if target.hasPrefix("w-") { return Int(target.dropFirst(2)).flatMap { $0 > 0 ? $0 : nil } }
    let parts = target.split(separator: ":")
    guard parts.count == 2, let pid = pid_t(parts[0]) else { return nil }
    let frame = parts[1].split(separator: ",").compactMap { Double($0) }
    guard frame.count == 4 else { return nil }
    let place = CGRect(x: frame[0], y: frame[1], width: frame[2], height: frame[3])
    return windows.first { $0.pid == pid && stands($0.frame, at: place) }?.number ?? 0
}

/// Where an app says one of its windows stands, from the top-left corner of the display.
private func axFrame(_ window: AXUIElement) -> CGRect? {
    var origin = CGPoint.zero, extent = CGSize.zero
    guard let position = axValue(window, kAXPositionAttribute), let size = axValue(window, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID(),
          AXValueGetValue(position as! AXValue, .cgPoint, &origin), AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return nil }
    return CGRect(origin: origin, size: extent)
}

/// Whether two frames are the same place within 2 pt.
private func stands(_ frame: CGRect, at place: CGRect) -> Bool {
    abs(frame.minX - place.minX) <= 2 && abs(frame.minY - place.minY) <= 2
        && abs(frame.width - place.width) <= 2 && abs(frame.height - place.height) <= 2
}

/// The accessibility element of a window on screen, by its frame: accessibility knows no window numbers. Of two windows
/// of the app in one place the one with the title is meant, and without a title either, as both are where it is.
/// Nil when no window of the app stands there: an app can count its frames in its own way.
private func axWindow(_ number: Int, titled title: String? = nil, of app: AXUIElement) -> AXUIElement? {
    guard let place = windowsOnScreen().first(where: { $0.number == number })?.frame else { return nil }
    let there = ((axValue(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []).filter { axFrame($0).map { stands($0, at: place) } == true }
    return there.first { title != nil && (axValue($0, kAXTitleAttribute) as? String) == title } ?? there.first
}

/// `StatusHUD --leave-full-screen <w-ID> <pid>`: take that window of the app out of full screen and wait until it stands
/// on a desktop again. Prints `left` when it did. Exit 1 when it stays in full screen, else 0: also for an app that does
/// not answer, whose window `dw act` then finds out of its place.
///
/// Why it exists: a window in full screen fills a Space of its own and takes no frame, and agent-desktop has no command
/// for it. The user may have watched something in the very window the demonstration needs. Called by `dw act` right
/// after it brought the window to the front.
func leaveFullScreen(window number: Int, pid: pid_t) -> Int32 {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 2)
    let frame = { windowsOnScreen().first { $0.number == number }?.frame }
    // Without a match by its frame: the window that has the focus, as it was just brought to the front
    guard let before = frame(),
          let window = axWindow(number, of: app) ?? axValue(app, kAXFocusedWindowAttribute).map({ $0 as! AXUIElement }) else { return 0 }
    // An app that does not know the attribute has no window in full screen
    let isFullScreen = { (axValue(window, "AXFullScreen") as? Bool) == true }
    guard isFullScreen() else { return 0 }
    guard AXUIElementSetAttributeValue(window, "AXFullScreen" as CFString, kCFBooleanFalse) == .success else { return 1 }
    // The Space slides away while the window shrinks: a frame that stands still for 0.3 s and is another one than before
    var last: CGRect?, still = 0
    for _ in 0..<50 {
        usleep(100_000)
        let now = frame()
        still = now != nil && now == last ? still + 1 : 0
        last = now
        if still >= 3, now != before, !isFullScreen() { print("left"); return 0 }
    }
    return 1
}

/// `StatusHUD --raise-window <w-ID> <pid> <title>`: put that window over every other one but the window that has the
/// keyboard, and leave the keyboard there. Exit 1 when the app has no such window on this desktop.
///
/// Why it exists: bringing an app to the front brings all of its windows, and another window of the left one's app then
/// lies over the right one. Bringing the right one's app forward would do the same to the left. Called by `dw act`.
func raiseWindow(_ number: Int, pid: pid_t, title: String) -> Int32 {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 2)
    guard let window = axWindow(number, titled: title, of: app) else { return 1 }
    return AXUIElementPerformAction(window, kAXRaiseAction as CFString) == .success ? 0 : 1
}

/// Which item of an app's Window menu shows the window with a title.
///
/// @param title - The window's title as the window server has it.
/// @param items - The titles of the menu's items, from the top.
/// @returns The item's place; nil when none has the title, or two do: which of them is meant cannot be told.
func windowMenuItem(for title: String, among items: [String]) -> Int? {
    let named = items.indices.filter { items[$0] == title }
    return title.isEmpty || named.count != 1 ? nil : named[0]
}

/// `StatusHUD --show-window <pid> <title>`: bring that process to the front and choose the window in its Window menu,
/// which also goes to the window's desktop. Exit 0 when the menu had the window, else 1: the process is in front then,
/// with a window of its choice.
///
/// Why it exists: accessibility gives no window of another desktop, so agent-desktop cannot focus one, and the Dock knows
/// apps by name alone. Two Chrome processes, the user's and the demonstration's, have two icons of one name, and the
/// first one is the user's. The menu belongs to the process. Called by `bringToFront` of `dw`, for `dw act` and `dw front`.
func showWindow(pid: pid_t, title: String) -> Int32 {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 2)
    AXUIElementSetAttributeValue(app, "AXFrontmost" as CFString, kCFBooleanTrue)
    let children = { (element: AXUIElement) in (axValue(element, kAXChildrenAttribute) as? [AXUIElement]) ?? [] }
    let name = { (element: AXUIElement) in (axValue(element, kAXTitleAttribute) as? String) ?? "" }
    // Only the Window menu: Chrome's Tab and History menus have the same titles and would open something else
    guard let bar = axValue(app, kAXMenuBarAttribute),
          let menu = children(bar as! AXUIElement).first(where: { name($0) == "Window" }).flatMap({ children($0).first }) else { return 1 }
    let items = children(menu)
    guard let item = windowMenuItem(for: title, among: items.map(name)) else { return 1 }
    return AXUIElementPerformAction(items[item], kAXPressAction as CFString) == .success ? 0 : 1
}
