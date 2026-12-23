// Shape, colour, lineWidth and fade of the screen border as plain functions: the outline's distance
// field, the fall-off of the glow and what its strength adds, the bounded lineWidth, the stretchable
// image Border.swift hands to a layer, one step of the fade, and how long the border stays as a sample
// while a slider of its settings moves. Foundation only: scripts/hud-unit compiles this file without
// the rest of the HUD.
import Foundation

/// The glowing blue border around every screen while the agent has the Mac.
///
/// Why it exists: the border is drawn from one small image that a layer stretches over the screen,
/// and the image's pixels are numbers a test can check without a screen (U11 to U17, U22 to U25).
/// The numbers were measured from the owner's reference capture. Read by
/// {@link HUD.updatePerformingBorder}, which builds the image per screen, and by
/// {@link HUD.stepBorderFade}.
enum BorderGlow {
    /// The border's colour as sRGB bytes (`#409CFF`), line and glow alike.
    ///
    /// This blue means "the agent has the Mac": it is the glow at the edge of the screen and is
    /// used for nothing else. The Mirror's blue ({@link accent}) is a thin line on a window and
    /// means the conversation.
    static let red: UInt8 = 64
    static let green: UInt8 = 156
    static let blue: UInt8 = 255
    /// Corner radius of the outline, in points: the reference's, not the floating surfaces'.
    static let cornerRadius = 15.0
    /// Points the glow reaches inside the line; beyond it the screen is clear.
    static let reach = 48.0
    /// The widest line the image is built for, in points: the top of the setting `border.width`.
    static let widestLine = 8.0
    /// The strongest glow, the top of the setting `border.glowStrength`. Its bottom, 1, is the measured glow alone.
    static let strongest = 5.0
    /// Seconds the border takes to fade in or out.
    static let fade = 0.2
    /// Width of the dark keyline inside the border when the glow is off (Reduce transparency), in
    /// points: lifts contrast on white pages past 3:1 (the blue line alone is 2.8:1).
    static let keylineWidth = 1.0
    /// Opacity of the dark inner keyline (black at 60%: 5.7:1 against white, and < 255 alpha so it
    /// stays distinct from the solid outer line).
    static let keylineAlpha = 0.6

    /// Distance from a point to the outline of a rounded square.
    ///
    /// The usual rounded-box distance with its sign turned, so that the inside counts up from the
    /// outline.
    ///
    /// @param x - The point's distance from the square's left edge, in points.
    /// @param y - The point's distance from the square's top edge.
    /// @param side - Side of the square.
    /// @param radius - Corner radius of the square.
    /// @returns Points to the outline: positive inside, negative outside.
    static func depth(x: Double, y: Double, side: Double, radius: Double) -> Double {
        let half = side / 2 - radius
        let qx = abs(x - side / 2) - half
        let qy = abs(y - side / 2) - half
        return radius - (hypot(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0))
    }

    /// Opacity of the border at a depth inside the outline.
    ///
    /// The line is opaque so that it shows over any page; the glow starts at 42% just inside it and
    /// falls off as the reference's does (within 0.03 of its nine measured points).
    ///
    /// @param depth - Points inside the outline; negative is outside.
    /// @param lineWidth - Width of the opaque line, in points.
    /// @param glow - False with "Reduce transparency": the line alone.
    /// @returns 1 across the line, the glow inside it up to {@link BorderGlow.reach}, 0 elsewhere.
    static func alpha(depth: Double, lineWidth: Double, glow: Bool) -> Double {
        // Outside the outline nothing is drawn
        if depth < 0 { return 0 }
        if depth < lineWidth { return 1 }
        let inside = depth - lineWidth
        if !glow || inside > reach { return 0 }
        return 0.29 * exp(-inside / 1.6) + 0.13 * exp(-inside * inside / 512)
    }

    /// Opacity the setting `border.glowStrength` adds to the glow, at a distance from one edge of the screen.
    ///
    /// Why it exists: the owner wanted a stronger light than the reference's (issue 246). It is brighter and reaches
    /// further in, and it is soft right up to the line: the measured glow is steep there, and multiplying it made the
    /// line look wider.
    ///
    /// @param distance - Points from the edge, inside the screen.
    /// @param strength - 1 (adds nothing) to {@link BorderGlow.strongest}; a value outside counts as the nearer end.
    /// @returns The opacity laid over the measured glow, 0 to 0.6.
    static func addedLight(distance: Double, strength: Double) -> Double {
        let steps = min(strongest, max(1, strength)) - 1
        let spread = 1 + steps * 0.35
        return 0.15 * steps * exp(-distance * distance / (512 * spread * spread))
    }

