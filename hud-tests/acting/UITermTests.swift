// The UI term label (W500 to W504, W518 and W520, issues 356 and 362; W519 stands with the Annotations): the real label on the real surfaces, with a pointer, a mouse and a clock of the
// check. What only the window server does with a real pointer is in scripts/hud-mirror-pointer-check (P29, P30).
import AppKit
import WebKit
@testable import StatusHUD

extension ActingCheck {
    private var label: UITermLabel { hud.uiTermLabel }

    /// The middle of a view on the screen.
    private func middle(of view: NSView) -> NSPoint {
        guard let window = view.window else { return .zero }
        let frame = window.convertToScreen(view.convert(view.bounds, to: nil))
        return NSPoint(x: frame.midX, y: frame.midY)
    }

    /// Rest the pointer at a place and read the label once it says something, or nil after a second and a half without one.
    func rest(at place: NSPoint, clicks: UInt32 = 0) -> UITermFound? {
        label.pointer = { place }
        label.counts = { (clicks, 0) }
        // The label of the place before goes first
        reach(within: 1) { self.label.shown == nil }
        reach(within: 1.5) { self.label.shown != nil }
        return label.shown
    }

    /// Turn the setting on with nothing of the Mac's own pointer in the check, and everything back at the end.
    func withUITerms(_ body: () -> Void) {
        let real = (label.pointer, label.isHeld, label.counts)
        label.pointer = { NSPoint(x: -5000, y: -5000) }
        label.isHeld = { false }
        label.counts = { (0, 0) }
        settings.set(UITermRule.setting, 1)
        defer {
            settings.set(UITermRule.setting, 0)
            (label.pointer, label.isHeld, label.counts) = real
        }
        body()
    }

    /// Ask a page for the middle of an element, in the screen's coordinates.
    private func middle(of selector: String, in web: WKWebView) -> NSPoint? {
        var rect: NSRect?
        web.evaluateJavaScript("(() => { const r = document.querySelector('\(selector)')?.getBoundingClientRect(); return r ? [r.left, r.top, r.width, r.height] : null })()") { value, _ in
            if let r = value as? [Double] { rect = NSRect(x: r[0], y: r[1], width: r[2], height: r[3]) }
        }
        reach(within: 5) { rect != nil }
        guard let rect, let window = web.window else { return nil }
        let zoom = web.pageZoom
        return window.convertPoint(toScreen: web.convert(NSPoint(x: rect.midX * zoom, y: web.isFlipped ? rect.midY * zoom : web.bounds.height - rect.midY * zoom), to: nil))
    }

    /// Where the Menu bar item's icon is, once macOS has put it there: its window starts at another place.
    private func iconPlace(on screen: NSScreen) -> NSRect {
        var last = NSRect.zero, since = Date()
        reach(within: 6) {
            let now = self.hud.menuBarItem.button?.window?.frame ?? .zero
            if now != last { (last, since) = (now, Date()) }
            // At the top of the screen, and there for half a second
            return now.maxY > screen.frame.maxY - 8 && now.minX > 0 && -since.timeIntervalSinceNow > 0.5
        }
        return last
    }

