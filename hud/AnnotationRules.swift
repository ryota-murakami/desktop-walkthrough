// The rules of Annotations and of the Guide pointer (issue 319): what a script says, where a block stands, how long each
// thing takes, and when it leaves. Plain functions, Foundation only: scripts/hud-unit compiles this file.
// Every rectangle here is in screen points from the top left of the display, as accessibility gives them.
import Foundation

/// What an Annotation is about, as a target line names it.
enum AnnotationTarget: Equatable {
    /// `@e13`, `@m4`: an element or a menu item of the list the HUD made for a Side question (issue 321).
    case listed(String)
    /// `@p2.b3`: a block of an Explainer page, both counted from 1.
    case block(page: Int, block: Int)
    /// `@"Split Editor Right"`, `@"Close"[2]`: an element with this accessibility name, the `nth` in reading order.
    case named(String, nth: Int)
    /// `@308,98,1300,24`.
    case rectangle(CGRect)
    /// `@x1190,505`: a pixel of the picture that went with the question or with `--shot`.
    case pixel(CGPoint)

    /// Read a target line; nil for one that names nothing the format knows.
    ///
    /// @param line - The line with its `@`.
    ///
    /// @example
    /// ```swift
    /// AnnotationTarget("@p2.b3")       // .block(page: 2, block: 3)
    /// AnnotationTarget("@\"Close\"[2]") // .named("Close", nth: 2)
    /// AnnotationTarget("@over there")  // nil
    /// ```
    init?(_ line: String) {
        let words = line.dropFirst().trimmingCharacters(in: .whitespaces)
        guard line.hasPrefix("@"), !words.isEmpty else { return nil }
        if words.hasPrefix("\"") {
            guard let end = words.lastIndex(of: "\""), end > words.startIndex else { return nil }
            let name = String(words[words.index(after: words.startIndex)..<end]), rest = words[words.index(after: end)...]
            guard !name.isEmpty else { return nil }
            if rest.isEmpty { self = .named(name, nth: 1); return }
            guard rest.hasPrefix("["), rest.hasSuffix("]"), let nth = Int(rest.dropFirst().dropLast()), nth > 0 else { return nil }
            self = .named(name, nth: nth)
            return
        }
        if let block = words.wholeMatch(of: #/p([1-9][0-9]{0,3})\.b([1-9][0-9]{0,3})/#), let page = Int(block.1), let number = Int(block.2) {
            self = .block(page: page, block: number)
            return
        }
        if words.wholeMatch(of: #/[em][1-9][0-9]{0,3}/#) != nil { self = .listed(words); return }
        let isPixel = words.hasPrefix("x")
        let numbers = (isPixel ? words.dropFirst() : words[...]).split(separator: ",", omittingEmptySubsequences: false)
            .map { Double($0.trimmingCharacters(in: .whitespaces)) }
        guard numbers.allSatisfy({ $0?.isFinite == true }) else { return nil }
        let values = numbers.compactMap { $0 }
        if isPixel, values.count == 2, values.allSatisfy({ $0 >= 0 }) { self = .pixel(CGPoint(x: values[0], y: values[1])); return }
        guard !isPixel, values.count == 4, values[2] > 0, values[3] > 0 else { return nil }
        self = .rectangle(CGRect(x: values[0], y: values[1], width: values[2], height: values[3]))
    }
}

/// A script of Annotations: what `dw annotate` was given, or what a Side answer has said so far.
struct AnnotationScript: Equatable {
    /// One Annotation: its target line and its words.
    struct Part: Equatable {
        /// The target line as written; "" for words before the first one.
        var line = ""
        /// nil: words without a place, or a line the format does not know.
        var target: AnnotationTarget?
        var words: [String] = []
        /// The words as they are drawn.
        var text: String { words.joined(separator: "\n") }
        /// It is about a block of an Explainer page.
        var isBlock: Bool { if case .block = target { true } else { false } }
    }

    /// What a line that begins with `>` asks for.
    enum Wish: Equatable { case look(String), main, none, next }

    var parts: [Part] = []
    var wish: Wish?

