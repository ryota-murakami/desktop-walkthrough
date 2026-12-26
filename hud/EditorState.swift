// The HUD program's windowless modes for `dw click-xy` and `dw code`: what an IDE's window says about its
// editors through accessibility, and the rectangle of a selection read from a capture of the window. The modes of
// `dw act` are in ScreenCheck.swift.
// They start no HUD, open no window and touch no state folder: hud/main.swift calls
// {@link runEditorModeIfAsked} before anything else, and it ends the process when it ran a mode.
import AppKit
import ApplicationServices

/// Run a windowless mode when the first argument asks for one, and end the process.
///
/// - `StatusHUD --element-at <x> <y> <w-ID> <pid>`: print the AX name under the screen point for
///   `dw click-xy --expect`. Exit 1 when AX cannot name the element or 2 when the
///   element cannot be tied to the focused window at that point.
/// - `StatusHUD --editor-state <pid> [<title>]`: one line of JSON about the front window of that app, or about its
///   window with that title when one is given (another window of the app may be in front by now): the role
///   of the focused element, and every text area with a selection, whatever has the focus, with its
///   selected text, the line the selection starts on (1-based), its bounds on screen (points from the
///   top-left corner) and whether it has the focus. `answered` is false when the app shows accessibility no
///   text area at all; `windows` is how many windows the app lists, and `window` the title of the one read (absent
///   when it is not there). Exit 0; 2 without the Accessibility permission (`trusted: false`).
/// - `StatusHUD --focus-project <pid> [<title>]`: give the keyboard to the tree of the Project tool window in that
///   window, through accessibility: no click, which a surface of the HUD over the window would take. Exit 0
///   once the app says that the tree has the keyboard, else 1 (also when it cannot be asked).
/// - `StatusHUD --selection-band <png> <x> <y> <width>`: `X,Y,W,H` of the selection's blue band in a
///   capture of a window whose top-left corner is at x, y and which is `width` points wide
///   ({@link SelectionBandRule}). Exit 0, or 1 when no band is found.
/// - `StatusHUD --windows-over …`, `StatusHUD --leave-full-screen <w-ID> <pid>`, `StatusHUD --raise-window <w-ID> <pid>
///   <title>` and `StatusHUD --show-window <pid> <title>`: {@link printWindowsOver}, {@link leaveFullScreen},
///   {@link raiseWindow} and {@link showWindow}, for `dw act` and `dw front`.
///
/// Why it exists: `dw code` must prove that the lines it selected are the ones the agent named, and that
/// the keyboard left the editor, without a build of its own: the HUD's program has AppKit and runs with
/// the permission `dw` already has. Called first by hud/main.swift.
func runEditorModeIfAsked() {
    let arguments = CommandLine.arguments
    guard arguments.count > 1 else { return }
    switch arguments[1] {
    case "--element-at":
        guard arguments.count == 6, let x = Float(arguments[2]), let y = Float(arguments[3]),
              arguments[4].hasPrefix("w-"), let window = UInt32(arguments[4].dropFirst(2)), window > 0,
              let pid = pid_t(arguments[5]), pid > 0 else { editorModeUsage() }
        let system = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(system, 2)
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(system, x, y, &hit) == .success, let hit else { exit(1) }
        guard let name = clickTargetName({ axValue(hit, $0) as? String }) else { exit(1) }
        var hitPID: pid_t = 0
        guard AXUIElementGetPid(hit, &hitPID) == .success else { exit(2) }
        let app = AXUIElementCreateApplication(pid)
        let owner = axValue(hit, kAXWindowAttribute)
        let focused = axValue(app, kAXFocusedWindowAttribute)
        // This mode exits before main starts AppKit. Without an application the window lookup returns 0.
        NSApplication.shared.setActivationPolicy(.prohibited)
        guard let screen = NSScreen.main else { exit(2) }
        // AX uses the top left of the primary display. AppKit uses its bottom left.
        let point = NSPoint(x: CGFloat(x), y: screen.frame.maxY - CGFloat(y))
        let number = NSWindow.windowNumber(at: point, belowWindowWithWindowNumber: 0)
        guard clickTargetMatches(window: Int(window), pid: pid, hitPID: hitPID, hitWindow: owner,
                                 focusedWindow: focused, windowAtPoint: number) else { exit(2) }
        print(name)
        exit(0)
    case "--editor-state":
        guard arguments.count == 3 || arguments.count == 4, let pid = pid_t(arguments[2]) else { editorModeUsage() }
        exit(printEditorState(pid: pid, title: arguments.count == 4 ? arguments[3] : nil))
    case "--focus-project":
        guard arguments.count == 3 || arguments.count == 4, let pid = pid_t(arguments[2]) else { editorModeUsage() }
        exit(focusProjectTree(pid: pid, title: arguments.count == 4 ? arguments[3] : nil))
    case "--selection-band":
        guard arguments.count == 6, let x = Double(arguments[3]), let y = Double(arguments[4]), let width = Double(arguments[5]) else { editorModeUsage() }
        exit(printSelectionBand(png: arguments[2], origin: CGPoint(x: x, y: y), windowWidth: width))
    case "--windows-over":
        guard arguments.count > 2 else { editorModeUsage() }
        exit(printWindowsOver(Array(arguments.dropFirst(2))))
    case "--leave-full-screen":
        guard arguments.count == 4, arguments[2].hasPrefix("w-"), let window = Int(arguments[2].dropFirst(2)), window > 0,
              let pid = pid_t(arguments[3]), pid > 0 else { editorModeUsage() }
        exit(leaveFullScreen(window: window, pid: pid))
    case "--raise-window":
        guard arguments.count == 5, arguments[2].hasPrefix("w-"), let window = Int(arguments[2].dropFirst(2)), window > 0,
              let pid = pid_t(arguments[3]), pid > 0 else { editorModeUsage() }
        exit(raiseWindow(window, pid: pid, title: arguments[4]))
    case "--show-window":
        guard arguments.count == 4, let pid = pid_t(arguments[2]), pid > 0 else { editorModeUsage() }
        exit(showWindow(pid: pid, title: arguments[3]))
    default:
        return
    }
}