    func phaseUITerm() {
        guard let screen = NSScreen.main else { return }
        Session.stop(false)
        Session.endAct()
        clearNotes()
        try? FileManager.default.removeItem(atPath: dialogPath)
        hud.refresh()
        finishFade()

        // Value: protects=issue 356: off as installed; on, a pointer that rests on a button of the Status bar gets its name
        //   and what a press does in one label, and no tooltip of macOS beside it; off again everything is as before;
        //   fails_when=the label comes without the setting, names another part, leaves the tooltip, or keeps it for good;
        //   seam=the pointer, the mouse and the setting; no_claim=what AppKit draws for a tooltip (P30)
        report.test("W500", "with show UI term on hover on, a button of the Status bar gets its name and its help in one label, and its tooltip back when it is off") { expect in
            let button = hud.explainerButton, place = middle(of: hud.explainerButton)
            // Act: off, on, away, off again
            label.pointer = { place }
            let installed = settings.isOn(UITermRule.setting)
            spin(0.6)
            let whileOff = (label.shown, button.toolTip)
            var found: UITermFound?, whileOn: String?, frame = NSRect.zero, visible = false, away = false
            withUITerms {
                found = self.rest(at: place)
                (whileOn, frame, visible) = (button.toolTip, self.label.panel.frame, self.label.panel.isVisible)
                self.label.pointer = { NSPoint(x: place.x, y: place.y - 400) }
                away = reach { !self.label.panel.isVisible }
            }
            // Assert
            expect.equal(installed, false, "the setting as installed")
            expect.equal(whileOff.0, nil, "the label while it is off")
            expect.equal(whileOff.1, "Explainer を表示／隠す", "the tooltip while it is off")
            expect.equal(found?.words, "Status bar › Explainer button", "the first line")
            expect.equal(found?.help, "Explainer を表示／隠す", "the second line")
            expect.equal(whileOn, nil, "the tooltip while it is on")
            expect.equal(visible && hud.usableFrame(of: screen).contains(frame), true, "the whole label is on the screen")
            expect.equal(label.panel.ignoresMouseEvents, true, "clicks go through the label")
            expect.equal(away, true, "it goes with the pointer")
            expect.equal(button.toolTip, "Explainer を表示／隠す", "the tooltip after")
        }

        // Value: protects=issue 356: a control of the HUD without a name in GLOSSARY.md fails here, so that a new button gets
        //   one; fails_when=a button, a grip or an edge says only which surface it is on; seam=the views of the surfaces;
        //   no_claim=the parts of the pages (W503), and that a name fits its part
        report.test("W501", "every control of the Status bar, the Mirror, the Explainer, a Note, a Code preview, the Dialog and the Settings card has a name of its own") { expect in
            // Arrange: a Dialog with every kind of button
            let question: [String: Any] = ["id": "term-card", "text": "消しますか？", "ok": "消す", "no": "やめる", "icon": "❓", "buttons": ["読んでいます"], "read": false]
            try? JSONSerialization.data(withJSONObject: question).write(to: URL(fileURLWithPath: dialogPath), options: .atomic)
            reach { self.hud.dialog.panel.isVisible }
            hud.settingsCard.list.window?.contentView?.layoutSubtreeIfNeeded()
            let header = NoteHeader(id: "term")
            let preview = CodePreviewPanel()
            let roots: [(String, NSView?)] = [
                ("Status bar", hud.panel.contentView), ("Mirror", hud.mirror.contentView), ("Explainer", hud.explainer.panel.contentView),
                // The controls of a Note are those of its rows' headers
                ("Note", header), ("Code preview", preview.panel.contentView),
                ("Dialog", hud.dialog.panel.contentView), ("Settings card", hud.settingsCard.list.window?.contentView),
            ]
            // Act
            var counts: [Int] = [], without: [String] = []
            for (name, root) in roots {
                let controls = views(NSView.self, in: root).filter { view in
                    view is HoverCursorView || view is ShortcutRecorder || view is NSButton || view is NSSlider || view is HUDSwitch
                }.filter { !($0 is NSScroller) && !($0 is InputSurface) && !($0 is NSVisualEffectView) }
                counts.append(controls.count)
                for control in controls {
                    // Its own name, or that of a part around it: not the surface's
                    let terms = sequence(first: control, next: \.superview).compactMap(\.uiTerm)
                    if terms.isEmpty || (terms.count == 1 && name != "Note") { without.append("\(name): \(type(of: control)) \(control.accessibilityLabel() ?? "")") }
                }
            }
            try? FileManager.default.removeItem(atPath: dialogPath)
            hud.refresh()
            // Assert
            expect.equal(without, [], "controls without a name of their own")
            expect.isTrue(counts.allSatisfy { $0 > 0 } && counts[0] >= 10 && counts[6] >= 40, found: "\(counts) controls", expected: "some on every surface, 10 on the Status bar, 40 on the Settings card")
        }

        // Value: protects=issue 356: the surfaces that let every click through have a name too, each only where it draws;
        //   fails_when=the finder asks for the window that takes a click, or a window as large as the display names itself
        //   everywhere; seam=the files a session writes, and Dimming's list of windows; no_claim=a real click through them (P29)
        report.test("W502", "surfaces that let clicks through are named where they draw: the Screen border, a Key display, Dimming under what lies on it") { expect in
            let realWindows = hud.dimming.windows, realLanding = hud.dimming.landsOnHUD
            defer { (hud.dimming.windows, hud.dimming.landsOnHUD) = (realWindows, realLanding) }
            let before = ["mirror.visible", "explain.visible"].map { ($0, settings.value($0)) }
            defer { for (id, value) in before { settings.set(id, value) } }
            settings.set("mirror.visible", 1)
            // A page left open lies over the middle of a small display
            settings.set("explain.visible", 0)
            hud.refresh()
            reach { !self.hud.explainer.panel.isVisible }
            let empty = NSPoint(x: screen.frame.midX, y: screen.frame.minY + 200)
            var border: String?, inside: String?, keys: String?, dark: String?, lit: String?, onMirror: String?
            withUITerms {
                // Act: the agent has the Mac
                Session.busy(true, turnId: "term")
                Session.act(turnId: "term")
                self.hud.refresh()
                self.finishFade()
                border = self.rest(at: NSPoint(x: screen.frame.minX + 1, y: screen.frame.midY))?.words
                inside = self.rest(at: empty)?.words
                Session.endAct()
                Session.busy(false)
                self.hud.refresh()
                self.finishFade()
                // Act: a key the agent sends
                settings.set("keycast.show", 1)
                // The display goes on from the byte it stopped at: a file as long as the one before would hold no news
                try? FileManager.default.removeItem(atPath: keyCastPath)
                self.hud.keyDisplay.poll(avoiding: nil)
                try? "\(Date().timeIntervalSince1970)\tcmd+v\n".write(toFile: keyCastPath, atomically: true, encoding: .utf8)
                reach { self.hud.keyDisplay.panel.isVisible }
                keys = self.rest(at: NSPoint(x: self.hud.keyDisplay.panel.frame.minX + 30, y: self.hud.keyDisplay.panel.frame.midY))?.words
                self.hud.keyDisplay.hide()
                // Act: a Dialog about a place in an app
                // Where no surface of the HUD stands
                let taken = NSApp.windows.filter { $0.isVisible && $0.alphaValue > 0 && $0.frame.width < screen.frame.width * 0.95 }.map(\.frame)
                let area = self.hud.usableFrame(of: screen).insetBy(dx: 20, dy: 20)
                let places = stride(from: area.maxY - 200, to: area.minY, by: -40).flatMap { y in stride(from: area.minX, to: area.maxX - 400, by: 40).map { NSRect(x: $0, y: y, width: 400, height: 200) } }
                guard let editor = places.first(where: { place in !taken.contains { $0.intersects(place) } }) else { dark = "no free place"; return }
                self.hud.dimming.windows = { [DimmingWindow(number: 700_002, frame: editor)] }
                self.hud.dimming.landsOnHUD = { _ in false }
                let lines = NSRect(x: editor.minX + 100, y: editor.midY, width: 240, height: 40)
                let question: [String: Any] = ["id": "term-dim", "text": "この行です", "ok": "次へ", "no": "", "icon": "📖", "buttons": [], "read": true,
                                           "anchor": [lines.minX, screen.frame.height - lines.maxY, lines.width, lines.height].map(Double.init)]
                try? JSONSerialization.data(withJSONObject: question).write(to: URL(fileURLWithPath: dialogPath), options: .atomic)
                self.hud.refresh()
                self.finishFade()
                reach { self.hud.dimming.opacity == 1 }
                dark = self.rest(at: NSPoint(x: editor.minX + 20, y: editor.minY + 20))?.words
                lit = self.rest(at: NSPoint(x: lines.midX, y: lines.midY))?.words
                onMirror = self.rest(at: self.middle(of: self.hud.mirrorCloseButton))?.words
            }
            try? FileManager.default.removeItem(atPath: dialogPath)
            hud.refresh()
            finishFade()
            // Assert
            expect.equal(border, "Screen border", "on the line")
            expect.equal(inside, nil, "in the middle of the screen")
            expect.equal(keys, "Key display", "on a key")
            expect.equal(dark, "Dimming", "on a dark place of an app")
            expect.equal(lit, nil, "on the place that is explained")
            expect.equal(onMirror, "Mirror › Close button", "on the Mirror, dark or not")
        }

        // Value: protects=issue 356: the parts of a page are named, at a text size of the user's too, and what is under a
        //   pointer that stands still is named anew when the page changes; fails_when=the zoom is left out of the place, the label
        //   comes back over a button of the page that was just pressed, a drawing that lets the pointer through is not found, or
        //   the label keeps the name of a page that is gone;
        //   seam=explainer/page.html and note.html as dw fills them; no_claim=every kind of Row (rows.spec.tsx)
        report.test("W503", "parts of the Explainer's page and of a Note are named, at a larger text size too") { expect in
            let zoom = settings.value("explain.zoom"), floats = settings.value("explain.floating")
            let mirrorBefore = settings.value("mirror.visible"), frame = hud.explainer.panel.frame
            defer {
                settings.set("explain.zoom", zoom)
                settings.set("explain.floating", floats)
                settings.set("mirror.visible", mirrorBefore)
                hud.explainer.place(frame)
            }
            // Clear of the check's bar, which lies over the middle of a small display, and of the Mirror
            settings.set("mirror.visible", 0)
            let area = hud.usableFrame(of: screen), bar = hud.panel.frame
            let over = area.maxY - bar.maxY, under = bar.minY - area.minY
            hud.explainer.place(over > under ? NSRect(x: area.minX + 20, y: bar.maxY + 10, width: 620, height: over - 20)
                : NSRect(x: area.minX + 20, y: area.minY + 10, width: 620, height: under - 20))
            // Over the windows of the desktop this runs on: one that covers the page would keep its names back
            settings.set("explain.floating", 1)
            settings.set("explain.zoom", 1.3)
            try? FileManager.default.removeItem(atPath: "\(explainDir)/pages")
            publish([1], writing: "割引を適用した関数。")
            settings.set("explain.visible", 1)
            func sheet() -> PageSheet? { views(PageSheet.self, in: hud.explainer.panel.contentView).last { $0.page == 1 } }
            reach(within: 20) { sheet()?.isLoading == false }
            // The page fills its space, and its marks come with the first report
            spin(0.5)
            var names: [String: String?] = [:], closed: String?, afterPress: String?
            withUITerms {
                guard let web = sheet()?.webView else { return }
                // This page is drawn without the libraries of its text: its one Block is a pre
                for (name, selector) in [("the text", ".rd-block pre"), ("the mark", ".rd-mark"), ("the button", "#rd-go"), ("the rail", "#rd-rail")] {
                    names[name] = self.middle(of: selector, in: web).flatMap { self.rest(at: $0)?.words }
                }
                names["the header"] = views(IconButton.self, in: self.hud.explainer.panel.contentView).first { $0.accessibilityLabel() == "ページの一覧" }.flatMap { self.rest(at: self.middle(of: $0))?.words }
                // A press on a button of the page, held: the HUD's next step comes before the page has answered
                if let mark = self.middle(of: ".rd-mark", in: web), self.rest(at: mark) != nil {
                    self.label.isHeld = { true }
                    self.label.counts = { (1, 0) }
                    self.label.step(isHidden: false)
                    self.label.step(isHidden: false)
                    spin(0.2)
                    self.label.isHeld = { false }
                    spin(0.9)
                    afterPress = self.label.shown?.words
                } else { afterPress = "no label before the press" }
                _ = views(IconButton.self, in: self.hud.explainer.panel.contentView).first { $0.accessibilityLabel() == "ページの一覧" }.map { self.rest(at: self.middle(of: $0), clicks: 1) }
                // The panel goes under a pointer that stands still
                settings.set("explain.visible", 0)
                reach(within: 2) { self.label.shown?.words.hasPrefix("Explainer") != true }
                // What lay under the panel may be named now
                closed = self.label.shown?.words ?? ""
            }
            publish([])
            // Act: a Note with its button
            try? filled("explainer/note.html", ["id": "term-note", "markdown": "この関数が割引を決めます"]).write(toFile: notePagePath, atomically: true, encoding: .utf8)
            try? "{\"id\": \"term-note\", \"title\": \"割引\", \"width\": 460, \"seq\": 1, \"anchor\": [200, 200, 300, 40]}".write(toFile: notePath, atomically: true, encoding: .utf8)
            reach(within: 20) { self.hud.notePanel.panel.isVisible && self.hud.notePanel.openID == "term-note" }
            spin(0.5)
            withUITerms {
                guard let web = views(ReadingWebView.self, in: self.hud.notePanel.panel.contentView).first else { return }
                names["理解した"] = self.middle(of: "#understood button", in: web).flatMap { self.rest(at: $0)?.words }
                names["the Note's title"] = views(NoteHeader.self, in: self.hud.notePanel.panel.contentView).first.flatMap { self.rest(at: self.middle(of: $0.titleLabel))?.words }
            }
            clearNotes()
            // Assert
            expect.equal(names["理解した"] ?? nil, "Note › Understood button", "on 理解した")
            expect.equal(names["the Note's title"] ?? nil, "Note › Note header", "on the Note's title")
            expect.equal(names["the text"] ?? nil, "Explainer › Block", "on the text")
            expect.equal(names["the mark"] ?? nil, "Explainer › Reading mark", "on the mark beside it")
            expect.equal(names["the button"] ?? nil, "Explainer › Read button", "on 読んだ")
            expect.equal(names["the rail"] ?? nil, "Explainer › Reading rail", "on the dots at the right")
            expect.equal(names["the header"] ?? nil, "Explainer › Page list button", "in the header")
            expect.equal(afterPress, nil, "on the mark that was just pressed")
            expect.isTrue(closed.map { !$0.hasPrefix("Explainer") } ?? false, found: "\(closed ?? "no page")", expected: "no name of the panel that is gone")
        }

        // Value: protects=issue 356: the label is out of the way of a press and stays away until the pointer leaves the part;
        //   fails_when=it comes back over the button that was just pressed; seam=the counts of clicks; no_claim=that the press
        //   itself arrives at the first click (P29)
        report.test("W504", "a press takes the UI term label away until the pointer has left the button") { expect in
            var before: String?, after: String?, elsewhere: String?, back: String?, passedBy: String?
            let place = middle(of: hud.settingsButton), other = middle(of: hud.mirrorButton)
            withUITerms {
                before = self.rest(at: place)?.words
                after = self.rest(at: place, clicks: 1)?.words
                elsewhere = self.rest(at: other, clicks: 1)?.words
                back = self.rest(at: place, clicks: 1)?.words
                // Pressed again, and out and in again without a rest anywhere
                self.label.counts = { (2, 0) }
                self.label.step(isHidden: false)
                self.label.pointer = { NSPoint(x: place.x, y: place.y - 300) }
                self.label.step(isHidden: false)
                passedBy = self.rest(at: place, clicks: 2)?.words
            }
            expect.equal(before, "Status bar › Settings button", "before the press")
            expect.equal(after, nil, "after it, the pointer where it was")
            expect.equal(elsewhere, "Status bar › Mirror button", "on the next button")
            expect.equal(back, "Status bar › Settings button", "back on the first")
            expect.equal(passedBy, "Status bar › Settings button", "after the pointer left the pressed button for a moment")
        }

        // Value: protects=issue 362: the Menu bar item's icon has its name, though macOS draws it in a process of its own, and so
        //   have the Caption, the Question field and what celebrates; fails_when=the finder asks the list of the HUD's windows
        //   alone, or the page of the effects has no names; why_new=W502 shows three of the surfaces that let clicks through;
        //   seam=the settings and files a session writes, the effects as the HUD plays them, each held until the label was read;
        //   no_claim=the menu, once it is open, and how soon the label comes on an effect
        report.test("W518", "the Menu bar item, a Caption, the Question field, a Clear banner and an Achievement are named") { expect in
            func middle(_ frame: NSRect) -> NSPoint { NSPoint(x: frame.midX, y: frame.midY) }
            let kept = ["bar.menuBarItem", "feedback.effects", "mirror.visible", "explain.visible"].map { ($0, settings.value($0)) }
            defer { for (id, value) in kept { settings.set(id, value) } }
            // Nothing else lies where these show
            for id in ["mirror.visible", "explain.visible"] { settings.set(id, 0) }
            for id in ["bar.menuBarItem", "feedback.effects"] { settings.set(id, 1) }
            try? FileManager.default.createDirectory(atPath: explainDir, withIntermediateDirectories: true)
            try? FileManager.default.removeItem(atPath: effectsPagePath)
            // The page of the effects, whose longer waits stand still until the label was read: what celebrates is there for a
            // second or two, and on a busy Mac the label comes later than that (issue 372)
            let holding = """
            <script>
            let holds = true;
            const wakes = [], later = window.setTimeout;
            window.setTimeout = (wake, ms) => (holds && ms >= 1000 ? wakes.push(wake) : later(wake, ms));
            function letGo() { holds = false; for (const wake of wakes.splice(0)) wake(); }
            </script>
            </body>
            """
            let effectsPage = try? String(contentsOfFile: "explainer/effects.html", encoding: .utf8)
            try? effectsPage?.replacingOccurrences(of: "</body>", with: holding).write(toFile: effectsPagePath, atomically: true, encoding: .utf8)
            let area = hud.usableFrame(of: screen)
            var icon: UITermFound?, caption: String?, field: String?, clearBanner: String?, achievement: String?
            withUITerms {
                // Act: the icon, once the menu bar has given it a place
                icon = self.rest(at: middle(self.iconPlace(on: screen)))
                // Act: a Caption of a demonstration
                Session.busy(true, turnId: "term-caption")
                Session.act(turnId: "term-caption")
                self.hud.refresh()
                self.finishFade()
                self.hud.refresh()
                let near = NSRect(x: area.minX + 40, y: area.midY, width: 80, height: 28)
                let request: [String: Any] = ["id": "term-caption", "text": "金額の小さい順に並べ替えます",
                                              "anchor": [near.minX, screen.frame.height - near.maxY, near.width, near.height].map(Double.init),
                                              "demonstration": self.hud.demonstration?.trimmingCharacters(in: .newlines) ?? ""]
                try? JSONSerialization.data(withJSONObject: request).write(to: URL(fileURLWithPath: captionPath), options: .atomic)
                self.hud.refresh()
                if self.hud.caption.panel.isVisible { caption = self.rest(at: middle(self.hud.caption.panel.frame))?.words }
                Session.endAct()
                Session.busy(false)
                self.hud.refresh()
                self.finishFade()
                // Act: the Question field
                self.hud.toggleQuestionField()
                reach { self.hud.side.field.panel.isVisible }
                field = self.rest(at: middle(self.hud.side.field.panel.frame))?.words
                self.hud.side.field.close(keepsText: false)
                // Act: what celebrates, for the second or two it is there; the pointer waits at its place
                let page = NSRect(x: area.midX - 300, y: area.midY - 150, width: 600, height: 300)
                func effects(_ script: String) {
                    NSApp.windows.compactMap { $0.contentView as? WKWebView }.first { $0.url?.lastPathComponent == "effects.html" }?.evaluateJavaScript(script)
                }
                func play(_ name: String, _ payload: [String: Any], at place: NSPoint) -> String? {
                    self.label.pointer = { place }
                    reach { self.label.shown == nil }
                    effects("holds = true")
                    self.hud.effects.play(name, payload, on: screen)
                    // A page that is still being loaded may never answer: a few points on, the label asks again
                    for step in 0..<5 where self.label.shown == nil {
                        self.label.pointer = { NSPoint(x: place.x + CGFloat(step * 8), y: place.y) }
                        reach(within: 3) { self.label.shown != nil }
                    }
                    let said = self.label.shown?.words
                    // It leaves by itself, and the label with it
                    effects("letGo()")
                    reach(within: 6) { self.label.shown == nil }
                    return said
                }
                var strip = self.hud.effects.rect(page, on: screen)
                strip["title"] = "ページ 1"
                strip["stats"] = ["✓ 読んだ Block 3/3"]
                clearBanner = play("banner", strip, at: middle(page))
                let top = self.hud.effects.point(NSPoint(x: page.midX, y: page.maxY), on: screen)
                achievement = play("toast", ["cx": top.x, "top": top.y, "title": "はじめの一歩", "desc": "最初の Block を読んだ", "points": 5],
                                   at: NSPoint(x: page.midX, y: page.maxY - 26))
            }
            hud.refresh()
            // Assert
            let place = hud.menuBarItem.button?.window?.frame ?? .zero
            expect.equal(icon?.words, "Menu bar item", "on the icon (at \(place), where a click goes to window \(label.finder.windowAt(middle(place))))")
            expect.equal(icon?.help?.hasPrefix("状態：") ?? false, true, "the state under it")
            expect.equal(caption, "Caption", "on a Caption")
            expect.equal(field, "Question field", "on the Question field")
            expect.equal(clearBanner, "Clear banner", "on the Clear banner across a cleared page")
            expect.equal(achievement, "Achievement", "on an Achievement")
        }

        // Value: protects=issue 362: the icon has its name up to the edge of the screen while the Screen border shows, and none
        //   where an app in full screen has the menu bar away; fails_when=the room beside the border's line wins, or the place
        //   the icon's window keeps is enough; seam=the window that takes the click: a real one of another app, as full screen
        //   would answer; no_claim=full screen itself
        report.test("W520", "the Menu bar item keeps its name beside the Screen border, and has none under an app in full screen") { expect in
            let kept = settings.value("bar.menuBarItem"), windowAt = label.finder.windowAt
            defer {
                settings.set("bar.menuBarItem", kept)
                label.finder.windowAt = windowAt
            }
            settings.set("bar.menuBarItem", 1)
            let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
            // An app's window or the desktop: anything that belongs under the menu bar
            let other = windows.first {
                ($0[kCGWindowLayer as String] as? Int ?? 1) <= 0 && $0[kCGWindowOwnerPID as String] as? Int32 != ProcessInfo.processInfo.processIdentifier
            }?[kCGWindowNumber as String] as? Int
            var besideBorder: String?, border: String?, covered: String?, back: String?
            withUITerms {
                let place = self.iconPlace(on: screen)
                // Act: the edge of the screen in a demonstration, on the icon and in the middle
                Session.busy(true, turnId: "term-icon")
                Session.act(turnId: "term-icon")
                self.hud.refresh()
                self.finishFade()
                besideBorder = self.rest(at: NSPoint(x: place.midX, y: screen.frame.maxY - 4))?.words
                border = self.rest(at: NSPoint(x: screen.frame.midX, y: screen.frame.maxY - 4))?.words
                Session.endAct()
                Session.busy(false)
                self.hud.refresh()
                self.finishFade()
                // Act: another app's window takes the click there, and goes again
                if let other { self.label.finder.windowAt = { _ in other } }
                covered = self.rest(at: NSPoint(x: place.midX, y: place.midY))?.words
                self.label.finder.windowAt = windowAt
                back = self.rest(at: NSPoint(x: place.midX, y: place.midY))?.words
            }
            hud.refresh()
            // Assert
            expect.isTrue(other != nil, found: "no window of another app", expected: "one")
            expect.equal(besideBorder, "Menu bar item", "on the icon, 4 pt from the edge")
            expect.equal(border, "Screen border", "beside the icon, 4 pt from the edge")
            expect.equal(covered, nil, "where another app's window lies")
            expect.equal(back, "Menu bar item", "once it is gone")
        }
    }
}
