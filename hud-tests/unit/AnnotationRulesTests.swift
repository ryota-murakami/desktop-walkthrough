// Tests of the Annotations' rules (issue 319): what a script says, where a block stands, how long each thing takes.
import Foundation

func annotationRuleTests(_ report: TestReport) {
    typealias Part = AnnotationScript.Part
    let area = CGRect(x: 0, y: 60, width: 1728, height: 1050)

    // Value: protects=issue 319: one format for dw annotate and for a Side answer, each kind of place in it;
    //   fails_when=a form is read as another one, or one the format does not know points somewhere;
    //   seam=none, a pure function; no_claim=that the place is on the screen (W380 to W389)
    report.test("U610", "a target line names an element, a page's block, a name, a rectangle or a pixel, and nothing else") { expect in
        expect.equal(AnnotationTarget("@e13"), .listed("e13"), "an element of the list")
        expect.equal(AnnotationTarget("@m4"), .listed("m4"), "a menu item")
        expect.equal(AnnotationTarget("@p2.b3"), .block(page: 2, block: 3), "a block of a page")
        expect.equal(AnnotationTarget("@\"Split Editor Right\""), .named("Split Editor Right", nth: 1), "a name")
        expect.equal(AnnotationTarget("@\"Close \"X\"\"[2]"), .named("Close \"X\"", nth: 2), "the second of a name with quotes in it")
        expect.equal(AnnotationTarget("@ 308, 98,1300,24"), .rectangle(CGRect(x: 308, y: 98, width: 1300, height: 24)), "a rectangle")
        expect.equal(AnnotationTarget("@x1190,505"), .pixel(CGPoint(x: 1190, y: 505)), "a pixel")
        for line in ["@", "@over there", "@p0.b1", "@p2", "@e0", "@1,2,3", "@1,2,0,4", "@x1", "@x-1,5", "@\"\"", "@\"a\"[0]", "@nan,1,1,1", "e13"] {
            expect.equal(AnnotationTarget(line) == nil, true, "nothing: \(line)")
        }
    }

    // Value: protects=issue 319: a whole script gives its places in order, each with its words; fails_when=words go to the
    //   place before or after, blank lines count, or words without a place are lost; seam=none
    report.test("U611", "a script gives its places in order, each with the words under it") { expect in
        let script = AnnotationScript.parse("はじめに\n\n@p2.b3\nここが待ち時間です\n  2 行目 \r\n@\"src\"\nファイルはここ\n@gone\n場所のない文\n", isWhole: true)
        expect.equal(script.parts, [
            Part(line: "", target: nil, words: ["はじめに"]),
            Part(line: "@p2.b3", target: .block(page: 2, block: 3), words: ["ここが待ち時間です", "2 行目"]),
            Part(line: "@\"src\"", target: .named("src", nth: 1), words: ["ファイルはここ"]),
            Part(line: "@gone", target: nil, words: ["場所のない文"]),
        ], "four parts")
        expect.equal(script.wish == nil, true, "no wish")
    }

    // Value: protects=issue 319: half a ref never moves the pointer, and words show letter by letter; fails_when=@e1 of @e13
    //   points at another element for a moment, or a wish is acted on before it is whole; seam=none
    report.test("U612", "while a text arrives, a place counts once its line is whole and words count at once") { expect in
        expect.equal(AnnotationScript.parse("@e1", isWhole: false).parts, [], "half a place")
        expect.equal(AnnotationScript.parse("ここ\n  @p1.b1", isWhole: false).parts.count, 1, "half a place behind blanks")
        expect.equal(AnnotationScript.parse("  @p1.b10\n", isWhole: false).parts.map(\.target), [.block(page: 1, block: 10)], "whole, behind blanks")
        expect.equal(AnnotationScript.parse("@e13\n", isWhole: false).parts, [Part(line: "@e13", target: .listed("e13"))], "its line is whole")
        expect.equal(AnnotationScript.parse("@e13\nここ", isWhole: false).parts.last?.words, ["ここ"], "words so far")
        expect.equal(AnnotationScript.parse(">loo", isWhole: false).wish == nil, true, "half a wish")
        expect.equal(AnnotationScript.parse("@e13", isWhole: true).parts.count, 1, "a last line without a break, of a whole text")
    }

    // Value: protects=issue 320: what an answer asks for besides words; fails_when=a wish is shown as words, a second one
    //   replaces the first, or an unknown one is taken for a known; seam=none
    report.test("U613", "a line with > is a wish and never shown") { expect in
        expect.equal(AnnotationScript.parse(">look package.json の version", isWhole: true).wish, .look("package.json の version"), "a lookup")
        expect.equal(AnnotationScript.parse(">main\n>none", isWhole: true).wish, .main, "the first one")
        expect.equal(AnnotationScript.parse(">none", isWhole: true).wish == AnnotationScript.Wish.none, true, "not meant for the agent")
        expect.equal(AnnotationScript.parse(">next", isWhole: true).wish, .next, "the next step")
        let mixed = AnnotationScript.parse("調べます\n>look x\n>shout", isWhole: true)
        expect.equal(mixed.parts.first?.words, ["調べます"], "words beside it")
        expect.equal(mixed.wish, .look("x"), "an unknown one after it")
        expect.equal(AnnotationScript.parse(">shout", isWhole: true), AnnotationScript(), "an unknown one alone")
    }

    // Value: protects=issue 319: a block stands right of its target on its middle, 12 pt away, when all is free;
    //   fails_when=another side comes first; seam=none
    report.test("U614", "with room on every side a block stands right beside its target") { expect in
        let place = AnnotationRule.place(sizes: [CGSize(width: 200, height: 42)], target: CGRect(x: 800, y: 500, width: 100, height: 30), area: area)
        expect.equal(place, AnnotationPlace(frame: CGRect(x: 912, y: 494, width: 200, height: 42), size: 0), "its place")
    }

    // Value: protects=the owner's complaint of the recording turned round: a block never lies over what it explains, over the
    //   HUD or outside the display, wherever the target is; fails_when=one of 2,000 layouts gives such a block;
    //   seam=layouts from a fixed seed; no_claim=that there is a place in every layout
    report.test("U615", "in 2,000 layouts no block touches its target, a surface of the HUD or the edge") { expect in
        var state: UInt64 = 319
        func random(_ range: ClosedRange<Double>) -> CGFloat {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            return CGFloat(range.lowerBound + Double(state >> 33) / Double(UInt32.max >> 1) * (range.upperBound - range.lowerBound))
        }
        var wrong = 0, placed = 0
        for _ in 0..<2000 {
            let target = CGRect(x: random(0...1700), y: random(60...1090), width: random(8...900), height: random(8...700)).intersection(area)
            let taken = (0..<4).map { _ in CGRect(x: random(0...1600), y: random(60...1000), width: random(60...600), height: random(30...500)) }
            let sizes = [CGSize(width: random(80...520), height: random(42...128)), CGSize(width: 240, height: 140)]
            guard let place = AnnotationRule.place(sizes: sizes, target: target, area: area, taken: taken) else { continue }
            placed += 1
            let kept = AnnotationRule.core(of: target).insetBy(dx: -5.9, dy: -5.9)
            if place.frame.intersects(kept) || taken.contains(where: { $0.intersects(place.frame) }) || !area.insetBy(dx: -0.01, dy: -0.01).contains(place.frame)
                || place.frame.size != sizes[place.size] { wrong += 1 }
        }
        expect.equal(wrong, 0, "blocks that touch something")
        expect.isTrue(placed > 1500, found: "\(placed)", expected: "a place in most of them")
    }

    // Value: protects=the two blocks of the recording that were wider than their strip and hid the name they explained;
    //   fails_when=the wide form is laid over the target or the narrow one is not tried; seam=none
    report.test("U616", "words too wide for the free strip take their narrower form") { expect in
        let dialog = CGRect(x: 628, y: 400, width: 800, height: 60)
        let taken = [CGRect(x: 0, y: 60, width: 340, height: 1050), CGRect(x: 340, y: 60, width: 1388, height: 330), CGRect(x: 340, y: 470, width: 1388, height: 640), CGRect(x: 1440, y: 390, width: 288, height: 80)]
        let place = AnnotationRule.place(sizes: [CGSize(width: 363, height: 71), CGSize(width: 260, height: 71)], target: dialog, area: area, taken: taken)
        expect.equal(place?.size, 1, "the narrower form")
        expect.equal(place.map { $0.frame.maxX <= dialog.minX - 6 && $0.frame.minX >= 340 }, true, "in the strip")
    }

    // Value: protects=free space is used before text is covered; fails_when=the nearest side wins though it hides a
    //   paragraph; seam=none
    report.test("U617", "a block goes where it covers no text, also when that is farther") { expect in
        let target = CGRect(x: 600, y: 500, width: 100, height: 30)
        let place = AnnotationRule.place(sizes: [CGSize(width: 200, height: 42)], target: target, area: area, texts: [CGRect(x: 700, y: 440, width: 500, height: 160)])
        expect.equal(place?.frame, CGRect(x: 500, y: 542, width: 200, height: 42), "under it, its right edge level with the target, clear of the text")
    }

    // Value: protects=the next words on the same subject stand where the eye is; fails_when=they jump to the usual side;
    //   seam=none
    report.test("U618", "a second block on the same target takes the corner of the first") { expect in
        let target = CGRect(x: 600, y: 500, width: 100, height: 30), first = CGRect(x: 600, y: 610, width: 200, height: 42)
        let place = AnnotationRule.place(sizes: [CGSize(width: 260, height: 71)], target: target, area: area, last: first)
        expect.equal(place?.frame.origin, first.origin, "its corner")
    }

    // Value: protects=an editor or a page as target: the words stand in it, beside the place the pointer shows;
    //   fails_when=no place is found for a target as large as the display; seam=none
    report.test("U619", "in a target as large as the display the block stands beside the pointer's place") { expect in
        let editor = CGRect(x: 0, y: 60, width: 1728, height: 1050)
        expect.equal(AnnotationRule.rest(on: editor), CGPoint(x: 24, y: 84), "where the pointer rests")
        expect.equal(AnnotationRule.rest(on: CGRect(x: 100, y: 100, width: 80, height: 24)), CGPoint(x: 140, y: 121), "on a button: its lower edge")
        let place = AnnotationRule.place(sizes: [CGSize(width: 200, height: 42)], target: editor, area: area)
        expect.equal(place?.frame.minX, 60, "12 pt right of it")
    }

    // Value: protects=words that stand away are tied to their target, words beside it are not; fails_when=the line runs
    //   through the block, into the target, or is a stub; seam=none
    report.test("U620", "a line ties a block to a target more than 24 pt away and ends 4 pt before it") { expect in
        let target = CGRect(x: 600, y: 500, width: 100, height: 30)
        let far = AnnotationRule.line(from: CGRect(x: 772, y: 494, width: 200, height: 42), to: target)
        expect.equal(far?.from, CGPoint(x: 772, y: 515), "from the block's side")
        expect.equal(far?.to, CGPoint(x: 704, y: 515), "to 4 pt before the target")
        expect.equal(AnnotationRule.line(from: CGRect(x: 712, y: 494, width: 200, height: 42), to: target) == nil, true, "none at 12 pt")
        let below = AnnotationRule.line(from: CGRect(x: 600, y: 602, width: 200, height: 42), to: target)
        expect.equal(below?.from.y, 602, "from the block's top")
        expect.equal(below?.to.y, 534, "to under the target")
    }

    // Value: protects=issue 378, a list with a row every 49 pt, three names one under the other: each name can be read under its
    //   pointer, and so can the words of each Annotation;
    //   fails_when=the second block lies over the third name, the first over a part of the second, or the line of the third goes
    //   through the words of the second (the places that the rule gave before: 337,69, 5,146 and 14,227);
    //   seam=the rows and the block sizes of the owner's picture, columns right of 790; no_claim=what the drawing makes of it (UID)
    report.test("U706", "three names one under the other keep their names free, and no line goes through words") { expect in
        // Arrange
        let targets = [CGRect(x: 236, y: 41, width: 433, height: 16), CGRect(x: 236, y: 90, width: 137, height: 16), CGRect(x: 236, y: 139, width: 115, height: 16)]
        let sizes = [CGSize(width: 332, height: 71), CGSize(width: 368, height: 71), CGSize(width: 337, height: 71)]
        var rows: [CGRect] = []
        for (row, width) in [433.0, 137, 115, 300, 300, 300, 300, 300].enumerated() {
            for (x, wide) in [(236.0, width), (790, 120), (960, 120), (1130, 120)] { rows.append(CGRect(x: x, y: 41 + Double(row) * 49, width: wide, height: 16)) }
        }
        let area = CGRect(x: 0, y: 0, width: 1600, height: 1000)
        /// The three blocks one after the other, each beside those before it.
        func places(_ crowded: Bool) -> [CGRect] {
            var blocks: [CGRect] = []
            for (index, target) in targets.enumerated() {
                let lines = zip(blocks, targets).compactMap { AnnotationRule.line(from: $0, to: $1) }
                let crowd = crowded ? AnnotationCrowd(targets: targets.filter { $0 != target }, blocks: blocks, lines: lines) : AnnotationCrowd()
                let texts = rows.filter { $0 != target }
                guard let place = AnnotationRule.place(sizes: [sizes[index]], target: target, area: area, takens: [blocks], texts: texts, crowd: crowd) else { continue }
                blocks.append(place.frame)
            }
            return blocks
        }
        /// What is wrong with three places, in words.
        func faults(_ blocks: [CGRect]) -> [String] {
            var found: [String] = []
            for (one, block) in blocks.enumerated() {
                for other in targets.indices where other != one {
                    if block.intersects(targets[other]) { found.append("block \(one + 1) covers name \(other + 1)") }
                    if let line = AnnotationRule.line(from: blocks[other], to: targets[other]), AnnotationRule.crosses(line, block) { found.append("line \(other + 1) goes through block \(one + 1)") }
                }
            }
            return found
        }
        // Act
        let before = places(false), now = places(true)
        // Assert
        expect.equal(before.map(\.origin), [CGPoint(x: 337, y: 69), CGPoint(x: 5, y: 146), CGPoint(x: 14, y: 227)], "without the others: the places of the picture")
        // The first one also touches the third name, by one point
        expect.equal(faults(before), ["block 1 covers name 2", "block 1 covers name 3", "block 2 covers name 3", "line 3 goes through block 2"], "what was wrong with them")
        expect.equal(now.map(\.origin), [CGPoint(x: 681, y: 13.5), CGPoint(x: 385, y: 90), CGPoint(x: 14, y: 167)], "with the others: beside the first and the second, under the third")
        expect.equal(faults(now), [], "with the others: \(now)")
    }

    // Value: protects=the same in any layout of three targets: a place over another name, on a line or with a line through words is
    //   taken only where none is free, and then there is still one;
    //   fails_when=the wrong place wins by its price, a narrower form that is free is not tried first, or no place at all comes back;
    //   seam=layouts from a fixed seed; no_claim=what is read well
    report.test("U707", "in 2,000 layouts of three targets a block leaves the others free where it can, and has a place where it cannot") { expect in
        var state: UInt64 = 378
        func random(_ range: ClosedRange<Double>) -> CGFloat {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            return CGFloat(range.lowerBound + Double(state >> 33) / Double(UInt32.max >> 1) * (range.upperBound - range.lowerBound))
        }
        var wrong = 0, crowded = 0, free = 0, none = 0
        for _ in 0..<2000 {
            // Close together, as the names of one list or toolbar are
            let targets = (0..<3).map { _ in CGRect(x: random(300...900), y: random(300...620), width: random(20...300), height: random(12...60)) }
            var blocks: [CGRect] = []
            for (index, target) in targets.enumerated() {
                let sizes = [CGSize(width: random(120...420), height: random(42...128)), CGSize(width: 180, height: 140)]
                let crowd = AnnotationCrowd(targets: targets.enumerated().filter { $0.offset != index }.map(\.element), blocks: blocks,
                                            lines: zip(blocks, targets).compactMap { AnnotationRule.line(from: $0, to: $1) })
                // Act
                let place = AnnotationRule.place(sizes: sizes, target: target, area: area, takens: [blocks], crowd: crowd)
                let plain = AnnotationRule.place(sizes: sizes, target: target, area: area, taken: blocks)
                let strict = AnnotationRule.place(sizes: sizes, target: target, area: area, taken: blocks, crowd: crowd)
                // Assert
                if (place == nil) != (plain == nil) { none += 1 }
                guard let place else { break }
                let line = AnnotationRule.line(from: place.frame, to: target)
                let disturbs = crowd.targets.contains { AnnotationRule.core(of: $0).intersects(place.frame) } || crowd.lines.contains { AnnotationRule.crosses($0, place.frame) }
                    || blocks.contains { block in line.map { AnnotationRule.crosses($0, block) } == true }
                if disturbs { crowded += 1; if strict != nil { wrong += 1 } } else { free += 1 }
                blocks.append(place.frame)
            }
        }
        expect.equal(wrong, 0, "blocks that disturb another Annotation though a free place was there")
        expect.equal(none, 0, "blocks without a place where there was one before")
        expect.isTrue(free > 5000 && crowded > 0, found: "\(free) free, \(crowded) not", expected: "most of them free, and some layouts without a free place")
    }

    // Value: protects=a line and words that only touch are no fault, and one that goes through from corner to corner is;
    //   fails_when=a level or upright line divides by nothing, or a line that ends before the words counts; seam=none
    report.test("U708", "a line goes through words only where a part of it lies inside them") { expect in
        let words = CGRect(x: 100, y: 100, width: 200, height: 50)
        func crosses(_ x1: CGFloat, _ y1: CGFloat, _ x2: CGFloat, _ y2: CGFloat) -> Bool { AnnotationRule.crosses((CGPoint(x: x1, y: y1), CGPoint(x: x2, y: y2)), words) }
        expect.equal([crosses(200, 50, 200, 200), crosses(50, 120, 400, 120), crosses(90, 90, 310, 160), crosses(150, 110, 160, 120)], [true, true, true, true], "upright, level, across, and inside")
        expect.equal([crosses(200, 50, 200, 95), crosses(50, 120, 95, 120), crosses(50, 100, 400, 100), crosses(90, 160, 110, 170), crosses(90, 60, 400, 95)], [false, false, false, false, false],
                     "ending before them, along their edge, and past them")
    }

    // Value: protects=words fit into a narrow strip and read as Japanese does; fails_when=a word is cut, a line begins with 。,
    //   a character is lost or a line is wider than asked for; seam=none
    report.test("U624", "words are broken into the width there is") { expect in
        expect.equal(AnnotationRule.wrapped(["この列で並べ替えます。"], at: 10), ["この列で並べ替えま", "す。"], "no line begins with 。")
        expect.equal(AnnotationRule.wrapped(["Split Editor Right で分けます"], at: 8), ["Split Editor ", "Right で分けます"], "a Latin word stays whole")
        expect.equal(AnnotationRule.wrapped(["短い", "二行目"], at: 28), ["短い", "二行目"], "what fits stays as written")
        for columns in AnnotationRule.columns {
            let text = "app/models/order.rb の total_with_discount は、割引を適用した合計を返します（税抜き）。"
            let rows = AnnotationRule.wrapped([text], at: columns)
            expect.equal(rows.joined(), text, "every character is kept at \(columns)")
            expect.isTrue(rows.allSatisfy { AnnotationRule.width(of: $0.trimmingCharacters(in: .whitespaces)[...]) <= columns + 1 }, found: "\(rows)", expected: "rows of \(columns) and a closing mark at most")
        }
    }

    // Value: protects=letters that are on screen never move while an answer arrives; fails_when=half a Latin word is drawn and
    //   jumps to the next line when it grows; seam=none
    report.test("U625", "a Latin word that is still arriving waits until it is whole") { expect in
        expect.equal(AnnotationRule.ready(["ここの Split Edi"], isWhole: false), ["ここの Split "], "held back")
        expect.equal(AnnotationRule.ready(["ここの Split Edi"], isWhole: true), ["ここの Split Edi"], "the text has ended")
        expect.equal(AnnotationRule.ready(["一行目", "Spl"], isWhole: false), ["一行目", "Spl"], "the first word of a line, which moves nowhere")
        expect.equal(AnnotationRule.ready(["保存しま"], isWhole: false), ["保存しま"], "Japanese comes letter by letter")
    }

    // Value: protects=the pace holds over a line break, an emoji and a composed が; fails_when=a break takes the time of a
    //   character or one letter counts as two; seam=none
    report.test("U626", "characters are counted as they are read") { expect in
        expect.equal(AnnotationRule.written(["あい", "うえお"], count: 3), [2, 1], "the break takes no time")
        expect.equal(AnnotationRule.written(["👨‍👩‍👧か\u{3099}"], count: 2), [2], "an emoji of five code points and a が of two are two characters")
        expect.equal(AnnotationRule.written(["あ"], count: 9), [1], "no more than there are")
    }

    // Value: protects=the agent can correct a name it got wrong without another look at the screen; fails_when=names that have
    //   nothing to do with it are offered; seam=none
    report.test("U623", "a name that is not there gets up to three names like it") { expect in
        let names: Set<String> = ["Split Editor Right", "Split Editor Down", "Close Editor", "Explorer", "main", "Run"]
        expect.equal(AnnotationRule.near("Split Editor", among: names), ["Split Editor Down", "Split Editor Right", "Close Editor"], "those with its words first")
        expect.equal(AnnotationRule.near("保存", among: names), [], "none like it")
    }

    // Value: protects=the eye can follow the pointer, and the words begin when the dot is there; fails_when=a way takes 40 ms
    //   as in the recording, or half a second; seam=none
    report.test("U621", "a way takes longer the farther it is, between 160 and 450 ms, and lands softly") { expect in
        expect.equal(AnnotationRule.travelTime(50), 0.16, "a short way")
        expect.equal((AnnotationRule.travelTime(300) * 1000).rounded(), 225, "300 pt")
        expect.equal(AnnotationRule.travelTime(5000), 0.45, "across the display")
        expect.equal(AnnotationRule.flightTime(5000), 0.3, "the dot is there first")
        expect.equal(AnnotationRule.flightTime(5000, isAwaited: true), 0.18, "to the first words of an answer")
        expect.equal([0, 1].map { AnnotationRule.ease($0) }, [0, 1], "it begins and ends at its ends")
        expect.isTrue(AnnotationRule.ease(0.3) > 0.7, found: "\(AnnotationRule.ease(0.3))", expected: "most of the way after a third of the time")
        expect.equal(AnnotationRule.smooth(0.5), 0.5, "the dot is half way at half time")
    }

    // Value: protects=41 characters were gone after 0.95 s in the recording: here the time follows the length;
    //   fails_when=long words are taken away as soon as short ones; seam=none
    report.test("U622", "the next words come once the ones before could be read") { expect in
        expect.equal(AnnotationRule.readingTime(String(repeating: "あ", count: 40)), 4.8, "40 characters")
        expect.equal(AnnotationRule.nextWords(after: "はい"), 1.0, "a word: 0.8 s and its two characters")
        expect.isTrue(AnnotationRule.nextWords(after: "") >= 0.8, found: "\(AnnotationRule.nextWords(after: ""))", expected: "no words at all: still a look")
    }
}
