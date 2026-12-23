// Dimming: while a card or a Note explains something on the screen, all but that thing and the surfaces that
// explain it is dark (issue 236). This file decides what is explained, what stays bright and when Dimming goes;
// Dimming.swift draws it. Plain values: scripts/hud-unit compiles this file without the rest of the HUD.
import Foundation

/// What a card or a Note explains, and where it is.
struct DimmingExplanation: Equatable {
    /// `card <id>` or `note <id>`: a new id is a new explanation.
    let id: String
    /// The thing explained, in Cocoa screen coordinates.
    let target: NSRect
}

/// An ordinary window of another app, in Cocoa screen coordinates.
struct DimmingWindow: Equatable {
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
    /// @returns Those with a place that has a size, the Note before the card: {@link DimmingTracker.look} takes the one
    ///   that came last.
    static func explanations(card: (id: String, anchor: NSRect?)?, note: (id: String, anchor: NSRect?)?) -> [DimmingExplanation] {
        [("note", note), ("card", card)].compactMap { kind, surface in
            guard let surface, let anchor = surface.anchor, anchor.width > 0, anchor.height > 0 else { return nil }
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
    /// The window the target lay in when the explanation began; nil when no app's window was there.
    private(set) var window: DimmingWindow?
    /// Where the target is now; nil while it cannot be told.
    private(set) var place: NSRect?
    /// Explanations the user ended by looking at something else.
    private var ended: Set<String> = []
    /// The explanations on screen by id, in the order they came.
    private var arrived: [String] = []
    /// Where the target's window was when a mouse button went down.
    private var pressed: NSRect?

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
        let ids = present.map(\.id)
        arrived = arrived.filter(ids.contains) + ids.filter { !arrived.contains($0) }
        return present.first { $0.id == arrived.last }
    }

    /// Take in what is explained now and the windows on screen.
    ///
    /// Called by {@link HUD.updateDimming} on every refresh tick.
    ///
    /// @param next - What {@link DimmingTracker.newest} chose.
    /// @param windows - Ordinary windows of other apps, front to back.
    mutating func look(at next: DimmingExplanation?, windows: [DimmingWindow]) {
        if next != explanation {
            explanation = next
            pressed = nil
            window = next.flatMap { front(at: $0.target, in: windows) }
        }
        guard let explanation else { place = nil; return }
        // Nothing of an app lies there (the desktop): the place cannot move
        guard let window else { place = explanation.target; return }
        guard let now = windows.first(where: { $0.number == window.number }), now.frame.size == window.frame.size else {
            place = nil
            return
        }
        let moved = explanation.target.offsetBy(dx: now.frame.minX - window.frame.minX, dy: now.frame.minY - window.frame.minY)
        // Another window came over it: the user reads that one
        place = front(at: moved, in: windows)?.number == window.number ? moved : nil
    }

    /// The user opened this Note's folded row: it explains again, also when a click had ended it.
    mutating func begin(note id: String) {
        ended.remove("note \(id)")
        arrived.removeAll { $0 == "note \(id)" }
    }

    /// A mouse button went down in another app.
    mutating func press(windows: [DimmingWindow]) { pressed = frame(in: windows) }

    /// The button went up again: a click ends Dimming, a drag of the target's window does not.
    ///
    /// @returns True when it ended Dimming.
    mutating func release(windows: [DimmingWindow]) -> Bool {
        defer { pressed = nil }
        if window != nil, let pressed, let now = frame(in: windows), now != pressed { return false }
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
