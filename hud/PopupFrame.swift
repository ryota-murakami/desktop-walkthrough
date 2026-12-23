// Where a popup sits beside the thing it belongs to: the settings card over the bar, the note beside
// its anchor, a code preview over the explainer when no side of it has room. A plain function.
// Foundation only: scripts/hud-unit compiles this file without the rest of the HUD (hud-tests/unit).
import Foundation

/// A side of an anchor rectangle on which a popup can sit.
enum PopupSide { case above, below, right, left }

/// Frame for a popup beside `anchor`, placed the way a tooltip is: on the first of `sides` where it
/// fits whole on the screen; when it fits on none, above or below (whichever has more room), shrunk
/// to that room; and never off the screen.
///
/// Why it exists: the settings card always opened above the bar, so with the bar at the top of the
/// screen it opened outside it. Used by the Settings card, the Note panel and a code preview that
/// lies over the explainer ({@link codePreviewFrame}).
///
/// @param size - The size the popup wants.
/// @param anchor - What it belongs to, in screen coordinates (bottom-left origin).
/// @param visible - The screen area it must stay inside (the HUD's usable frame of the screen, `HUD.usableFrame(of:)`).
/// @param sides - Sides to try, in order of preference.
/// @param gap - Distance between anchor and popup.
/// @param alignEnd - false: the popup's left edge (above/below) or top edge (right/left) lines up with the anchor's; true: the right or bottom edges do.
/// @param minHeight - The least height it is shrunk to when no side has room for all of it.
/// @returns The popup's frame.
///
/// @example
/// popupFrame(size: card, anchor: bar.frame, visible: hud.usableFrame(of: screen), sides: [.above, .below])
func popupFrame(size: NSSize, anchor: NSRect, visible: NSRect, sides: [PopupSide], gap: CGFloat = 10,
                alignEnd: Bool = false, minHeight: CGFloat = 120) -> NSRect {
    let area = visible.insetBy(dx: 8, dy: 8)
    func room(_ side: PopupSide) -> CGFloat {
        switch side {
        case .above: return area.maxY - anchor.maxY - gap
        case .below: return anchor.minY - area.minY - gap
        case .right: return area.maxX - anchor.maxX - gap
        case .left: return anchor.minX - area.minX - gap
        }
    }
    func frame(_ side: PopupSide, _ s: NSSize) -> NSRect {
        var r = NSRect(origin: .zero, size: s)
        switch side {
        case .above, .below:
            r.origin.x = alignEnd ? anchor.maxX - s.width : anchor.minX
            r.origin.y = side == .above ? anchor.maxY + gap : anchor.minY - gap - s.height
        case .right, .left:
            r.origin.x = side == .right ? anchor.maxX + gap : anchor.minX - gap - s.width
            r.origin.y = alignEnd ? anchor.minY : anchor.maxY - s.height
        }
        // Slide along the anchor until all of it is on screen
        r.origin.x = min(max(r.origin.x, area.minX), max(area.minX, area.maxX - s.width))
        r.origin.y = min(max(r.origin.y, area.minY), max(area.minY, area.maxY - s.height))
        return r
    }
    for side in sides {
        let vertical = side == .above || side == .below
        let fits = vertical ? room(side) >= size.height && size.width <= area.width
                            : room(side) >= size.width && size.height <= area.height
        if fits { return frame(side, size) }
    }
    // It fits nowhere whole: the roomier of above and below, as tall as that room allows
    let side: PopupSide = room(.above) >= room(.below) ? .above : .below
    return frame(side, NSSize(width: min(size.width, area.width), height: min(size.height, max(minHeight, room(side)))))
}

/// One sentence from dw say --near, scoped to a single approved demonstration.
struct CaptionRequest: Decodable {
    let id: String
    let demonstration: String
    let anchor: [CGFloat]
    let text: String

    /// Convert the target from Accessibility screen points when the Caption receives a request.
    /// The primary screen sets the origin even for targets on a second display.
    func target(primaryHeight: CGFloat) -> NSRect? {
        guard anchor.count == 4, anchor.allSatisfy(\.isFinite), anchor[2] > 0, anchor[3] > 0 else { return nil }
        return NSRect(x: anchor[0], y: primaryHeight - anchor[1] - anchor[3], width: anchor[2], height: anchor[3])
    }

    /// Keep all the words and the target visible. The HUD withholds the receipt if neither fits.
    static func frame(for size: NSSize, beside target: NSRect, in visible: NSRect) -> NSRect? {
        let frame = popupFrame(size: size, anchor: target, visible: visible,
                               sides: [.right, .left, .below, .above], minHeight: size.height)
        guard frame.size == size, visible.contains(frame), visible.intersects(target),
              !frame.intersects(target) else { return nil }
        return frame
    }
}
