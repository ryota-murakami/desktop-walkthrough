// Unit tests of hud/DimmingRules.swift (U506 to U516): what is explained, and when its bright place moves or goes.
import Foundation

private let editor = DimmingWindow(number: 7, frame: NSRect(x: 100, y: 100, width: 800, height: 600))
private let browser = DimmingWindow(number: 9, frame: NSRect(x: 300, y: 200, width: 700, height: 500))
private let lines = DimmingExplanation(id: "note 3", target: NSRect(x: 200, y: 400, width: 300, height: 60))

/// A tracker that took in the lines of the editor.
private func explainingLines() -> DimmingTracker {
    var tracker = DimmingTracker()
    tracker.look(at: lines, windows: [editor])
    return tracker
}

func dimmingRuleTests(_ report: TestReport) {
    // Value: protects=the bright place is what the card or the Note explains (issue 236);
    //   fails_when=a card without a place of its own hides the Note's target, or a place without a size darkens the whole
    //   screen; no_claim=where the anchors come from (scripts/dw-check)
    report.test("U506", "a card and a Note explain what they give a place for, and without a place nothing is dark") { expect in
        // Arrange
        let place = NSRect(x: 10, y: 20, width: 30, height: 40)
        let other = NSRect(x: 50, y: 60, width: 70, height: 80)
        // Act and assert
        let card = DimmingExplanation(id: "card a", target: place), note = DimmingExplanation(id: "note 3", target: other)
        expect.equal(DimmingRule.explanations(card: ("a", place), note: ("3", other)), [note, card], "both have a place")
        expect.equal(DimmingRule.explanations(card: ("a", nil), note: ("3", other)), [note], "the card has none")
        expect.equal(DimmingRule.explanations(card: nil, note: ("3", other)), [note], "no card")
        expect.equal(DimmingRule.explanations(card: ("a", nil), note: ("3", nil)), [], "neither has a place")
        expect.equal(DimmingRule.explanations(card: ("a", NSRect(x: 1, y: 1, width: 0, height: 9)), note: nil), [], "a place without a width")
    }

    // Value: protects=the explanation that came last is the one lit: a Note that answers a question while its card waits,
    //   and a card opened beside a Note;
    //   fails_when=the card always goes first (found in the VM: a card whose Dimming a click had ended kept every later
    //   Note without it), or the older one lights up once the user ended the newer; no_claim=none beyond protects
    report.test("U516", "of a card and a Note the one that came last is lit, and the other once it has gone") { expect in
        // Arrange
        var tracker = DimmingTracker()
        let card = DimmingExplanation(id: "card a", target: NSRect(x: 1, y: 2, width: 3, height: 4))
        // Act and assert
        expect.equal(tracker.newest(of: [card]), card, "the card alone")
        expect.equal(tracker.newest(of: [lines, card]), lines, "a Note while the card waits")
        expect.equal(tracker.newest(of: [card]), card, "the Note closed")
        expect.equal(tracker.newest(of: []), nil, "both gone")
        expect.equal(tracker.newest(of: [lines, card]), card, "both at once: the card")
        tracker.begin(note: "3")
        expect.equal(tracker.newest(of: [lines, card]), lines, "the Note's row opened again")
    }

    // Value: protects=the screen is never dark while the agent works on it, after Stop, with the HUD hidden or the
    //   setting off; fails_when=one of the four is not asked; no_claim=that the HUD asks on every tick (W302 on)
    report.test("U507", "nothing is dark while the agent acts, after Stop, with the HUD hidden or with the setting off") { expect in
        expect.equal(DimmingRule.isAllowed(settingOn: true, hudHidden: false, performing: false, stopped: false), true, "the user reads")
        expect.equal(DimmingRule.isAllowed(settingOn: false, hudHidden: false, performing: false, stopped: false), false, "setting off")
        expect.equal(DimmingRule.isAllowed(settingOn: true, hudHidden: true, performing: false, stopped: false), false, "HUD hidden")
        expect.equal(DimmingRule.isAllowed(settingOn: true, hudHidden: false, performing: true, stopped: false), false, "the agent acts")
        expect.equal(DimmingRule.isAllowed(settingOn: true, hudHidden: false, performing: false, stopped: true), false, "Stop is on")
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
        let icon = DimmingExplanation(id: "card a", target: NSRect(x: 5, y: 5, width: 40, height: 40))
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
    //   fails_when=the click that ended it earlier counts for ever; or a card that came between brings it back by itself;
    //   no_claim=the press on the header (W302 on)
    report.test("U514", "a Note the user is done with stays without Dimming until its row is opened again") { expect in
        // Arrange
        var tracker = explainingLines()
        tracker.end()
        // Act and assert
        tracker.look(at: DimmingExplanation(id: "card a", target: NSRect(x: 300, y: 300, width: 20, height: 20)), windows: [editor])
        tracker.look(at: lines, windows: [editor])
        expect.equal(tracker.shown, nil, "after a card with a target of its own")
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
}
