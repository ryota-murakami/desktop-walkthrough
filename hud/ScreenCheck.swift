// The HUD program's windowless modes for `dw act` (issue 244): what lies over the windows a demonstration needs, and
// the way out of full screen for one of them. They start no HUD, open no window and touch no state folder:
// {@link runEditorModeIfAsked} calls them before anything else, and they end the process.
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

/// The places in a window where {@link coveringWindows} asks what is there: the middles of 12 × 12 equal parts, so
/// that no place lies on an edge or in a rounded corner.
func placesToLook(in frame: CGRect) -> [CGPoint] {
    let parts = 12
    return (0..<parts * parts).map { index in
        CGPoint(x: frame.minX + frame.width * (CGFloat(index % parts) + 0.5) / CGFloat(parts),
                y: frame.minY + frame.height * (CGFloat(index / parts) + 0.5) / CGFloat(parts))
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
/// `{"id", "onScreen", "pid", "x", "y", "width", "height", "over": [{"id", "app", "pid", "layer", "share"}]}`. The second form
/// names a window of the HUD, which no list of `dw` holds, by its process and frame. Points from the top-left corner.
func printWindowsOver(_ targets: [String]) -> Int32 {
    // Without an application the window lookup answers 0. This process ends before main starts AppKit
    NSApplication.shared.setActivationPolicy(.prohibited)
    guard let primary = NSScreen.screens.first else { return 1 }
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
    return windows.first {
        $0.pid == pid && abs($0.frame.minX - frame[0]) <= 2 && abs($0.frame.minY - frame[1]) <= 2
            && abs($0.frame.width - frame[2]) <= 2 && abs($0.frame.height - frame[3]) <= 2
    }?.number ?? 0
}

/// `StatusHUD --leave-full-screen <w-ID> <pid>`: take the focused window of that app out of full screen and wait until it
/// stands on a desktop again. Prints `left` when it did. Exit 0 also when it was not in full screen, 1 when it stays.
///
/// Why it exists: a window in full screen fills a Space of its own and takes no frame, and agent-desktop has no command
/// for it. The user may have watched something in the very window the demonstration needs. Called by `dw act` right
/// after it brought the window to the front, so the focused window is the one meant.
func leaveFullScreen(window number: Int, pid: pid_t) -> Int32 {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 2)
    var value: AnyObject?
    guard AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute as CFString, &value) == .success, let value else { return 1 }
    let window = value as! AXUIElement
    func isFullScreen() -> Bool {
        var state: AnyObject?
        // An app that does not know the attribute has no window in full screen
        guard AXUIElementCopyAttributeValue(window, "AXFullScreen" as CFString, &state) == .success else { return false }
        return (state as? Bool) == true
    }
    guard isFullScreen() else { return 0 }
    let frame = { windowsOnScreen().first { $0.number == number }?.frame }
    let before = frame()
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
