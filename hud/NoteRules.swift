// The rules of the Note panel as plain functions: which rows it shows and in what order, which Note is
// open, what a row says and what VoiceOver hears, how high the panel is, when a press on a header is a
// drag, and where the panel stays when another row opens (issue 78); and the rectangle of a selection
// read from its colour where the IDE does not answer (issue 76). Foundation only: scripts/hud-unit
// compiles this file without the rest of the HUD (hud-tests/unit/NoteRulesTests.swift).
import Foundation

/// One Note as the panel's rules see it.
///
/// Why it exists: the panel holds the Note without `--keep` (`note.json`) and up to five kept Notes
/// (`explain/kept/`), and the rules decide on their ids and order alone. Made by {@link NotePanel}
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
/// a header. Asked by {@link NotePanel} on every change of the Notes and of the open row.
enum NoteRule {
    /// Height of a row's header, in points: the header of the open row too.
    static let headerHeight = 32.0
    /// Kept Notes at most: `dw note --keep` closes the oldest to show a sixth.
    static let keptLimit = 5
    /// Points a press on a header moves before it drags the panel instead of opening the row.
    static let dragDistance = 3.0
    /// Seconds a fold takes.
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

    /// The title a row shows: the Note's own, else `説明バナー`.
    static func shownTitle(_ title: String) -> String { title.isEmpty ? "説明バナー" : title }

    /// What VoiceOver reads for a row: `説明バナー 2/3、<title>`, without the place where the row shows none.
    static func accessibilityLabel(of row: NoteRow, in rows: [NoteRow]) -> String {
        let place = Self.place(of: row.id, in: rows).map { " \($0)" } ?? ""
        return "説明バナー\(place)、\(shownTitle(row.title))"
    }

    /// What VoiceOver says when a Note arrives: `説明バナー「<title>」（3 件中 3）`, without the count where the
    /// row shows no place.
    static func arrivalAnnouncement(of row: NoteRow, in rows: [NoteRow]) -> String {
        let kept = rows.filter(\.kept)
        let count = place(of: row.id, in: rows) == nil ? "" : "（\(kept.count) 件中 \((kept.firstIndex { $0.id == row.id } ?? 0) + 1)）"
        return "説明バナー「\(shownTitle(row.title))」\(count)"
    }

    /// The bar's line, for 4 s, when a sixth kept Note closed the oldest.
    static func oldestClosedLine(title: String) -> String { "古い説明バナー「\(shownTitle(title))」を閉じました" }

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

/// What the HUD told `dw note` of a Note in its shown file (`note-shown.json`, `<id>-shown.json`): the panel's
/// frame and whether the Note's text fits in its page.
struct NoteShownReport: Equatable {
    let frame: CGRect
    let whole: Bool
}

/// The reports of the Notes on screen that went into their shown files.
///
/// Why it exists: a report is written only when it differs from the one the file holds, as a write into the
/// kept Notes' folder makes the HUD read that folder again. `dw note` prints the frame and `dw pause` reads the
/// fit, so the file must hold the newest report: a report counts as in the file only once its write succeeded
/// (issue 177). Owned by {@link NotePanel}, which hands each report to {@link NoteShownLog.report} with the
/// write itself, and asks {@link NoteShownLog.pending} on every refresh tick.
struct NoteShownLog {
    /// The last report of each Note that counts as in its file, by id.
    private var written: [String: NoteShownReport] = [:]
    /// The newest report of each Note, written or not, by id.
    private var newest: [String: NoteShownReport] = [:]

    /// Write `next` for Note `id` unless it is the last report and the file is there.
    ///
    /// @param next - The report as the panel stands now.
    /// @param id - The Note's id.
    /// @param fileExists - Whether the Note's shown file is there.
    /// @param write - Writes the file; true when the write succeeded.
    /// @returns Whether a write was asked for.
    @discardableResult
    mutating func report(_ next: NoteShownReport, of id: String, fileExists: Bool, write: () -> Bool) -> Bool {
        // The newest report, also one the file already holds: a failed write before it is no longer pending
        newest[id] = next
        // A file that went holds no report: the next one is written, and stays pending until a write succeeds
        if !fileExists { written[id] = nil }
        guard written[id] != next else { return false }
        // Only a write that succeeded puts the report in the file: one that failed stays pending for the next tick
        if write() { written[id] = next }
        return true
    }

