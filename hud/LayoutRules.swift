// The rules of the layouts in the settings card's `Layout` menu, as plain functions: where the Status
// bar goes in Default Layout, how another surface keeps clear of the bar's strip, the area the other
// surfaces may take, where turning the layout off puts them, and how high the bar's controls are.
// Foundation and CoreGraphics only: scripts/hud-unit compiles this file without the rest of the HUD
// (hud-tests/unit/LayoutRulesTests.swift). CoreGraphics is named for the Equatable of CGRect and CGPoint
// inside LayoutReturn, which Foundation alone does not bring into this file.
import CoreGraphics
import Foundation

/// Default Layout: the Status bar directly under the macOS menu bar, across the whole screen and about
/// as high as the menu bar, where it reads like a second menu bar (issue 14).
///
/// Why it exists: the owner keeps the bar there, and getting there took a drag and two resizes that
/// a reset undid. The place is a rule of the screen's own numbers, so it is the same on every Mac and
/// a test needs no screen. Read by the HUD wherever the bar is placed (`HUD.applyLayout`,
/// `HUD.placeStatusBar`, `HUD.usableFrame`, `layout.json`), and by the row of the `Layout` menu.
enum LayoutRule {
    /// The layouts the `Layout` menu lists, in its order: the value of `layout.name` is an index here.
    /// The names are the owner's and are shown as written, not translated.
    static let names = ["Default Layout"]
    /// How far, in points, each of the bar's four numbers may be from Default Layout's and the bar
    /// still counts as in it: a frame the window server rounded is the same place.
    static let tolerance = 0.5
    /// Seconds the surfaces take to reach their places when a layout is chosen.
    static let moveSeconds = 0.25
    /// Seconds the status line says what Default Layout did (applied at the first launch, or turned
    /// off), unless a narration replaces it sooner.
    static let noticeSeconds = 4.0

    /// Height of the menu bar's strip at the top of a screen, in points.
    ///
    /// The menu bar takes the strip between the screen's frame and its visible frame; when that strip
    /// is shown (greater than 0), its measured height wins (clearing any display notch), without being
    /// inflated by `statusThickness` (which leaves a gap under a 22 pt menu bar with a 24 pt status
    /// bar thickness). While the menu bar hides itself (strip is 0), the strip it shows in when it
    /// comes down is the notch's height on a display with one, else the status bar's thickness.
    ///
    /// @param frame - The screen's frame.
    /// @param visible - The screen's visible frame (without the menu bar and the Dock).
    /// @param safeTop - The top of the screen's safe area: the notch's height, 0 without a notch.
    /// @param statusThickness - The thickness of the system's status bar.
    /// @returns The shown strip's height (at least `safeTop`), or max(`safeTop`, `statusThickness`) while hidden.
    ///
    /// @example
    /// ```swift
    /// LayoutRule.menuBarHeight(frame: CGRect(x: 0, y: 0, width: 1728, height: 1117),
    ///                          visible: CGRect(x: 0, y: 0, width: 1728, height: 1079), safeTop: 32, statusThickness: 24) // 38
    /// ```
    static func menuBarHeight(frame: CGRect, visible: CGRect, safeTop: Double, statusThickness: Double) -> Double {
        let gap = Double(frame.maxY - visible.maxY)
        // A shown menu bar has its own measured strip; statusThickness is only the hidden-bar fallback
        if gap > 0 { return max(gap, safeTop) }
        return max(safeTop, statusThickness)
    }

    /// How near the top of the screen a dragged bar sticks to it, in points: more than a hand misses by, and well under the
    /// menu bar's height, so a bar can be dragged to Default Layout's place.
    static let topSnapReach = 12.0

    /// Where a dragged bar goes: to the top of its screen when the pointer has it near the top or past it, else along with
    /// the pointer.
    ///
    /// Why it exists: a bar put at the top by hand ended a few points under it, and the menu bar showed in the gap, where a
    /// click opens a menu (issue 379). Asked at each move of a drag by the bar's grip ({@link Grip.placeWindow}).
    ///
    /// @param bar - The Status bar's frame as the pointer has it.
    /// @param screen - The frame of the screen the bar is on.
    /// @returns The bar's frame with its upper edge on the screen's, or unchanged.
    ///
    /// @example
    /// ```swift
    /// LayoutRule.snappedToTop(CGRect(x: 5, y: 1080, width: 1593, height: 33),
    ///                         screen: CGRect(x: 0, y: 0, width: 1728, height: 1117)) // (5, 1084, 1593, 33)
    /// ```
    static func snappedToTop(_ bar: CGRect, screen: CGRect) -> CGRect {
        // Past the edge counts as near: with the pointer at the top of the screen the bar's upper part would be over it
        guard Double(screen.maxY - bar.maxY) <= topSnapReach else { return bar }
        return CGRect(x: bar.minX, y: screen.maxY - bar.height, width: bar.width, height: bar.height)
    }

