// How one Annotation looks (issue 319): the block with its words, the line to its target, and the dot that writes. Placed
// and driven by AnnotationStage; nothing here knows a clock.
import AppKit

/// The sizes and colours of an Annotation, measured from the recording of Skydive.
struct AnnotationLook: Equatable {
    var zoom: CGFloat = 1
    var isDark = false

    static let pitch: CGFloat = 28.75, height: CGFloat = 42.25, inset: CGFloat = 15, dot: CGFloat = 17
    /// The dot's centre behind the last character, and the block's edge behind the dot's centre.
    static let dotBehind: CGFloat = 10.5, edgeBehind: CGFloat = 17.5

    var font: NSFont { .systemFont(ofSize: 20 * zoom) }
    var ground: NSColor { isDark ? .black : NSColor(srgbRed: 0.992, green: 0.992, blue: 0.992, alpha: 1) }
    var ink: NSColor { isDark ? .white : .black }
    var edge: NSColor { isDark ? NSColor.white.withAlphaComponent(0.26) : NSColor.black.withAlphaComponent(0.26) }
    static let line = NSColor(srgbRed: 0xFD / 255, green: 0x86 / 255, blue: 0x2B / 255, alpha: 1)

    func height(lines: CGFloat) -> CGFloat { (Self.height + (max(lines, 1) - 1) * Self.pitch) * zoom }

    /// The size a block needs while it is written, the dot behind its last character included.
    func size(of rows: [String]) -> CGSize {
        let width = rows.map { NSAttributedString(string: $0, attributes: [.font: font]).size().width }.max() ?? 0
        return CGSize(width: ceil(width + (Self.inset + Self.dotBehind + Self.edgeBehind) * zoom), height: ceil(height(lines: CGFloat(rows.count))))
    }

    /// The largest block for a number of full-width characters and lines: for words that are still arriving.
    func size(columns: Double, lines: Int) -> CGSize {
        CGSize(width: ceil((CGFloat(columns) * 20 + Self.inset + Self.dotBehind + Self.edgeBehind) * zoom), height: ceil(height(lines: CGFloat(lines))))
    }
}

/// A row of text with the place of each of its characters.
///
/// Why it exists: a character is shown by uncovering the row up to its end, so no letter moves while the rest comes, also
/// where two letters stand closer together than each alone.
struct AnnotationRow {
    let text: String
    let line: CTLine
    /// The end of each character from the row's left edge; the first entry is 0.
    let ends: [CGFloat]

    init(_ text: String, look: AnnotationLook) {
        self.text = text
        line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: look.font, .foregroundColor: look.ink]))
        var units = 0
        var ends: [CGFloat] = [0]
        for letter in text {
            units += letter.utf16.count
            ends.append(CTLineGetOffsetForStringIndex(line, units, nil))
        }
        self.ends = ends
    }
}

/// The block, its words, its line and its dot in one view that covers the stage, so that one mask can wipe them all.
final class AnnotationView: NSView {
    /// The block as it was drawn last, what of its words is written, and the line's end; read by the acting check.
    private(set) var block = CGRect.zero, written = "", lineEnd: CGPoint?, isLeaving = false
    let look: AnnotationLook
    private let bubble = CALayer()
    private let lineLayer = CAShapeLayer()
    private let text: TextView
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    /// The words alone: redrawn when a character comes, while the block around them is a layer.
    private final class TextView: NSView {
        var rows: [AnnotationRow] = []
        /// Characters written in each row.
        var counts: [Int] = []
        var look = AnnotationLook()
        override var isFlipped: Bool { true }

        override func draw(_ dirtyRect: NSRect) {
            guard let context = NSGraphicsContext.current?.cgContext else { return }
            let font = look.font
            for (index, row) in rows.enumerated() where index < counts.count && counts[index] > 0 {
                let top = (AnnotationLook.height - AnnotationLook.pitch) / 2 * look.zoom + CGFloat(index) * AnnotationLook.pitch * look.zoom
                let baseline = top + (AnnotationLook.pitch * look.zoom + font.ascender + font.descender) / 2
                context.saveGState()
                // Whole rows are not cut: a slanted last letter may reach over its end
                let end = counts[index] >= row.ends.count - 1 ? row.ends.last! + 4 : row.ends[counts[index]]
                context.clip(to: CGRect(x: 0, y: top, width: AnnotationLook.inset * look.zoom + end, height: AnnotationLook.pitch * look.zoom))
                context.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
                context.textPosition = CGPoint(x: AnnotationLook.inset * look.zoom, y: baseline)
                CTLineDraw(row.line, context)
                context.restoreGState()
            }
        }
    }

