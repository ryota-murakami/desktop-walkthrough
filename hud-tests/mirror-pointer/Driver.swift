// What the Mirror's pointer check uses to drive the real HUD and its real page with real clicks and keys (issue 77):
// taking the app's events while it waits, the page's own answers, clicks and keys posted at the HID event tap, the
// way a key with a modifier's flag alone is posted, another app in front, and pictures of the HUD's own windows.
// Compiled against every hud/*.swift but hud/main.swift, with hud-tests/support/Report.swift and hud-tests/mirror-pointer/*.swift.
import AppKit
import Carbon.HIToolbox
@testable import StatusHUD

/// Let the app take and send its own events for a while, and run its timers.
///
/// Why it exists: the check runs inside a timer's callback, where a plain run of the run loop takes no events from
/// the window server: no posted click ever reached the HUD that way (the reproduction of issue 77 found it). Taking
/// each event and sending it, as `NSApplication.run` does, delivers them.
///
/// @param seconds - How long, on the real clock.
func spin(_ seconds: TimeInterval) {
    let end = Date().addingTimeInterval(seconds)
    repeat {
        if let event = NSApp.nextEvent(matching: .any, until: min(end, Date().addingTimeInterval(0.02)), inMode: .default, dequeue: true) {
            NSApp.sendEvent(event)
        }
    } while Date() < end
}

/// Wait until something is true, taking the app's events meanwhile.
///
/// @param limit - Seconds on the real clock after which the state counts as not reached.
/// @param condition - What must become true.
/// @returns False when it did not hold within the limit.
@discardableResult
func reach(within limit: TimeInterval = 6, _ condition: () -> Bool) -> Bool {
    let end = Date().addingTimeInterval(limit)
    while Date() < end {
        if condition() { return true }
        spin(0.05)
    }
    return condition()
}

/// The modifier flags of the system's state, as a hexadecimal number for the log.
func systemFlags() -> String {
    String(CGEventSource.flagsState(.hidSystemState).rawValue, radix: 16)
}

/// True when the system's state holds a modifier flag.
///
/// @param flag - The flag (`.maskShift`, `.maskCommand`).
func systemHolds(_ flag: CGEventFlags) -> Bool {
    CGEventSource.flagsState(.hidSystemState).contains(flag)
}

/// True when the system's state holds Shift, Control, Option or Command.
func systemHoldsAModifier() -> Bool {
    [CGEventFlags.maskShift, .maskControl, .maskAlternate, .maskCommand].contains { systemHolds($0) }
}

/// The system's input sources, by id.
enum InputSource {
    /// Romaji typing of the Japanese input method, in its Hiragana mode.
    static let japanese = "com.apple.inputmethod.Kotoeri.RomajiTyping.Japanese"

    /// The id of the keyboard input source in use.
    static func current() -> String? {
        guard let source = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(),
              let pointer = TISGetInputSourceProperty(source, kTISPropertyInputSourceID) else { return nil }
        return Unmanaged<CFString>.fromOpaque(pointer).takeUnretainedValue() as String
    }

    /// An installed input source by its id, enabled or not.
    private static func installed(_ id: String) -> TISInputSource? {
        let filter = [kTISPropertyInputSourceID as String: id] as CFDictionary
        return (TISCreateInputSourceList(filter, true)?.takeRetainedValue() as? [TISInputSource])?.first
    }

    /// Select an input source by its id, enabling it first when the user had not. A mode of an input method
    /// (`….RomajiTyping.Japanese`) can be selected only once its input method (`….RomajiTyping`) is enabled.
    ///
    /// @returns False when the system has no such input source, or refused to select it.
    static func select(_ id: String) -> Bool {
        guard let source = installed(id) else { return false }
        if id.hasPrefix("com.apple.inputmethod."), let method = installed(id.split(separator: ".").dropLast().joined(separator: ".")) {
            TISEnableInputSource(method)
        }
        TISEnableInputSource(source)
        // The system takes a moment to list a source it has just enabled
        for _ in 0..<10 {
            if TISSelectInputSource(source) == noErr, current() == id { return true }
            usleep(200_000)
        }
        return false
    }
}

/// Clicks and keys posted at the HID event tap, as a keyboard and a mouse make them.
///
/// Why it exists: only the window server's own delivery shows what issue 77 was: a click and a key that carry the
/// modifiers of the system's state. Every event here says its flags, or takes the system's state on purpose (from a
/// source of the HID system's state, as hardware events do); the reproduction got both wrong at first.
final class HardwareInput {
    private let source = CGEventSource(stateID: .hidSystemState)
    private let savedPointer = NSEvent.mouseLocation
    /// The primary display's height: AppKit counts from its lower edge, CoreGraphics from its upper one.
    private var primaryHeight: CGFloat { NSScreen.screens.first?.frame.height ?? 0 }

    private func toCG(_ point: NSPoint) -> CGPoint { CGPoint(x: point.x, y: primaryHeight - point.y) }

