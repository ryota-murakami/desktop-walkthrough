// The names of the HUD's UI and the rules of the label that shows them (issue 356): which name a part has, when the pointer
// rests on one, what the label says and where it stands. Plain values: scripts/hud-unit compiles this file without the rest
// of the HUD. UITermLabel.swift finds the part and draws the label.
import Foundation

/// The name of a surface of the HUD or of one of its parts, as GLOSSARY.md writes it.
///
/// Why it exists: the user names a part in an instruction, and code, documents and the screen have to mean the same one. A
/// view carries its name ({@link NSView.uiTerm}); a part of a page carries it as `data-ui-term`. `scripts/check` fails on a
/// name that GLOSSARY.md does not have.
enum UITerm: String, CaseIterable {
    // Surfaces
    case statusBar = "Status bar", wholeLine = "Whole line", screenBorder = "Screen border", dimming = "Dimming"
    case explainer = "Explainer", stackedPage = "Stacked page", note = "Note", codePreview = "Code preview"
    case promptCard = "Prompt card", mirror = "Mirror", settingsCard = "Settings card", menuBarItem = "Menu bar item"
    case annotation = "Annotation", guidePointer = "Guide pointer", caption = "Caption", keyDisplay = "Key display"
    case questionField = "Question field", spokenQuestion = "Spoken question"
    // Parts that several surfaces have
    case grip = "Grip", resizeHandle = "Resize handle", closeButton = "Close button", zoomButtons = "Zoom buttons"
    case copyButton = "Copy button", deliveryLine = "Delivery line", readingMark = "Reading mark"
    // Status bar
    case sentence = "Sentence", sentenceIcon = "Sentence icon", answerButtons = "Answer buttons", wholeLineButton = "Whole line button"
    case promptCardButton = "Prompt card button", explainerButton = "Explainer button", microphone = "Microphone"
    case mirrorButton = "Mirror button", settingsButton = "Settings button", actingLabel = "Acting label"
    case preparingLabel = "Preparing label", compactActingMark = "Compact acting mark", stopButton = "Stop button", stateBadge = "State badge"
    // Explainer
    case pageListButton = "Page list button", previousPageButton = "Previous page button", nextPageButton = "Next page button"
    case backButton = "Back button", readCount = "Read count", progressLine = "Progress line", explainButton = "Explain button"
    // Note
    case noteHeader = "Note header"
    // Code preview
    case pathButton = "Path button", linesButton = "Lines button", pinButton = "Pin button", editorButtons = "Editor buttons"
    // Prompt card
    case okButton = "OK button", noButton = "No button", feedbackButtons = "Feedback buttons", answerLine = "Answer line"
    // Mirror
    case mirrorState = "Mirror state", transcript = "Transcript", inputBox = "Input box", heightGrip = "Height grip"
    case keyHints = "Key hints", sendButton = "Send button"
    // Settings card
    case settingRow = "Setting row"
}

enum UITermRule {
    /// Id of the setting. Its title is the owner's words, shown as written.
    static let setting = "hud.uiTerms"
    /// Seconds the pointer has to rest before the label comes.
    static let rest = 0.3
    /// Points the pointer may move and still rest: a hand on a trackpad is never quite still.
    static let slack = 3.0
    /// Seconds between two looks at what is under a pointer that rests: a page turns, a Note closes.
    static let look = 0.25
    /// Points beside the drawn line that still are the Screen border. The line can be half a point wide.
    static let lineMargin = 6.0
    /// Points between the pointer and the label, and between the label and the edge of its area.
    static let gap = CGSize(width: 14, height: 20)
    static let edge = 4.0

    /// The label's first line.
    ///
    /// @param surface - The surface's name; nil for a thing that stands on no surface (a Clear banner).
    /// @param part - The name of what is under the pointer; nil where the surface has no named part.
    ///
    /// @example
    /// ```swift
    /// UITermRule.words(surface: "Status bar", part: "Explainer button") // "Status bar › Explainer button"
    /// UITermRule.words(surface: "Annotation", part: "Annotation")       // "Annotation"
    /// ```
    static func words(surface: String?, part: String?) -> String {
        guard let surface else { return part ?? "" }
        guard let part, part != surface else { return surface }
        return "\(surface) › \(part)"
    }

