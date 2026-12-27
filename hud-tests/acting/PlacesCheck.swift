// Places in real windows (scripts/hud-acting-check --phase places, issue 321): four windows with fixed content, the lists and
// pictures the HUD makes of them, and where the Guide pointer goes for a real Claude's answers. In two runs, as Claude answers on
// the Mac and the windows are in the VM: the first writes what a question would carry, the second plays the answers and scores them.
import AppKit
import ApplicationServices
@testable import StatusHUD

extension ActingCheck {
    /// What a question about a window carries: for `scripts/side-live-check --places`.
    private struct Carried: Codable { let window: String, app: String, title: String, frame: [Double], words: String, isPicture: Bool, readMs: Double }
    private struct Place: Decodable { let window: String, question: String, targets: [[String]] }
    private struct Answer: Decodable { struct Size: Decodable { let width: Double, height: Double }; let question: String, text: String, picture: Size? }

    private static let apps = ["editor": "com.google.Chrome", "settings": "com.google.Chrome", "many": "com.google.Chrome", "typed": "com.google.Chrome", "textedit": "com.apple.TextEdit", "terminal": "com.apple.Terminal"]

    /// Bring one of the four windows to the front, always at one place and as big.
    private func show(_ window: String, from folder: String) -> NSRunningApplication? {
        let bundle = Self.apps[window] ?? "", opened = "\(stateDir)/places"
        try? FileManager.default.createDirectory(atPath: opened, withIntermediateDirectories: true)
        try? "A note about the shop\nwith two lines\n".write(toFile: "\(opened)/note.txt", atomically: true, encoding: .utf8)
        try? "#!/bin/sh\nprintf '\\\\033]0;places\\\\007'; clear; cat '\(folder)/log.txt'; sleep 600\n".replacingOccurrences(of: "\\\\", with: "\\").write(toFile: "\(opened)/log.command", atomically: true, encoding: .utf8)
        try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: "\(opened)/log.command")
        let file = ["editor": "\(folder)/editor.html", "settings": "\(folder)/settings.html", "textedit": "\(opened)/note.txt", "many": "\(opened)/many.html", "typed": "\(opened)/typed.html", "terminal": "\(opened)/log.command"][window] ?? ""
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        // A Chrome of the check's own: no bubble of the user's profile lies over the page
        let chrome = ["-na", "Google Chrome", "--args", "--user-data-dir=\(opened)/chrome", "--no-first-run", "--no-default-browser-check", "--check-for-update-interval=31536000", "file://\(file)"]
        task.arguments = bundle == "com.google.Chrome" ? chrome : ["-b", bundle, file]
        try? task.run()
        task.waitUntilExit()
        reach(within: 15) { NSWorkspace.shared.frontmostApplication?.bundleIdentifier == bundle }
        spin(3)
        guard let app = NSWorkspace.shared.frontmostApplication, app.bundleIdentifier == bundle else { return nil }
        let element = AXUIElementCreateApplication(app.processIdentifier)
        if let main = axValue(element, kAXMainWindowAttribute), CFGetTypeID(main) == AXUIElementGetTypeID() {
            var origin = CGPoint(x: 60, y: 90), size = CGSize(width: 1100, height: 800)
            if let place = AXValueCreate(.cgPoint, &origin) { AXUIElementSetAttributeValue(main as! AXUIElement, kAXPositionAttribute as CFString, place) }
            if let extent = AXValueCreate(.cgSize, &size) { AXUIElementSetAttributeValue(main as! AXUIElement, kAXSizeAttribute as CFString, extent) }
        }
        spin(1)
        // As the snapshot does it, until the page says what is on it
        for _ in 0..<12 {
            var isAsleep: Bool?
            hud.side.snapshot.refresh(app) { isAsleep = $0?.isAsleep ?? true }
            reach(within: 5) { isAsleep != nil }
            if isAsleep == false { break }
            spin(1)
        }
        // A bubble of Chrome about itself lies over the page's buttons
        for window in axValue(element, kAXWindowsAttribute) as? [AXUIElement] ?? [] where axValue(window, kAXMainAttribute) as? Bool != true { press("Close", in: window) }
        spin(1)
        return app
    }

    /// Press the first button with a name.
    private func press(_ name: String, in root: AXUIElement) {
        var queue = [root], next = 0
        while next < queue.count, next < 200 {
            let element = queue[next]
            next += 1
            if axValue(element, kAXRoleAttribute) as? String == kAXButtonRole, [kAXTitleAttribute, kAXDescriptionAttribute].contains(where: { axValue(element, $0) as? String == name }) {
                AXUIElementPerformAction(element, kAXPressAction as CFString)
                return
            }
            queue += axValue(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
        }
    }

    private func read(_ app: NSRunningApplication) -> (list: ElementList?, ms: Double) {
        var list: ElementList?, ms = 0.0, isDone = false
        DispatchQueue.global().async {
            // As the snapshot does it: the first read of a window is the slowest, and is done long before the question
            _ = ScreenElements.list(pid: app.processIdentifier, bundle: app.bundleIdentifier ?? "", pointer: CGPoint(x: 600, y: 450))
            let began = CFAbsoluteTimeGetCurrent()
            let read = ScreenElements.list(pid: app.processIdentifier, bundle: app.bundleIdentifier ?? "", pointer: CGPoint(x: 600, y: 450))
            let took = (CFAbsoluteTimeGetCurrent() - began) * 1000
            DispatchQueue.main.async { (list, ms, isDone) = (read, took, true) }
        }
        reach(within: 10) { isDone }
        return (list, ms)
    }

    /// A picture as the Bridge takes it (hooks/sidePicture.ts): its longest side has 1,568 pixels.
    private func picture(_ number: Int, _ path: String) {
        for (program, arguments) in [("/usr/sbin/screencapture", ["-x", "-o", "-l", "\(number)", "-t", "jpg", path]), ("/usr/bin/sips", ["-Z", "1568", path])] {
            let task = Process()
            task.executableURL = URL(fileURLWithPath: program)
            task.arguments = arguments
            task.standardOutput = FileHandle.nullDevice
            try? task.run()
            task.waitUntilExit()
        }
    }

    /// The first run: write what a question about each window would carry, and a picture where the list says too little.
    func writePlaces(from folder: String, to out: String) {
        try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
        var all: [Carried] = []
        for window in ["editor", "settings", "textedit", "terminal"] {
            // Value: protects=the list of a real window is there and says what is in it; fails_when=an app tells nothing, or a read takes
            //   longer than a question waits for; seam=the VM's own apps
            report.test("L-\(window)", "the list of a real window is read in time") { expect in
                guard let app = self.show(window, from: folder), case let (list?, ms) = self.read(app) else { expect.equal("no list", "a list", window); return }
                all.append(Carried(window: window, app: app.localizedName ?? "", title: list.stamp.title, frame: [list.stamp.frame.minX, list.stamp.frame.minY, list.stamp.frame.width, list.stamp.frame.height].map { Double($0) },
                                   words: list.words, isPicture: list.needsPicture, readMs: ms))
                print(String(format: "  · %@: %d elements in %.0f ms, picture %@", window, list.elements.count, ms, "\(list.needsPicture)"))
                expect.isTrue(ms <= 300 && !list.menus.isEmpty, found: "\(ms) ms, \(list.menus.count) menu items", expected: "250 ms and the menus")
                if list.needsPicture { self.picture(list.stamp.number, "\(out)/\(window).jpg") }
            }
        }
        // Value: protects=issue 321, its third criterion: a window with a thousand elements costs no question its time and does not
        //   fill the prompt; fails_when=the read goes on to the end, or the copy is not told that there is more; seam=a page in Chrome
        report.test("L-many", "of a window with 1,000 buttons 400 are listed in a quarter of a second, and the list says so") { expect in
            let page = "<!doctype html><title>many</title>" + (1...1000).map { "<button>Order \($0)</button>" }.joined(separator: " ")
            try? page.write(toFile: "\(stateDir)/places/many.html", atomically: true, encoding: .utf8)
            guard let app = self.show("many", from: folder), case let (list?, ms) = self.read(app) else { expect.equal("no list", "a list", "many"); return }
            print(String(format: "  · many: %d elements in %.0f ms", list.elements.count, ms))
            expect.equal([list.elements.count, list.isCut ? 1 : 0], [400, 1], "lines, and that it was cut")
            expect.isTrue(ms <= 300 && list.words.contains("(The window has more than this list.)"), found: "\(ms) ms", expected: "about 250 ms and the line that says so")
        }
        // Value: protects=what the user typed into a page's field stays on this Mac; fails_when=the words of an editor are read as a text of
        //   the page, and go to the model with the list; seam=a page in Chrome; no_claim=a picture, which shows the field (issue 321)
        report.test("L-typed", "the words in the fields of a page are not listed, and the fields are") { expect in
            let page = "<!doctype html><title>typed</title><p>Shipping</p><input aria-label='Name' value='typed-one'> <textarea aria-label='Memo'>typed-two</textarea>"
                + "<div contenteditable role='textbox' aria-label='Message'>typed-three <b>typed-four</b></div>" + (1...20).map { "<button>Order \($0)</button>" }.joined(separator: " ")
            try? page.write(toFile: "\(stateDir)/places/typed.html", atomically: true, encoding: .utf8)
            guard let app = self.show("typed", from: folder), case let (list?, _) = self.read(app) else { expect.equal("no list", "a list", "typed"); return }
            expect.isTrue(!list.words.contains("typed-"), found: list.words, expected: "nothing that stands in a field")
            expect.equal(["Shipping", "\"Name\"", "\"Memo\"", "\"Message\""].filter { !list.words.contains($0) }, [], "missing: the page's own text and its fields")
        }
        try? JSONEncoder().encode(all).write(to: URL(fileURLWithPath: "\(out)/carried.json"))
    }

    /// How many menus are open on the display, whichever app's.
    private func openMenus() -> Int {
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
        return windows.filter { ($0[kCGWindowLayer as String] as? NSNumber)?.int32Value == CGWindowLevelForKey(.popUpMenuWindow) }.count
    }

    // MARK: scoring

    /// Where a target is, found without the list: by its role and name, by its menu, or by the line of the terminal.
    private func frame(_ target: [String], pid: pid_t) -> CGRect? {
        guard target.count == 2 else { return nil }
        let app = AXUIElementCreateApplication(pid)
        func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? { axValue(element, name) }
        func frame(_ element: AXUIElement) -> CGRect? {
            var origin = CGPoint.zero, size = CGSize.zero
            guard let position = attribute(element, kAXPositionAttribute), let extent = attribute(element, kAXSizeAttribute) else { return nil }
            AXValueGetValue(position as! AXValue, .cgPoint, &origin)
            AXValueGetValue(extent as! AXValue, .cgSize, &size)
            return CGRect(origin: origin, size: size)
        }
        let root = target[0] == "menu" ? attribute(app, kAXMenuBarAttribute) : attribute(app, kAXMainWindowAttribute)
        guard let root, CFGetTypeID(root) == AXUIElementGetTypeID() else { return nil }
        var stack = [root as! AXUIElement], count = 0
        while let element = stack.popLast(), count < 4000 {
            count += 1
            let role = attribute(element, kAXRoleAttribute) as? String ?? ""
            if target[0] == "line" {
                // A terminal says where a piece of its text stands
                if role == kAXTextAreaRole, let text = attribute(element, kAXValueAttribute) as? String {
                    let found = (text as NSString).range(of: target[1], options: .backwards)
                    guard found.location != NSNotFound else { return nil }
                    var range = CFRange(location: found.location, length: found.length), bounds: AnyObject?
                    guard let asked = AXValueCreate(.cfRange, &range), AXUIElementCopyParameterizedAttributeValue(element, kAXBoundsForRangeParameterizedAttribute as CFString, asked, &bounds) == .success, let bounds else { return nil }
                    var rect = CGRect.zero
                    guard AXValueGetValue(bounds as! AXValue, .cgRect, &rect), let whole = frame(element) else { return nil }
                    // The line is meant, wherever along it the pointer rests
                    return CGRect(x: whole.minX, y: rect.minY, width: whole.width, height: rect.height)
                }
            } else {
                let names = [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute].compactMap { attribute(element, $0) as? String }
                let word = target[0] == "menu" ? "menubaritem" : ScreenElementsRule.role(role, subrole: attribute(element, kAXSubroleAttribute) as? String ?? "")
                let isRole = target[0] == "menu" ? role == kAXMenuBarItemRole : word == target[0]
                if isRole, names.contains(target[1]) { return frame(element) }
                if role == kAXMenuBarItemRole { continue }
            }
            stack += (attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []).reversed()
        }
        return nil
    }

    /// The second run: play the answers over the same windows, and look where the Guide pointer rests.
    func scorePlaces(from folder: String, answers path: String) {
        guard let places = FileManager.default.contents(atPath: "\(folder)/questions.json").flatMap({ try? JSONDecoder().decode([Place].self, from: $0) }),
              let answers = FileManager.default.contents(atPath: "\(path)/answers.json").flatMap({ try? JSONDecoder().decode([Answer].self, from: $0) }),
              let carried = FileManager.default.contents(atPath: "\(path)/carried.json").flatMap({ try? JSONDecoder().decode([Carried].self, from: $0) }) else {
            report.test("L0", "the answers can be read") { $0.equal(path, "a folder of scripts/side-live-check --places", "the folder") }
            return
        }
        var wrong: [String] = [], count = 0, stops: [(question: String, share: CGFloat)] = []
        for before in carried {
            guard let app = show(before.window, from: folder), case let (list?, _) = read(app) else { wrong.append("\(before.window): no window"); continue }
            // The refs of the answers are those of the first run's list
            report.test("M-\(before.window)", "the window shows what it showed in the first run") { expect in
                // An app's Window menu names its windows, so only the refs that an answer uses have to be the same ones
                func line(_ ref: String, _ words: String) -> String? { words.components(separatedBy: "\n").first { $0.hasPrefix("\(ref) ") }.map { $0.split(separator: "\"").prefix(2).joined() } }
                let used = answers.filter { answer in places.contains { $0.question == answer.question && $0.window == before.window } }
                    .flatMap { $0.text.components(separatedBy: "\n") }.filter { $0.hasPrefix("@e") || $0.hasPrefix("@m") }
                let changed = used.filter { line($0, before.words) != line($0, list.words) }
                expect.equal(changed, [], "refs that stand for something else now")
            }
            let menus = openMenus(), pointer = CGEvent(source: nil)?.location, front = NSWorkspace.shared.frontmostApplication?.processIdentifier
            for place in places where place.window == before.window {
                count += 1
                guard let answer = answers.first(where: { $0.question == place.question }) else { wrong.append("\(place.question): no answer"); continue }
                var shot: AnnotationShot?
                if let size = answer.picture {
                    let now = "\(stateDir)/places/now.jpg"
                    picture(list.stamp.number, now)
                    let frame = list.stamp.frame
                    shot = AnnotationShot(width: size.width, height: size.height, frame: [frame.minX, frame.minY, frame.width, frame.height].map { Double($0) })
                    // The picture that the model saw, and one of now
                    shot?.file = "\(path)/\(before.window).jpg"
                    shot?.now = now
                    shot?.window = list.stamp.number
                    // The Bridge does it on the Mac of the user
                    hud.annotations.world.takeAgain = { _ in self.picture(list.stamp.number, now) }
                }
                let id = "place-\(count)"
                hud.side.keep(list, for: id)
                // Of a page as it lies there now: what was scrolled to for the question before may be in view already
                let wasHidden = place.targets.compactMap { self.frame($0, pid: app.processIdentifier) }.first.map { $0.height <= 2 } == true
                hud.annotations.wait(id: id, at: CGPoint(x: 600, y: 900), underStop: false)
                hud.annotations.answer(id: id, text: answer.text, isWhole: true, shot: shot)
                // Where the first place is, once its words are there: the next one may lie elsewhere on the page
                var first: (point: CGPoint, frames: [CGRect])?
                let parts = AnnotationScript.parse(answer.text, isWhole: true).parts.count
                reach(within: 12) {
                    let blocks = views(AnnotationView.self, in: self.hud.annotations.panel.contentView).filter { !$0.isHidden && !$0.isLeaving && !$0.written.isEmpty }
                    if first == nil, !blocks.isEmpty, parts > 1 {
                        spin(0.8)
                        let arrow = views(GuidePointerView.self, in: self.hud.annotations.panel.contentView).last { !$0.isHidden }
                        first = (arrow?.point ?? .zero, place.targets.compactMap { self.frame($0, pid: app.processIdentifier) })
                    }
                    return blocks.count >= min(parts, 3)
                }
                spin(1.2)
                let point = views(GuidePointerView.self, in: hud.annotations.panel.contentView).last { !$0.isHidden }?.point
                let frames = place.targets.compactMap { self.frame($0, pid: app.processIdentifier) }
                func lies(_ point: CGPoint?, in frames: [CGRect]) -> Bool { point.map { point in frames.contains { $0.insetBy(dx: -4, dy: -4).contains(point) } } == true }
                // Of several places one is the answer: what to do before or after it is one too
                let isRight = lies(point, in: frames) || lies(first?.point, in: first?.frames ?? [])
                print("  \(isRight ? "✓" : "✗") \(place.window): \(place.question) → \(answer.text.replacingOccurrences(of: "\n", with: " / ")) | pointer \(point.map { "\(Int($0.x)),\(Int($0.y))" } ?? "none") | target \(frames.first.map { "\($0)" } ?? "not found")")
                if !isRight { wrong.append(place.question) }
                if place.window == "settings", wasHidden, let frame = (first?.frames ?? frames).first { stops.append((place.question, (frame.midY - 177) / (list.stamp.frame.maxY - 177))) }
                hud.annotations.clear(also: true)
                reach(within: 3) { self.hud.annotations.isEmpty }
            }
            // Value: protects=issue 321, its fourth criterion: a question moves nothing of the user's; fails_when=the pointer, the app in
            //   front or a menu is another one after the answers; no_claim=a wheel turn in a browser, which carries the pointer back
            report.test("N-\(before.window)", "the user's pointer and the app in front stay as they were") { expect in
                let after = CGEvent(source: nil)?.location ?? .zero
                expect.isTrue(pointer.map { hypot($0.x - after.x, $0.y - after.y) < 3 } == true, found: "\(after)", expected: "\(pointer ?? .zero)")
                expect.equal(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0, front ?? 0, "the app in front")
                expect.equal(self.openMenus(), menus, "menus that are open")
            }
        }
        // Value: protects=issue 321, its fifth criterion: what lies below comes to the middle, where the user looks; fails_when=a
        //   button without a text of its own is taken for one a line further down; seam=Chrome, two elements in the middle of a page
        report.test("L2", "an element below the visible part of a page is scrolled to its middle") { expect in
            // The last two of the page cannot come to its middle
            let inMiddle = stops.filter { $0.question.contains("音") || $0.question.contains("税") }
            print("  · scrolled to \(inMiddle.map { "\(Int($0.share * 100)) %" }.joined(separator: ", "))")
            expect.isTrue(!inMiddle.isEmpty && inMiddle.allSatisfy { $0.share >= 0.4 && $0.share <= 0.6 }, found: "\(inMiddle)", expected: "between 40 and 60 %")
        }
        // Value: protects=issue 321: the pointer goes where the user asked for; fails_when=more than two of twenty places are wrong
        //   seam=a real Claude's answers, real windows; no_claim=other apps
        report.test("L1", "the Guide pointer rests on what was asked for") { expect in
            print("  · \(count - wrong.count) of \(count) places are right")
            expect.isTrue(count >= 20 && wrong.count <= 2, found: "\(wrong.count) of \(count) wrong: \(wrong.joined(separator: ", "))", expected: "two of twenty at most")
        }
    }
}