    /// A click as hardware makes it: nothing in the event says which modifiers are down, the system's state does.
    ///
    /// @param point - Where, in AppKit screen points.
    func click(at point: NSPoint) {
        let at = toCG(point)
        for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
            // Inherited on purpose: the flags come from the system's state, as a real click's do
            let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: at, mouseButton: .left)
            if type != .mouseMoved { event?.setIntegerValueField(.mouseEventClickState, value: 1) }
            event?.post(tap: .cghidEventTap)
            // The release is posted before the app takes the press: a text view follows a press in a loop of its
            // own until the release comes, and a press taken here first would wait for a release never posted
            if type == .leftMouseDown { usleep(60_000) } else { spin(0.08) }
        }
        spin(0.5)
    }

    /// Move the pointer to a point in steps, as a hand does, and rest there.
    ///
    /// @param point - Where, in AppKit screen points.
    /// @param rest - Seconds it rests there.
    func move(to point: NSPoint, rest: TimeInterval) {
        let start = NSEvent.mouseLocation
        for step in 1...10 {
            let fraction = CGFloat(step) / 10
            let at = NSPoint(x: start.x + (point.x - start.x) * fraction, y: start.y + (point.y - start.y) * fraction)
            CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: toCG(at), mouseButton: .left)?.post(tap: .cghidEventTap)
            spin(0.02)
        }
        spin(rest)
    }

    /// A key pressed and released as hardware makes it: its flags are the system's state.
    ///
    /// @param code - The virtual key code.
    func key(_ code: CGKeyCode) {
        for down in [true, false] {
            // Inherited on purpose, as a real key's
            CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)?.post(tap: .cghidEventTap)
            spin(0.05)
        }
        spin(0.3)
    }

    /// A key with the flags given, pressed and released.
    ///
    /// @param code - The virtual key code.
    /// @param flags - The flags both events carry.
    func key(_ code: CGKeyCode, flags: CGEventFlags) {
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
            event?.flags = flags
            event?.post(tap: .cghidEventTap)
            spin(0.05)
        }
        spin(0.3)
    }

    /// A key with a modifier's flag and no press or release of the modifier's own key, at the HID event tap: the way
    /// agent-desktop 1.4.0 posts a mouse action with `--modifiers` (its `press` goes to the app's process, and leaves
    /// nothing in the system's state).
    ///
    /// @param code - The key's virtual key code.
    /// @param flags - The modifier's flag.
    func flagOnlyKey(_ code: CGKeyCode, _ flags: CGEventFlags) {
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
            event?.flags = flags
            event?.post(tap: .cghidEventTap)
            spin(0.01)
        }
    }

    /// A modifier key pressed or released by a hand: the key's own event, with the flags it leaves.
    ///
    /// @param code - The modifier's key code (56 the left Shift, 55 the left Command).
    /// @param down - True to press it, false to let it go.
    /// @param flags - The flags the system holds after it.
    func modifierKey(_ code: CGKeyCode, down: Bool, flags: CGEventFlags) {
        let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
        event?.flags = flags
        event?.post(tap: .cghidEventTap)
        spin(0.2)
    }

    /// Command-Z as a hand presses it: Command down, Z down and up with Command's flag, Command up with no flags.
    func commandZ() {
        modifierKey(CGKeyCode(kVK_Command), down: true, flags: .maskCommand)
        key(CGKeyCode(kVK_ANSI_Z), flags: .maskCommand)
        modifierKey(CGKeyCode(kVK_Command), down: false, flags: [])
    }

    /// Press on a point, drag to another in steps, rest there, and let go: a hand that rests before it lets go.
    ///
    /// @param from - Where the button goes down, in AppKit screen points.
    /// @param to - Where it is let go.
    /// @param rest - Seconds the hand rests at `to` before it lets go.
    func drag(from: NSPoint, to: NSPoint, rest: TimeInterval) {
        let start = toCG(from), end = toCG(to)
        // Every event of the drag says no modifier: the state is clean here, and a drag must not depend on it
        func post(_ type: CGEventType, _ at: CGPoint) {
            let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: at, mouseButton: .left)
            event?.flags = []
            if type != .mouseMoved { event?.setIntegerValueField(.mouseEventClickState, value: 1) }
            event?.post(tap: .cghidEventTap)
        }
        post(.mouseMoved, start)
        spin(0.6)
        post(.leftMouseDown, start)
        spin(0.1)
        for step in 1...20 {
            let fraction = CGFloat(step) / 20
            post(.leftMouseDragged, CGPoint(x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction))
            spin(0.02)
        }
        spin(rest)
        post(.leftMouseUp, end)
        spin(0.6)
    }

    /// Put the pointer back where it was, and leave no modifier set by the check.
    func cleanup() {
        _ = releaseStuckModifiers()
        let back = CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: toCG(savedPointer), mouseButton: .left)
        back?.flags = []
        back?.post(tap: .cghidEventTap)
    }
}

/// Another app in front of the HUD, as when the user works elsewhere: TextEdit.
///
/// Why it exists: the report of issue 77 was a click on the Mirror with another app in front. TextEdit ships with
/// macOS. Quit at the end only when the check started it.
final class OtherApp {
    private let url = URL(fileURLWithPath: "/System/Applications/TextEdit.app")
    private let wasRunning = !NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.TextEdit").isEmpty

    /// The name of the app in front now.
    var front: String { NSWorkspace.shared.frontmostApplication?.localizedName ?? "none" }

    /// Bring TextEdit to the front and wait until it is.
    ///
    /// @returns True when TextEdit is in front.
    @discardableResult
    func bringToFront() -> Bool {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        NSWorkspace.shared.openApplication(at: url, configuration: configuration)
        let fronted = reach(within: 8) { self.front == "TextEdit" }
        spin(0.6)
        return fronted
    }

    /// Quit TextEdit when the check started it.
    func cleanup() {
        guard !wasRunning else { return }
        for app in NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.TextEdit") { app.terminate() }
    }
}

/// Save a picture of one of the HUD's own windows into the scratch folder, for the eye: no assertion reads it.
///
/// @param window - The window: the bar's panel or the Mirror.
/// @param name - The file's name without `.png`.
/// @param folder - The scratch folder.
func capture(_ window: NSWindow, as name: String, in folder: String) {
    let task = Process()
    task.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    task.arguments = ["-x", "-o", "-l", "\(window.windowNumber)", "\(folder)/\(name).png"]
    guard (try? task.run()) != nil else { return }
    task.waitUntilExit()
}