/// Check the AX owner and the visible window before --element-at accepts a name.
/// A panel can share both a process and a control name with the focused window.
func clickTargetMatches(window: Int, pid: pid_t, hitPID: pid_t, hitWindow: AnyObject?,
                        focusedWindow: AnyObject?, windowAtPoint: Int) -> Bool {
    guard windowAtPoint == window, hitPID == pid, let hitWindow, let focusedWindow else { return false }
    return CFEqual(hitWindow, focusedWindow)
}

/// Read the AX name at the click point for --element-at before dw checks --expect.
/// The callback asks only for attributes needed to identify the target.
func clickTargetName(_ read: (String) -> String?) -> String? {
    for key in [kAXTitleAttribute, kAXDescriptionAttribute] {
        if let name = read(key), !name.isEmpty { return name }
    }
    // Static text can publish its name as a value. A field's contents never name the field.
    guard read(kAXRoleAttribute) == kAXStaticTextRole,
          let value = read(kAXValueAttribute), !value.isEmpty else { return nil }
    return value
}

private func editorModeUsage() -> Never {
    FileHandle.standardError.write("usage: StatusHUD --element-at <x> <y> <w-ID> <pid> | StatusHUD --editor-state <pid> [<title>] | StatusHUD --focus-project <pid> [<title>] | StatusHUD --selection-band <png> <x> <y> <width> | StatusHUD --windows-over <w-ID>|<pid>:<x>,<y>,<width>,<height> ... | StatusHUD --leave-full-screen <w-ID> <pid> | StatusHUD --raise-window <w-ID> <pid> <title> | StatusHUD --show-window <pid> <title> | StatusHUD --microphone\n".data(using: .utf8)!)
    exit(64)
}

/// An attribute of an accessibility element, or nil. Used by the modes of ScreenCheck.swift too.
func axValue(_ element: AXUIElement, _ attribute: String) -> AnyObject? {
    var value: AnyObject?
    guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success else { return nil }
    return value
}

/// A parameterized attribute of an accessibility element, or nil.
private func axValue(_ element: AXUIElement, _ attribute: String, _ parameter: AnyObject) -> AnyObject? {
    var value: AnyObject?
    guard AXUIElementCopyParameterizedAttributeValue(element, attribute as CFString, parameter, &value) == .success else { return nil }
    return value
}

private func axRange(_ value: AnyObject?) -> CFRange? {
    guard let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var range = CFRange()
    return AXValueGetValue(value as! AXValue, .cfRange, &range) ? range : nil
}

