// Status bar of the HUD: building, placing and resizing it, click-through, colours and the change
// effect; the trailing slot with the acting label, the preparing label, the stop button and the state
// badge, and who has the Mac (applyActivity). Methods of the HUD class; its stored views and the timers that call these
// are in HUD.swift.
import AppKit
import QuartzCore

/// Right edge of the bar: drag it to change the bar's width.
/// It draws nothing; the pointer turns into the right-edge resize cursor over it.
final class BarResizeHandle: HoverCursorView {
    private let resizeCursor = frameResizeCursor(for: [.right])
    override var hoverCursor: NSCursor { resizeCursor }
    var onResize: ((CGFloat) -> Void)?
    private var startX: CGFloat = 0
    private var startWidth: CGFloat = 0
    override func mouseDown(with event: NSEvent) {
        startX = NSEvent.mouseLocation.x
        startWidth = window?.frame.width ?? 0
    }
    override func mouseDragged(with event: NSEvent) {
        resizeCursor.set()
        onResize?(startWidth + NSEvent.mouseLocation.x - startX)
    }
}

/// A button of the Status bar about the user's questions: how many wait for an Answer, or how many Answers are unread.
///
/// Why it exists: a borderless `NSButton` is as wide as its words, and on a coloured plate they touched its ends.
/// The two of them are {@link HUD.answerPreparingButton} and {@link HUD.answerArrivedButton}.
final class AnswerButton: NSButton {
    /// Room on each side of the words. With more, both buttons, ⌄, the Dialog button and the microphone do not fit beside the notch
    /// of Default Layout, not even with the short words ({@link AnswerWordsRule}).
    private static let sideRoom: CGFloat = 8
    private static let words = NSFont.systemFont(ofSize: 13, weight: .semibold)

    /// How wide the button is with these words. Asked before they are on it ({@link HUD.updateAnswerButtons}).
    static func width(of text: String) -> CGFloat {
        ceil(NSAttributedString(string: text, attributes: [.font: words]).size().width) + 2 * sideRoom
    }

    override init(frame: NSRect) {
        super.init(frame: frame)
        isBordered = false
        font = Self.words
        wantsLayer = true
        layer?.cornerRadius = 10
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override var intrinsicContentSize: NSSize {
        NSSize(width: Self.width(of: title), height: super.intrinsicContentSize.height)
    }
}

/// The status line of the bar: text that fills the bar's height line by line and leaves a hole empty.
///
/// Why it exists: on a MacBook the bar can be dragged up beside the display notch, and text drawn
/// under the camera housing cannot be read; and a taller bar should show more of a long status than
/// one truncated line. Each row is filled span by span (beside the hole there are two), and the
/// last span ends in an ellipsis when text is left over.
/// Built by {@link HUD.buildStatusBar}; {@link HUD.refresh} keeps `hole` in step with where the bar is.
final class SentenceLabel: NSView {
    var stringValue = "" {
        didSet {
            guard oldValue != stringValue else { return }
            relayout()
            // The text is drawn by hand, so assistive tools are told when the sentence changes.
            // The age mark is set first, so this notification already includes it. A mark that
            // changes alone does not post.
            NSAccessibility.post(element: self, notification: .valueChanged)
        }
    }
    /// `（N 分前）` drawn after the sentence, whole, in the secondary label colour. Empty draws nothing.
    var mark = "" { didSet { if oldValue != mark { relayout() } } }
    var font = NSFont.systemFont(ofSize: 17, weight: .bold) { didSet { relayout() } }
    /// Part of the view that must stay empty, in this view's coordinates (nil = none).
    var hole: NSRect? { didSet { if oldValue != hole { relayout() } } }
    /// The sentence as last laid out, including a truncation `…` and a continuation ` ⋯`. Not the age mark.
    private(set) var laidOutSentence = ""
    private(set) var sentenceWasCut = false
    /// Includes a shortened section heading even if the sentence itself fits.
    private var originalWasCut = false
    /// The button must not keep itself visible by taking the last few points of a sentence.
    var wholeLineButtonSpace: CGFloat = 0 {
        didSet { if oldValue != wholeLineButtonSpace && originalWasCut { relayout() } }
    }
    /// {@link SentenceLabel.hole} as it would be with that room: a button left of the notch gives back room on both sides of it.
    var holeWithoutButton: NSRect? {
        didSet { if oldValue != holeWithoutButton && originalWasCut { relayout() } }
    }
    private(set) var needsWholeLine = false
    /// The age mark the last layout kept. Empty when the mark was left out or there was none.
    private(set) var laidOutMark = ""

    override var isFlipped: Bool { true }

    override var frame: NSRect {
        didSet { if oldValue.size != frame.size { relayout() } }
    }

    /// One run of glyphs and where it is drawn.
    private struct Run {
        var text: String
        var color: NSColor
        var rect: NSRect
    }
    private var runs: [Run] = []
    private var markRect: NSRect?

    /// Lay the sentence and the mark out again. Called when the words, the mark, the hole or the size change,
    /// and by the acting check, which reads {@link SentenceLabel.laidOutSentence} without waiting for a draw.
    ///
    /// @param requestDisplay - False when draw is already laying out an empty run.
    func relayout(requestDisplay: Bool = true) {
        // An empty span may never fit a glyph. Do not schedule a redraw from draw.
        if requestDisplay { needsDisplay = true }
        let flat = stringValue.replacingOccurrences(of: "\n", with: "  ")
        laidOutSentence = ""
        sentenceWasCut = false
        originalWasCut = false
        needsWholeLine = false
        laidOutMark = ""
        runs = []
        markRect = nil
        guard !flat.isEmpty, bounds.width > 1, bounds.height > 1 else { return }
        let lineHeight = ceil(font.ascender - font.descender + font.leading) + 2
        let maxRows = max(1, Int((bounds.height - 4) / lineHeight))
        let markWidth = textWidth(mark)
        let continuation = " ⋯"
        let continuationWidth = textWidth(continuation)
        let ellipsis = "…"
        let ellipsisWidth = textWidth(ellipsis)
        var source = flat as NSString
        // Each fit check uses a UTF-16 offset into the same sentence, including retries with more rows.
        var typesetter = CTTypesetterCreateWithAttributedString(NSAttributedString(string: flat, attributes: [.font: font]))

        struct Piece {
            var text: String
            var color: NSColor
            var originX: CGFloat
            var y: CGFloat
            var width: CGFloat
            var spanEnd: CGFloat
            var truncated: Bool
        }
        /// How many UTF-16 units from `start` fit in `budget` points at a line break.
        func fitCount(_ start: Int, _ budget: CGFloat) -> Int {
            let rest = source.length - start
            guard rest > 0, budget > 0 else { return 0 }
            return min(max(CTTypesetterSuggestLineBreak(typesetter, start, Double(budget)), 0), rest)
        }
        // Use the same measured space for the row count and the final draw.
        func hasRoomForMark(_ last: Piece) -> Bool {
            StatusLineLayoutRule.fitsAgeMark(width: markWidth, remaining: last.spanEnd - (last.originX + last.width))
        }
        // Lay the text out in `rows` rows; nil when it needs more rows than that
        func layout(rows: Int, mustFit: Bool, labelWidth: CGFloat, hole: NSRect?) -> [Piece]? {
            let top = (bounds.height - CGFloat(rows) * lineHeight) / 2
            var pieces: [Piece] = []
            var start = 0
            for row in 0..<rows {
                let y = top + CGFloat(row) * lineHeight
                var spans: [(from: CGFloat, to: CGFloat)] = [(0, labelWidth)]
                var holeWidth: CGFloat = 0
                if let hole, hole.minY < y + lineHeight, hole.maxY > y, hole.minX < labelWidth, hole.maxX > 0 {
                    holeWidth = hole.width
                    let candidates: [(from: CGFloat, to: CGFloat)] = [(0, max(0, hole.minX)), (min(labelWidth, hole.maxX), labelWidth)]
                    spans = candidates.filter { $0.to - $0.from > 24 }
                    if spans.isEmpty, let best = candidates.max(by: { ($0.to - $0.from) < ($1.to - $1.from) }), best.to - best.from > 8 {
                        spans = [best]
                    }
                }
                for (index, span) in spans.enumerated() {
                    let isLast = row == rows - 1 && index == spans.count - 1
                    let width = span.to - span.from
                    // The sentence filled a previous span. Its age may still need a row of its own.
                    if start == source.length {
                        guard let last = pieces.last, markWidth > 0, !hasRoomForMark(last) else { return pieces }
                        if width >= markWidth {
                            pieces.append(Piece(text: "", color: .labelColor, originX: span.from, y: y,
                                                width: 0, spanEnd: span.to, truncated: false))
                            return pieces
                        }
                        continue
                    }
                    let rest = source.length - start
                    let fitsFull = fitCount(start, width)
                    // Reach the next span without a continuation glyph when only the age is left.
                    if StatusLineLayoutRule.showsContinuation(gap: holeWidth, first: index == 0,
                                                             hasNextSpan: index + 1 < spans.count, textRemains: fitsFull < rest) {
                        let budget = max(0, width - continuationWidth)
                        let count = fitCount(start, budget)
                        guard count > 0 else { continue }
                        let shown = source.substring(with: NSRange(location: start, length: count)) + continuation
                        pieces.append(Piece(text: shown, color: .labelColor, originX: span.from, y: y,
                                            width: textWidth(shown), spanEnd: span.to, truncated: false))
                        start += count
                        continue
                    }
                    let budget = StatusLineLayoutRule.sentenceWidth(span: width, last: isLast, mark: markWidth)
                    let fits = budget < width ? fitCount(start, budget) : fitsFull
                    if isLast {
                        if mustFit && fits < rest { return nil }
                        if fits >= rest {
                            let shown = source.substring(with: NSRange(location: start, length: rest))
                            pieces.append(Piece(text: shown, color: .labelColor, originX: span.from, y: y,
                                                width: textWidth(shown), spanEnd: span.to, truncated: false))
                            start += rest
                        } else {
                            let count = fitCount(start, max(0, budget - ellipsisWidth))
                            let body = count > 0 ? source.substring(with: NSRange(location: start, length: count)) : ""
                            let shown = body + ellipsis
                            pieces.append(Piece(text: shown, color: .labelColor, originX: span.from, y: y,
                                                width: min(textWidth(shown), budget), spanEnd: span.to, truncated: true))
                            start = source.length
                        }
                    } else {
                        let count = fits
                        guard count > 0 else { continue }
                        let shown = source.substring(with: NSRange(location: start, length: count))
                        pieces.append(Piece(text: shown, color: .labelColor, originX: span.from, y: y,
                                            width: textWidth(shown), spanEnd: span.to, truncated: false))
                        start += count
                    }
                }
            }
            if mustFit, start < source.length { return nil }
            if mustFit, markWidth > 0, let last = pieces.last, !hasRoomForMark(last) { return nil }
            return pieces
        }
        // Test the original heading at both widths before shortening it for display.
        func fittedPieces(width: CGFloat, hole: NSRect?) -> [Piece] {
            for rows in 1...maxRows {
                if let fitted = layout(rows: rows, mustFit: rows < maxRows, labelWidth: width, hole: hole) { return fitted }
            }
            return []
        }
        var pieces = fittedPieces(width: bounds.width, hole: hole)
        originalWasCut = pieces.last?.truncated ?? true
        needsWholeLine = originalWasCut
        if originalWasCut && wholeLineButtonSpace > 0 {
            needsWholeLine = fittedPieces(width: bounds.width + wholeLineButtonSpace, hole: holeWithoutButton).last?.truncated ?? true
        }
        // A long section heading yields its space to the sentence before we cut the latter.
        if pieces.last?.truncated == true, flat.first == "【", let end = flat.range(of: "】 ") {
            let section = flat.dropFirst()[..<end.lowerBound]
            if section.count > 10 {
                let short = "【" + String(section.prefix(10)) + "…】 " + flat[end.upperBound...]
                source = short as NSString
                typesetter = CTTypesetterCreateWithAttributedString(NSAttributedString(string: short, attributes: [.font: font]))
                pieces = layout(rows: maxRows, mustFit: false, labelWidth: bounds.width, hole: hole) ?? pieces
            }
        }
        sentenceWasCut = pieces.last?.truncated == true || pieces.isEmpty
        let lineHeightUsed = lineHeight
        for piece in pieces {
            // The continuation mark is the secondary colour; the sentence stays the label colour
            if piece.text.hasSuffix(continuation), piece.text.count > continuation.count {
                let body = String(piece.text.dropLast(continuation.count))
                let bodyWidth = textWidth(body)
                runs.append(Run(text: body, color: .labelColor,
                                rect: NSRect(x: piece.originX, y: piece.y, width: bodyWidth + 2, height: lineHeightUsed)))
                runs.append(Run(text: continuation, color: .secondaryLabelColor,
                                rect: NSRect(x: piece.originX + bodyWidth, y: piece.y, width: continuationWidth + 2, height: lineHeightUsed)))
            } else {
                runs.append(Run(text: piece.text, color: piece.color,
                                rect: NSRect(x: piece.originX, y: piece.y, width: piece.width + 2, height: lineHeightUsed)))
            }
        }
        laidOutSentence = pieces.map(\.text).joined()
        // The mark sits right behind the sentence. A truncated sentence already gave up the mark's width.
        if markWidth > 0, let last = pieces.last {
            if hasRoomForMark(last) {
                laidOutMark = mark
                markRect = NSRect(x: last.originX + last.width, y: last.y, width: markWidth + 2, height: lineHeightUsed)
            }
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        if runs.isEmpty, !stringValue.isEmpty { relayout(requestDisplay: false) }
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.5)
        shadow.shadowBlurRadius = 2
        let style = NSMutableParagraphStyle()
        style.lineBreakMode = .byClipping
        for run in runs {
            NSAttributedString(string: run.text, attributes: [
                .font: font, .foregroundColor: run.color, .shadow: shadow, .paragraphStyle: style,
            ]).draw(with: run.rect, options: [.usesLineFragmentOrigin])
        }
        if let markRect, !laidOutMark.isEmpty {
            NSAttributedString(string: laidOutMark, attributes: [
                .font: font, .foregroundColor: NSColor.secondaryLabelColor, .shadow: shadow, .paragraphStyle: style,
            ]).draw(with: markRect, options: [.usesLineFragmentOrigin])
        }
    }

