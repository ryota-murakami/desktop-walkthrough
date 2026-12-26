// Tests of a text that comes in one character at a time (issue 324): how much of it is there, and which page is written out.
import Foundation

func writingRuleTests(_ report: TestReport) {
    /// The text the user sees after a time.
    func seen(_ text: String, _ seconds: TimeInterval) -> String {
        guard let rest = WritingRule.unwritten(in: text, after: seconds) else { return text }
        return (text as NSString).substring(to: rest.location)
    }

    // Value: protects=issue 324: a Caption's words come at 73 characters a second by the clock, and the whole text is there
    //   in the end; fails_when=the pace counts frames, the last character never comes, or a clock that stands before the
    //   start gives a range outside the text;
    //   seam=none, a pure function; no_claim=what the label draws (W372)
    report.test("U600", "73 characters of a Caption are there after a second, and none before it begins") { expect in
        let text = String(repeating: "あ", count: 100)
        expect.equal(seen(text, 0).count, 0, "at the start")
        expect.equal(seen(text, 0.5).count, 36, "after half a second")
        expect.equal(seen(text, 1).count, 73, "after a second")
        expect.equal(seen(text, 2), text, "after two")
        expect.equal(seen(text, -1).count, 0, "before the start")
        expect.equal(WritingRule.unwritten(in: "", after: 0) == nil, true, "an empty text is whole")
    }

    // Value: protects=issue 324: a が of two code points and a family of seven come whole; fails_when=the text is cut inside a
    //   character, which draws a box or a loose mark for a frame; seam=none; no_claim=the font
    report.test("U601", "a character made of several code points comes in one piece") { expect in
        let text = "👨‍👩‍👧か\u{3099}ん"
        expect.equal(seen(text, 1.5 / 73), "👨‍👩‍👧", "the first")
        expect.equal(seen(text, 2.5 / 73), "👨‍👩‍👧か\u{3099}", "the second")
    }

    // Value: protects=issue 324: only a page the user sees arrive is written out; fails_when=a page they have read, one that
    //   comes behind their window, or all pages of a resumed Record are written again; seam=none;
    //   no_claim=how the HUD learns what came (W370, W371)
    report.test("U602", "a page is written out when it is new, alone and in front, and the setting is on") { expect in
        expect.equal(WritingRule.isWrittenOut(settingOn: true, isNews: true, goesInFront: true), true, "a new page")
        expect.equal(WritingRule.isWrittenOut(settingOn: false, isNews: true, goesInFront: true), false, "the setting is off")
        expect.equal(WritingRule.isWrittenOut(settingOn: true, isNews: false, goesInFront: true), false, "read before")
        expect.equal(WritingRule.isWrittenOut(settingOn: true, isNews: true, goesInFront: false), false, "behind the app's window")
        expect.equal(WritingRule.isNews(pagesBefore: 0, after: 1), true, "the first page")
        expect.equal(WritingRule.isNews(pagesBefore: 4, after: 5), true, "one more")
        expect.equal(WritingRule.isNews(pagesBefore: 0, after: 6), false, "a resumed Record")
        expect.equal(WritingRule.isNews(pagesBefore: 5, after: 5), false, "an older page named again")
    }

    // Value: protects=issue 324: two Notes one after the other are both loaded; fails_when=the wish is a fragment, which WebKit
    //   takes for a jump inside the Note before, or a folder's space or # breaks the address;
    //   seam=none; no_claim=that WebKit loads it (W371)
    report.test("U603", "the wish to write a page out is a query of its address, and the file stays the same") { expect in
        let file = "/tmp/a b/#1/note.html"
        let asked = WritingRule.address(of: file, writes: true), plain = WritingRule.address(of: file, writes: false)
        expect.equal(asked.query ?? "", "dw-write", "the query")
        expect.equal(asked.fragment == nil, true, "no fragment")
        expect.equal(asked.path, file, "the file asked for")
        expect.equal(plain, URL(fileURLWithPath: file), "without the wish the address of today")
    }
}
