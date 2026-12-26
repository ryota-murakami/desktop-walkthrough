// The W assertions about the size a reader gives a code preview by a drag of its border (issue 317): W76 to W79, called at
// the end of Wiring.swift's cases about pinned previews. The handles read the real pointer (NSEvent.mouseLocation), so the
// cases call what a handle calls, with the frame it would ask for: P23 of the real-pointer check drags one.
import AppKit
@testable import StatusHUD

extension PreviewCheck {
    func resizing() {
        resizesPinsAndKeepsTheSize()
        keepsTheSizeForTheNextPreview()
        keepsTheSizeThroughOtherChanges()
        opensNothingDuringADrag()
    }

    /// Ask a handle for the frame its preview has once the pointer moved, as a drag of it does.
    ///
    /// @returns False when the preview has no such handle that shows.
    @discardableResult
    private func drag(_ edges: EdgeResizeHandle.Edges, of panel: CodePreviewPanel, x: CGFloat = 0, y: CGFloat = 0) -> Bool {
        guard let handle = views(EdgeResizeHandle.self, in: panel.panel.contentView).first(where: { $0.edges == edges && !$0.isHidden }) else { return false }
        var frame = panel.panel.frame
        if edges.contains(.left) { frame.origin.x += x; frame.size.width -= x }
        if edges.contains(.right) { frame.size.width += x }
        if edges.contains(.bottom) { frame.origin.y += y; frame.size.height -= y }
        if edges.contains(.top) { frame.size.height += y }
        handle.onResize?(frame)
        return true
    }

    /// The text of code-preview-size; nil when it is not there.
    private var savedSize: String? { try? String(contentsOfFile: codePreviewSizePath, encoding: .utf8) }

    /// No preview, no size kept, the pointer at rest on the empty desktop.
    private func startOverWithoutASize() {
        previews.forgetReaderSize()
        startOver()
    }

    private func resizesPinsAndKeepsTheSize() {
        // Value: protects=issue 317: a drag of a border changes the size of the preview, which is then the reader's: pinned, at
        //   that size and place while the pointer is elsewhere, and still a preview whose buttons work;
        //   fails_when=the preview closes when the pointer leaves it, a side that was not dragged moves, the drag of a border
        //   counts as one of the header, a preview gets smaller than three rows, or a handle covers a header button;
        //   why_new=no case changes a preview's size but by the text size (W20);
        //   seam=the handle's own onResize, called with the frame a drag asks for;
        //   no_claim=that a press of the pointer reaches the handle (P23)
        report.test("W76", "a drag of a preview's right edge makes it wider and pins it; dragged to nothing by its corner it stops at 360 pt and three rows; its header buttons lie over the handles") { expect in
            // Arrange
            startOverWithoutASize()
            let panel = hover(Fixture.board)
            let openedAt = panel?.panel.frame ?? .zero
            // Act: the right edge 60 pt to the left, then the pointer rests 10 s elsewhere
            let dragged = panel.map { drag([.right], of: $0, x: -60) }
            let pinned = panel?.isPinned
            leave()
            advance(10)
            let narrower = panel?.panel.frame ?? .zero
            // Act: the bottom right corner to the top left one
            if let panel { drag([.right, .bottom], of: panel, x: -2000, y: 2000) }
            let smallest = panel?.panel.frame ?? .zero
            // Act: what a press in the middle of each header button reaches
            let root = panel?.panel.contentView
            root?.layoutSubtreeIfNeeded()
            let reached = views(IconButton.self, in: root).filter { !$0.isHidden }.map { button -> Bool in
                let middle = button.convert(NSPoint(x: button.bounds.midX, y: button.bounds.midY), to: nil)
                return root?.hitTest(middle) === button
            }
            picture(panel, "w76-smallest")
            startOverWithoutASize()
            // Assert
            expect.equal([dragged, pinned], [true, true], "the handle was there, and the preview is pinned after the first step")
            expect.equal(narrower, NSRect(x: openedAt.minX, y: openedAt.minY, width: openedAt.width - 60, height: openedAt.height),
                         "its frame after 10 s with the pointer elsewhere: 60 pt narrower, the other three sides where they were")
            expect.equal(smallest, NSRect(x: openedAt.minX, y: openedAt.maxY - 104, width: 360, height: 104),
                         "its least size: 360 pt, and the header's 32 with three rows of 20 and 12 around them, at the same top left corner")
            expect.equal(reached, [true, true, true], "a press on the copy, the pin and the close button reaches it at the least size")
        }
    }

