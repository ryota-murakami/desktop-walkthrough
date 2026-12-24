// Phase L of the acting check (issue 98): the Mirror's Input box as the HUD's own text view. The Draft on disk
// (W150 to W155, W163, W170), one HUD for one state folder (W156), the box's sizes (W157) and its look (W158), read from the
// HUD's own views and files on the check's clock. Text goes into the box without a key, as a dictation tool puts
// it there, and the box's keys are pressed through `InputBox.press`, which is what the text view calls for a real
// key. Real keys, a real input method and real clicks are hud-mirror-pointer-check's (P5 to P18).
import AppKit
@testable import StatusHUD

extension ActingCheck {
    // MARK: L, the Input box and its Draft

    /// The Draft file's text, nil when there is none.
    private var draftOnFile: String? { try? String(contentsOfFile: mirrorDraftPath, encoding: .utf8) }
    /// The words of the hint the box shows.
    private var boxHint: String { hud.inputBox.hintLabel.stringValue }
    /// How many lines the inbox holds.
    private var inboxLineCount: Int { ((try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? "").split(separator: "\n").count }

    /// Let the look at the text that follows an edit happen: it waits for the edit to be over.
    ///
    /// The look is queued behind whatever the run loop has to do first, and `spin` runs the loop for a time, not
    /// until that look: a pass that took longer than the time (the Mirror's page taking a new zoom) ended the wait
    /// with the look still owed, and W165 read a box that had not seen its text (once, in the VM). So the wait
    /// goes on until the box says no look is owed.
    private func settle() {
        spin(0.05)
        reach(within: 2) { !self.hud.inputBox.syncPending }
    }

    /// Move the HUD's clock and let the box's timer take the step, as it does when its moment comes.
    private func pass(_ seconds: TimeInterval) {
        clock.now += seconds
        hud.inputBox.tick()
    }

    /// W150 to W158, the cases the design review of the built box added (W163 to W170), the three of the review
    /// before the pull request (W171 to W173), the three of the pull request's own reviews (W174 to W176), and a
    /// Prompt the Bridge gave up (W177, issue 126).
    func phaseInputBox() {
        let window = KeyWindowStandIn()
        let savedIsKey = hud.mirrorIsKey
        let savedFrame = hud.mirror.frame
        let savedZoom = settings.value("mirror.zoom")
        let savedOpacity = settings.value("mirror.opacity")
        hud.mirrorIsKey = { window.isKey }
        defer {
            try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: inboxPath)
            hud.mirror.makeFirstResponder(nil)
            boxText("")
            hud.inputBox.setUserLeast(nil)
            settings.set("mirror.zoom", savedZoom)
            settings.set("mirror.opacity", savedOpacity)
            hud.mirror.setFrame(savedFrame, display: false)
            settings.set("mirror.visible", 0)
            hud.mirrorIsKey = savedIsKey
            for path in [mirrorPageDir, mirrorTranscriptPath, mirrorOwnerPath, mirrorDraftPath, mirrorInputHeightPath] {
                try? FileManager.default.removeItem(atPath: path)
            }
            hud.mirrorPreviousApp = nil
            hud.pendingInput = nil
            hud.pendingBar.removeFromSuperlayer()
            hud.reloadFeed(force: true)
            reach { !exists(typingPath) && self.hud.mirrorButton.badgeColor == nil && !self.hud.mirror.isVisible }
        }
        settings.set("mirror.visible", 1)
        reach { self.hud.mirror.isVisible }

        // Value: protects=issue 93, approval while a Draft holds the keyboard
        //   fails_when=the press sends the Draft, keeps typing raised or suppresses the next edit
        //   seam=the Prompt card's button and this process standing in for a waiting dw act
        //   no_claim=the shell's expiry check or a physical click
        report.test("W257", "approving a demonstration keeps the Draft and releases typing until the Input box takes focus again") { expect in
            // Arrange
            defer {
                for path in [askPath, askWaiterPath, askAnswerPath(for: "act-draft")] {
                    try? FileManager.default.removeItem(atPath: path)
                }
                hud.askAnswersOut.removeAll { $0.cardID == "act-draft" }
                hud.pendingInput = nil
                hud.pendingBar.removeFromSuperlayer()
                boxText("")
                boxKeyboard(false, window: window)
                settle()
                hud.refresh()
            }
            boxKeyboard(true, window: window)
            boxText("書きかけの質問")
            settle()
            pass(0.6)
            let lines = inboxLineCount
            waitAsThisProcess(for: "act-draft")
            let card = #"{"id":"act-draft","text":"実演中は Mac を操作します。","ok":"実演を始める","no":"今はしない"}"#
            try? card.write(toFile: askPath, atomically: true, encoding: .utf8)
            expect.equal(reach { self.hud.askID == "act-draft" && self.hud.askPanel.isVisible }, true, "approval visible")
            expect.equal(exists(typingPath), true, "editing the Draft")

            // Act
            hud.askOK.performClick(nil)

            // Assert
            expect.equal(answerFile("act-draft"), "act-draft ok", "only the approval reaches dw act")
            expect.equal(exists(typingPath), false, "approval releases typing immediately")
            expect.equal(hud.inputBox.text, "書きかけの質問", "text in the Input box")
            expect.equal(draftOnFile, "書きかけの質問", "Draft on disk")
            expect.equal(inboxLineCount, lines, "no Prompt sent")
            boxKeyboard(true, window: window)
            expect.equal(exists(typingPath), true, "taking focus restores typing immediately")
        }

        // W150. Value: protects=issue 98: what the user typed is on disk 0.5 s after a pause and, while they type on
        //   without one, 2 s after the first change at the latest, in a file only they can read; a sent Prompt and an
        //   emptied box take the file away;
        //   fails_when=typing without a pause never writes (each key put the write off, or each key set the timer
        //   anew before its turn came), the file is written at every key, is readable by others, or outlives the
        //   Prompt it became;
        //   no_claim=the moments on the real clock (the box's timer is stepped here); real keys (P16)
        var w150 = Expectation()
        // Arrange
        boxKeyboard(true, window: window)
        // Act: a text, a pause of 0.4 s, then of 0.6 s
        boxText("この処理が失敗する理由を")
        settle()
        pass(0.4)
        let afterShortPause = draftOnFile
        pass(0.2)
        let afterPause = draftOnFile
        let mode = ((try? FileManager.default.attributesOfItem(atPath: mirrorDraftPath))?[.posixPermissions] as? NSNumber)?.intValue
        // Act: typing on, a change every 0.4 s for 2 s
        var whileTyping: [String?] = []
        for more in ["a", "ab", "abc", "abcd", "abcde"] {
            boxText("この処理が失敗する理由を" + more)
            settle()
            pass(0.4)
            whileTyping.append(draftOnFile)
        }
        // Act: Return sends the Prompt
        let linesBefore = inboxLineCount
        hud.inputBox.press(.enter(shift: false, option: false))
        window.isKey = false
        let afterSend = [draftOnFile ?? "(no file)", hud.inputBox.text, "\(inboxLineCount - linesBefore) line", boxHint]
        // The 2 s of that hint pass
        pass(2.1)
        let hintLater = boxHint
        // Act: a new Draft on file, then the box emptied
        boxText("消す下書き")
        settle()
        pass(0.6)
        let beforeEmptying = draftOnFile
        boxText("")
        settle()
        let afterEmptying = draftOnFile
        // Act: typing that leaves the timer no turn: a line break every 0.3 s on the HUD's clock, each looked at
        // by the box at once, and the run loop (where the timer would fire) never runs in between
        boxText("止まらずに書く下書き")
        settle()
        var withoutTheTimer: [String] = []
        for _ in 1...7 {
            clock.now += 0.3
            hud.inputBox.press(.enter(shift: true, option: false))
            withoutTheTimer.append(draftOnFile ?? "(no file)")
        }
        boxText("")
        settle()
        // Assert
        w150.equal(afterShortPause, nil, "the Draft file 0.4 s after the text was put in")
        w150.equal(afterPause, "この処理が失敗する理由を", "the Draft file 0.6 s after the text was put in")
        w150.equal(mode, 0o600, "the Draft file's mode")
        w150.equal(whileTyping, ["この処理が失敗する理由を", "この処理が失敗する理由を", "この処理が失敗する理由を", "この処理が失敗する理由を", "この処理が失敗する理由をabcde"],
                   "the Draft file 0.4 s after each of five changes made 0.4 s apart")
        w150.equal(afterSend, ["(no file)", "", "1 line", "送信しました"], "the Draft file, the box, the inbox and the hint right after Return")
        w150.equal(hintLater, "⇧⏎ 改行 · Esc で戻る", "the hint 2.1 s after Return, the box empty and no turn running")
        w150.equal(beforeEmptying, "消す下書き", "the Draft file of the next Draft")
        w150.equal(afterEmptying, nil, "the Draft file once the box was emptied")
        w150.equal(withoutTheTimer, ["(no file)", "(no file)", "(no file)", "(no file)", "(no file)", "(no file)", "止まらずに書く下書き\n\n\n\n\n\n\n"],
                   "the Draft file after each of seven line breaks made 0.3 s apart with the timer never getting its turn (the seventh is 2.1 s after the first change)")
        // Value: detail=the Draft is on file 0.5 s after a pause and 2 s into typing without one (the box's timer
        //   stepped on the check's clock), also when the timer never gets its turn (seven line breaks 0.3 s apart with
        //   the run loop not run: the edit that comes after the 2 s writes), in a file of mode 0600, and gone once sent
        //   or emptied
        report.record("W150", "the Draft is on file 0.5 s after a pause and 2 s into typing without one, readable by the user alone, and gone once sent or emptied", w150)
        hud.pendingInput = nil
        hud.pendingBar.removeFromSuperlayer()

        // W151. Value: protects=issue 98 with the Draft part of issue 91: a HUD that starts finds the Draft and the
        //   box's height an earlier HUD left, shows them, says where the text is from, and holds the agent back for no
        //   second: no `typing`, a dot on the Mirror's button;
        //   fails_when=a restart loses the Draft or the height, or every start with a Draft keeps `dw` waiting 30 s;
        //   no_claim=what VoiceOver hears at the start (the HUD speaks before the check holds its voice)
        var w151 = Expectation()
        // Arrange: a state folder as an earlier HUD left it, the Mirror open
        let restored = firstLaunchFolder("restored-draft", appliedBefore: true, frames: earlierFrames())
        if let quiet = try? String(contentsOfFile: "\(restored)/settings.json", encoding: .utf8) {
            try? quiet.replacingOccurrences(of: "\"mirror.visible\": 0", with: "\"mirror.visible\": 1")
                .write(toFile: "\(restored)/settings.json", atomically: true, encoding: .utf8)
        }
        try? "この処理が失敗する理由を\nもう少し詳しく".write(toFile: "\(restored)/mirror-draft.txt", atomically: true, encoding: .utf8)
        try? "8\n".write(toFile: "\(restored)/mirror-input-height", atomically: true, encoding: .utf8)
        // Act: a HUD starts on it
        let launched = firstLaunch(in: restored)
        // Assert
        w151.equal(launched?.inputText, "この処理が失敗する理由を\nもう少し詳しく", "the box's text after the start")
        w151.equal(launched?.inputHint, "下書きを復元しました", "the box's hint after the start")
        w151.equal(launched?.inputLines, 8, "the lines the box shows after the start (the Mirror is 400 pt high)")
        w151.equal(launched?.typing, false, "typing on file after the start")
        w151.equal(launched?.mirrorDot, true, "the dot on the Mirror's button after the start")
        w151.equal(try? String(contentsOfFile: "\(restored)/mirror-draft.txt", encoding: .utf8), "この処理が失敗する理由を\nもう少し詳しく", "the Draft file after that HUD")
        report.record("W151", "a HUD that starts shows the Draft and the box's height an earlier HUD left, says so, and raises no typing", w151)

        // W170. Value: protects=issue 98: a file at the Draft's path that the box did not write (a link to another
        //   file, a file over 1 MB, bytes that are no UTF-8) is not put into the box: the HUD starts with an empty
        //   box, leaves the file as it is and names it in hud.log without a word of what it holds;
        //   fails_when=the HUD reads through a link at the Draft's path, shows a megabyte of text it never wrote,
        //   shows broken letters, or prints the file's content into its log;
        //   a part file an earlier HUD left when it was ended in the middle of a write is removed by the HUD that
        //   starts: no clear and no sent Prompt would ever take that text off the disk; a HUD that started without
        //   the folder's lock leaves the Draft and that file alone and shows neither, as both may be another HUD's;
        //   and the file of the box's height is read as a plain file too (a link there is not followed);
        //   why_new=W151 starts a HUD on a Draft the box wrote; nothing started one on a file the box would refuse;
        //   seam=none; no_claim=what the next edit does to that file (the box's own write takes its place)
        var w170 = Expectation()
        var refusedDrafts: [String] = []
        for kind in ["link", "large", "not-utf8"] {
            // Arrange: a state folder whose Draft path holds what the box never writes
            let folder = firstLaunchFolder("refused-draft-\(kind)", appliedBefore: true, frames: earlierFrames())
            let draft = "\(folder)/mirror-draft.txt", elsewhere = "\(folder)/elsewhere.txt"
            switch kind {
            case "link":
                try? "リンクの先にある文".write(toFile: elsewhere, atomically: true, encoding: .utf8)
                try? FileManager.default.createSymbolicLink(atPath: draft, withDestinationPath: elsewhere)
            case "large":
                FileManager.default.createFile(atPath: draft, contents: Data("大きすぎる下書きの文".utf8) + Data(repeating: 0x61, count: 1_048_577 - 30))
            default:
                FileManager.default.createFile(atPath: draft, contents: Data("壊れた下書きの文".utf8) + Data([0xFF, 0xFE, 0x41]))
            }
            // Act: a HUD starts on it
            let launched = firstLaunch(in: folder)
            // What is at the Draft's path afterwards
            let after: String
            switch kind {
            case "link": after = "link to \((try? FileManager.default.destinationOfSymbolicLink(atPath: draft)) == elsewhere ? "elsewhere.txt" : "something else")"
            case "large": after = "\((try? FileManager.default.attributesOfItem(atPath: draft)[.size] as? Int) ?? -1) bytes"
            default: after = FileManager.default.contents(atPath: draft) == Data("壊れた下書きの文".utf8) + Data([0xFF, 0xFE, 0x41]) ? "the same bytes" : "other bytes"
            }
            // The HUD's log as bytes: one that held the file's bytes would be no UTF-8 itself
            let logBytes = FileManager.default.contents(atPath: "\(folder)/hud.log") ?? Data()
            let ownWords = ["link": "リンクの先にある文", "large": "大きすぎる下書きの文", "not-utf8": "壊れた下書きの文"][kind] ?? ""
            refusedDrafts.append("\(kind): box [\(launched?.inputText ?? "no report")], typing \(launched?.typing ?? true), file \(after), "
                + "named in the log \(logBytes.range(of: Data("\(draft) is not read as a Draft".utf8)) != nil), its text in the log \(logBytes.range(of: Data(ownWords.utf8)) != nil)")
        }
        // Assert
        w170.equal(refusedDrafts, ["link: box [], typing false, file link to elsewhere.txt, named in the log true, its text in the log false",
                                   "large: box [], typing false, file 1048577 bytes, named in the log true, its text in the log false",
                                   "not-utf8: box [], typing false, file the same bytes, named in the log true, its text in the log false"],
                   "a HUD started on a Draft path that holds a link, a file of 1,048,577 bytes, and bytes that are no UTF-8")
        // Arrange: the part file of a write that was cut off, and no Draft
        let cutOff = firstLaunchFolder("cut-off-draft", appliedBefore: true, frames: earlierFrames())
        try? "書き込みの途中で終わった下書き".write(toFile: "\(cutOff)/mirror-draft.txt.part", atomically: true, encoding: .utf8)
        // And the file of the box's height is a link to a file that says 12 lines
        try? "12\n".write(toFile: "\(cutOff)/elsewhere-height", atomically: true, encoding: .utf8)
        try? FileManager.default.createSymbolicLink(atPath: "\(cutOff)/mirror-input-height", withDestinationPath: "\(cutOff)/elsewhere-height")
        // Act: a HUD starts on it
        let afterCutOff = firstLaunch(in: cutOff)
        // Assert
        w170.equal(["box [\(afterCutOff?.inputText ?? "no report")]", "part file \(exists("\(cutOff)/mirror-draft.txt.part") ? "there" : "gone")",
                    "\(afterCutOff?.inputLines ?? -1) lines"],
                   ["box []", "part file gone", "3 lines"],
                   "a HUD started on a folder with the part file of a Draft, no Draft, and a link where the box's height is kept")
        // Arrange: the same part file in a folder whose lock cannot be taken (a folder where the lock file goes)
        let unlocked = firstLaunchFolder("cut-off-draft-no-lock", appliedBefore: true, frames: earlierFrames())
        try? FileManager.default.createDirectory(atPath: "\(unlocked)/hud.lock", withIntermediateDirectories: true)
        try? "他の HUD が書いているかもしれない下書き".write(toFile: "\(unlocked)/mirror-draft.txt.part", atomically: true, encoding: .utf8)
        try? "他の HUD の下書き".write(toFile: "\(unlocked)/mirror-draft.txt", atomically: true, encoding: .utf8)
        // Act: a HUD starts on it, without the lock
        let afterUnlocked = firstLaunch(in: unlocked)
        let unlockedLog = (try? String(contentsOfFile: "\(unlocked)/hud.log", encoding: .utf8)) ?? ""
        // Assert: it starts, says so, and takes neither the Draft nor its part file for its own
        w170.equal(["report \(afterUnlocked == nil ? "none" : "there")", "box [\(afterUnlocked?.inputText ?? "no report")]",
                    "part file \(exists("\(unlocked)/mirror-draft.txt.part") ? "there" : "gone")",
                    "Draft \((try? String(contentsOfFile: "\(unlocked)/mirror-draft.txt", encoding: .utf8)) ?? "(gone)")",
                    "said \(unlockedLog.contains("this HUD starts without the lock that keeps a second HUD out, and keeps no Draft on disk"))"],
                   ["report there", "box []", "part file there", "Draft 他の HUD の下書き", "said true"],
                   "a HUD started on a folder whose lock cannot be taken, with another HUD's Draft and part file in it")
        // Value: detail=the part file of a write that was cut off (`mirror-draft.txt.part`) is removed by the HUD that
        //   starts (`InputBox.restoreDraft`), a link where the box's height is kept (`mirror-input-height`) is not
        //   followed (3 lines), and a HUD that started without the folder's lock (a folder where `hud.lock` goes) shows
        //   no Draft and leaves the Draft and a part file alone
        report.record("W170", "a file at the Draft's path that the box did not write (a link, over 1 MB, no UTF-8) is not put into the box, stays as it is and is named in the log without its content", w170)

        // W152. Value: protects=issue 98: a Prompt that could not be written into the inbox is lost nowhere: the text,
        //   the selection, the keyboard and the Draft file stay, the box says so until the next edit, and Return sends it
        //   once the inbox takes it;
        //   fails_when=the box is emptied or gives the keyboard back although nothing was sent, or says nothing;
        //   seam=bridge/inbox.jsonl made read-only (0444); no_claim=the bar's own line (W92)
        var w152 = Expectation()
        // Arrange: a Draft on file with a selection, the inbox not writable
        boxKeyboard(true, window: window)
        boxText("送れないプロンプト")
        settle()
        hud.inputBox.textView.setSelectedRange(NSRange(location: 2, length: 3))
        pass(0.6)
        if !FileManager.default.fileExists(atPath: inboxPath) { FileManager.default.createFile(atPath: inboxPath, contents: nil) }
        try? FileManager.default.setAttributes([.posixPermissions: 0o444], ofItemAtPath: inboxPath)
        let linesBeforeFailure = inboxLineCount
        // Act: Return
        hud.inputBox.press(.enter(shift: false, option: false))
        let kept = [hud.inputBox.text, NSStringFromRange(hud.inputBox.textView.selectedRange()),
                    "first responder \(hud.mirror.firstResponder === hud.inputBox.textView)", draftOnFile ?? "(no file)", boxHint,
                    "red \(hud.inputBox.hintLabel.textColor == InputBox.notSentColour)", "\(inboxLineCount - linesBeforeFailure) line"]
        // Act: an edit, then the inbox writable again and Return
        hud.inputBox.textView.insertText("。", replacementRange: NSRange(location: 9, length: 0))
        settle()
        let hintAfterEdit = boxHint
        try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: inboxPath)
        hud.inputBox.press(.enter(shift: false, option: false))
        window.isKey = false
        let afterRetry = [hud.inputBox.text, "\(inboxLineCount - linesBeforeFailure) line", boxHint, draftOnFile ?? "(no file)"]
        // The 2 s of that hint pass before the next case
        pass(2.1)
        // Assert
        w152.equal(kept, ["送れないプロンプト", "{2, 3}", "first responder true", "送れないプロンプト", "送信できませんでした · ⏎ でもう一度", "red true", "0 line"],
                   "the box's text, selection and keyboard, the Draft file, the hint and the inbox after a Return that could not be written")
        w152.equal(hintAfterEdit, "⇧⏎ 改行 · Esc 2 回で消去", "the hint after the next edit")
        w152.equal(afterRetry, ["", "1 line", "送信しました", "(no file)"], "the box, the inbox, the hint and the Draft file after Return with the inbox writable")
        report.record("W152", "a Prompt that could not be written keeps its text, selection, keyboard and Draft file, and the box says so until the next edit", w152)
        hud.pendingInput = nil
        hud.pendingBar.removeFromSuperlayer()