    /// Frame of the Status bar in Default Layout, in screen points (origin at the bottom left).
    ///
    /// Across the whole screen, its top edge on the menu bar's lower edge, as high as the menu bar
    /// between 24 and 44 pt: a control cannot be used in less, and more would cover more than a
    /// window's title bar.
    ///
    /// @param frame - The screen's frame.
    /// @param visible - The screen's visible frame.
    /// @param safeTop - The notch's height, 0 without a notch.
    /// @param statusThickness - The thickness of the system's status bar.
    /// @returns x = frame.minX, width = frame.width, height = min(44, max(24, m)), top edge at
    ///   frame.maxY − m, where m is {@link LayoutRule.menuBarHeight}.
    ///
    /// @example
    /// ```swift
    /// // A 38 pt menu bar: a bar 38 pt high directly under it
    /// LayoutRule.defaultBarFrame(frame: CGRect(x: 0, y: 0, width: 1728, height: 1117),
    ///                            visible: CGRect(x: 0, y: 0, width: 1728, height: 1079), safeTop: 32, statusThickness: 24)
    /// // (0, 1041, 1728, 38)
    /// ```
    static func defaultBarFrame(frame: CGRect, visible: CGRect, safeTop: Double, statusThickness: Double) -> CGRect {
        let menuBar = menuBarHeight(frame: frame, visible: visible, safeTop: safeTop, statusThickness: statusThickness)
        let height = min(44, max(24, menuBar))
        return CGRect(x: Double(frame.minX), y: Double(frame.maxY) - menuBar - height, width: Double(frame.width), height: height)
    }

    /// Height of a surface's header strip (Explainer and Mirror are 36 pt): a floating bar only
    /// trims a surface when it overlaps this header strip, not anywhere across the upper half.
    static let surfaceHeaderHeight = 36.0

    /// A surface's frame moved out from under the Status bar's strip.
    ///
    /// Why it exists: in Default Layout the bar lies over the top of the screen, where the Explainer,
    /// the Mirror and the Dialog had their top edge. Applying the layout and the default frames
    /// of the Explainer and the Mirror take each frame through this rule. Its top edge is lowered to
    /// the bar's lower edge; when that leaves less than `minHeight`, the frame keeps `minHeight` with
    /// its top edge at the bar's lower edge and moves down instead. Clearing the bar wins over staying
    /// on screen: the lower edge may then pass the screen's lower edge.
    ///
    /// @param surface - The surface's frame.
    /// @param bar - The Status bar's frame.
    /// @param minHeight - The least height the surface keeps (the Explainer 240, the Mirror the least
    ///   height of its zoom, 220 before its Input box is laid out, the Dialog its own height).
    /// @param inLayout - True when `bar` is a Default Layout bar: any intersecting surface is cleared
    ///   even when the bar crosses its lower half.
    ///   False for a floating bar: only clears when the bar overlaps the surface's header strip.
    /// @param headerHeight - Height of the surface's header strip for the floating-bar guard.
    /// @returns The frame unchanged when it does not intersect the bar (or, for a floating bar, when
    ///   the bar does not overlap its header strip); else the cleared frame.
    ///
    /// @example
    /// ```swift
    /// LayoutRule.cleared(CGRect(x: 1002, y: 0, width: 726, height: 1093), of: CGRect(x: 0, y: 1069, width: 1728, height: 24), minHeight: 240)
    /// // (1002, 0, 726, 1069)
    /// ```
    static func cleared(_ surface: CGRect, of bar: CGRect, minHeight: Double,
                        inLayout: Bool = false, headerHeight: Double = surfaceHeaderHeight) -> CGRect {
        guard surface.intersects(bar) else { return surface }
        // A floating bar only obscures a surface's header when it intersects that top strip
        if !inLayout {
            let band = min(surface.height, max(0, CGFloat(headerHeight)))
            let header = CGRect(x: surface.minX, y: surface.maxY - band, width: surface.width, height: band)
            guard header.intersects(bar) else { return surface }
        }
        let top = Double(bar.minY)
        let left = top - Double(surface.minY)
        // Enough is left under the bar: the lower edge stays where it was
        if left >= minHeight {
            return CGRect(x: Double(surface.minX), y: Double(surface.minY), width: Double(surface.width), height: left)
        }
        // Too little is left: the least height, hanging from the bar's lower edge
        return CGRect(x: Double(surface.minX), y: top - minHeight, width: Double(surface.width), height: minHeight)
    }

    /// Hold a dragged surface's top edge under a Default Layout bar at drag release, keeping its
    /// height whenever it fits in the usable height below the bar.
    ///
    /// Why it exists: dragging an Explainer, Mirror or Note upward after Default Layout was applied
    /// leaves its header under the bar. Called on drag release of those three surfaces.
    ///
    /// @param surface - The surface's frame at drag release.
    /// @param bar - The Status bar's frame.
    /// @param usable - The usable frame of the surface's screen ({@link LayoutRule.usable}).
    /// @param inLayout - True while the Status bar is in Default Layout.
    /// @param minHeight - Minimum height if the surface is taller than the room under the bar.
    /// @returns The frame unchanged when the bar is not in Default Layout or does not intersect the
    ///   surface; else shifted so its top edge sits at `bar.minY` (trimmed only if taller than usable).
    static func heldUnderBar(_ surface: CGRect, bar: CGRect, usable: CGRect, inLayout: Bool, minHeight: Double) -> CGRect {
        guard inLayout, surface.intersects(bar) else { return surface }
        let top = Double(bar.minY)
        let maxHeight = max(minHeight, top - Double(usable.minY))
        let height = min(Double(surface.height), maxHeight)
        return CGRect(x: Double(surface.minX), y: top - height, width: Double(surface.width), height: height)
    }