    private func keepsTheSizeForTheNextPreview() {
        // Value: protects=issue 317: the next preview opens at the size of the last drag, also after the HUD starts again, still
        //   with the linked rows in view; リセット of 位置とサイズ takes that back;
        //   fails_when=the size is lost with the preview or with the HUD, a preview of that size covers the page or opens on
        //   the rows over the linked ones alone, or the reset leaves the size;
        //   why_new=no size of a preview was kept before;
        //   seam=a second CodePreviews reads the file as the one of the next launch does; settings.perform, as the card's
        //   リセット button calls it;
        //   no_claim=a whole restart of the HUD
        report.test("W77", "the next preview opens at the size of the last drag, on its linked rows, also after a restart, and リセット of 位置とサイズ gives the computed size back") { expect in
            // Arrange: the size a preview has by itself
            startOverWithoutASize()
            let computed = hover(Fixture.board)?.panel.frame.size ?? .zero
            // Act: 90 pt narrower and as low as it goes; that preview closed, then another link
            if let panel = previews.unpinned { drag([.left, .bottom], of: panel, x: 90, y: 2000) }
            let saved = savedSize
            startOver()
            let next = hover(Fixture.card)
            let size = next?.panel.frame.size ?? .zero
            let rows = next.map { rowsInView($0) }
            let isBeside = next.map { !$0.panel.frame.intersects(explainer.panel.frame) }
            let afterARestart = CodePreviews().readerSize
            // Act: the reset
            settings.perform("explain.reset")
            let keptOnScreen = next?.panel.frame.size
            let savedAfterReset = savedSize
            startOver()
            let afterReset = hover(Fixture.board)?.panel.frame.size ?? .zero
            startOver()
            // Assert
            expect.equal(size, NSSize(width: computed.width - 90, height: 104), "the size of the next preview: 90 pt narrower, three rows")
            expect.equal(saved, "\(computed.width - 90),104.0", "code-preview-size after the drag")
            expect.equal(rows, "10-12", "the rows in view of Card.tsx#L12 in a preview of three rows")
            expect.equal(isBeside, true, "it lies beside the Explainer")
            expect.equal(afterARestart, size, "the size the previews of a HUD that starts now read")
            expect.equal(keptOnScreen, size, "the size of the open preview right after the reset")
            expect.equal(savedAfterReset, nil, "code-preview-size after the reset")
            expect.equal(afterReset, computed, "the size of the preview after the reset")
        }
    }

