// The HUD program's windowless modes for `dw code` (issue 76): what an IDE's window says about its
// editors through accessibility, and the rectangle of a selection read from a capture of the window.
// They start no HUD, open no window and touch no state folder: hud/main.swift calls
// {@link runEditorModeIfAsked} before anything else, and it ends the process when it ran a mode.
import AppKit
import ApplicationServices

/// Run a windowless mode when the first argument asks for one, and end the process.
///
/// - `StatusHUD --editor-state <pid>`: one line of JSON about the front window of that app: the role
///   of the focused element, and every text area with a selection, whatever has the focus, with its
///   selected text, the line the selection starts on (1-based), its bounds on screen (points from the
///   top-left corner) and whether it has the focus; and the frame of the Project tool window's header
///   (`projectHeader`) when one is shown. `answered` is false when the app shows accessibility no text
///   area at all. Exit 0; 2 without the Accessibility permission (`trusted: false`).
/// - `StatusHUD --selection-band <png> <x> <y> <width>`: `X,Y,W,H` of the selection's blue band in a
///   capture of a window whose top-left corner is at x, y and which is `width` points wide
///   ({@link SelectionBandRule}). Exit 0, or 1 when no band is found.
///
/// Why it exists: `dw code` must prove that the lines it selected are the ones the agent named, and that
/// the keyboard left the editor, without a build of its own: the HUD's program has AppKit and runs with
/// the permission `dw` already has. Called first by hud/main.swift.
func runEditorModeIfAsked() {
    let arguments = CommandLine.arguments
    guard arguments.count > 1 else { return }
    switch arguments[1] {
    case "--editor-state":
        guard arguments.count == 3, let pid = pid_t(arguments[2]) else { editorModeUsage() }
        exit(printEditorState(pid: pid))
    case "--selection-band":
        guard arguments.count == 6, let x = Double(arguments[3]), let y = Double(arguments[4]), let width = Double(arguments[5]) else { editorModeUsage() }
        exit(printSelectionBand(png: arguments[2], origin: CGPoint(x: x, y: y), windowWidth: width))
    default:
        return
    }
}

private func editorModeUsage() -> Never {
    FileHandle.standardError.write("usage: StatusHUD --editor-state <pid> | StatusHUD --selection-band <png> <x> <y> <width>\n".data(using: .utf8)!)
    exit(64)
}

/// An attribute of an accessibility element, or nil.
private func axValue(_ element: AXUIElement, _ attribute: String) -> AnyObject? {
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

/// An element's frame on screen, in points from the top-left corner (its position and size), or nil.
private func axFrame(_ element: AXUIElement) -> CGRect? {
    guard let position = axValue(element, kAXPositionAttribute), let size = axValue(element, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero, extent = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &point), AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return nil }
    return CGRect(origin: point, size: extent)
}

/// The empty part of the Project tool window's header, between its title and its toolbar, in points from
/// the top-left corner: a click there moves the keyboard to the tool window, where a click on the title
/// would open its menu of views.
///
/// What the IDE shows (IntelliJ IDEA 2025.2, CI on 2026-12-15): a group described "Project Tool Window"
/// whose children are a label of no size, the title as a button described "Project" (76 × 41 pt), and a
/// group described "Action Toolbar" further right while the tool window is active (at 0, 0 otherwise).
private func projectHeader(of toolWindow: AXUIElement) -> CGRect? {
    let children = (axValue(toolWindow, kAXChildrenAttribute) as? [AXUIElement]) ?? []
    func described(_ role: String, _ text: String) -> CGRect? {
        children.lazy.filter { (axValue($0, kAXRoleAttribute) as? String) == role && (axValue($0, kAXDescriptionAttribute) as? String) == text }
            .compactMap { axFrame($0) }.first { $0.width > 0 && $0.height > 0 }
    }
    guard let title = described(kAXButtonRole as String, "Project"), let window = axFrame(toolWindow) else { return nil }
    // The toolbar shows only while the tool window is active: hidden, it is reported at the screen's corner
    let toolbar = described(kAXGroupRole as String, "Action Toolbar").flatMap { $0.minX > title.maxX && $0.midY > title.minY && $0.midY < title.maxY ? $0 : nil }
    let end = toolbar?.minX ?? window.maxX
    guard end - title.maxX >= 8 else { return nil }
    return CGRect(x: title.maxX, y: title.minY, width: end - title.maxX, height: title.height)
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
private func printEditorState(pid: pid_t) -> Int32 {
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
    let window = (axValue(app, kAXFocusedWindowAttribute) ?? axValue(app, kAXMainWindowAttribute)).map { $0 as! AXUIElement }
    var areas: [[String: Any]] = [], textAreas = 0, visited = 0, header: CGRect?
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
        // The header of the Project tool window: dw code clicks it to move the keyboard out of the editor
        if header == nil, role == kAXGroupRole as String, (axValue(element, kAXDescriptionAttribute) as? String) == "Project Tool Window" {
            header = projectHeader(of: element)
        }
        if [kAXOutlineRole, kAXTableRole, kAXListRole, kAXBrowserRole].contains(where: { $0 as String == role }) { continue }
        for child in (axValue(element, kAXChildrenAttribute) as? [AXUIElement]) ?? [] { queue.append(child) }
    }
    var object: [String: Any] = ["trusted": true, "answered": textAreas > 0, "areas": areas]
    if let focused { object["focusedRole"] = axValue(focused, kAXRoleAttribute) as? String ?? "" }
    if let window { object["window"] = axValue(window, kAXTitleAttribute) as? String ?? "" }
    if let header { object["projectHeader"] = [header.minX, header.minY, header.width, header.height].map { Double($0) } }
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
