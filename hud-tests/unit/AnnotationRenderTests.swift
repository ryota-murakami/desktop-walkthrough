// Render tests of hud/AnnotationView.swift and hud/GuidePointer.swift (V14 to V17, issues 319 and 320): a block, the Guide pointer
// and the dot drawn off screen at scale 2, in a window that is never shown.
import AppKit

private let scale: CGFloat = 2
private let stage = NSRect(x: 0, y: 0, width: 640, height: 200)
private let rows = ["この列の見出しを押すと、", "金額の小さい順に並びます"]

/// The stage's view, flipped as the real one is.
private final class Ground: NSView {
    override var isFlipped: Bool { true }
}

/// Draw views on a mid blue ground, which neither a block nor its words nor the pointer has.
private func drawing(_ views: [NSView]) -> PixelGrid? {
    let window = NSWindow(contentRect: stage, styleMask: .borderless, backing: .buffered, defer: false)
    let ground = Ground(frame: stage)
    ground.wantsLayer = true
    ground.layer?.backgroundColor = CGColor(srgbRed: 0, green: 0, blue: 0.5, alpha: 1)
    window.contentView = ground
    views.forEach { ground.addSubview($0) }
    ground.layoutSubtreeIfNeeded()
    ground.displayIfNeeded()
    CATransaction.flush()
    let width = Int(stage.width * scale), height = Int(stage.height * scale)
    guard let space = CGColorSpace(name: CGColorSpace.sRGB), let layer = ground.layer,
          let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: space,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    // A flipped view's layer draws from the top
    context.translateBy(x: 0, y: CGFloat(height))
    context.scaleBy(x: scale, y: -scale)
    layer.render(in: context)
    return context.makeImage().flatMap { PixelGrid(image: $0) }
}

/// A block at 40, 40 with so many characters written.
private func block(_ count: Int, isDark: Bool = false) -> (view: AnnotationView, frame: CGRect) {
    let view = AnnotationView(look: AnnotationLook(zoom: 1, isDark: isDark), bounds: stage)
    view.set(rows: rows)
    let counts = AnnotationRule.written(rows, count: count)
    let frame = CGRect(origin: CGPoint(x: 40, y: 40), size: view.size(counts: counts, dot: 0, lines: 2))
    view.draw(block: frame, counts: counts, scale: 1, line: nil, wipe: nil)
    return (view, frame)
}

/// The columns, in points, in which one row of the block has ink, and whether any ink of it lies outside the block.
private func ink(_ grid: PixelGrid, row: Int, of frame: CGRect, isDark: Bool = false) -> (first: CGFloat, last: CGFloat)? {
    let top = Int((frame.minY + 8 + CGFloat(row) * AnnotationLook.pitch) * scale), bottom = top + Int(24 * scale)
    let columns = (Int((frame.minX + 6) * scale)..<Int((frame.maxX - 6) * scale)).filter { x in
        (top..<bottom).contains { y in
            let pixel = grid.pixel(x, y)
            return isDark ? pixel.red > 128 : pixel.red < 128
        }
    }
    guard let first = columns.first, let last = columns.last else { return nil }
    return (CGFloat(first) / scale, CGFloat(last) / scale)
}

