// Annotations and the Guide pointer (W374 to W396, issue 319; W515 beside a Note): the real stage of the HUD, driven by a clock of the check and
// by things in apps that the check makes up. How it looks and what a real app does with it is read from a video in the VM.
import AppKit
@testable import StatusHUD

/// What the made-up apps answer. Read on the stage's queue, written on the main thread between two moments.
private final class MadeUpApps {
    private let lock = NSLock()
    private var things: [String: AnnotationLookResult] = [:]
    private var scrolled: [String] = []
    /// The part of the display in which a web page scrolls, for a thing on one.
    var page: CGRect?
    /// Texts and buttons around every thing.
    var around: [CGRect] = []
    /// A browser's scroll: where the thing will stand is known at once, and said only when this is signalled.
    var browserSays: DispatchSemaphore?
    /// False: where the scroll ends is not known before it is over.
    var isEndKnown = true
    private var isTurning = false
    /// Whether a scroll has begun that waits for the browser.
    var isScrolling: Bool { lock.withLock { isTurning } }
    var keys: UInt32 = 0, clicks: UInt32 = 0
    var front: pid_t = 1
    /// The HUD's own window that lies over every target, and the one under the user's pointer.
    var own: NSWindow?, clicked: NSWindow?

    func put(_ name: String, _ result: AnnotationLookResult) { lock.withLock { things[name] = result } }
    var scrolls: [String] { lock.withLock { scrolled } }

    var world: AnnotationWorld {
        var world = AnnotationWorld()
        world.find = { wanted, _, tell in
            for (index, one) in wanted.enumerated() {
                guard let result = self.lock.withLock({ self.things[one.name] }) else {
                    tell(index, .failure(one.name == "Go to Shipping" ? .init(miss: .asleep, near: []) : .init(miss: .notFound, near: ["Split Editor Right", "Split Editor Down"])))
                    continue
                }
                let frame = if case .at(let place) = result { place } else { CGRect(x: 300, y: 300, width: 80, height: 24) }
                tell(index, .success(ScreenTarget(window: 7, title: "Shop", pid: 77, element: nil, role: "AXButton", name: one.name, part: nil, frame: frame, page: self.page, around: self.around)))
            }
        }
        world.at = { _, _ in nil }
        world.look = { target in (self.lock.withLock { self.things[target.name] ?? .gone }, self.page) }
        world.own = { $0 == CGPoint(x: 40, y: 700) ? self.clicked : self.own }
        world.scroll = { target, _, planned in
            let place = CGRect(x: 300, y: 400, width: 80, height: 24)
            if let browserSays = self.browserSays {
                if self.isEndKnown { planned(place) }
                self.lock.withLock { self.isTurning = true }
                browserSays.wait()
                self.lock.withLock { self.isTurning = false }
            }
            return self.lock.withLock {
                self.scrolled.append(target.name)
                self.things[target.name] = .at(place)
                return place
            }
        }
        world.mouse = { CGPoint(x: 40, y: 700) }
        world.input = { (self.keys, self.clicks, self.front) }
        return world
    }
}

extension ActingCheck {
    private var stage: AnnotationStage { hud.annotations }
    private var blocks: [AnnotationView] { views(AnnotationView.self, in: stage.panel.contentView).filter { !$0.isHidden } }
    private var arrow: GuidePointerView? { views(GuidePointerView.self, in: stage.panel.contentView).last { !$0.isHidden } }

    /// A request as `dw annotate` writes it: under another name first.
    private func annotate(_ id: String, _ text: String, demonstration: String? = nil) {
        var request: [String: Any] = ["v": 1, "id": id, "text": text]
        request["demonstration"] = demonstration
        try? FileManager.default.createDirectory(atPath: annotateDir, withIntermediateDirectories: true)
        try? JSONSerialization.data(withJSONObject: request).write(to: URL(fileURLWithPath: "\(annotateDir)/1-\(id).json"), options: .atomic)
        hud.updateAnnotations()
    }

