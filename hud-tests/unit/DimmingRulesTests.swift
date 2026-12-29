// Unit tests of hud/DimmingRules.swift (U506 to U519, U560 to U566): what is explained, and when its bright place moves or goes.
import Foundation

private let editor = DimmingWindow(number: 7, frame: NSRect(x: 100, y: 100, width: 800, height: 600))
private let browser = DimmingWindow(number: 9, frame: NSRect(x: 300, y: 200, width: 700, height: 500))
private let display = NSRect(x: 0, y: 0, width: 1728, height: 1117)
private let lines = DimmingExplanation(id: "note 3", target: NSRect(x: 200, y: 400, width: 300, height: 60))

/// A tracker that took in the lines of the editor.
private func explainingLines() -> DimmingTracker {
    var tracker = DimmingTracker()
    tracker.look(at: lines, windows: [editor])
    return tracker
}

func dimmingRuleTests(_ report: TestReport) {
    // Value: protects=the bright place is what the Dialog or the Note explains (issue 236);
    //   fails_when=a Dialog without a place of its own hides the Note's target, or a place without a size darkens the whole
    //   screen; no_claim=where the anchors come from (packages/dw)
    report.test("U506", "a Dialog and a Note explain what they give a place for, and without a place nothing is dark") { expect in
        // Arrange
        let place = NSRect(x: 10, y: 20, width: 30, height: 40)
        let other = NSRect(x: 50, y: 60, width: 70, height: 80)
        // Act and assert
        let dialog = DimmingExplanation(id: "dialog a", target: place), note = DimmingExplanation(id: "note 3", target: other)
        expect.equal(DimmingRule.explanations(dialog: ("a", place), note: ("3", other), on: display), [note, dialog], "both have a place")
        expect.equal(DimmingRule.explanations(dialog: ("a", nil), note: ("3", other), on: display), [note], "the Dialog has none")
        expect.equal(DimmingRule.explanations(dialog: nil, note: ("3", other), on: display), [note], "no card")
        expect.equal(DimmingRule.explanations(dialog: ("a", nil), note: ("3", nil), on: display), [], "neither has a place")
        expect.equal(DimmingRule.explanations(dialog: ("a", NSRect(x: 1, y: 1, width: 0, height: 9)), note: nil, on: display), [], "a place without a width")
        expect.equal(DimmingRule.explanations(dialog: nil, note: ("3", NSRect(x: 0, y: 381, width: 1, height: 1)), on: display), [], "the point where dw debug show puts its Note")
        expect.equal(DimmingRule.explanations(dialog: ("a", NSRect(x: 99_999, y: 1, width: 100, height: 40)), note: nil, on: display), [], "a place outside the display")
    }

    // Value: protects=the explanation that came last is the one lit: a Note that answers a question while its Dialog waits,
    //   and a Dialog opened beside a Note;
    //   fails_when=the Dialog always goes first (found in the VM: a Dialog whose Dimming a click had ended kept every later
    //   Note without it), or the older one lights up once the user ended the newer; no_claim=none beyond protects
    report.test("U516", "of a Dialog and a Note the one that came last is lit, and the other once it has gone") { expect in
        // Arrange
        var tracker = DimmingTracker()
        let dialog = DimmingExplanation(id: "dialog a", target: NSRect(x: 1, y: 2, width: 3, height: 4))
        // Act and assert
        expect.equal(tracker.newest(of: [dialog]), dialog, "the Dialog alone")
        expect.equal(tracker.newest(of: [lines, dialog]), lines, "a Note while the Dialog waits")
        tracker.look(at: lines, windows: [editor])
        tracker.end()
        let afterEnd = tracker.newest(of: [lines, dialog])
        tracker.look(at: afterEnd, windows: [editor])
        expect.equal([afterEnd == lines, tracker.shown == nil], [true, true], "the user ended the Note's: still the Note's turn, and nothing lit")
        expect.equal(tracker.newest(of: [dialog]), dialog, "the Note closed")
        expect.equal(tracker.newest(of: []), nil, "both gone")
        expect.equal(tracker.newest(of: [lines, dialog]), lines, "both back, as after hiding the HUD: the one that came last")
        var fresh = DimmingTracker()
        expect.equal(fresh.newest(of: [lines, dialog]), dialog, "both for the first time at once: the Dialog")
        tracker.begin(note: "3")
        expect.equal(tracker.newest(of: [lines, dialog]), lines, "the Note's row opened again")
    }

    // Value: protects=the screen is never dark while the agent works on it, after Stop, with the HUD hidden or the
    //   setting off; fails_when=one of the four is not asked; no_claim=that the HUD asks on every tick (W302 on);
    //   detail=nothing is dark while the agent acts, after Stop, with the HUD hidden or with `explain.dimming` off
    report.test("U507", "nothing is dark while the agent acts, after Stop, with the HUD hidden or with the setting off") { expect in
        expect.equal(DimmingRule.isAllowed(settingOn: true, hudHidden: false, performing: false, stopped: false), true, "the user reads")
        expect.equal(DimmingRule.isAllowed(settingOn: false, hudHidden: false, performing: false, stopped: false), false, "setting off")
        expect.equal(DimmingRule.isAllowed(settingOn: true, hudHidden: true, performing: false, stopped: false), false, "HUD hidden")
        expect.equal(DimmingRule.isAllowed(settingOn: true, hudHidden: false, performing: true, stopped: false), false, "the agent acts")
        expect.equal(DimmingRule.isAllowed(settingOn: true, hudHidden: false, performing: false, stopped: true), false, "Stop is on")
    }

    // Value: protects=an explanation that comes back finds its target where its window is by then: the HUD hidden and shown,
    //   a Dialog put away, another Dialog's target in between;
    //   fails_when=the window is looked up again at the place dw measured before it moved: other code is lit, or the desktop;
    //   no_claim=none beyond protects
    report.test("U517", "an explanation that comes back after its window moved lights its target where it is now") { expect in
        // Arrange
        var tracker = explainingLines()
        let moved = DimmingWindow(number: 7, frame: NSRect(x: 150, y: 100, width: 800, height: 600))
        tracker.look(at: lines, windows: [moved])
        // Act
        tracker.look(at: nil, windows: [])
        let away = tracker.shown
        tracker.look(at: lines, windows: [moved, browser])
        // Assert
        expect.equal([away, tracker.shown], [nil, NSRect(x: 250, y: 400, width: 300, height: 60)], "lit while it is away, once it is back")
    }

    // Value: protects=a window that lies over a part of the target stays dark, and one over a target on the desktop takes
    //   Dimming away; fails_when=a stretch of another window is lit as if it were explained; no_claim=the shape (W310)
    report.test("U518", "a window over a part of the target is told apart, and one over a desktop target ends its light") { expect in
        // Arrange
        var tracker = explainingLines()
        let palette = DimmingWindow(number: 12, frame: NSRect(x: 420, y: 380, width: 200, height: 300))
        // Act and assert
        tracker.look(at: lines, windows: [palette, editor, browser])
        expect.equal(tracker.shown, lines.target, "its middle is in sight")
        expect.equal(tracker.covers, [palette.frame], "what lies over it: the palette, not the browser behind the editor")
        let beside = DimmingWindow(number: 14, frame: NSRect(x: lines.target.maxX + 2, y: 300, width: 100, height: 300))
        tracker.look(at: lines, windows: [beside, editor])
        expect.equal(tracker.covers, [beside.frame], "a window 2 pt beside the target lies over its margin")
        let icon = DimmingExplanation(id: "dialog a", target: NSRect(x: 5, y: 5, width: 40, height: 40))
        tracker.look(at: icon, windows: [editor])
        tracker.look(at: icon, windows: [DimmingWindow(number: 13, frame: NSRect(x: 0, y: 0, width: 500, height: 500)), editor])
        expect.equal(tracker.shown, nil, "a window came over the icon")
    }

    // Value: protects=a scroll while another window covers the target ends Dimming, for the target has moved all the same;
    //   fails_when=only a lit target is watched: once uncovered, other lines are lit; no_claim=that the HUD listens then (W310)
    report.test("U519", "a scroll over the target's window counts while that target is covered") { expect in
        // Arrange
        var tracker = explainingLines()
        tracker.look(at: lines, windows: [browser, editor])
        // Act
        let ended = tracker.scroll(at: NSPoint(x: 150, y: 150), windows: [browser, editor])
        tracker.look(at: lines, windows: [editor])
        // Assert
        expect.equal([ended, tracker.shown == nil], [true, true], "ended, and dark-less once uncovered")
    }

    // Value: protects=the bright place stays on the target when its window moves;
    //   fails_when=the place keeps the coordinates dw measured; no_claim=how soon the HUD reads the windows
    report.test("U508", "the bright place moves with the window its target is in") { expect in
        // Arrange
        var tracker = explainingLines()
        // Act
        tracker.look(at: lines, windows: [DimmingWindow(number: 7, frame: NSRect(x: 130, y: 60, width: 800, height: 600))])
        // Assert
        expect.equal(tracker.shown, NSRect(x: 230, y: 360, width: 300, height: 60), "moved by 30, -40")
    }

    // Value: protects=no bright place points at the wrong thing; it comes back with the window;
    //   fails_when=a resized, closed or covered window keeps its bright place, or one that is back stays dark-less;
    //   no_claim=a target that moves inside its window without a scroll
    report.test("U509", "Dimming goes while the target's window is resized, gone or covered, and comes back with it") { expect in
        // Arrange
        var tracker = explainingLines()
        // Act and assert
        tracker.look(at: lines, windows: [DimmingWindow(number: 7, frame: NSRect(x: 100, y: 100, width: 700, height: 600))])
        expect.equal(tracker.shown, nil, "resized")
        tracker.look(at: lines, windows: [browser])
        expect.equal(tracker.shown, nil, "gone, minimized or on another Space")
        tracker.look(at: lines, windows: [browser, editor])
        expect.equal(tracker.shown, nil, "covered at the target's middle")
        tracker.look(at: lines, windows: [editor, browser])
        expect.equal(tracker.shown, lines.target, "in front again")
    }

    // Value: protects=a target on the desktop keeps its bright place;
    //   fails_when=no window under it is taken for a window that has gone; no_claim=none beyond protects
    report.test("U510", "a target with no window under it stays lit where it is") { expect in
        // Arrange
        var tracker = DimmingTracker()
        let icon = DimmingExplanation(id: "dialog a", target: NSRect(x: 5, y: 5, width: 40, height: 40))
        // Act
        tracker.look(at: icon, windows: [editor])
        tracker.look(at: icon, windows: [])
        // Assert
        expect.equal(tracker.shown, icon.target, "the place dw gave")
    }

    // Value: protects=a click says that the user looks at something else: the screen lights up and stays lit;
    //   fails_when=Dimming comes back at the next tick, or the next explanation has none; no_claim=that the click reaches the app
    report.test("U511", "a click in an app ends Dimming until the next explanation") { expect in
        // Arrange
        var tracker = explainingLines()
        // Act
        tracker.press(windows: [editor])
        let ended = tracker.release(windows: [editor])
        tracker.look(at: lines, windows: [editor])
        // Assert
        expect.equal(ended, true, "the click ended it")
        expect.equal(tracker.shown, nil, "the same explanation, one tick later")
        expect.equal(tracker.needsWindows, false, "nothing to follow any more")
        let next = DimmingExplanation(id: "note 4", target: lines.target)
        tracker.look(at: next, windows: [editor])
        expect.equal(tracker.shown, lines.target, "the next Note")
        // A Dialog comes while the button is down
        tracker.press(windows: [editor])
        let dialog = DimmingExplanation(id: "dialog b", target: lines.target)
        tracker.look(at: dialog, windows: [editor])
        expect.equal([tracker.release(windows: [editor]), tracker.shown == lines.target], [false, true], "the click that began before the Dialog came, the Dialog's light")
    }

    // Value: protects=dragging the target's window aside keeps it lit;
    //   fails_when=the press that begins the drag counts as a click; no_claim=none beyond protects
    report.test("U512", "dragging the target's window does not end Dimming") { expect in
        // Arrange
        var tracker = explainingLines()
        let moved = DimmingWindow(number: 7, frame: NSRect(x: 160, y: 100, width: 800, height: 600))
        // Act
        tracker.press(windows: [editor])
        let ended = tracker.release(windows: [moved])
        tracker.look(at: lines, windows: [moved])
        // Assert
        expect.equal(ended, false, "the drag")
        expect.equal(tracker.shown, NSRect(x: 260, y: 400, width: 300, height: 60), "lit where the window is now")
    }

    // Value: protects=after a scroll the bright place would lie over other lines, so it goes;
    //   fails_when=a scroll in the editor keeps it, or one over another window takes it away; no_claim=scrolling with keys
    report.test("U513", "a scroll over the target's window ends Dimming, and one over another window does not") { expect in
        // Arrange
        var tracker = explainingLines()
        let beside = DimmingWindow(number: 11, frame: NSRect(x: 900, y: 100, width: 300, height: 600))
        // Act and assert
        expect.equal(tracker.scroll(at: NSPoint(x: 1000, y: 300), windows: [editor, beside]), false, "over another window")
        expect.equal(tracker.shown, lines.target, "still lit")
        expect.equal(tracker.scroll(at: NSPoint(x: 150, y: 150), windows: [editor, beside]), true, "over the editor")
        expect.equal(tracker.shown, nil, "gone")
    }

    // Value: protects=a Note the reader opens again from its folded row is lit again;
    //   fails_when=the click that ended it earlier counts for ever; or a Dialog that came between brings it back by itself;
    //   no_claim=the press on the header (W302 on)
    report.test("U514", "a Note the user is done with stays without Dimming until its row is opened again") { expect in
        // Arrange
        var tracker = explainingLines()
        tracker.end()
        // Act and assert
        tracker.look(at: DimmingExplanation(id: "dialog a", target: NSRect(x: 300, y: 300, width: 20, height: 20)), windows: [editor])
        tracker.look(at: lines, windows: [editor])
        expect.equal(tracker.shown, nil, "after a Dialog with a target of its own")
        tracker.begin(note: "3")
        expect.equal(tracker.shown, lines.target, "its row opened")
    }

    // Value: protects=a Note corrected in place (another anchor under the same id) lights the new lines;
    //   fails_when=the tracker keeps the first place; no_claim=none beyond protects
    report.test("U515", "the same Note with another place lights that place") { expect in
        // Arrange
        var tracker = explainingLines()
        let corrected = DimmingExplanation(id: "note 3", target: NSRect(x: 200, y: 300, width: 300, height: 20))
        // Act
        tracker.look(at: corrected, windows: [editor])
        // Assert
        expect.equal(tracker.shown, corrected.target, "the new lines")
    }

    // Value: protects=issue 243: a page that is read is lit where the Explainer is, and nothing lights an app's window for it;
    //   fails_when=the page's place is not taken in, or its light keeps the frame the Explainer had when the Dialog came;
    //   no_claim=which Dialog is for the page (dialogIsForPage in packages/dw)
    report.test("U560", "the page a Dialog is for is lit where the Explainer is, also after it was moved or resized") { expect in
        // Arrange
        let frame = NSRect(x: 1000, y: 0, width: 700, height: 1000), resized = NSRect(x: 900, y: 40, width: 800, height: 900)
        func explainer(_ frame: NSRect) -> DimmingWindow { DimmingWindow(number: 5, frame: frame, isExplainer: true) }
        func page(_ frame: NSRect) -> [DimmingExplanation] { DimmingRule.explanations(dialog: ("a", nil), note: nil, page: ("a", frame), on: display) }
        var tracker = DimmingTracker()
        // Act and assert
        tracker.look(at: tracker.newest(of: page(frame)), windows: [explainer(frame), editor])
        expect.equal([tracker.shown, tracker.explanation?.target], [frame, frame], "the Explainer's frame")
        expect.equal(tracker.explanation?.isPage, true, "a page")
        tracker.look(at: tracker.newest(of: page(resized)), windows: [explainer(resized), editor])
        expect.equal(tracker.shown, resized, "moved and resized: a window of an app would have lost its light")
    }

    // Value: protects=only a page the user can see is lit, and a window over a part of it stays dark;
    //   fails_when=another app's window over the Explainer is lit as if it were the page; or a window behind it counts;
    //   no_claim=what brings the page in front (W332)
    report.test("U561", "a page is dark-less while an app covers its middle, and a window over its edge stays dark") { expect in
        // Arrange
        let page = DimmingExplanation(id: "page a", target: NSRect(x: 1000, y: 0, width: 700, height: 1000), isPage: true)
        let explainer = DimmingWindow(number: 5, frame: page.target, isExplainer: true)
        let video = DimmingWindow(number: 21, frame: NSRect(x: 800, y: 300, width: 900, height: 600))
        let palette = DimmingWindow(number: 22, frame: NSRect(x: 950, y: 900, width: 200, height: 150))
        var tracker = DimmingTracker()
        // Act and assert
        tracker.look(at: page, windows: [video, explainer, editor])
        expect.equal(tracker.shown, nil, "a video over its middle")
        tracker.look(at: page, windows: [palette, explainer, video])
        expect.equal(tracker.shown, page.target, "in front again")
        expect.equal(tracker.covers, [palette.frame], "over its edge: the palette; the video is behind it")
    }

    // Value: protects=the reader clicks and scrolls in the lit page and it stays lit, and a click or a scroll in an app lights
    //   the screen; fails_when=the press the window server takes for a drag of the page counts as one in an app, or reading an
    //   editor beside the page leaves it dark; no_claim=real clicks (the VM)
    report.test("U562", "clicks and scrolls in the lit page are reading, and one in an app beside it ends Dimming") { expect in
        // Arrange
        let page = DimmingExplanation(id: "page a", target: NSRect(x: 1000, y: 0, width: 700, height: 1000), isPage: true)
        let windows = [DimmingWindow(number: 5, frame: page.target, isExplainer: true), editor]
        let inPage = NSPoint(x: 1200, y: 500), inEditor = NSPoint(x: 150, y: 150)
        var tracker = DimmingTracker()
        tracker.look(at: page, windows: windows)
        // Act and assert
        expect.equal([tracker.isInPage(inPage, windows: windows), tracker.isInPage(inEditor, windows: windows)], [true, false], "in the page, in the editor")
        var scrolled = tracker
        expect.equal([scrolled.scroll(at: inEditor, windows: windows), scrolled.shown == nil], [true, true], "a scroll in the editor")
        tracker.press(windows: windows)
        expect.equal([tracker.release(windows: windows), tracker.shown == nil], [true, true], "a click in the editor")
        tracker.look(at: lines, windows: windows)
        expect.equal(tracker.isInPage(inPage, windows: windows), false, "in the Explainer, while a Note explains lines of the editor")
    }

    // Value: protects=the Explainer counts for a page alone: a Note's or a Dialog's target in an app is lit as before;
    //   fails_when=the Explainer in the list of windows becomes the home of a target, or takes its light away;
    //   no_claim=none beyond protects
    report.test("U563", "the Explainer in front of an app changes nothing for a target in that app") { expect in
        // Arrange
        let explainer = DimmingWindow(number: 5, frame: NSRect(x: 0, y: 0, width: 1728, height: 1117), isExplainer: true)
        var tracker = DimmingTracker()
        // Act
        tracker.look(at: lines, windows: [editor])
        tracker.look(at: lines, windows: [explainer, editor])
        // Assert
        expect.equal(tracker.shown, lines.target, "the lines, once the Explainer lies over the editor")
        expect.equal(tracker.covers, [], "over them")
    }

    // Value: protects=between two pages the screen does not light up: the page stays lit from its Dialog's 次へ to the next
    //   Dialog, for as long as the agent writes; fails_when=the light goes with the Dialog, or stays with no page to come;
    //   seam=times and the count of pages given by the test; no_claim=how it looks (the VM's video)
    report.test("U564", "a page stays lit after 次へ while the next page takes its place, and goes when none comes") { expect in
        // Arrange
        var page = DimmingPage(), steps = false
        func look(_ dialog: String?, came: Int, _ now: TimeInterval) -> String? { page.look(dialog: dialog, isForPage: true, arrivals: came, stepRuns: { steps }, now: now) }
        // Act and assert
        expect.equal([look("a", came: 1, 0), look(nil, came: 1, 10), look(nil, came: 1, 11.4)], ["a", "a", "a"], "open, 次へ, 1.4 s later")
        steps = true
        expect.equal(look(nil, came: 1, 14), "a", "its step still runs 4 s later")
        steps = false
        expect.equal([look(nil, came: 1, 15), look(nil, came: 2, 15.4), look(nil, came: 2, 75)], ["a", "a 2", "a 2"], "the step ended, page 2 came, a minute later")
        expect.equal(look("b", came: 2, 76), "b", "the Dialog for page 2")
        expect.equal([look(nil, came: 2, 80), look(nil, came: 2, 81.6), look(nil, came: 3, 90)], ["b", nil, nil], "次へ with no page to come: gone after 1.5 s, also when a page comes later")
    }

    // Value: protects=a Dialog about something else ends the page's turn, and a page that came after an answer's Note is lit
    //   although that Note stays open; fails_when=a question about an app keeps the page lit behind it, or the older Note keeps
    //   its light over the page the user reads now; no_claim=none beyond protects
    report.test("U565", "a Dialog that is not for the page ends the page's light, and a new page goes before an older Note") { expect in
        // Arrange
        var page = DimmingPage(), tracker = DimmingTracker()
        let place = NSRect(x: 1000, y: 0, width: 700, height: 1000)
        func newest(_ id: String?) -> String? {
            tracker.newest(of: DimmingRule.explanations(dialog: nil, note: ("3", lines.target), page: id.map { ($0, place) }, on: display))?.id
        }
        // Act and assert
        let read = page.look(dialog: "a", isForPage: true, arrivals: 1, stepRuns: { false }, now: 0)
        _ = tracker.newest(of: DimmingRule.explanations(dialog: nil, note: nil, page: read.map { ($0, place) }, on: display))
        expect.equal(newest(read), "note 3", "an answer's Note while page 1 is read")
        expect.equal(newest(page.look(dialog: nil, isForPage: false, arrivals: 2, stepRuns: { false }, now: 5)), "page a 2", "page 2, the Note still open")
        expect.equal(page.look(dialog: "question", isForPage: false, arrivals: 2, stepRuns: { false }, now: 6), nil, "a question")
        expect.equal(page.look(dialog: nil, isForPage: false, arrivals: 2, stepRuns: { false }, now: 7), nil, "the question answered")
    }
    // Value: protects=a Dialog for the page waits on the page's Space and shows there, also while an answer's Note stays open on
    //   another one; fails_when=the Note takes the Dialog along: the page comes in front with no Dialog beside it, and nothing is
    //   dark; no_claim=the Spaces themselves
    report.test("U566", "a Dialog for the page goes with the page, also while a Note is open") { expect in
        expect.equal(DialogStageRule.stage(noteOpen: true, pageOpen: true, isForPage: true), .page, "a Note and a page open")
        expect.equal(DialogStageRule.stage(noteOpen: true, pageOpen: false, isForPage: true), .note, "the page closed by the user")
    }
}
