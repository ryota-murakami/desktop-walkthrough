// Look shared by every surface of the HUD: the dark appearance this Mac runs in, the colours each
// surface is known by, the materials behind translucent surfaces (including optional Liquid Glass),
// and the user's accessibility display settings.
import AppKit

/// The user's display settings under System Settings → Accessibility → Display.
///
/// Why it exists: the HUD is on screen all day, over every app, so it follows these settings the way
/// a part of the system would. Read wherever a surface decides how to draw; {@link HUD.applyDisplayOptions}
/// redraws the surfaces when one of them changes.
enum DisplayOptions {
    /// "Reduce motion": no slides, sweeps or repeating animations.
    static var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
    /// "Reduce transparency": every surface is opaque.
    static var reduceTransparency: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency }
}

/// Dark Aqua, the appearance of every surface: this Mac runs in Dark Mode (references/this-mac.md).
/// `startHUD` sets it on the app, so each window, control and page of the HUD draws dark.
let hudAppearance = NSAppearance(named: .darkAqua) ?? NSAppearance.currentDrawing()

extension NSColor {
    /// Build an `NSColor` from a pure-rule sRGB colour.
    convenience init(rgba: AppearanceRule.RGBAColor) {
        self.init(srgbRed: CGFloat(rgba.red), green: CGFloat(rgba.green), blue: CGFloat(rgba.blue), alpha: CGFloat(rgba.alpha))
    }

    /// Resolve a dynamic system colour to a `CGColor` under a specific appearance.
    func resolvedCG(for appearance: NSAppearance) -> CGColor {
        var resolved = cgColor
        appearance.performAsCurrentDrawingAppearance { resolved = self.cgColor }
        return resolved
    }

    /// The colour as a layer needs it, resolved in the HUD's appearance: a layer keeps the `CGColor`
    /// value it was given, not the dynamic colour.
    var hudCG: CGColor { resolvedCG(for: hudAppearance) }
}

// MARK: colours

/// Colour of the mirror and of what belongs to the conversation (its border, the agent's name): a
/// thin line on a window. The HUD's other blue, the glow at the edge of the screen while the agent
/// has the Mac, is {@link BorderGlow}'s own and means nothing else.
let accent = NSColor.systemBlue
/// Fill of the main answer and of a switch that is on: the system's colour for the primary control.
let primaryFill = NSColor.controlAccentColor
/// Border and highlight colour of the explainer, on the Status bar's book button and in the Code preview too.
let explainAccent = NSColor(rgba: AppearanceRule.explainAccent)
/// Border colour of the note, so it is not mistaken for the explainer or the mirror.
let noteAccent = NSColor.systemYellow
/// Shared palette of the Code preview panel, matching `:root` in `explainer/code.html`.
enum CodePreviewPalette {
    static let page = NSColor(srgbRed: 13 / 255, green: 17 / 255, blue: 23 / 255, alpha: 1)
    static let header = NSColor(srgbRed: 22 / 255, green: 27 / 255, blue: 34 / 255, alpha: 1)
    static let path = NSColor(srgbRed: 230 / 255, green: 237 / 255, blue: 243 / 255, alpha: 1)
    static let muted = NSColor(srgbRed: 139 / 255, green: 148 / 255, blue: 158 / 255, alpha: 1)
    static let rule = NSColor(srgbRed: 240 / 255, green: 246 / 255, blue: 252 / 255, alpha: 0.1)
}
/// Heading text/icon colour of the note: bright yellow on its dark surface.
let noteHeadingColor = NSColor(rgba: AppearanceRule.noteHeadingColor)
/// Corner radius of every floating surface (explainer, note, mirror, prompt card, settings card).
let surfaceCornerRadius: CGFloat = 14
/// Width of the outline of every surface (bar, explainer, note, mirror, prompt card, settings card):
/// one point. The colour says which surface it is; the line itself stays as thin as a window's edge.
let surfaceBorderWidth: CGFloat = 1

/// Opacity of a surface's background: the wanted value, or opaque while "Reduce transparency" is on.
func surfaceAlpha(_ wanted: CGFloat) -> CGFloat {
    CGFloat(AppearanceRule.surfaceAlpha(Double(wanted), reduceTransparency: DisplayOptions.reduceTransparency))
}

// MARK: materials

/// A stretchable mask with rounded corners, for a material that must not show outside its surface.
func roundedMask(radius: CGFloat) -> NSImage {
    let side = radius * 2 + 1
    let image = NSImage(size: NSSize(width: side, height: side), flipped: false) { rect in
        NSColor.black.setFill()
        NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
        return true
    }
    image.capInsets = NSEdgeInsets(top: radius, left: radius, bottom: radius, right: radius)
    image.resizingMode = .stretch
    return image
}

/// The material behind a translucent surface: it blurs what is under the surface, so text on it
/// stays readable over any app (a menu bar, a page of text).
///
/// Why it exists: a plain half-transparent colour let the words underneath show through the status
/// line and the conversation. The HUD's windows are never active, and a material follows its
/// window's state by default, so the state is pinned to active. Used by the bar and the mirror,
/// with the surface's own colour over it as a tint.
func makeHUDMaterial(cornerRadius: CGFloat) -> NSVisualEffectView {
    let view = NSVisualEffectView()
    view.material = .hudWindow
    view.blendingMode = .behindWindow
    view.state = .active
    view.maskImage = roundedMask(radius: cornerRadius)
    view.autoresizingMask = [.width, .height]
    return view
}

// MARK: Liquid Glass

/// Create and configure an `NSGlassEffectView` for the Status bar.
///
/// Uses regular style and a dark tint (so white bar text stays legible over bright content), and embeds
/// `contentView` inside `NSGlassEffectView.contentView` as required by AppKit's z-order contract.
///
/// @param cornerRadius - Current bar corner radius.
/// @param tintColor - Dark (or stopped-red) tint applied to the glass.
/// @param contentView - The bar's dimming/controls view embedded inside the glass.
/// @returns The configured glass view.
func makeBarGlassView(cornerRadius: CGFloat, tintColor: NSColor, contentView: NSView) -> NSGlassEffectView {
    let glass = NSGlassEffectView(frame: .zero)
    glass.autoresizingMask = [.width, .height]
    glass.style = .regular
    updateBarGlassView(glass, cornerRadius: cornerRadius, tintColor: tintColor)
    glass.contentView = contentView
    return glass
}

/// Update an existing `NSGlassEffectView`'s corner radius and tint colour.
func updateBarGlassView(_ glass: NSGlassEffectView, cornerRadius: CGFloat, tintColor: NSColor) {
    glass.cornerRadius = cornerRadius
    glass.tintColor = tintColor
}