private func axRect(_ value: AnyObject?) -> CGRect? {
    guard let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var rect = CGRect.zero
    return AXValueGetValue(value as! AXValue, .cgRect, &rect) ? rect : nil
}

/// The window of an app that `dw code` works in.
///
/// Why it exists: `dw code` names its window, and the user may bring another window of the same IDE (another
/// project) to the front while it runs: reading or moving the keyboard there would be the wrong project.
///
/// @param app - The app's accessibility element.
/// @param title - The window's title as `dw` read it; nil for the app's focused (else main) window.
/// @returns The window; nil when no window has that title, or two have.
private func editorWindow(of app: AXUIElement, title: String?) -> AXUIElement? {
    guard let title else {
        return (axValue(app, kAXFocusedWindowAttribute) ?? axValue(app, kAXMainWindowAttribute)).map { $0 as! AXUIElement }
    }
    let titled = ((axValue(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []).filter { (axValue($0, kAXTitleAttribute) as? String) == title }
    return titled.count == 1 ? titled[0] : nil
}

/// Give the keyboard to the tree of the Project tool window, for `--focus-project`.
///
/// Why it exists: after `dw code` selected lines, the next key the user types would replace them. Its first way
/// out of the editor is the IDE's own action over MCP; this is the other one. A click on the tool window did the
/// same until a Prompt card lay over it.
///
/// What the IDE shows (IntelliJ IDEA 2025.2, CI on 2026-12-15): a group described "Project Tool Window" that
/// holds the tree as an outline.
///
/// @param pid - The IDE's process.
/// @param title - The title of the window to work in; nil for the app's front window.
/// @returns The exit status: 0 once the app says that the tree (or another outline) has the keyboard; 1 without
///   that window or a Project tool window in it, when the keyboard stayed where it was for a second, or when the
///   app does not say where it is.
private func focusProjectTree(pid: pid_t, title: String?) -> Int32 {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 3)
    guard let window = editorWindow(of: app, title: title) else { return 1 }
    var queue: [(element: AXUIElement, inProject: Bool)] = [(window, false)], visited = 0, tree: AXUIElement?
    // Breadth first, 20000 elements at most, as --editor-state walks it
    while tree == nil, !queue.isEmpty, visited < 20000 {
        let (element, inProject) = queue.removeFirst()
        visited += 1
        let role = axValue(element, kAXRoleAttribute) as? String ?? ""
        if inProject, role == kAXOutlineRole as String {
            tree = element
            break
        }
        // No tree lies in an editor or a list
        if [kAXTextAreaRole, kAXOutlineRole, kAXTableRole, kAXListRole, kAXBrowserRole].contains(where: { $0 as String == role }) { continue }
        let isProject = inProject || (role == kAXGroupRole as String && (axValue(element, kAXDescriptionAttribute) as? String) == "Project Tool Window")
        for child in (axValue(element, kAXChildrenAttribute) as? [AXUIElement]) ?? [] { queue.append((child, isProject)) }
    }
    guard let tree else { return 1 }
    AXUIElementSetAttributeValue(tree, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    // The IDE moves its focus on its own thread: look for a second. Only its own word that an outline has the
    // keyboard counts: a focused element that cannot be read is no proof that the editor let go
    for _ in 0..<20 {
        usleep(50_000)
        guard let focused = axValue(app, kAXFocusedUIElementAttribute).map({ $0 as! AXUIElement }) else { continue }
        if CFEqual(focused, tree) || (axValue(focused, kAXRoleAttribute) as? String) == kAXOutlineRole as String { return 0 }
    }
    return 1
}

/// The bounds of a selection on screen: the union of the bounds of each of its lines, so that a range
/// over many lines gives one rectangle whatever the app answers for a range that spans lines.
private func selectionBounds(_ area: AXUIElement, range: CFRange, firstLine: Int?) -> CGRect? {
    var whole: CGRect?
    func add(_ part: CFRange) {
        var r = part
        guard r.length > 0, let value = AXValueCreate(.cfRange, &r), let rect = axRect(axValue(area, kAXBoundsForRangeParameterizedAttribute, value)),
              rect.width > 0 || rect.height > 0 else { return }
        whole = whole.map { $0.union(rect) } ?? rect
    }
    guard let first = firstLine else { add(range); return whole }
    var line = first
    // Lines one by one, up to the end of the selection (400 at most)
    while line < first + 400, let lineRange = axRange(axValue(area, kAXRangeForLineParameterizedAttribute, NSNumber(value: line))) {
        let start = max(lineRange.location, range.location)
        let end = min(lineRange.location + lineRange.length, range.location + range.length)
        if end > start { add(CFRange(location: start, length: end - start)) }
        if lineRange.location + lineRange.length >= range.location + range.length || lineRange.length == 0 { break }
        line += 1
    }
    if whole == nil { add(range) }
    return whole
}

/// Print `--editor-state` for app `pid`.
///
/// @returns The exit status: 0, or 2 without the Accessibility permission.
private func printEditorState(pid: pid_t, title: String?) -> Int32 {
    func emit(_ object: [String: Any]) {
        let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("{}".utf8)
        FileHandle.standardOutput.write(data + Data("\n".utf8))
    }
    guard AXIsProcessTrusted() else {
        emit(["trusted": false, "answered": false, "areas": [] as [Any]])
        return 2
    }
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 3)
    let focused = axValue(app, kAXFocusedUIElementAttribute).map { $0 as! AXUIElement }
    let window = editorWindow(of: app, title: title)
    var areas: [[String: Any]] = [], textAreas = 0, visited = 0
    var queue: [AXUIElement] = window.map { [$0] } ?? []
    // The window's tree, breadth first; the rows of trees, tables and lists are not walked (a project tree
    // has thousands of them), and 20000 elements at most
    while !queue.isEmpty, visited < 20000 {
        let element = queue.removeFirst()
        visited += 1
        let role = axValue(element, kAXRoleAttribute) as? String ?? ""
        if role == kAXTextAreaRole as String {
            textAreas += 1
            if let selected = axValue(element, kAXSelectedTextAttribute) as? String, !selected.isEmpty,
               let range = axRange(axValue(element, kAXSelectedTextRangeAttribute)) {
                let line = (axValue(element, kAXLineForIndexParameterizedAttribute, range.location as NSNumber) as? NSNumber)?.intValue
                var entry: [String: Any] = ["text": selected, "focused": focused.map { CFEqual($0, element) } ?? false]
                if let line { entry["line"] = line + 1 }
                if let bounds = selectionBounds(element, range: range, firstLine: line) {
                    entry["bounds"] = [bounds.minX, bounds.minY, bounds.width, bounds.height].map { Double($0) }
                }
                areas.append(entry)
            }
            continue
        }
        if [kAXOutlineRole, kAXTableRole, kAXListRole, kAXBrowserRole].contains(where: { $0 as String == role }) { continue }
        for child in (axValue(element, kAXChildrenAttribute) as? [AXUIElement]) ?? [] { queue.append(child) }
    }
    var object: [String: Any] = ["trusted": true, "answered": textAreas > 0, "areas": areas]
    if let focused { object["focusedRole"] = axValue(focused, kAXRoleAttribute) as? String ?? "" }
    if let window { object["window"] = axValue(window, kAXTitleAttribute) as? String ?? "" }
    // How many windows the app lists: none means it answers nothing, some without `window` that the one asked for is gone
    object["windows"] = ((axValue(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []).count
    emit(object)
    return 0
}

/// Print `--selection-band` for a capture.
///
/// @returns The exit status: 0, or 1 when the picture cannot be read or holds no band.
private func printSelectionBand(png: String, origin: CGPoint, windowWidth: Double) -> Int32 {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: png) as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        FileHandle.standardError.write("no picture could be read from \(png)\n".data(using: .utf8)!)
        return 1
    }
    let width = image.width, height = image.height
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
        guard let context = CGContext(data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return true
    }
    guard drawn, let rect = SelectionBandRule.rectangle(width: width, height: height, pixel: { x, y in
        // The context's rows run from the top of the picture down
        let at = (y * width + x) * 4
        return (Int(pixels[at]), Int(pixels[at + 1]), Int(pixels[at + 2]))
    }, windowOrigin: origin, windowWidth: windowWidth) else {
        FileHandle.standardError.write("no selection band in \(png)\n".data(using: .utf8)!)
        return 1
    }
    print("\(Int(rect.minX)),\(Int(rect.minY)),\(Int(rect.width)),\(Int(rect.height))")
    return 0
}