        // W153. Value: protects=issue 98: a Draft that cannot be written is said in the box and to VoiceOver, named in
        //   the HUD's log without a word of the text, and written at the next change once the disk takes it;
        //   and a folder that took the Draft's place is never emptied when the box is, nor is the text the box wrote
        //   last taken for on file after that (the review before the pull request);
        //   fails_when=a failed write is silent, the user's text lands in hud.log, the box stops trying, emptying
        //   the box removes a folder at the Draft's path with all it holds, or the box that failed to remove its file
        //   says nothing once it holds the old text again;
        //   seam=a folder where the Draft file goes; the check's own standard error (acting.log) stands in for hud.log;
        //   no_claim=a full disk
        var w153 = Expectation()
        // Arrange: a folder that is not empty where the file goes
        boxKeyboard(true, window: window)
        try? FileManager.default.createDirectory(atPath: "\(mirrorDraftPath)/held", withIntermediateDirectories: true)
        let spokenBefore = spoken.count
        // Act: a text, and its write comes due
        boxText("書けない下書き W153")
        settle()
        pass(0.6)
        let failed = [boxHint, "orange \(hud.inputBox.hintLabel.textColor == InputBox.draftNotSavedColour)"]
        let said = spoken[spokenBefore...].filter { $0 == "下書きを保存できませんでした" }
        let log = (try? String(contentsOfFile: "\(scratch)/acting.log", encoding: .utf8)) ?? ""
        // Act: the folder is gone and the text changes
        try? FileManager.default.removeItem(atPath: mirrorDraftPath)
        boxText("書ける下書き")
        settle()
        pass(0.6)
        let recovered = [draftOnFile ?? "(no file)", boxHint]
        // Act: a folder with a file in it takes the place of the Draft that was written, and the box is emptied
        try? FileManager.default.removeItem(atPath: mirrorDraftPath)
        try? FileManager.default.createDirectory(atPath: "\(mirrorDraftPath)/kept", withIntermediateDirectories: true)
        try? "フォルダの中のファイル".write(toFile: "\(mirrorDraftPath)/kept/note.txt", atomically: true, encoding: .utf8)
        boxText("")
        settle()
        let folderAfterEmptying = [(try? String(contentsOfFile: "\(mirrorDraftPath)/kept/note.txt", encoding: .utf8)) ?? "(gone)", boxHint]
        // Act: the text that was on file comes back, as undo brings it: the folder is still in the file's place
        boxText("書ける下書き")
        settle()
        pass(0.6)
        let backOverTheFolder = [(try? String(contentsOfFile: "\(mirrorDraftPath)/kept/note.txt", encoding: .utf8)) ?? "(gone)", boxHint]
        // Act: the folder goes, and the text changes
        try? FileManager.default.removeItem(atPath: mirrorDraftPath)
        boxText("書ける下書き。")
        settle()
        pass(0.6)
        let afterTheFolder = [draftOnFile ?? "(no file)", boxHint]
        // Assert
        w153.equal(failed, ["下書きを保存できませんでした", "orange true"], "the hint and its colour after a Draft that could not be written")
        w153.equal(said, ["下書きを保存できませんでした"], "what VoiceOver heard about the Draft, once")
        w153.equal(log.contains("the Draft could not be written to \(mirrorDraftPath)"), true, "the log names the Draft that could not be written")
        w153.equal(log.contains("書けない下書き"), false, "the log holds the Draft's text")
        w153.equal(recovered, ["書ける下書き", "⇧⏎ 改行 · Esc 2 回で消去"], "the Draft file and the hint after the next change, the file writable")
        w153.equal(folderAfterEmptying, ["フォルダの中のファイル", "下書きを保存できませんでした"],
                   "the file inside a folder at the Draft's path, and the hint, after the box was emptied")
        w153.equal(backOverTheFolder, ["フォルダの中のファイル", "下書きを保存できませんでした"],
                   "the same once the box holds the text it wrote last again: with a folder in the file's place that text is not on file")
        w153.equal(afterTheFolder, ["書ける下書き。", "⇧⏎ 改行 · Esc 2 回で消去"], "the Draft file and the hint after the folder went and the text changed")
        // Value: detail=a folder that took the Draft's place keeps what it holds when the box is emptied
        //   (`InputBox.removePlainFile`), and after that failure the text the box wrote last no longer counts as on
        //   file: put back, it is written again or said not saved
        report.record("W153", "a Draft that cannot be written is said in the box and to VoiceOver, named in the log without its text, and written at the next change", w153)

