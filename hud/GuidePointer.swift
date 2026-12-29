// The Guide pointer (issue 319): the HUD's own arrow that goes to what an Annotation is about. It clicks nothing, and the
// user's pointer stays where it is.
import AppKit

/// Draws the arrow and the ring of its landing.
///
/// Why it exists: a few words beside a button do not say which one is meant; the arrow does. Placed on every frame by
/// {@link AnnotationStage}, one for each script.
final class GuidePointerView: NSView {
    /// The arrow at zoom 1, and its point from the top left of it.
    static let size = CGSize(width: 17.2, height: 17.9), tip = CGPoint(x: 3.4, y: 3.5)
    /// Room for the ring and the shadow around the arrow.
    private static let margin: CGFloat = 20

    private let zoom: CGFloat
    /// Where the arrow's point is; read by the acting check.
    private(set) var point = CGPoint.zero
    /// The share of the ring's time that is over; nil while there is none.
    private var ring: Double?
    override var isFlipped: Bool { true }

    init(zoom: CGFloat) {
        self.zoom = zoom
        let side = max(Self.size.width, Self.size.height) * zoom + Self.margin * 2 * zoom
        super.init(frame: NSRect(x: 0, y: 0, width: side, height: side))
        wantsLayer = true
        uiTerm = .guidePointer
        // The arrow without the room for its ring and shadow
        uiTermArea = { [weak self] point in
            guard let self else { return false }
            return self.bounds.insetBy(dx: Self.margin * zoom, dy: Self.margin * zoom).contains(point)
        }
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// Put the arrow's point somewhere, with the ring as far as it is.
    func place(tip: CGPoint, ring: Double?) {
        point = tip
        let inset = CGPoint(x: (Self.margin + Self.tip.x) * zoom, y: (Self.margin + Self.tip.y) * zoom)
        setFrameOrigin(NSPoint(x: tip.x - inset.x, y: tip.y - inset.y))
        if ring != self.ring { self.ring = ring; needsDisplay = true }
    }

    /// The arrow in points at zoom 1, its point at 3.4, 3.5.
    static var arrow: NSBezierPath {
        // The outline is stroked 1.2 pt wide with round joins, which gives the corners their radius
        let path = NSBezierPath()
        path.move(to: NSPoint(x: 3.4, y: 3.5))
        path.line(to: NSPoint(x: 15.2, y: 7.7))
        path.curve(to: NSPoint(x: 15.2, y: 8.8), controlPoint1: NSPoint(x: 15.8, y: 7.9), controlPoint2: NSPoint(x: 15.8, y: 8.6))
        path.line(to: NSPoint(x: 10.3, y: 10.5))
        path.line(to: NSPoint(x: 8.5, y: 15.5))
        path.curve(to: NSPoint(x: 7.4, y: 15.5), controlPoint1: NSPoint(x: 8.3, y: 16.1), controlPoint2: NSPoint(x: 7.6, y: 16.1))
        path.close()
        path.lineJoinStyle = .round
        return path
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.scaleBy(x: zoom, y: zoom)
        context.translateBy(x: Self.margin, y: Self.margin)
        if let ring {
            let side = AnnotationRule.ringFrom + (AnnotationRule.ringTo - AnnotationRule.ringFrom) * CGFloat(AnnotationRule.ease(ring))
            let circle = NSBezierPath(ovalIn: NSRect(x: Self.tip.x - side / 2, y: Self.tip.y - side / 2, width: side, height: side))
            // White alone is lost on a white page: a dark one lies under it
            NSColor.black.withAlphaComponent(0.35 * pow(1 - ring, 2)).setStroke()
            circle.lineWidth = 2.2
            circle.stroke()
            NSColor.white.withAlphaComponent(0.75 * pow(1 - ring, 2)).setStroke()
            circle.lineWidth = 1
            circle.stroke()
        }
        context.setShadow(offset: CGSize(width: 0, height: -1), blur: 3, color: NSColor.black.withAlphaComponent(0.3).cgColor)
        let arrow = Self.arrow
        NSColor.white.setStroke()
        arrow.lineWidth = 2.4
        arrow.stroke()
        context.setShadow(offset: .zero, blur: 0, color: nil)
        NSColor.black.setFill()
        arrow.fill()
    }
}
