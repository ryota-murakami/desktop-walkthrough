// press — the bench's hand: clicks a button of another app, found by its accessibility label.
//
// Why it exists: scripts/dw-bench measures from a press of 次へ on the HUD's Prompt card. The press must be a real
// one, so that the HUD writes its time itself; the card is a panel that window lists leave out, and its place
// moves with the bar, so the button is found through accessibility and clicked where it is.
//
// Usage: press <pid> <label>          click the AXButton whose title or description is <label>
//        press <pid> --input <text>   click the Input box (the text area called プロンプト), confirm it has the
//                                     keyboard, paste <text> (the general pasteboard, put back afterwards) and Return
// Exit: 0 done (prints the control's rectangle), 1 the control was not there or the click, the focus or the paste
//       could not be made, 2 wrong arguments
import AppKit
import ApplicationServices

/// The value of an accessibility attribute, or nil when the element has none.
func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
    var value: AnyObject?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

/// The element's rectangle on screen, in points from the top-left corner.
func frame(of element: AXUIElement) -> CGRect? {
    guard let position = attribute(element, kAXPositionAttribute), let size = attribute(element, kAXSizeAttribute) else { return nil }
    var origin = CGPoint.zero, extent = CGSize.zero
    // swiftlint:disable:next force_cast
    AXValueGetValue(position as! AXValue, .cgPoint, &origin)
    // swiftlint:disable:next force_cast
    AXValueGetValue(size as! AXValue, .cgSize, &extent)
    return CGRect(origin: origin, size: extent)
}

/// The first button under `element` whose title or description is `label`, looked for 14 levels deep.
func button(under element: AXUIElement, labelled label: String, depth: Int = 0) -> AXUIElement? {
    if attribute(element, kAXRoleAttribute) as? String == kAXButtonRole,
       [kAXTitleAttribute, kAXDescriptionAttribute].contains(where: { attribute(element, $0) as? String == label }) {
        return element
    }
    guard depth < 14 else { return nil }
    for child in (attribute(element, kAXChildrenAttribute) as? [AXUIElement]) ?? [] {
        if let found = button(under: child, labelled: label, depth: depth + 1) { return found }
    }
    return nil
}

/// Post one mouse event at the HID event tap, as a hand on the trackpad does. An event that cannot be made ends
/// the helper with status 1: half a click (a press with no release) is no press of the button.
func post(_ type: CGEventType, at point: CGPoint) {
    guard let event = CGEvent(mouseEventSource: CGEventSource(stateID: .hidSystemState), mouseType: type,
                              mouseCursorPosition: point, mouseButton: .left) else {
        FileHandle.standardError.write(Data("press: the mouse event could not be made\n".utf8))
        exit(1)
    }
    if type != .mouseMoved { event.setIntegerValueField(.mouseEventClickState, value: 1) }
    event.post(tap: .cghidEventTap)
    usleep(60_000)
}

/// Walk the elements under `element`, `limit` levels deep, and hand each to `visit`.
func walk(_ element: AXUIElement, limit: Int, depth: Int = 0, _ visit: (AXUIElement, String) -> Void) {
    let role = attribute(element, kAXRoleAttribute) as? String ?? ""
    visit(element, role)
    guard depth < limit else { return }
    for child in (attribute(element, kAXChildrenAttribute) as? [AXUIElement]) ?? [] {
        walk(child, limit: limit, depth: depth + 1, visit)
    }
}

/// Post one key, down and up. `flags` is held for both (Command for ⌘V). False when the event could not be made.
func key(_ code: CGKeyCode, flags: CGEventFlags = []) -> Bool {
    let source = CGEventSource(stateID: .hidSystemState)
    for down in [true, false] {
        guard let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else { return false }
        event.flags = flags
        event.post(tap: .cghidEventTap)
        usleep(30_000)
    }
    return true
}

/// A copy of what the general pasteboard holds, so a paste can put it back.
func pasteboardSnapshot(_ pasteboard: NSPasteboard) -> [NSPasteboardItem] {
    (pasteboard.pasteboardItems ?? []).map { item in
        let copy = NSPasteboardItem()
        for type in item.types {
            if let data = item.data(forType: type) { copy.setData(data, forType: type) }
        }
        return copy
    }
}