    /// Points of the image that are never stretched, on every side.
    ///
    /// More than the widest line with the measured glow (64), and as far as the added light can be seen: past it the
    /// one stretched point, which covers the whole screen, stays clear.
    ///
    /// @param strength - The strength the image is for.
    /// @returns 64 at 1, 138 at 5.
    static func cap(strength: Double) -> Double {
        var cap = 64.0
        // Half of the smallest step a byte can show rounds to nothing, and in the stretched point two edges add up
        while 2 * addedLight(distance: cap, strength: strength) * 255 >= 0.5 { cap += 1 }
        return cap
    }

    /// Side of the stretchable image in points: a cap on each side and one point between them.
    static func side(strength: Double) -> Double { 2 * cap(strength: strength) + 1 }

    /// Width of the line on one screen, in points.
    ///
    /// Why it exists: the width is the user's choice (the setting `border.width`, two points unless
    /// changed), and the display and the image bound it. `settings.json` is read as it is, so a value
    /// edited by hand can lie far above the slider's top; the image keeps its middle clear only for
    /// lines up to {@link BorderGlow.widestLine}, and a wider line spreads the glow over the stretched
    /// middle until the whole screen is blue. Called by {@link HUD.applyBorderImage} (through
    /// `performingBorderWidth`) for every screen, on every refresh tick and when the setting changes.
    ///
    /// @param chosen - The setting `border.width`, in points, as it is stored.
    /// @param scale - Pixels per point of the screen; one physical pixel is the thinnest line drawn.
    /// @returns The chosen width, at least one physical pixel and at most {@link BorderGlow.widestLine}.
    ///
    /// @example
    /// ```swift
    /// BorderGlow.lineWidth(chosen: 64, scale: 2)  // 8
    /// ```
    static func lineWidth(chosen: Double, scale: Double) -> Double {
        // Thinner than one physical pixel is drawn as a faint blur
        let visible = max(chosen, 1 / max(1, scale))
        // Above the slider's top (a settings.json edited by hand): the widest line the image is built for
        return min(widestLine, visible)
    }

    /// The stretchable image of the border.
    ///
    /// Called by {@link HUD.updatePerformingBorder} when a screen's scale, the line's width, the glow or its
    /// strength differs from what its image was built for.
    ///
    /// @param scale - Pixels per point of the screen the image is for.
    /// @param lineWidth - Width of the opaque line, in points.
    /// @param glow - False with "Reduce transparency".
    /// @param strength - The setting `border.glowStrength`; without the glow it changes nothing but the image's size.
    /// @returns Premultiplied RGBA bytes in sRGB, `side(strength:) · scale` pixels square, rows from the top.
    ///
    /// @example
    /// ```swift
    /// let bytes = BorderGlow.pixels(scale: 2, lineWidth: 2, glow: true)  // 258 × 258 × 4 bytes
    /// ```
    static func pixels(scale: Int, lineWidth: Double, glow: Bool, strength: Double = 1) -> [UInt8] {
        let scale = max(1, scale)
        let side = side(strength: strength)
        let count = Int(side) * scale
        let pixelHalf = 0.5 / Double(scale)
        // The added light of each column from its nearer side; the rows have the same
        let added = (0..<count).map { index -> Double in
            let place = (Double(index) + 0.5) / Double(scale)
            return addedLight(distance: min(place, side - place), strength: strength)
        }
        var bytes = [UInt8](repeating: 0, count: count * count * 4)
        for row in 0..<count {
            for column in 0..<count {
                // The pixel's centre and depth interval across the outline, in points
                let x = (Double(column) + 0.5) / Double(scale)
                let y = (Double(row) + 0.5) / Double(scale)
                let inside = depth(x: x, y: y, side: side, radius: cornerRadius)
                let hi = inside + pixelHalf
                guard hi > 0 else { continue }
                let lo = max(0, inside - pixelHalf)
                // Fraction of this pixel inside the solid blue line [0, lineWidth]: gives partial
                // coverage on both the outer corner and the inner edge (so 1.5 pt differs from 1 pt on 1x)
                let lineFrac = max(0, min(hi, lineWidth) - lo) * Double(scale)
                let afterLineLo = max(lo, lineWidth)
                let afterLineLen = max(0, hi - afterLineLo)
                let blueOpacity: Double
                let totalOpacity: Double
                if glow {
                    // Fraction past the line contributes the glow sampled at that sub-interval's midpoint
                    let glowFrac = afterLineLen * Double(scale)
                    let measured = glowFrac > 0 ? alpha(depth: (afterLineLo + hi) / 2, lineWidth: lineWidth, glow: true) : 0
                    // Two edges light a corner together, which rounds the light there. Laid over the measured glow it
                    // never reaches the line's full opacity, and at a strength of 1 it is exactly 0
                    let light = added[column] + (1 - added[column]) * added[row]
                    blueOpacity = lineFrac + glowFrac * (measured + (1 - measured) * light)
                    totalOpacity = blueOpacity
                } else {
                    // Without the glow (Reduce transparency), a 1 pt dark inner
                    // keyline right inside the line keeps non-text contrast >= 3:1 over white pages
                    let keyHi = min(hi, lineWidth + keylineWidth)
                    let keyFrac = max(0, keyHi - afterLineLo) * Double(scale)
                    blueOpacity = lineFrac
                    totalOpacity = lineFrac + keyFrac * keylineAlpha
                }
                let offset = (row * count + column) * 4
                bytes[offset] = UInt8((Double(red) * blueOpacity).rounded())
                bytes[offset + 1] = UInt8((Double(green) * blueOpacity).rounded())
                bytes[offset + 2] = UInt8((Double(blue) * blueOpacity).rounded())
                bytes[offset + 3] = UInt8((255 * totalOpacity).rounded())
            }
        }
        return bytes
    }