    /// Read a script.
    ///
    /// Why it takes a text that is not whole: a Side answer is drawn while the model writes it. A target line or a wish
    /// counts once its line break is there, so that half a ref never moves the pointer; words count letter by letter.
    ///
    /// @param text - What there is of it.
    /// @param isWhole - Nothing more comes.
    static func parse(_ text: String, isWhole: Bool) -> AnnotationScript {
        var script = AnnotationScript()
        var lines = text.replacingOccurrences(of: "\r", with: "").components(separatedBy: "\n")
        // Indented too: ` @p1.b1` may go on as `@p1.b10`
        if !isWhole, let first = lines.last?.first(where: { !$0.isWhitespace }), first == "@" || first == ">" { lines.removeLast() }
        for line in lines.map({ $0.trimmingCharacters(in: .whitespaces) }) where !line.isEmpty {
            if line.hasPrefix(">") {
                script.wish = script.wish ?? wish(line)
            } else if line.hasPrefix("@") {
                script.parts.append(Part(line: line, target: AnnotationTarget(line)))
            } else {
                if script.parts.isEmpty { script.parts.append(Part()) }
                script.parts[script.parts.count - 1].words.append(line)
            }
        }
        return script
    }

    private static func wish(_ line: String) -> Wish? {
        let words = line.dropFirst().split(separator: " ", maxSplits: 1).map(String.init)
        switch words.first {
        case "look": return .look(words.count > 1 ? words[1].trimmingCharacters(in: .whitespaces) : "")
        case "main": return .main
        case "none": return Wish.none
        case "next": return .next
        default: return nil
        }
    }
}

/// Where a block stands, and with which of the sizes it was offered.
struct AnnotationPlace: Equatable {
    let frame: CGRect
    /// The index of the size taken: the later ones are narrower.
    let size: Int
}

/// What the other Annotations of one script need left free.
///
/// Why it exists: on a list with a row every 49 pt the second block lay over the name that the third one explained, and the
/// line of the third ran through the words of the second (issue 378). Made by {@link AnnotationStage} for each block.
struct AnnotationCrowd {
    /// What the others are about: those that stand, and those that come later as far as they are known.
    var targets: [CGRect] = []
    /// Where their words stand: no line goes through them.
    var blocks: [CGRect] = []
    /// Their lines: no words stand on them.
    var lines: [(from: CGPoint, to: CGPoint)] = []
}

enum AnnotationRule {
    // MARK: place

    /// Distances from the target that are tried, the nearest first.
    static let gaps: [CGFloat] = [12, 40, 72]
    /// No block comes nearer to its target than this.
    static let clearance: CGFloat = 6
    /// A block farther away than this is tied to its target by a line.
    static let lineFrom: CGFloat = 24
    /// A target higher than this (an editor, a page) stands for the place where the pointer rests in it.
    static let tallTarget: CGFloat = 200

    /// Where the Guide pointer's tip rests on a target, so that it hides none of a button's words.
    static func rest(on target: CGRect) -> CGPoint {
        target.height <= 40 ? CGPoint(x: target.midX, y: target.maxY - 3)
            : CGPoint(x: min(target.minX + 24, target.midX), y: min(target.minY + 24, target.midY))
    }

    /// What a block must keep clear of for a target.
    static func core(of target: CGRect) -> CGRect {
        guard target.height > tallTarget else { return target }
        let point = rest(on: target)
        return CGRect(x: point.x - 24, y: point.y - 24, width: 48, height: 48)
    }