    /// Resolve a stored `layout.name` value from `settings.json` to a name in {@link LayoutRule.names}
    /// without trapping on values outside `Int`'s range (such as `1e20`, `-1e20`, `NaN`, or infinity).
    ///
    /// @param storedValue - Raw Double value of `layout.name`.
    /// @returns The matching layout name, or Default Layout when out of range or non-finite.
    static func name(for storedValue: Double) -> String {
        guard storedValue.isFinite, storedValue >= 0, storedValue < Double(names.count) else { return names[0] }
        let index = Int(storedValue)
        return names.indices.contains(index) ? names[index] : names[0]
    }

    /// The area of a screen another surface may be placed or clamped in.
    ///
    /// Why it exists: a surface placed in the screen's visible frame starts right under the menu bar,
    /// which is where the Status bar lies in Default Layout, so a Code preview's header (path, copy,
    /// pin, close) ended under the bar. Called by `HUD.usableFrame(of:)`, which every placing and
    /// clamping of a surface goes through.
    ///
    /// @param visible - The screen's visible frame.
    /// @param bar - The Status bar's frame.
    /// @param inLayout - True while the bar is in its layout place on this screen.
    /// @returns The visible frame cut at the bar's lower edge while the bar is in its layout place;
    ///   the visible frame as it is otherwise.
    static func usable(visible: CGRect, bar: CGRect, inLayout: Bool) -> CGRect {
        // A bar dragged away covers what it covers: the other surfaces keep the whole visible frame
        guard inLayout, bar.minY < visible.maxY else { return visible }
        return CGRect(x: Double(visible.minX), y: Double(visible.minY), width: Double(visible.width),
                      height: max(0, Double(bar.minY - visible.minY)))
    }

    /// True when the bar is at a layout's frame, each of its four numbers within
    /// {@link LayoutRule.tolerance}.
    ///
    /// Why it exists: one test says whether the bar is in Default Layout, for the title of the
    /// `Layout` menu's button and its checkmark, for `top` in `layout.json` and for
    /// {@link LayoutRule.usable}, so the three never disagree.
    ///
    /// @param bar - The Status bar's frame.
    /// @param layout - The layout's frame for the bar on the same screen.
    static func isIn(_ bar: CGRect, layout: CGRect) -> Bool {
        let pairs = [(bar.minX, layout.minX), (bar.minY, layout.minY), (bar.width, layout.width), (bar.height, layout.height)]
        return pairs.allSatisfy { abs(Double($0.0 - $0.1)) <= tolerance }
    }

    /// The `top` of `layout.json`: how far the bar's lower edge is under the top edge of its screen.
    ///
    /// Why it exists: `dw stage` and `dw layout` start the app windows there, under the bar. Read
    /// by `HUD.writeLayoutFile`.
    ///
    /// @param screen - The frame of the screen the bar is on.
    /// @param bar - The Status bar's frame.
    /// @returns The distance in points, rounded up: a window placed there never reaches under the bar.
    static func top(screen: CGRect, bar: CGRect) -> Int {
        Int(Double(screen.maxY - bar.minY).rounded(.up))
    }

    /// The widest the Status bar started before layouts, and its height then, in points.
    static let widthBeforeLayouts = 1240.0
    static let heightBeforeLayouts = 60.0

    /// Where the Status bar starts at launch, from the frame files a drag or a resize saved
    /// (`hud-position`, `hud-width`, `hud-height`).
    ///
    /// Why it exists: a version before layouts saved the bar's place at every launch, but its width
    /// only after a resize of the width or a `dw stage`, and its height only after a resize of the
    /// height: a place alone is the usual state of such an install. Filled with Default Layout's
    /// numbers, that place gave a bar as wide as the screen from its old left edge, its stop button
    /// off the screen. A saved place keeps the frame the version before gave it; a bar with no saved
    /// place starts in Default Layout. Called by `HUD.placeStatusBar` at launch and after a reset.
    ///
    /// @param screen - The frame of the screen the bar starts on.
    /// @param layout - Default Layout's frame for the bar on that screen ({@link LayoutRule.defaultBarFrame}).
    /// @param place - The saved place (the bar's lower-left corner), nil when none is saved.
    /// @param width - The saved width, nil when none is saved.
    /// @param height - The saved height, nil when none is saved.
    /// @returns With a saved place: there, the saved width or min(1240, screen width − 40), the saved
    ///   height or 60. Without one: Default Layout's left and top edge, the saved width and height or
    ///   the layout's.
    ///
    /// @example
    /// ```swift
    /// LayoutRule.launchFrame(screen: CGRect(x: 0, y: 0, width: 1728, height: 1117), layout: CGRect(x: 0, y: 1069, width: 1728, height: 24),
    ///                        place: CGPoint(x: 244, y: 22), width: nil, height: nil) // (244, 22, 1240, 60)
    /// ```
    static func launchFrame(screen: CGRect, layout: CGRect, place: CGPoint?, width: Double?, height: Double?) -> CGRect {
        // A saved place: the frame the version before layouts gave it
        if let place {
            return CGRect(x: Double(place.x), y: Double(place.y), width: width ?? min(widthBeforeLayouts, Double(screen.width) - 40),
                          height: height ?? heightBeforeLayouts)
        }
        // No place: the layout's top-left corner, whatever width and height were saved
        let h = height ?? Double(layout.height)
        return CGRect(x: Double(layout.minX), y: Double(layout.maxY) - h, width: width ?? Double(layout.width), height: h)
    }