        // W175. Value: protects=the reviews of issue 98's pull request: one writer for one Draft. A HUD that started
        //   without the lock of its state folder may run beside another HUD, so it writes and removes no Draft: its
        //   row says the Draft is not saved, and the file another HUD may own stays as it is;
        //   fails_when=a HUD without the lock writes its text over the Draft on file, or removes that file when its
        //   box is emptied or its Prompt is sent;
        //   why_new=W170 starts such a HUD and reads what it restores; nothing typed in one;
        //   seam=`InputBox.keepsDraftOnDisk` answers false, as it does without the lock; the file is put there by
        //   the check; no_claim=two HUDs at once (W156 holds that the lock keeps the second out)
        var w175 = Expectation()
        // Arrange: an empty box with the keyboard, the lock taken for not held, and another HUD's Draft on file
        boxKeyboard(true, window: window)
        boxText("")
        settle()
        hud.inputBox.keepsDraftOnDisk = { false }
        try? "他の HUD の下書き".write(toFile: mirrorDraftPath, atomically: true, encoding: .utf8)
        // Act: a text and its write come due; then the box is emptied; then a Prompt is sent
        boxText("ロックなしで書いた文")
        settle()
        pass(0.6)
        let typedWithoutLock = [draftOnFile ?? "(no file)", boxHint]
        boxText("")
        settle()
        let emptiedWithoutLock = [draftOnFile ?? "(no file)", boxHint]
        boxText("ロックなしで送る文")
        settle()
        hud.inputBox.press(.enter(shift: false, option: false))
        let sentWithoutLock = [draftOnFile ?? "(no file)", hud.inputBox.text]
        // Act: with the lock again, the box keeps its Draft as before
        hud.inputBox.keepsDraftOnDisk = { holdsStateFolder }
        boxKeyboard(true, window: window)
        boxText("ロックありで書いた文")
        settle()
        pass(0.6)
        let typedWithLock = [draftOnFile ?? "(no file)", boxHint]
        boxText("")
        settle()
        window.isKey = false
        pass(2.1)
        // Assert
        w175.equal(typedWithoutLock, ["他の HUD の下書き", "下書きを保存できませんでした"], "the Draft file and the hint after a text was typed without the lock")
        w175.equal(emptiedWithoutLock, ["他の HUD の下書き", "⇧⏎ 改行 · Esc で戻る"], "the Draft file and the hint after that box was emptied")
        w175.equal(sentWithoutLock, ["他の HUD の下書き", ""], "the Draft file and the box after a Prompt was sent without the lock")
        w175.equal(typedWithLock, ["ロックありで書いた文", "⇧⏎ 改行 · Esc 2 回で消去"], "the Draft file and the hint after a text was typed with the lock")
        report.record("W175", "a HUD without the lock of its state folder writes and removes no Draft, and says a Draft is not saved", w175)
        hud.pendingInput = nil
        hud.pendingBar.removeFromSuperlayer()

        // W176. Value: protects=the Draft's file holds the box's very bytes, also when only the code points of a
        //   letter changed;
        //   fails_when=an edit from é in one code point to é in two never reaches the file (Swift takes the two
        //   for equal), so a restart gives the old bytes back;
        //   why_new=W150 reads the file for plain words only;
        //   seam=none; no_claim=what a restart shows (W151 puts what is on file into the box)
        var w176 = Expectation()
        // Arrange
        boxKeyboard(true, window: window)
        // Act: café with é in one code point, then the same word with e and a combining accent
        boxText("caf\u{E9}")
        settle()
        pass(0.6)
        let oneCodePoint = FileManager.default.contents(atPath: mirrorDraftPath).map { Array($0) } ?? []
        boxText("cafe\u{301}")
        settle()
        pass(0.6)
        let twoCodePoints = FileManager.default.contents(atPath: mirrorDraftPath).map { Array($0) } ?? []
        boxText("")
        settle()
        window.isKey = false
        pass(2.1)
        // Assert
        w176.equal(oneCodePoint, [0x63, 0x61, 0x66, 0xC3, 0xA9], "the Draft file's bytes for café with é in one code point")
        w176.equal(twoCodePoints, [0x63, 0x61, 0x66, 0x65, 0xCC, 0x81], "the Draft file's bytes once é is an e and a combining accent")
        // Value: detail=the Draft's file follows the box byte for byte: `café` with é in one code point, then in two,
        //   gives 5 and then 6 bytes (`DraftSaveRule.sameBytes`)
        report.record("W176", "the Draft's file follows the box byte for byte when only a letter's code points change", w176)