    /// The place of a block beside its target.
    ///
    /// Why it exists: in the recording of Skydive two blocks lay over the very name they explained, and most covered text
    /// though free space was near. Here a place that touches the target is refused, and of the others the one that covers
    /// the least text and is nearest wins.
    ///
    /// @param sizes - The block's size, and narrower ones for the same words, in the order to try.
    /// @param target - What it is about.
    /// @param area - The usable part of the display.
    /// @param taken - What no block may touch: the HUD's surfaces, other blocks, the pointers.
    /// @param texts - Text in the app that is better left in view.
    /// @param last - The block that stood beside this target before: its corner is taken again.
    /// @param crowd - The other Annotations of the script: a place over one of their targets or lines is refused, and one whose
    ///   own line would go through their words.
    /// @returns The place; nil when there is none.
    static func place(sizes: [CGSize], target: CGRect, area: CGRect, taken: [CGRect] = [], texts: [CGRect] = [],
                      last: CGRect? = nil, crowd: AnnotationCrowd = AnnotationCrowd()) -> AnnotationPlace? {
        let core = core(of: target), kept = core.insetBy(dx: -clearance, dy: -clearance)
        let names = crowd.targets.map { Self.core(of: $0) }
        for (index, size) in sizes.enumerated() {
            guard size.width <= area.width, size.height <= area.height else { continue }
            var best: (cost: CGFloat, frame: CGRect)?
            func offer(_ origin: CGPoint, _ price: CGFloat) {
                // Along the target it slides until it is in the area; away from it never, as that would bring it over the target
                let frame = CGRect(x: min(max(origin.x, area.minX), area.maxX - size.width),
                                   y: min(max(origin.y, area.minY), area.maxY - size.height), width: size.width, height: size.height)
                guard !frame.intersects(kept), !taken.contains(where: { $0.intersects(frame) }) else { return }
                guard !names.contains(where: { $0.intersects(frame) }), !crowd.lines.contains(where: { crosses($0, frame) }) else { return }
                if let own = line(from: frame, to: target), crowd.blocks.contains(where: { crosses(own, $0) }) { return }
                let covered = texts.reduce(0) { $0 + surface($1.intersection(frame)) }
                let cost = covered / 100 + price
                if best == nil || cost < best!.cost { best = (cost, frame) }
            }
            if let last { offer(last.origin, -50) }
            for gap in gaps {
                offer(CGPoint(x: core.maxX + gap, y: core.midY - size.height / 2), gap)
                offer(CGPoint(x: core.maxX + gap, y: core.minY), gap)
                offer(CGPoint(x: core.minX, y: core.maxY + gap), gap + 4)
                offer(CGPoint(x: core.maxX - size.width, y: core.maxY + gap), gap + 4)
                offer(CGPoint(x: core.minX, y: core.minY - gap - size.height), gap + 8)
                offer(CGPoint(x: core.maxX - size.width, y: core.minY - gap - size.height), gap + 8)
                offer(CGPoint(x: core.minX - gap - size.width, y: core.midY - size.height / 2), gap + 12)
                offer(CGPoint(x: core.minX - gap - size.width, y: core.minY), gap + 12)
            }
            if let best { return AnnotationPlace(frame: best.frame, size: index) }
        }
        return nil
    }

    /// The place of a block among the others of its script.
    ///
    /// Why it exists: where the others leave no room, a block that covers a name or whose line runs through words is still
    /// better than none.
    ///
    /// @param takens - What no block may touch, the list to try first in front ({@link AnnotationRule.place} says the rest).
    /// @returns The first place that leaves the others free, else the first of all; nil when there is none.
    static func place(sizes: [CGSize], target: CGRect, area: CGRect, takens: [[CGRect]], texts: [CGRect] = [], last: CGRect? = nil,
                      crowd: AnnotationCrowd) -> AnnotationPlace? {
        for crowd in [crowd, AnnotationCrowd()] {
            for taken in takens {
                if let place = place(sizes: sizes, target: target, area: area, taken: taken, texts: texts, last: last, crowd: crowd) { return place }
            }
        }
        return nil
    }

    /// Whether a block hides what an Annotation is about, or stands where its line goes.
    static func isInTheWay(_ block: CGRect, of target: CGRect, wordsAt place: CGRect) -> Bool {
        core(of: target).intersects(block) || line(from: place, to: target).map { crosses($0, block) } == true
    }

    /// Whether a line goes through a rectangle: the part of it inside, from the line's cuts with the two pairs of sides.
    static func crosses(_ line: (from: CGPoint, to: CGPoint), _ rect: CGRect) -> Bool {
        var enters: CGFloat = 0, leaves: CGFloat = 1
        for (start, way, low, high) in [(line.from.x, line.to.x - line.from.x, rect.minX, rect.maxX), (line.from.y, line.to.y - line.from.y, rect.minY, rect.maxY)] {
            guard way != 0 else {
                if start <= low || start >= high { return false }
                continue
            }
            let cuts = [(low - start) / way, (high - start) / way].sorted()
            enters = max(enters, cuts[0])
            leaves = min(leaves, cuts[1])
        }
        return enters < leaves
    }