    init(look: AnnotationLook, bounds: NSRect) {
        self.look = look
        text = TextView()
        super.init(frame: bounds)
        wantsLayer = true
        text.look = look
        text.wantsLayer = true
        // This view is as large as the display; the words' own view is as large as the block
        text.uiTerm = .annotation
        for layer in [lineLayer, bubble] { self.layer?.addSublayer(layer) }
        bubble.backgroundColor = look.ground.cgColor
        bubble.cornerRadius = 20.25 * look.zoom
        bubble.cornerCurve = .continuous
        bubble.borderColor = look.edge.cgColor
        bubble.borderWidth = 0.5
        bubble.shadowColor = NSColor.black.cgColor
        bubble.shadowOpacity = look.isDark ? 0.3 : 0.12
        bubble.shadowRadius = 8
        bubble.shadowOffset = CGSize(width: 0, height: 2)
        lineLayer.strokeColor = AnnotationLook.line.cgColor
        lineLayer.lineWidth = 2.5 * look.zoom
        lineLayer.lineCap = .round
        addSubview(text)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// Take the rows in the width they were given a place for.
    func set(rows: [String]) {
        text.rows = rows.map { AnnotationRow($0, look: look) }
        text.needsDisplay = true
    }

    /// Where the dot's centre is behind so many characters, from the block's top left corner.
    func dotCentre(counts: [Int]) -> CGPoint {
        let row = max(counts.lastIndex { $0 > 0 } ?? 0, 0)
        let end = row < text.rows.count && !text.rows.isEmpty ? text.rows[row].ends[min(counts[row], text.rows[row].ends.count - 1)] : 0
        return CGPoint(x: (AnnotationLook.inset + AnnotationLook.dotBehind) * look.zoom + end,
                       y: (AnnotationLook.height / 2 + CGFloat(row) * AnnotationLook.pitch) * look.zoom)
    }

    /// The size of the block that is drawn for so many characters.
    ///
    /// @param dot - 1 while the dot stands behind the words, 0 once it is gone.
    /// @param lines - Rows the block is high; it grows a moment before the first character of the next one.
    func size(counts: [Int], dot: CGFloat, lines: CGFloat) -> CGSize {
        var width = AnnotationLook.inset * 2 * look.zoom
        for (index, count) in counts.enumerated() where index < text.rows.count && (count > 0 || index == 0) {
            let end = text.rows[index].ends[min(count, text.rows[index].ends.count - 1)]
            // Room for the dot behind every row, so that the edge does not step back as the next one begins
            let behind = AnnotationLook.inset + (AnnotationLook.dotBehind + AnnotationLook.edgeBehind - AnnotationLook.inset) * dot
            width = max(width, AnnotationLook.inset * look.zoom + end + behind * look.zoom)
        }
        return CGSize(width: width, height: look.height(lines: lines))
    }

    /// Draw one moment of it.
    ///
    /// @param block - Where the block is, in the stage's points.
    /// @param counts - Characters written in each row.
    /// @param scale - 0 to 1 while the block is born around the dot.
    /// @param line - The line to the target as far as it is drawn; nil for none.
    /// @param wipe - What lies left of this is gone; nil while it stays.
    func draw(block: CGRect, counts: [Int], scale: CGFloat, line: (from: CGPoint, to: CGPoint)?, wipe: CGFloat?) {
        self.block = scale > 0 ? block : .zero
        written = zip(text.rows, counts).map { String($0.text.prefix($1)) }.joined()
        lineEnd = line?.to
        isLeaving = wipe != nil
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let shown = scale >= 1 ? block : CGRect(x: block.midX - block.width / 2 * scale, y: block.midY - block.height / 2 * scale,
                                                width: block.width * scale, height: block.height * scale)
        bubble.isHidden = scale <= 0
        bubble.frame = shown
        bubble.cornerRadius = min(20.25 * look.zoom, shown.height / 2)
        bubble.shadowPath = CGPath(roundedRect: CGRect(origin: .zero, size: shown.size), cornerWidth: min(bubble.cornerRadius, shown.width / 2),
                                   cornerHeight: min(bubble.cornerRadius, shown.height / 2), transform: nil)
        text.frame = CGRect(origin: block.origin, size: CGSize(width: block.width + 4, height: block.height))
        if text.counts != counts {
            text.counts = counts
            text.needsDisplay = true
        }
        if let line {
            let path = CGMutablePath()
            path.move(to: line.from)
            path.addLine(to: line.to)
            lineLayer.path = path
        } else {
            lineLayer.path = nil
        }
        if let wipe {
            let mask = layer?.mask ?? CALayer()
            mask.backgroundColor = NSColor.black.cgColor
            mask.frame = CGRect(x: wipe, y: bounds.minY, width: max(bounds.maxX - wipe, 0), height: bounds.height)
            layer?.mask = mask
        }
        CATransaction.commit()
    }
}

/// The dot that writes: it flies to where the next words begin and goes along behind the last character.
///
/// Its ring has the block's colour: unseen inside the block, it shows the dot over a page as dark as the dot itself.
final class AnnotationDot: CALayer {
    /// The ring's width, as thin as the Guide pointer's edge.
    static let ring: CGFloat = 1.5
    /// The dot itself. A border would let the dark ground through at its outer edge.
    private let core = CALayer()

