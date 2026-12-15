// The primary mouse button held down by a check, for the HUD and for WebKit: `NSEvent.pressedMouseButtons`
// answers with what the check holds while it holds it. The preview check holds it for a selection dragged in a
// code preview (hud-tests/preview/Selecting.swift), the acting check for a drag of the Status bar by its grip
// (W79 in hud-tests/acting/Layout.swift). Such a hold does not prove what the window server delivers to a real
// pointer.
import AppKit

/// The mouse buttons the check holds down (1: the primary): what the previews read while a drag case runs.
var heldButtons = 0

/// True while `NSEvent.pressedMouseButtons` answers with {@link heldButtons} (see {@link holdButton}).
private var answersHeldButtons = false

extension NSEvent {
    /// What `NSEvent.pressedMouseButtons` answers while the check holds the button.
    ///
    /// Why it exists: WebKit does not take the buttons of a mouse event from the event itself. It
    /// asks `NSEvent.pressedMouseButtons` for every event it sends a page (WebEventFactory.mm and
    /// PlatformEventFactoryMac.mm, read on 2026-12-08), so a drag handed to the web view in process
    /// would reach the page as a move with no button held, and the page would stop scrolling at once.
    /// The HUD asks it too, for whether a drag of a surface is over.
    @objc class var checkPressedMouseButtons: Int { heldButtons }
}

/// Hold the primary button down, or let it go: for the previews and for every reader of `NSEvent.pressedMouseButtons`.
///
/// The two answers of `NSEvent.pressedMouseButtons` are swapped while the button is held: WebKit
/// itself does the same in its own tests (WebKitTestRunner swaps that method). Letting go swaps them back.
///
/// @param held - True to hold the primary button down.
func holdButton(_ held: Bool) {
    heldButtons = held ? 1 : 0
    // Swapped once on holding and once on letting go, never twice in a row
    guard held != answersHeldButtons,
          let real = class_getClassMethod(NSEvent.self, #selector(getter: NSEvent.pressedMouseButtons)),
          let check = class_getClassMethod(NSEvent.self, #selector(getter: NSEvent.checkPressedMouseButtons)) else { return }
    method_exchangeImplementations(real, check)
    answersHeldButtons = held
}