    /// The width of `text` in this label's font.
    private func textWidth(_ text: String) -> CGFloat {
        guard !text.isEmpty else { return 0 }
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: font]))
        return CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
    }

    // A custom view is invisible to VoiceOver unless it says what it is: the bar's main content.
    // The value is the sentence followed by the mark, with nothing between them.
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .staticText }
    override func accessibilityLabel() -> String? { "Sentence" }
    override func accessibilityValue() -> Any? { stringValue + mark }
}

extension HUD {
    // MARK: status bar

    /// The display notch of one screen, in screen points; nil on a display without one.
    private static func notchRect(on screen: NSScreen) -> NSRect? {
        guard screen.safeAreaInsets.top > 0,
              let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea else { return nil }
        let notch = NSRect(x: left.maxX, y: screen.frame.maxY - screen.safeAreaInsets.top,
                           width: right.minX - left.maxX, height: screen.safeAreaInsets.top)
        return notch.width > 0 ? notch : nil
    }

    /// Keep the controls and text clear of the display notch as the Status bar moves.
    func notchRects() -> [NSRect] {
        notchRect().map { [$0] } ?? []
    }

    /// The display notch of the bar's screen, in screen points; nil on a display without one.
    ///
    /// Kept for callers (such as W17 in hud-tests/acting) asking for the bar's primary screen notch.
    func notchRect() -> NSRect? {
        NSScreen.main.flatMap { Self.notchRect(on: $0) }
    }

    /// Part of the status text that a display notch would hide (in the label's coordinates, origin
    /// at its top left), when the bar sits beside a notch; nil on displays without one or with the bar elsewhere.
    /// The span is {@link ActingRule.notchHole}'s.
    func notchHole() -> NSRect? {
        ActingRule.notchHole(text: screenRect(of: sentenceLabel), notches: notchRects())
    }