    /// The newest report of Note `id` when its file does not hold it (its write failed): {@link NotePanel.refresh}
    /// reports it again on the next tick. Nil when the file holds the newest report.
    func pending(of id: String) -> NoteShownReport? {
        guard let last = newest[id], written[id] != last else { return nil }
        return last
    }

    /// Forget a Note that is no longer a row of the panel.
    mutating func forget(_ id: String) {
        written[id] = nil
        newest[id] = nil
    }
}

/// The rectangle of a selection a JetBrains editor paints, read from a capture of its window, where
/// the IDE answers nothing to accessibility (issue 76).
///
/// Why it exists: `dw code` reads the selection's bounds from the IDE first (`StatusHUD --editor-state`);
/// some editors answer nothing, and the walkthrough of 2026-12-14 measured the band instead. Asked by
/// `StatusHUD --selection-band`, which `dw code` runs on a capture of the window.
enum SelectionBandRule {
    /// The selection's blue: blue 60 to 150, above red by 40 and above green by 15 (rgb 33, 60, 87 in
    /// the owner's dark theme; the minimap's tokens and the inlay hints stay out).
    static func isSelection(red: Int, green: Int, blue: Int) -> Bool {
        (60...150).contains(blue) && blue - red >= 40 && blue - green >= 15
    }

    /// The band's rectangle in screen points from the top-left corner.
    ///
    /// Every second row and every fourth column are read; a row counts when its blue runs over 300 px.
    /// The longest run of such rows (gaps up to 6 px) is the band. The minimap paints the selection's
    /// visible part to the right of the editor, so the right edge is where the shorter rows end.
    ///
    /// @param width - The capture's width in px.
    /// @param height - The capture's height in px.
    /// @param pixel - The colour at (x, y) px, from the capture's top-left corner.
    /// @param windowOrigin - The window's top-left corner on screen, in points.
    /// @param windowWidth - The window's width in points: the capture's scale is `width / windowWidth`.
    /// @returns nil when no band is found.
    static func rectangle(width: Int, height: Int, pixel: (Int, Int) -> (Int, Int, Int),
                          windowOrigin: CGPoint, windowWidth: Double) -> CGRect? {
        guard width > 0, height > 0, windowWidth > 0 else { return nil }
        let scale = Double(width) / windowWidth
        var rows: [(y: Int, first: Int, last: Int)] = []
        for y in stride(from: 0, to: height, by: 2) {
            var first = -1, last = -1, count = 0
            for x in stride(from: 0, to: width, by: 4) {
                let (r, g, b) = pixel(x, y)
                guard isSelection(red: r, green: g, blue: b) else { continue }
                if first < 0 { first = x }
                last = x
                count += 1
            }
            if count * 4 > 300 { rows.append((y, first, last)) }
        }
        guard !rows.isEmpty else { return nil }
        // The longest run of rows with gaps of 6 px at most
        var best = (from: 0, to: 0), runStart = 0
        for index in 1..<max(1, rows.count) where rows[index].y - rows[index - 1].y > 6 {
            if index - 1 - runStart > best.to - best.from { best = (runStart, index - 1) }
            runStart = index
        }
        if rows.count - 1 - runStart > best.to - best.from { best = (runStart, rows.count - 1) }
        let band = rows[best.from...best.to]
        let left = band.map(\.first).min() ?? 0
        let ends = band.map(\.last).sorted()
        let right = ends[ends.count / 5]
        let top = band.first!.y, bottom = band.last!.y
        return CGRect(x: (Double(windowOrigin.x) + Double(left) / scale).rounded(),
                      y: (Double(windowOrigin.y) + Double(top) / scale).rounded(),
                      width: (Double(right - left) / scale).rounded(),
                      height: (Double(bottom - top + 2) / scale).rounded())
    }
}