func annotationRenderTests(_ report: TestReport) {
    // Value: protects=what is written is seen, and nothing else: no letter ahead of the dot, none cut off, none outside;
    //   fails_when=the whole line shows at once, a letter is drawn in the wrong row, or the last one is cut;
    //   seam=layers drawn into a bitmap; no_claim=the shadow and the display's own colours (the VM's film)
    report.test("V14", "a block shows the characters that are written and no other") { expect in
        let empty = block(0), some = block(5), all = block(24)
        let grids = [empty, some, all].compactMap { drawing([$0.view]) }
        guard grids.count == 3 else { expect.equal(grids.count, 3, "pictures"); return }
        expect.isTrue(ink(grids[0], row: 0, of: empty.frame) == nil, found: "ink", expected: "none before the first character")
        let five = ink(grids[1], row: 0, of: some.frame)
        // Five characters of 20 pt from the inset on
        expect.isTrue(five.map { $0.first >= 55 && $0.first < 62 && $0.last > 130 && $0.last <= 157 } == true, found: "\(String(describing: five))", expected: "from 55 to about 155")
        expect.isTrue(ink(grids[1], row: 1, of: some.frame) == nil, found: "ink", expected: "none in the second row")
        let second = ink(grids[2], row: 1, of: all.frame)
        expect.isTrue(second.map { $0.last > 270 && $0.last < all.frame.maxX - 10 } == true, found: "\(String(describing: second)) in \(all.frame)", expected: "the whole second row, inside the block")
    }

    // Value: protects=the words can be read on every app: black on white, or white on black as the setting says;
    //   fails_when=the setting changes the ground alone; seam=layers drawn into a bitmap
    report.test("V15", "a block is white with black words, and black with white words when the setting says so") { expect in
        for isDark in [false, true] {
            let made = block(24, isDark: isDark)
            guard let grid = drawing([made.view]) else { expect.equal("no picture", "a picture", "the block"); return }
            let ground = grid.pixel(Int(48 * scale), Int((made.frame.midY) * scale))
            expect.isTrue(isDark ? ground.red < 10 : ground.red > 245, found: "\(ground)", expected: isDark ? "black" : "white")
            expect.isTrue(ink(grid, row: 0, of: made.frame, isDark: isDark) != nil, found: "no ink", expected: "words in the other colour")
        }
    }

    // Value: protects=the arrow is seen on black and on white, and its point is exactly on the target;
    //   fails_when=it has no outline, or points beside; seam=the view drawn into a bitmap
    report.test("V16", "the Guide pointer is a black arrow with a white outline whose point is where it was put") { expect in
        let pointer = GuidePointerView(zoom: 1)
        pointer.place(tip: CGPoint(x: 100, y: 80), ring: nil)
        guard let grid = drawing([pointer]) else { expect.equal("no picture", "a picture", "the pointer"); return }
        let body = grid.pixel(Int(107 * scale), Int(86 * scale))
        let before = grid.pixel(Int(96 * scale), Int(76 * scale))
        let whites = (0..<Int(14 * scale)).filter { grid.pixel(Int(98 * scale) + $0, Int(82 * scale)).red > 200 }.count
        expect.isTrue(body.red < 20 && body.blue < 20, found: "\(body)", expected: "black inside")
        expect.isTrue(before.blue > 100 && before.red < 60, found: "\(before)", expected: "the ground, before its point")
        expect.isTrue(whites > 0, found: "no white beside it", expected: "an outline")
    }

    // Value: protects=the user sees that their question was sent, on the dark Explainer and on a white page: the dot alone tells it
    //   for a second; fails_when=the dot has no outline and is black on black; seam=the layer drawn into a bitmap
    report.test("V17", "the dot has an outline in the other colour, whatever stands behind it") { expect in
        for isDark in [false, true] {
            let host = NSView(frame: stage), dot = AnnotationDot()
            host.wantsLayer = true
            host.layer?.addSublayer(dot)
            dot.place(CGPoint(x: 100, y: 80), scale: 1, opacity: 1, look: AnnotationLook(zoom: 1, isDark: isDark))
            guard let grid = drawing([host]) else { expect.equal("no picture", "a picture", "the dot"); return }
            // Along the row through its centre: the dot, its outline, the ground
            let row = (0..<Int(16 * scale)).map { grid.pixel(Int(100 * scale) + $0, Int((stage.height - 80) * scale)) }
            let rowOf = isDark ? row.map { 255 - Int($0.red) } : row.map { Int($0.red) }
            expect.isTrue(rowOf[0] < 10, found: "\(row[0])", expected: isDark ? "white inside" : "black inside")
            let outline = rowOf[Int(8.5 * scale)..<Int(10.5 * scale)].filter { $0 > 200 }.count
            expect.isTrue(outline >= 2, found: "\(outline) pixels", expected: "an outline of at least two pixels")
            expect.isTrue(row[Int(12 * scale)].blue > 100, found: "\(row[Int(12 * scale)])", expected: "the ground beside it")
        }
    }
}