    /// Keep the saved Status bar reachable after a scale change.
    ///
    /// HUD.placeStatusBar and screenParametersChanged restore the bar only when the display
    /// holds its top edge (within one point of rounding) and at least 24 points of its height.
    /// A partly visible bar that the user dragged past a side stays there.
    static func isOnScreen(_ frame: CGRect, screen: CGRect) -> Bool {
        screen.minY + min(24, frame.height) <= frame.maxY && frame.maxY <= screen.maxY + 1
            && frame.minX < screen.maxX && screen.minX < frame.maxX
    }

    /// True when the bar's saved frame matches the frame recorded when Default Layout last placed it.
    ///
    /// Why it exists: a bar saved in Default Layout on a wider display (for example 2560 × 1117) and
    /// restored on a narrower display of the same height (1728 × 1117) would otherwise keep the wider
    /// width and put 停止 past the right edge. When the saved frame matches the recorded layout frame,
    /// launch recomputes Default Layout for the screen it starts on.
    static func wasInLayout(saved: CGRect, recordedLayoutFrame: CGRect?) -> Bool {
        guard let recorded = recordedLayoutFrame else { return false }
        return isIn(saved, layout: recorded)
    }

    /// How `HUD.placeStatusBar` places the Status bar at launch from its saved files.
    enum LaunchPlacement: Equatable {
        /// Restore a user-placed bar on the display as saved.
        case saved(CGRect)
        /// Place in Default Layout (or with a saved width/height and no saved place) and persist if allowed.
        case inLayout(CGRect)
        /// Show in Default Layout without modifying the saved files (the saved frame lies off every screen).
        case offScreenFallback(CGRect)
    }

    /// Resolve the Status bar's launch placement from its saved files and the recorded Default Layout frame.
    ///
    /// @param screen - The frame of the screen the bar starts on.
    /// @param layout - Default Layout's frame on that screen.
    /// @param place - Saved `hud-position`, nil when absent.
    /// @param width - Saved `hud-width`, nil when absent.
    /// @param height - Saved `hud-height`, nil when absent.
    /// @param recordedLayoutFrame - Saved `hud-layout` frame written when the bar was placed in Default Layout.
    /// @returns Whether to restore `saved`, recompute Default Layout, or fall back off-screen without writing files.
    static func resolveLaunch(screen: CGRect, layout: CGRect,
                              place: CGPoint?, width: Double?, height: Double?,
                              recordedLayoutFrame: CGRect?) -> LaunchPlacement {
        let saved = launchFrame(screen: screen, layout: layout, place: place, width: width, height: height)
        // A bar saved in Default Layout (all three files match hud-layout): recompute for this screen
        if place != nil, width != nil, height != nil, wasInLayout(saved: saved, recordedLayoutFrame: recordedLayoutFrame) {
            return .inLayout(layout)
        }
        // No saved place (new install or reset): start at launchFrame if on screen, else Default Layout fallback
        if place == nil {
            return isOnScreen(saved, screen: screen) ? .inLayout(saved) : .offScreenFallback(layout)
        }
        // User-placed bar: restore if on the display, else show in Default Layout keeping its files
        return isOnScreen(saved, screen: screen) ? .saved(saved) : .offScreenFallback(layout)
    }

    /// Result of placing a user-dragged Dialog: its resting frame, whether it is parked off a
    /// screen edge, and where it reveals on hover (inside the usable frame, never behind the bar).
    struct AskPlacement: Equatable {
        let resting: CGRect
        let parked: Bool
        let revealed: CGRect
    }

    /// Place a user-dragged Dialog on a display, deciding parking before clamping under the
    /// usable top and revealing a parked Dialog inside `visible` (clear of the Status bar).
    ///
    /// @param origin - Saved bottom-left origin (`ask-position`).
    /// @param size - Dialog width and height in whole points.
    /// @param screen - Full display frame.
    /// @param visible - Usable frame of the display (`HUD.usableFrame`).
    /// @param strip - Points kept on screen when parked (default 44).
    /// @param grewFromUnparked - True when this exact saved origin was previously placed unparked on
    ///   screen and only grew upward on a taller question: grows down under `visible.maxY` instead of parking.
    static func dialogPlacement(origin: CGPoint, size: CGSize, screen: CGRect, visible: CGRect,
                             strip: Double = 44, grewFromUnparked: Bool = false) -> AskPlacement {
        let w = Double(size.width), h = Double(size.height)
        let clampedX = min(max(Double(screen.minX) - w + strip, Double(origin.x)), Double(screen.maxX) - strip)
        let clampedY = min(max(Double(screen.minY) - h + strip, Double(origin.y)), Double(screen.maxY) - strip)
        var frame = CGRect(x: clampedX, y: clampedY, width: w, height: h)
        // An unparked Dialog that grew taller grows down under visible.maxY before checking screen edges,
        // so upward height growth keeps it unparked while horizontal or bottom overflow still parks it
        if grewFromUnparked, Double(frame.maxY) > Double(visible.maxY) {
            frame.origin.y = CGFloat(Double(visible.maxY) - h)
        }
        // Decide parked BEFORE pulling non-grown Dialogs under visible.maxY so a Dialog saved partly
        // above the top edge stays parked
        let parked = !screen.contains(frame)
        if !parked, Double(frame.maxY) > Double(visible.maxY) {
            // Keep its upper edge at the usable frame's top: never inside the bar's strip
            frame.origin.y = CGFloat(Double(visible.maxY) - h)
        }
        // Reveal inside the usable frame so a Dialog parked at the top opens under the bar, not behind it
        let revealX = min(max(Double(visible.minX), Double(frame.minX)), Double(visible.maxX) - w)
        let revealY = min(max(Double(visible.minY), Double(frame.minY)), Double(visible.maxY) - h)
        let revealed = CGRect(x: revealX, y: revealY, width: w, height: h)
        return AskPlacement(resting: frame, parked: parked, revealed: revealed)
    }

