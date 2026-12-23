// Dimming: while a card or a Note explains something on the screen, all but that thing and the surfaces that
// explain it is dark (issue 236). This file decides what is explained, what stays bright and when Dimming goes;
// Dimming.swift draws it. Plain values: scripts/hud-unit compiles this file without the rest of the HUD.
import Foundation

/// What a card or a Note explains, and where it is.
struct DimmingExplanation: Hashable {
    /// `card <id>` or `note <id>`: a new id is a new explanation.
    let id: String
    /// The thing explained, in Cocoa screen coordinates.
    let target: NSRect
}

/// An ordinary window of another app, in Cocoa screen coordinates.
struct DimmingWindow: Hashable {
    let number: Int
    let frame: NSRect
}

enum DimmingRule {
    /// Seconds Dimming takes to come and to go.
    static let fade = 0.2
    /// Points the bright place reaches beyond the target on each side: less than a line of code, so that no line beside
    /// the target is lit by half.
    static let margin: CGFloat = 4

    /// What a card and a Note on screen explain.
    ///
    /// Why it exists: a card can explain something of its own, or stand beside the Note that does. With neither
    /// the HUD does not guess, and nothing is dark. Asked by {@link HUD.updateDimming} on every refresh tick.
    ///
    /// @param card - The open Prompt card's id and its `anchor`; nil while no card is in sight.
    /// @param note - The open Note's id and its anchor; nil while no Note is on screen.
    /// @param screen - The display. A place outside it cannot be lit, and one of a single point only says where a Note
    ///   goes (`dw debug show` puts its Note into the corner of its layout that way).
    /// @returns Those with a place to light, the Note before the card: {@link DimmingTracker.newest} takes the one that
    ///   came last.
    static func explanations(card: (id: String, anchor: NSRect?)?, note: (id: String, anchor: NSRect?)?, on screen: NSRect) -> [DimmingExplanation] {
        [("note", note), ("card", card)].compactMap { kind, surface in
            guard let surface, let anchor = surface.anchor, anchor.width > 1, anchor.height > 1, anchor.intersects(screen) else { return nil }
            return DimmingExplanation(id: "\(kind) \(surface.id)", target: anchor)
        }
    }

    /// Whether anything may be dark at all.
    ///
    /// Why it exists: while the agent works on the screen the user watches it work, and after Stop the Mac is theirs.
    ///
    /// @returns False with the setting off, the HUD hidden, the agent acting, or Stop on.
    static func isAllowed(settingOn: Bool, hudHidden: Bool, performing: Bool, stopped: Bool) -> Bool {
        settingOn && !hudHidden && !performing && !stopped
    }
}

/// Follows one explanation after another: where its bright place is, and whether the user is done with it.
///
/// Why it exists: a target is measured once, when the card or the Note is written, and the window it lies in can
/// move, go or be covered while the user reads. A bright place over something else would point at the wrong thing,
/// so Dimming goes when the HUD cannot tell where the target is. Held by {@link HUD.dimming}.
struct DimmingTracker {
    private(set) var explanation: DimmingExplanation?
    /// Where the target is now; nil while it cannot be told.
    private(set) var place: NSRect?
    /// What lies over a part of the target: windows in front of the target's own. They stay dark.
    private(set) var covers: [NSRect] = []
    /// The window each target lay in when its explanation began (none for the desktop). Kept while another explanation
    /// or none is shown: the window may have moved by the time the first one is back.
    private var homes: [DimmingExplanation: DimmingWindow?] = [:]
    /// Explanations the user ended by looking at something else.
    private var ended: Set<String> = []
    /// Explanations by id, in the order they came. One that is out of sight for a while (the HUD hidden, a card put away)
    /// keeps its turn.
    private var arrived: [String] = []
    /// What was explained when a mouse button went down, and where its window was.
    private var pressed: (on: DimmingExplanation, frame: NSRect?)?
    /// The window the target lay in when the explanation began; nil when no app's window was there.
    private var window: DimmingWindow? { explanation.flatMap { homes[$0] ?? nil } }

    /// The bright place to show: nil when nothing is explained, the user ended it, or the target cannot be found.
    var shown: NSRect? {
        guard let explanation, !ended.contains(explanation.id) else { return nil }
        return place
    }

