// Two pictures of one window (issue 321): what the copy saw, and the window as it is when the pointer would set off. Both are files
// of the Bridge, which takes them: Screen Recording is the terminal's leave, not the HUD's.
import AppKit

enum ScreenPicture {
    /// How much differs around a pixel of a question's picture, from 0 to 1 ({@link ScreenElementsRule.change}).
    ///
    /// Called off the main thread.
    ///
    /// @returns nil when a picture cannot be read, or the two have not one size: the window is another one now.
    static func change(_ shot: AnnotationShot, at pixel: CGPoint) -> Double? {
        guard let before = shot.file.flatMap(image), let now = shot.now.flatMap(image), before.width == now.width, before.height == now.height else { return nil }
        let size = ScreenElementsRule.lookedAt
        let around = CGRect(x: pixel.x - size.width / 2, y: pixel.y - size.height / 2, width: size.width, height: size.height)
            .intersection(CGRect(x: 0, y: 0, width: before.width, height: before.height)).integral
        guard around.width >= 8, around.height >= 8, let one = brightness(before, around), let other = brightness(now, around) else { return nil }
        return ScreenElementsRule.change(one, other)
    }

    /// Whether the window of a picture is the foremost one at a point, and stands where it stood. A picture is taken of a covered
    /// window too, so two of them say nothing about that.
    static func isThere(_ shot: AnnotationShot, at point: CGPoint) -> Bool {
        guard let number = shot.window else { return true }
        guard let top = ScreenTargets.windows().first(where: { $0.frame.contains(point) }), top.number == number else { return false }
        return zip([top.frame.minX, top.frame.minY, top.frame.width, top.frame.height], shot.frame).allSatisfy { abs(Double($0) - $1) < 2 }
    }

    private static func image(_ path: String) -> CGImage? {
        guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
        return CGImageSourceCreateImageAtIndex(source, 0, nil)
    }

    /// The brightness of each pixel of a part.
    private static func brightness(_ image: CGImage, _ part: CGRect) -> [UInt8]? {
        guard let cut = image.cropping(to: part) else { return nil }
        var bytes = [UInt8](repeating: 0, count: cut.width * cut.height)
        let isDrawn = bytes.withUnsafeMutableBytes { buffer -> Bool in
            guard let context = CGContext(data: buffer.baseAddress, width: cut.width, height: cut.height, bitsPerComponent: 8, bytesPerRow: cut.width,
                                          space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            context.draw(cut, in: CGRect(x: 0, y: 0, width: cut.width, height: cut.height))
            return true
        }
        return isDrawn ? bytes : nil
    }
}