    /// Where a Dialog that is not parked goes when it would cover the Explainer: a Dialog that follows
    /// the bar steps aside to the first side of the Explainer with room (left, right, under, over), 8 pt
    /// from it; a Dialog the user placed stays where they dropped it, over the Explainer too.
    ///
    /// Why it exists: a Dialog dropped in the middle of the screen went back to the left edge. A Dialog over
    /// the Explainer stepped aside on every refresh, the one the user had just placed included. Such a
    /// Dialog now goes behind the Explainer at a click in the page instead (`HUD.tuckDialog`). Called by
    /// `HUD.dialogFrame` at every refresh of an unparked Dialog.
    ///
    /// @param dialog - The Dialog's frame.
    /// @param reading - The Explainer's frame while it is on screen; nil while it is not.
    /// @param visible - The usable frame of the Dialog's screen (`HUD.usableFrame`).
    /// @param userPlaced - True when the Dialog stands where the user dragged it (`ask-position`).
    /// @returns The Dialog's frame: moved along one axis, or as it was.
    static func dialogStepAside(_ dialog: CGRect, reading: CGRect?, visible: CGRect, userPlaced: Bool) -> CGRect {
        // A place the user chose is kept; a Dialog clear of the Explainer has nothing to step aside from
        guard !userPlaced, let reading, dialog.intersects(reading) else { return dialog }
        var frame = dialog
        let w = dialog.width, h = dialog.height
        // The nearest side that has room for the whole Dialog, in this order
        if reading.minX - w - 8 >= visible.minX { frame.origin.x = reading.minX - w - 8 }
        else if reading.maxX + 8 + w <= visible.maxX { frame.origin.x = reading.maxX + 8 }
        else if reading.minY - h - 8 >= visible.minY { frame.origin.y = reading.minY - h - 8 }
        else if reading.maxY + 8 + h <= visible.maxY { frame.origin.y = reading.maxY + 8 }
        return frame
    }
}

/// What `layout.json` says about the Status bar, as plain values: the HUD writes the file again
/// whenever the record differs from the one it wrote last.
///
/// Why it exists: whether the bar is in Default Layout depends on the layout's frame as well as on the
/// bar's (the menu bar's strip changes when it hides itself, or with the display's settings), so a bar
/// that did not move can leave the layout. The record holds that answer (`top`), and its comparison
/// sees it. Made by {@link LayoutRule.record}; compared and written by `HUD.writeLayoutFile`.
struct LayoutRecord: Equatable {
    let name: String
    let pid: Int
    let screen: CGRect
    let bar: CGRect
    let primary: Bool
    /// The bar's lower edge under the screen's top, rounded up; nil while the bar is out of the layout.
    let top: Int?
    /// The visible frame's lower edge under the screen's top, rounded down to stay above the Dock.
    let bottom: Int?
}

extension LayoutRule {
    /// What `layout.json` says, from the bar, its screen and Default Layout's frame there.
    ///
    /// @param name - The layout's name (`Default Layout`).
    /// @param pid - The HUD's process.
    /// @param screen - The frame of the screen the bar is on.
    /// @param visible - The screen's visible frame, which excludes a Dock that stays on screen.
    /// @param bar - The bar's frame.
    /// @param primary - True when that screen is the primary display.
    /// @param layout - Default Layout's frame for the bar on that screen.
    /// @returns The record, with `top` only while the bar is in the layout ({@link LayoutRule.isIn}).
    static func record(name: String, pid: Int, screen: CGRect, visible: CGRect, bar: CGRect, primary: Bool, layout: CGRect) -> LayoutRecord {
        let active = isIn(bar, layout: layout)
        // agent-desktop measures both edges down from the display's top.
        return LayoutRecord(name: name, pid: pid, screen: screen, bar: bar, primary: primary,
                            top: active ? top(screen: screen, bar: bar) : nil,
                            bottom: active ? Int((screen.maxY - visible.minY).rounded(.down)) : nil)
    }
}