    /// Where the label stands: right of and under the pointer, else on the side that has room.
    ///
    /// @param pointer - In Cocoa screen coordinates.
    /// @param size - The label's.
    /// @param area - What the label may take ({@link HUD.usableFrame}).
    static func frame(pointer: CGPoint, size: CGSize, in area: CGRect) -> CGRect {
        var origin = CGPoint(x: pointer.x + gap.width, y: pointer.y - gap.height - size.height)
        // Left of the pointer when the right edge would cut it, over the pointer when the bottom would
        if origin.x + size.width > area.maxX - edge { origin.x = pointer.x - gap.width - size.width }
        if origin.y < area.minY + edge { origin.y = pointer.y + gap.height }
        origin.x = max(area.minX + edge, min(origin.x, area.maxX - edge - size.width))
        origin.y = max(area.minY + edge, min(origin.y, area.maxY - edge - size.height))
        return CGRect(origin: origin, size: size)
    }

    /// Whether a point lies on the Screen border: on the line or close beside it, and not in the clear corner outside it.
    ///
    /// @param point - From a corner of the display, in points.
    /// @param size - The display's.
    /// @param lineWidth - The drawn line's ({@link BorderGlow.lineWidth}).
    static func isOnBorder(_ point: CGPoint, of size: CGSize, lineWidth: Double) -> Bool {
        // The line is the same on every side, so the nearest corner of a square stands for the whole display
        let side = Double(min(size.width, size.height))
        let x = Double(min(point.x, size.width - point.x)), y = Double(min(point.y, size.height - point.y))
        let depth = BorderGlow.depth(x: min(x, side / 2), y: min(y, side / 2), side: side, radius: BorderGlow.cornerRadius)
        return depth >= 0 && depth <= lineWidth + lineMargin
    }
}

/// When to look at what is under the pointer, and when the label has to go.
///
/// Why it exists: the label comes for a pointer that rests and must never be in the way of one that works. The pointer and
/// the counts of clicks and scrolls are read on the HUD's fast timer, so no event is held up and none is needed. Owned by
/// {@link UITermLabel}.
struct UITermRest {
    enum Step: Equatable {
        /// Nothing to do.
        case wait
        /// The pointer went on, or what is under it scrolled: the label goes.
        case leave
        /// A button of the mouse went down: the label goes, and what was pressed stays without one until the pointer leaves it.
        case press
        /// The pointer rests: see what is under it now.
        case look
    }

    private var place: CGPoint?
    private var since = 0.0
    private var looked: Double?
    private var clicks: UInt32?
    private var scrolls: UInt32?

    /// @param pointer - Where it is now.
    /// @param clicks - How many times a button of the mouse went down since the Mac started.
    /// @param scrolls - The same for scrolls.
    /// @param isHeld - A button of the mouse is down: a drag, or a long press.
    /// @param now - Seconds on a clock that only goes on.
    mutating func step(pointer: CGPoint, clicks: UInt32, scrolls: UInt32, isHeld: Bool, now: Double) -> Step {
        defer { self.clicks = clicks; self.scrolls = scrolls }
        // The first reading only says where things stand
        let pressed = self.clicks.map { $0 != clicks } ?? false
        let scrolled = self.scrolls.map { $0 != scrolls } ?? false
        let moved = place.map { hypot($0.x - pointer.x, $0.y - pointer.y) > UITermRule.slack } ?? true
        if pressed || moved || scrolled || isHeld {
            if pressed || moved || scrolled { place = pointer }
            since = now
            looked = nil
            return pressed ? .press : .leave
        }
        guard now - since >= UITermRule.rest, now - (looked ?? -.infinity) >= UITermRule.look else { return .wait }
        looked = now
        return .look
    }
}