    private static func surface(_ rect: CGRect) -> CGFloat { rect.isNull ? 0 : rect.width * rect.height }

    /// The line from a block to its target: from the middle of the block's nearest side to 4 pt before the target. Nil when
    /// the two stand so near that no line is needed.
    static func line(from block: CGRect, to target: CGRect) -> (from: CGPoint, to: CGPoint)? {
        let core = core(of: target)
        let dx = max(core.minX - block.maxX, block.minX - core.maxX, 0), dy = max(core.minY - block.maxY, block.minY - core.maxY, 0)
        guard hypot(dx, dy) > lineFrom else { return nil }
        let from: CGPoint
        if dx >= dy {
            from = CGPoint(x: block.maxX <= core.minX ? block.maxX : block.minX, y: min(max(core.midY, block.minY + 14), block.maxY - 14))
        } else {
            from = CGPoint(x: min(max(core.midX, block.minX + 20), block.maxX - 20), y: block.maxY <= core.minY ? block.maxY : block.minY)
        }
        let near = CGPoint(x: min(max(from.x, core.minX), core.maxX), y: min(max(from.y, core.minY), core.maxY))
        let length = hypot(near.x - from.x, near.y - from.y)
        guard length > 8 else { return nil }
        return (from, CGPoint(x: near.x - (near.x - from.x) / length * 4, y: near.y - (near.y - from.y) / length * 4))
    }

    /// Up to three names like one that was not found: what the agent most likely meant.
    ///
    /// @returns Names that hold the one asked for or are held by it first, then those that share the most of its letters in
    ///   pairs, the shortest first.
    static func near(_ name: String, among names: Set<String>) -> [String] {
        func pairs(_ text: String) -> Set<String> {
            let letters = Array(text.lowercased())
            return Set(zip(letters, letters.dropFirst()).map { "\($0)\($1)" })
        }
        let wanted = pairs(name)
        let scored = names.map { other -> (name: String, score: Double) in
            let own = pairs(other), holds = other.localizedCaseInsensitiveContains(name) || name.localizedCaseInsensitiveContains(other)
            let shared = Double(own.intersection(wanted).count * 2) / Double(max(own.count + wanted.count, 1))
            return (other, shared + (holds && other.count > 1 ? 1 : 0))
        }
        return scored.filter { $0.score > 0.3 }
            .sorted { ($0.score, -$0.name.count, $1.name) > ($1.score, -$1.name.count, $0.name) }.prefix(3).map(\.name)
    }

    // MARK: lines

    /// Full-width characters a line holds: as asked for, and narrower where the place is narrow.
    static let columns: [Double] = [28, 16, 12]
    /// Lines a block has at most.
    static let mostLines = 6

    /// The width of a text in full-width characters: a Latin letter or a digit takes half of one.
    static func width(of text: Substring) -> Double {
        text.reduce(0) { $0 + ($1.isASCII || $1.unicodeScalars.first.map { (0xFF61...0xFF9F).contains($0.value) } == true ? 0.5 : 1) }
    }

    /// Break lines that are longer than a number of full-width characters.
    ///
    /// Why it exists: beside a target there may be a strip that the words as written do not fit into. A Latin word is broken
    /// only when it is longer than a line, and no line begins with a closing mark. Every character stays, spaces at a break
    /// too, so that the count of written characters means the same at every width.
    static func wrapped(_ lines: [String], at columns: Double) -> [String] {
        lines.flatMap { line -> [String] in
            var done: [String] = [], row = ""
            for word in words(of: line) {
                let ink = word.drop { $0 == " " }
                if !row.isEmpty, width(of: row[...]) + width(of: Substring(word.reversed().drop { $0 == " " }.reversed())) > columns, !ink.isEmpty {
                    done.append(row)
                    row = ""
                }
                for letter in word {
                    if width(of: row[...]) + width(of: String(letter)[...]) > columns, letter != " ", !closing.contains(letter) {
                        done.append(row)
                        row = ""
                    }
                    row.append(letter)
                }
            }
            return done + [row]
        }
    }

    private static let closing: Set<Character> = ["、", "。", "，", "．", "」", "』", "）", "】", "！", "？", "・", "ー", "ょ", "ゃ", "ゅ", "っ", ",", ".", ")", "!", "?", ":", ";"]