/// One set of kept frame files, as the HUD read it from `layout-last/` or `layout-before/`.
///
/// Why it exists: turning Default Layout off puts the surfaces back at frames kept before it was
/// applied, and which kept frame counts is a rule ({@link LayoutRule.offPlan}) that a test reads
/// without files. Made by `HUD.turnOffLayout`.
struct KeptFrames: Equatable {
    /// True when the set's mark `.kept` is there: every copy of the set was made.
    let whole: Bool
    /// The text of each file of the set that is there, by its name (`hud-position`, `hud-width`,
    /// `hud-height`, `explain-frame`, `mirror-frame`, `ask-position`).
    let files: [String: String]
}

/// Where turning Default Layout off puts one surface.
enum LayoutReturn<Place: Equatable>: Equatable {
    /// The place a kept set holds: the surface's file is written back as that set keeps it. `set` is
    /// the set's index in the list {@link LayoutRule.offPlan} was given.
    case kept(set: Int, place: Place)
    /// The surface's default frame: its file is removed.
    case byDefault

    /// The index of the set the surface's file is written back from; nil at its default frame.
    var set: Int? {
        if case let .kept(set, _) = self { return set }
        return nil
    }
}

/// Where turning Default Layout off puts every surface ({@link LayoutRule.offPlan}).
struct LayoutOffPlan: Equatable {
    /// The Status bar's frame.
    let bar: CGRect
    /// The set whose three files of the bar are written back as it keeps them; nil for the frame a HUD
    /// gave the bar before layouts, which is saved in all three.
    let barSet: Int?
    let explainer: LayoutReturn<CGRect>
    let mirror: LayoutReturn<CGRect>
    /// A Dialog the user placed: the Dialog's lower-left corner (`ask-position`).
    let dialog: LayoutReturn<CGPoint>
}

extension LayoutRule {
    /// The frame a HUD gave the Status bar before layouts: min(1240, screen width − 40) by 60 pt, centred
    /// on the screen, 22 pt above its lower edge.
    ///
    /// @param screen - The frame of the screen the bar is on.
    static func frameBeforeLayouts(screen: CGRect) -> CGRect {
        let width = min(widthBeforeLayouts, Double(screen.width) - 40)
        return CGRect(x: Double(screen.midX) - width / 2, y: Double(screen.minY) + 22, width: width, height: heightBeforeLayouts)
    }

    /// Where the surfaces go when Default Layout is turned off (issue 75).
    ///
    /// Why it exists: the settings card's `Layout` menu turns the layout off, and that puts every
    /// surface back where it was before the layout was applied, read from the sets kept then.
    /// Called by `HUD.turnOffLayout` before anything moves.
    ///
    /// The bar takes the first set that is whole, whose files give a frame on the display (as
    /// a launch reads them: {@link LayoutRule.launchFrame}, {@link LayoutRule.isOnScreen}) that is not
    /// Default Layout itself on this display ({@link LayoutRule.isIn}); without one, the frame a HUD gave
    /// it before layouts. Each other surface takes the first whole set: no file there means its default
    /// frame, and a file that cannot be read or holds a frame on no screen sends it to the next set.
    ///
    /// @param sets - The kept sets in their order: `layout-last/`, then `layout-before/`.
    /// @param screen - The frame of the screen the bar is on.
    /// @param layout - Default Layout's frame for the bar on that screen.
    /// @returns Where each surface goes, and which set each file is written back from.
    ///
    /// @example
    /// ```swift
    /// LayoutRule.offPlan(sets: [], screen: CGRect(x: 0, y: 0, width: 1728, height: 1117), layout: CGRect(x: 0, y: 1069, width: 1728, height: 24))
    /// // bar (244, 22, 1240, 60), barSet nil, every other surface .byDefault
    /// ```
    static func offPlan(sets: [KeptFrames], screen: CGRect, layout: CGRect) -> LayoutOffPlan {
        // A set counts only once every copy of it was made
        let whole = sets.enumerated().filter { $0.element.whole }
        /// The numbers a file holds, read as the HUD reads its frame files; nil without the file.
        func numbers(_ text: String?) -> [Double]? {
            text.map { $0.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) } }
        }
        func point(_ text: String?) -> CGPoint? { numbers(text).flatMap { $0.count == 2 ? CGPoint(x: $0[0], y: $0[1]) : nil } }
        func number(_ text: String?) -> Double? { numbers(text).flatMap { $0.count == 1 ? $0[0] : nil } }
        func rect(_ text: String) -> CGRect? { numbers(text).flatMap { $0.count == 4 ? CGRect(x: $0[0], y: $0[1], width: $0[2], height: $0[3]) : nil } }
        // The bar: the first whole set whose files give a frame it can take, read as a launch reads them
        var bar: (frame: CGRect, set: Int)?
        for (index, set) in whole {
            let place = point(set.files["hud-position"])
            let width = number(set.files["hud-width"]), height = number(set.files["hud-height"])
            let frame = launchFrame(screen: screen, layout: layout, place: place, width: width, height: height)
            if isOnScreen(frame, screen: screen), !isIn(frame, layout: layout) {
                bar = (frame, index)
                break
            }
        }
        /// Another surface: the first whole set says where it goes.
        func surface<Place: Equatable>(_ name: String, read: (String) -> Place?, fits: (Place) -> Bool) -> LayoutReturn<Place> {
            for (index, set) in whole {
                // No file: the surface followed its default frame when the set was kept
                guard let text = set.files[name] else { return .byDefault }
                // A frame it can take; one that cannot be read or lies on no screen sends it to the next set
                if let place = read(text), fits(place) { return .kept(set: index, place: place) }
            }
            return .byDefault
        }
        // The Explainer's and the Mirror's own test of a saved frame: the display intersects it
        let onScreen: (CGRect) -> Bool = { screen.intersects($0) }
        return LayoutOffPlan(bar: bar?.frame ?? frameBeforeLayouts(screen: screen), barSet: bar?.set,
                             explainer: surface("explain-frame", read: rect, fits: onScreen),
                             mirror: surface("mirror-frame", read: rect, fits: onScreen),
                             // A Dialog keeps a strip of itself on screen wherever its place is (HUD.dialogFrame)
                             dialog: surface("ask-position", read: point, fits: { _ in true }))
    }
}

