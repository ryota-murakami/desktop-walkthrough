// The Input box reads a private pasteboard so this check never changes the system clipboard.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    /// Exercise the real text view, undo manager and attachment files at the end of phaseInputBox.
    func checkInputAttachments(window: KeyWindowStandIn) {
        let view = hud.inputBox.textView
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let folder = "\(stateDir)/attachments"
        let files = FileManager.default
        let png = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=") ?? Data()
        boxKeyboard(true, window: window)

        // Value: protects=issue 98, pasting a screenshot inserts just its path as one edit
        //   fails_when=the picture disappears, the path is wrong, or undo takes the earlier text too
        //   no_claim=the system clipboard or a physical Command-V;
        //   detail=paste a PNG, accept files dropped as URLs and undo each insertion in one step
        report.test("W160", "a pasted PNG puts its saved path at the caret and one undo restores the Draft") { expect in
            // Arrange
            boxText("左右")
            view.setSelectedRange(NSRange(location: 1, length: 0))
            view.undoManager?.removeAllActions()
            board.setData(png, forType: .png)
            // Act
            let accepted = view.readSelection(from: board)
            let names = (try? files.contentsOfDirectory(atPath: folder)) ?? []
            let path = "\(folder)/\(names.first ?? "missing")"
            let bytes = try? Data(contentsOf: URL(fileURLWithPath: path))
            let pasted = view.string
            view.undoManager?.undo()
            // Assert
            expect.equal(accepted, true, "the text view accepted the picture")
            expect.equal(names.count, 1, "one attachment")
            expect.equal(try? files.attributesOfItem(atPath: folder)[.posixPermissions] as? Int, 0o700, "private attachments folder")
            expect.equal(try? files.attributesOfItem(atPath: path)[.posixPermissions] as? Int, 0o600, "private PNG")
            expect.equal(bytes.map { Array($0.prefix(8)) }, [137, 80, 78, 71, 13, 10, 26, 10], "PNG signature")
            expect.equal(pasted, "左 \(path) 右", "the path at the caret, separate from the Draft")
            expect.equal(view.string, "左右", "the Draft after one undo")
        }

        // Value: protects=another screenshot pasted in the same second gets the next free filename
        //   fails_when=a name conflict aborts the paste or overwrites the first PNG
        //   no_claim=simultaneous HUD processes
        report.test("W203", "a second picture pasted in the same second skips a taken name and keeps the earlier file") { expect in
            // Arrange
            let date = Calendar(identifier: .gregorian).date(from: DateComponents(year: 2026, month: 4, day: 2, hour: 15, minute: 7, second: 3))!
            let first = URL(fileURLWithPath: "\(folder)/20260402-150703-1.png")
            let next = URL(fileURLWithPath: "\(folder)/20260402-150703-2.png")
            let earlier = Data("earlier file".utf8)
            try? earlier.write(to: first)
            try? files.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder)
            // Act
            let pasted = try? InputAttachments.text(from: board, type: .png, at: date)
            // Assert
            expect.equal(pasted, next.path + " ", "the first free filename")
            expect.equal(try? Data(contentsOf: first), earlier, "the original file")
            expect.equal(try? Data(contentsOf: next), png, "the new screenshot")
            expect.equal(try? files.attributesOfItem(atPath: folder)[.posixPermissions] as? Int, 0o700, "existing folder is private too")
        }

        // Value: protects=file URLs from a paste or drop come before any picture data
        //   fails_when=the paths run together, are copied or lack quotes, or undo takes only one out
        //   no_claim=Finder's pointer events
        report.test("W161", "the Input box accepts a file drop, quotes paths with spaces and undoes every path together") { expect in
            // Arrange
            boxText("")
            view.undoManager?.removeAllActions()
            let before = try? files.contentsOfDirectory(atPath: folder)
            board.clearContents()
            board.writeObjects([NSURL(fileURLWithPath: "/tmp/a b.png"), NSURL(fileURLWithPath: "/tmp/c.txt")])
            // Act
            let accepted = view.readSelection(from: board, type: .fileURL)
            let pasted = view.string
            view.undoManager?.undo()
            // Assert
            expect.equal(view.acceptableDragTypes.contains(.fileURL), true, "file URL drop enabled")
            expect.equal(accepted, true, "the text view accepted the files")
            expect.equal(pasted, "\"/tmp/a b.png\" /tmp/c.txt", "paths in order")
            expect.equal(view.string, "", "after one undo")
            expect.equal(try? files.contentsOfDirectory(atPath: folder), before, "no copied files")

            // A second drop at the end of a path must start a separate path.
            boxText("/tmp/first.txt")
            view.setSelectedRange(NSRange(location: 14, length: 0))
            view.undoManager?.removeAllActions()
            expect.equal(view.readSelection(from: board, type: .fileURL), true, "another drop")
            expect.equal(view.string, "/tmp/first.txt \"/tmp/a b.png\" /tmp/c.txt", "a space between drops")
            view.undoManager?.undo()
            expect.equal(view.string, "/tmp/first.txt", "one undo leaves the earlier path intact")
        }

        // Value: protects=plain text copied with a preview; fails_when=Paste inserts a picture path
        //   no_claim=which formats a given app offers
        report.test("W253", "text copied with a PNG preview pastes at the caret without saving a picture") { expect in
            // Arrange
            boxText("左右")
            view.setSelectedRange(NSRange(location: 1, length: 0))
            let before = try? files.contentsOfDirectory(atPath: folder)
            let item = NSPasteboardItem()
            item.setData(png, forType: .png)
            item.setString("one\ttwo", forType: .string)
            board.clearContents()
            board.writeObjects([item])
            // Act
            let accepted = view.readSelection(from: board)
            // Assert
            expect.equal(accepted, true, "the text view accepted the text")
            expect.equal(view.string, "左one\ttwo右", "text at the caret")
            expect.equal(try? files.contentsOfDirectory(atPath: folder), before, "no copied preview")
        }

        // Value: protects=files keep their paths even when a pasteboard provides a PNG preview
        //   fails_when=Paste saves a copy of the preview or inserts the file's display name
        //   no_claim=which formats a given app offers
        report.test("W202", "a file URL takes precedence over a picture preview and a text label on paste") { expect in
            // Arrange
            boxText("左右")
            view.setSelectedRange(NSRange(location: 1, length: 0))
            let before = try? files.contentsOfDirectory(atPath: folder)
            let item = NSPasteboardItem()
            item.setString("Photo", forType: .string)
            item.setData(png, forType: .png)
            item.setString("file:///tmp/a%20b.png", forType: .fileURL)
            board.clearContents()
            board.writeObjects([item])
            // Act
            let accepted = view.readSelection(from: board)
            // Assert
            expect.equal(accepted, true, "the text view accepted the file")
            expect.equal(view.string, "左 \"/tmp/a b.png\" 右", "the original file at the caret")
            expect.equal(try? files.contentsOfDirectory(atPath: folder), before, "no copied preview")
        }

        // Value: protects=an oversized image leaves no path, changes no text and shows a four-second hint
        //   fails_when=the box saves a picture over 20 MB or silently discards it
        //   no_claim=picture data on the general pasteboard
        report.test("W162", "a PNG over 20 MB leaves no file, preserves the selection and explains the limit for four seconds") { expect in
            // Arrange
            boxText("下書き")
            view.setSelectedRange(NSRange(location: 1, length: 1))
            let before = try? files.contentsOfDirectory(atPath: folder)
            var oversized = png
            oversized.count = 20 * 1024 * 1024 + 1
            board.clearContents()
            board.setData(oversized, forType: .png)
            // Act
            _ = view.readSelection(from: board)
            let hint = hud.inputBox.keyHintsLabel.stringValue
            clock.now += 4
            hud.inputBox.tick()
            // Assert
            expect.equal(hint, "画像が大きすぎます（20 MB まで）", "size hint")
            expect.equal(hud.inputBox.keyHintsLabel.stringValue, "⌘⏎ Side question · ⇧⏎ 改行 · Esc×2 消去", "hint after four seconds")
            expect.equal(view.string, "下書き", "text")
            expect.equal(view.selectedRange(), NSRange(location: 1, length: 1), "selection")
            expect.equal(try? files.contentsOfDirectory(atPath: folder), before, "no new file")
        }

        // Value: protects=a picture stays available for seven days after sending or while in a Draft
        //   fails_when=startup removes either file, or fails to remove the unused one
        //   no_claim=the agent opening a picture named by the Prompt
        report.test("W200", "startup keeps a picture sent from an eight-day-old Draft and a Draft's own picture, and removes only the unused one") { expect in
            // Arrange
            let old = Date().addingTimeInterval(-8 * 24 * 60 * 60)
            let sent = "\(folder)/20260101-150000-1.png"
            try? png.write(to: URL(fileURLWithPath: sent))
            try? files.setAttributes([.modificationDate: old], ofItemAtPath: sent)
            boxText("見てください \(sent)")
            let before = (try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? ""
            // Act: send through the same route as Return and carry the saved picture into a fresh HUD.
            hud.inputBox.press(.enter(shift: false, option: false))
            let inbox = (try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? ""
            let next = firstLaunchFolder("pictures", appliedBefore: true, frames: earlierFrames())
            let sentCopy = "\(next)/attachments/20260101-150000-1.png"
            let draft = "\(next)/attachments/20260101-150000-2.png"
            let unused = "\(next)/attachments/20260101-150000-3.png"
            try? files.createDirectory(atPath: "\(next)/attachments", withIntermediateDirectories: true)
            try? files.copyItem(atPath: sent, toPath: sentCopy)
            for path in [draft, unused] {
                try? png.write(to: URL(fileURLWithPath: path))
                try? files.setAttributes([.modificationDate: old], ofItemAtPath: path)
            }
            try? draft.write(toFile: "\(next)/mirror-draft.txt", atomically: true, encoding: .utf8)
            let launched = firstLaunch(in: next)
            // Assert
            expect.equal(inbox.count > before.count, true, "the Prompt reached the inbox")
            expect.equal(mtime(sent).map { Date().timeIntervalSince($0) < 60 }, true, "the send refreshed the picture")
            expect.equal(launched?.inputText, draft, "the restored Draft")
            expect.equal([exists(sentCopy), exists(draft), exists(unused)], [true, true, false], "sent, in the Draft, unused")
        }

        // Value: protects=failed saves never leave broken paths
        //   fails_when=the box inserts a path anyway or fails to explain the error
        //   no_claim=the message of each possible filesystem error
        report.test("W201", "a picture that cannot be saved leaves the Draft unchanged and the next paste clears the failure") { expect in
            // Arrange: a regular file in place of the attachments folder
            try? files.moveItem(atPath: folder, toPath: folder + "-kept")
            files.createFile(atPath: folder, contents: Data())
            boxText("保持")
            board.clearContents()
            board.setData(png, forType: .png)
            // Act
            _ = view.readSelection(from: board)
            let failed = [view.string, hud.inputBox.keyHintsLabel.stringValue]
            unlink(folder)
            try? files.moveItem(atPath: folder + "-kept", toPath: folder)
            view.setSelectedRange(NSRange(location: 2, length: 0))
            let retried = view.readSelection(from: board)
            // Assert
            expect.equal(failed, ["保持", "画像を保存できませんでした"], "a failed save")
            expect.equal(retried, true, "the retry")
            expect.equal(view.string.hasPrefix("保持 \(folder)/"), true, "the path follows the text")
            expect.equal(hud.inputBox.keyHintsLabel.stringValue, "⌘⏎ Side question · ⇧⏎ 改行 · Esc×2 消去", "the hint after a retry")
        }
    }
}