    private func keepsTheSizeThroughOtherChanges() {
        // Value: protects=issue 317: what changes a preview's computed size leaves a size the reader chose: the text size, the row
        //   of editor buttons, and a notice, which has its own size until its code comes;
        //   fails_when=a larger text gives the preview its computed size back, a least height that grew is written over the
        //   chosen one, a notice opens at the size for code or can be dragged, or its code comes at the computed size;
        //   why_new=W20 and W11 hold these changes for a computed size;
        //   seam=an editor that runs stands in through CodePreviews.runningApps, with the table written as dw writes it; the
        //   status of a file changes in the index, as dw writes it;
        //   no_claim=how the preview looks meanwhile
        report.test("W78", "a text size change, new editor buttons and a notice leave the size of the last drag; only a larger least height makes a preview taller, and the kept size stays") { expect in
            // Arrange: a preview of 25 rows, 60 pt narrower
            startOverWithoutASize()
            let table = "\(explainDir)/code/local.tsv"
            let wiredApps = previews.runningApps
            previews.runningApps = { [unowned self] in self.anEditorThatRuns }
            try? FileManager.default.removeItem(atPath: table)
            defer {
                settings.set("explain.zoom", 1)
                previews.runningApps = wiredApps
                try? FileManager.default.removeItem(atPath: table)
                startOverWithoutASize()
            }
            let panel = hover(Fixture.board)
            if let panel { drag([.right], of: panel, x: -60) }
            letTicksRun()
            let chosen = panel?.panel.frame ?? .zero
            // Act: larger text, then an editor button
            settings.set("explain.zoom", 1.5)
            letTicksRun()
            let zoomed = panel?.panel.frame
            settings.set("explain.zoom", 1)
            try? "acme/shop@\(Fixture.commit):src/board/Board.tsx\t\(codeFilesDir)/0001.txt\n".write(toFile: table, atomically: true, encoding: .utf8)
            let gotItsButton = reach(within: 3) { panel?.editorRow.arrangedSubviews.count == 1 }
            let withButton = panel?.panel.frame
            // Act: as low as it goes with the button, then the text at 150 %
            if let panel { drag([.bottom], of: panel, y: 2000) }
            let lowest = panel?.panel.frame.height
            let saved = savedSize
            settings.set("explain.zoom", 1.5)
            letTicksRun()
            let lowestZoomed = panel?.panel.frame.height
            let savedZoomed = savedSize
            settings.set("explain.zoom", 1)
            // Act: a link whose file dw could not read
            startOver()
            let notice = hover(Fixture.status("missing"))
            let noticeHeight = notice?.panel.frame.height
            let canBeDragged = notice.map { drag([.right], of: $0, x: -60) }
            // Assert
            expect.equal(zoomed, chosen, "the frame at a text size of 150 %")
            expect.equal([gotItsButton, withButton == chosen], [true, true], "an editor button came, and the frame is the same")
            expect.equal([lowest, lowestZoomed], [136, 172], "the least height with an editor button at 100 % and at 150 %")
            expect.equal(savedZoomed, saved, "code-preview-size once the larger text made the preview taller")
            expect.equal(noticeHeight, 84, "the height of a notice: the header's 32 and two rows of 20 with 12 around them")
            expect.equal(canBeDragged, false, "a notice can be dragged by its right edge")
        }
    }

    private func opensNothingDuringADrag() {
        // Value: protects=issue 317: while a border is dragged no other preview opens, wherever the pointer passes; the drag of a
        //   fifth preview closes the oldest pinned one, as every fifth pin does;
        //   fails_when=the pointer that runs ahead of the edge over a link opens a preview under the drag, previews stay shut
        //   after the button is up, or a fifth pinned preview stays;
        //   why_new=W14 pins with the pin button, and no case holds the button over a link;
        //   seam=CodePreviews.buttons, which says that the button is down;
        //   no_claim=the real button
        report.test("W79", "while a border is dragged no other preview opens; a drag that pins a fifth preview closes the oldest") { expect in
            // Arrange: four pinned previews and one that follows the pointer
            startOverWithoutASize()
            for link in Fixture.pins.prefix(4) {
                if let panel = hover(link) { press("コードをピン留め", in: panel) }
            }
            let fifth = hover(Fixture.pins[4])
            defer {
                heldButtons = 0
                startOverWithoutASize()
            }
            // Act: a drag begins, and the pointer rests a second on another link with the button down
            heldButtons = 1
            if let fifth { drag([.right], of: fifth, x: -40) }
            let pinned = previews.pinned.map { $0.link?.lines?.lowerBound ?? 0 }
            rest(on: Fixture.pins[5])
            advance(1)
            let openedDuringTheDrag = previews.unpinned != nil
            // Act: the button is let go, and the pointer rests on that link
            heldButtons = 0
            letTicksRun()
            advance(0.3)
            let opensAfterwards = reach { self.previews.unpinned != nil }
            // Assert
            expect.equal(pinned, [50, 90, 130, 170], "first rows of the links that are pinned after the drag began, oldest first")
            expect.equal(openedDuringTheDrag, false, "a preview opened for a link under the pointer during the drag")
            expect.equal(opensAfterwards, true, "a preview opens for that link once the button is up")
        }
    }
}