/// Click the Input box, confirm the keyboard is in it, paste `text` and press Return. The pasteboard is put back
/// before this returns. Status 1 when the box is not there, does not take the keyboard, or a key could not be made.
func pasteIntoInput(_ text: String, of pid: pid_t) -> Int32 {
    let pasteboard = NSPasteboard.general
    let saved = pasteboardSnapshot(pasteboard)
    defer {
        pasteboard.clearContents()
        if !saved.isEmpty { pasteboard.writeObjects(saved) }
    }
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 1.0)
    var roots: [AXUIElement] = [app]
    roots += (attribute(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    roots += (attribute(app, kAXChildrenAttribute) as? [AXUIElement]) ?? []
    var area: AXUIElement?
    for root in roots where area == nil {
        walk(root, limit: 16) { element, role in
            if area == nil, role == kAXTextAreaRole,
               [kAXTitleAttribute, kAXDescriptionAttribute].contains(where: { attribute(element, $0) as? String == "プロンプト" }) {
                area = element
            }
        }
    }
    guard let area, let rect = frame(of: area), rect.width > 1 else {
        FileHandle.standardError.write(Data("press: the app \(pid) shows no Input box\n".utf8))
        return 1
    }
    let middle = CGPoint(x: rect.midX, y: rect.midY)
    post(.mouseMoved, at: middle)
    usleep(120_000)
    post(.leftMouseDown, at: middle)
    post(.leftMouseUp, at: middle)
    // Focus can move while the HUD reads the pasteboard. Check it again before sending.
    func inputIsFocused() -> Bool {
        if attribute(area, kAXFocusedAttribute) as? Bool == true { return true }
        return attribute(app, kAXFocusedUIElementAttribute).map { CFEqual($0, area) } ?? false
    }
    var focused = false
    for _ in 0..<20 {
        if inputIsFocused() { focused = true; break }
        usleep(50_000)
    }
    guard focused else {
        FileHandle.standardError.write(Data("press: the Input box did not take the keyboard\n".utf8))
        return 1
    }
    pasteboard.clearContents()
    guard pasteboard.setString(text, forType: .string) else {
        FileHandle.standardError.write(Data("press: the text could not be put on the pasteboard\n".utf8))
        return 1
    }
    guard key(9, flags: .maskCommand) else {
        FileHandle.standardError.write(Data("press: the key event could not be made\n".utf8))
        return 1
    }
    // Keep the pasteboard intact until AppKit has actually inserted the whole question.
    for _ in 0..<40 {
        if attribute(area, kAXValueAttribute) as? String == text { break }
        usleep(25_000)
    }
    guard attribute(area, kAXValueAttribute) as? String == text, inputIsFocused() else {
        FileHandle.standardError.write(Data("press: the focused Input box did not contain the question\n".utf8))
        return 1
    }
    guard key(36) else {
        FileHandle.standardError.write(Data("press: the key event could not be made\n".utf8))
        return 1
    }
    print("input: \(Int(rect.minX)),\(Int(rect.minY)),\(Int(rect.width)),\(Int(rect.height))")
    return 0
}

let arguments = CommandLine.arguments
guard arguments.count >= 3, let pid = pid_t(arguments[1]) else {
    FileHandle.standardError.write(Data("usage: press <pid> <label> | press <pid> --input <text>\n".utf8))
    exit(2)
}
if arguments[2] == "--input" {
    guard arguments.count == 4 else {
        FileHandle.standardError.write(Data("usage: press <pid> --input <text>\n".utf8))
        exit(2)
    }
    exit(pasteIntoInput(arguments[3], of: pid))
}
guard arguments.count == 3 else {
    FileHandle.standardError.write(Data("usage: press <pid> <label>\n".utf8))
    exit(2)
}
let app = AXUIElementCreateApplication(pid)
// An app that does not answer ends a look after a second, not at the system's own limit (six seconds a call)
AXUIElementSetMessagingTimeout(app, 1.0)
// A panel is among the app's children even when it is not among its windows
let roots = ((attribute(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []) + ((attribute(app, kAXChildrenAttribute) as? [AXUIElement]) ?? [])
guard let found = roots.lazy.compactMap({ button(under: $0, labelled: arguments[2]) }).first, let rect = frame(of: found), rect.width > 1 else {
    FileHandle.standardError.write(Data("press: the app \(pid) shows no button \(arguments[2])\n".utf8))
    exit(1)
}
print("\(arguments[2]): \(Int(rect.minX)),\(Int(rect.minY)),\(Int(rect.width)),\(Int(rect.height))")
let middle = CGPoint(x: rect.midX, y: rect.midY)
post(.mouseMoved, at: middle)
usleep(120_000)
post(.leftMouseDown, at: middle)
post(.leftMouseUp, at: middle)
