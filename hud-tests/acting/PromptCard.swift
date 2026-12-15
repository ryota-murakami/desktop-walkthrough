// The acting check's Prompt card and the files it shares with `dw` (issue 71): a press on a card whose
// `ask.json` is missing or empty (W93). Read from the HUD's own files. It runs after the late answers
// (LatePromptAnswer.swift) and before the layouts, which move the bar.
import AppKit

extension ActingCheck {
    // MARK: the Prompt card's files

    /// The `text` of every line in `bridge/inbox.jsonl`, in order (none while the file is missing).
    private func inboxLines() -> [String] {
        let body = (try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? ""
        return body.split(separator: "\n").compactMap { line in
            guard let data = line.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
            return object["text"] as? String
        }
    }

    /// Open a card from `ask.json` and wait until both of its answers can be pressed.
    ///
    /// @param json - The card's `ask.json`, as `cmd_ask` in scripts/dw writes it.
    /// @param id - The card's id, the same as in `json`.
    /// @returns Whether the card came up within 5 s.
    private func openCard(_ json: String, id: String) -> Bool {
        try? json.write(toFile: askPath, atomically: true, encoding: .utf8)
        return reach(within: 5) {
            self.hud.askID == id && self.hud.askPanel.isVisible && self.hud.askOK.isEnabled && self.hud.askNo.isEnabled
        }
    }

    /// W93: presses on Prompt cards and the files they share with `dw`.
    func phasePromptCard() {
        defer {
            // Leave no card, waiter, answer or pending press for the layouts
            for path in [askPath, askHeldPath, askWaiterPath, askAnswerPath] { try? FileManager.default.removeItem(atPath: path) }
            hud.pendingInput = nil
            hud.pendingBar.removeFromSuperlayer()
            hud.refresh()
            reach { !self.hud.askPanel.isVisible }
        }

        // Value: protects=issue 71, point 8: a press on a card whose ask.json dw has removed reaches the inbox as a late
        //   answer and makes no ask.json; a press on a card whose ask.json is empty (a writer cut short) reaches the inbox
        //   and leaves the empty file where it was, and the HUD keeps no copy under its held name;
        //   fails_when=answerAsk takes a missing or an empty ask.json for the card pressed (the empty file goes, or an
        //   answer is written), makes a file, or leaves its held copy behind (the take by rename without its put-back);
        //   why_new=W90 and W91 press with ask.json holding a card (another one, or the one pressed); U274 holds the route
        //   of a missing ask.json but not the read of the file in answerAsk;
        //   seam=ask.json removed or emptied on this thread right before the press, so no 0.25 s refresh runs in between;
        //   inbox.jsonl, ask.json and the held name read back;
        //   no_claim=who empties ask.json (dw writes it by rename since issue 71); a card the HUD shows for an empty file
        //   (it shows none: the file does not parse)
        report.test("W93", "a press on a Prompt card whose ask.json is missing or empty reaches the inbox and leaves the file as it was") { expect in
            // Arrange: no dw process waits
            for path in [askWaiterPath, askAnswerPath, askHeldPath] { try? FileManager.default.removeItem(atPath: path) }
            let card = { (id: String, text: String) in
                "{\"buttons\":[],\"icon\":\"❓\",\"id\":\"\(id)\",\"no\":\"キャンセル\",\"ok\":\"続ける\",\"text\":\"\(text)\"}"
            }
            // Act: dw removes ask.json, and the user presses the card before the HUD's next refresh
            let missingOpened = openCard(card("w93-1", "このまま進めますか"), id: "w93-1")
            let beforeMissing = inboxLines().count
            try? FileManager.default.removeItem(atPath: askPath)
            hud.askOK.performClick(nil)
            let missingAppended = Array(inboxLines().dropFirst(beforeMissing))
            let fileAfterMissing = FileManager.default.fileExists(atPath: askPath)
            let heldAfterMissing = FileManager.default.fileExists(atPath: askHeldPath)
            let missingClosed = reach { !self.hud.askPanel.isVisible }
            // Act: ask.json is emptied, and the user presses the card before the HUD's next refresh
            let emptyOpened = openCard(card("w93-2", "この変更を送りますか"), id: "w93-2")
            let beforeEmpty = inboxLines().count
            FileManager.default.createFile(atPath: askPath, contents: Data())
            hud.askNo.performClick(nil)
            let emptyAppended = Array(inboxLines().dropFirst(beforeEmpty))
            let sizeAfterEmpty = (try? FileManager.default.attributesOfItem(atPath: askPath))?[.size] as? NSNumber
            let heldAfterEmpty = FileManager.default.fileExists(atPath: askHeldPath)
            let answerWritten = FileManager.default.fileExists(atPath: askAnswerPath)
            // Assert
            expect.equal([missingOpened, emptyOpened], [true, true], "both cards came up with both answers enabled")
            expect.equal(missingAppended, ["[HUD] ❓ このまま進めますか → 「続ける」を押しました"], "inbox lines after the press with ask.json missing")
            expect.equal([fileAfterMissing, heldAfterMissing], [false, false], "ask.json, and the held copy, after the press with ask.json missing")
            expect.equal(missingClosed, true, "the card closed after the press with ask.json missing")
            expect.equal(emptyAppended, ["[HUD] ❓ この変更を送りますか → 「キャンセル」を押しました"], "inbox lines after the press with ask.json empty")
            expect.equal(sizeAfterEmpty?.intValue, 0, "the size of ask.json after the press with ask.json empty")
            expect.equal([heldAfterEmpty, answerWritten], [false, false], "the held copy, and an answer file, after the press with ask.json empty")
        }
    }
}
