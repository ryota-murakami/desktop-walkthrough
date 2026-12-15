// press — the bench's hand: clicks a button of another app, found by its accessibility label.
//
// Why it exists: scripts/dw-bench measures from a press of 次へ on the HUD's Prompt card. The press must be a real
// one, so that the HUD writes its time itself; the card is a panel that window lists leave out, and its place
// moves with the bar, so the button is found through accessibility and clicked where it is.
//
// Usage: press <pid> <label>   click the AXButton of the app <pid> whose title or description is <label>
// Exit: 0 clicked (prints "<label>: x,y,w,h"), 1 no such button or the click could not be made, 2 wrong arguments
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

let arguments = CommandLine.arguments
guard arguments.count == 3, let pid = pid_t(arguments[1]) else {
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