    private func receipt(_ id: String) -> [String: Any] {
        let data = FileManager.default.contents(atPath: "\(annotateShownDir)/\(id).json") ?? Data()
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    func phaseAnnotation() {
        Session.stop(false)
        Session.endAct()
        Session.busy(false)
        clearNotes()
        try? FileManager.default.removeItem(atPath: dialogPath)
        hud.refresh()
        var now = 1000.0
        let real = stage.world
        annotationClock = { now }
        let apps = MadeUpApps()
        stage.world = apps.world
        defer {
            stage.clear(also: true)
            now += 5
            stage.step(now)
            stage.world = real
            annotationClock = { ProcessInfo.processInfo.systemUptime }
            clearNotes()
            hud.refresh()
        }

        /// Let the clock run in frames of a sixtieth, with a look at every one of them.
        func pass(_ seconds: Double, _ each: () -> Void = {}) {
            for _ in 0..<Int((seconds * 60).rounded()) {
                now += 1.0 / 60
                stage.step(now)
                spin(0.001)
                each()
            }
        }
        /// Take everything away and wait until it is gone.
        func empty() {
            stage.clear(also: true)
            pass(1)
        }
        let button = CGRect(x: 300, y: 400, width: 84, height: 26)

        // Value: protects=issue 356: an Annotation and the Guide pointer have their names, though their window lies over the whole
        //   display and hears no pointer; fails_when=the window is asked for as one, or the room around the arrow counts;
        //   seam=the request file as dw writes it, the check's clock and the label's pointer; no_claim=a real pointer (P29)
        report.test("W519", "the UI term label names an Annotation and the Guide pointer") { expect in
            guard let screen = NSScreen.main else { return expect.isTrue(false, found: "no display", expected: "one") }
            var words: String?, arrow: String?, beside: String?
            self.withUITerms {
                self.annotate("term", "@300,400,84,26\nこの列で並べ替えます")
                pass(1)
                let block = self.blocks.first?.block ?? .zero, tip = self.arrow?.point ?? .zero
                func seen(_ x: CGFloat, _ y: CGFloat) -> String? { self.rest(at: NSPoint(x: x, y: screen.frame.maxY - y))?.words }
                words = seen(block.midX, block.midY)
                arrow = seen(tip.x + 5, tip.y + 6)
                beside = seen(tip.x - 12, tip.y - 12)
            }
            empty()
            expect.equal(words, "Annotation", "on the words")
            expect.equal(arrow, "Guide pointer", "on the arrow")
            expect.isTrue(beside != "Guide pointer" && beside != "Annotation", found: beside ?? "nothing", expected: "no name of the two in the room around the arrow")
        }

        // Value: protects=issue 319: a few words stand beside a rectangle with the pointer on it, outside a Demonstration, and
        //   dw hears of it; fails_when=nothing is drawn, the target is covered, the app in front loses the keyboard, or
        //   dw annotate waits for ever; seam=the request file as dw writes it, the check's clock;
        //   no_claim=dw's own side (annotate.spec.ts)
        report.test("W374", "an Annotation stands beside its target with the Guide pointer on it, and takes no focus") { expect in
            let front = NSWorkspace.shared.frontmostApplication?.processIdentifier, key = NSApp.keyWindow
            // Act
            self.annotate("one", "@300,400,84,26\nこの列で並べ替えます")
            pass(1)
            let block = self.blocks.first?.block ?? .zero, words = self.blocks.first?.written
            let point = self.arrow?.point ?? .zero
            let early = self.receipt("one")["state"] as? String
            pass(3)
            // Assert
            expect.equal(words ?? "none", "この列で並べ替えます", "the words")
            expect.isTrue(!block.isEmpty && !block.intersects(button.insetBy(dx: -6, dy: -6)), found: "\(block)", expected: "beside \(button)")
            expect.isTrue(abs(point.x - 342) < 1 && abs(point.y - 423) < 1, found: "\(point)", expected: "342, 423: the middle of its lower edge")
            expect.equal(early ?? "none", "writing", "the receipt while it is read")
            expect.equal(self.receipt("one")["state"] as? String ?? "none", "done", "the receipt after its reading time")
            expect.equal(self.blocks.count, 1, "it stays after that")
            expect.isTrue(self.stage.panel.isVisible && self.stage.panel.isOnActiveSpace && self.stage.panel.alphaValue == 1, found: "no panel", expected: "the stage's panel on the screen")
            expect.equal(NSWorkspace.shared.frontmostApplication?.processIdentifier, front, "the app in front")
            expect.isTrue(NSApp.keyWindow === key && !self.stage.panel.isKeyWindow, found: "a new key window", expected: "the one before")
            empty()
        }

        // Value: protects=the eye stays where it is when more is said about one thing; fails_when=the second text stands on another
        //   side, or lies over the first; seam=the check's clock
        report.test("W396", "a second text about the same thing takes the place of the first") { expect in
            self.annotate("same", "@300,400,84,26\n一つ目の説明です\n@300,400,84,26\n二つ目の説明です")
            // Act
            pass(1)
            let first = self.blocks.first?.block.origin ?? .zero
            pass(3)
            // Assert
            expect.equal(self.blocks.map(\.written), ["二つ目の説明です"], "what is out")
            expect.isTrue(abs((self.blocks.first?.block.minX ?? 0) - first.x) < 1 && abs((self.blocks.first?.block.minY ?? 0) - first.y) < 1,
                          found: "\(self.blocks.first?.block.origin ?? .zero)", expected: "the corner of the first, \(first)")
            empty()
        }

        // Value: protects=words beside a thing leave what stands around it to be read; fails_when=the block lies over the next
        //   button though there is free room a little farther; seam=made-up places; no_claim=what accessibility lists in a real
        //   app (the VM's film)
        report.test("W387", "words beside a button leave the button next to it free") { expect in
            apps.put("New", .at(button))
            let next = CGRect(x: 392, y: 400, width: 120, height: 26), field = CGRect(x: 520, y: 400, width: 160, height: 26)
            apps.around = [next, field]
            defer { apps.around = [] }
            // Act
            self.annotate("free", "@\"New\"\n注文を1件足すボタンです")
            pass(1)
            let block = self.blocks.first?.block ?? .zero
            // Assert
            expect.isTrue(!block.isEmpty && !block.intersects(next) && !block.intersects(field), found: "\(block)", expected: "beside neither \(next) nor \(field)")
            empty()
        }

        // Value: protects=the words come as if someone wrote them: 73 characters a second, also over a line break;
        //   fails_when=the pace follows the frames, a break costs time, or a letter stands outside its block;
        //   seam=the check's clock in steps of a sixtieth; no_claim=the display's own frames (the VM's video)
        report.test("W375", "the words come at 73 characters a second and stay inside their block") { expect in
            self.annotate("pace", "@300,400,84,26\nこの列の見出しを押すと、\n金額の小さい順に並びます。もう一度押すと、逆になります")
            // Act
            var began: Double?, worst = 0.0, outside = 0, sizes: [CGFloat] = []
            pass(1.6) {
                guard let view = self.blocks.first, !view.written.isEmpty else { return }
                let count = view.written.count
                if began == nil { began = now }
                if let began, count < 39 { worst = max(worst, abs(Double(count - 1) - ((now - began) * 73).rounded(.down))) }
                let needed = AnnotationLook().size(of: [String(view.written.prefix(12)), String(view.written.dropFirst(12))])
                if view.block.width + 0.5 < needed.width - AnnotationLook.edgeBehind || view.block.height + 0.5 < needed.height - (view.written.count > 12 ? 0 : AnnotationLook.pitch) || view.block.height > 72 { outside += 1 }
                sizes.append(view.block.width)
            }
            // Assert
            expect.isTrue(worst <= 2, found: "\(worst) characters off", expected: "2 at most in every frame")
            expect.equal(outside, 0, "frames with a letter outside the block")
            expect.equal(self.blocks.first?.written.count ?? 0, 39, "characters at the end")
            empty()
        }

        // Value: protects=something is drawn when nobody but the display asks for it; fails_when=the stage waits for a step the check
        //   gives it, or stops before the last character; seam=the display's own refresh and the real clock;
        //   no_claim=how smooth it is (the VM's film)
        report.test("W390", "the display's refresh writes an Annotation out by itself, and rests when it is done") { expect in
            annotationClock = { ProcessInfo.processInfo.systemUptime }
            defer { annotationClock = { now } }
            // Act
            self.annotate("alone", "@300,400,84,26\nこの列で並べ替えます")
            var places: Set<Int> = []
            reach(within: 5) {
                places.insert(self.blocks.first?.written.count ?? 0)
                return self.blocks.first?.written == "この列で並べ替えます"
            }
            // Assert
            expect.equal(self.blocks.first?.written ?? "none", "この列で並べ替えます", "the words")
            expect.isTrue(places.count > 2, found: "\(places.sorted())", expected: "character by character")
            self.stage.clear(also: true)
            expect.equal(reach(within: 3) { !self.stage.panel.isVisible }, true, "the panel is gone after the wipe")
        }

        // Value: protects=several places in one call are shown one after the other, each long enough to read;
        //   fails_when=the next one comes before the words were read, two are written at once, or the screen fills up;
        //   seam=the check's clock; no_claim=whether the reading time suits the reader
        report.test("W376", "Annotations come in order, each after the reading time of the one before, and the fourth wipes the first") { expect in
            self.annotate("four", "@300,150,84,26\n一つ目の場所です\n@300,300,84,26\n二つ目の場所です\n@300,450,84,26\n三つ目の場所です\n@300,600,84,26\n四つ目の場所です")
            // Act
            var firsts: [Double] = [], most = 0
            pass(9) {
                let begun = self.blocks.filter { !$0.written.isEmpty }.compactMap { $0.written.first }
                for letter in begun where !["一", "二", "三", "四"].prefix(firsts.count).contains(String(letter)) { firsts.append(now) }
                most = max(most, self.blocks.count)
            }
            let left = self.blocks.map { String($0.written.prefix(1)) }.joined()
            // Assert: 8 characters are read in 0.8 s + 8 / 10
            let gaps = zip(firsts.dropFirst(), firsts).map(-)
            expect.equal(firsts.count, 4, "Annotations that began")
            expect.isTrue(gaps.allSatisfy { $0 >= 1.58 && $0 < 1.75 }, found: "\(gaps)", expected: "1.6 s from first character to first character")
            expect.equal(left, "二三四", "those that are left")
            expect.isTrue(most <= 4, found: "\(most) at once", expected: "3, and one that is being wiped")
            expect.equal(self.receipt("four")["written"] as? Int ?? 0, 4, "written, as the receipt says")
            empty()
        }

        // Value: protects=issue 378: on a list each name that one call explains can be read when its turn comes, with the pointer on it,
        //   and no line runs through the words of another;
        //   fails_when=only the next name is looked up ahead, so that the second block lies over the third name and its pointer rests
        //   on words, or a block goes where its line crosses another one;
        //   why_new=U706 hands the rule all three names, and knows nothing of when the stage has found them;
        //   seam=made-up places of the owner's picture, 49 pt a row, the last two found late; no_claim=how a real list names its rows
        //   (the VM's film)
        report.test("W528", "three names one under the other in a list keep their names free and their words apart") { expect in
            let area = self.stage.area, surfaces = self.stage.surfaces, find = self.stage.world.find
            defer { self.stage.area = area; self.stage.surfaces = surfaces; self.stage.world.find = find; apps.around = [] }
            self.stage.area = { CGRect(x: 0, y: 40, width: 1600, height: 900) }
            self.stage.surfaces = { [] }
            func row(_ number: Int, _ x: Double, _ width: Double) -> CGRect { CGRect(x: x, y: 141 + Double(number) * 49, width: width, height: 16) }
            let names: [(name: String, place: CGRect)] = [("Orders of the week", row(0, 236, 433)), ("Refunds", row(1, 236, 137)), ("Exports", row(2, 236, 115))]
            for one in names { apps.put(one.name, .at(one.place)) }
            for number in 0..<8 {
                for x in [790.0, 960, 1130] { apps.around.append(row(number, x, 120)) }
                if number > 2 { apps.around.append(row(number, 236, 300)) }
            }
            self.stage.world.find = { wanted, window, tell in
                // As long as a search of a real window takes
                if wanted.first?.name != "Orders of the week" { usleep(60_000) }
                find(wanted, window, tell)
            }
            // Act
            var script = ""
            for one in names { script += "@\"\(one.name)\"\nここに \(one.name) がまとまっています\n開くと一件ずつ見られます\n" }
            self.annotate("list", script)
            var covered: Set<String> = [], crossed: Set<String> = [], most = 0
            pass(18) {
                spin(0.002)
                let out = self.blocks.filter { !$0.written.isEmpty && !$0.isLeaving }
                most = max(most, out.count)
                for (index, one) in out.enumerated() {
                    for name in names where one.block.intersects(name.place) { covered.insert("block \(index + 1) covers \(name.name)") }
                    guard let end = one.lineEnd else { continue }
                    let from = CGPoint(x: end.x, y: end.y < one.block.minY ? one.block.minY : one.block.maxY)
                    for other in out where other !== one && AnnotationRule.crosses((from, end), other.block) { crossed.insert("line \(index + 1)") }
                }
            }
            let tip = self.arrow?.point ?? .zero
            // Assert
            expect.equal(most, 3, "Annotations out at the same time")
            expect.equal(covered.sorted(), [], "names under words")
            expect.equal(crossed.sorted(), [], "lines through words")
            expect.isTrue(names[2].place.contains(tip) && !self.blocks.contains { $0.block.contains(tip) }, found: "\(tip)", expected: "the pointer on the third name, in no words")
            expect.equal(self.receipt("list")["written"] as? Int ?? 0, 3, "written, as the receipt says")
            empty()
        }

        // Value: protects=issue 394: a call with many names begins as soon as one with two: the names after the first are looked for in
        //   one search, and the first words wait for no other one;
        //   fails_when=each name reads the whole window again (0.5 s for eight names on a page of 900 elements), or the first words
        //   begin before the others are found and may stand on them;
        //   why_new=W528 has its names whatever the number of searches; seam=made-up places, and a search that is held;
        //   no_claim=what a search finds in a real window, and how long it takes
        report.test("W532", "the names after the first one are looked for in one search, which the first words wait for") { expect in
            let find = self.stage.world.find, lock = NSLock(), search = DispatchSemaphore(value: 0)
            defer { self.stage.world.find = find }
            // Arrange
            let names = (1...8).map { "Row \($0)" }
            for (index, name) in names.enumerated() { apps.put(name, .at(CGRect(x: 300, y: 200 + Double(index) * 30, width: 80, height: 16))) }
            var searches: [[String]] = []
            self.stage.world.find = { wanted, window, tell in
                lock.withLock { searches.append(wanted.map(\.name)) }
                if wanted.first?.name != "Row 1" { search.wait() }
                find(wanted, window, tell)
            }
            // Act
            self.annotate("many", names.map { "@\"\($0)\"\n\($0) の説明です" }.joined(separator: "\n"))
            pass(0.4)
            // Read now: once its turn comes, each name is looked for again by itself
            let before = self.blocks.map(\.written), asked = lock.withLock { searches.sorted { $0.count < $1.count } }
            for _ in names { search.signal() }
            reach(within: 4) { pass(0.02); return self.blocks.first?.written.isEmpty == false }
            let after = self.blocks.first?.written ?? ""
            // Assert
            expect.equal(asked, [["Row 1"], Array(names.dropFirst())], "the searches")
            expect.equal(before.filter { !$0.isEmpty }, [], "the words while the others are looked for")
            expect.isTrue(!after.isEmpty && "Row 1 の説明です".hasPrefix(after), found: "[\(after)]", expected: "the first words once they are found")
            empty()
        }

        // Value: protects=issues 378 and 394: the first words keep off a name that was found, also when another one is not on the screen;
        //   fails_when=the names of one search are told together at its end: one that is not there is looked for in five windows, the
        //   first words wait 0.6 s at most, and then they stand on the name that was found long before;
        //   why_new=in W528 and W532 every name is there; seam=made-up places, and a search that is held once it told what it found;
        //   no_claim=how long the other windows take
        report.test("W533", "a name that is not on the screen does not put the first words over one that is") { expect in
            let area = self.stage.area, surfaces = self.stage.surfaces, find = self.stage.world.find, search = DispatchSemaphore(value: 0)
            defer { self.stage.area = area; self.stage.surfaces = surfaces; self.stage.world.find = find; apps.around = [] }
            // Arrange: the place under the first name is the one its words take by themselves
            self.stage.area = { CGRect(x: 0, y: 40, width: 1600, height: 900) }
            self.stage.surfaces = { [] }
            let first = CGRect(x: 236, y: 141, width: 433, height: 16)
            func words(over second: CGRect?) -> CGRect {
                apps.put("Orders of the week", .at(first))
                if let second { apps.put("Refunds", .at(second)) }
                self.stage.world.find = { wanted, window, tell in
                    guard wanted.count > 1 else { find(wanted, window, tell); return }
                    find([wanted[0]], window) { tell(0, $1) }
                    search.wait()
                    tell(1, .failure(.init(miss: .notFound, near: [])))
                }
                self.annotate("one-missing", "@\"Orders of the week\"\nここに今週の注文がまとまっています\n" + (second == nil ? "" : "@\"Refunds\"\n返金です\n@\"Not there\"\nありません\n"))
                // The first words wait 0.6 s at most
                pass(1.2)
                let block = self.blocks.first?.block ?? .zero
                if second != nil { search.signal() }
                empty()
                return block
            }
            // Act
            let alone = words(over: nil), name = CGRect(x: alone.midX - 40, y: alone.midY - 8, width: 80, height: 16)
            let beside = words(over: name)
            // Assert
            expect.isTrue(!alone.isEmpty && !beside.isEmpty && !beside.intersects(name), found: "\(beside), and \(alone) without the second name", expected: "words clear of the name at \(name)")
        }

        // Value: protects=issue 319: words never stay over something they say nothing about (Skydive's did, 47 s over seven
        //   pages); fails_when=the block stays where the target was, or stays after the target left;
        //   seam=made-up places; no_claim=how soon a real app gives a new place (the VM's video)
        report.test("W377", "an Annotation goes along with its target and leaves with it") { expect in
            apps.put("Save", .at(button))
            self.annotate("move", "@\"Save\"\n保存はここです")
            pass(1)
            let before = self.blocks.first?.block ?? .zero, tip = self.arrow?.point ?? .zero
            // Act: it scrolls by 120 pt
            apps.put("Save", .at(button.offsetBy(dx: 0, dy: -120)))
            pass(0.25)
            let after = self.blocks.first?.block ?? .zero, tipAfter = self.arrow?.point ?? .zero
            // Act: it scrolls out of its area
            apps.put("Save", .outOfView)
            pass(0.3)
            // Assert
            expect.isTrue(abs(after.minY - before.minY + 120) < 1 && abs(after.minX - before.minX) < 1, found: "\(before) to \(after)", expected: "120 pt up")
            expect.isTrue(abs(tipAfter.y - tip.y + 120) < 1, found: "\(tip) to \(tipAfter)", expected: "the pointer too")
            expect.equal(self.blocks.count, 0, "Annotations 0.3 s after the target left")
            expect.isTrue(self.arrow == nil, found: "an arrow", expected: "none")
            empty()
        }

        // Value: protects=words on a web page go along while the user scrolls, though the browser gives new places only every
        //   half second; fails_when=they hang behind, go twice as far once the browser speaks, or drift away at the page's end;
        //   seam=AnnotationStage.scrolled with made-up turns of the wheel; no_claim=Chrome itself (the VM's video)
        report.test("W386", "on a web page an Annotation goes along with the wheel before the browser says where its target is") { expect in
            apps.page = CGRect(x: 100, y: 100, width: 800, height: 600)
            defer { apps.page = nil }
            apps.put("Total", .at(button))
            self.annotate("web", "@\"Total\"\n合計はここです")
            pass(1)
            func y() -> CGFloat { (self.blocks.first?.block.minY ?? -1).rounded() }
            let start = y()
            // Act: 60 pt in 0.2 s, of which the browser says nothing
            var last = start, back = 0
            for _ in 0..<12 {
                self.stage.scrolled(by: CGPoint(x: 0, y: -5), at: CGPoint(x: 400, y: 300))
                pass(1.0 / 60)
                if y() > last { back += 1 }
                last = y()
            }
            let during = y()
            // Act: 0.3 s after the last turn the browser says it
            pass(0.3)
            apps.put("Total", .at(button.offsetBy(dx: 0, dy: -60)))
            pass(1)
            let after = y()
            // Act: the wheel turns at the page's end, and nothing moves
            self.stage.scrolled(by: CGPoint(x: 0, y: -80), at: CGPoint(x: 400, y: 300))
            pass(1)
            let end = y()
            self.stage.scrolled(by: CGPoint(x: 0, y: -30), at: CGPoint(x: 950, y: 300))
            pass(0.1)
            // Assert
            expect.equal([during, after, end].map { $0 - start }, [-60, -60, -60], "its way: while the wheel turns, when the browser speaks, at the page's end")
            expect.equal(back, 0, "frames in which it went the wrong way")
            expect.equal(y() - start, -60, "its way after a turn of the wheel beside the page")
            empty()
        }

        // Value: protects=the explanation goes on when the user scrolls the thing it speaks of away, and the agent hears what was
        //   not read; fails_when=the script stands still for ever while an earlier Annotation is out (it did), or dw is told
        //   that all was shown; seam=made-up places
        report.test("W391", "a target that leaves while its words are written makes room for the next, and is said to be missing") { expect in
            apps.put("Row", .at(button.offsetBy(dx: 0, dy: 120)))
            self.annotate("leaves", "@300,150,84,26\n一つ目の場所です\n@\"Row\"\nこの行は、途中で画面の外へ行きます\n@300,600,84,26\n三つ目の場所です")
            var hasBegun = false
            for _ in 0..<300 where !hasBegun { pass(1.0 / 60); hasBegun = self.blocks.contains { $0.written.hasPrefix("この行は") } }
            // Act
            apps.put("Row", .outOfView)
            pass(5)
            // Assert
            expect.isTrue(hasBegun, found: "nothing", expected: "the second one to begin")
            expect.equal(self.blocks.map(\.written), ["一つ目の場所です", "三つ目の場所です"], "what is out at the end")
            let receipt = self.receipt("leaves"), missing = (receipt["missing"] as? [[String: Any]] ?? []).map { "\($0["line"] ?? "") \($0["why"] ?? "")" }
            expect.equal(receipt["state"] as? String ?? "none", "done", "the receipt")
            expect.equal(missing, ["@\"Row\" gone"], "what is missing")
            expect.equal(receipt["written"] as? Int ?? -1, 2, "written")
            // Act: covered from the first moment on, so nobody saw it
            apps.put("Save", .at(button))
            self.annotate("unseen", "@\"Save\"\n保存はここです")
            pass(0.1)
            apps.put("Save", .covered)
            pass(3)
            expect.equal((self.receipt("unseen")["missing"] as? [[String: Any]])?.first?["why"] as? String ?? "none", "covered", "why words nobody saw are missing")
            empty()
        }

        // Value: protects=the pointer never points at the Mirror or a Dialog while the words speak of an app behind it;
        //   fails_when=what lies under the HUD's own window counts as in view; seam=a made-up window over the target
        report.test("W392", "a target under a window of the HUD hides its Annotation, or is said to be covered") { expect in
            apps.put("Save", .at(button))
            self.annotate("under", "@\"Save\"\n保存はここです")
            pass(1)
            // Act
            apps.own = self.hud.mirror
            pass(0.2)
            let hidden = self.blocks.count
            apps.own = nil
            pass(0.2)
            let back = self.blocks.count
            empty()
            apps.own = self.hud.mirror
            self.annotate("never", "@\"Save\"\n保存はここです")
            pass(1)
            apps.own = nil
            // Assert
            expect.equal([hidden, back], [0, 1], "Annotations under the Mirror and after it")
            expect.equal((self.receipt("never")["missing"] as? [[String: Any]])?.first?["why"] as? String ?? "none", "covered", "why it was not shown")
            empty()
        }

        // Value: protects=words on a web page stay when the browser's window is moved; fails_when=the page is taken to be where
        //   it was, so that the target counts as scrolled out; seam=made-up places
        report.test("W393", "an Annotation on a web page goes along when the browser's window moves") { expect in
            apps.page = CGRect(x: 100, y: 100, width: 800, height: 420)
            defer { apps.page = nil }
            apps.put("Total", .at(button.offsetBy(dx: 0, dy: 80)))
            self.annotate("window", "@\"Total\"\n合計はここです")
            pass(1)
            // Act
            apps.page = CGRect(x: 100, y: 240, width: 800, height: 420)
            apps.put("Total", .at(button.offsetBy(dx: 0, dy: 220)))
            pass(0.5)
            // Assert
            expect.isTrue(abs((self.arrow?.point.y ?? 0) - 643) < 1, found: "\(String(describing: self.arrow?.point))", expected: "643: 140 pt further down")
            expect.equal(self.blocks.count, 1, "Annotations after the move")
            empty()
        }

        // Value: protects=another window or Space hides the words with what they are about, and they come back with it;
        //   fails_when=they float over another app, or wait for ever; seam=made-up places; no_claim=a real change of Space
        report.test("W378", "a covered target hides its Annotation, which is back when the target is, for a minute") { expect in
            apps.put("Save", .at(button))
            self.annotate("hide", "@\"Save\"\n保存はここです")
            pass(1)
            // Act
            apps.put("Save", .covered)
            pass(0.2)
            let hidden = self.blocks.count, arrow = self.arrow == nil
            now += 50
            apps.put("Save", .at(button.offsetBy(dx: 30, dy: 0)))
            pass(0.2)
            let back = self.blocks.first?.block ?? .zero, tip = self.arrow?.point ?? .zero
            // Act: covered again, and back at the right edge, where its words would not fit on the same side
            apps.put("Save", .covered)
            pass(0.2)
            let area = self.stage.area(), edge = CGRect(x: area.maxX - 90, y: 400, width: 84, height: 26)
            apps.put("Save", .at(edge))
            pass(0.6)
            let atEdge = self.blocks.first?.block ?? .zero
            apps.put("Save", .covered)
            pass(0.2)
            now += 61
            pass(0.2)
            apps.put("Save", .at(button))
            pass(0.2)
            // Assert
            expect.equal(hidden, 0, "Annotations over the other window")
            expect.isTrue(arrow, found: "an arrow", expected: "none")
            expect.isTrue(!back.isEmpty && abs(tip.x - 372) < 1, found: "\(back), \(tip)", expected: "back, 30 pt to the right")
            expect.isTrue(!atEdge.isEmpty && area.contains(atEdge) && !atEdge.intersects(edge), found: "\(atEdge)", expected: "whole on the display, beside \(edge)")
            expect.equal(self.blocks.count, 0, "Annotations when the target comes back after more than a minute")
            empty()
        }

        // Value: protects=Stop, hiding the HUD and a request to clear, which dw step and dw act send too (annotate.spec.ts), leave nothing over the user's screen, and dw never waits for
        //   words that do not come; fails_when=an Annotation stays, or its receipt says nothing; seam=the files of Stop
        report.test("W379", "Stop, hiding the HUD, a newer script and a cleared one end an Annotation, each with its reason") { expect in
            func ended(_ id: String, _ act: () -> Void) -> String {
                self.annotate(id, "@300,400,84,26\n一つ目\n@300,500,84,26\n二つ目")
                pass(0.6)
                act()
                self.hud.updateAnnotations()
                pass(0.6)
                let receipt = self.receipt(id)
                return "\(receipt["state"] ?? "none") \(receipt["why"] ?? "none") \(self.blocks.count)"
            }
            // Act and assert
            expect.equal(ended("stop") { Session.stop(true); self.hud.refresh() }, "ended stop 0", "Stop")
            Session.stop(false)
            self.hud.refresh()
            expect.equal(ended("hidden") { self.hud.toggleHidden() }, "ended hidden 0", "hiding the HUD")
            self.hud.toggleHidden()
            expect.equal(ended("newer") { self.annotate("after", "@300,600,84,26\n次") }, "ended replaced 1", "a newer script, whose own one is out")
            expect.equal(ended("gone") { self.annotate("clear", "") }, "ended cancelled 0", "dw annotate --clear")
            expect.equal(self.receipt("clear")["state"] as? String ?? "none", "done", "the receipt of --clear")
            expect.equal(ended("cancel") { try? "".write(toFile: "\(annotateDir)/cancel.cancel", atomically: true, encoding: .utf8) }, "ended cancelled 1", "a message came: what is written stays")
            empty()
        }

        // Value: protects=a wrong name costs one line, not the rest, and no app is scrolled outside a demonstration;
        //   fails_when=the script stops at it, the receipt hides it or says "not found" of a page that says nothing yet (issue
        //   342), or the HUD scrolls an app on its own;
        //   seam=made-up places, the demonstration's file; no_claim=wheel events in a real app (the VM's run)
        report.test("W380", "a target that is not there is named with names like it, one on a page that says nothing yet as that, and one out of view is scrolled only in a demonstration") { expect in
            apps.put("Total", .outOfView)
            // Act
            self.annotate("miss", "@\"Split Editor\"\n分割はここ\n@\"Total\"\n合計はここ\n@\"Go to Shipping\"\n次へ進みます\n@300,400,84,26\nこれは出ます")
            pass(3)
            let shown = self.blocks.map(\.written), receipt = self.receipt("miss")
            let missing = (receipt["missing"] as? [[String: Any]] ?? []).map { "\($0["line"] ?? "") \($0["why"] ?? "") \($0["near"] ?? "")" }
            let scrollsWithout = apps.scrolls
            empty()
            Session.busy(true, turnId: "scroll")
            Session.act(turnId: "scroll")
            self.hud.refresh()
            let current = try? String(contentsOfFile: demonstrationPath, encoding: .utf8)
            self.annotate("other", "@\"Total\"\n合計はここ", demonstration: "another one")
            pass(2)
            let scrollsOther = apps.scrolls
            empty()
            self.annotate("with", "@\"Total\"\n合計はここ", demonstration: current ?? "?")
            pass(2)
            // Assert
            expect.equal(shown, ["これは出ます"], "what is shown")
            expect.equal(missing, ["@\"Split Editor\" notFound (\n    \"Split Editor Right\",\n    \"Split Editor Down\"\n)", "@\"Total\" outOfView (\n)", "@\"Go to Shipping\" asleep (\n)"], "what is missing")
            expect.equal(receipt["state"] as? String ?? "none", "done", "the receipt")
            expect.equal(scrollsWithout + scrollsOther, [], "scrolls outside this demonstration")
            expect.equal(apps.scrolls, ["Total"], "scrolls with it")
            expect.equal(self.blocks.map(\.written), ["合計はここ"], "after the scroll")
            Session.endAct()
            Session.busy(false)
            self.hud.refresh()
            empty()
        }

        // Value: protects=issue 322: with a scroll the next words follow within 0.4 s, though a browser says the new place half a
        //   second later; fails_when=the pointer waits for the browser, or the words leave because it still says the old place;
        //   seam=a made-up scroll that ends when the check says so; no_claim=Chrome itself (the VM's film)
        report.test("W389", "the pointer sets off with the scroll and does not wait for the browser") { expect in
            apps.put("Total", .outOfView)
            let browser = DispatchSemaphore(value: 0)
            apps.browserSays = browser
            defer { apps.browserSays = nil }
            Session.busy(true, turnId: "scroll")
            Session.act(turnId: "scroll")
            self.hud.refresh()
            // Act
            self.annotate("soon", "@300,150,84,26\n一つ目の場所です\n@\"Total\"\n合計はここ", demonstration: try? String(contentsOfFile: demonstrationPath, encoding: .utf8))
            var first: Double?, second: Double?
            pass(2.4) {
                if first == nil, self.blocks.first?.written.isEmpty == false { first = now }
                if second == nil, self.blocks.contains(where: { $0.written.hasPrefix("合") }) { second = now }
            }
            // 8 characters are read in 0.8 s + 8 / 10
            let wait = (second ?? 99) - (first ?? 0) - 1.6
            let during = self.blocks.map(\.written)
            browser.signal()
            pass(1)
            // Assert
            expect.isTrue(wait <= 0.4, found: "\(wait) s", expected: "0.4 s at most from the end of the reading time to the first character")
            expect.equal(during, ["一つ目の場所です", "合計はここ"], "while the browser still says the old place")
            expect.equal(self.blocks.map(\.written), ["一つ目の場所です", "合計はここ"], "once it says the new one")
            Session.endAct()
            Session.busy(false)
            self.hud.refresh()
            empty()
        }

        // Value: protects=the pointer lands on what the HUD has scrolled to; fails_when=the HUD's own turns of the wheel count as the user's
        //   and carry the words and the pointer past it by the whole way; or what stood on the page before stays behind
        //   seam=made-up turns of the wheel; no_claim=that macOS hands the mark on (L2 of --phase places, in a real Chrome)
        report.test("W469", "the HUD's own scroll takes along what stood on the page, and not what sets off to its end") { expect in
            apps.page = CGRect(x: 100, y: 100, width: 800, height: 700)
            apps.put("Save", .at(button))
            apps.put("Total", .outOfView)
            let browser = DispatchSemaphore(value: 0)
            apps.browserSays = browser
            defer { (apps.page, apps.browserSays) = (nil, nil) }
            self.stage.answer(id: "own", text: "@\"Save\"\n保存はここです\n@\"Total\"\n合計はここ", isWhole: true)
            var hasBegun = false
            for _ in 0..<400 where !hasBegun { pass(1.0 / 60); hasBegun = self.blocks.contains { $0.written.hasPrefix("合") } }
            pass(0.1)
            let before = self.blocks.map(\.block.minY), tip = self.arrow?.point ?? .zero
            // Act
            for _ in 0..<4 { self.stage.scrolled(by: CGPoint(x: 0, y: -20), at: CGPoint(x: 400, y: 300), isOwn: true) }
            pass(0.1)
            let after = self.blocks.map(\.block.minY), tipAfter = self.arrow?.point ?? .zero
            self.stage.scrolled(by: CGPoint(x: 0, y: -20), at: CGPoint(x: 400, y: 300))
            pass(0.1)
            let user = self.blocks.map(\.block.minY)
            browser.signal()
            // Assert
            expect.equal([before.count, after.count, user.count], [2, 2, 2], "both stand")
            if before.count == 2, after.count == 2, user.count == 2 {
                expect.equal([after[0] - before[0], after[1] - before[1]].map { Int($0.rounded()) }, [-80, 0], "their ways with the HUD's scroll")
                expect.equal([user[0] - after[0], user[1] - after[1]].map { Int($0.rounded()) }, [-20, -20], "with the user's")
            }
            expect.isTrue(abs(tipAfter.y - tip.y) < 1, found: "\(tip) to \(tipAfter)", expected: "the pointer where it was")
            pass(1)
            empty()
        }

        // Value: protects=the words stand beside what the HUD has scrolled to from their first moment on; fails_when=the end of the scroll
        //   was not known before, and the HUD's own turns of the wheel are added to the place that the browser says after them
        //   seam=made-up turns of the wheel
        report.test("W483", "what is shown after a scroll without a known end stands still where the browser says") { expect in
            apps.page = CGRect(x: 100, y: 100, width: 800, height: 700)
            apps.put("Save", .at(button))
            apps.put("Total", .outOfView)
            let browser = DispatchSemaphore(value: 0)
            (apps.browserSays, apps.isEndKnown) = (browser, false)
            defer { (apps.page, apps.browserSays, apps.isEndKnown) = (nil, nil, true) }
            // What stands on the page before makes the HUD hear the wheel
            self.stage.answer(id: "late-end", text: "@\"Save\"\n保存はここです\n@\"Total\"\n合計はここ", isWhole: true)
            for _ in 0..<600 where !apps.isScrolling { pass(1.0 / 60) }
            expect.equal(apps.isScrolling, true, "the page is scrolled")
            // Act
            for _ in 0..<4 { self.stage.scrolled(by: CGPoint(x: 0, y: -20), at: CGPoint(x: 400, y: 300), isOwn: true) }
            browser.signal()
            var places: Set<Int> = []
            pass(1.2) { self.blocks.first { $0.written.hasPrefix("合") }.map { places.insert(Int($0.block.minY.rounded())); return } }
            // Assert
            expect.equal(places.count, 1, "the heights at which the words stood (\(places.sorted()))")
            let tip = self.arrow?.point ?? .zero
            expect.isTrue(abs(tip.x - 340) < 1 && abs(tip.y - 421) < 1, found: "\(tip)", expected: "340, 421: the middle of the target's lower edge")
            empty()
        }

        // Value: protects=no arrow points at nothing; fails_when=its target goes while words without a place are read, and the pointer
        //   stays where that was; seam=made-up places
        report.test("W470", "the Guide pointer goes with its target, also when other words are out by then") { expect in
            apps.put("Save", .at(button))
            self.stage.answer(id: "left", text: "@\"Save\"\n保存はここです\n@\"Nowhere\"\nこれは見つかりません", isWhole: true)
            for _ in 0..<400 where !self.blocks.contains(where: { $0.written.hasPrefix("これ") }) { pass(1.0 / 60) }
            let before = self.arrow != nil
            apps.put("Save", .gone)
            pass(0.6)
            expect.equal([before, self.arrow == nil], [true, true], "the pointer, before its target went and after")
            expect.equal(self.blocks.map(\.written), ["これは見つかりません"], "the words that are left")
            empty()
        }

        // Value: protects=dw annotate comes back, and an answer is read to its end, also where nothing is free; fails_when=words that
        //   outgrow every place never count as read, and a script waits for them for good; seam=a small display
        report.test("W471", "words that outgrow every free place stay on the display, and the next script begins after them") { expect in
            let area = self.stage.area
            defer { self.stage.area = area }
            let display = CGRect(x: 0, y: 40, width: 640, height: 330)
            self.stage.area = { display }
            // Six rows fit neither above nor below it
            var text = "@280,190,60,26\n"
            for row in 1...6 {
                text += "\(row) 行目の答えです\n"
                self.stage.answer(id: "tight", text: text, isWhole: row == 6)
                pass(0.4)
            }
            let block = self.blocks.first?.block ?? .zero, written = self.blocks.first?.written ?? ""
            self.annotate("after", "@20,60,40,20\n次の案内です")
            pass(12)
            expect.isTrue(written.hasSuffix("6 行目の答えです") && display.contains(block), found: "\(written) at \(block)", expected: "all six rows in \(display)")
            expect.equal(self.receipt("after")["state"] as? String ?? "none", "done", "the script behind it")
            empty()
        }

        // Value: protects=each place of a picture is right as the pointer gets there; fails_when=the window of `dw annotate --shot` moves
        //   or is covered while the first words are read, and the pointer goes to what lies at the old place now
        //   seam=what the window server says of the window
        report.test("W472", "a pixel of a shot is not pointed at once its window has gone from there") { expect in
            let isThere = self.stage.world.isThere, lock = NSLock()
            var stands = true
            self.stage.world.isThere = { shot, _ in lock.withLock { shot.window == 7 && stands } }
            defer { self.stage.world.isThere = isThere }
            let request: [String: Any] = ["v": 1, "id": "shot", "text": "@x100,100\n一つ目の場所です\n@x300,300\n二つ目の場所です", "window": 7,
                                          "shot": ["width": 800, "height": 600, "frame": [200, 100, 800, 600]]]
            try? FileManager.default.createDirectory(atPath: annotateDir, withIntermediateDirectories: true)
            try? JSONSerialization.data(withJSONObject: request).write(to: URL(fileURLWithPath: "\(annotateDir)/1-shot.json"), options: .atomic)
            self.hud.updateAnnotations()
            for _ in 0..<120 where self.blocks.isEmpty { pass(1.0 / 60) }
            pass(0.6)
            let first = self.arrow?.point ?? .zero
            lock.withLock { stands = false }
            pass(5)
            let missing = (self.receipt("shot")["missing"] as? [[String: Any]] ?? []).map { "\($0["line"] ?? "") \($0["why"] ?? "")" }
            expect.isTrue(abs(first.x - 300) < 5 && abs(first.y - 200) < 5, found: "\(first)", expected: "about 300, 200")
            expect.equal(missing, ["@x300,300 gone"], "what dw hears")
            empty()
        }

        // Value: protects=the same when a Side answer comes in between; fails_when=a place that was checked right before the question is
        //   pointed at after its answer was read, though the user has moved the window meanwhile
        //   seam=what the window server says of the window
        report.test("W480", "a pixel of a shot that was checked before a Side answer is checked again after it") { expect in
            let isThere = self.stage.world.isThere, lock = NSLock()
            var stands = true, checks = 0
            self.stage.world.isThere = { shot, point in
                lock.withLock {
                    if point.x == 500 { checks += 1 }
                    return stands
                }
            }
            defer { self.stage.world.isThere = isThere }
            let request: [String: Any] = ["v": 1, "id": "again", "text": "@x100,100\n一つ目の場所です\n@x300,300\n二つ目の場所です", "window": 7,
                                          "shot": ["width": 800, "height": 600, "frame": [200, 100, 800, 600]]]
            try? FileManager.default.createDirectory(atPath: annotateDir, withIntermediateDirectories: true)
            try? JSONSerialization.data(withJSONObject: request).write(to: URL(fileURLWithPath: "\(annotateDir)/1-again.json"), options: .atomic)
            self.hud.updateAnnotations()
            for _ in 0..<900 where lock.withLock({ checks }) == 0 { pass(1.0 / 60) }
            pass(2.0 / 60)
            // Act: the question comes, and the window goes while its answer is read
            self.stage.answer(id: "between", text: "@300,600,84,26\n合計です", isWhole: true)
            pass(0.5)
            let during = (self.receipt("again")["state"] as? String ?? "none", lock.withLock { checks })
            lock.withLock { stands = false }
            pass(12)
            // Assert
            expect.equal([during.0, "\(during.1)"], ["waiting", "1"], "the script and its checks while the answer is read")
            let missing = (self.receipt("again")["missing"] as? [[String: Any]] ?? []).map { "\($0["line"] ?? "") \($0["why"] ?? "")" }
            expect.equal(missing, ["@x300,300 gone"], "what dw hears")
            empty()
        }

        // Value: protects=what is pointed at is never in the dark; fails_when=the Dialog's Dimming leaves the target dark, or words
        //   alone darken a bright screen; seam=the real Dialog and Dimming; no_claim=the depth of the dark (W160)
        report.test("W381", "the target of an Annotation is lit while a Dialog darkens the screen") { expect in
            let windows = self.hud.dimming.windows
            self.hud.dimming.windows = { [DimmingWindow(number: 700_002, frame: NSScreen.main?.frame ?? .zero)] }
            defer { self.hud.dimming.windows = windows }
            // Act: words alone, then with a Dialog about another place
            self.annotate("alone", "@300,400,84,26\nここです")
            pass(1)
            self.hud.updateDimming()
            let alone = self.hud.dimming.tracker.explanation?.id ?? "none"
            let dialog: [String: Any] = ["id": "dim", "text": "この行を読んでください", "ok": "次へ", "no": "", "icon": "📖", "buttons": [], "read": true, "anchor": [700, 600, 200, 40]]
            try? JSONSerialization.data(withJSONObject: dialog).write(to: URL(fileURLWithPath: dialogPath), options: .atomic)
            self.hud.refresh()
            let before = self.hud.dimming.tracker.explanation?.id ?? "none"
            self.annotate("lit", "@300,400,84,26\nここです")
            pass(1)
            self.hud.updateDimming()
            let height = NSScreen.main?.frame.maxY ?? 0
            // Assert
            expect.equal(alone, "none", "what is lit without a Dialog")
            expect.equal(before, "dialog dim", "what is lit with the Dialog alone")
            expect.equal(self.hud.dimming.tracker.explanation?.id ?? "none", "annotation lit 0", "what is explained last")
            expect.equal(self.hud.dimming.tracker.explanation?.target ?? .zero, NSRect(x: 300, y: height - 426, width: 84, height: 26), "its place")
            try? FileManager.default.removeItem(atPath: dialogPath)
            self.hud.refresh()
            empty()
        }

        // Value: protects=issue 318: a question asked in between is answered first, and the explanation goes on after it;
        //   fails_when=two texts are written at once, the script is lost, or its dw waits for ever;
        //   seam=AnnotationStage.answer as issue 320 calls it
        report.test("W382", "a Side answer goes first, and the script goes on once it was read") { expect in
            self.annotate("script", "@300,150,84,26\n一つ目の場所です\n@300,300,84,26\n二つ目の場所です")
            pass(0.6)
            // Act
            self.stage.answer(id: "q1", text: "@300,600,84,26\n合計は、税込みです", isWhole: true)
            var both = 0
            var before: [String: Int] = [:]
            func growing() -> Int {
                let counts = Dictionary(self.blocks.map { (String($0.written.prefix(1)), $0.written.count) }) { max($0, $1) }
                defer { before = counts }
                return counts.filter { !$0.key.isEmpty && (before[$0.key] ?? $0.value) < $0.value }.count
            }
            pass(1) { if growing() > 1 { both += 1 } }
            let during = self.blocks.map(\.written), state = self.receipt("script")["state"] as? String ?? "none"
            pass(4) { if growing() > 1 { both += 1 } }
            // Assert
            expect.equal(during, ["一つ目の場所です", "合計は、税込みです"], "while the answer is read")
            expect.equal(state, "waiting", "the script's receipt meanwhile")
            expect.equal(both, 0, "frames in which two texts grew")
            expect.equal(self.blocks.map(\.written), ["一つ目の場所です", "二つ目の場所です"], "at the end: the answer was read and made room")
            expect.equal(self.receipt("script")["state"] as? String ?? "none", "done", "the script's receipt")
            empty()
        }

        // Value: protects=issue 380: what the user switched off is gone the moment the switch moves, and nothing the agent sends comes
        //   until it is on again; fails_when=the words or the Guide pointer stay for a frame, dw waits for a receipt that never
        //   comes, a script sent while it is off shows, or what was taken away comes back with the switch;
        //   seam=the setting as the Settings card writes it, the request file as dw writes it; no_claim=dw's own look (vitest)
        report.test("W529", "the switch of the Annotations takes them away at once and refuses new ones until it is on again") { expect in
            defer { settings.set("annotation.on", 1) }
            self.annotate("off", "@300,150,84,26\n一つ目の場所です\n@300,300,84,26\n二つ目の場所です")
            pass(0.6)
            let before = (self.blocks.count, self.arrow != nil)
            // Act: off, in the same turn of the run loop
            settings.set("annotation.on", 0)
            let after = (self.blocks.count, self.arrow == nil, self.stage.isEmpty, self.stage.panel.isVisible), ended = self.receipt("off")
            self.annotate("while-off", "@300,400,84,26\nここです")
            pass(0.6)
            let refused = (self.blocks.count, self.receipt("while-off"))
            self.annotate("clear-while-off", "")
            let cleared = self.receipt("clear-while-off")
            // Act: on again
            settings.set("annotation.on", 1)
            pass(0.6)
            let back = self.blocks.count
            self.annotate("on", "@300,400,84,26\nここです")
            pass(0.6)
            // Assert
            expect.isTrue(before == (1, true), found: "\(before)", expected: "one Annotation and the Guide pointer")
            expect.isTrue(after == (0, true, true, false), found: "\(after)", expected: "no words, no pointer, nothing on the stage, no panel")
            expect.equal([ended["state"] as? String, ended["why"] as? String], ["ended", "off"], "the receipt of the script that was out")
            expect.equal(ended["drawn"] as? Int, 1, "how many it says had begun")
            expect.equal(refused.0, 0, "words of a script sent while it is off")
            expect.equal([refused.1["state"] as? String, refused.1["why"] as? String], ["ended", "off"], "its receipt")
            expect.equal(cleared["state"] as? String, "done", "the receipt of --clear while it is off")
            expect.equal(back, 0, "words that came back with the switch")
            expect.equal(self.blocks.map(\.written), ["ここです"], "the next script")
            empty()
        }

        // Value: protects=issue 380: the user's own question is answered on the screen whatever the switch says
        //   fails_when=the answer that is out goes with the agent's words, or a question asked while the switch is off gets none
        //   seam=AnnotationStage.answer as a Side question calls it
        report.test("W530", "a Side answer stays when the Annotations are switched off, and one asked for then shows") { expect in
            defer { settings.set("annotation.on", 1) }
            self.annotate("script", "@300,150,84,26\n一つ目の場所です")
            pass(0.6)
            self.stage.answer(id: "q-on", text: "@300,600,84,26\n合計は、税込みです", isWhole: true)
            pass(0.6)
            // Act
            settings.set("annotation.on", 0)
            let stays = self.blocks.map(\.written)
            pass(0.6)
            let later = self.blocks.map(\.written)
            self.stage.answer(id: "q-off", text: "@300,500,84,26\n割引は、合計の前です", isWhole: true)
            pass(1.2)
            // Assert
            expect.equal(stays.count, 1, "blocks right after the switch: \(stays)")
            expect.isTrue(stays.first.map { "合計は、税込みです".hasPrefix($0) && !$0.isEmpty } ?? false, found: "\(stays)", expected: "the Side answer")
            expect.equal(later, ["合計は、税込みです"], "0.6 s later")
            expect.equal(self.blocks.filter { !$0.isLeaving }.map(\.written), ["割引は、合計の前です"], "the answer to a question asked while it is off")
            empty()
        }

        // Value: protects=an answer is drawn while the model writes it; fails_when=the block jumps or covers the target as more
        //   words come, a half target line moves the pointer, or the words stop at a piece's end;
        //   seam=AnnotationStage.answer with six pieces
        report.test("W383", "a text that arrives in pieces grows in its place") { expect in
            let pieces = ["@300,40", "0,84,26\nこの列は、", "税込みの合計です。割引は", "\n引いたあとの金額で、", "total_with", "_discount が計算します"]
            // Act
            var text = "", corners: Set<String> = [], touches = 0, tips: Set<Int> = []
            for (index, piece) in pieces.enumerated() {
                text += piece
                self.stage.answer(id: "q2", text: text, isWhole: index == pieces.count - 1)
                pass(0.17) {
                    guard let view = self.blocks.first, !view.block.isEmpty else { return }
                    corners.insert("\(Int(view.block.minX.rounded())),\(Int(view.block.minY.rounded()))")
                    if view.block.intersects(button) { touches += 1 }
                }
                if index == 0, let arrow = self.arrow { tips.insert(Int(arrow.point.x)) }
            }
            pass(1)
            // Assert
            expect.equal(tips.count, 0, "pointers that went out on half a target line")
            expect.equal(corners.count, 1, "corners the block had")
            expect.equal(touches, 0, "frames in which it touched its target")
            expect.equal(self.blocks.first?.written ?? "none", "この列は、税込みの合計です。割引は引いたあとの金額で、total_with_discount が計算します", "the whole text")
            empty()
        }

        // Value: protects=words point at what an Explainer page says, also when the reader has another page before them;
        //   fails_when=the page is not turned to, its block is said to be missing while the page is still being drawn, or the
        //   words lie over the text they are about; seam=explainer/page.html in the real panel, files as dw explain writes them;
        //   no_claim=the soft scroll (the VM's film)
        report.test("W388", "words beside a block of an Explainer page turn to that page first") { expect in
            let isVisible = settings.isOn("explain.visible"), hasMirror = settings.isOn("mirror.visible")
            // In Default Layout it lies over the page's beginning. A closed Explainer is opened
            settings.set("mirror.visible", 0)
            settings.set("explain.visible", 0)
            try? FileManager.default.removeItem(atPath: "\(explainDir)/pages")
            self.publish([1, 2], writing: "一つ目の文です。\n\n二つ目の文です。\n\n三つ目の文です。")
            defer {
                self.publish([])
                settings.set("explain.visible", isVisible ? 1 : 0)
                settings.set("mirror.visible", hasMirror ? 1 : 0)
                self.hud.refresh()
            }
            let before = self.hud.explainer.shown
            // Act
            self.annotate("page", "@p1.b1\nここが要点です\n@p7.b1\nないページ")
            reach(within: 20) { pass(0.05); return self.receipt("page")["state"] as? String == "done" }
            let shown = self.blocks.first, block = shown?.block ?? .zero, words = shown?.written
            var text: [Double] = []
            let page = views(PageSheet.self, in: self.hud.explainer.panel.contentView).last { $0.page == 1 }?.webView
            page?.evaluateJavaScript("dwBlocks.at(1).rect") { value, _ in text = value as? [Double] ?? [-1] }
            reach(within: 5) { !text.isEmpty }
            let height = NSScreen.main?.frame.maxY ?? 0
            let place = text.count == 4 ? page?.screenRect(ofPage: NSRect(x: text[0], y: text[1], width: text[2], height: text[3])) ?? .zero : .zero
            let target = CGRect(x: place.minX, y: height - place.maxY, width: place.width, height: place.height)
            // Assert
            let missing = (self.receipt("page")["missing"] as? [[String: Any]] ?? []).map { "\($0["line"] ?? "") \($0["why"] ?? "")" }
            expect.equal(missing, ["@p7.b1 notFound"], "what is missing")
            expect.equal([before, self.hud.explainer.shown], [2, 1], "the page in sight before and after")
            expect.equal(words ?? "none", "ここが要点です", "the words")
            expect.isTrue(!block.isEmpty && target.width > 0 && !block.intersects(target.insetBy(dx: -5, dy: -5)) && abs(block.midY - target.midY) < 90,
                          found: "\(block) for \(target)", expected: "beside its text")
            empty()
        }

        // Value: protects=a row of buttons is explained in one call; fails_when=the words of the buttons before leave no place for
        //   the next ones, which are then said to have none (found with TextEdit's format bar, 3 of 8);
        //   seam=made-up places with text all around but under the row
        report.test("W395", "in a row of buttons the words that were read make room for the next ones") { expect in
            let area = self.stage.area, surfaces = self.stage.surfaces
            defer { self.stage.area = area; self.stage.surfaces = surfaces }
            // Only a strip under the row is free
            self.stage.area = { CGRect(x: 60, y: 380, width: 560, height: 110) }
            self.stage.surfaces = { [] }
            let row = (0..<6).map { "@\(100 + $0 * 40),400,30,24\n\($0 + 1) 番目のボタンは、これをします" }.joined(separator: "\n")
            // Act
            self.annotate("row", row)
            var overlaps = 0
            pass(16) {
                let places = self.blocks.filter { !$0.written.isEmpty && !$0.isLeaving }.map(\.block)
                for (index, one) in places.enumerated() where places[(index + 1)...].contains(where: { $0.intersects(one) }) { overlaps += 1 }
            }
            // Assert
            let receipt = self.receipt("row")
            expect.equal((receipt["missing"] as? [Any])?.count ?? -1, 0, "buttons without words")
            expect.equal(receipt["written"] as? Int ?? 0, 6, "buttons explained")
            expect.equal(overlaps, 0, "frames in which words lay over words")
            empty()
        }

        // Value: protects=an answer that is longer than asked for stays on the display and off the HUD's own surfaces, also when
        //   its target moves; fails_when=the block grows over the edge, or lies over the Mirror after a move;
        //   seam=a made-up area and surface
        report.test("W394", "words that outgrow their place, or whose target moves, stay in the free area") { expect in
            let area = self.stage.area, surfaces = self.stage.surfaces
            defer { self.stage.area = area; self.stage.surfaces = surfaces }
            let display = CGRect(x: 0, y: 40, width: 1000, height: 460), mirror = CGRect(x: 760, y: 40, width: 240, height: 460)
            self.stage.area = { display }
            self.stage.surfaces = { [mirror] }
            // Act: six rows where the place was made for three
            var outside = 0, text = "@300,440,84,26\n"
            for row in ["一行目の答え", "二行目の答え", "三行目の答え", "四行目の答え", "五行目の答え", "六行目の答え"] {
                text += row + "\n"
                self.stage.answer(id: "long", text: text, isWhole: row.hasPrefix("六"))
                pass(0.4) { if let block = self.blocks.first?.block, !block.isEmpty, !display.insetBy(dx: -1, dy: -1).contains(block) { outside += 1 } }
            }
            let rows = self.blocks.first?.written.count ?? 0
            empty()
            // Act: a target that moves until its words would lie over the Mirror
            apps.put("Save", .at(button))
            self.annotate("beside", "@\"Save\"\n保存はここです")
            pass(1)
            apps.put("Save", .at(button.offsetBy(dx: 280, dy: 0)))
            pass(0.8)
            let moved = self.blocks.first?.block ?? .zero
            // Assert
            expect.equal(outside, 0, "frames in which the block left the display")
            expect.equal(rows, 36, "characters of the six rows")
            expect.isTrue(!moved.isEmpty && !moved.intersects(mirror), found: "\(moved)", expected: "beside \(mirror), not over it")
            empty()
        }

        // Value: protects=the user works on under the words, and dw act does not take them for a covered window;
        //   fails_when=the panel takes a click or counts as lying over a window; seam=the window server's own answer
        report.test("W384", "a click at an Annotation or at the Guide pointer reaches what lies under it") { expect in
            self.annotate("click", "@300,400,84,26\nこの列で並べ替えます")
            pass(1)
            let height = NSScreen.main?.frame.maxY ?? 0
            let places = [self.blocks.first.map { CGPoint(x: $0.block.midX, y: $0.block.midY) }, self.arrow?.point].compactMap { $0 }
            // Act
            let takers = places.map { NSWindow.windowNumber(at: NSPoint(x: $0.x, y: height - $0.y), belowWindowWithWindowNumber: 0) }
            // Assert
            expect.equal(places.count, 2, "places looked at")
            expect.isTrue(!takers.contains(self.stage.panel.windowNumber), found: "\(takers)", expected: "never \(self.stage.panel.windowNumber)")
            // As dw act asks whether anything lies over an app's window
            let screen = NSScreen.main?.frame ?? .zero, app = ListedWindow(number: -7, pid: 77, app: "Shop", layer: 0, frame: CGRect(x: 300, y: 380, width: 400, height: 90))
            let panel = ListedWindow(number: self.stage.panel.windowNumber, pid: getpid(), app: "StatusHUD", layer: 25, frame: CGRect(x: 0, y: 0, width: screen.width, height: screen.height))
            let over = coveringWindows(over: -7, among: [panel, app]) { NSWindow.windowNumber(at: NSPoint(x: $0.x, y: height - $0.y), belowWindowWithWindowNumber: 0) }
            expect.equal(over?.map(\.number) ?? [0], [], "windows that dw act finds over the app")
            empty()
        }

        // Value: protects=the user goes on in the app and the words are out of the way; fails_when=they stay over what the user
        //   does, or go while they are still being read; seam=the made-up count of clicks
        report.test("W385", "a click in the target's app takes the words away once they were read") { expect in
            apps.put("Save", .at(button))
            apps.front = 77
            self.annotate("read", "@\"Save\"\n保存はここです")
            pass(0.8)
            // Act
            apps.clicks += 1
            pass(0.3)
            let unread = self.blocks.count
            pass(2)
            apps.front = 5
            apps.clicks += 1
            pass(0.3)
            let other = self.blocks.count
            apps.front = 77
            apps.clicked = self.hud.panel
            apps.clicks += 1
            pass(0.3)
            let onHUD = self.blocks.count
            apps.clicked = nil
            apps.clicks += 1
            pass(0.5)
            let after = self.blocks.count
            // Act: a script that a message ended, with its first words out
            self.annotate("ended", "@\"Save\"\n保存はここです\n@300,600,84,26\n次の場所です")
            pass(0.8)
            try? "".write(toFile: "\(annotateDir)/ended.cancel", atomically: true, encoding: .utf8)
            self.hud.updateAnnotations()
            pass(3)
            let kept = self.blocks.map(\.written)
            apps.keys += 1
            pass(0.5)
            // Assert
            expect.equal(unread, 1, "after a click while it was read")
            expect.equal(other, 1, "after a click in another app")
            expect.equal(onHUD, 1, "after a click on the Status bar")
            expect.equal(after, 0, "after a click in its app")
            expect.equal(kept, ["保存はここです"], "what an ended script leaves")
            expect.equal(self.blocks.count, 0, "after a key in its app")
            empty()
        }

        // Value: protects=issue 354: in a Programming Walkthrough the words and a Note about the same lines can both be read
        //   fails_when=the Note panel is placed without a look at the words, which lie in front of it and hide its title
        //   seam=the made-up place of the target, a Note as dw note --keep writes it; no_claim=every arrangement of a real screen
        report.test("W515", "a Note about the lines that words stand beside does not open under them") { expect in
            // Arrange
            apps.put("Save", .at(button))
            self.annotate("beside", "@\"Save\"\n保存はここです")
            pass(1.5)
            let words = self.hud.annotationWords()
            // Act
            self.keepNote("w515", seq: 1, title: "保存", anchor: [button.minX, button.minY, button.width, button.height].map(Double.init))
            reach(within: 10) { self.hud.notePanel.openID == "w515" && self.hud.notePanel.isOpenAndPlaced }
            let panel = self.hud.notePanel.panel.frame
            // Assert
            expect.equal(words.count, 1, "blocks of words on the screen")
            expect.isTrue(words.allSatisfy { !$0.intersects(panel) }, found: "words at \(words), the Note at \(panel)", expected: "side by side")
            self.clearNotes()
            empty()
        }
    }
}
