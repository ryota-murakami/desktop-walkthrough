// Text that comes in one character at a time (the setting "文を1文字ずつ表示", issue 324): how much of it is there after a
// time, and which page is written out. Plain functions, Foundation only: scripts/hud-unit compiles this file.
import Foundation

/// The rules of a text that is written out.
///
/// Why it exists: a page and a Note write themselves out in their own script (`startWriting` in explainer/page.html), a
/// Caption and a Prompt card in {@link LabelWriter}. Both follow one pace, and the HUD alone knows whether a text is new.
enum WritingRule {
    /// The setting that switches it on; off as installed.
    static let setting = "text.stream"
    /// Characters a second. The page's script has the same number.
    static let pace = 73.0
    /// What the address of a page ends with when it is to be written out. A query, not a fragment: with a fragment WebKit
    /// takes the next Note in the same file for a jump inside the page before, and loads nothing.
    static let query = "dw-write"

    /// The part of a text that is not written yet, by the clock and never by the frame.
    ///
    /// @param text - The whole text.
    /// @param seconds - Time since its first character was due.
    /// @returns The rest in UTF-16 units, as an attributed string counts; nil once the whole text is there.
    ///
    /// @example
    /// ```swift
    /// WritingRule.unwritten(in: "あいう", after: 0.02) // {1, 2}: あ is there
    /// WritingRule.unwritten(in: "あいう", after: 1)    // nil
    /// ```
    static func unwritten(in text: String, after seconds: TimeInterval) -> NSRange? {
        // A character is what the reader sees as one: が of two code points and an emoji of five come whole
        let written = Int((max(0, seconds) * pace).rounded(.down))
        guard let end = text.index(text.startIndex, offsetBy: written, limitedBy: text.endIndex), end < text.endIndex else { return nil }
        return NSRange(end..., in: text)
    }

    /// Whether a page that is loaded now is written out.
    ///
    /// @param settingOn - The setting.
    /// @param isNews - The page or the Note has just come: not shown again, not corrected, not put back by a new launch or a
    ///   resumed Record.
    /// @param goesInFront - It is laid in front of the user, and the HUD is not hidden.
    static func isWrittenOut(settingOn: Bool, isNews: Bool, goesInFront: Bool) -> Bool { settingOn && isNews && goesInFront }

    /// Whether the pages that came are news: one page at a time is what `dw explain` adds. A resumed Record brings all of
    /// its pages at once, and the user has read them.
    ///
    /// @param before - How many pages the list had.
    /// @param after - How many it has now.
    static func isNews(pagesBefore before: Int, after: Int) -> Bool { after == before + 1 }

    /// The address of a page's file, with the wish to write it out or without it.
    static func address(of file: String, writes: Bool) -> URL {
        let url = URL(fileURLWithPath: file)
        guard writes, var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        parts.query = query
        return parts.url ?? url
    }
}