        // W177. Value: protects=issue 126: a Prompt the Bridge could not hand to the session is lost nowhere and said:
        //   it comes back into the empty box with the hint of a Prompt that was not sent, the bar says that it did not
        //   arrive (also while Stop is on, and when Stop is pressed right after), and Return sends it again; a box the
        //   user has written in since keeps its text; the failure is said of the input whose line the record names,
        //   and another input sent since keeps its own progress; a row in the feed, or the ack of an earlier line, is
        //   no delivery, and neither is an ack that reaches past the line when the list names the line (issue 140);
        //   the Playground mark the line used up is back for the next try;
        //   fails_when=the bar says the message arrived because the feed got a row (the user waited for an answer to a
        //   message nobody got, 2026-12-17) or because an earlier line was acked, the text is gone from the box, a text
        //   the user wrote since is replaced, the Prompt sent last comes back in place of the one that was given up, a
        //   button pressed since is said to have failed, the first of two equal Prompts (which arrived) is taken for
        //   the second, the line's reminder comes back into the box as if the user had written it, the next try goes
        //   without the reminder, or the stopped line hides that nothing went;
        //   why_new=W152 is a Prompt whose inbox line could not be written: nothing left the box there;
        //   seam=bridge/inbox-failed.json, bridge/feed.jsonl and bridge/ack written as the Bridge writes them, with the
        //   places of the lines the box really wrote; `HUD.updatePending` called as the HUD's 30 Hz timer calls it;
        //   no_claim=that the Bridge writes that record (hooks/register.test.ts), which input a record names by its
        //   bytes (U369), the card's own controls (W178), and a real key (P-cases)
        var w177 = Expectation()
        /// The inbox's size: where its last line ends.
        func inboxSize() -> Int { ((try? FileManager.default.attributesOfItem(atPath: inboxPath))?[.size] as? Int) ?? 0 }
        /// The deliveries the Bridge has given up so far in this case, as its record lists them.
        var givenUp: [[String: Any]] = []
        /// Write what the Bridge leaves when it gives a message up, in its order: the record that lists it, then a
        /// row in the feed.
        func bridgeGaveUp(text: String, lineEnd: Int, isCard: Bool = false) {
            givenUp.append(["at": Date().timeIntervalSince1970 * 1000, "startOffset": 0, "offset": lineEnd, "text": text, "card": isCard])
            try? JSONSerialization.data(withJSONObject: ["failed": givenUp]).write(to: URL(fileURLWithPath: bridgeInboxFailedPath))
            _ = appendLine(feedPath, ["role": "hud", "text": "✉️ メッセージを渡せませんでした", "ts": 1])
            hud.updatePending()
        }
        /// Write the ack the Bridge leaves when it handed a line over: how far it has read the inbox.
        func bridgeAcked(through lineEnd: Int) {
            let ack: [String: Any] = ["kind": "inbox", "at": Date().timeIntervalSince1970 * 1000, "startOffset": 0, "offset": lineEnd]
            try? JSONSerialization.data(withJSONObject: ack).write(to: URL(fileURLWithPath: bridgeAckPath))
            hud.updatePending()
        }
        /// The text of the inbox's last line.
        func lastInboxText() -> String {
            let lines = ((try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? "").split(separator: "\n")
            guard let last = lines.last,
                  let line = try? JSONSerialization.jsonObject(with: Data(last.utf8)) as? [String: Any] else { return "" }
            return line["text"] as? String ?? ""
        }
        /// How the input the bar follows stands: "none", or its words with "on its way" or "arrived".
        func progress() -> String {
            guard let pending = hud.pendingInput else { return "none" }
            return "\(pending.label) \(pending.delivered == nil ? "on its way" : "arrived")"
        }
        /// Send a Prompt from the box with Return, and say where its line ends in the inbox.
        func send(_ text: String) -> Int {
            boxText(text)
            settle()
            hud.inputBox.press(.enter(shift: false, option: false))
            // The Bridge gives a line up, or acks it, some time after it was sent
            spin(0.05)
            return inboxSize()
        }
        /// Begin the next part with nothing on its way and nothing said.
        func startOver() {
            hud.pendingInput = nil
            hud.notDeliveredNotice = nil
            boxText("")
            settle()
        }
        for path in [bridgeAckPath, bridgeInboxFailedPath, askPlaygroundPath] { try? FileManager.default.removeItem(atPath: path) }
        hud.sentInputs = []
        hud.failedRecordSeen = nil
        // Arrange: a Prompt is sent and on its way
        boxKeyboard(true, window: window)
        startOver()
        let linesBeforeFirst = inboxLineCount
        let firstEnd = send("/Users/me/Desktop/a.png Issue登録")
        let sentOnce = [hud.inputBox.text, "\(inboxLineCount - linesBeforeFirst) line"]
        // Act: the conversation's own row comes into the feed while the Bridge still tries
        _ = appendLine(feedPath, ["role": "agent", "text": "調べています", "ts": 1])
        hud.updatePending()
        let afterFeedRow = progress()
        // Act: the Bridge acks the line before this one
        bridgeAcked(through: firstEnd - 1)
        let afterEarlierAck = progress()
        // Act: the Bridge gives the Prompt up
        spin(0.05)
        bridgeGaveUp(text: "/Users/me/Desktop/a.png Issue登録", lineEnd: firstEnd)
        settle()
        let cameBack = [hud.inputBox.text, boxHint, "red \(hud.inputBox.hintLabel.textColor == InputBox.notSentColour)",
                        hud.label.stringValue, progress()]
        // Act: Return sends it again, and this time the session takes it
        hud.inputBox.press(.enter(shift: false, option: false))
        let sentAgain = [hud.inputBox.text, "\(inboxLineCount - linesBeforeFirst) lines", "said \(hud.notDeliveredNotice != nil)"]
        spin(0.05)
        bridgeAcked(through: inboxSize())
        let arrived = progress()
        // Act: the next Prompt is given up after the user wrote on
        startOver()
        let secondEnd = send("二通目")
        boxText("その後に書いた文")
        settle()
        bridgeGaveUp(text: "二通目", lineEnd: secondEnd)
        settle()
        let writtenSince = [hud.inputBox.text, boxHint, hud.label.stringValue]
        // Act: a Prompt is sent, then a card's button is pressed (its line written as the card writes it), and the
        // Bridge gives the Prompt up
        startOver()
        let beforeButtonEnd = send("ボタンの前に送った文")
        let pressedAt = Date()
        let buttonText = "[HUD] フィードバック「読んでいます」"
        let buttonEnd = appendedLineEnd(inboxPath, ["text": buttonText, "card": true]) ?? -1
        hud.rememberSent("読んでいます", inboxText: buttonText, inboxEnd: buttonEnd, at: pressedAt)
        hud.notePending("読んでいます", route: .message, at: pressedAt)
        spin(0.05)
        bridgeGaveUp(text: "ボタンの前に送った文", lineEnd: beforeButtonEnd)
        settle()
        let promptBeforeButton = [hud.inputBox.text, hud.label.stringValue, progress()]
        // Act: two Prompts are sent one after the other, the Bridge gives the first up, and hands the second over
        startOver()
        let firstOfTwoEnd = send("先に送った文")
        let secondOfTwoEnd = send("後に送った文")
        bridgeGaveUp(text: "先に送った文", lineEnd: firstOfTwoEnd)
        settle()
        let firstOfTwo = [hud.inputBox.text, hud.label.stringValue, progress()]
        spin(0.05)
        bridgeAcked(through: secondOfTwoEnd)
        let secondOfTwo = progress()
        // Act: the Bridge gave a Prompt up and handed the line behind it over: at one look, the list names the
        // Prompt's line and the ack reaches past it
        startOver()
        let reachedEnd = send("失敗した文の次の行が届いた")
        let reaching: [String: Any] = ["kind": "inbox", "at": Date().timeIntervalSince1970 * 1000, "startOffset": reachedEnd, "offset": reachedEnd + 40]
        try? JSONSerialization.data(withJSONObject: reaching).write(to: URL(fileURLWithPath: bridgeAckPath))
        bridgeGaveUp(text: "失敗した文の次の行が届いた", lineEnd: reachedEnd)
        settle()
        let failureWithAReachingAck = [hud.inputBox.text, hud.label.stringValue, progress()]
        // Act: one text is sent twice: the first arrives, the Bridge gives the second up
        startOver()
        let sameFirstEnd = send("同じ文")
        bridgeAcked(through: sameFirstEnd)
        let sameFirst = progress()
        startOver()
        let sameSecondEnd = send("同じ文")
        bridgeGaveUp(text: "同じ文", lineEnd: sameSecondEnd)
        settle()
        let sameTextSentTwice = [sameFirst, hud.inputBox.text, progress(),
                             "the first is still remembered \(hud.sentInputs.contains { $0.inboxEnd == sameFirstEnd })",
                             "the second is still remembered \(hud.sentInputs.contains { $0.inboxEnd == sameSecondEnd })"]
        // Act: a record names another text at the place of this HUD's line (another walkthrough's Bridge wrote it late)
        startOver()
        let ownEnd = send("この HUD が送った文")
        bridgeGaveUp(text: "前の walkthrough の文", lineEnd: ownEnd)
        settle()
        let anotherText = [hud.inputBox.text, "said \(hud.notDeliveredNotice != nil)", progress()]
        // Act: a Prompt that carries the Playground reminder is given up; no card is on screen, the mark names its own
        startOver()
        let markBefore = "w177-card \(Int(Date().timeIntervalSince1970) - 600)"
        try? markBefore.write(toFile: askPlaygroundPath, atomically: true, encoding: .utf8)
        let reminderEnd = send("戻りました")
        let carried = lastInboxText()
        let markWhileOnItsWay = exists(askPlaygroundPath)
        bridgeGaveUp(text: carried, lineEnd: reminderEnd)
        settle()
        let afterReminder = [hud.inputBox.text, "carried a reminder \(carried != "戻りました" && carried.hasPrefix("戻りました\n"))",
                             "mark while on its way \(markWhileOnItsWay)",
                             (try? String(contentsOfFile: askPlaygroundPath, encoding: .utf8)) ?? "(no mark)"]
        try? FileManager.default.removeItem(atPath: askPlaygroundPath)
        // Act: Stop is on, the Prompt that should go on is sent, and the Bridge gives it up
        startOver()
        Session.stop(true)
        let stoppedEnd = send("再開してください")
        bridgeGaveUp(text: "再開してください", lineEnd: stoppedEnd)
        settle()
        let whileStopped = [hud.inputBox.text, hud.label.stringValue]
        Session.stop(false)
        // Act: the Bridge gives a Prompt up, and Stop is pressed right after: the Stop is on its way, as the stop
        // button notes it
        startOver()
        let beforeStopEnd = send("停止の前に送った文")
        bridgeGaveUp(text: "停止の前に送った文", lineEnd: beforeStopEnd)
        settle()
        Session.stop(true)
        hud.notePending("停止", route: .stop, at: Date())
        let stopRightAfter = hud.label.stringValue
        Session.stop(false)
        startOver()
        window.isKey = false
        pass(2.1)
        // Assert
        let notArrived = "「メッセージ」を送れませんでした。入力欄に戻しました。Enter で再送"
        let keptDraft = "「メッセージ」を送れませんでした。下書きはそのままです。履歴から再送できます"
        w177.equal(sentOnce, ["", "1 line"], "the box and the inbox after Return")
        w177.equal(afterFeedRow, "メッセージ on its way", "the Prompt's progress after the feed got a row of the conversation's own")
        w177.equal(afterEarlierAck, "メッセージ on its way", "the Prompt's progress after the Bridge acked the line before it")
        w177.equal(cameBack, ["/Users/me/Desktop/a.png Issue登録", "送信できませんでした · ⏎ でもう一度", "red true", notArrived, "none"],
                   "the box's text and hint, the bar's line and the progress after the Bridge gave the Prompt up")
        w177.equal(sentAgain, ["", "2 lines", "said false"], "the box, the inbox and the line of the failure after Return on the text that came back")
        w177.equal(arrived, "メッセージ arrived", "the progress once the Bridge acked the second try's line")
        w177.equal(writtenSince, ["その後に書いた文", "⇧⏎ 改行 · Esc 2 回で消去", keptDraft],
                   "the box's text and hint and the bar's line when the user wrote on before the Bridge gave up")
        w177.equal(promptBeforeButton, ["ボタンの前に送った文", notArrived, "読んでいます on its way"],
                   "the box, the bar's line and the button's progress when a Prompt sent before a button's press was given up")
        w177.equal(firstOfTwo, ["先に送った文", notArrived, "メッセージ on its way"],
                   "the box, the bar's line and the second Prompt's progress after the first of two was given up")
        w177.equal(secondOfTwo, "メッセージ arrived", "the second Prompt's progress once the Bridge acked its line")
        w177.equal(failureWithAReachingAck, ["失敗した文の次の行が届いた", notArrived, "none"],
                   "the box, the bar's line and the progress when the list names the Prompt's line and the ack reaches past it")
        w177.equal(sameTextSentTwice, ["メッセージ arrived", "同じ文", "none", "the first is still remembered true", "the second is still remembered false"],
                   "the first send's progress, then the box, the progress and what is remembered after the second send of the same text was given up")
        w177.equal(anotherText, ["", "said false", "メッセージ on its way"],
                   "the box, the line of a failure and the progress after a record that names another text at this line's place")
        w177.equal(afterReminder, ["戻りました", "carried a reminder true", "mark while on its way false", markBefore],
                   "the box, the line that went out, and ask-playground after a Prompt that carried the reminder was given up")
        w177.equal(whileStopped, ["再開してください", notArrived], "the box and the bar's line when the Prompt sent after a Stop was given up")
        w177.equal(stopRightAfter, notArrived, "the bar's line when Stop is pressed right after the Bridge gave a Prompt up")
        // Value: detail=the Playground mark the line used up is back (`HUD.noteFailedDeliveries`,
        //   `HUD.noteNotDelivered`, `InputBox.restoreUnsent`, issue 126)
        report.record("W177", "a Prompt the Bridge gave up comes back into the empty box and is said on the bar, of the input whose line the record names; another input keeps its progress, a feed row or an earlier line's ack is no delivery, and the Playground mark is back", w177)
        hud.pendingInput = nil
        hud.notDeliveredNotice = nil
        hud.sentInputs = []
        hud.failedRecordSeen = nil
        hud.pendingBar.removeFromSuperlayer()
        for path in [bridgeAckPath, bridgeInboxFailedPath, askPlaygroundPath] { try? FileManager.default.removeItem(atPath: path) }

        // W163. Value: protects=issue 98's design review: a Draft the next HUD would not read back (over 1 MB) is not
        //   written: the row says the Draft is not saved and the file keeps the last text that fit;
        //   fails_when=a Draft over 1 MB goes to the file, and the next HUD starts with an empty box and no word about it,
        //   or the row still says the Draft is not saved once the box holds the file's text again;
        //   seam=a text of 1 MB and one byte put into the box without a key;
        //   no_claim=what the next HUD shows (W151 reads a Draft back), and how fast AppKit lays out such a text
        var w163 = Expectation()
        // Arrange: a Draft on file
        boxText("ファイルにある下書き")
        settle()
        pass(0.6)
        let onFileBefore = draftOnFile ?? "(no file)"
        // Act: a text of 1 MB and one byte, and its write comes due
        boxText(String(repeating: "a", count: 1_048_577))
        settle()
        pass(0.6)
        let tooLarge = [draftOnFile ?? "(no file)", boxHint]
        // Act: the large text taken back: the box holds what the file holds
        boxText("ファイルにある下書き")
        settle()
        let takenBack = [draftOnFile ?? "(no file)", boxHint]
        // Act: a text that fits again
        boxText("収まる下書き")
        settle()
        pass(0.6)
        let fitsAgain = [draftOnFile ?? "(no file)", boxHint]
        // Assert
        w163.equal(onFileBefore, "ファイルにある下書き", "the Draft file before the large text")
        w163.equal(tooLarge, ["ファイルにある下書き", "下書きを保存できませんでした"], "the Draft file and the hint with 1,048,577 bytes in the box")
        w163.equal(takenBack, ["ファイルにある下書き", "⇧⏎ 改行 · Esc 2 回で消去"], "the Draft file and the hint once the box holds the text of the file again")
        w163.equal(fitsAgain, ["収まる下書き", "⇧⏎ 改行 · Esc 2 回で消去"], "the Draft file and the hint with a short text in the box again")
        // Value: detail=a Draft over 1 MB (a text of 1,048,577 bytes put into the box) is not written: the box says
        //   `下書きを保存できませんでした`, and the file keeps the last text that fit, which is the size the next HUD reads back
        //   (`DraftSaveRule.fits`)
        report.record("W163", "a Draft over 1 MB is not written: the box says it is not saved, and the file keeps the last text that fit", w163)

        // W154. Value: protects=issue 98: text that reaches the box without a key (a dictation tool's insertText,
        //   accessibility) counts like typed text for `typing`, the Draft file, the hint and the send button; a new
        //   line asked for without the Return key breaks the line and sends nothing; and one Esc
        //   selects nothing, so such text then goes in at the caret and replaces nothing; a key equivalent after
        //   that Esc ends its wait; two Esc clear and undo brings the text back, with the caret where it was and
        //   nothing selected;
        //   fails_when=only keys feed the Draft and the hold, a tool's new line sends a Prompt half spoken, the first
        //   Esc or the undo selects everything and the next insertion replaces the Draft, or Esc, Command-A, Esc
        //   clears the Draft;
        //   no_claim=real keys and a real composition (P11, P16, P19); that undo after typing takes back the clear
        //   alone (the app's event loop ends each event's undo group; this check's one callback does not)
        var w154 = Expectation()
        // Arrange: an empty box without the keyboard
        boxText("")
        settle()
        boxKeyboard(false, window: window)
        // Act: a dictation tool inserts text; then accessibility sets the value
        hud.inputBox.textView.insertText("音声で入れた文", replacementRange: NSRange(location: 0, length: 0))
        let dictatedHolds = reach { exists(typingPath) }
        pass(0.6)
        let dictated = [draftOnFile ?? "(no file)", boxHint, "send \(hud.inputBox.sendButton.isEnabled)"]
        // Act: the tool asks for a new line, and no Return key is pressed
        let linesBeforeNewLine = inboxLineCount
        hud.inputBox.textView.doCommand(by: #selector(NSResponder.insertNewline(_:)))
        settle()
        let afterNewLine = [hud.inputBox.text, "\(inboxLineCount - linesBeforeNewLine) line"]
        hud.inputBox.textView.setAccessibilityValue("アクセシビリティで入れた文")
        settle()
        pass(0.6)
        let viaAccessibility = [hud.inputBox.text, draftOnFile ?? "(no file)"]
        boxKeyboard(true, window: window)
        boxText("消さない下書き")
        settle()
        hud.inputBox.textView.setSelectedRange(NSRange(location: 3, length: 0))
        // Act: one Esc, then Command-A as the window hands a key equivalent to its views (it never comes as a keyDown)
        hud.inputBox.press(.escape(isRepeat: false))
        var aroundKeyEquivalent = ["mark \(hud.inputBox.showsEscMark)"]
        if let commandA = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0, windowNumber: hud.mirror.windowNumber,
                                           context: nil, characters: "a", charactersIgnoringModifiers: "a", isARepeat: false, keyCode: 0) {
            _ = hud.inputBox.textView.performKeyEquivalent(with: commandA)
        }
        aroundKeyEquivalent += ["mark \(hud.inputBox.showsEscMark)", boxHint]
        // Act: one Esc again, then an insertion at the caret
        hud.inputBox.press(.escape(isRepeat: false))
        let armed = ["mark \(hud.inputBox.showsEscMark)", boxHint, NSStringFromRange(hud.inputBox.textView.selectedRange()), hud.inputBox.text]
        hud.inputBox.textView.insertText("い", replacementRange: hud.inputBox.textView.selectedRange())
        settle()
        let afterInsertion = [hud.inputBox.text, "mark \(hud.inputBox.showsEscMark)", boxHint]
        // Act: Esc twice, then undo. The undo manager groups what one event changed, and this check runs in one
        // callback of the run loop, where no event ever ends (measured: its group stays open across the passes of
        // spin): the stack is emptied first, so that undo takes back what follows alone
        hud.inputBox.textView.undoManager?.removeAllActions()
        let spokenBeforeClear = spoken.count
        hud.inputBox.press(.escape(isRepeat: false))
        hud.inputBox.press(.escape(isRepeat: false))
        let cleared = [hud.inputBox.text, boxHint] + Array(spoken[spokenBeforeClear...])
        hud.inputBox.textView.undoManager?.undo()
        settle()
        let undone = [hud.inputBox.text, boxHint, NSStringFromRange(hud.inputBox.textView.selectedRange())]
        // Assert
        w154.equal(dictatedHolds, true, "typing on file after a text was inserted without a key")
        w154.equal(dictated, ["音声で入れた文", "⇧⏎ 改行 · Esc 2 回で消去", "send true"], "the Draft file, the hint and the send button after that text")
        w154.equal(afterNewLine, ["音声で入れた文\n", "0 line"], "the box and the inbox after a new line was asked for with no Return key pressed")
        w154.equal(viaAccessibility, ["アクセシビリティで入れた文", "アクセシビリティで入れた文"], "the box and the Draft file after accessibility set the value")
        w154.equal(aroundKeyEquivalent, ["mark true", "mark false", "⇧⏎ 改行 · Esc 2 回で消去"], "the mark after one Esc, and the mark and the hint after Command-A")
        w154.equal(armed, ["mark true", "もう一度 Esc で消去", "{3, 0}", "消さない下書き"], "the mark, the hint, the selection and the text after one Esc")
        w154.equal(afterInsertion, ["消さないい下書き", "mark false", "⇧⏎ 改行 · Esc 2 回で消去"], "the text, the mark and the hint after an insertion at the caret")
        w154.equal(cleared, ["", "消去しました · ⌘Z で元に戻す", "消去しました"], "the text and the hint after two Esc, and what VoiceOver heard")
        w154.equal(undone, ["消さないい下書き", "⇧⏎ 改行 · Esc 2 回で消去", "{4, 0}"], "the text, the hint and the selection after undo (the caret where it was, nothing selected)")
        // Value: detail=a new line asked for with no Return key pressed (`insertNewline:` by itself) breaks the line
        //   and sends nothing; one Esc selects nothing, so an insertion after it replaces nothing, and Command-A after
        //   it ends its wait (`InputTextView.performKeyEquivalent`)
        report.record("W154", "text put in without a key counts for typing, the Draft, the hint and the button; one Esc selects nothing; two Esc clear and undo brings the text back", w154)

        // W171. Value: protects=the review before issue 98's pull request: the Draft the second Esc cleared comes back
        //   by Command-Z also after the history was shown (Up right after the clear), and every time it comes back
        //   (undo, redo, undo again) the caret is where it was at the clear and nothing is selected;
        //   fails_when=Up after a clear starts undo over, so the cleared Draft is gone for good, the second undo
        //   of the clear leaves the whole text selected and the next letter replaces the Draft, or a second clear
        //   (of the recalled Prompt, also when it is the same text) takes the first one's caret away;
        //   why_new=W154 takes the clear back once, at once; nothing went through the history or through redo first;
        //   seam=the undo manager's groups are made by hand, one per key, as the app's event loop makes one per event
        //   (this check runs in one callback of the run loop, where no event ends: W154);
        //   no_claim=the keys themselves (P11), and what a redo selects (AppKit's own)
        var w171 = Expectation()
        // Arrange: a Prompt in the history, then a Draft with the caret inside it
        boxKeyboard(true, window: window)
        boxText("履歴にあるプロンプト")
        settle()
        hud.inputBox.press(.enter(shift: false, option: false))
        boxKeyboard(true, window: window)
        boxText("消してしまう下書き")
        settle()
        hud.inputBox.textView.setSelectedRange(NSRange(location: 4, length: 0))
        // Undo's groups by hand from here on: the group the run loop opened is closed and the stack starts empty
        let undoManager = hud.inputBox.textView.undoManager
        undoManager?.groupsByEvent = false
        while (undoManager?.groupingLevel ?? 0) > 0 { undoManager?.endUndoGrouping() }
        undoManager?.removeAllActions()
        // Act: Esc twice clears; Up shows the Prompt sent before
        undoManager?.beginUndoGrouping()
        hud.inputBox.press(.escape(isRepeat: false))
        hud.inputBox.press(.escape(isRepeat: false))
        undoManager?.endUndoGrouping()
        let afterClear = hud.inputBox.text
        undoManager?.beginUndoGrouping()
        hud.inputBox.press(.up)
        undoManager?.endUndoGrouping()
        let afterUp = hud.inputBox.text
        // Act: Command-Z twice, Command-Shift-Z once, Command-Z once more
        var steps: [String] = []
        for step in ["undo", "undo", "redo", "undo"] {
            if step == "undo" { undoManager?.undo() } else { undoManager?.redo() }
            settle()
            steps.append("\(step): [\(hud.inputBox.text)] \(NSStringFromRange(hud.inputBox.textView.selectedRange()))")
        }
        // Act: the Draft cleared, the Prompt before it recalled and cleared too, then Command-Z three times: each
        // cleared text comes back with its own caret
        undoManager?.removeAllActions()
        undoManager?.beginUndoGrouping()
        hud.inputBox.press(.escape(isRepeat: false))
        hud.inputBox.press(.escape(isRepeat: false))
        undoManager?.endUndoGrouping()
        undoManager?.beginUndoGrouping()
        hud.inputBox.press(.up)
        undoManager?.endUndoGrouping()
        hud.inputBox.textView.setSelectedRange(NSRange(location: 2, length: 0))
        undoManager?.beginUndoGrouping()
        hud.inputBox.press(.escape(isRepeat: false))
        hud.inputBox.press(.escape(isRepeat: false))
        undoManager?.endUndoGrouping()
        var twoClears: [String] = []
        for _ in 1...3 {
            undoManager?.undo()
            settle()
            twoClears.append("[\(hud.inputBox.text)] \(NSStringFromRange(hud.inputBox.textView.selectedRange()))")
        }
        // Act: the Draft is the very text of the Prompt in the history. Cleared with the caret at 3, recalled by Up,
        // cleared again with the caret at 5, then Command-Z three times: each clear gives its own caret back
        undoManager?.removeAllActions()
        // The text goes in inside a group of its own: with the groups made by hand, an edit outside one is an
        // exception of the undo manager
        undoManager?.beginUndoGrouping()
        boxText("履歴にあるプロンプト")
        undoManager?.endUndoGrouping()
        settle()
        undoManager?.removeAllActions()
        hud.inputBox.textView.setSelectedRange(NSRange(location: 3, length: 0))
        undoManager?.beginUndoGrouping()
        hud.inputBox.press(.escape(isRepeat: false))
        hud.inputBox.press(.escape(isRepeat: false))
        undoManager?.endUndoGrouping()
        undoManager?.beginUndoGrouping()
        hud.inputBox.press(.up)
        undoManager?.endUndoGrouping()
        hud.inputBox.textView.setSelectedRange(NSRange(location: 5, length: 0))
        undoManager?.beginUndoGrouping()
        hud.inputBox.press(.escape(isRepeat: false))
        hud.inputBox.press(.escape(isRepeat: false))
        undoManager?.endUndoGrouping()
        var sameTextTwice: [String] = []
        for _ in 1...3 {
            undoManager?.undo()
            settle()
            sameTextTwice.append("[\(hud.inputBox.text)] \(NSStringFromRange(hud.inputBox.textView.selectedRange()))")
        }
        // The run loop groups again, and nothing of this case stays on the stack
        undoManager?.removeAllActions()
        undoManager?.groupsByEvent = true
        boxText("")
        settle()
        window.isKey = false
        pass(2.1)
        // Assert
        w171.equal([afterClear, afterUp], ["", "履歴にあるプロンプト"], "the box after Esc twice, and after Up")
        w171.equal(steps, ["undo: [] {0, 0}", "undo: [消してしまう下書き] {4, 0}", "redo: [] {0, 0}", "undo: [消してしまう下書き] {4, 0}"],
                   "the box's text and selection after Command-Z, Command-Z, Command-Shift-Z and Command-Z")
        w171.equal(twoClears, ["[履歴にあるプロンプト] {2, 0}", "[] {0, 0}", "[消してしまう下書き] {4, 0}"],
                   "the box's text and selection after each of three Command-Z, the Draft and then the recalled Prompt having been cleared")
        w171.equal(sameTextTwice, ["[履歴にあるプロンプト] {5, 0}", "[] {0, 0}", "[履歴にあるプロンプト] {3, 0}"],
                   "the same after a Draft equal to the recalled Prompt was cleared at 3 and the Prompt at 5: each clear's own caret")
        // Value: detail=a Draft cleared by the second Esc comes back by Command-Z also after Up showed the history (the
        //   history goes in as an edit of the text view's own, `InputBox.showRecalled`), and after undo, redo and undo
        //   again the caret is where it was at the clear with nothing selected; with the Draft and then the recalled
        //   Prompt both cleared, three Command-Z bring each back with its own caret, also when the two are the same
        //   text (the caret is a part of each clear's own step of undo, `InputBox.rememberCaret`)
        report.record("W171", "a Draft cleared by the second Esc comes back by Command-Z also after Up showed the history, each time with the caret where it was and nothing selected", w171)
        hud.pendingInput = nil
        hud.pendingBar.removeFromSuperlayer()

        // W173. Value: protects=the review before issue 98's pull request: through compositions of the input method
        //   the Draft file holds what is confirmed. While a phrase is typed over a selection, or committed text is
        //   converted again, it holds the whole text from before; once a phrase is confirmed and the next begun in
        //   the same turn, it holds that phrase, also when it is shorter than the text it replaced;
        //   fails_when=the file waits for the box's own look at the text, which finds the next composition open (a
        //   sentence then never reaches it), drops the part of the text a conversion done again holds open, or
        //   keeps the text a confirmed phrase replaced;
        //   why_new=P17 and P18 show it with the system's Japanese input method, where one is installed; nothing
        //   showed it on a system without one, and nothing typed over a selection;
        //   seam=the input method's own calls, made by the check: setMarkedText and insertText of NSTextInputClient;
        //   no_claim=which calls the system's input method makes for its keys (P17 to P19)
        var w173 = Expectation()
        let composed = hud.inputBox.textView
        let noRange = NSRange(location: NSNotFound, length: 0)
        // Arrange: a Draft on file
        boxKeyboard(true, window: window)
        boxText("abcdef")
        settle()
        pass(0.6)
        var draftThroughCompositions = [draftOnFile ?? "(no file)"]
        // Act: the whole text selected and a phrase typed over it: its composition stands in the selection's place
        composed.setSelectedRange(NSRange(location: 0, length: 6))
        composed.setMarkedText("にほんご", selectedRange: NSRange(location: 4, length: 0), replacementRange: noRange)
        settle()
        pass(0.6)
        draftThroughCompositions.append(draftOnFile ?? "(no file)")
        // Act: the phrase is confirmed and the next one begun before the box looks at its text
        composed.insertText("日本語", replacementRange: noRange)
        composed.setMarkedText("を", selectedRange: NSRange(location: 1, length: 0), replacementRange: noRange)
        let shownMeanwhile = hud.inputBox.text
        settle()
        pass(0.6)
        draftThroughCompositions.append(draftOnFile ?? "(no file)")
        // Act: that phrase is confirmed too
        composed.insertText("を", replacementRange: noRange)
        settle()
        pass(0.6)
        draftThroughCompositions.append(draftOnFile ?? "(no file)")
        // Act: the first three letters are converted again, and another candidate is confirmed
        composed.setMarkedText("にほんご", selectedRange: NSRange(location: 4, length: 0), replacementRange: NSRange(location: 0, length: 3))
        settle()
        pass(0.6)
        draftThroughCompositions.append(draftOnFile ?? "(no file)")
        composed.insertText("二本語", replacementRange: noRange)
        settle()
        pass(0.6)
        draftThroughCompositions.append(draftOnFile ?? "(no file)")
        // Act: a phrase composed at the end is confirmed as it stands (unmarked), and the next one begun at once
        composed.setSelectedRange(NSRange(location: 4, length: 0))
        composed.setMarkedText("です", selectedRange: NSRange(location: 2, length: 0), replacementRange: noRange)
        composed.unmarkText()
        composed.setMarkedText("ね", selectedRange: NSRange(location: 1, length: 0), replacementRange: noRange)
        settle()
        pass(0.6)
        draftThroughCompositions.append(draftOnFile ?? "(no file)")
        composed.insertText("ね", replacementRange: noRange)
        settle()
        boxText("")
        settle()
        // Assert
        w173.equal(shownMeanwhile, "日本語を", "the box's text with the first phrase confirmed and the second being composed")
        w173.equal(draftThroughCompositions, ["abcdef", "abcdef", "日本語", "日本語を", "日本語を", "二本語を", "二本語をです"],
                   "the Draft file: before, while a phrase is typed over the whole text, once that phrase is confirmed and the next begun, "
                   + "once the next is confirmed, while the first three letters are converted again, once another candidate is confirmed, "
                   + "and once a phrase at the end is confirmed by unmarking with the next one begun")
        report.record("W173", "through compositions the Draft file holds what is confirmed: the text from before while a composition stands in its place, and each phrase once it is confirmed", w173)

        // W155. Value: protects=issue 98 with the Draft part of issue 91: the Draft is the HUD's, not the page's: the
        //   Mirror's page loading again leaves the box's text, its selection, the Draft file and the hold as they were;
        //   fails_when=a page that loads again empties the box or lowers typing (W105 held that before the box moved);
        //   seam=a stub page whose file gets another time, and the check says it is ready; no_claim=a real page's own load
        var w155 = Expectation()
        // Arrange: the page in the feed's place; a Draft with a selection on file; the box without the keyboard
        try? FileManager.default.createDirectory(atPath: mirrorPageDir, withIntermediateDirectories: true)
        try? "<!doctype html><html><body></body></html>\n".write(toFile: mirrorPagePath, atomically: true, encoding: .utf8)
        try? "issue-98-session\n".write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
        try? "{\"sessionId\":\"issue-98-session\",\"rows\":[]}\n".write(toFile: mirrorTranscriptPath, atomically: true, encoding: .utf8)
        let paged = reach { !self.hud.mirrorPage.webView.isHidden }
        hud.mirrorPage.handlePageMessage(["type": "ready"])
        boxText("ページが読み直されても残る")
        settle()
        hud.inputBox.textView.setSelectedRange(NSRange(location: 4, length: 2))
        pass(0.6)
        boxKeyboard(false, window: window)
        let heldBefore = reach { exists(typingPath) }
        // Act: the page's file is another one, so the HUD loads it again; then the page says it is ready
        try? FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(2)], ofItemAtPath: mirrorPagePath)
        let loadedAgain = reach { !self.hud.mirrorPage.isReady }
        hud.mirrorPage.handlePageMessage(["type": "ready"])
        spin(0.5)
        let afterReload = [hud.inputBox.text, NSStringFromRange(hud.inputBox.textView.selectedRange()), draftOnFile ?? "(no file)",
                     "typing \(exists(typingPath))", "box shown \(!hud.inputBox.isHidden)"]
        // Assert
        w155.equal([paged, heldBefore, loadedAgain], [true, true, true], "the page shown, typing on for the Draft, and the page loaded again")
        w155.equal(afterReload, ["ページが読み直されても残る", "{4, 2}", "ページが読み直されても残る", "typing true", "box shown true"],
                   "the box's text and selection, the Draft file, typing and the box after the page loaded again")
        report.record("W155", "the Mirror's page loading again leaves the box's text, its selection, the Draft file and the hold as they were", w155)
        for path in [mirrorPageDir, mirrorTranscriptPath, mirrorOwnerPath] { try? FileManager.default.removeItem(atPath: path) }
        reach { self.hud.mirrorPage.webView.isHidden }

        // W156. Value: protects=issue 98's review: one HUD for one state folder: a HUD that runs holds the lock of its
        //   folder, and a HUD started on a folder whose lock is held ends with status 0, says why, and changes nothing
        //   there, so two HUDs never write or remove the same Draft;
        //   fails_when=the HUD takes no lock, or a second HUD starts all the same (it writes hud.pid and exits 7 here);
        //   seam=the check holds the lock of a folder of its own, as a running HUD holds it; no_claim=what `dw` does
        //   with a HUD that ended at once (scripts/dw-check)
        var w156 = Expectation()
        // Arrange: the lock of the check's own HUD, tried from another descriptor
        let probe = open(hudLockPath, O_RDWR)
        let ownLockTaken = probe >= 0 && flock(probe, LOCK_EX | LOCK_NB) != 0 && errno == EWOULDBLOCK
        if probe >= 0 { close(probe) }
        // Arrange: a folder with a Draft of its own, its lock held
        let second = firstLaunchFolder("second-hud", appliedBefore: true, frames: earlierFrames())
        try? "二つ目の HUD が触らない下書き".write(toFile: "\(second)/mirror-draft.txt", atomically: true, encoding: .utf8)
        let held = open("\(second)/hud.lock", O_CREAT | O_RDWR, 0o600)
        let lockHeld = held >= 0 && flock(held, LOCK_EX | LOCK_NB) == 0
        func listing() -> [String] {
            ((try? FileManager.default.contentsOfDirectory(atPath: second)) ?? []).filter { $0 != ".hud-acting-check" }.sorted().map { name in
                let size = ((try? FileManager.default.attributesOfItem(atPath: "\(second)/\(name)"))?[.size] as? NSNumber)?.intValue ?? -1
                return "\(name) \(size)"
            }
        }
        let filesBefore = listing()
        // Act: a HUD is started on that folder
        let run = ProcessInfo.processInfo.environment["HUD_ACTING_CHECK_RUN"] ?? ""
        try? "\(run)\n".write(toFile: "\(second)/.hud-acting-check", atomically: true, encoding: .utf8)
        for name in ["second-hud.out", "second-hud.err"] { FileManager.default.createFile(atPath: "\(scratch)/\(name)", contents: nil) }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: Bundle.main.executablePath ?? CommandLine.arguments[0])
        process.arguments = [second, "--second-hud"]
        process.standardOutput = FileHandle(forWritingAtPath: "\(scratch)/second-hud.out")
        process.standardError = FileHandle(forWritingAtPath: "\(scratch)/second-hud.err")
        let started = (try? process.run()) != nil
        reach(within: 30) { !process.isRunning }
        if process.isRunning { process.terminate() }
        let status = started && !process.isRunning ? Int(process.terminationStatus) : -1
        let saidWhy = ((try? String(contentsOfFile: "\(scratch)/second-hud.err", encoding: .utf8)) ?? "")
            .contains("another HUD runs on \(second): this one ends and changes nothing")
        let filesAfter = listing()
        if held >= 0 { close(held) }
        // Assert
        w156.equal(ownLockTaken, true, "the lock of the check's own HUD is taken")
        w156.equal(lockHeld, true, "the check holds the lock of the second folder")
        w156.equal(status, 0, "the exit status of a HUD started on a folder whose lock is held")
        w156.equal(saidWhy, true, "that HUD said on its standard error that another HUD runs there")
        w156.equal(filesAfter, filesBefore, "the files of that folder and their sizes after that HUD")
        w156.equal(exists("\(second)/hud.pid"), false, "that HUD wrote hud.pid")
        w156.equal(try? String(contentsOfFile: "\(second)/mirror-draft.txt", encoding: .utf8), "二つ目の HUD が触らない下書き", "the Draft of that folder")
        report.record("W156", "a HUD that runs holds the lock of its state folder, and a HUD started on a folder whose lock is held ends with 0 and changes nothing", w156)

        // W157. Value: protects=issue 98: the box is 3 lines high when empty, grows with its text to 12 lines and then
        //   scrolls with the caret in view; the grip's choice holds and is on file; in a low Mirror the box gives way to
        //   the conversation's 120 pt down to one whole line, and at the largest zoom the Mirror cannot be made lower
        //   than the box's line and the conversation's 300 pt need (the feed's and the web view's own heights are
        //   read); at 380 and 360 pt wide the hint's words are whole beside a whole send button, and in a narrower
        //   box the hint keeps its last part;
        //   fails_when=the box grows without end, shows no whole line, squeezes the conversation out, or the hint and
        //   the button run into each other;
        //   no_claim=a real drag of the grip (its handler's callback is called here); the pixels (W158 reads colours)
        var w157 = Expectation()
        // Arrange: the Mirror 700 by 520 pt, zoom 1, an empty box that follows its text
        let place = NSRect(x: savedFrame.minX, y: savedFrame.minY, width: 700, height: 520)
        hud.mirror.setFrame(place, display: true)
        settings.set("mirror.zoom", 1.0)
        boxKeyboard(true, window: window)
        hud.inputBox.setUserLeast(nil)
        boxText("")
        settle()
        let box = hud.inputBox
        let line = Double(box.lineHeight)
        /// The height of the conversation over the box: of the feed and of the page's web view, which share
        /// their place (the lower of the two, in points).
        func conversationRoom() -> CGFloat {
            hud.mirrorRoot.layoutSubtreeIfNeeded()
            return min(hud.scroll.frame.height, hud.mirrorPage.webView.frame.height)
        }
        // Act: no text, 5 lines, 20 lines
        var shown: [Int] = [box.shownLines]
        boxText("1\n2\n3\n4\n5")
        settle()
        shown.append(box.shownLines)
        boxText((1...20).map { "\($0)" }.joined(separator: "\n"))
        settle()
        shown.append(box.shownLines)
        hud.mirrorRoot.layoutSubtreeIfNeeded()
        let heightAtTwelve = Double(box.frame.height)
        var caretInView = false
        if let layoutManager = box.textView.layoutManager {
            let last = layoutManager.lineFragmentRect(forGlyphAt: max(0, layoutManager.numberOfGlyphs - 1), effectiveRange: nil)
            caretInView = box.textView.visibleRect.intersects(last.offsetBy(dx: box.textView.textContainerOrigin.x, dy: box.textView.textContainerOrigin.y))
        }
        // Act: the grip asks for 8 lines of an empty box, then gives the height back to the text
        boxText("")
        settle()
        box.grip.onDrag?(8)
        let afterGrip = ["\(box.shownLines) lines", ((try? String(contentsOfFile: mirrorInputHeightPath, encoding: .utf8)) ?? "(no file)").trimmingCharacters(in: .whitespacesAndNewlines)]
        box.grip.onReset?()
        let afterReset = ["\(box.shownLines) lines", exists(mirrorInputHeightPath) ? "file" : "(no file)"]
        // Act: a Mirror of 240 pt, with 10 lines of text
        boxText((1...10).map { "\($0)" }.joined(separator: "\n"))
        settle()
        hud.mirror.setFrame(NSRect(x: place.minX, y: place.minY, width: 700, height: 240), display: true)
        spin(0.1)
        let low = ["\(box.shownLines) lines", "conversation \(conversationRoom() >= 120)"]
        // Act: the largest zoom, and the Mirror dragged to 100 pt
        hud.mirror.setFrame(place, display: true)
        settings.set("mirror.zoom", 2.5)
        spin(0.1)
        let largeLine = Double(box.lineHeight)
        hud.resizeMirror(to: NSRect(x: place.minX, y: place.minY, width: 700, height: 100))
        spin(0.1)
        let atLargestZoom = [Double(hud.mirror.frame.height) == InputBoxRule.mirrorLeastHeight(lineHeight: largeLine, zoom: 2.5), box.shownLines == 1,
                             conversationRoom() >= 300, Double(box.frame.height) == InputBoxRule.height(lines: 1, lineHeight: largeLine)]
        // Act: the hint and the send button at three widths, zoom 1.2, a box that holds text
        settings.set("mirror.zoom", 1.2)
        boxText("書きかけ")
        settle()
        var rows: [String] = []
        for width in [380, 360, 250] {
            hud.mirror.setFrame(NSRect(x: place.minX, y: place.minY, width: CGFloat(width), height: 520), display: true)
            hud.mirrorRoot.layoutSubtreeIfNeeded()
            spin(0.15)
            hud.mirrorRoot.layoutSubtreeIfNeeded()
            let hint = box.hintLabel.frame, button = box.sendButton.frame
            let whole = box.hintLabel.intrinsicContentSize.width <= hint.width + 0.5
            let apart = hint.maxX <= button.minX
            let buttonWhole = box.surface.bounds.contains(button) && button.width >= 56 && button.height == 24
            rows.append("\(width): \(box.hintLabel.stringValue) / hint whole \(whole), apart \(apart), button whole \(buttonWhole)")
        }
        // Assert
        w157.equal(shown, [3, 5, 12], "the lines the box shows with no text, 5 lines and 20 lines")
        w157.equal(heightAtTwelve, InputBoxRule.height(lines: 12, lineHeight: line), "the box's height at 12 lines")
        w157.equal(caretInView, true, "the last line, where the caret is, in view with 20 lines of text")
        w157.equal(afterGrip, ["8 lines", "8"], "the box and mirror-input-height after the grip asked for 8 lines")
        w157.equal(afterReset, ["3 lines", "(no file)"], "the box and mirror-input-height after the grip's double click")
        w157.equal(low, ["1 lines", "conversation true"], "the box with 10 lines of text in a Mirror 240 pt high, and the conversation's 120 pt")
        w157.equal(atLargestZoom, [true, true, true, true],
                   "at zoom 2.5, a Mirror dragged to 100 pt: its height is the least height, the box shows 1 line, the conversation keeps 300 pt, the box is 1 line high")
        w157.equal(rows, ["380: ⇧⏎ 改行 · Esc 2 回で消去 / hint whole true, apart true, button whole true",
                          "360: ⇧⏎ 改行 · Esc 2 回で消去 / hint whole true, apart true, button whole true",
                          "250: Esc 2 回で消去 / hint whole true, apart true, button whole true"],
                   "the hint and the send button in a Mirror 380, 360 and 250 pt wide at zoom 1.2")
        report.record("W157", "the box shows 3 to 12 lines by its text and the grip, gives way to the conversation down to one line, and its hint and send button stay whole and apart", w157)

        // W164. Value: protects=issue 98's design review: a zoom that makes the lines taller than the Mirror can hold
        //   makes the Mirror as high as its least height at that zoom, downward from a header that stays; the frame
        //   goes to mirror-frame only when the user's own frame is there;
        //   fails_when=at 250 % in a Mirror sized at 100 % the conversation has no room, the header jumps, or a
        //   derived frame is written as the user's;
        //   no_claim=the same at the HUD's start and when a layout's frames are put back (the same function is called)
        var w164 = Expectation()
        // Arrange: zoom 1, a Mirror 240 pt high, no frame of the user's on file. Its top edge is inside the screen on
        // a display of any height: on CI's 768 pt runner `place` reaches above the screen's top, the system put the
        // window back under the menu bar, and the case compared with a frame the Mirror never had
        settings.set("mirror.zoom", 1.0)
        spin(0.1)
        let usableTop = (hud.mirror.screen ?? NSScreen.main).map { self.hud.usableFrame(of: $0).maxY } ?? place.minY + 500
        let lowTop = min(place.minY + 500, usableTop)
        let lowPlace = NSRect(x: place.minX, y: lowTop - 240, width: 700, height: 240)
        hud.mirror.setFrame(lowPlace, display: true)
        // The move wrote the frame as the user's: taken away once the move is over
        spin(0.1)
        let placedLow = hud.mirror.frame
        try? FileManager.default.removeItem(atPath: mirrorFramePath)
        // Act: the largest zoom
        settings.set("mirror.zoom", 2.5)
        spin(0.1)
        let grown = hud.mirror.frame
        let grownRoom = conversationRoom()
        let derivedOnFile = exists(mirrorFramePath)
        // Act: back to zoom 1 and 240 pt, this time with the user's frame on file
        settings.set("mirror.zoom", 1.0)
        spin(0.1)
        hud.mirror.setFrame(lowPlace, display: true)
        hud.saveMirrorFrame()
        settings.set("mirror.zoom", 2.5)
        spin(0.1)
        let onFile = ((try? String(contentsOfFile: mirrorFramePath, encoding: .utf8)) ?? "").split(separator: ",").compactMap { Double($0) }
        // Assert
        w164.equal(placedLow, lowPlace, "the Mirror's frame before the zoom (the arrangement: 240 pt high, its top edge inside the screen)")
        w164.equal([Double(grown.height), Double(grown.maxY), Double(grown.minX), Double(grown.width)],
                   [441, Double(lowPlace.maxY), Double(lowPlace.minX), 700],
                   "the Mirror after the zoom went from 100 % to 250 %: its height, its top edge, its left edge and its width")
        w164.equal(grownRoom >= 300, true, "the conversation keeps 300 pt there (it has \(grownRoom) pt)")
        w164.equal(derivedOnFile, false, "mirror-frame was written with no frame of the user's on file")
        w164.equal(onFile.last, 441, "the height in mirror-frame after the same zoom with the user's frame on file")
        // Value: detail=a zoom the Mirror is too low for (100 % to 250 % in a Mirror 240 pt high) makes it as high as
        //   its least height (441 pt), downward from a header that stays, and writes `mirror-frame` only over the
        //   user's own frame (`HUD.holdMirrorLeastHeight`)
        report.record("W164", "a zoom the Mirror is too low for makes it as high as its least height, downward from its header, and writes mirror-frame only over the user's own frame", w164)

        // W172. Value: protects=the review before issue 98's pull request: the Mirror keeps the least height of its
        //   zoom through Default Layout. Turned off, a frame kept at 100 % is made as high as 250 % needs, downward
        //   from its header; chosen, the Mirror clears the bar's strip at that height and not lower;
        //   fails_when=解除 puts the Mirror back 320 pt high and the conversation has no room at 250 %, or the layout's
        //   choice cuts the strip's height off a Mirror that is at its least height already;
        //   why_new=W164 changes the zoom; no case changed the layout at a zoom above 100 %;
        //   seam=first launches of this program on a folder of its own, which perform layout.name and layout.name.off
        //   as the card's items do (FirstLaunch.swift); the zoom is written into settings.json between them;
        //   no_claim=the menu itself and the move's steps (W72)
        var w172 = Expectation()
        // Arrange: the bar of the user's own frame, a Mirror 320 pt high right under the menu bar, zoom 100 %
        let mainScreen = NSScreen.main?.frame ?? .zero, mainVisible = NSScreen.main?.visibleFrame ?? .zero
        let zoomed = firstLaunchFolder("zoomed-layout", appliedBefore: true,
                                       frames: ["hud-position": "\(Int(mainScreen.minX) + 20),\(Int(mainScreen.minY) + 120)", "hud-width": "1000", "hud-height": "60",
                                                "mirror-frame": "\(Int(mainScreen.minX) + 40),\(Int(mainVisible.maxY) - 320),700,320"])
        /// Write the zoom into that folder's settings.json, as the settings card's buttons leave it there.
        func setZoom(_ zoom: Double) {
            guard let data = FileManager.default.contents(atPath: "\(zoomed)/settings.json"),
                  var values = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
            values["mirror.zoom"] = zoom
            if let written = try? JSONSerialization.data(withJSONObject: values, options: [.prettyPrinted, .sortedKeys]) {
                try? written.write(to: URL(fileURLWithPath: "\(zoomed)/settings.json"), options: .atomic)
            }
        }
        // Act: Default Layout chosen at 100 % (it keeps the Mirror's frame), then turned off at 250 %
        setZoom(1)
        let chosenAtFullSize = firstLaunch(in: zoomed, then: "layout.name")
        let keptFrame = (try? String(contentsOfFile: "\(zoomed)/layout-last/mirror-frame", encoding: .utf8)) ?? "(no file)"
        setZoom(2.5)
        let turnedOff = firstLaunch(in: zoomed, then: "layout.name.off")
        // Act: Default Layout chosen again at 250 %, the Mirror at its least height right under the menu bar
        let chosenZoomed = firstLaunch(in: zoomed, then: "layout.name")
        // Assert
        w172.equal(keptFrame, "\(Int(mainScreen.minX) + 40),\(Int(mainVisible.maxY) - 320),700,320", "the Mirror's frame the choice at 100 % kept in layout-last/")
        w172.isTrue(chosenAtFullSize.map { same($0.bar, $0.layoutBar) } ?? false, found: "the bar at \(chosenAtFullSize?.bar ?? .zero)", expected: "Default Layout after the first choice")
        w172.equal(turnedOff.map { [Double($0.mirror.height), Double($0.mirror.maxY)] }, [441, Double(mainVisible.maxY)],
                   "the Mirror after 解除 at 250 %: its height, and its top edge (where the kept frame's was)")
        w172.equal(chosenZoomed.map { [Double($0.mirror.height), Double($0.mirror.maxY)] }, chosenZoomed.map { [441, Double($0.bar.minY)] },
                   "the Mirror after Default Layout was chosen at 250 %: its height, and its top edge (the bar's lower edge)")
        w172.isTrue(chosenZoomed.map { same($0.bar, $0.layoutBar) } ?? false, found: "the bar at \(chosenZoomed?.bar ?? .zero)", expected: "Default Layout after the choice at 250 %")
        // Value: detail=chosen, a Mirror at 441 pt clears the bar's strip at 441 pt (`HUD.turnOffLayout`,
        //   `HUD.clearSurfaces`)
        report.record("W172", "through Default Layout turned off and chosen at 250 %, the Mirror stays as high as its least height: downward from a kept header, and under the bar's strip", w172)

        // W174. Value: protects=CodeRabbit's finding on issue 98's pull request: a Mirror at its least height that
        //   reaches under the usable frame's lower edge (a Dock that came to stay) keeps that height when its edge is
        //   dragged: it moves inside the usable frame, where the cut to the frame took the conversation's room away;
        //   fails_when=`resizeMirror` holds the least height first and then cuts the frame to the usable one: 441 pt
        //   become 371 pt, and that frame is saved;
        //   why_new=W157 drags the edge of a Mirror that lies inside the screen;
        //   seam=the Mirror put 70 pt under the usable frame's lower edge by the check; `resizeMirror` called as the
        //   edge handle calls it; no_claim=a real Dock appearing (the usable frame is what it changes)
        var w174 = Expectation()
        // Arrange: zoom 250 %, a Mirror 441 pt high whose lower 70 pt lie under the usable frame
        settings.set("mirror.zoom", 2.5)
        spin(0.1)
        let usableNow = (hud.mirror.screen ?? NSScreen.main).map { self.hud.usableFrame(of: $0) } ?? .zero
        // Inside the usable frame from side to side on a display of any width: on CI's runner (1024 pt wide) a
        // Mirror 700 pt wide at `place` reached past the right edge, and the cut to the frame took 188 pt of it
        let sunk = NSRect(x: min(place.minX, usableNow.maxX - 700), y: usableNow.minY - 70, width: 700, height: 441)
        hud.mirror.setFrame(sunk, display: true)
        spin(0.1)
        let sunkTook = hud.mirror.frame
        // Act: the top edge dragged down by 10 pt
        hud.resizeMirror(to: NSRect(x: sunk.minX, y: sunk.minY, width: 700, height: 431))
        let afterEdgeDrag = hud.mirror.frame
        let heldOnFile = ((try? String(contentsOfFile: mirrorFramePath, encoding: .utf8)) ?? "").split(separator: ",").compactMap { Double($0) }
        settings.set("mirror.zoom", 1.0)
        spin(0.1)
        // Assert
        w174.equal(sunkTook, sunk, "the Mirror's frame before the drag (the arrangement: 70 pt under the usable frame)")
        w174.equal([Double(afterEdgeDrag.height), Double(afterEdgeDrag.minY), Double(afterEdgeDrag.width)], [441, Double(usableNow.minY), 700],
                   "the Mirror after its top edge was dragged down: its height, its lower edge (the usable frame's) and its width")
        w174.equal(heldOnFile.last, 441, "the height in mirror-frame after that drag")
        // Value: detail=at 250 %, a Mirror 441 pt high whose lower 70 pt lie under the usable frame keeps 441 pt when
        //   its top edge is dragged down, and moves inside the usable frame (`HUD.resizeMirror`: the least size is held
        //   again after the cut to the frame)
        report.record("W174", "a Mirror at its least height that reaches under the usable frame keeps that height when its edge is dragged, and moves inside the frame", w174)
        try? FileManager.default.removeItem(atPath: mirrorFramePath)

        // W165. Value: protects=issue 98's design review: a box that scrolls shows whole lines, so no strip of the line
        //   that left it shows under its border; and the 6 pt above and below the text take a press as the text does:
        //   the box gets the keyboard and the caret goes to the nearest line in view;
        //   fails_when=the text view has insets of its own again (a scrolled box then shows the foot of the line above
        //   its first whole one), or a press on the padding lands on nothing;
        //   seam=a mouse-down event built for the Mirror's window and handed to the surface as AppKit hands it;
        //   no_claim=the pixels (the review's pictures); a real press (P5)
        var w165 = Expectation()
        // Arrange: zoom 1, the Mirror 700 by 520 pt, 20 lines in a box without the keyboard, the caret at the end
        settings.set("mirror.zoom", 1.0)
        spin(0.1)
        hud.mirror.setFrame(place, display: true)
        boxKeyboard(false, window: window)
        boxText((1...20).map { "\($0)" }.joined(separator: "\n"))
        settle()
        hud.mirrorRoot.layoutSubtreeIfNeeded()
        let clip = box.scrollView.contentView
        let lineAtZoom1 = box.lineHeight
        /// Press on a point of the surface, given from its lower left corner, and read where the caret went.
        func pressOnSurface(x: CGFloat, y: CGFloat) -> [String] {
            let point = box.surface.convert(NSPoint(x: x, y: y), to: nil)
            guard let down = NSEvent.mouseEvent(with: .leftMouseDown, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                windowNumber: hud.mirror.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1) else { return ["no event"] }
            hud.mirror.makeFirstResponder(nil)
            box.surface.mouseDown(with: down)
            return ["\(NSStringFromRange(box.textView.selectedRange()))", "first responder \(hud.mirror.firstResponder === box.textView)"]
        }
        // Act: read the scrolled box, then press 3 pt under its upper border and 3 pt over the hint row
        let scrolled = [Double(box.scrollView.frame.height), Double(clip.bounds.minY), Double(clip.bounds.minY.truncatingRemainder(dividingBy: lineAtZoom1))]
        let height = box.surface.bounds.height
        let onUpperPadding = pressOnSurface(x: 2, y: height - 4)
        let onLowerPadding = pressOnSurface(x: 2, y: CGFloat(InputBoxRule.hintRowHeight) + 4)
        let onHintRow = pressOnSurface(x: 60, y: 12)
        // Assert
        w165.equal(scrolled, [Double(12 * lineAtZoom1), Double(8 * lineAtZoom1), 0],
                   "with 20 lines: the scroll view's height (12 lines), how far the text is scrolled (8 lines), and what of a line is left over")
        w165.equal(onUpperPadding, ["{16, 0}", "first responder true"], "the caret (before the 9 of the first line in view) and the keyboard after a press on the upper padding")
        w165.equal(onLowerPadding, ["{48, 0}", "first responder true"], "the caret (before the 20 of the last line) and the keyboard after a press on the lower padding")
        w165.equal(onHintRow, ["{48, 0}", "first responder false"], "the caret and the keyboard after a press on the hint row, which is no text")
        // Value: detail=a press on the 6 pt of padding above or below the text gives the box the keyboard with the
        //   caret on the nearest line in view, and a press on the hint row does not (`InputSurface.mouseDown`)
        report.record("W165", "a box that scrolls shows whole lines, and a press on the padding above or below the text gives it the keyboard with the caret on the nearest line in view", w165)

        // W166. Value: protects=issue 98's design review: over the box's text and its padding the pointer is the I-beam
        //   also while the Mirror is not the key window, which is most of the time, and the arrow over the hint row and
        //   the send button;
        //   fails_when=the box shows the arrow over its text unless the HUD is the active app, so nothing says that a
        //   press there starts typing;
        //   seam=a mouse-moved event built for the Mirror's window and handed to the surface as its tracking area hands
        //   it; the cursor read back is the HUD's own NSCursor.current;
        //   no_claim=the cursor the window server shows (preview-pointer checks that for the HUD's handles); a scroller
        //   with a strip of its own beside the text
        var w166 = Expectation()
        // Arrange: the box without the keyboard, the Mirror not the key window
        boxKeyboard(false, window: window)
        /// The shape the surface asks for at a point given from its lower left corner.
        func shape(x: CGFloat, y: CGFloat) -> String {
            let point = box.surface.convert(NSPoint(x: x, y: y), to: nil)
            guard let moved = NSEvent.mouseEvent(with: .mouseMoved, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                 windowNumber: hud.mirror.windowNumber, context: nil, eventNumber: 0, clickCount: 0, pressure: 0) else { return "no event" }
            NSCursor.arrow.set()
            box.surface.mouseMoved(with: moved)
            if NSCursor.current === NSCursor.iBeam { return "I-beam" }
            return NSCursor.current === NSCursor.arrow ? "arrow" : "another shape"
        }
        // Act: over a line of the text, the upper padding, the hint and the send button
        let surfaceSize = box.surface.bounds.size
        let shapes = [shape(x: 40, y: surfaceSize.height - 30), shape(x: 40, y: surfaceSize.height - 3),
                      shape(x: 40, y: 12), shape(x: surfaceSize.width - 20, y: 12)]
        NSCursor.arrow.set()
        // Assert
        w166.equal(shapes, ["I-beam", "I-beam", "arrow", "arrow"],
                   "the pointer's shape with the Mirror not key: over a line of the text, over the upper padding, over the hint, over the send button")
        // Value: detail=the pointer is the I-beam over the box's text and its padding also while the Mirror is not the
        //   key window, and the arrow over the hint and the send button (`InputSurface.cursor(at:)`, as
        //   `HoverCursorView` asks it)
        report.record("W166", "the pointer is the I-beam over the box's text and padding also while the Mirror is not the key window, and the arrow over the hint and the send button", w166)

        // W167. Value: protects=issue 98's design review: with the caret right after a backslash, where Return breaks
        //   the line as in the terminal, the row says so and names the way to send; the send button then sends the
        //   text with its backslash;
        //   fails_when=the row keeps its everyday words while Return does not send, or the button's send drops the backslash;
        //   seam=the caret set without a key; the button pressed through its action; no_claim=real keys (P16)
        var w167 = Expectation()
        // Arrange: a short box with the keyboard, a text that ends in a backslash
        boxKeyboard(true, window: window)
        boxText("C:\\Users\\")
        settle()
        // Act: read the row with the caret at the end, then with the caret at the start, then at the end again
        let atBackslash = boxHint
        box.textView.setSelectedRange(NSRange(location: 0, length: 0))
        let atStart = boxHint
        box.textView.setSelectedRange(NSRange(location: 9, length: 0))
        let atBackslashAgain = boxHint
        // Act: the keyboard leaves the box and comes back: a box that no Return reaches says its everyday words
        boxKeyboard(false, window: window)
        let withoutKeyboard = boxHint
        boxKeyboard(true, window: window)
        let withKeyboardAgain = boxHint
        // Act: another app comes to the front: the Mirror is not key any more, and AppKit leaves the box its first responder
        window.isKey = false
        hud.mirrorKeyChanged(isKey: false)
        let mirrorNotKey = boxHint
        boxKeyboard(true, window: window)
        // Act: Return, then the text again and the send button
        let linesBeforeReturn = inboxLineCount
        box.press(.enter(shift: false, option: false))
        settle()
        let afterReturn = [box.text, "\(inboxLineCount - linesBeforeReturn) line"]
        boxText("C:\\Users\\")
        settle()
        box.sendButton.performClick(nil)
        settle()
        let lastLine = ((try? String(contentsOfFile: inboxPath, encoding: .utf8)) ?? "").split(separator: "\n").last.map(String.init) ?? ""
        let afterButton = [box.text, "\(inboxLineCount - linesBeforeReturn) line", "\(lastLine.contains("C:\\\\Users\\\\"))"]
        window.isKey = false
        pass(2.1)
        // Assert
        w167.equal([atBackslash, atStart, atBackslashAgain], ["\\ の直後 · ⏎ で改行 · 送信はボタン", "⇧⏎ 改行 · Esc 2 回で消去", "\\ の直後 · ⏎ で改行 · 送信はボタン"],
                   "the hint with the caret right after the last backslash, at the text's start, and after the backslash again")
        w167.equal([withoutKeyboard, withKeyboardAgain], ["⇧⏎ 改行 · Esc 2 回で消去", "\\ の直後 · ⏎ で改行 · 送信はボタン"],
                   "the hint with the caret after the backslash once the box lost the keyboard, and once it has it again")
        w167.equal(mirrorNotKey, "⇧⏎ 改行 · Esc 2 回で消去", "the hint with the caret after the backslash while the Mirror is not the key window and the box is still its first responder")
        w167.equal(afterReturn, ["C:\\Users\n", "0 line"], "the text and the inbox after Return there: a line break in the backslash's place, nothing sent")
        w167.equal(afterButton, ["", "1 line", "true"], "the box, the inbox, and its last line holding C:\\Users\\ (as JSON) after the send button")
        report.record("W167", "right after a backslash the row says Return breaks the line and the button sends, and the send button sends the text with its backslash", w167)

        // W168. Value: protects=issue 98's design review: a change of the zoom keeps the caret the user was looking at
        //   in view, also when larger letters leave room for fewer lines; a caret that was out of view (the user had
        //   scrolled away to read) leaves the first line in view where it was;
        //   fails_when=after a zoom the insertion point lies under the box's lower edge, so what is typed next cannot be seen;
        //   seam=the zoom set through the settings, as the Mirror's + button sets it; no_claim=a zoom during a composition
        var w168 = Expectation()
        /// The first and the last line of the text the box shows whole, by the numbers the lines hold.
        func linesInView() -> [String] {
            guard let layoutManager = box.textView.layoutManager else { return [] }
            let bounds = box.scrollView.contentView.bounds
            let text = box.text as NSString
            func number(at y: CGFloat) -> String {
                let glyph = layoutManager.glyphIndex(for: NSPoint(x: 1, y: y), in: box.textView.textContainer!)
                return text.substring(with: text.lineRange(for: NSRange(location: layoutManager.characterIndexForGlyph(at: glyph), length: 0))).trimmingCharacters(in: .newlines)
            }
            return [number(at: bounds.minY + 2), number(at: bounds.maxY - 2)]
        }
        // Arrange: zoom 1, 20 lines, the caret at the end and in view
        settings.set("mirror.zoom", 1.0)
        hud.mirror.setFrame(place, display: true)
        boxKeyboard(true, window: window)
        boxText((1...20).map { "\($0)" }.joined(separator: "\n"))
        settle()
        hud.mirrorRoot.layoutSubtreeIfNeeded()
        let beforeZoom = linesInView()
        // Act: a larger zoom
        settings.set("mirror.zoom", 1.5)
        spin(0.1)
        hud.mirrorRoot.layoutSubtreeIfNeeded()
        let caretKept = ["\(box.shownLines) lines"] + linesInView()
        // Act: back to zoom 1, scrolled to the text's start (the caret out of view), and the larger zoom again
        settings.set("mirror.zoom", 1.0)
        spin(0.1)
        box.textView.scroll(NSPoint(x: 0, y: 0))
        spin(0.05)
        settings.set("mirror.zoom", 1.5)
        spin(0.1)
        hud.mirrorRoot.layoutSubtreeIfNeeded()
        let topKept = linesInView().first ?? ""
        // Assert
        w168.equal(beforeZoom, ["9", "20"], "the first and the last line in view at zoom 1 with the caret at the end of 20 lines")
        w168.equal(caretKept, ["8 lines", "13", "20"], "at zoom 1.5: the lines the box shows, and the first and the last line in view (the caret's line 20 stays)")
        w168.equal(topKept, "1", "the first line in view at zoom 1.5 after the user had scrolled to the text's start")
        // Value: detail=a change of the zoom (100 % to 150 %, 20 lines) keeps a caret that was in view in view (lines
        //   13 to 20 of the 8 the box then shows), and leaves the first line where it was when the caret was out of
        //   view (`InputBox.applyZoom`)
        report.record("W168", "a change of the zoom keeps a caret that was in view in view, and leaves the first line where it was when the caret was out of view", w168)
        boxKeyboard(false, window: window)

        // W169. Value: protects=issue 98's design review: to VoiceOver the grip is a slider of the user's choice of
        //   lines (3 to 12), which a step always changes by one; in a Mirror so low that the box shows one line the
        //   value stays inside the slider's range, and a drag of the grip there leaves the choice alone;
        //   fails_when=the slider says 1 where its least value is 3 and a step up never arrives (it asked for 2, which
        //   is held to 3, again and again), a drag in a low Mirror overwrites a choice of 8 with 3, or a step there
        //   changes the value without a word to VoiceOver (the box's height, which told it so far, stays);
        //   seam=the slider's own increment and decrement, and the grip's drag handed a built event; the box counts
        //   the value-changed notices it posts;
        //   no_claim=VoiceOver itself; a real drag (the handler's callback, as in W157)
        var w169 = Expectation()
        // Arrange: zoom 1, a choice of 8 lines, then a Mirror 240 pt high where the box shows one line
        settings.set("mirror.zoom", 1.0)
        spin(0.1)
        hud.mirror.setFrame(place, display: true)
        boxText("")
        settle()
        box.setUserLeast(8)
        hud.mirror.setFrame(NSRect(x: place.minX, y: place.minY, width: 700, height: 240), display: true)
        spin(0.1)
        /// What the slider says: its value, its least and largest value, its words, and the lines the box shows.
        func slider() -> [String] {
            ["\(box.grip.accessibilityValue() ?? "none")", "\(box.grip.accessibilityMinValue() ?? "none")", "\(box.grip.accessibilityMaxValue() ?? "none")",
             box.grip.accessibilityValueDescription() ?? "", "\(box.shownLines) shown"]
        }
        // Act: read the slider, step up twice and down once, then drag the grip up by three lines
        let inLowMirror = slider()
        let saidBeforeSteps = box.gripValueAnnouncements
        _ = box.grip.accessibilityPerformIncrement()
        _ = box.grip.accessibilityPerformIncrement()
        _ = box.grip.accessibilityPerformDecrement()
        let afterSteps = slider()
        let saidBySteps = box.gripValueAnnouncements - saidBeforeSteps
        if let down = NSEvent.mouseEvent(with: .leftMouseDown, location: box.grip.convert(NSPoint(x: 20, y: 5), to: nil), modifierFlags: [],
                                         timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: hud.mirror.windowNumber, context: nil,
                                         eventNumber: 0, clickCount: 1, pressure: 1),
           let dragged = NSEvent.mouseEvent(with: .leftMouseDragged, location: box.grip.convert(NSPoint(x: 20, y: 5 + 3 * box.lineHeight), to: nil), modifierFlags: [],
                                            timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: hud.mirror.windowNumber, context: nil,
                                            eventNumber: 0, clickCount: 1, pressure: 1) {
            box.grip.mouseDown(with: down)
            box.grip.mouseDragged(with: dragged)
        }
        NSCursor.arrow.set()
        let afterDrag = slider()
        let chosenOnFile = ((try? String(contentsOfFile: mirrorInputHeightPath, encoding: .utf8)) ?? "(no file)").trimmingCharacters(in: .whitespacesAndNewlines)
        // Assert
        w169.equal(inLowMirror, ["8", "3", "12", "最小 8 行、表示 1 行", "1 shown"], "the slider in a Mirror 240 pt high with a choice of 8 lines")
        w169.equal(afterSteps, ["9", "3", "12", "最小 9 行、表示 1 行", "1 shown"], "the slider after two steps up and one down")
        w169.equal(saidBySteps, 3, "times VoiceOver was told that the slider's value changed during the three steps (the box's height stayed)")
        w169.equal(afterDrag, ["9", "3", "12", "最小 9 行、表示 1 行", "1 shown"], "the slider after a drag of the grip in that Mirror")
        w169.equal(chosenOnFile, "9", "mirror-input-height after the steps and the drag")
        // Value: detail=a drag of the grip there leaves the choice alone (`HeightGrip`)
        report.record("W169", "to VoiceOver the grip is a slider of the user's choice of lines that a step changes by one, also in a Mirror where the box shows one line, and a drag there leaves the choice alone", w169)
        box.setUserLeast(nil)
        hud.mirror.setFrame(place, display: true)

        // W158. Value: protects=issue 98: the box is the one opaque surface of the Mirror whatever mirror.opacity is, its
        //   text is the Explainer's 15 pt times the Mirror's zoom and 12 pt at least, its caret is the HUD's accent, and its border says
        //   where typing goes: 1 pt without the keyboard, 2 pt in the accent with it;
        //   fails_when=the box is see-through again, ignores the zoom, shows no difference with the keyboard, or
        //   VoiceOver meets views without a name or the grip before the text;
        //   no_claim=the pixels on screen
        var w158 = Expectation()
        // Arrange: the Mirror at its most see-through, zoom 1.2, the box without the keyboard
        hud.mirror.setFrame(place, display: true)
        settings.set("mirror.zoom", 1.2)
        settings.set("mirror.opacity", 0.3)
        boxKeyboard(false, window: window)
        // The layer takes its look when the view is next displayed
        spin(0.1)
        let surface = box.surface
        var separator: CGColor?, accentColour: CGColor?, ground: CGColor?
        surface.effectiveAppearance.performAsCurrentDrawingAppearance {
            separator = NSColor.separatorColor.cgColor
            accentColour = accent.cgColor
            ground = NSColor.textBackgroundColor.cgColor
        }
        // Act: read the box at rest, then with the keyboard
        let atRest = [surface.layer?.borderWidth == 1, surface.layer?.borderColor == separator,
                      surface.layer?.backgroundColor == ground, surface.layer?.backgroundColor?.alpha == 1, surface.layer?.cornerRadius == 8]
        let hintColour = box.hintLabel.textColor == NSColor.secondaryLabelColor
        boxKeyboard(true, window: window)
        spin(0.1)
        let withKeyboard = [surface.layer?.borderWidth == 2, surface.layer?.borderColor == accentColour]
        let voiceOver = [box.textView.accessibilityLabel() ?? "", box.textView.accessibilityHelp() ?? "", box.sendButton.accessibilityLabel() ?? "",
                         box.grip.accessibilityLabel() ?? "", box.grip.accessibilityRole() == .slider ? "slider" : "no slider", "\(box.grip.accessibilityValue() ?? "none")"]
        let hintWords = box.hintLabel.stringValue
        /// The roles of the accessibility elements under an element, in the order VoiceOver walks them.
        func roles(under element: Any) -> [NSAccessibility.Role] {
            guard let node = element as? NSAccessibilityProtocol else { return [] }
            var found: [NSAccessibility.Role] = []
            if node.isAccessibilityElement(), let role = node.accessibilityRole() { found.append(role) }
            for child in node.accessibilityChildren() ?? [] { found += roles(under: child) }
            return found
        }
        let order = roles(under: box).filter { [.textArea, .button, .slider].contains($0) }.map { $0.rawValue }
        // Act: the failures' colours by their contrast with the box's dark ground
        func contrast(_ colour: NSColor) -> Double {
            var ratio = 0.0
            hudAppearance.performAsCurrentDrawingAppearance {
                func luminance(_ c: NSColor) -> Double {
                    guard let s = c.usingColorSpace(.sRGB) else { return 0 }
                    func linear(_ v: CGFloat) -> Double { let x = Double(v); return x <= 0.03928 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4) }
                    return 0.2126 * linear(s.redComponent) + 0.7152 * linear(s.greenComponent) + 0.0722 * linear(s.blueComponent)
                }
                let a = luminance(colour), b = luminance(.textBackgroundColor)
                ratio = (max(a, b) + 0.05) / (min(a, b) + 0.05)
            }
            return ratio
        }
        let failureContrast = [contrast(InputBox.notSentColour), contrast(InputBox.draftNotSavedColour)].map { $0 >= 4.5 }
        // Act: the sizes at zoom 1.2, then at the smallest zoom
        let sizesAtZoom12 = [box.textView.font?.pointSize, box.hintLabel.font?.pointSize]
        settings.set("mirror.zoom", 0.6)
        spin(0.1)
        let sizesAtZoom06 = [box.textView.font?.pointSize, box.hintLabel.font?.pointSize]
        // Assert
        w158.equal(atRest, [true, true, true, true, true],
                   "at rest: a border of 1 pt, in the separator's colour, the text background's colour, opaque, corners of 8 pt")
        w158.equal(hintColour, true, "the hint in the secondary label colour")
        w158.equal(withKeyboard, [true, true], "with the keyboard: a border of 2 pt, in the accent")
        w158.equal(sizesAtZoom12, [18, 14], "the text's and the hint's size at zoom 1.2")
        w158.equal(sizesAtZoom06, [12, 11], "the text's and the hint's size at zoom 0.6: the text is 12 pt at least")
        w158.equal(box.textView.insertionPointColor == accent, true, "the caret in the accent")
        w158.equal(order, ["AXTextArea", "AXButton", "AXSlider"], "the order VoiceOver walks the box's elements in: the text, the send button, the grip")
        w158.equal(failureContrast, [true, true],
                   "4.5 : 1 at least against the box's ground: the words of a Prompt not sent and of a Draft not saved")
        w158.equal(voiceOver, ["プロンプト", hintWords, "送信", "入力欄の高さ", "slider", "3"],
                   "what VoiceOver meets: the text's label and help (the hint), the button's label, the grip's label, role and value (3 lines with no choice of the user's)")
        report.record("W158", "the box is opaque at any mirror.opacity, its text is 15 pt times the zoom and 12 pt at least, its border is 1 pt at rest and 2 pt in the accent with the keyboard, and VoiceOver meets its text, button and grip by name", w158)
        checkInputAttachments(window: window)
    }
}
