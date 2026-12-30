// The Status bar's Answer buttons beside the button next to them, the sentence and the notch (W497 to W499, issue 353; W527, issue 358).
// Two questions wait and two Answers are unread, as the Bridge writes them. Run by phaseAnswers.
import AppKit
@testable import StatusHUD

extension ActingCheck {
    /// Write a walkthrough with this many questions that wait and this many unread Answers, and let the HUD read it.
    ///
    /// @param owner - A name of its own for each call: a new owner drops what the one before had read.
    private func publishAnswers(preparing: Int, unread: Int, owner: String) {
        let line = #"{"text":"質問"}"# + "\n"
        try? FileManager.default.createDirectory(atPath: bridgeDir, withIntermediateDirectories: true)
        // As dw start leaves it with an empty inbox: every line below belongs to this walkthrough
        try? "0".write(toFile: "\(bridgeDir)/inbox.offset", atomically: true, encoding: .utf8)
        try? owner.write(toFile: mirrorOwnerPath, atomically: true, encoding: .utf8)
        try? String(repeating: line, count: preparing + unread).write(toFile: inboxPath, atomically: true, encoding: .utf8)
        let now = Date().timeIntervalSince1970 * 1000
        let answers: [[String: Any]] = (0..<(preparing + unread)).map { index in
            let id = index * line.utf8.count
            let prompt: [String: Any] = ["kind": "prompt", "id": id, "text": "質問", "sentAt": now, "deliveredAt": now]
            // The first ones have their reply; the rest wait for it
            guard index < unread else { return ["id": id, "items": [prompt]] }
            return ["id": id, "items": [prompt, ["kind": "reply", "text": "回答", "at": now]], "end": ["reason": "wait", "at": now]]
        }
        let live: [String: Any] = ["v": 1, "isBusy": true, "answers": answers]
        try? JSONSerialization.data(withJSONObject: live).write(to: URL(fileURLWithPath: mirrorLivePath), options: .atomic)
        settle()
    }

    /// Two refreshes and the layout they ask for: what stands on the bar once nothing changes any more.
    private func settle() {
        for _ in 0..<2 {
            hud.refresh()
            hud.box.layoutSubtreeIfNeeded()
        }
    }

