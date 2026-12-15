// The rules of the Note panel as plain functions: which rows it shows and in what order, which Note is
// open, what a row says and what VoiceOver hears, how high the panel is, when a press on a header is a
// drag, and where the panel stays when another row opens (issue 78). Foundation only: scripts/hud-unit
// compiles this file without the rest of the HUD (hud-tests/unit/NoteRulesTests.swift).
import Foundation

/// One Note as the panel's rules see it.
///
/// Why it exists: the panel holds the Note without `--keep` (`note.json`) and up to five kept Notes
/// (`explain/kept/`), and the rules decide on their ids and order alone. Made by {@link NotePopup}
/// from the files `dw note` writes.
struct NoteRow: Equatable {
    let id: String
    /// The title `dw note` was given ("" when none).
    let title: String
    /// The order `dw note` showed it in: one count for kept Notes and the Note without `--keep`.
    let seq: Int
    /// True for a Note shown with `dw note --keep`.
    let kept: Bool
}

/// The Note panel: one panel with a row per Note, an accordion (issue 78).
///
/// Why it exists: a second question removed the answer to the first. Answers now stay until the
/// reader closes them, as rows of one panel: the open row is its header and its page, every other row
/// a header. Asked by {@link NotePopup} on every change of the Notes and of the open row.
enum NoteRule {
    /// Height of a row's header, in points: the header of the open row too.
    static let headerHeight = 32.0
    /// Kept Notes at most: `dw note --keep` closes the oldest to show a sixth.
    static let keptLimit = 5
    /// Points a press on a header moves before it drags the panel instead of opening the row.
    static let dragDistance = 3.0
    /// Seconds a fold takes (none with Reduce motion).
    static let foldSeconds = 0.2
    /// Seconds the bar says that the oldest kept Note was closed, unless a narration replaces it sooner.
    static let noticeSeconds = 4.0
    /// The least height of the open Note's header and page when no side of the anchor has room for all of it.
    static let leastOpenHeight = 120.0

    /// The rows from top to bottom: the kept Notes oldest first, then the Note without `--keep`.
    ///
    /// The order follows `seq` alone, so opening a row never moves another.
    ///
    /// @param notes - The Notes in any order (a folder's listing).
    static func rows(_ notes: [NoteRow]) -> [NoteRow] {
        notes.filter(\.kept).sorted { $0.seq < $1.seq } + notes.filter { !$0.kept }
    }

    /// The Note that is open.
    ///
    /// @param current - The Note open until now (nil for none).
    /// @param rows - The Notes there are now.
    /// @param arrived - Ids of the Notes that came since the last look.
    /// @returns The newest Note that arrived; else the one open until now while it is there; else the
    ///   newest left (after a close); nil when there is no Note.
    static func opened(current: String?, rows: [NoteRow], arrived: Set<String>) -> String? {
        if let newest = rows.filter({ arrived.contains($0.id) }).max(by: { $0.seq < $1.seq }) { return newest.id }
        if let current, rows.contains(where: { $0.id == current }) { return current }
        return rows.max(by: { $0.seq < $1.seq })?.id
    }

    /// A row's place among the kept Notes, `2/3`; nil for the Note without `--keep` and while fewer
    /// than two Notes are kept.
    static func place(of id: String, in rows: [NoteRow]) -> String? {
        let kept = rows.filter(\.kept)
        guard kept.count >= 2, let index = kept.firstIndex(where: { $0.id == id }) else { return nil }
        return "\(index + 1)/\(kept.count)"
    }

    /// The title a row shows: the Note's own, else `メモ`.
    static func shownTitle(_ title: String) -> String { title.isEmpty ? "メモ" : title }

    /// What VoiceOver reads for a row: `メモ 2/3、<title>`, without the place where the row shows none.
    static func accessibilityLabel(of row: NoteRow, in rows: [NoteRow]) -> String {
        let place = Self.place(of: row.id, in: rows).map { " \($0)" } ?? ""
        return "メモ\(place)、\(shownTitle(row.title))"
    }

    /// What VoiceOver says when a Note arrives: `メモ「<title>」（3 件中 3）`, without the count where the
    /// row shows no place.
    static func arrivalAnnouncement(of row: NoteRow, in rows: [NoteRow]) -> String {
        let kept = rows.filter(\.kept)
        let count = place(of: row.id, in: rows) == nil ? "" : "（\(kept.count) 件中 \((kept.firstIndex { $0.id == row.id } ?? 0) + 1)）"
        return "メモ「\(shownTitle(row.title))」\(count)"
    }

    /// The bar's line, for 4 s, when a sixth kept Note closed the oldest.
    static func oldestClosedLine(title: String) -> String { "古いメモ「\(shownTitle(title))」を閉じました" }

    /// The label of the lines `dw code` marked: `L53-59`, or `L53` for one line.
    static func linesLabel(from: Int, to: Int) -> String { from == to ? "L\(from)" : "L\(from)-\(to)" }

    /// The lines as a row shows them: with `未確認` when the IDE did not read them back.
    ///
    /// @param lines - The label `dw note --code` wrote (`L53-59`).
    /// @param checked - False when the selected text could not be read back from the IDE.
    static func linesText(_ lines: String, checked: Bool) -> String { checked ? lines : "\(lines) 未確認" }

    /// The panel's height: the open Note's header and page, plus a header per folded row, under the cap
    /// a single Note had (62 % of the usable height, at least 180).
    ///
    /// @param content - The open Note's page height in points.
    /// @param rows - How many rows there are, the open one included.
    /// @param usableHeight - The height of the usable frame of the panel's screen.
    static func panelHeight(content: Double, rows: Int, usableHeight: Double) -> Double {
        let whole = headerHeight * Double(rows) + content + 4
        return min(whole, max(180, usableHeight * 0.62))
    }

    /// The least height the panel is shrunk to when no side of the anchor has room: every folded row,
    /// and {@link NoteRule.leastOpenHeight} of the open Note; never more than the panel wants.
    static func leastHeight(rows: Int, panelHeight: Double) -> Double {
        min(panelHeight, headerHeight * Double(max(0, rows - 1)) + leastOpenHeight)
    }

    /// Whether a press on a header has moved far enough to drag the panel: from 3 pt on.
    static func startsDrag(dx: Double, dy: Double) -> Bool { (dx * dx + dy * dy).squareRoot() >= dragDistance }

    /// The panel's frame when another row opens, closes or changes its height: its top-left corner
    /// stays, moved only as far as the usable frame's edges need.
    ///
    /// Why it exists: the panel is placed once, beside the anchor of the Note that arrived; an earlier
    /// Note's anchor is a rectangle on a screen that has moved on since.
    static func reopenedFrame(_ frame: CGRect, height: Double, usable: CGRect) -> CGRect {
        let tall = min(height, Double(usable.height))
        var y = Double(frame.maxY) - tall
        if y < Double(usable.minY) { y = Double(usable.minY) }
        if y + tall > Double(usable.maxY) { y = Double(usable.maxY) - tall }
        return CGRect(x: Double(frame.minX), y: y, width: Double(frame.width), height: tall)
    }
}