    /// @param centre - Where it is, in the stage's points.
    /// @param scale - 0 to 1 of its size.
    func place(_ centre: CGPoint, scale: CGFloat, opacity: Float, look: AnnotationLook) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if core.superlayer == nil { addSublayer(core) }
        let side = AnnotationLook.dot * look.zoom * scale, ring = Self.ring * look.zoom * scale, whole = side + ring * 2
        backgroundColor = look.ground.cgColor
        cornerRadius = whole / 2
        frame = CGRect(x: centre.x - whole / 2, y: centre.y - whole / 2, width: whole, height: whole)
        core.backgroundColor = look.ink.cgColor
        core.cornerRadius = side / 2
        core.frame = CGRect(x: ring, y: ring, width: side, height: side)
        self.opacity = opacity
        isHidden = side <= 0
        CATransaction.commit()
    }
}

/// A few words beside the waiting dot about the answer itself: that it is looked up, takes time, was handed over or failed.
final class AnnotationNote: NSView {
    private let label = NSTextField(labelWithString: "")
    private let bubble = NSView()
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    var text: String? { didSet { isHidden = text == nil } }

    init() {
        super.init(frame: .zero)
        isHidden = true
        wantsLayer = true
        bubble.wantsLayer = true
        uiTerm = .annotation
        addSubview(bubble)
        addSubview(label)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// Put it right of the dot, or left of it at the area's edge.
    func place(beside dot: CGPoint, in area: CGRect, look: AnnotationLook) {
        guard let text else { return }
        if label.stringValue != text { label.stringValue = text }
        label.font = .systemFont(ofSize: 14 * look.zoom)
        label.textColor = look.ink
        let words = label.intrinsicContentSize
        let size = CGSize(width: ceil(words.width) + 22 * look.zoom, height: ceil(words.height) + 10 * look.zoom)
        let gap = AnnotationLook.dot * look.zoom / 2 + 8
        var origin = CGPoint(x: dot.x + gap, y: dot.y - size.height / 2)
        if origin.x + size.width > area.maxX { origin.x = dot.x - gap - size.width }
        origin.x = max(origin.x, area.minX)
        origin.y = min(max(origin.y, area.minY), area.maxY - size.height)
        frame = CGRect(origin: origin, size: size)
        bubble.frame = bounds
        bubble.layer?.backgroundColor = look.ground.cgColor
        bubble.layer?.cornerRadius = size.height / 2
        bubble.layer?.borderColor = look.edge.cgColor
        bubble.layer?.borderWidth = 0.5
        label.frame = CGRect(x: 11 * look.zoom, y: 5 * look.zoom, width: ceil(words.width), height: ceil(words.height))
    }
}