    func buildStatusBar() {
        // Not .screenSaver: windows at screen-saver level make macOS refuse Space switching (3-finger swipe)
        panel.level = .statusBar
        panel.collectionBehavior = hudCollectionBehavior
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.ignoresMouseEvents = true
        panel.delegate = self

        // The box is the bar's tint over the material: its colour darkens what the material blurred
        box.wantsLayer = true
        box.layer?.masksToBounds = true
        applyBarColor()

        sentenceLabel.font = NSFont.systemFont(ofSize: 17, weight: .bold)
        sentenceLabel.wantsLayer = true
        sentenceLabel.layerContentsRedrawPolicy = .onSetNeedsDisplay

        barResizeHandle.onResize = { [weak self] w in self?.resizeBar(to: w) }
        // Top and bottom edges: drag either to change the bar's height
        for handle in [barTopHandle, barBottomHandle] {
            handle.onResize = { [weak self] frame in self?.resizeBarHeight(to: frame) }
            handle.helpText = "ドラッグで Status bar の高さを変更"
            // A press on a button's face reaches the button, though the handle lies over the button's edge
            handle.yieldsTo = { [unowned self] in self.shownBarButtons }
        }
        barGripMark.font = NSFont.systemFont(ofSize: 22, weight: .bold)
        barGripMark.textColor = NSColor.white.withAlphaComponent(0.8)
        barGripMark.translatesAutoresizingMaskIntoConstraints = false
        barGrip.addSubview(barGripMark)
        barGrip.helpText = "ドラッグで Status bar を移動"
        barGrip.onDragEnd = { [weak self] in self?.handleBarMoved() }
        // Near the top of the screen the bar sticks to it while the drag goes on
        barGrip.placeWindow = { [weak self] wanted in
            guard let screen = self?.panel.screen else { return wanted }
            return LayoutRule.snappedToTop(wanted, screen: screen.frame)
        }
        barResizeHandle.helpText = "ドラッグで Status bar の幅を変更"
        // A hairline keeps the stop button visually apart from the everyday controls
        divider.wantsLayer = true
        divider.layer?.backgroundColor = NSColor.white.withAlphaComponent(0.35).cgColor

        // Each toggle wears the colour of the surface it stands for and is lit while that surface is
        // before the user; the Dialog button, orange like its Dialog, also gets an orange plate
        explainerButton.activeSymbol = "book.fill"
        explainerButton.activeTint = explainAccent
        mirrorButton.activeSymbol = "bubble.left.and.text.bubble.right.fill"
        mirrorButton.activeTint = accent
        dialogButton.activeSymbol = "hand.raised.fill"
        dialogButton.activeTint = .systemOrange
        dialogButton.activeFill = NSColor.systemOrange.withAlphaComponent(0.35)
        dialogButton.isHidden = true
        // Each button is as high as the bar's rule makes it (barControlHeight), its symbol's alignment
        // insets left out: on a bar as thin as the menu bar they made a button's fill reach past the
        // bar's edges, and each symbol a button of another height
        voiceButton.isHidden = true
        for button in [dialogButton, explainerButton, voiceButton, mirrorButton, settingsButton] { button.hasExactFrame = true }
        sentenceIcon.imageScaling = .scaleNone
        // The two labels read the HUD's clock and follow its settings; the acting label shows only while
        // the agent has the Mac, the preparing label only between two stretches of a walkthrough
        for plate in [actingLabel, preparingLabel] {
            plate.now = { [unowned self] in self.actingClock() }
            plate.isHidden = true
        }
        compactActingMark.isHidden = true
        applyActingLabelLook()
        answerButtons.orientation = .horizontal
        answerButtons.spacing = CGFloat(AnswerPlaceRule.spacing)
        wholeLineButton.title = "⌄"
        wholeLineButton.helpText = "全文を表示"
        wholeLineButton.setAccessibilityLabel("全文を表示")
        wholeLineButton.isBordered = false
        wholeLineButton.target = self
        wholeLineButton.action = #selector(toggleWholeLine)
        wholeLineButton.isHidden = true
        wholeLineButton.widthAnchor.constraint(equalToConstant: Self.wholeLineButtonWidth).isActive = true
        wholeLineButton.heightAnchor.constraint(equalToConstant: 22).isActive = true
        answerButtons.addArrangedSubview(wholeLineButton)
        wholeLine.level = .statusBar
        wholeLine.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        wholeLine.hasShadow = true
        wholeLineLabel.font = NSFont.systemFont(ofSize: 15)
        wholeLineLabel.translatesAutoresizingMaskIntoConstraints = false
        wholeLineLabel.maximumNumberOfLines = 0
        // Keep the text at its wrapped height when the panel reaches the edge of the screen.
        let wholeScroll = makeScrollable(wholeLineLabel, inset: 12)
        wholeScroll.translatesAutoresizingMaskIntoConstraints = true
        wholeLine.contentView = wholeScroll
        wholeScroll.uiTerm = .wholeLine
        for button in [answerPreparingButton, answerArrivedButton] {
            button.target = self
            button.action = #selector(showAnswer(_:))
            button.isHidden = true
            button.layer?.backgroundColor = (button === answerArrivedButton ? NSColor.systemGreen.withAlphaComponent(0.35) : NSColor.white.withAlphaComponent(0.12)).cgColor
            button.heightAnchor.constraint(equalToConstant: 22).isActive = true
            answerButtons.addArrangedSubview(button)
        }
        for (part, term) in [(barContent, .statusBar), (sentenceIcon, .sentenceIcon), (sentenceLabel, .sentence), (answerPreparingButton, .answerButtons),
                             (answerArrivedButton, .answerButtons), (wholeLineButton, .wholeLineButton), (dialogButton, .dialogButton),
                             (explainerButton, .explainerButton), (voiceButton, .microphone), (mirrorButton, .mirrorButton), (settingsButton, .settingsButton),
                             (actingLabel, .actingLabel), (preparingLabel, .preparingLabel), (compactActingMark, .compactActingMark), (stopButton, .stopButton),
                             (stateBadge, .stateBadge), (barResizeHandle, .resizeHandle)] as [(NSView, UITerm)] { part.uiTerm = term }
        for v in [barGrip, sentenceIcon, sentenceLabel, answerButtons, dialogButton, explainerButton, voiceButton, mirrorButton, settingsButton, divider, actingLabel, preparingLabel, compactActingMark, stopButton, stateBadge, barResizeHandle] as [NSView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            box.addSubview(v)
        }
        // The trailing slot keeps one width in every state, so the divider and the buttons left of it
        // never move when the state changes ({@link TrailingSlot}; layoutBarForHeight sets the width):
        //
        //             |<------------------ slot: 241 ------------------>|
        // acting:    … [settings] | [ Claude using Mac... ] 8 [■ 停止   ]
        // preparing: … [settings] | [ Claude preparing... ]       99 empty
        // stopped:   … [settings] |          153 empty        [↩ 解除   ]
        // otherwise: … [settings] |     109 empty     [⏸ 待機中         ]
        //                         ^ the divider does not move
        box.addLayoutGuide(trailingSlot)
        let slot = trailingSlot.widthAnchor.constraint(equalToConstant: StateBadge.width)
        slotWidth = slot
        let trailingGap = trailingSlot.trailingAnchor.constraint(equalTo: barResizeHandle.leadingAnchor, constant: -6)
        slotTrailingGap = trailingGap
        let controlsGap = settingsButton.trailingAnchor.constraint(equalTo: divider.leadingAnchor, constant: -12)
        controlsDividerGap = controlsGap
        // No width and no gap while it is hidden: the status line keeps that room
        let dialogSlot = dialogButton.widthAnchor.constraint(equalToConstant: 0)
        let dialogGap = dialogButton.trailingAnchor.constraint(equalTo: explainerButton.leadingAnchor, constant: 0)
        dialogButtonWidth = dialogSlot
        // The microphone too takes no room while the setting is off
        let voiceSlot = voiceButton.widthAnchor.constraint(equalToConstant: 0)
        let voiceGap = explainerButton.trailingAnchor.constraint(equalTo: voiceButton.leadingAnchor, constant: 0)
        voiceButtonWidth = voiceSlot
        voiceButtonGap = voiceGap
        dialogButtonGap = dialogGap
        // Nor does the Explainer button while the Explainer is switched off
        let explainSlot = explainerButton.widthAnchor.constraint(equalToConstant: 38)
        explainButtonWidth = explainSlot
        // Nor do the buttons about the user's questions, and ⌄, while none of them shows (placeAnswerButtons)
        let answersGap = answerButtons.trailingAnchor.constraint(equalTo: dialogButton.leadingAnchor)
        self.answersGap = answersGap
        // The leading symbol takes room only while a line has one
        let iconSlot = sentenceIcon.widthAnchor.constraint(equalToConstant: 0)
        let iconGap = sentenceLabel.leadingAnchor.constraint(equalTo: sentenceIcon.trailingAnchor, constant: 0)
        sentenceIconWidth = iconSlot
        sentenceIconGap = iconGap
        NSLayoutConstraint.activate([
            barGrip.leadingAnchor.constraint(equalTo: box.leadingAnchor),
            barGrip.topAnchor.constraint(equalTo: box.topAnchor),
            barGrip.bottomAnchor.constraint(equalTo: box.bottomAnchor),
            barGrip.widthAnchor.constraint(equalToConstant: 34),
            barGripMark.centerXAnchor.constraint(equalTo: barGrip.centerXAnchor),
            barGripMark.centerYAnchor.constraint(equalTo: barGrip.centerYAnchor),
            sentenceIcon.leadingAnchor.constraint(equalTo: barGrip.trailingAnchor, constant: 4),
            sentenceIcon.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            iconSlot,
            iconGap,
            sentenceLabel.trailingAnchor.constraint(equalTo: answerButtons.leadingAnchor, constant: -12),
            answersGap,
            answerButtons.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            dialogSlot,
            dialogGap,
            dialogButton.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            dialogButton.heightAnchor.constraint(equalToConstant: 36),
            sentenceLabel.topAnchor.constraint(equalTo: box.topAnchor),
            sentenceLabel.bottomAnchor.constraint(equalTo: box.bottomAnchor),
            voiceGap,
            voiceSlot,
            voiceButton.trailingAnchor.constraint(equalTo: mirrorButton.leadingAnchor, constant: -6),
            voiceButton.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            voiceButton.heightAnchor.constraint(equalToConstant: 36),
            explainerButton.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            explainSlot,
            explainerButton.heightAnchor.constraint(equalToConstant: 36),
            mirrorButton.trailingAnchor.constraint(equalTo: settingsButton.leadingAnchor, constant: -6),
            mirrorButton.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            mirrorButton.widthAnchor.constraint(equalToConstant: 38),
            mirrorButton.heightAnchor.constraint(equalToConstant: 36),
            controlsGap,
            settingsButton.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            settingsButton.widthAnchor.constraint(equalToConstant: 38),
            settingsButton.heightAnchor.constraint(equalToConstant: 36),
            divider.trailingAnchor.constraint(equalTo: trailingSlot.leadingAnchor, constant: -12),
            divider.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            divider.widthAnchor.constraint(equalToConstant: 1),
            divider.heightAnchor.constraint(equalToConstant: 26),
            trailingGap,
            slot,
            stopButton.trailingAnchor.constraint(equalTo: trailingSlot.trailingAnchor),
            stopButton.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            stopButton.widthAnchor.constraint(equalToConstant: CGFloat(TrailingSlot.stopWidth)),
            stopButton.heightAnchor.constraint(equalToConstant: 36),
            // The badge takes the stop button's place at the slot's trailing end
            stateBadge.trailingAnchor.constraint(equalTo: trailingSlot.trailingAnchor),
            stateBadge.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            stateBadge.widthAnchor.constraint(equalToConstant: StateBadge.width),
            stateBadge.heightAnchor.constraint(equalToConstant: 36),
            // The plate is as high as the stop button and ends a gap before it. It is pinned to the
            // stop button alone: hidden on a bar too narrow for it, it never constrains the slot
            actingLabel.trailingAnchor.constraint(equalTo: stopButton.leadingAnchor, constant: -CGFloat(TrailingSlot.gap)),
            actingLabel.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            actingLabel.widthAnchor.constraint(equalToConstant: actingLabel.plateWidth),
            actingLabel.heightAnchor.constraint(equalTo: stopButton.heightAnchor),
            // Compact ownership pill shown in the 132 pt slot's spare space when the full plate is hidden
            compactActingMark.trailingAnchor.constraint(equalTo: stopButton.leadingAnchor, constant: -CGFloat(TrailingSlot.gap)),
            compactActingMark.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            compactActingMark.widthAnchor.constraint(equalToConstant: CompactActingMark.width),
            compactActingMark.heightAnchor.constraint(equalTo: stopButton.heightAnchor),
            // The preparing plate starts where the acting plate starts on a bar with room for both
            // (the slot is then the acting plate, the gap and the stop button): "Claude" stays in place
            // from acting to preparing, and only the words after it and the stop button change
            preparingLabel.leadingAnchor.constraint(equalTo: trailingSlot.leadingAnchor),
            preparingLabel.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            preparingLabel.widthAnchor.constraint(equalToConstant: preparingLabel.plateWidth),
            preparingLabel.heightAnchor.constraint(equalTo: stopButton.heightAnchor),
            barResizeHandle.trailingAnchor.constraint(equalTo: box.trailingAnchor),
            barResizeHandle.topAnchor.constraint(equalTo: box.topAnchor),
            barResizeHandle.bottomAnchor.constraint(equalTo: box.bottomAnchor),
            barResizeHandle.widthAnchor.constraint(equalToConstant: 12),
        ])
        // The controls shrink with a thin bar: their heights are set by layoutBarForHeight()
        barControlHeights = [dialogButton, explainerButton, voiceButton, mirrorButton, settingsButton, stopButton, stateBadge, divider].map { view in
            box.constraints.first { $0.firstItem === view && $0.firstAttribute == .height }
                ?? view.constraints.first { $0.firstAttribute == .height }!
        }
        // Edge handles go on last, above everything, as thin strips along the top and the bottom
        for (handle, edge) in [(barTopHandle, box.topAnchor), (barBottomHandle, box.bottomAnchor)] {
            handle.translatesAutoresizingMaskIntoConstraints = false
            box.addSubview(handle)
            NSLayoutConstraint.activate([
                handle.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 14),
                handle.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -14),
                handle.heightAnchor.constraint(equalToConstant: 5),
                handle === barTopHandle ? handle.topAnchor.constraint(equalTo: edge) : handle.bottomAnchor.constraint(equalTo: edge),
            ])
        }
        // The backdrop lies under the box (standard NSVisualEffectView, or optional Liquid Glass)
        panel.contentView = barContent
        applyBarMaterial()
        placeStatusBar()
        panel.orderFrontRegardless()
    }

    /// Capsule corner radius matching the bar's current height (or 14 pt before layout).
    var barCornerRadius: CGFloat {
        CGFloat(LiquidGlassRule.barCornerRadius(height: Double(panel.frame.height)))
    }

    /// Switch the bar's backdrop between standard `NSVisualEffectView` and optional Liquid Glass
    /// (`NSGlassEffectView`). Falls back to standard material under Reduce transparency
    /// ({@link LiquidGlassRule.usesGlass}).
    func applyBarMaterial() {
        let wantGlass = LiquidGlassRule.usesGlass(
            settingOn: settings.isOn("bar.liquidGlass"),
            reduceTransparency: DisplayOptions.reduceTransparency
        )
        let radius = barCornerRadius
        let tint = barGlassTintColor(stopped: isStopOn())

        if wantGlass == barUsesGlass, !barContent.subviews.isEmpty {
            if let glass = barGlass, barUsesGlass {
                updateBarGlassView(glass, cornerRadius: radius, tintColor: tint)
            }
            applyBarColor()
            return
        }

        // Detach existing backdrop cleanly before remounting `box`
        if let oldGlass = barGlass {
            oldGlass.contentView = nil
            oldGlass.removeFromSuperview()
            barGlass = nil
        }
        barMaterial.removeFromSuperview()
        box.removeFromSuperview()

        box.translatesAutoresizingMaskIntoConstraints = true
        box.autoresizingMask = [.width, .height]
        box.frame = barContent.bounds

        if wantGlass {
            let glass = makeBarGlassView(cornerRadius: radius, tintColor: tint, contentView: box)
            glass.frame = barContent.bounds
            barContent.addSubview(glass)
            barGlass = glass
            barUsesGlass = true
        } else {
            for layer in [barMaterial, box] as [NSView] {
                layer.frame = barContent.bounds
                layer.autoresizingMask = [.width, .height]
                barContent.addSubview(layer)
            }
            barUsesGlass = false
        }
        applyBarColor()
    }

    /// Tint colour applied to `NSGlassEffectView` for running vs stopped states.
    func barGlassTintColor(stopped: Bool) -> NSColor {
        NSColor(rgba: LiquidGlassRule.tintRGBA(stopped: stopped))
    }

    /// Fit the bar's contents to its height: control heights, corner radii, text sizes.
    /// Called whenever the bar's frame is set.
    func layoutBarForHeight() {
        let h = panel.frame.height
        // One height for every control, the stop button, the state badge and the acting label (which
        // takes the stop button's height) included: 20 points or more on any bar the handles allow,
        // never more than 2 under the bar's height ({@link barControlHeight})
        let controlHeight = CGFloat(barControlHeight(Double(h)))
        for (index, constraint) in barControlHeights.enumerated() {
            // The divider (last) is a hairline 10 points shorter than the buttons
            constraint.constant = index == barControlHeights.count - 1 ? min(26, max(8, h - 18)) : controlHeight
        }
        // A capsule while the bar is one line high, like the system's own bars; the controls in it
        // are capsules too, so their corners follow the bar's
        let radius = barCornerRadius
        box.layer?.cornerRadius = radius
        barMaterial.maskImage = roundedMask(radius: radius)
        if let glass = barGlass, barUsesGlass {
            updateBarGlassView(glass, cornerRadius: radius, tintColor: barGlassTintColor(stopped: isStopOn()))
        }
        for control in [dialogButton, explainerButton, voiceButton, mirrorButton, settingsButton, stopButton, stateBadge] as [NSView] {
            control.layer?.cornerRadius = controlHeight / 2
        }
        // Never under 13 points, the system's size for a line of text on the Mac
        sentenceLabel.font = NSFont.systemFont(ofSize: min(17, max(13, (h - 8) * 0.42 + 2)), weight: .bold)
        barGripMark.font = NSFont.systemFont(ofSize: min(22, max(12, h * 0.42)), weight: .bold)
        sentenceIcon.symbolConfiguration = .init(pointSize: sentenceLabel.font.pointSize, weight: .semibold)
        // Measure the wider of the two plates so neither acting nor preparing ever overflows the slot,
        // and keep the stop button, icon buttons and status line clear of any display notch
        preparingLabel.showPreparing(shortcut: settings.isOn("stop.hotkey") ? ShortcutConflictRule.stopDisplay : nil)
        let plate = Double(max(actingLabel.plateWidth, preparingLabel.plateWidth))
        let notches = sentenceNotches()
        let notchPlan = TrailingSlot.plan(barFrame: panel.frame, plateWidth: plate, hasDialogButton: !dialogButton.isHidden,
                                          hasVoiceButton: !voiceButton.isHidden, answers: answerWidths, notches: notches)
        actingLabelFits = notchPlan.useFullSlot
        slotWidth?.constant = CGFloat(TrailingSlot.width(plateWidth: plate, labelFits: actingLabelFits))
        slotTrailingGap?.constant = -CGFloat(6.0 + notchPlan.slotTrailingInset)
        controlsDividerGap?.constant = -CGFloat(12.0 + notchPlan.controlsExtraGap)
        // The button beside them may have moved, and the bar with all of them
        if !notches.isEmpty { placeAnswerButtons() }
        // At once, not on the next tick: a plate left showing would lie over the buttons of a bar made narrower
        updateActingLabelVisibility()
        updatePreparingLabelVisibility()
    }

    /// The bar's tint over its material: as dark as the user chose (opaque while "Reduce
    /// transparency" is on), or red while stopped. Under Liquid Glass, applies a calibrated dark
    /// dimming scrim so white text stays legible over bright windows or wallpapers.
    func barColor(stopped: Bool) -> NSColor {
        if barUsesGlass {
            let alpha = CGFloat(LiquidGlassRule.dimmingAlpha(barOpacity: settings.value("bar.opacity"), stopped: stopped))
            return stopped
                ? NSColor(calibratedRed: 0.70, green: 0.08, blue: 0.10, alpha: alpha)
                : NSColor(calibratedRed: 0.03, green: 0.04, blue: 0.08, alpha: alpha)
        }
        let alpha = surfaceAlpha(CGFloat(settings.value("bar.opacity")))
        return stopped
            ? NSColor(calibratedRed: 0.70, green: 0.08, blue: 0.10, alpha: max(0.66, alpha))
            : NSColor(calibratedRed: 0.03, green: 0.04, blue: 0.08, alpha: alpha)
    }

    /// Tint and outline of the bar. The outline carries no colour: on the bar colour is kept for
    /// the stop button.
    func applyBarColor() {
        let stopped = isStopOn()
        box.layer?.backgroundColor = barColor(stopped: stopped).cgColor
        box.layer?.borderWidth = surfaceBorderWidth
        box.layer?.borderColor = NSColor.white.withAlphaComponent(0.14).cgColor
        if let glass = barGlass, barUsesGlass {
            updateBarGlassView(glass, cornerRadius: barCornerRadius, tintColor: barGlassTintColor(stopped: stopped))
        }
    }

    /// Show a symbol before the status line, or none (the agent's own narration has none).
    func setSentenceIcon(_ symbol: String?, tint: NSColor) {
        sentenceIcon.image = symbol.flatMap { NSImage(systemSymbolName: $0, accessibilityDescription: nil) }
        sentenceIcon.contentTintColor = tint
        sentenceIconWidth?.constant = symbol == nil ? 0 : ceil(sentenceLabel.font.pointSize * 1.45)
        sentenceIconGap?.constant = symbol == nil ? 0 : 5
    }

    /// Set the bar's frame without triggering `windowDidMove` persistence.
    func setBarFrameSilently(_ frame: NSRect) {
        let previous = suppressBarMoveSave
        suppressBarMoveSave = true
        panel.setFrame(frame, display: true)
        suppressBarMoveSave = previous
    }

    /// Read the bar frame recorded in `hud-layout` when Default Layout last placed the bar, or nil.
    func savedBarLayoutFrame() -> CGRect? {
        guard let text = try? String(contentsOfFile: barLayoutPath, encoding: .utf8) else { return nil }
        let parts = text.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        guard parts.count == 4 else { return nil }
        return CGRect(x: parts[0], y: parts[1], width: parts[2], height: parts[3])
    }

    /// Record `hud-layout` when the bar is in Default Layout, or remove it when the bar left it.
    func syncBarLayoutMarker() {
        if isInDefaultLayout {
            let f = panel.frame
            try? "\(f.minX),\(f.minY),\(f.width),\(f.height)".write(toFile: barLayoutPath, atomically: true, encoding: .utf8)
        } else {
            try? FileManager.default.removeItem(atPath: barLayoutPath)
        }
    }

    /// Finish a user move of the Status bar: persist its new place (all three files if it was shown in
    /// Default Layout for an off-screen saved frame), update `hud-layout`, and clear overlapping surfaces
    /// if the user dragged the bar back into Default Layout.
    func handleBarMoved() {
        let wasInLayout = barInDefaultLayout
        let nowInLayout = isInDefaultLayout
        barInDefaultLayout = nowInLayout
        // The first drag of a bar shown in Default Layout for a frame off every screen keeps all three files:
        // hud-position alone would go with the width and height of the display that is gone
        if barShownForSavedFrameOffScreen {
            saveBarFrame()
        } else {
            let o = panel.frame.origin
            try? "\(o.x),\(o.y)".write(toFile: positionPath, atomically: true, encoding: .utf8)
            syncBarLayoutMarker()
        }
        if !wasInLayout && nowInLayout {
            clearSurfaces(of: panel.frame, movingBar: false, animated: false) { _ in }
        }
        writeLayoutFile()
    }

    /// Put the bar where its saved files say (`hud-position`, `hud-width`, `hud-height`, as a drag or
    /// a resize left them): a bar previously saved in Default Layout (`hud-layout`) recomputes Default
    /// Layout for the screen it starts on so a narrower display never clips 停止 past the right edge;
    /// a saved place alone restores as a version before layouts placed it; no saved place starts in
    /// Default Layout ({@link LayoutRule.resolveLaunch}); and a saved frame outside the display
    /// shows in Default Layout while leaving its files untouched.
    ///
    /// Called once at launch by {@link HUD.buildStatusBar}, and by {@link HUD.resetBarFrame} after
    /// it removed the files: a bar with no saved frame starts in Default Layout.
    func placeStatusBar() {
        guard !positioned, let screen = NSScreen.main else { return }
        positioned = true
        /// A number a saved file holds, nil when the file is missing or holds none.
        func number(_ path: String) -> Double? {
            (try? String(contentsOfFile: path, encoding: .utf8)).flatMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        }
        let parts = ((try? String(contentsOfFile: positionPath, encoding: .utf8)) ?? "").split(separator: ",")
            .compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        let place = parts.count == 2 ? CGPoint(x: parts[0], y: parts[1]) : nil
        let width = number(widthPath)
        let height = number(heightPath)
        let placement = LayoutRule.resolveLaunch(screen: screen.frame, layout: defaultBarFrame(on: screen),
                                                 place: place, width: width, height: height,
                                                 recordedLayoutFrame: savedBarLayoutFrame())
        switch placement {
        case .saved(let frame):
            setBarFrameSilently(frame)
            barInDefaultLayout = isInDefaultLayout
        case .inLayout(let frame):
            setBarFrameSilently(frame)
            barInDefaultLayout = isInDefaultLayout
            // Keep all three files (and `hud-layout` when in Default Layout) unless copies are still owed
            if !framesOwed { saveBarFrame() }
        case .offScreenFallback(let frame):
            // Not the user's move: keep the saved files untouched for when that display is back
            setBarFrameSilently(frame)
            barShownForSavedFrameOffScreen = true
            barInDefaultLayout = true
        }
        layoutBarForHeight()
    }

    /// Keep the bar's frame in its three files: `hud-position`, `hud-width` and `hud-height`, plus
    /// `hud-layout` while in Default Layout so a later launch on a differently sized display recomputes
    /// Default Layout cleanly.
    ///
    /// @returns True when every required file write succeeded.
    @discardableResult
    func saveBarFrame() -> Bool {
        let frame = panel.frame
        do {
            try "\(frame.origin.x),\(frame.origin.y)".write(toFile: positionPath, atomically: true, encoding: .utf8)
            try "\(frame.width)".write(toFile: widthPath, atomically: true, encoding: .utf8)
            try "\(frame.height)".write(toFile: heightPath, atomically: true, encoding: .utf8)
            if isInDefaultLayout {
                try "\(frame.minX),\(frame.minY),\(frame.width),\(frame.height)".write(toFile: barLayoutPath, atomically: true, encoding: .utf8)
            } else {
                try? FileManager.default.removeItem(atPath: barLayoutPath)
            }
            barShownForSavedFrameOffScreen = false
            return true
        } catch {
            return false
        }
    }

    /// Change the bar's height from its top or bottom edge (the opposite edge stays put) and remember it.
    func resizeBarHeight(to proposed: NSRect) {
        let wasInLayout = barInDefaultLayout
        var frame = panel.frame
        let height = min(max(22, proposed.height), 400)
        // Dragging the bottom edge moves the origin; dragging the top edge leaves it
        if proposed.minY != frame.minY { frame.origin.y = frame.maxY - height }
        frame.size.height = height
        setBarFrameSilently(frame)
        layoutBarForHeight()
        let nowInLayout = isInDefaultLayout
        barInDefaultLayout = nowInLayout
        // A bar shown in Default Layout for a frame off every screen keeps its whole frame: a height alone would go
        // with the width of the display that is gone
        if barShownForSavedFrameOffScreen {
            saveBarFrame()
        } else {
            try? "\(height)".write(toFile: heightPath, atomically: true, encoding: .utf8)
            try? "\(frame.origin.x),\(frame.origin.y)".write(toFile: positionPath, atomically: true, encoding: .utf8)
            syncBarLayoutMarker()
        }
        if !wasInLayout && nowInLayout {
            clearSurfaces(of: panel.frame, movingBar: false, animated: false) { _ in }
        }
    }

    /// Change the bar's width from the right-edge handle and remember it.
    func resizeBar(to width: CGFloat) {
        guard let screen = panel.screen ?? NSScreen.main else { return }
        let wasInLayout = barInDefaultLayout
        var frame = panel.frame
        frame.size.width = min(max(480, width), screen.frame.maxX - frame.minX)
        setBarFrameSilently(frame)
        layoutBarForHeight()
        let nowInLayout = isInDefaultLayout
        barInDefaultLayout = nowInLayout
        // A width alone would go with the place and the height of a display that is gone
        if barShownForSavedFrameOffScreen {
            saveBarFrame()
        } else {
            try? "\(frame.width)".write(toFile: widthPath, atomically: true, encoding: .utf8)
            syncBarLayoutMarker()
        }
        if !wasInLayout && nowInLayout {
            clearSurfaces(of: panel.frame, movingBar: false, animated: false) { _ in }
        }
    }

    /// Settings card → Status bar → 位置と幅 → リセット: back to Default Layout, under the menu bar of the
    /// screen the bar is on, kept in the bar's three files as a chosen layout is, and the Explainer, the
    /// Mirror and a placed Dialog out from under it ({@link HUD.clearSurfaces}).
    func resetBarFrame() {
        try? FileManager.default.removeItem(atPath: positionPath)
        try? FileManager.default.removeItem(atPath: widthPath)
        try? FileManager.default.removeItem(atPath: heightPath)
        try? FileManager.default.removeItem(atPath: barLayoutPath)
        positioned = false
        placeStatusBar()
        // The other surfaces leave the bar's strip as when the layout is chosen; the settings card, whose row
        // this is, stays open, and nothing moves in steps
        clearSurfaces(of: panel.frame, movingBar: false, animated: false) { _ in }
    }

    func screenRect(of view: NSView) -> NSRect { panel.convertToScreen(view.convert(view.bounds, to: nil)) }

    /// The status line while `typing` is on file: the user types, or a draft left in the Mirror waits
    /// ({@link MirrorFocusRule.typingLine}). Called by {@link HUD.refresh}.
    func typingStatusText() -> String {
        MirrorFocusRule.typingLine(for: draftHold, summon: Shortcut(packed: settings.value("mirror.summonKey"))?.display)
    }

    /// The Mirror's button carries the dot of a waiting Dialog while a draft left over 30 s waits in the Mirror
    /// ({@link DraftHold.left}): the agent no longer waits for it, and the user sees where it is. Called by
    /// {@link HUD.refresh}.
    func showDraftOnMirrorButton() {
        mirrorButton.badgeColor = draftHold == .left ? .systemOrange : nil
    }

    /// Show the prompt's button on the bar while a question is open, and take it away afterwards.
    /// Called by {@link HUD.updateDialog} on every refresh tick.
    func setDialogButton(shown: Bool) {
        guard dialogButton.isHidden == shown else { return }
        dialogButton.isHidden = !shown
        dialogButtonWidth?.constant = shown ? 38 : 0
        layoutDialogGap()
        if !shown {
            dialogButton.isActive = false
            dialogButton.badgeColor = nil
        }
        // Showing or hiding the prompt button changes the icon cluster's width near the display notch
        if !sentenceNotches().isEmpty { layoutBarForHeight() }
    }

    /// Take the Explainer button off the bar while the Explainer is switched off, and put it back with it.
    /// Called when the bar is built and by {@link HUD.applySetting}.
    func updateExplainButton() {
        guard explainerButton.isHidden == explainer.isOn else { return }
        explainerButton.isHidden = !explainer.isOn
        explainButtonWidth?.constant = explainer.isOn ? 38 : 0
        layoutDialogGap()
        placeAnswerButtons()
        if !sentenceNotches().isEmpty { layoutBarForHeight() }
    }

    /// The gap right of the Dialog button: none while it is hidden, nor beside a Explainer button that takes no room.
    private func layoutDialogGap() {
        dialogButtonGap?.constant = dialogButton.isHidden || explainerButton.isHidden ? 0 : -6
    }

    /// True when the bar takes the pointer at a point on screen: over a control or a handle, and anywhere on the part that
    /// lies over the menu bar.
    ///
    /// Why it exists: the bar lets every click through to the app underneath except over its
    /// controls, and what counts as "over a control" is this one rule. The state badge and the
    /// acting label's plate are labels and are not in it. Called by {@link HUD.updateClickThrough}
    /// on pointer moves and the fast timer; the acting check asks it at the plate's centre and at
    /// the stop button's.
    ///
    /// @param point - A point in screen coordinates.
    /// @returns True over a button that shows, the grip, the resize handle or a height handle, and over the menu bar.
    func barTakesPointer(at point: NSPoint) -> Bool {
        guard BarPointerRule.isNearBar(point, barFrame: panel.frame) else { return false }
        // The stop button takes the pointer only while it shows; the state badge and the acting label let clicks through
        let shownButtons = shownBarButtons.map { screenRect(of: $0) }
        let controls = shownButtons + [screenRect(of: barResizeHandle), screenRect(of: barGrip)]
        let heightHandles = [screenRect(of: barTopHandle), screenRect(of: barBottomHandle)]
        return BarPointerRule.takesPointer(at: point, controls: controls, shownButtons: shownButtons, heightHandles: heightHandles)
            || coversMenuBar(at: point)
    }

    /// True when a point on screen lies on the part of the bar that covers the menu bar of the bar's screen.
    ///
    /// Asked by {@link HUD.barTakesPointer} and {@link HUD.updateClickThrough}, which must agree at every point.
    ///
    /// @param point - A point in screen coordinates.
    private func coversMenuBar(at point: NSPoint) -> Bool {
        guard let screen = panel.screen else { return false }
        return BarPointerRule.coversMenuBar(at: point, barFrame: panel.frame, menuBar: menuBarStrip(on: screen))
    }

    /// The first press pins the Whole line even during hover. A second press closes it.
    @objc func toggleWholeLine() {
        if wholePinned {
            wholePinned = false
            wholeHover = .distantFuture
            wholeLine.orderOut(nil)
        } else {
            wholePinned = true
            updateWholeLine()
        }
    }

    /// Width of ⌄, the button of the Whole line.
    static let wholeLineButtonWidth: CGFloat = 26

    /// Set {@link HUD.answerButtons} off from the button on their right while one of them shows, as far as they stand from
    /// each other, and out from under the display notch ({@link AnswerPlaceRule}). With all of them hidden the status line keeps
    /// that room. Called where one of them shows or hides ({@link HUD.updateAnswerButtons}, {@link HUD.updateWholeLine}) and,
    /// beside a notch, where the bar or a button on it moves ({@link HUD.layoutBarForHeight}).
    func placeAnswerButtons() {
        let shown = answerButtons.arrangedSubviews.reversed().filter { !$0.isHidden }
        // Without the Dialog button and the Explainer button the next button's own gap is there already
        let ownGap = dialogButton.isHidden && explainerButton.isHidden ? AnswerPlaceRule.spacing : 0
        func set(_ gaps: [Double]) {
            answersGap?.constant = -CGFloat((gaps.first ?? ownGap) - ownGap)
            for (button, gap) in zip(shown, gaps).dropFirst() { answerButtons.setCustomSpacing(CGFloat(gap), after: button) }
        }
        var gaps = shown.map { _ in AnswerPlaceRule.spacing }
        set(gaps)
        let notches = sentenceNotches()
        if !notches.isEmpty, !shown.isEmpty {
            // Read with the buttons side by side: with the steps of another row, one that no longer fits, the row would be too
            // long for the bar and push the button beside them away
            box.layoutSubtreeIfNeeded()
            gaps = AnswerPlaceRule.gaps(widths: shown.map { Double(($0 as? AnswerButton)?.intrinsicContentSize.width ?? Self.wholeLineButtonWidth) },
                                        trailing: Double(screenRect(of: besideAnswers).minX), leading: Double(panel.frame.minX) + AnswerPlaceRule.sentenceStart,
                                        bar: panel.frame, notches: notches)
            // The sentence's width is read next, for its hole and for ⌄: with the steps it is narrower
            if gaps.contains(where: { $0 != AnswerPlaceRule.spacing }) {
                set(gaps)
                box.layoutSubtreeIfNeeded()
            }
        }
        // ⌄ is the left one: the sentence gets its width and its gap when it goes
        wholeLineRoom = wholeLineButton.isHidden ? 0 : Self.wholeLineButtonWidth + CGFloat((gaps.last ?? ownGap) - (shown.count == 1 ? ownGap : 0))
    }

    /// Leave the part of the sentence empty that the notch hides, or a window that hangs from it: as the sentence stands now, and
    /// as it would stand without ⌄. Called by {@link HUD.refresh} and once ⌄ has come or gone.
    func updateSentenceHole() {
        let notches = sentenceNotches()
        // A display without a notch does not ask which windows cover the band
        guard !notches.isEmpty else {
            (sentenceLabel.hole, sentenceLabel.holeWithoutButton) = (nil, nil)
            return
        }
        let text = screenRect(of: sentenceLabel)
        // The list of windows is read once at most
        lazy var cover = sentenceCover()
        func hole(_ text: NSRect) -> NSRect? {
            NotchBandRule.hole(text: text, cover: cover, hardwareNotches: notches, plainOutsideNotch: settings.isOn("bar.plainOutsideNotch"))
        }
        sentenceLabel.hole = hole(text)
        sentenceLabel.holeWithoutButton = wholeLineRoom > 0 ? hole(NSRect(x: text.minX, y: text.minY, width: text.width + wholeLineRoom, height: text.height)) : nil
    }

    /// The button right of the Answer buttons: the Dialog button while a Dialog is open, else the Explainer button, else the next one that shows.
    var besideAnswers: NSView {
        let next: [NSView] = [dialogButton, explainerButton, voiceButton]
        return next.first { !$0.isHidden } ?? mirrorButton
    }

    /// Keep clicks on the text going through to the app. Only the button can open this panel.
    func updateWholeLine(mouse: NSPoint? = nil, now: Date = Date()) {
        // The room the sentence gets when ⌄ goes. With less, ⌄ would stay for a sentence that fits without it
        sentenceLabel.wholeLineButtonSpace = wholeLineRoom
        if sentenceLabel.needsWholeLine == wholeLineButton.isHidden {
            wholeLineButton.isHidden = !sentenceLabel.needsWholeLine
            placeAnswerButtons()
            box.layoutSubtreeIfNeeded()
            updateSentenceHole()
        }
        if wholeLine.isVisible && sentenceLabel.stringValue != wholeLineLabel.stringValue { wholePinned = false; wholeHover = nil }
        guard !hudHidden, !wholeLineButton.isHidden, let screen = panel.screen else {
            if wholeLine.isVisible { wholeLine.orderOut(nil) }
            wholePinned = false
            wholeHover = nil
            return
        }
        let anchor = screenRect(of: wholeLineButton)
        let mouse = mouse ?? NSEvent.mouseLocation
        if !anchor.contains(mouse) && !(wholeLine.isVisible && wholeLine.frame.insetBy(dx:-4,dy:-6).contains(mouse)) {
            wholeHover = nil
        } else if wholeHover == nil { wholeHover = now }
        guard wholePinned || (wholeHover.map { now.timeIntervalSince($0) >= 0.3 } == true) else {
            if wholeLine.isVisible { wholeLine.orderOut(nil) }
            return
        }
        // A pinned Whole line follows the bar and its buttons. Skip measurement on unchanged ticks.
        let bar = panel.frame, bounds = usableFrame(of: screen)
        if wholeLine.isVisible, let previous = wholePlacement, previous == (bar, anchor, bounds) { return }
        wholePlacement = (bar, anchor, bounds)
        let width = min(bounds.width, min(730, max(380, bar.width * 0.7)))
        if !wholeLine.isVisible { wholeLineLabel.stringValue = sentenceLabel.stringValue }
        let textBounds = NSRect(x: 0, y: 0, width: width - 32, height: .greatestFiniteMagnitude)
        let height = min(bounds.height, ceil(wholeLineLabel.cell?.cellSize(forBounds: textBounds).height ?? 60) + 24)
        let left = max(bounds.minX,min(anchor.maxX-width,bounds.maxX-width))
        let bottom = bar.minY - height - 3
        let y = bottom >= bounds.minY ? bottom : min(bar.maxY + 3,bounds.maxY-height)
        let frame = NSRect(x: left, y: y, width: width, height: height)
        if frame != wholeLine.frame { wholeLine.setFrame(frame, display: false) }
        if !wholeLine.isVisible {
            wholeLine.orderFrontRegardless()
            wholeLine.contentView?.layoutSubtreeIfNeeded()
            wholeLineLabel.enclosingScrollView?.documentView?.scroll(.zero)
        }
    }

    /// The bar's buttons that show: a height handle leaves the pointer to them.
    var shownBarButtons: [NSView] {
        [wholeLineButton, answerPreparingButton, answerArrivedButton, dialogButton, explainerButton, voiceButton, mirrorButton, settingsButton, stopButton].filter { !$0.isHidden }
    }

    /// The height handle that takes the pointer at a point on screen.
    ///
    /// Why it exists: the handles are thin strips along the top and the bottom edge, and on a bar as
    /// thin as the menu bar the buttons reach into them; a press 1 point inside a button's edge
    /// changed the bar's height instead of pressing the button. A press on a button's face reaches
    /// the button, at every height of the bar (issue 14). Called by {@link HUD.barTakesPointer} and
    /// {@link HUD.updateClickThrough}; the handles' own hit test and the cursor their tracking asks for
    /// ({@link EdgeResizeHandle.cursor}) follow the same rule: no resize over a shown button's face.
    ///
    /// @param point - A point in screen coordinates.
    /// @returns The top or the bottom handle within a few points of its edge, outside the frames of the
    ///   buttons that show; nil elsewhere.
    func barHeightHandle(at point: NSPoint) -> EdgeResizeHandle? {
        guard BarPointerRule.isNearBar(point, barFrame: panel.frame) else { return nil }
        let shownButtons = shownBarButtons.map { screenRect(of: $0) }
        let heightHandles = [screenRect(of: barTopHandle), screenRect(of: barBottomHandle)]
        guard let index = BarPointerRule.heightHandleIndex(at: point, shownButtons: shownButtons, heightHandles: heightHandles) else {
            return nil
        }
        return index == 0 ? barTopHandle : barBottomHandle
    }

    /// True while the Status bar holds pointer state that must clear when the pointer leaves
    /// (accepting mouse events, hovering a button or holding a resize/grip cursor).
    private var barHasPointerState: Bool {
        !panel.ignoresMouseEvents || barEdgeHovered
            || dialogButton.isHovered || explainerButton.isHovered || voiceButton.isHovered || mirrorButton.isHovered
            || settingsButton.isHovered || stopButton.isHovered
    }

    /// Start watching pointer moves so clicks arriving within 0.03 s of pointer arrival reach the
    /// bar's controls instead of falling through to the app beneath (issue 8).
    ///
    /// Called once during {@link HUD.init}; stopped on quit, `deinit` and in isolated preview tests.
    func startBarPointerMonitor() {
        pointerMoveWatcher.start(
            onMove: { [weak self] in
                self?.updateClickThrough()
                self?.updateEdgeCursor()
            },
            onLeftMouseUp: { [weak self] in self?.handleBarLeftMouseUp() }
        )
    }

    /// Re-sync bar click-through on the next run-loop turn after a left-button release when the
    /// pointer is near the bar or the bar had active pointer state.
    ///
    /// Why it exists: releasing a bar resize outside the bar must restore click-through and the arrow
    /// cursor immediately, and releasing another app's drag over a bar button must immediately arm
    /// that button for a follow-up click; deferring one turn lets `mouseUp` finish dispatching first.
    private func handleBarLeftMouseUp() {
        guard !hudHidden else { return }
        guard BarPointerRule.needsUpdate(pointer: NSEvent.mouseLocation, barFrame: panel.frame,
                                         barIsActive: barHasPointerState, leftButtonDown: false) else { return }
        DispatchQueue.main.async { [weak self] in self?.updateClickThrough() }
    }

    /// Accept mouse events over the controls and the handles, and wherever the bar covers the menu bar; everything else
    /// clicks through.
    ///
    /// Called synchronously on `.mouseMoved` / `.leftMouseDragged` (via {@link HUD.pointerMoveWatcher})
    /// and every 0.03 s by the fast timer for non-pointer changes (bar moves, resizes, visibility shifts).
    func updateClickThrough() {
        // Hidden by the user's shortcut: the bar is concealed and lets every click through
        guard !hudHidden else { return }
        let mouse = NSEvent.mouseLocation
        let leftButtonDown = NSEvent.pressedMouseButtons & 1 == 1
        // Fast path: off-bar moves with no active bar state do a single O(1) rect check
        guard BarPointerRule.needsUpdate(pointer: mouse, barFrame: panel.frame,
                                         barIsActive: barHasPointerState, leftButtonDown: leftButtonDown) else { return }
        let dialogRect = dialogButton.isHidden ? nil : screenRect(of: dialogButton)
        let explainRect = explainerButton.isHidden ? nil : screenRect(of: explainerButton)
        let voiceRect = voiceButton.isHidden ? nil : screenRect(of: voiceButton)
        let mirrorRect = screenRect(of: mirrorButton)
        let settingsRect = screenRect(of: settingsButton)
        let stopRect = stopButton.isHidden ? nil : screenRect(of: stopButton)
        let resizeRect = screenRect(of: barResizeHandle)
        let gripRect = screenRect(of: barGrip)
        dialogButton.isHovered = dialogRect?.contains(mouse) ?? false
        explainerButton.isHovered = explainRect?.contains(mouse) ?? false
        voiceButton.isHovered = voiceRect?.contains(mouse) ?? false
        mirrorButton.isHovered = mirrorRect.contains(mouse)
        settingsButton.isHovered = settingsRect.contains(mouse)
        stopButton.isHovered = stopRect?.contains(mouse) ?? false
        let extra = [wholeLineButton, answerPreparingButton, answerArrivedButton].filter { !$0.isHidden }.map { screenRect(of: $0) }
        let shownButtons = [dialogRect, explainRect, voiceRect, mirrorRect, settingsRect, stopRect].compactMap { $0 } + extra
        let controls = shownButtons + [resizeRect, gripRect]
        let heightHandles = [screenRect(of: barTopHandle), screenRect(of: barBottomHandle)]
        let heightHandle = BarPointerRule.heightHandleIndex(at: mouse, shownButtons: shownButtons, heightHandles: heightHandles)
            .map { $0 == 0 ? barTopHandle : barBottomHandle }
        let takesPointer = controls.contains { $0.insetBy(dx: -BarPointerRule.controlMargin, dy: -BarPointerRule.controlMargin).contains(mouse) }
            || heightHandle != nil || coversMenuBar(at: mouse)
        let dragging = leftButtonDown && !panel.ignoresMouseEvents
        let ignores = !(takesPointer || dragging)
        if panel.ignoresMouseEvents != ignores {
            panel.ignoresMouseEvents = ignores
        }
        // The bar ignores the pointer until it rests on a control, so a tracking area misses a pointer
        // that arrived meanwhile: this also shows the cursor of the grip and of the three edges.
        // Leave the cursor alone while a drag on the bar is in progress.
        if !dragging {
            let edge: HoverCursorView? = resizeRect.contains(mouse) ? barResizeHandle
                : gripRect.contains(mouse) ? barGrip
                : heightHandle
            if let edge, panel.isVisible {
                edge.hoverCursor.set()
                barEdgeHovered = true
            } else if barEdgeHovered {
                barEdgeHovered = false
                NSCursor.arrow.set()
            }
        }
    }

    /// Revoke permission on Stop, a new Prompt or a display change. Used before the next action
    /// can run, including when Stop and 解除 both occur between refreshes.
    func endDemonstration() {
        caption.hide()
        demonstration = nil
        for path in [demonstrationPath, demonstrationShownPath] where exists(path) {
            try? FileManager.default.removeItem(atPath: path)
        }
    }

    /// Read the request of dw act, if it is for this walkthrough, turn and inbox position. Called by
    /// currentActivity before laying out the bar. An abandoned demonstration expires after 30 s.
    private func requestedDemonstration() -> String? {
        guard let request = try? String(contentsOfFile: demonstrationPath, encoding: .utf8) else { return nil }
        let turn = modTurnId ?? (modBusy == nil ? "none" : "busy")
        let size = (try? FileManager.default.attributesOfItem(atPath: inboxPath)[.size] as? NSNumber)?.int64Value ?? 0
        guard !hudHidden, settings.isOn("border.performing"), mode == "running", modBusy != false, !exists(dialogPath),
              let written = mtime(demonstrationPath), -written.timeIntervalSinceNow < 30,
              let gen = try? String(contentsOfFile: "\(bridgeDir)/watch.gen", encoding: .utf8),
              request.hasPrefix("\(getpid())/\(gen.trimmingCharacters(in: .newlines))/\(turn)/\(size)/act-") else {
            endDemonstration()
            return nil
        }
        return request
    }

    /// Called after the bar has been laid out and ordered front. Wait through the border fade,
    /// then renew the acknowledgment while the actual controls remain visible.
    func confirmDemonstration() {
        guard let demonstration, !hudHidden, panel.isVisible, !stopButton.isHidden,
              !actingLabel.isHidden || !compactActingMark.isHidden,
              borderTarget == 1, borderOpacity == 1, screenBorder?.isVisible == true else {
            caption.hide()
            if exists(demonstrationShownPath) { try? FileManager.default.removeItem(atPath: demonstrationShownPath) }
            return
        }
        try? demonstration.write(toFile: demonstrationShownPath, atomically: true, encoding: .utf8)
        caption.refresh(self, demonstration: demonstration)
    }

    /// Read the newest running tool's class for the badge. A tool class never grants control.
    private func readToolRunning() -> String? {
        guard exists(toolRunningPath) else { return nil }
        guard let data = FileManager.default.contents(atPath: toolRunningPath),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return "" }
        return obj["class"] as? String ?? ""
    }

    /// Choose the bar's state on each HUD refresh. Only a demonstration takes the Mac.
    func currentActivity() -> Activity {
        let now = Date()
        let runningInfo = modReportsTools ? readToolRunning() : nil
        let toolRunning: Bool? = modReportsTools ? (runningInfo != nil) : nil
        lastToolRunning = toolRunning
        let actedAt = [mtime(actionStampPath), mtime(narrationStampPath)].compactMap { $0 }.max()
        demonstration = requestedDemonstration()
        let fallbackClass = (try? String(contentsOfFile: toolClassPath, encoding: .utf8)) ?? ""
        let toolClass = runningInfo?.isEmpty == false ? runningInfo ?? "" : fallbackClass
        let raw = ActivityRule.raw(stopped: isStopOn(), busy: modBusy, toolRunning: toolRunning,
                                   toolClass: toolClass.trimmingCharacters(in: .whitespacesAndNewlines),
                                   demonstrating: demonstration != nil, askOpen: exists(dialogPath),
                                   answering: dialog.isNext && !answers.preparing.isEmpty)
        // A queued turn starting within one refresh of the previous turn's end carries a new turnId
        // even though no refresh tick saw busy == false: end the previous turn's acting hold cleanly
        let turnChanged = lastActivityTurnId != nil && modTurnId != nil && lastActivityTurnId != modTurnId
        if let modTurnId { lastActivityTurnId = modTurnId } else if modBusy == nil { lastActivityTurnId = nil }
        let step = ActivityRule.step(raw: raw, lastPerformingAt: lastPerformingAt, actedAt: actedAt,
                                     lastEndedAt: lastActivityEndedAt, now: now, bridge: modBusy != nil,
                                     turnChanged: turnChanged, turnStartedAt: modTurnStartedAt)
        lastPerformingAt = step.lastPerformingAt
        lastActivityEndedAt = step.lastEndedAt
        let settled = ActivityRule.settle(raw: step.shown, shown: lastActivity, differsSince: activityDiffersSince, now: now)
        activityDiffersSince = settled.differsSince
        return settled.shown
    }

    /// Show who has the Mac: the border and the acting label while the agent has it, the stop button
    /// while the walkthrough acts (or was stopped), the preparing label between two stretches of a
    /// walkthrough, the state badge otherwise; and say a change of hands to VoiceOver.
    ///
    /// Called by {@link HUD.refresh} on every tick. The border and the label are worked out again
    /// each time, because the mode, the bar's width and the notch change what shows while the state
    /// stays the same. A prepared step also needs Stop after the turn ends.
    ///
    /// @param activity - The session's state ({@link HUD.currentActivity}).
    /// @param modeLine - The status line of a mode that changed in this refresh (stopped, typing,
    ///   running again); nil when the mode did not change.
    /// @param announcedQuestion - True only when updateDialog spoke in this refresh.
    func applyActivity(_ activity: Activity, modeLine: String?, announcedQuestion: Bool) {
        let changed = activity != lastActivity
        lastActivity = activity
        // What the agent shows from here on is in an app, until the next page
        if changed, activity == .performing { explainer.isAside = true }
        // Every tick: a screen that was connected or rearranged gets its border too
        updateScreenBorder()
        updateDimming()
        updateActingLabelVisibility()
        // One line for VoiceOver per refresh: silent while the HUD is hidden (never cuts off
        // "HUD を隠しました"), and a standalone give-back is held briefly so an arriving question
        // ("Dialog：…") replaces it cleanly instead of cutting it off mid-speech.
        let handoff = ActingRule.handoff(performing: activity == .performing, typing: lastMode == "typing")
        if hudHidden {
            pendingGiveBack = nil
        } else if ActingRule.isGiveBack(before: lastHandoff, after: handoff, modeLine: modeLine, hudHidden: false) {
            // A question already tells VoiceOver the agent is waiting. An older Dialog can stay
            // open through another turn, whose handoff still needs its own announcement.
            if !announcedQuestion {
                pendingGiveBack = (ActingRule.givesBackLine, actingClock() + ActingRule.giveBackDelay)
            }
        } else if let line = ActingRule.spokenLine(before: lastHandoff, after: handoff, modeLine: modeLine) {
            // A takeover or mode change supersedes any delayed give-back still waiting
            pendingGiveBack = nil
            announce(line)
        }
        lastHandoff = handoff
        flushPendingGiveBack()
        let rawBadge = ActivityRule.badgeActivity(for: activity, toolRunning: lastToolRunning)
        // A prepared step can run between turns without taking the Mac.
        let button = activity == .performing || activity == .stopped || preparedStepIsActing()
        if button {
            if changed || stopButton.isHidden {
                stopButton.isHidden = false
                stateBadge.isHidden = true
            }
            lastBadgeActivity = nil
            badgeDiffersSince = nil
        } else {
            // Settle narrow-bar badge transitions between .thinking and .other for 2 s just like main activity
            let settledBadge = ActivityRule.settle(raw: rawBadge, shown: lastBadgeActivity, differsSince: badgeDiffersSince, now: Date())
            badgeDiffersSince = settledBadge.differsSince
            if changed || !stopButton.isHidden {
                stopButton.isHidden = true
                stateBadge.isHidden = false
            }
            if changed || settledBadge.shown != lastBadgeActivity {
                stateBadge.show(settledBadge.shown)
                lastBadgeActivity = settledBadge.shown
            }
        }
        // Every tick, after the switches above: the preparing plate and the badge share a place, and
        // the bar's width and the notch, not the state alone, decide between them
        updatePreparingLabelVisibility()
        menuBarItem.update(activity: activity, stopped: isStopOn(), hudHidden: hudHidden)
    }

    /// Speak a delayed give-back line once its hold window has passed without a question arriving.
    /// Called on the fast timer and on every refresh tick.
    func flushPendingGiveBack() {
        guard let pending = pendingGiveBack else { return }
        guard !hudHidden else {
            pendingGiveBack = nil
            return
        }
        guard actingClock() >= pending.deadline else { return }
        pendingGiveBack = nil
        announce(pending.line)
    }

    /// Show the preparing plate while the agent prepares the next stretch of a walkthrough and the
    /// plate has room in a place that can be read; the state badge (その他作業中) stands in otherwise.
    ///
    /// Called by {@link HUD.applyActivity} on every refresh tick and by {@link HUD.layoutBarForHeight}
    /// when the bar's frame changes. {@link ActingRule.showsPreparingLabel} decides.
    func updatePreparingLabelVisibility() {
        let plate = screenRect(of: preparingLabel)
        let underNotch = ActingRule.underAnyNotch(rect: plate, notches: notchRects(), margin: ActingRule.notchMargin)
        let preparing = lastActivity == .preparing && stopButton.isHidden
        let shows = ActingRule.showsPreparingLabel(preparing: preparing, fits: actingLabelFits,
                                                   underNotch: underNotch, hudHidden: hudHidden)
        // Set only on a change: the label's light starts over each time it appears (including HUD re-show)
        if preparingLabel.isHidden == shows { preparingLabel.isHidden = !shows }
        // While preparing the badge takes the place of a plate without room; in every other state
        // applyActivity has set it
        if preparing, !hudHidden, stateBadge.isHidden != shows { stateBadge.isHidden = shows }
    }

    /// Show the acting label's plate while the agent has the Mac and the plate has room in a place
    /// that can be read; show the compact ownership mark when the full plate cannot fit; hide both
    /// otherwise (including while the HUD is hidden so the label's clock restarts on re-show).
    ///
    /// Called by {@link HUD.applyActivity} on every refresh tick and by {@link HUD.layoutBarForHeight}
    /// when the bar's frame changes. {@link ActingRule.showsLabel} and
    /// {@link ActingRule.showsCompactMark} decide.
    func updateActingLabelVisibility() {
        let notches = notchRects()
        let plate = screenRect(of: actingLabel)
        let underNotch = ActingRule.underAnyNotch(rect: plate, notches: notches, margin: ActingRule.notchMargin)
        let performing = lastActivity == .performing
        let typing = lastMode == "typing"
        let shows = ActingRule.showsLabel(performing: performing, typing: typing,
                                          fits: actingLabelFits, underNotch: underNotch, hudHidden: hudHidden)
        // Set only on a change: the label's light starts over each time it appears (including HUD re-show)
        if actingLabel.isHidden == shows { actingLabel.isHidden = !shows }
        let markUnderNotch = ActingRule.underAnyNotch(rect: screenRect(of: compactActingMark), notches: notches, margin: ActingRule.notchMargin)
        let showsMark = ActingRule.showsCompactMark(performing: performing, typing: typing, labelShown: shows,
                                                    markUnderNotch: markUnderNotch, hudHidden: hudHidden)
        if compactActingMark.isHidden == showsMark { compactActingMark.isHidden = !showsMark }
    }

    /// Ask the acting label and the preparing label for their next frame. Called by the fast timer;
    /// a hidden label asks for none.
    func updateActingLabel() {
        // Hidden with the HUD's shortcut: nothing is drawn again while nobody can see it
        guard !hudHidden else { return }
        actingLabel.advance()
        preparingLabel.advance()
    }

    /// Give the acting label and the preparing label their form: whether their light and dots run
    /// (the setting `bar.shimmer`).
    ///
    /// Called when the bar is built and when the setting changes ({@link HUD.applySetting}).
    func applyActingLabelLook() {
        for plate in [actingLabel, preparingLabel] { plate.animates = settings.isOn("bar.shimmer") }
    }

    /// The Mirror button: bring the mirror here when it is open on another desktop, otherwise show or hide it.
    @objc func toggleMirror() {
        if settings.isOn("mirror.visible"), mirror.isOnAnotherSpace {
            mirror.orderFrontOnActiveSpace()
        } else {
            settings.toggle("mirror.visible")
        }
    }

    /// The Explainer button: bring the explainer forward when it is open on another desktop or another
    /// window covers it (the button is then not lit, see {@link Explainer.isInSight}), otherwise show or hide it.
    @objc func toggleExplainer() {
        guard explainer.isOn else { return }
        if settings.isOn("explain.visible"), explainer.isOnAnotherSpace || explainer.isCovered {
            explainer.bringToFront()
        } else {
            settings.toggle("explain.visible")
        }
    }

    /// Show that the status line changed.
    ///
    /// The line changes many times a minute at the edge of the user's vision, all day. A new sentence
    /// fades in, and flashes when `bar.flash` is on. A new mode flashes in that mode's colour. The age
    /// mark is not a change: this is not called for it.
    ///
    /// @param modeChanged - True when the mode changed.
    /// @param sentenceChanged - True when the sentence changed. False for the first line after launch.
    /// @param modeColor - The mode's flash colour (red while stopped, orange otherwise).
    /// @param base - The bar's tint after the change.
    func playChangeEffect(modeChanged: Bool, sentenceChanged: Bool, modeColor: NSColor, base: NSColor) {
        guard let layer = box.layer else { return }
        // Which animations play is the rule's (BarChangeEffectRule): this applies them
        let animations = BarChangeEffectRule.animations(modeChanged: modeChanged, sentenceChanged: sentenceChanged,
                                                        flashSettingOn: settings.isOn("bar.flash"))
        // The new line and its symbol fade in
        for case let .fade(seconds) in animations {
            let fade = CATransition()
            fade.type = .fade
            fade.duration = seconds
            fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
            sentenceLabel.layer?.add(fade, forKey: "change")
            sentenceIcon.layer?.add(fade, forKey: "change")
        }
        layer.backgroundColor = base.cgColor
        if let glass = barGlass, barUsesGlass {
            updateBarGlassView(glass, cornerRadius: barCornerRadius, tintColor: barGlassTintColor(stopped: isStopOn()))
        }
        for case let .flash(seconds) in animations {
            let color = BarChangeEffectRule.flashColor(modeChanged: modeChanged)
            flashBar(color, modeColor: modeColor, base: base, seconds: seconds)
            flashSample.hasFlashed(color, at: actingClock())
        }
    }

    /// Flash the bar's tint once: a mode in the mode's colour, a sentence in a neutral one.
    ///
    /// Called for a change of the line ({@link HUD.playChangeEffect}) and for a sample ({@link HUD.stepFlashSample}).
    private func flashBar(_ color: BarFlashColor, modeColor: NSColor, base: NSColor, seconds: Double) {
        let opacity = BarChangeEffectRule.flashOpacity(color, strength: settings.value("bar.flashStrength"))
        let flash = CABasicAnimation(keyPath: "backgroundColor")
        flash.fromValue = (color == .mode ? modeColor : NSColor.labelColor).withAlphaComponent(CGFloat(opacity)).hudCG
        flash.toValue = base.cgColor
        flash.duration = seconds
        flash.timingFunction = CAMediaTimingFunction(name: .easeOut)
        box.layer?.add(flash, forKey: "flash")
    }

    /// Flash the bar as a changed sentence does, when the slider of `bar.flashStrength` moved ({@link FlashSample}).
    /// The line itself does not change. Called when the setting changes and by the fast timer.
    func stepFlashSample() {
        guard flashSample.take(at: actingClock()) else { return }
        let animations = BarChangeEffectRule.animations(modeChanged: false, sentenceChanged: true, flashSettingOn: settings.isOn("bar.flash"))
        for case let .flash(seconds) in animations {
            flashBar(.sentence, modeColor: .labelColor, base: barColor(stopped: isStopOn()), seconds: seconds)
        }
    }

    /// The rectangle a window in front of the bar adds to the hardware notch, or nil when none does.
    ///
    /// Why it exists: the hardware notch is not the only thing that covers the status line on this Mac.
    /// Called by {@link HUD.refresh} once per look, and only when the bar's screen has a notch: a display
    /// without one never asks, nor does a sentence clear of the notch while `bar.plainOutsideNotch` is on.
    /// A nil list is no cover. Window names are not read, and Screen Recording permission is not requested.
    ///
    /// @returns The cover in screen points, or nil.
    func textCover() -> CGRect? {
        guard let screen = panel.screen ?? NSScreen.main, let notch = Self.notchRect(on: screen) else { return nil }
        guard let listed = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }
        let hudPid = ProcessInfo.processInfo.processIdentifier
        let barNumber = panel.windowNumber
        var windows: [NotchBandRule.Window] = []
        for item in listed {
            guard let bounds = item[kCGWindowBounds as String] as? [String: Any],
                  let x = (bounds["X"] as? NSNumber)?.doubleValue,
                  let y = (bounds["Y"] as? NSNumber)?.doubleValue,
                  let width = (bounds["Width"] as? NSNumber)?.doubleValue,
                  let height = (bounds["Height"] as? NSNumber)?.doubleValue,
                  let pid = (item[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value,
                  let number = (item[kCGWindowNumber as String] as? NSNumber)?.intValue else { continue }
            // kCGWindowBounds is top-left of the primary screen. This bar's screen is that display.
            let rect = CGRect(x: x, y: screen.frame.maxY - y - height, width: width, height: height)
            windows.append(NotchBandRule.Window(pid: pid, rect: rect, isBar: number == barNumber))
        }
        return NotchBandRule.cover(notch: notch, screen: screen.frame, windows: windows, hudPid: hudPid)
    }

    /// Say a change of the bar's state to VoiceOver. Used for the changes that matter (stopped, the
    /// agent waits for the user, a question arrived, control of the Mac changing hands), not for
    /// every line. The line goes through {@link HUD.speak}.
    func announce(_ text: String) {
        speak(text)
    }
}
