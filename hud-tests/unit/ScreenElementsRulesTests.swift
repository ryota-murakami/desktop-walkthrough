// Unit tests of hud/ScreenElementsRules.swift (U640 to U649, issue 321): what of a window goes into the list, how its lines read,
// and when a picture has to help.
import Foundation

private typealias Rule = ScreenElementsRule

private func element(_ role: String, _ name: String, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat = 80, _ height: CGFloat = 20, _ view: ListedElement.View = .inView) -> ListedElement {
    ListedElement(role: role, name: name, frame: CGRect(x: x, y: y, width: width, height: height), view: view)
}

func screenElementsRulesTests(_ report: TestReport) {
    // Value: protects=the model reads what people see: a word for each role, and a name; fails_when=a tab is a radio button, or an
    //   element without a name takes a line
    report.test("U640", "an element has the role and the name people would give it") { expect in
        let roles = [("AXRadioButton", "AXTabButton"), ("AXRow", "AXOutlineRow"), ("AXStaticText", ""), ("AXButton", ""), ("AXTextField", "AXSearchField")]
        expect.equal(roles.map { Rule.role($0.0, subrole: $0.1) }, ["tab", "treeitem", "text", "button", "searchfield"], "the roles")
        expect.equal(Rule.name(role: "AXButton", title: "", description: "Split editor\nright", help: "Splits", value: "1"), "Split editor right", "a description in one line")
        expect.equal(Rule.name(role: "AXStaticText", title: "", description: "", help: "", value: String(repeating: "あ", count: 70)), String(repeating: "あ", count: 60) + "…", "a long text")
        expect.equal(Rule.name(role: "AXImage", title: "", description: " ", help: "", value: "x"), nil, "nothing to call it by")
        expect.equal(Rule.name(role: "AXRadioButton", title: "", description: "retry.ts - Memory usage - 32.8 MB", help: "", value: ""), "retry.ts", "a tab of Chrome, whose memory changes by the second")
        expect.equal(Rule.lasting("retry.ts - High memory usage - 1.2 GB"), "retry.ts", "a tab that uses much of it")
        expect.equal([Rule.windowButton("AXFullScreenButton"), Rule.windowButton("AXTabButton")], ["Full screen", nil], "the window's own buttons")
    }

    // Value: protects=what the user typed stays on this Mac; fails_when=a field's content goes to the model as its name
    report.test("U641", "a text field is named and never quoted") { expect in
        for role in ["AXTextField", "AXTextArea", "AXComboBox"] {
            expect.equal(Rule.name(role: role, title: "", description: "Password", help: "", value: "hunter2"), "Password", "\(role) with a name")
            expect.equal(Rule.name(role: role, title: "", description: "", help: "", value: "hunter2"), nil, "\(role) without one")
        }
    }

    // Value: protects=an element that can be scrolled to is told from one that cannot; fails_when=what is cut off for good is on the
    //   list, or what a browser says of things out of view (no height, at the edge) reads as in view
    report.test("U642", "what is out of view says on which side, and what nothing brings into view is left out") { expect in
        let shown = CGRect(x: 0, y: 100, width: 800, height: 600)
        func view(_ x: CGFloat, _ y: CGFloat, _ height: CGFloat = 20, scrolls: Bool = true) -> ListedElement.View? {
            Rule.view(of: CGRect(x: x, y: y, width: 100, height: height), in: shown, scrolls: scrolls)
        }
        expect.equal([view(10, 200), view(10, 690), view(10, 900), view(10, 20), view(10, 699, 1), view(10, 100, 0)], [.inView, .inView, .below, .above, .below, .above], "inside, half out, below, above, cut at each edge")
        expect.equal([view(900, 200), view(10, 900, scrolls: false)], [nil, nil], "to the side, and in a window that does not scroll")
    }

    // Value: protects=a window with a thousand elements still fits, with what the user can press near them; fails_when=the list ends in
    //   the middle of the toolbar because text came first
    report.test("U643", "of too many elements the ones to press near the pointer stay, in the order of reading") { expect in
        var all = (0..<900).map { element("text", "t\($0)", CGFloat($0 % 30) * 40, CGFloat($0 / 30) * 30, 30, 20) }
        all.append(element("heading", "Title", 10, 2000))
        all += (0..<60).map { element("button", "b\($0)", CGFloat($0) * 20, 1500, 18, 18) }
        let kept = Rule.kept(all, pointer: CGPoint(x: 0, y: 0), most: 100)
        let names = kept.indices.map { all[$0].name }
        expect.equal([names.count, names.filter { $0.hasPrefix("b") }.count], [100, 60], "lines, and the buttons among them")
        expect.isTrue(kept.isCut && names.contains("Title") && names.first == "t0" && !names.contains("t899"), found: "\(names.prefix(3)) … cut \(kept.isCut)", expected: "the heading, the nearest texts, and that it was cut")
        expect.equal(Rule.kept(Array(all.prefix(50)), pointer: .zero, most: 100).isCut, false, "a small one")
    }

    // Value: protects=a list never goes along for another tab, and is not thrown away for a clock on the page; fails_when=two tabs of
    //   one title count as one window, or a name that changes makes every list too old
    report.test("U680", "a window is the same by its address, and without one by what is in it") { expect in
        let page = WindowStamp(number: 7, title: "localhost", frame: CGRect(x: 0, y: 0, width: 800, height: 600), address: "http://localhost/a", names: ["10:24"])
        var other = page, plain = page
        other.names = ["10:25"]
        expect.equal(page.isSame(as: other), true, "a page whose clock went on")
        other.address = "http://localhost/b"
        expect.equal([page.isSame(as: other), page.isSame(as: nil)], [false, false], "another tab, and no window")
        other = page
        other.title = "Orders"
        expect.equal(page.isSame(as: other), false, "a page that became another one at its address")
        plain.address = ""
        var changed = plain
        changed.names = ["Save"]
        expect.equal([plain.isSame(as: plain), plain.isSame(as: changed)], [true, false], "without an address")
        // A terminal without an address, while a program works in it
        var before = plain, after = plain
        (before.title, before.names) = ("✳ fix the discount", ["Run", "retry.ts", "✳ 11 s"])
        (after.title, after.names) = ("⠂ fix the discount", ["Run", "retry.ts", "⠂ 12 s"])
        expect.equal(before.isSame(as: after), true, "a sign that turns in the title, and a clock")
        after.title = "✳ write the tests"
        expect.equal(before.isSame(as: after), false, "another tab of the terminal")
        after.title = "✳ fix/the discount"
        expect.equal(before.isSame(as: after), false, "a title that differs by a sign within it")
        after = before
        after.names[1] = "other.ts"
        expect.equal(before.isSame(as: after), false, "another file under one title")
        after.names[1] = "retry2.ts"
        before.names[1] = "retry1.ts"
        expect.equal(before.isSame(as: after), false, "a file with another number")
        after.names = before.names.map { $0 == "✳ 11 s" ? "✳ 1m 02 s" : $0 }
        before.names[2] = "✳ 1m 01 s"
        expect.equal(before.isSame(as: after), true, "minutes and seconds")
        (before.title, after.title) = (".env", "env")
        expect.equal(before.isSame(as: after), false, "a file whose name begins with a dot")
        (before.title, after.title) = ("🔒 Notes", "Notes")
        expect.equal(before.isSame(as: after), false, "a sign that does not turn")
    }

    // Value: protects=what the user typed stays on this Mac, also where a page makes elements of it; fails_when=the words of an
    //   editor in a page are listed as texts; seam=none; no_claim=what a browser makes of a field (the check of places, L-many)
    report.test("U682", "in a field only what can be pressed is listed") { expect in
        expect.equal(["text", "heading", "link", "button"].map { Rule.isListed($0, inField: true) }, [false, false, false, true], "in a field")
        expect.equal(Rule.isListed("text", inField: false), true, "beside one")
        expect.equal(["textfield", "textarea", "combobox", "searchfield"].allSatisfy { Rule.fields.contains($0) }, true, "the fields")
    }

    // Value: protects=label and control of one row stay together where a browser gives all of them one place; fails_when=what is
    //   out of view is sorted by its false places
    report.test("U644", "what is out of view keeps the page's own order") { expect in
        let all = [element("text", "Theme", 234, 1007, 40, 1, .below), element("button", "Theme on", 919, 1007, 40, 1, .below), element("text", "Font", 234, 1007, 40, 1, .below), element("button", "Save", 10, 500)]
        expect.equal(Rule.kept(all, pointer: .zero).indices, [3, 0, 1, 2], "the order")
        let row = [element("button", "c", 300, 100), element("button", "b", 200, 103), element("button", "a", 100, 106), element("text", "top", 500, 40, 10, 10, .above)]
        expect.equal(Rule.kept(row, pointer: .zero).indices.map { row[$0].name }, ["top", "b", "c", "a"], "a row takes what begins within four points of its first element")
    }

    // Value: protects=the refs that the answer uses and the lines that carry them; fails_when=a quote in a name ends it early, or the
    //   model is not told that there is more
    report.test("U645", "the lists read as the copy is told they do") { expect in
        var bar = element("tabgroup", "Open files", 300, 40, 800, 35)
        bar.isGroup = true
        let elements = [bar, element("tab", "retry.ts", 308, 40, 120, 35), element("treeitem", "a \"b\"", 60.4, 460, 240, 22, .below)]
        let menus = [ListedMenuItem(path: ["View", "Appearance", "Panel"], shortcut: "⌘J"), ListedMenuItem(path: ["File", "Share…"], shortcut: "")]
        expect.equal(Rule.words(elements: elements, isCut: true, menus: menus), """
        Elements of the front window (ref role "name" x,y,w,h; ^ or v: out of view above or below; - for a group: point at what is in it)
        - tabgroup "Open files" 300,40,800,35
        @e2 tab "retry.ts" 308,40,120,35
        @e3 treeitem "a 'b'" 60,460,240,22 v
        (The window has more than this list.)
        Menu items (ref "path" shortcut)
        @m1 "View ▸ Appearance ▸ Panel" ⌘J
        @m2 "File ▸ Share…"
        """, "both lists")
        expect.equal(Rule.words(elements: nil, isCut: false, menus: []), "The list of elements is not there.", "a window that could not be read in time")
    }

    // Value: protects=the names of the user's documents stay out of the prompt, and the refs of a list do not shift with them
    //   fails_when=Open Recent is listed, or an ordinary item is taken for it
    report.test("U681", "a menu of what was opened last is not listed") { expect in
        let titles = ["Open Recent", "Recent Files", "Recently Closed", "最近使った項目を開く", "Open…", "Recenter", "Revert To"]
        expect.equal(titles.map { Rule.isRecent($0) }, [true, true, true, true, false, false, false], titles.joined(separator: ", "))
    }

    // Value: protects=the shortcut the user is told is the one to press; fails_when=a modifier is missing or one too many
    report.test("U646", "a shortcut reads as the menu draws it") { expect in
        let all = [Rule.shortcut(key: "j", modifiers: 0, glyph: nil), Rule.shortcut(key: "p", modifiers: 1, glyph: nil), Rule.shortcut(key: "I", modifiers: 2, glyph: nil),
                   Rule.shortcut(key: "F", modifiers: 4, glyph: nil), Rule.shortcut(key: "", modifiers: 1, glyph: 23), Rule.shortcut(key: "", modifiers: 8, glyph: 115),
                   Rule.shortcut(key: "E", modifiers: 24, glyph: nil), Rule.shortcut(key: "", modifiers: 0, glyph: nil)]
        expect.equal(all, ["⌘J", "⇧⌘P", "⌥⌘I", "⌃⌘F", "⇧⌘⌫", "F5", "🌐E", ""], "the signs")
    }

    // Value: protects=a terminal and a window that says nothing get a picture, and no other does: it costs time; fails_when=the copy
    //   guesses at a terminal's text, or every question waits for a picture
    report.test("U647", "a picture goes along where the list says too little") { expect in
        expect.equal([Rule.needsPicture(elements: 14, app: "com.apple.TextEdit"), Rule.needsPicture(elements: 15, app: "com.apple.TextEdit"), Rule.needsPicture(elements: 35, app: "com.apple.Terminal")],
                     [true, false, true], "14 elements, 15, a terminal with 35")
    }

    // Value: protects=the pointer goes into a terminal only while the line is still there; fails_when=a scrolled text counts as the
    //   same, or a second picture of the same text as another one
    report.test("U648", "a place that shows something else is told from the noise of a JPEG") { expect in
        let before = (0..<7680).map { UInt8($0 % 11 < 3 ? 220 : 20) }
        let noise = before.map { UInt8(clamping: Int($0) + ($0 > 100 ? -30 : 30)) }
        let scrolled = (0..<7680).map { UInt8(($0 + 5) % 11 < 3 ? 220 : 20) }
        expect.equal(Rule.change(before, noise), 0, "the same text")
        expect.isTrue(Rule.change(before, scrolled) > Rule.mostChange, found: "\(Rule.change(before, scrolled))", expected: "more than \(Rule.mostChange)")
        expect.equal(Rule.change(before, []), 1, "a picture that cannot be read")
    }

    // Value: protects=a pixel of the picture is the right point of the display; fails_when=a picture that was made smaller sends the
    //   pointer to a fraction of the way
    report.test("U649", "a pixel of a picture is a point in the window it was taken of") { expect in
        let shot = AnnotationShot(width: 1568, height: 980, frame: [100, 50, 1960, 1225])
        expect.equal(shot.point(CGPoint(x: 784, y: 490)), CGPoint(x: 1080, y: 662.5), "its middle")
        expect.equal(shot.point(CGPoint(x: 1569, y: 1)), nil, "beside it")
    }
}