    /// A sentence about as wide as asked for in the bar's own font, and how wide it is.
    private func sentence(of width: CGFloat) -> (text: String, width: CGFloat) {
        func measured(_ text: String) -> CGFloat {
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: hud.sentenceLabel.font as Any]))
            return CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
        }
        var text = ""
        for unit in ["文", "i", "."] {
            while measured(text + unit) <= width { text += unit }
        }
        return (text, measured(text))
    }

    /// W497 to W499 and W527. The bar goes back to where it was, and the questions go with the owner of the next case.
    func answerButtonsOnTheBar() {
        let saved = hud.panel.frame, notches = hud.sentenceNotches
        let cursor = "\(bridgeDir)/inbox.offset", delivered = FileManager.default.contents(atPath: cursor)
        try? FileManager.default.removeItem(atPath: dialogPath)
        defer {
            hud.sentenceNotches = notches
            try? FileManager.default.removeItem(atPath: dialogPath)
            // Back as the case before left it, or gone
            if (try? delivered?.write(to: URL(fileURLWithPath: cursor))) == nil { try? FileManager.default.removeItem(atPath: cursor) }
            hud.setBarFrameSilently(saved)
            hud.layoutBarForHeight()
            settle()
        }
        let dialog = #"{"id":"answers-gap","text":"見えますか","line":"確認待ち：見えますか","ok":"見た"}"#
        /// Open or close a Dialog, which shows the Dialog button on the bar.
        func hand(_ shown: Bool) {
            if shown { try? dialog.write(toFile: dialogPath, atomically: true, encoding: .utf8) } else { try? FileManager.default.removeItem(atPath: dialogPath) }
            settle()
        }

        // Value: protects=issue 353: 質問の Answer を準備中, Answer が届きました and ⌄ stand 6 pt from the button on their right, as the
        //   bar's other buttons do from each other, and the words of the two have room on both sides;
        //   fails_when=the last of them touches the Dialog button or the Explainer's button, the Explainer switched off (issue 354) leaves two
        //   gaps or none, or the words touch the plate's ends;
        //   seam=the Bridge's file and the Dialog's file, the frames of the real bar; no_claim=the drawn pixels
        report.test("W497", "each Answer button and ⌄ stand 6 pt from the button on their right, and the words have 8 pt on both sides") { expect in
            // Arrange: a bar with room for the long words, and a sentence too long for it
            hud.setBarFrameSilently(NSRect(x: saved.minX, y: saved.minY, width: 1400, height: 35))
            hud.layoutBarForHeight()
            let long = String(repeating: "長い文", count: 80)
            for (index, shown) in [(preparing: 1, unread: 0), (preparing: 0, unread: 1), (preparing: 1, unread: 1), (preparing: 0, unread: 0)].enumerated() {
                for (withHand, withBook) in [(false, true), (true, true), (false, false), (true, false)] {
                    // Act
                    settings.set("explain.on", withBook ? 1 : 0)
                    publishAnswers(preparing: shown.preparing, unread: shown.unread, owner: "gap-\(index)-\(withHand)-\(withBook)")
                    hand(withHand)
                    hud.sentenceLabel.stringValue = long
                    hud.updateWholeLine()
                    hud.box.layoutSubtreeIfNeeded()
                    // Assert
                    let what = "\(shown.preparing) preparing, \(shown.unread) unread, the Dialog button \(withHand ? "on" : "off") the bar, the book \(withBook ? "on" : "off") it"
                    expect.equal([hud.answerPreparingButton.isHidden, hud.answerArrivedButton.isHidden, hud.wholeLineButton.isHidden, hud.dialogButton.isHidden],
                                 [shown.preparing == 0, shown.unread == 0, false, !withHand], "hidden buttons: \(what)")
                    let last = [hud.answerArrivedButton, hud.answerPreparingButton, hud.wholeLineButton].first { !$0.isHidden } ?? hud.wholeLineButton
                    expect.near(Double(hud.besideAnswers.frame.minX - last.convert(last.bounds, to: hud.box).maxX), 6, within: 0.01, "the gap: \(what)")
                    for button in [hud.answerPreparingButton, hud.answerArrivedButton] where !button.isHidden {
                        let room = Double(button.bounds.width - button.attributedTitle.size().width) / 2
                        expect.isTrue(room >= 8, found: "\(room) pt beside \(button.title)", expected: "8 pt or more on each side: \(what)")
                    }
                }
            }
            hand(false)
            settings.set("explain.on", 1)
        }

        // Value: protects=issue 353: a bar without Answer buttons gives its sentence all the room it had before the gap came, and
        //   ⌄ shows exactly for a sentence that does not fit without it;
        //   fails_when=the gap stays with nothing beside it, or ⌄ forgets that the gap goes with it: then a sentence a few
        //   points too long keeps ⌄ after a longer one and has none after a short one, or ⌄ comes and goes at each refresh, as it did
        //   with the Explainer switched off, where that gap stays;
        //   why_new=W285 hands the label a width, no case reads the bar's own; no_claim=the pointer over ⌄ (W211)
        report.test("W498", "with no Answer button the sentence has its whole width, and ⌄ stays or stays away whatever was shown before") { expect in
            for (withHand, withBook) in [(false, true), (true, true), (false, false)] {
                // Arrange
                settings.set("explain.on", withBook ? 1 : 0)
                publishAnswers(preparing: 0, unread: 0, owner: "whole-\(withHand)-\(withBook)")
                hud.sentenceNotches = { [] }
                hud.setBarFrameSilently(NSRect(x: saved.minX, y: saved.minY, width: 1000, height: 35))
                hud.layoutBarForHeight()
                hand(withHand)
                hud.sentenceLabel.mark = ""
                hud.sentenceLabel.hole = nil
                hud.sentenceLabel.stringValue = "短い文"
                hud.updateWholeLine()
                hud.box.layoutSubtreeIfNeeded()
                // Assert: 12 pt to the button beside it, and nothing else between them but the next button's own gap
                let whole = hud.sentenceLabel.frame.width
                expect.equal(hud.wholeLineButton.isHidden, true, "⌄ beside a short sentence")
                expect.near(Double(hud.besideAnswers.frame.minX - hud.sentenceLabel.frame.maxX), withHand || withBook ? 12 : 18, within: 0.01, "from the sentence to the next button, the Dialog button \(withHand), the book \(withBook)")
                // Act: sentences from 40 pt shorter to 12 pt longer than that room, each after a short one and after a long one
                for wanted in stride(from: CGFloat(-12), through: 40, by: 2) {
                    let words = sentence(of: whole - wanted), spare = whole - words.width
                    // Too near the edge to say which side the drawing rounds to
                    guard abs(spare) > 1 else { continue }
                    for before in ["短い文", String(repeating: "長い文", count: 80)] {
                        hud.sentenceLabel.stringValue = before
                        hud.updateWholeLine()
                        hud.box.layoutSubtreeIfNeeded()
                        hud.sentenceLabel.stringValue = words.text
                        var seen: [Bool] = []
                        for _ in 0..<6 {
                            hud.updateWholeLine()
                            hud.box.layoutSubtreeIfNeeded()
                            seen.append(hud.wholeLineButton.isHidden)
                        }
                        // Assert
                        expect.equal(seen, Array(repeating: spare >= 0, count: 6),
                                     "⌄ hidden at six refreshes, \(spare) pt to spare, after a \(before.count > 10 ? "long" : "short") sentence, the book \(withBook)")
                    }
                }
            }
            hand(false)
            settings.set("explain.on", 1)
        }

        // Value: protects=issue 353: on this Mac's Default Layout two waiting questions, two unread Answers and ⌄ together stay
        //   out from under the notch, with 準備中 and Answer where the long words would not;
        //   fails_when=the longer buttons reach under the camera housing, the words change with ⌄, or the short words show
        //   where the long ones have room;
        //   seam=the notch is handed to the HUD, since a display here has none, at this Mac's place on a bar of 1728 pt; the
        //   microphone and the slot's width are set by hand, since their settings listen and take a system-wide shortcut;
        //   no_claim=the rest of the bar beside a real notch (U237, U238)
        report.test("W499", "in Default Layout beside the notch, two waiting questions, two unread Answers and ⌄ stay clear of it") { expect in
            // Arrange: the notch from 771.5 to 956.5 of the bar
            let bar = NSRect(x: saved.minX, y: saved.minY, width: 1728, height: 32)
            hud.sentenceNotches = { [NSRect(x: bar.minX + 771.5, y: bar.minY, width: 185, height: 32)] }
            hud.setBarFrameSilently(bar)
            hud.layoutBarForHeight()
            let slot = hud.slotWidth?.constant ?? 0
            defer {
                hud.voiceButton.isHidden = true
                hud.voiceButtonWidth?.constant = 0
                hud.voiceButtonGap?.constant = 0
                hud.slotWidth?.constant = slot
            }
            // The last case has every button the bar can have, and the slot as wide as Claude preparing with the shortcut of
            // 停止 makes it on this Mac: 241 + 8 + 88
            for (withHand, withAll) in [(false, false), (true, false), (true, true)] {
                publishAnswers(preparing: 2, unread: 2, owner: "notch-\(withHand)-\(withAll)")
                hand(withHand)
                if withAll {
                    hud.voiceButton.isHidden = false
                    hud.voiceButtonWidth?.constant = 38
                    hud.voiceButtonGap?.constant = -6
                    hud.slotWidth?.constant = 337
                    hud.box.layoutSubtreeIfNeeded()
                }
                // Act: the words with ⌄ and without it
                var words: [[String]] = [], under: [String] = []
                for text in ["短い文", String(repeating: "長い文", count: 200)] {
                    hud.sentenceLabel.stringValue = text
                    hud.updateWholeLine()
                    hud.updateAnswerButtons()
                    hud.box.layoutSubtreeIfNeeded()
                    words.append([hud.answerPreparingButton.title, hud.answerArrivedButton.title])
                    for button in hud.answerButtons.arrangedSubviews where !button.isHidden {
                        let place = hud.screenRect(of: button)
                        if ActingRule.underAnyNotch(rect: place, notches: hud.sentenceNotches()) { under.append("\((button as? NSButton)?.title ?? "") at \(place)") }
                    }
                }
                // Assert
                expect.equal(hud.wholeLineButton.isHidden, false, "⌄ beside the long sentence")
                // With every button ⌄ has its place left of the notch (issue 358)
                expect.equal(under, [], "the Answer buttons and ⌄ under the notch, the Dialog button \(withHand), every button \(withAll)")
                expect.equal(words[0], words[1], "the words without ⌄ and with it")
                for button in [hud.answerPreparingButton, hud.answerArrivedButton] {
                    let room = Double(button.bounds.width - button.attributedTitle.size().width) / 2
                    expect.isTrue(room >= 8, found: "\(room) pt beside \(button.title)", expected: "the whole words, with 8 pt on each side")
                }
                expect.equal(words[1], ["準備中 2", "Answer 2"], "the short words of both, every button \(withAll)")
            }
            hand(false)
            // One of them alone has room for its long words
            for (preparing, unread, wanted) in [(2, 0, "質問の Answer を準備中 2"), (0, 2, "Answer が届きました 2")] {
                publishAnswers(preparing: preparing, unread: unread, owner: "notch-alone-\(unread)")
                let button = preparing > 0 ? hud.answerPreparingButton : hud.answerArrivedButton
                expect.equal(button.title, wanted, "the words of one alone")
            }
        }

        // Value: protects=issue 358: on a bar narrower than Default Layout's no Answer button and not ⌄ is drawn under the notch: what
        //   would be goes to its other side, and the sentence ends before it;
        //   fails_when=準備中 or ⌄ lies under the camera housing with the Dialog button on a bar of 1592.75 pt, as the owner's bar
        //   is; a button that is clear of the notch moves; or ⌄ counts the room under the notch as the sentence's and then comes
        //   and goes at each refresh;
        //   seam=the notch is handed to the HUD, at this Mac's place beside the owner's bar and two narrower ones;
        //   no_claim=every width and place of the bar (U704), and a real notch
        report.test("W527", "on a narrower bar the Answer buttons and ⌄ that would lie under the notch stand on its other side, and ⌄ does not flicker") { expect in
            /// Put the microphone on the bar, whose setting would listen, or take it away.
            func microphone(_ shown: Bool) {
                hud.voiceButton.isHidden = !shown
                hud.voiceButtonWidth?.constant = shown ? 38 : 0
                hud.voiceButtonGap?.constant = shown ? -6 : 0
                hud.layoutBarForHeight()
            }
            defer {
                microphone(false)
                hand(false)
            }
            for (width, notchAt) in [(1592.75, 766.5), (1200, 420), (1000, 300)] {
                let bar = NSRect(x: saved.minX, y: saved.minY, width: width, height: 33)
                let notch = NSRect(x: bar.minX + notchAt, y: bar.minY + 1, width: 185, height: 32)
                hud.sentenceNotches = { [notch] }
                hud.setBarFrameSilently(bar)
                hud.layoutBarForHeight()
                for (preparing, unread) in [(0, 0), (1, 0), (0, 1), (1, 1), (2, 2)] {
                    for (withHand, withVoice) in [(false, false), (true, false), (true, true)] {
                        // Act
                        publishAnswers(preparing: preparing, unread: unread, owner: "narrow-\(width)-\(preparing)-\(unread)-\(withHand)-\(withVoice)")
                        hand(withHand)
                        microphone(withVoice)
                        // As the next refresh does: the words follow the room that is left
                        hud.updateAnswerButtons()
                        let what = "a bar of \(width) pt, \(preparing) preparing, \(unread) unread, the Dialog button \(withHand), the microphone \(withVoice)"
                        // Sentences around the length that needs ⌄, and a long one
                        let room = hud.sentenceLabel.frame.width
                        for words in stride(from: room - 260, through: room + 40, by: 20).map({ sentence(of: max($0, 20)).text }) + [String(repeating: "長い文", count: 200)] {
                            hud.sentenceLabel.stringValue = words
                            var seen: [Bool] = []
                            for _ in 0..<6 {
                                // The three of a refresh, in its order
                                hud.updateAnswerButtons()
                                hud.updateSentenceHole()
                                hud.updateWholeLine()
                                hud.box.layoutSubtreeIfNeeded()
                                seen.append(hud.wholeLineButton.isHidden)
                            }
                            // Assert
                            expect.equal(Set(seen.dropFirst()).count, 1, "⌄ stays or stays away: hidden \(seen), \(what), \(words.count) letters")
                            if hud.wholeLineButton.isHidden { expect.equal(hud.sentenceLabel.sentenceWasCut, false, "a sentence without ⌄ is whole: \(what), \(words.count) letters") }
                            let shown = hud.answerButtons.arrangedSubviews.filter { !$0.isHidden }
                            for button in shown {
                                let place = hud.screenRect(of: button)
                                expect.isTrue(!ActingRule.underAnyNotch(rect: place, notches: [notch]), found: "\(place) beside the notch from \(notch.minX) to \(notch.maxX)",
                                              expected: "clear of it by 10 pt: \((button as? NSButton)?.title ?? ""), \(what)")
                            }
                            // From the right one to the left one: 6 pt beside each other, or 10 pt left of the notch
                            var next = hud.screenRect(of: hud.besideAnswers).minX
                            for button in shown.reversed() {
                                let place = hud.screenRect(of: button)
                                expect.isTrue(abs(next - place.maxX - 6) < 0.01 || ((0..<1).contains(notch.minX - 10 - place.maxX) && next > notch.maxX),
                                              found: "it ends at \(place.maxX), the next one begins at \(next)", expected: "6 pt before it, or 10 pt and less than 11 before the notch at \(notch.minX): \(what)")
                                next = place.minX
                            }
                            if let first = shown.first {
                                expect.near(Double(hud.screenRect(of: first).minX - hud.screenRect(of: hud.sentenceLabel).maxX), 12, within: 0.01, "from the sentence to the first of them: \(what)")
                            }
                        }
                    }
                }
            }
        }
    }
}