/// Height of the Status bar's controls (its buttons, the state badge and the acting label's plate)
/// on a bar of a given height, in points.
///
/// Why it exists: on a bar as thin as the menu bar the controls shrank to 14 pt (18 for those with a
/// line of text), too small a target for a press (issue 14). Called by `HUD.layoutBarForHeight`
/// whenever the bar's frame is set; the render tests draw the acting label at its heights.
///
/// @param barHeight - The bar's height.
/// @returns min(36, max(20, barHeight − 8)), and never more than barHeight − 2: 20 on a bar of 22 or
///   24 pt, 30 on one of 38 pt, 36 on one of 44 pt or more.
func barControlHeight(_ barHeight: Double) -> Double {
    min(barHeight - 2, min(36, max(20, barHeight - 8)))
}

/// Whether the pointer is on the border of a panel, where its handles are.
///
/// Why it exists: the HUD hears every move of the pointer on the screen, and nearly all of them are nowhere near a border.
/// This rect check is all that such a move costs. Read by {@link HUD.updateEdgeCursor} (issue 329).
enum PanelEdgeRule {
    /// The largest handle, a corner, is 14 pt wide and high ({@link pinEdgeHandles}).
    static let reach: Double = 14

    /// @param point - The pointer in screen coordinates.
    /// @param frame - The panel's frame in screen coordinates.
    /// @returns True within {@link PanelEdgeRule.reach} of an edge, on its inner side.
    static func isOnBorder(_ point: CGPoint, of frame: CGRect) -> Bool {
        frame.contains(point) && !frame.insetBy(dx: reach, dy: reach).contains(point)
    }
}

/// Fast-path bounding and hit-testing rules for the Status bar's click-through (issue 8).
///
/// Why it exists: the global pointer monitor fires on every `.mouseMoved` and `.leftMouseDragged`
/// event across the whole screen. Keeping the bounding check, margin constants and pure hit-test
/// rules here lets off-bar pointer moves take a single O(1) rect check without converting subview
/// coordinates, and lets `scripts/hud-unit` test every boundary case without a screen. Read by
/// `HUD.updateClickThrough`, `HUD.barTakesPointer`, `HUD.coversMenuBar` and `HUD.barHeightHandle`.
enum BarPointerRule {
    /// Extra hit padding around every bar button, grip and right-edge resize handle, in points.
    static let controlMargin: Double = 4
    /// Extra vertical hit padding around the top and bottom height-resize handles, in points.
    static let heightHandleMargin: Double = 2
    /// Bounding margin around the bar's frame that strictly encloses every control and handle hot
    /// zone (larger than {@link BarPointerRule.controlMargin} for rounding slack).
    static let hotZoneMargin: Double = 8

    /// True when a point on screen lies within `margin` points of the Status bar's frame.
    ///
    /// Why it exists: every interactive control and edge handle sits inside `barFrame`, so any point
    /// outside `barFrame` expanded by `hotZoneMargin` cannot hit a bar control. An empty frame
    /// (before the bar is placed) always returns false so it never matches points around the origin.
    ///
    /// @param point - Pointer location in screen coordinates.
    /// @param barFrame - The Status bar's window frame in screen coordinates.
    /// @param margin - Margin around `barFrame` in points (defaults to {@link BarPointerRule.hotZoneMargin}).
    /// @returns True when `barFrame` is non-empty and its expanded rect contains `point`.
    static func isNearBar(_ point: CGPoint, barFrame: CGRect, margin: Double = hotZoneMargin) -> Bool {
        guard !barFrame.isEmpty else { return false }
        return barFrame.insetBy(dx: -margin, dy: -margin).contains(point)
    }

    /// True when a pointer event or polling tick must run the full per-control click-through update.
    ///
    /// Why it exists: off-bar pointer movement makes up almost all global `.mouseMoved` traffic. When
    /// the bar is already click-through with no hovered control or active edge cursor (`!barIsActive`),
    /// moves outside the expanded bar frame can return immediately. When `barIsActive` is true, the
    /// update still runs after the pointer jumps far outside the bar so hover, click-through and any
    /// resize cursor clear immediately. During a drag started in another app (`leftButtonDown` while
    /// `!barIsActive`), sweeping across the bar skips activation so the bar neither flashes a resize
    /// cursor nor latches a bar drag.
    ///
    /// @param pointer - Pointer location in screen coordinates.
    /// @param barFrame - The Status bar's window frame in screen coordinates.
    /// @param barIsActive - True while the bar accepts mouse events, hovers a button or holds an edge cursor.
    /// @param leftButtonDown - True while the primary mouse button is currently pressed.
    /// @param margin - Bounding margin around `barFrame` in points.
    /// @returns True when the full per-control update must run; false when it can be skipped in O(1).
    static func needsUpdate(pointer: CGPoint, barFrame: CGRect, barIsActive: Bool,
                            leftButtonDown: Bool = false, margin: Double = hotZoneMargin) -> Bool {
        // Ignore drags that began outside the bar while the primary button stays held
        if leftButtonDown && !barIsActive { return false }
        return barIsActive || isNearBar(pointer, barFrame: barFrame, margin: margin)
    }

