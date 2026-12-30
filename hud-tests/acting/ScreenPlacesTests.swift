// Places on the screen as targets of a Side answer (W452 to W463, W466 to W468, W477 and W479, issue 321): the real field, stage and snapshot of the HUD, a
// clock of the check, and a window that the check makes up. Real windows are read in the VM (scripts/hud-acting-check --phase places).
import AppKit
@testable import StatusHUD

extension ActingCheck {
    private var stage: AnnotationStage { hud.annotations }
    private var side: SideQuestions { hud.side }
    private var blocks: [AnnotationView] { views(AnnotationView.self, in: stage.panel.contentView).filter { !$0.isHidden && !$0.isLeaving } }
    private var words: [String] { blocks.map(\.written) }
    private var arrow: GuidePointerView? { views(GuidePointerView.self, in: stage.panel.contentView).last { !$0.isHidden } }

    private func lines(_ kind: String) -> [[String: Any]] {
        let text = (try? String(contentsOfFile: sideQuestionsPath, encoding: .utf8)) ?? ""
        return text.split(separator: "\n").compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] }.filter { $0["kind"] as? String == kind }
    }

    private func bridgeWrites(_ id: String, rev: Int, _ state: String, _ text: String, picture: [String: Any]? = nil) {
        var answer: [String: Any] = ["v": 1, "id": id, "attempt": 1, "rev": rev, "state": state, "text": text]
        answer["picture"] = picture
        try? JSONSerialization.data(withJSONObject: answer).write(to: URL(fileURLWithPath: sideAnswerPath), options: .atomic)
    }

    /// A picture of one colour with a bright stripe, as a file.
    private func picture(_ name: String, stripeAt y: Int) -> String {
        let path = "\(stateDir)/\(name).png"
        let context = CGContext(data: nil, width: 800, height: 600, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        context?.setFillColor(.black)
        context?.fill(CGRect(x: 0, y: 0, width: 800, height: 600))
        context?.setFillColor(.white)
        context?.fill(CGRect(x: 0, y: 600 - y - 20, width: 800, height: 20))
        if let image = context?.makeImage() { try? NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path)) }
        return path
    }

    func phaseScreenPlaces() {
        Session.stop(false)
        Session.endAct()
        Session.busy(false)
        clearNotes()
        for path in [dialogPath, sideQuestionsPath, sideAnswerPath] { try? FileManager.default.removeItem(atPath: path) }
        hud.refresh()
        var now = 3000.0
        let clocks = (hud.actingClock, annotationClock, stage.world, side.snapshot.read, side.snapshot.stamp)
        hud.actingClock = { now }
        annotationClock = { now }
        stage.world.mouse = { CGPoint(x: 420, y: 360) }
        stage.world.own = { _ in nil }
        stage.world.input = { (0, 0, 1) }
        let button = CGRect(x: 900, y: 300, width: 80, height: 24)
        var stamp = WindowStamp(number: 7, title: "retry.ts", frame: CGRect(x: 100, y: 60, width: 1200, height: 800), address: "file:///retry.ts", names: ["Run"])
        var reads = 0, elements = (1...20).map { ListedElement(role: "button", name: "b\($0)", frame: CGRect(x: CGFloat($0) * 30, y: 100, width: 24, height: 20)) }
        side.snapshot.stamp = { _ in stamp }
        side.snapshot.read = { app, _ in
            reads += 1
            let window = ScreenTargets.Window(number: stamp.number, pid: app.processIdentifier, frame: stamp.frame, title: stamp.title)
            return ElementList(window: window, app: "com.example.editor", stamp: stamp, elements: elements, behind: [], isCut: false, menus: [ListedMenuItem(path: ["View", "Panel"], shortcut: "⌘J")])
        }
        // A read of the real window may be under way
        var isRead = false
        side.snapshot.refresh(NSRunningApplication.current) { _ in isRead = true }
        reach(within: 5) { isRead }
        var looks: [String: AnnotationLookResult] = [:], scrolls: [String] = []
        let lock = NSLock()
        func target(_ name: String) -> ScreenTarget { ScreenTarget(window: 7, title: "retry.ts", pid: 77, element: nil, role: "AXButton", name: name, part: nil, frame: button) }
        stage.world.look = { target in (lock.withLock { looks[target.name] ?? .at(button) }, nil) }
        stage.world.at = { _, _ in nil }
        let area = stage.area(), edge = CGRect(x: area.maxX - 300, y: area.maxY - 60, width: 24, height: 24)
        stage.world.edge = { _ in edge }
        stage.world.scroll = { target, _, _ in lock.withLock { scrolls.append(target.name); looks[target.name] = .at(button); return button } }
        stage.world.list = { _ in { ref in
            switch ref {
            case "e1": .element(target("in view"))
            case "e2": .element(target("below"))
            case "e3": .gone
            case "m1": .menu(CGRect(x: 300, y: 0, width: 44, height: 24))
            default: .unknown
            }
        } }
        defer {
            side.field.close(keepsText: false)
            side.field.setText("")
            stage.clear(also: true)
            now += 5
            stage.step(now)
            (hud.actingClock, annotationClock, stage.world, side.snapshot.read, side.snapshot.stamp) = clocks
            Session.endAct()
            Session.busy(false)
            hud.refresh()
        }

        func pass(_ seconds: Double) {
            for _ in 0..<max(Int((seconds * 60).rounded()), 1) {
                now += 1.0 / 60
                stage.step(now)
                hud.updateSideQuestion()
                spin(0.001)
            }
        }
        /// Open the field, write a question and send it. Gives its line.
        func ask(_ question: String, isListed: Bool = true) -> [String: Any] {
            hud.toggleQuestionField()
            reach(within: 3) { self.side.field.hasKeyboard }
            // It is read while the user writes
            if isListed { reach(within: 3) { self.side.snapshot.newest.map { $0.window.pid == self.hud.questionApp?.processIdentifier && $0.stamp == stamp } == true } }
            side.field.setText(question)
            _ = side.field.press(.enter(shift: false, option: false), composing: false)
            reach(within: 3) { pass(0.02); return self.lines("ask").last?["question"] as? String == question }
            return lines("ask").last ?? [:]
        }
        func empty() {
            side.field.close(keepsText: false)
            stage.clear(also: true)
            side.sent = nil
            pass(1)
        }

        // Value: protects=issue 321: "where is that?" needs no prepared step: the copy knows what the window in front shows, and the
        //   pointer goes to the element it names; fails_when=the question goes without the list, or the ref leads nowhere
        //   seam=a made-up window; no_claim=a real app's elements (the check of places in the VM)
        report.test("W452", "a question carries what the window in front shows, and its answer points at an element of it") { expect in
            let line = ask("実行はどこ？"), screen = line["elements"] as? String ?? ""
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@e1\nここで実行します")
            pass(1)
            let point = arrow?.point ?? .zero
            expect.isTrue(screen.contains("@e2 button \"b2\" 60,100,24,20") && screen.contains("@m1 \"View ▸ Panel\" ⌘J"), found: screen, expected: "the element and the menu item")
            expect.isTrue(line["window"] == nil, found: "\(line["window"] ?? "")", expected: "no picture for a window with 20 elements")
            expect.equal(words, ["ここで実行します"], "the words")
            expect.isTrue(button.insetBy(dx: -4, dy: -4).contains(point), found: "\(point)", expected: "in \(button)")
            empty()
        }

        // Value: protects=no pointer goes to a place that is another one now; fails_when=the words come with a pointer to where the
        //   element was, or say nothing of it; seam=a list whose element is gone
        report.test("W453", "an element that went away since the question gets words that say so, and no pointer") { expect in
            let line = ask("さっきのボタンは？")
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@e3\n保存するボタンです")
            pass(1.2)
            expect.equal(words, ["保存するボタンです（今は画面にありません）"], "the words")
            expect.isTrue(arrow == nil, found: "a pointer at \(arrow?.point ?? .zero)", expected: "none")
            empty()
        }

        // Value: protects=an answer is read to its last line wherever the question was asked; fails_when=the room for three lines is kept
        //   at the display's lower edge and the fourth is written below it; seam=the stage alone, with the text as it arrives
        report.test("W468", "a long answer without a place stays on the display, also when the question was asked at its lower edge") { expect in
            let area = stage.area()
            stage.wait(id: "long", at: CGPoint(x: area.midX, y: area.maxY - 130), underStop: false)
            pass(0.2)
            stage.answer(id: "long", text: "1 行目の答えです", isWhole: false)
            pass(0.4)
            let first = blocks.last?.block ?? .zero
            stage.answer(id: "long", text: (1...6).map { "\($0) 行目の答えです" }.joined(separator: "\n"), isWhole: true)
            reach(within: 6) { pass(0.1); return self.words.last?.hasSuffix("6 行目の答えです") == true }
            pass(0.5)
            let block = blocks.last?.block ?? .zero
            expect.isTrue(area.contains(first) && first.maxY > area.maxY - 130, found: "\(first)", expected: "the first line where the question was asked")
            expect.isTrue(block.height > 150 && area.contains(block), found: "\(block) in \(area)", expected: "all six lines on the display")
            empty()
        }

        // Value: protects=a menu item is shown without opening the menu; fails_when=the pointer stays away because the menu bar lies
        //   above the usable part of the display, or the words cover it
        report.test("W454", "a menu item is pointed at by its title in the menu bar, with the words below it") { expect in
            let line = ask("パネルはどう開く？")
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@m1\nView の Panel です。⌘J")
            pass(1)
            let point = arrow?.point ?? .zero, block = blocks.first?.block ?? .zero
            expect.isTrue(CGRect(x: 296, y: 0, width: 52, height: 28).contains(point), found: "\(point)", expected: "on the title")
            expect.isTrue(block.minY >= 24 && block.minY < 140, found: "\(block)", expected: "below the menu bar")
            empty()
        }

        // Value: protects=the user sees what they asked for, and the agent's next action still finds its target; fails_when=a page
        //   moves during a Demonstration, or outside one the pointer goes to a place that nobody sees; seam=made-up scrolling
        report.test("W455", "what is out of view is scrolled to, and during a Demonstration pointed at from the edge") { expect in
            lock.withLock { looks["below"] = .outOfView }
            var line = ask("保存はどこ？")
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@e2\nここで保存します")
            reach(within: 4) { pass(0.05); return self.words.first == "ここで保存します" }
            let outside = (lock.withLock { scrolls }, arrow?.point ?? .zero)
            empty()
            lock.withLock { looks["below"] = .outOfView; scrolls = [] }
            Session.busy(true, turnId: "places")
            Session.act(turnId: "places")
            hud.refresh()
            line = ask("保存はどこにある？")
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@e2\nこの下で保存します")
            reach(within: 4) { pass(0.05); return self.words.first == "この下で保存します" }
            let during = (lock.withLock { scrolls }, arrow?.point ?? .zero)
            expect.equal(outside.0, ["below"], "scrolled to outside a Demonstration")
            expect.isTrue(button.insetBy(dx: -4, dy: -4).contains(outside.1), found: "\(outside.1)", expected: "in \(button)")
            expect.equal(during.0, [], "scrolled to during one")
            expect.isTrue(edge.insetBy(dx: -4, dy: -4).contains(during.1), found: "\(during.1)", expected: "at the lower edge")
            Session.endAct()
            Session.busy(false)
            hud.refresh()
            empty()
        }

        // Value: protects=an answer is read also where the pointer cannot go; fails_when=its words are dropped with the place, so that
        //   the dot goes and nothing comes; seam=a place beside the display
        report.test("W460", "the words of an answer come also when its place lies outside the display") { expect in
            let line = ask("どこかにある？")
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@9000,9000,20,20\nここにあります")
            reach(within: 4) { pass(0.05); return self.words.first == "ここにあります" }
            expect.equal(words, ["ここにあります"], "the words")
            expect.isTrue(arrow == nil, found: "a pointer at \(arrow?.point ?? .zero)", expected: "none")
            empty()
        }

        // Value: protects=the copy never gets the list of another window or tab; fails_when=an old list goes with the question
        //   because its title is the same; seam=a window whose address changes, and a reader that hangs
        report.test("W456", "a list of another tab does not go with a question") { expect in
            _ = ask("一つ目")
            empty()
            let read = side.snapshot.read, hangs = DispatchSemaphore(value: 0)
            side.snapshot.read = { app, pointer in hangs.wait(); return read(app, pointer) }
            stamp.address = "file:///other.ts"
            let line = ask("二つ目", isListed: false), screen = line["elements"] as? String ?? ""
            (0..<50).forEach { _ in hangs.signal() }
            expect.isTrue(screen.contains("The list of elements is not there.") && !screen.contains("@e1"), found: screen, expected: "that there is no list")
            side.snapshot.read = read
            stamp.address = "file:///retry.ts"
            empty()
            spin(0.8)
        }

        // Value: protects=a page that the agent acts on does not move under its next click; fails_when=a scroll that was allowed as the
        //   question came is made though a Demonstration has begun while the app answered; seam=an app that takes its time
        report.test("W462", "a scroll that was asked for before a Demonstration is not made during one") { expect in
            lock.withLock { looks["below"] = .outOfView; scrolls = [] }
            let look = stage.world.look, hangs = DispatchSemaphore(value: 0)
            var calls = 0
            stage.world.look = { target in
                // The second look is the one right before the scroll
                if lock.withLock({ calls += 1; return calls }) == 2 { hangs.wait() }
                return look(target)
            }
            let line = ask("保存はどこだっけ？")
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@e2\nここで保存します")
            reach(within: 4) { pass(0.05); return lock.withLock { calls } >= 2 }
            Session.busy(true, turnId: "late")
            Session.act(turnId: "late")
            hud.refresh()
            hangs.signal()
            reach(within: 4) { pass(0.05); return self.words.first == "ここで保存します" }
            expect.equal(lock.withLock { scrolls }, [], "scrolled")
            expect.equal(words, ["ここで保存します"], "the words")
            expect.isTrue(edge.insetBy(dx: -4, dy: -4).contains(arrow?.point ?? .zero), found: "\(arrow?.point ?? .zero)", expected: "the pointer at the lower edge")
            stage.world.look = look
            Session.endAct()
            Session.busy(false)
            hud.refresh()
            empty()
        }

        // Value: protects=after Stop the HUD moves no page; fails_when=the look right before the scroll asks for a Demonstration alone, and
        //   an answer that was stopped still scrolls; seam=an app that takes its time
        report.test("W463", "a scroll that was asked for before Stop is not made after it") { expect in
            lock.withLock { looks["below"] = .outOfView; scrolls = [] }
            let look = stage.world.look, hangs = DispatchSemaphore(value: 0)
            var calls = 0
            stage.world.look = { target in
                if lock.withLock({ calls += 1; return calls }) == 2 { hangs.wait() }
                return look(target)
            }
            let line = ask("保存するのはどこ？")
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@e2\nここで保存します")
            reach(within: 4) { pass(0.05); return lock.withLock { calls } >= 2 }
            stage.clear(also: true)
            hangs.signal()
            pass(1)
            spin(0.3)
            expect.equal(lock.withLock { calls } >= 2, true, "the app was asked again right before the scroll")
            expect.equal(lock.withLock { scrolls }, [], "scrolled")
            expect.equal(words, [], "the words")
            stage.world.look = look
            empty()
        }

        // Value: protects=an answer that failed moves nothing any more; fails_when=the note of the failure is out, and the look that was
        //   under way for its first target still scrolls the app; seam=an app that takes its time
        report.test("W479", "a scroll that was asked for before the answer failed is not made after it") { expect in
            lock.withLock { looks["below"] = .outOfView; scrolls = [] }
            let look = stage.world.look, hangs = DispatchSemaphore(value: 0)
            defer { stage.world.look = look }
            var calls = 0
            stage.world.look = { target in
                if lock.withLock({ calls += 1; return calls }) == 2 { hangs.wait() }
                return look(target)
            }
            let id = ask("保存ってどこ？")["id"] as? String ?? ""
            bridgeWrites(id, rev: 1, "writing", "@e2\nここで保存")
            reach(within: 4) { pass(0.05); return lock.withLock { calls } >= 2 }
            // Act
            bridgeWrites(id, rev: 2, "failed", "@e2\nここで保存")
            pass(0.3)
            hangs.signal()
            pass(1)
            spin(0.3)
            // Assert
            expect.equal(lock.withLock { calls } >= 2, true, "the app was asked right before the scroll")
            expect.equal(lock.withLock { scrolls }, [], "scrolled")
            expect.equal(words.contains { $0.contains("ここで保存") }, false, "half an answer on the screen (\(words))")
            empty()
        }

        // Value: protects=a page stands still from the moment of Stop; fails_when=a scroll of 14 steps asks once before the first one, and
        //   goes on to its end; seam=a scroll of the check's own; no_claim=that the real one asks before each step (by reading)
        report.test("W467", "a scroll that is under way hears of Stop") { expect in
            lock.withLock { looks["below"] = .outOfView }
            let scroll = stage.world.scroll, hangs = DispatchSemaphore(value: 0)
            var heard: [Bool] = []
            stage.world.scroll = { _, mayGoOn, _ in
                let first = mayGoOn()
                lock.withLock { heard.append(first) }
                hangs.wait()
                let second = mayGoOn()
                lock.withLock { heard.append(second) }
                return nil
            }
            let line = ask("どこで保存する？")
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@e2\nここで保存します")
            reach(within: 4) { pass(0.05); return lock.withLock { heard.count } == 1 }
            stage.clear(also: true)
            hangs.signal()
            reach(within: 4) { pass(0.05); return lock.withLock { heard.count } == 2 }
            expect.equal(lock.withLock { heard }, [true, false], "whether it may go on, before Stop and after it")
            expect.equal(words, [], "the words")
            stage.world.scroll = scroll
            empty()
        }

        // Value: protects=a user who goes to another app and asks at once gets that app's list; fails_when=the read of the app before
        //   is taken for the new one's, and the new one is never read; seam=a read that takes its time
        report.test("W461", "an app that comes to the front while another one is read is read next") { expect in
            let snapshot = ScreenSnapshot(), hangs = DispatchSemaphore(value: 0)
            guard let finder = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first else { return expect.isTrue(false, found: "no Finder", expected: "the Finder") }
            let me = NSRunningApplication.current
            snapshot.read = { app, _ in
                if app.processIdentifier == me.processIdentifier { hangs.wait() }
                let window = ScreenTargets.Window(number: Int(app.processIdentifier), pid: app.processIdentifier, frame: .zero, title: "")
                return ElementList(window: window, app: "", stamp: WindowStamp(), elements: [], behind: [], isCut: false)
            }
            var told: [String: pid_t] = [:]
            snapshot.refresh(me) { told["first"] = $0?.window.pid }
            snapshot.refresh(finder) { told["second"] = $0?.window.pid }
            hangs.signal()
            reach(within: 5) { told.count == 2 }
            expect.equal(told["first"] ?? 0, me.processIdentifier, "the list of the first app")
            expect.equal(told["second"] ?? 0, finder.processIdentifier, "the list of the second one")
            expect.equal(snapshot.newest?.window.pid ?? 0, finder.processIdentifier, "the newest list")
        }

        // Value: protects=a name in an answer is looked for in the window that the user asked about; fails_when=another window is in front by
        //   the time of the answer, and its button of that name is pointed at; seam=the window as the stage asks for it
        report.test("W477", "a name in an answer is looked for in the window of the question") { expect in
            let find = stage.world.find
            var windows: [Int?] = []
            stage.world.find = { wanted, window, tell in lock.withLock { windows.append(window) }; for index in wanted.indices { tell(index, .success(target("in view"))) } }
            let line = ask("閉じるのはどれ？")
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@\"Close\"\nこれで閉じます")
            reach(within: 4) { pass(0.05); return self.words.first == "これで閉じます" }
            expect.equal(lock.withLock { windows }, [7], "the window that was searched")
            stage.world.find = find
            empty()
        }

        // Value: protects=a question over a terminal has a picture ready; fails_when=nobody tells the Bridge which window, or pictures
        //   go on after the field has closed; seam=the lines for the Bridge; no_claim=the pictures (hooks/side.test.ts)
        report.test("W457", "over a window with few elements the Bridge is told to take pictures until the question goes out") { expect in
            let before = (elements, lines("prepare").count)
            elements = Array(elements.prefix(3))
            hud.toggleQuestionField()
            reach(within: 4) { self.lines("prepare").count > before.1 }
            let prepared = lines("prepare").last ?? [:], window = prepared["window"] as? [String: Any]
            hud.toggleQuestionField()
            let ended = lines("end").last?["id"] as? String
            let line = ask("このエラーは？")
            expect.equal([window?["number"] as? Int ?? 0, (window?["frame"] as? [Any])?.count ?? 0], [7, 4], "the window to take")
            expect.equal(ended ?? "none", prepared["id"] as? String ?? "", "the end of it when the field closes")
            expect.isTrue((line["window"] as? [String: Any])?["number"] as? Int == 7, found: "\(line["window"] ?? "none")", expected: "the window with the question")
            elements = before.0
            empty()
            spin(0.8)
        }

        // Value: protects=while the microphone hears a talk no picture of the user's screen is taken; fails_when=speech over a terminal
        //   counts as a question that is being written, and the Bridge is told to take the window; seam=a made-up window
        //   no_claim=the question itself (hooks/side.test.ts)
        report.test("W466", "speech over a window with few elements has its list read and no picture taken") { expect in
            let before = (elements, lines("prepare").count, reads)
            elements = Array(elements.prefix(3))
            hud.beginSpoken(1)
            expect.equal(reach(within: 4) { reads > before.2 + 1 }, true, "the list is read, and again")
            expect.equal(lines("prepare").count, before.1, "lines that ask for a picture")
            now += 11
            spin(1.2)
            elements = before.0
            empty()
        }

        // Value: protects=in a terminal the pointer goes to the line that is meant, or nowhere; fails_when=it goes to where the line was
        //   before the text scrolled, over an app that came to the front meanwhile, or before anybody has looked again
        //   seam=two pictures of the check's own, and what the window server says of the window
        report.test("W458", "a place in a picture is pointed at only while it shows the same") { expect in
            let seen = picture("seen", stripeAt: 280), same = picture("same", stripeAt: 280), other = picture("other", stripeAt: 330)
            var taken: Date?, isThere = true
            stage.world.takenAt = { _ in taken }
            stage.world.isThere = { _, _ in lock.withLock { isThere } }
            stage.world.takeAgain = { _ in }
            func shot(_ now: String) -> [String: Any] { ["width": 800, "height": 600, "frame": [200, 100, 800, 600], "window": 7, "file": seen, "now": now] }
            func answers(_ question: String, _ now: String) -> [String] {
                let line = ask(question)
                bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@x400,290\n失敗した行です", picture: shot(now))
                reach(within: 4) { pass(0.05); return self.words.first?.hasSuffix("ません）") == true }
                return words
            }
            let line = ask("この行は？")
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "writing", "@x400,290\n失敗した", picture: shot(same))
            pass(0.3)
            let early = arrow == nil && words.isEmpty
            taken = Date()
            bridgeWrites(line["id"] as? String ?? "", rev: 2, "done", "@x400,290\n失敗した行です", picture: shot(same))
            reach(within: 4) { pass(0.05); return self.words.first == "失敗した行です" }
            let point = arrow?.point ?? .zero
            empty()
            taken = Date()
            let scrolled = answers("この行はどれ？", other), scrolledArrow = arrow == nil
            empty()
            taken = Date()
            lock.withLock { isThere = false }
            let covered = answers("この行はまだある？", same), coveredArrow = arrow == nil
            expect.equal(early, true, "nothing before the second picture is there")
            expect.isTrue(abs(point.x - 600) <= 4 && abs(point.y - 390) <= 4, found: "\(point)", expected: "about 600, 390")
            let gone = ["失敗した行です（今は画面にありません）"]
            expect.equal([scrolled, covered], [gone, gone], "after the text scrolled, and with another window in front")
            expect.equal([scrolledArrow, coveredArrow], [true, true], "without a pointer")
            empty()
        }

        // Value: protects=each place of an answer is right when the pointer gets there; fails_when=the second one is compared with a
        //   picture of some seconds ago, so that the pointer stands on another line of a log that goes on
        //   seam=as above, and the HUD's line for the Bridge
        report.test("W459", "before each further place in a picture the window is looked at again") { expect in
            let seen = picture("seen", stripeAt: 280), same = picture("same", stripeAt: 280)
            var taken = Date(), looks = 0
            stage.world.takenAt = { _ in taken }
            stage.world.isThere = { _, _ in true }
            stage.world.takeAgain = { _ in looks += 1; if looks == 1 { taken = Date() } }
            let line = ask("どことどこ？")
            let shot: [String: Any] = ["width": 800, "height": 600, "frame": [200, 100, 800, 600], "window": 7, "file": seen, "now": same]
            bridgeWrites(line["id"] as? String ?? "", rev: 1, "done", "@x100,290\n一つ目\n@x400,290\n二つ目\n@x600,290\n三つ目", picture: shot)
            reach(within: 4) { pass(0.05); return self.words == ["一つ目"] }
            let first = looks
            // The words are read; on the check's clock that is a moment, on the wall's the picture gets old
            spin(0.9)
            reach(within: 6) { pass(0.05); return self.words.last == "二つ目" }
            let second = (looks, words)
            spin(0.9)
            // Nobody takes the third one
            reach(within: 8) { pass(0.05); return self.words.last == "三つ目" }
            expect.equal([first, second.0], [0, 1], "asked for before the first and before the second place")
            expect.equal(second.1, ["一つ目", "二つ目"], "the words")
            expect.isTrue(words.count == 3 && looks == 2 && abs((arrow?.point.x ?? 0) - 600) < 5, found: "\(words), \(looks) looks, the pointer at \(arrow?.point ?? .zero)", expected: "the third words with the pointer still at the second place")
            empty()
        }
    }
}
