// Tests of the UI term label's rules (issue 356): what it says, where it stands, when it comes and goes, and where the
// Screen border is.
import Foundation

func uiTermRuleTests(_ report: TestReport) {
    // Value: protects=issue 356: the label says the part with its surface before it, and a surface alone by its name;
    //   fails_when=the surface is left out, or a surface without a part is said twice; seam=none, a pure function;
    //   no_claim=which part is found (W500)
    report.test("U697", "the UI term label names a part with its surface before it, and a place without a part by its surface") { expect in
        expect.equal(UITermRule.words(surface: "Status bar", part: "Explainer button"), "Status bar › Explainer button", "a part")
        expect.equal(UITermRule.words(surface: "Annotation", part: "Annotation"), "Annotation", "a surface")
        expect.equal(UITermRule.words(surface: "Mirror", part: nil), "Mirror", "a place without a part")
        expect.equal(UITermRule.words(surface: nil, part: "Clear banner"), "Clear banner", "a thing on no surface")
    }

    // Value: protects=issue 356: the whole label is in its area and off the pointer, on each side of the display;
    //   fails_when=the label is cut at the right or the bottom edge, or lies over the Status bar in Default Layout, where the
    //   area ends under the bar; seam=none, a pure function; no_claim=how it looks
    report.test("U698", "the UI term label stands right of and under the pointer, and on the other side where the display ends") { expect in
        let area = CGRect(x: 0, y: 0, width: 1500, height: 900), size = CGSize(width: 200, height: 50)
        expect.equal(UITermRule.frame(pointer: CGPoint(x: 700, y: 500), size: size, in: area), CGRect(x: 714, y: 430, width: 200, height: 50), "in the middle")
        expect.equal(UITermRule.frame(pointer: CGPoint(x: 1490, y: 500), size: size, in: area), CGRect(x: 1276, y: 430, width: 200, height: 50), "at the right edge")
        expect.equal(UITermRule.frame(pointer: CGPoint(x: 700, y: 10), size: size, in: area), CGRect(x: 714, y: 30, width: 200, height: 50), "at the bottom edge")
        expect.equal(UITermRule.frame(pointer: CGPoint(x: 700, y: 925), size: size, in: area), CGRect(x: 714, y: 846, width: 200, height: 50), "over a bar above the area")
    }

    // Value: protects=issue 356: the label comes to a pointer that rests for 0.3 s, looks again every 0.25 s, and goes at a
    //   move, a scroll and a press; fails_when=it comes to a pointer that works, a trembling hand keeps it away, or a press
    //   or a scroll leaves it there; seam=none, a value stepped by a clock of the test; no_claim=the HUD's own timer (W500)
    report.test("U699", "the UI term label comes once the pointer rests for 0.3 s and goes at a move, a scroll or a press") { expect in
        var rest = UITermRest()
        func step(_ x: Double, _ now: Double, clicks: UInt32 = 7, scrolls: UInt32 = 3, isHeld: Bool = false) -> UITermRest.Step {
            rest.step(pointer: CGPoint(x: x, y: 100), clicks: clicks, scrolls: scrolls, isHeld: isHeld, now: now)
        }
        expect.equal(step(10, 0), .leave, "it arrives")
        expect.equal(step(12, 0.2), .wait, "2 pt further is rest")
        expect.equal(step(12, 0.3), .look, "after 0.3 s")
        expect.equal(step(12, 0.4), .wait, "looked at just now")
        expect.equal(step(12, 0.55), .look, "0.25 s after the first look")
        expect.equal(step(20, 0.6), .leave, "it goes on")
        expect.equal(step(20, 0.8), .wait, "0.2 s at the new place")
        expect.equal(step(20, 0.9), .look, "0.3 s at the new place")
        expect.equal(step(20, 1, scrolls: 4), .leave, "a scroll under a still pointer")
        expect.equal(step(20, 1.3, scrolls: 4), .look, "0.3 s after the scroll")
        expect.equal(step(20, 1.4, clicks: 8, scrolls: 4, isHeld: true), .press, "a press")
        expect.equal(step(20, 1.8, clicks: 8, scrolls: 4, isHeld: true), .leave, "the button is still held")
        expect.equal(step(20, 2.05, clicks: 8, scrolls: 4), .wait, "0.25 s after the release")
        expect.equal(step(20, 2.1, clicks: 8, scrolls: 4), .look, "0.3 s after the release")
    }

    // Value: protects=issue 356: the window of the Screen border covers the display, and only the line is the border;
    //   fails_when=the middle of the screen is named Screen border, a line half a point wide cannot be hit, or the clear
    //   corner outside the round line counts; seam=none, a pure function; no_claim=the window's own size (W501)
    report.test("U700", "the Screen border is where its line is, on every side and round the corners") { expect in
        let display = CGSize(width: 1512, height: 982)
        func isOn(_ x: Double, _ y: Double, _ width: Double = 2) -> Bool { UITermRule.isOnBorder(CGPoint(x: x, y: y), of: display, lineWidth: width) }
        expect.equal([isOn(700, 1), isOn(1511, 400), isOn(700, 981), isOn(1, 400)], [true, true, true, true], "on each side")
        expect.equal([isOn(700, 9), isOn(756, 491), isOn(1400, 900)], [false, false, false], "inside")
        expect.equal([isOn(0.5, 0.5), isOn(1511.5, 981.5)], [false, false], "outside the round corner")
        expect.equal(isOn(5, 5), true, "on the round corner")
        expect.equal([isOn(700, 5, 0.5), isOn(700, 13, 8)], [true, true], "a thin line and a wide one")
    }
}