    /// A line in pieces that stay together: a Latin word with the space behind it, or one character with its closing marks.
    private static func words(of line: String) -> [String] {
        var pieces: [String] = []
        for letter in line {
            let joins: Bool
            switch pieces.last?.last {
            case nil: joins = false
            case let last?: joins = closing.contains(letter) || (letter == " ") || (last.isASCII && last != " " && letter.isASCII)
            }
            if joins { pieces[pieces.count - 1].append(letter) } else { pieces.append(String(letter)) }
        }
        return pieces
    }

    /// What of an Annotation's words can be shown while more may come: a Latin word that is not whole yet could still move to
    /// the next line. The first word of a line cannot: held back, an answer that begins with `retry` came a third of a second late.
    static func ready(_ words: [String], isWhole: Bool) -> [String] {
        guard !isWhole, let last = words.last else { return words }
        let held = last.reversed().prefix { $0.isASCII && $0 != " " }.count
        let rest = String(last.dropLast(held))
        return words.dropLast() + [rest.isEmpty ? last : rest]
    }

    /// How many characters of each line are written when `count` of them all are. A line break takes no time.
    static func written(_ lines: [String], count: Int) -> [Int] {
        var left = count
        return lines.map { line in
            defer { left -= min(left, line.count) }
            return min(left, line.count)
        }
    }

    // MARK: rhythm

    /// How many Annotations of one script are out at a time.
    static let mostOut = 3
    /// From the first trace of a dot that is born to the first character.
    static let birth = 0.32
    /// From a dot that waits to the first character of words that begin where it stands.
    static let unfolding = 0.05
    /// How long the dot stays behind the last character, and how long it then shrinks.
    static let dotRest = 1.0, dotShrink = 0.095
    /// How long the line to a target takes to be drawn.
    static let lineTime = 0.12
    /// The hard edge that takes a block away, in points a second.
    static let wipe: CGFloat = 3240
    /// The ring at the pointer's landing: seconds, and its diameters.
    static let ringTime = 0.40, ringFrom: CGFloat = 7, ringTo: CGFloat = 28.7

    /// Seconds for a way of the pointer: about three times Skydive's, whose 40 to 140 ms are too few frames to follow.
    static func travelTime(_ distance: CGFloat) -> Double { min(max(13 * Double(distance).squareRoot(), 160), 450) / 1000 }

    /// Seconds the dot takes for the same way: it is there first, as the words begin.
    ///
    /// @param isAwaited - The first words of a Side answer: the user has waited for them since Return.
    static func flightTime(_ distance: CGFloat, isAwaited: Bool = false) -> Double { min(travelTime(distance), isAwaited ? 0.18 : 0.3) }

    /// Seconds a text is read, counted from its first character.
    static func readingTime(_ text: String) -> Double { 0.8 + Double(text.count) / 10 }

    /// When the next Annotation's words may begin, in seconds from the first character of this one.
    static func nextWords(after text: String) -> Double {
        max(readingTime(text), Double(text.count) / WritingRule.pace + 0.55)
    }

    /// The share of the way after a share of the time: cubic-bezier(.22, 1, .36, 1), a quick start and a soft landing.
    static func ease(_ time: Double) -> Double { bezier(time, 0.22, 1, 0.36, 1) }

    /// The same for the dot: slow at both ends.
    static func smooth(_ time: Double) -> Double { let t = min(max(time, 0), 1); return t * t * (3 - 2 * t) }

    /// A CSS cubic-bezier: the share of the way at a share of the time.
    private static func bezier(_ time: Double, _ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double) -> Double {
        guard time > 0 else { return 0 }
        guard time < 1 else { return 1 }
        func curve(_ t: Double, _ a: Double, _ b: Double) -> Double { let u = 1 - t; return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t }
        var low = 0.0, high = 1.0
        for _ in 0..<24 { let middle = (low + high) / 2; if curve(middle, x1, x2) < time { low = middle } else { high = middle } }
        return curve((low + high) / 2, y1, y2)
    }

    // MARK: leaving

    /// How long an Annotation waits out of sight for its target to come back (another app in front, another Space).
    static let patience = 60.0
}
