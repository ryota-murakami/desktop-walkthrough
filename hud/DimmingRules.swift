// Dimming: while a Dialog or a Note explains something on the screen, all but that thing and the surfaces that
// explain it is dark (issue 236). The thing explained can be the Explainer's page (issue 243). This file decides what is
// explained, what stays bright and when Dimming goes; Dimming.swift draws it. Plain values: scripts/hud-unit compiles this
// file without the rest of the HUD.
import Foundation

/// What a Dialog or a Note explains, and where it is.
struct DimmingExplanation: Hashable {
    /// `dialog <id>`, `note <id>`, or `page <what DimmingPage says>`: a new id is a new explanation.
    let id: String
    /// The thing explained, in Cocoa screen coordinates.
    let target: NSRect
    /// True for the Explainer: its window is the HUD's own, so the target is where that window is now.
    var isPage = false
}

/// An ordinary window of another app, or the Explainer's, in Cocoa screen coordinates.
struct DimmingWindow: Hashable {
    let number: Int
    let frame: NSRect
    /// True for the Explainer. It says what lies over a page, and counts for no other explanation.
    var isExplainer = false
}

enum DimmingRule {
    /// Seconds Dimming takes to come and to go.
    static let fade = 0.2
    /// Points the bright place reaches beyond the target on each side: less than a line of code, so that no line beside
    /// the target is lit by half.
    static let margin: CGFloat = 4

    /// What a Dialog and a Note on screen explain.
    ///
    /// Why it exists: a Dialog can explain something of its own, or stand beside the Note that does. With neither
    /// the HUD does not guess, and nothing is dark. Asked by {@link HUD.updateDimming} on every refresh tick.
    ///
    /// @param dialog - The open Dialog's id and its `anchor`; nil while no Dialog is in sight.
    /// @param note - The open Note's id and its anchor; nil while no Note is on screen.
    /// @param annotation - The newest Annotation's name and target (issue 319); nil while none is out.
    /// @param page - The page's explanation and the Explainer's frame ({@link DimmingPage}); nil while no page is explained.
    /// @param screen - The display. A place outside it cannot be lit, and one of a single point only says where a Note
    ///   goes (`dw debug show` puts its Note into the corner of its layout that way).
    /// @returns Those with a place to light, the Note before the page and the Dialog: {@link DimmingTracker.newest} takes
    ///   the one that came last.
    static func explanations(dialog: (id: String, anchor: NSRect?)?, note: (id: String, anchor: NSRect?)?,
                             page: (id: String, anchor: NSRect?)? = nil, annotation: (id: String, anchor: NSRect?)? = nil, on screen: NSRect) -> [DimmingExplanation] {
        let found = [("annotation", annotation), ("note", note), ("page", page), ("dialog", dialog)].compactMap { kind, surface -> DimmingExplanation? in
            guard let surface, let anchor = surface.anchor, anchor.width > 1, anchor.height > 1, anchor.intersects(screen) else { return nil }
            return DimmingExplanation(id: "\(kind) \(surface.id)", target: anchor, isPage: kind == "page")
        }
        // A few words beside a button darken no screen that is bright: they only keep their target out of the dark
        return found.contains { !$0.id.hasPrefix("annotation ") } ? found : []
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

/// Which page is explained: the one a Next dialog is for, and the next one that takes its place.
///
/// Why it exists: 次へ closes the Dialog, and a prepared step shows the next page about a second later. The Dialog for that
/// page comes once the agent has written it, often half a minute later, and the user reads the page all the while. The
/// screen would light up and go dark again between two pages. Held by {@link Dimming.page}, asked on every refresh tick.
struct DimmingPage {
    /// Seconds the next page has to come once the Dialog is gone, or once its prepared step has ended.
    static let patience = 1.5
    /// The last Dialog that was for a page; empty for none.
    private var dialog = ""
    /// How many pages had come while that Dialog was open.
    private var arrivals = 0
    private var goneSince: TimeInterval?
    /// A Dialog for a page is open, or the page that followed one is read.
    var isExplained: Bool { !dialog.isEmpty }

    /// @param open - The open Dialog's id, nil for none.
    /// @param isForPage - Whether `dw` wrote that this Dialog is for the page.
    /// @param arrivals - How many pages have come so far ({@link Explainer.arrivals}).
    /// @param stepRuns - Whether the step 次へ started still runs. Asked only once the Dialog is gone.
    /// @returns The page that is explained: its Dialog's id, with the count of pages once one came after that Dialog. A page that
    ///   came is a new explanation, also over an answer's Note that is still open. Nil for none.
    mutating func look(dialog open: String?, isForPage: Bool, arrivals: Int, stepRuns: () -> Bool, now: TimeInterval) -> String? {
        if let open {
            (dialog, self.arrivals, goneSince) = (isForPage ? open : "", arrivals, nil)
        } else if !dialog.isEmpty, arrivals == self.arrivals {
            // No page yet in the place of the one that was read
            if goneSince == nil || stepRuns() { goneSince = now }
            if let goneSince, now - goneSince >= Self.patience { dialog = "" }
        }
        if dialog.isEmpty { return nil }
        return arrivals == self.arrivals ? dialog : "\(dialog) \(arrivals)"
    }
}

/// Follows one explanation after another: where its bright place is, and whether the user is done with it.
///
/// Why it exists: a target is measured once, when the Dialog or the Note is written, and the window it lies in can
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
    /// Explanations by id, in the order they came. One that is out of sight for a while (the HUD hidden, a Dialog put away)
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

    /// The explanation that came last: what the user reads now. A Dialog that waits while the agent answers a question with
    /// a Note must not keep that Note dark-less, and one the user ended is not followed by the older one beside it.
    ///
    /// @param present - What {@link DimmingRule.explanations} found.
    mutating func newest(of present: [DimmingExplanation]) -> DimmingExplanation? {
        arrived += present.map(\.id).filter { !arrived.contains($0) }
        // A long walkthrough shows hundreds of Notes and Dialogs, and a kept Note can be opened again at its end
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
        if next.isPage {
            // What lies over the Explainer: every window in front of it. A page whose middle is covered is not read
            let above = windows.prefix { !$0.isExplainer }.map(\.frame)
            place = above.contains { $0.contains(NSPoint(x: next.target.midX, y: next.target.midY)) } ? nil : next.target
            covers = above.filter { $0.intersects(next.target) }
            return
        }
        let windows = windows.filter { !$0.isExplainer }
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
    /// explanation ends no other: a new Dialog may have come while the button was down.
    ///
    /// @returns True when it ended Dimming.
    mutating func release(windows: [DimmingWindow]) -> Bool {
        defer { pressed = nil }
        guard let pressed, pressed.on == explanation else { return false }
        if let before = pressed.frame, let now = frame(in: windows), now != before { return false }
        return end()
    }

    /// True when a click or a scroll at a point is the user reading: in the lit page.
    func isInPage(_ point: NSPoint, windows: [DimmingWindow]) -> Bool {
        explanation?.isPage == true && windows.first { $0.frame.contains(point) }?.isExplainer == true
    }

    /// The user scrolled with the pointer at a point: over the target's window the target has moved. Beside a page every
    /// scroll in an app counts: the user reads there.
    ///
    /// @returns True when it ended Dimming.
    mutating func scroll(at point: NSPoint, windows: [DimmingWindow]) -> Bool {
        if let window, windows.first(where: { $0.frame.contains(point) })?.number != window.number { return false }
        return end()
    }

    /// The user looks at something else (the Explainer too, unless its page is what is explained): this explanation stays without Dimming.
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