    /// True when the border has its glow, false when it is the line alone.
    ///
    /// "Reduce transparency" asks for no see-through glow. Called by {@link HUD.updatePerformingBorder}
    /// for every screen's image.
    ///
    /// @param reduceTransparency - The system's "Reduce transparency" display setting.
    /// @returns False when the setting is on.
    static func glows(reduceTransparency: Bool) -> Bool {
        !reduceTransparency
    }

    /// Seconds a fade of the border lasts.
    ///
    /// @param hudHidden - The user has hidden the HUD with its shortcut: it goes and comes at once.
    /// @returns {@link BorderGlow.fade}, or 0 when the border must appear and go at once.
    static func fadeDuration(hudHidden: Bool) -> Double {
        hudHidden ? 0 : fade
    }

    /// The border's opacity one timer tick later.
    ///
    /// Why it exists: the fade is plain state that a timer steps, not an animation of the window
    /// server, so a change of the target turns it around from where it is and a check can read it.
    /// Called by {@link HUD.stepBorderFade} on the fast timer.
    ///
    /// @param current - The opacity now, 0 to 1.
    /// @param target - The opacity wanted, 0 or 1.
    /// @param dt - Seconds since the previous tick.
    /// @param duration - Seconds a whole fade lasts ({@link BorderGlow.fadeDuration}).
    /// @returns `current` moved toward `target` by `dt / duration`, never past it; `target` at
    ///   once when `duration` is 0.
    static func fadeStep(current: Double, target: Double, dt: Double, duration: Double) -> Double {
        guard duration > 0 else { return target }
        let step = max(0, dt) / duration
        let next = current < target ? min(target, current + step) : max(target, current - step)
        // A hair short of the target is the target: four steps of a quarter must end the fade
        return abs(next - target) < 1e-9 ? target : next
    }
}

/// The border shown as a sample while a slider of its settings moves.
///
/// Why it exists: the border shows only while the agent has the Mac, so its width and its light could not be seen
/// while they were chosen (issue 246). It shows from the first change, stays for as long as the slider is held and 2 s
/// after. Kept by {@link HUD}; {@link ActingRule.allowsBorderSample} says when there is none.
enum BorderSample: Equatable {
    case none
    /// The primary button is down on the slider.
    case held
    /// The slider was let go, or a key moved it: gone at this value of the acting clock.
    case until(TimeInterval)

    /// Seconds the sample stays after the slider was let go.
    static let lingers = 2.0

    /// Start or go on, because a slider's value changed.
    ///
    /// @param now - The acting clock.
    /// @param buttonDown - The primary button is held. A key or an assistive tool moves the slider without it.
    static func moved(at now: TimeInterval, buttonDown: Bool) -> BorderSample {
        buttonDown ? .held : .until(now + lingers)
    }

    /// The sample one tick later.
    ///
    /// @param now - The acting clock.
    /// @param buttonDown - The primary button is held. Once it was let go, a later press elsewhere holds nothing.
    func stepped(at now: TimeInterval, buttonDown: Bool) -> BorderSample {
        switch self {
        case .held where !buttonDown: return .until(now + Self.lingers)
        case let .until(end) where now >= end: return .none
        default: return self
        }
    }
}