    /// True when a point on screen hits any visible control's hot zone or a height-resize handle.
    ///
    /// @param point - Pointer location in screen coordinates.
    /// @param controls - Screen rects of visible interactive controls (buttons, grip, right handle).
    /// @param shownButtons - Screen rects of currently visible bar buttons (height handles yield to them).
    /// @param heightHandles - Screen rects of the top and bottom height-resize handles.
    /// @returns True when the bar should accept clicks at `point`.
    static func takesPointer(at point: CGPoint, controls: [CGRect], shownButtons: [CGRect], heightHandles: [CGRect]) -> Bool {
        if controls.contains(where: { $0.insetBy(dx: -controlMargin, dy: -controlMargin).contains(point) }) {
            return true
        }
        return heightHandleIndex(at: point, shownButtons: shownButtons, heightHandles: heightHandles) != nil
    }

    /// True when a point lies on the part of the Status bar that covers the menu bar.
    ///
    /// Why it exists: the bar's words let a click through to what lies behind, and behind them in the menu bar is always a
    /// menu title or an icon: a click meant for the bar opened a menu (issue 374). There the whole bar takes the pointer.
    /// Asked by {@link HUD.coversMenuBar}.
    ///
    /// @param point - Pointer location in screen coordinates.
    /// @param barFrame - The Status bar's window frame in screen coordinates.
    /// @param menuBar - The strip of the menu bar on the bar's screen.
    /// @returns False for a bar that only touches the menu bar, as in Default Layout.
    static func coversMenuBar(at point: CGPoint, barFrame: CGRect, menuBar: CGRect) -> Bool {
        let covered = barFrame.intersection(menuBar)
        guard !covered.isEmpty else { return false }
        // The upper edge counts and the lower one does not (CGRect.contains has it the other way round): a pointer against
        // the top of the screen is at its maxY, and one on the first row under the menu bar is at the strip's minY
        return point.x >= covered.minX && point.x < covered.maxX && point.y > covered.minY && point.y <= covered.maxY
    }

    /// Index of the height-resize handle that takes the pointer at `point`, or nil when none does
    /// (including over any visible button's face, where the button wins).
    ///
    /// @param point - Pointer location in screen coordinates.
    /// @param shownButtons - Screen rects of currently visible bar buttons.
    /// @param heightHandles - Screen rects of the top and bottom height-resize handles.
    /// @returns Index into `heightHandles` of the first matching handle, or nil.
    static func heightHandleIndex(at point: CGPoint, shownButtons: [CGRect], heightHandles: [CGRect]) -> Int? {
        // Over a button's face the button takes the pointer (issue 14)
        if shownButtons.contains(where: { $0.contains(point) }) { return nil }
        return heightHandles.firstIndex { $0.insetBy(dx: 0, dy: -heightHandleMargin).contains(point) }
    }
}

/// What the status line says for 4 s after Default Layout changed, and what VoiceOver hears then.
///
/// Why it exists: the first launch applies the layout by itself, and turning it off closes the settings
/// Dialog before the surfaces move; both times the user is told what happened and where to change it. Shown
/// by {@link HUD.showLayoutNotice}, read by {@link HUD.layoutNoticeLine}.
enum LayoutNotice {
    /// Applied by the first launch of a HUD with layouts.
    case applied
    /// Turned off in the `Layout` menu.
    case turnedOff
    /// A frame file could not be restored. Layout remains available for another attempt.
    case restoreFailed(file: String, more: Int)

    /// Name the first failed file on the bar. The restore completion calls this after all writes.
    static func restored(failures: [String]) -> LayoutNotice {
        guard let file = failures.first else { return .turnedOff }
        return .restoreFailed(file: file, more: failures.count - 1)
    }

    /// Match the warning tint the Status bar uses for delivery failures.
    var symbol: String? {
        if case .restoreFailed = self { return "exclamationmark.triangle.fill" }
        return nil
    }

    /// The status line's text.
    var line: String {
        switch self {
        case .applied: return "Default Layout を適用しました（Settings card → Layout）"
        case .turnedOff: return "Default Layout を解除しました（Settings card → Layout）"
        case let .restoreFailed(file, more):
            let count = more > 0 ? " ほか \(more) 件" : ""
            return "前の配置に戻せませんでした（\(file)\(count)）。Settings card → Layout からもう一度 解除 できます"
        }
    }

    /// What VoiceOver hears.
    var spoken: String {
        switch self {
        case .applied: return "Default Layout を適用しました"
        case .turnedOff: return "Default Layout を解除しました"
        case .restoreFailed: return "前の配置に戻せませんでした"
        }
    }
}