    /// True while the windows on screen say something about Dimming: the HUD reads their list for that only.
    var needsWindows: Bool { explanation.map { !ended.contains($0.id) } ?? false }

    /// The explanation that came last: what the user reads now. A card that waits while the agent answers a question with
    /// a Note must not keep that Note dark-less, and one the user ended is not followed by the older one beside it.
    ///
    /// @param present - What {@link DimmingRule.explanations} found.
    mutating func newest(of present: [DimmingExplanation]) -> DimmingExplanation? {
        arrived += present.map(\.id).filter { !arrived.contains($0) }
        // A long walkthrough shows hundreds of Notes and cards, and a kept Note can be opened again at its end
        if arrived.count > 2000 {
            arrived.removeFirst(1000)
            homes = homes.filter { arrived.contains($0.key.id) }
            ended.formIntersection(arrived)
        }
        return present.max { (arrived.firstIndex(of: $0.id) ?? 0) < (arrived.firstIndex(of: $1.id) ?? 0) }
    }

    /// Take in what is explained now and the windows on screen.
    ///
    /// Called by {@link HUD.updateDimming} on every refresh tick.
    ///
    /// @param next - What {@link DimmingTracker.newest} chose.
    /// @param windows - Ordinary windows of other apps, front to back.
    mutating func look(at next: DimmingExplanation?, windows: [DimmingWindow]) {
        explanation = next
        covers = []
        guard let next else { place = nil; return }
        if homes[next] == nil { homes[next] = .some(front(at: next.target, in: windows)) }
        guard let window else {
            // Nothing of an app lay there (the desktop): the place cannot move, but a window can come over it
            place = front(at: next.target, in: windows) == nil ? next.target : nil
            covers = windows.map(\.frame).filter { $0.intersects(lit(next.target)) }
            return
        }
        guard let index = windows.firstIndex(where: { $0.number == window.number }), windows[index].frame.size == window.frame.size else {
            place = nil
            return
        }
        let now = windows[index].frame
        let moved = next.target.offsetBy(dx: now.minX - window.frame.minX, dy: now.minY - window.frame.minY)
        // Another window came over its middle: the user reads that one
        place = front(at: moved, in: windows)?.number == window.number ? moved : nil
        covers = windows[..<index].map(\.frame).filter { $0.intersects(lit(moved)) }
    }

    /// The bright place of a target: a window right beside the target lies over its margin.
    private func lit(_ target: NSRect) -> NSRect { target.insetBy(dx: -DimmingRule.margin, dy: -DimmingRule.margin) }

    /// The user opened this Note's folded row: it explains again, also when a click had ended it.
    mutating func begin(note id: String) {
        ended.remove("note \(id)")
        // It counts as the last to come
        arrived.removeAll { $0 == "note \(id)" }
    }

    /// A mouse button went down in another app.
    mutating func press(windows: [DimmingWindow]) { pressed = explanation.map { ($0, frame(in: windows)) } }

    /// The button went up again: a click ends Dimming, a drag of the target's window does not. A click that began on an
    /// explanation ends no other: a new card may have come while the button was down.
    ///
    /// @returns True when it ended Dimming.
    mutating func release(windows: [DimmingWindow]) -> Bool {
        defer { pressed = nil }
        guard let pressed, pressed.on == explanation else { return false }
        if let before = pressed.frame, let now = frame(in: windows), now != before { return false }
        return end()
    }

    /// The user scrolled with the pointer at a point: over the target's window the target has moved.
    ///
    /// @returns True when it ended Dimming.
    mutating func scroll(at point: NSPoint, windows: [DimmingWindow]) -> Bool {
        if let window, windows.first(where: { $0.frame.contains(point) })?.number != window.number { return false }
        return end()
    }

    /// The user looks at something else (the Explainer too): this explanation stays without Dimming.
    ///
    /// @returns True when there was one to end.
    @discardableResult
    mutating func end() -> Bool {
        guard let explanation else { return false }
        return ended.insert(explanation.id).inserted
    }

    private func front(at rect: NSRect, in windows: [DimmingWindow]) -> DimmingWindow? {
        windows.first { $0.frame.contains(NSPoint(x: rect.midX, y: rect.midY)) }
    }

    private func frame(in windows: [DimmingWindow]) -> NSRect? {
        window.flatMap { held in windows.first { $0.number == held.number }?.frame }
    }
}
