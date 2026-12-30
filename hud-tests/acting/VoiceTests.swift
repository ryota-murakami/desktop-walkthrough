// Listening (W400 to W409, W473 to W476, W481, W482, W487 and W489, issue 323): the real HUD with sound made by hand in place of the microphone, and an ear that
// writes down what the case tells it. A real voice, a real microphone and Apple's transcriber are not in it.
import AppKit
import AVFoundation
@testable import StatusHUD

/// Sound made by hand: a square wave of a level for a time.
final class HandSound: SoundSource {
    var onBroken: (() -> Void)?
    private(set) var isOpen = false
    private(set) var opens = 0
    /// How many times more the device cannot be opened.
    var refusals = 0
    private var onSound: (([Int16]) -> Void)?

    struct Refused: LocalizedError { var errorDescription: String? { "デバイスがありません" } }

    func open(_ onSound: @escaping ([Int16]) -> Void) throws {
        opens += 1
        if refusals > 0 { refusals -= 1; throw Refused() }
        self.onSound = onSound
        isOpen = true
    }

    func close() { isOpen = false; onSound = nil }

    /// @param level - In dBFS.
    func play(ms: Int, level: Double) {
        let height = Int16(32_767 * pow(10, level / 20))
        // In pieces that fit neither 20 ms nor each other, as a device gives them
        var left = VoiceRule.samples(ms: ms), size = 317
        while left > 0 {
            let count = min(left, size)
            onSound?((0..<count).map { $0 % 2 == 0 ? height : -height })
            left -= count
            size = size == 317 ? 512 : 317
        }
    }

    /// A quiet second, a word of 0.6 s, and the 300 ms after which it is over.
    func say(after quiet: Int = 1000) {
        play(ms: quiet, level: -62)
        play(ms: 600, level: -25)
        play(ms: 300, level: -62)
    }
}

/// Writes down what it is told, or hangs.
final class HandEar: VoiceEar {
    let words: String?
    let hangs: Bool
    /// Making it never ends.
    var isNeverMade = false
    /// Its words do not come before this is false again.
    var isSlow = false
    private(set) var heard = 0
    private(set) var isDropped = false
    init(_ words: String?, hangs: Bool = false) { self.words = words; self.hangs = hangs }
    func hear(_ sound: [Int16]) { heard += sound.count }
    /// On the main actor, as its making is: the threads of Swift's concurrency can all be busy for longer than the 0.3 s that
    /// {@link ActingCheck.listen} gives an ear, and its words were lost then (issue 364).
    @MainActor func finish() async -> String? {
        if hangs { await withCheckedContinuation { (_: CheckedContinuation<Void, Never>) in } }
        while isSlow { try? await Task.sleep(for: .milliseconds(10)) }
        return words
    }
    func drop() { isDropped = true }
}

extension ActingCheck {
    /// Give the HUD a microphone and ears made by hand.
    ///
    /// @param ears - One for each utterance, in order; after the last none can be made.
    /// @param asks - The words go on to the Bridge's file, as in the HUD (SpokenQuestionTests.swift).
    func listen(_ sound: HandSound, _ ears: [HandEar], mode: VoiceMode = .always, asks: Bool = false) -> () -> [VoiceTurn.Step] {
        var next = 0
        let listening = Listening(voice: Voice(source: sound, makeEar: { @MainActor in
            guard next < ears.count else { throw HandSound.Refused() }
            let ear = ears[next]
            next += 1
            if ear.isNeverMade { await withCheckedContinuation { (_: CheckedContinuation<Void, Never>) in } }
            return ear
        }))
        listening.register = { _, _ in }
        listening.permission = { .authorized }
        listening.isRecordingElsewhere = { false }
        listening.knowsOtherRecordings = { true }
        listening.prepareModel = { _ in }
        listening.voice.answerLimit = 0.3
        listening.voice.makeLimit = 0.3
        listening.voice.retryPause = 0.05
        var steps: [VoiceTurn.Step] = []
        hud.listening = listening
        hud.startListening()
        listening.voice.onStep = { [hud] step in
            steps.append(step)
            if asks { hud.followVoice(step) }
        }
        settings.set(VoiceRule.setting, Double(mode.rawValue))
        return { steps }
    }

    func stopListening() {
        hud.dropSpoken()
        settings.set(VoiceRule.setting, 0)
        hud.updateListening()
        hud.listening = Listening()
        hud.startListening()
    }

    func phaseVoice() {
        // Value: protects=issue 323: words are asked as a draft when they are written down and let go a second after the end of
        //   speech, and the microphone on the bar fills while the user speaks; fails_when=the ear misses the 300 ms before the
        //   word, the draft is let go early, or the bar shows nothing of the voice;
        //   seam=sound and words by hand; no_claim=Apple's transcriber (tried with sound files on this Mac)
        report.test("W400", "a spoken sentence is asked at once and let go a second later, and the microphone fills with the voice") { expect in
            // Arrange
            let sound = HandSound(), ear = HandEar("これどこで変えるの ？")
            let steps = listen(sound, [ear])
            defer { stopListening() }
            expect.equal(reach { sound.isOpen }, true, "the microphone opens")
            spin(0.05)
            // Act
            sound.play(ms: 1000, level: -62)
            let quiet = hud.listening.step, still = hud.voiceButton.image?.tiffRepresentation
            sound.play(ms: 600, level: -25)
            let loud = hud.listening.step, filled = hud.voiceButton.image?.tiffRepresentation
            sound.play(ms: 300, level: -62)
            // Assert
            expect.equal(reach { steps() == [.ask(id: 1, text: "これどこで変えるの？")] }, true, "asked as a draft (\(steps()))")
            expect.equal(ear.heard, VoiceRule.samples(ms: 1200), "300 ms before, 600 ms of the word and 300 ms after")
            expect.equal([quiet == nil, (loud ?? 0) >= 3, hud.listening.step == nil], [true, true, true], "the level before, during and after (\(loud ?? 0) of 6)")
            expect.equal([filled == still, hud.voiceButton.image?.tiffRepresentation == still], [false, true], "the microphone's picture changes with the voice, and back")
            sound.play(ms: 680, level: -62)
            expect.equal(steps().count, 1, "not let go 20 ms before the second")
            sound.play(ms: 40, level: -62)
            expect.equal(steps().last, .commit(id: 1), "let go after it")
        }

        // Value: protects=issue 323: off never opens the microphone, and a mute closes it at once; fails_when=`オフ` opens a
        //   device, the mute leaves the engine running (macOS's orange dot stays), or the shortcut is taken from other apps
        //   while the setting is off; seam=the source counts its openings; no_claim=the orange dot
        report.test("W401", "off opens no microphone and shows no button, and a press on the button mutes and listens again") { expect in
            let sound = HandSound()
            _ = listen(sound, [HandEar(nil), HandEar(nil), HandEar(nil)], mode: .off)
            defer { stopListening() }
            hud.updateListening()
            expect.equal([sound.opens, hud.voiceButton.isHidden ? 1 : 0, hud.listening.holds(hud.listening.muteHotKey) ? 1 : 0], [0, 1, 0], "off: openings, button hidden, shortcut taken")
            settings.set(VoiceRule.setting, Double(VoiceMode.always.rawValue))
            expect.equal(reach { sound.isOpen }, true, "always: it listens")
            expect.equal([hud.voiceButton.isHidden, hud.listening.holds(hud.listening.muteHotKey)], [false, true], "with its button and its shortcut")
            hud.voiceButton.performClick(nil)
            expect.equal([sound.isOpen, hud.listening.state == .mutedByUser], [false, true], "a press mutes")
            hud.voiceButton.performClick(nil)
            expect.equal(reach { sound.isOpen }, true, "another listens again")
        }

        // Value: protects=issue 323: during a call or a dictation of another app the HUD hears nothing, and listens again a
        //   second after it; fails_when=a dictation into the Mirror's Input box is asked twice; seam=the other recording is a
        //   value; no_claim=what CoreAudio says of a real call
        report.test("W402", "while another app records the microphone is closed, and it opens again a second after") { expect in
            let sound = HandSound()
            _ = listen(sound, [HandEar(nil), HandEar(nil), HandEar(nil)])
            defer { stopListening() }
            expect.equal(reach { sound.isOpen }, true, "it listens")
            hud.listening.isRecordingElsewhere = { true }
            hud.updateListening()
            expect.equal([sound.isOpen, hud.listening.state == .mutedByRecording], [false, true], "another app records")
            hud.listening.isRecordingElsewhere = { false }
            clock.now += 0.9
            hud.updateListening()
            expect.equal(sound.isOpen, false, "0.9 s after it")
            clock.now += 0.2
            hud.updateListening()
            expect.equal(sound.isOpen, true, "1.1 s after it")
        }

        // Value: protects=the first words of a call or of a dictation are not asked; fails_when=the microphone closes for the other app, and
        //   the closing lets grey words go without their second of quiet; seam=the other recording as a value
        report.test("W487", "what was said right before another app records, or before nobody knows whether one does, is taken back") { expect in
            for (what, begins) in [("another app records", { self.hud.listening.isRecordingElsewhere = { true } }), ("macOS does not say", { self.hud.listening.knowsOtherRecordings = { false } })] {
                let sound = HandSound()
                let steps = listen(sound, [HandEar("もしもし。"), HandEar("もしもし。"), HandEar(nil), HandEar(nil)])
                expect.equal(reach { sound.isOpen }, true, "\(what): it listens before")
                spin(0.05)
                sound.say()
                expect.equal(reach { !steps().isEmpty }, true, "\(what): a sentence is asked as a draft")
                begins()
                hud.updateListening()
                expect.equal(steps(), [.ask(id: 1, text: "もしもし。"), .cancel(id: 1)], "\(what): taken back")
                expect.equal(sound.isOpen, false, "\(what): closed")
                stopListening()
                clock.now += 2
            }
        }

        // Value: protects=issue 323: with the keys held a question is asked during a call too; fails_when=letting the keys go counts as the
        //   other recording beginning, and the question that was just spoken is taken back; seam=the other recording as a value
        report.test("W489", "what is said with the keys held while another app records is asked as they are let go") { expect in
            let sound = HandSound()
            let steps = listen(sound, [HandEar("これは何。"), HandEar("これは何。"), HandEar(nil), HandEar(nil)])
            defer { stopListening(); clock.now += 2 }
            hud.listening.isRecordingElsewhere = { true }
            hud.updateListening()
            expect.equal([sound.isOpen, hud.listening.state == .mutedByRecording], [false, true], "another app records")
            hud.holdToSpeak(true)
            expect.equal(reach { sound.isOpen }, true, "the keys open it all the same")
            spin(0.05)
            sound.play(ms: 400, level: -62)
            sound.play(ms: 600, level: -25)
            // Act
            hud.holdToSpeak(false)
            // Assert
            expect.equal(reach { steps().count == 2 }, true, "asked (\(steps()))")
            expect.equal(steps(), [.ask(id: 1, text: "これは何。"), .commit(id: 1)], "and let go")
            expect.equal(sound.isOpen, false, "closed again")
        }

        // Value: protects=issue 323: a transcriber that never answers loses no words: a new one hears the kept sound again;
        //   fails_when=the question is gone, or all later ones wait for it; seam=an ear that hangs; no_claim=why it hangs
        report.test("W403", "when the transcriber hangs a second one hears the same words") { expect in
            let sound = HandSound(), first = HandEar("x", hangs: true), spare = HandEar("これは何。")
            let steps = listen(sound, [first, spare])
            defer { stopListening() }
            expect.equal(reach { sound.isOpen }, true, "it listens")
            spin(0.05)
            sound.say()
            expect.equal(reach { steps() == [.ask(id: 1, text: "これは何。")] }, true, "the words come (\(steps()))")
            expect.equal([spare.heard, first.heard], [VoiceRule.samples(ms: 1200), VoiceRule.samples(ms: 1200)], "both heard the whole word")
            expect.equal(first.isDropped, true, "the first is let go")
        }

        // Value: protects=issue 323: a device that changes is opened anew, and one that cannot be opened three times is said;
        //   fails_when=the HUD goes deaf without a word after headphones are unplugged; seam=a source that breaks or refuses;
        //   no_claim=a real device
        report.test("W404", "a microphone that breaks is opened again, and one that stays away is crossed out with the reason") { expect in
            let sound = HandSound()
            _ = listen(sound, [HandEar(nil), HandEar(nil), HandEar(nil), HandEar(nil)])
            defer { stopListening() }
            expect.equal(reach { sound.isOpen }, true, "it listens")
            sound.refusals = 2
            sound.onBroken?()
            expect.equal(reach { sound.isOpen }, true, "open again after two refusals")
            expect.equal(sound.opens, 4, "with the third try")
            sound.refusals = 3
            sound.onBroken?()
            expect.equal(reach { hud.listening.model == .missing("デバイスがありません") }, true, "three refusals")
            expect.equal([hud.voiceButton.shownSymbol, hud.voiceButton.toolTip?.contains("デバイスがありません") == true ? "says why" : "silent"], ["microphone.slash", "says why"], "the button")
            hud.voiceButton.performClick(nil)
            expect.equal(reach { sound.isOpen }, true, "a press tries again")
        }

        // Value: protects=issue 323: without the permission nothing is opened and the button says so, and macOS's question
        //   comes once, when the microphone is to open for the first time; fails_when=the engine is opened on a refused
        //   microphone, which gives silence for ever, or the question comes at every refresh; seam=the permission as a value;
        //   no_claim=whether macOS asks for a HUD that dw starts
        report.test("W405", "without the permission the microphone is crossed out in orange, and macOS asks once") { expect in
            let sound = HandSound()
            _ = listen(sound, [HandEar(nil), HandEar(nil)], mode: .off)
            defer { stopListening() }
            hud.listening.permission = { .denied }
            settings.set(VoiceRule.setting, Double(VoiceMode.always.rawValue))
            hud.updateListening()
            expect.equal([sound.opens, hud.voiceButton.shownSymbol == "microphone.slash" ? 1 : 0, hud.voiceButton.contentTintColor == .systemOrange ? 1 : 0], [0, 1, 1], "refused: openings, crossed out, orange")
            var asked = 0
            var answer: (() -> Void)?
            hud.listening.permission = { .notDetermined }
            hud.listening.askPermission = { done in asked += 1; answer = done }
            for _ in 0..<3 { hud.updateListening() }
            expect.equal([asked, sound.opens], [1, 0], "not decided: asked once, nothing opened")
            hud.listening.permission = { .authorized }
            answer?()
            expect.equal(reach { sound.isOpen }, true, "allowed: it opens")
        }

        // Value: protects=issue 323: the end of the bar stays as it is, and the other buttons go back to their places when the
        //   microphone goes; fails_when=the hidden button leaves a gap, or 停止 moves; seam=frames of the real bar;
        //   no_claim=how it looks (film)
        report.test("W406", "the microphone stands left of the Mirror's button and leaves no gap when the setting is off") { expect in
            let sound = HandSound()
            hud.panel.contentView?.layoutSubtreeIfNeeded()
            let places = { () -> [CGFloat] in
                self.hud.panel.contentView?.layoutSubtreeIfNeeded()
                return [self.hud.explainerButton.frame.minX, self.hud.mirrorButton.frame.minX, self.hud.stopButton.frame.minX]
            }
            let before = places()
            _ = listen(sound, [HandEar(nil)])
            hud.updateListening()
            let during = places()
            expect.equal(hud.voiceButton.frame.maxX + 6, during[1], "6 pt before the Mirror's button")
            expect.equal([before[0] - during[0], during[1] - before[1], during[2] - before[2]], [44, 0, 0], "the book makes room; the Mirror's button and 停止 stay")
            stopListening()
            expect.equal(places(), before, "off again: as before")
        }

        // Value: protects=issue 323: the HUD does not take its own sounds for a question; fails_when=the sound of a new Note
        //   opens an utterance; seam=the HUD's word for "a sound plays"; no_claim=how loud a real speaker is in the microphone
        report.test("W407", "a sound the HUD plays itself is no speech") { expect in
            let sound = HandSound()
            let steps = listen(sound, [HandEar("ん。")])
            defer { stopListening() }
            expect.equal(reach { sound.isOpen }, true, "it listens")
            hud.listening.voice.isPlaying = { true }
            sound.say()
            sound.play(ms: 1200, level: -62)
            spin(0.1)
            expect.equal(steps(), [], "nothing is asked")
            expect.equal(hud.listening.step, nil, "and the button shows no voice")
        }

        // Value: protects=issue 323: a sentence spoken while the keys are held is asked as they are let go, with its last word;
        //   fails_when=letting go drops the word in the air, or the question waits for a second of quiet that a closed
        //   microphone never hears; seam=the hold as a value; no_claim=the keys (ModifierChord)
        report.test("W409", "a sentence is asked whole when the keys are let go with its last word") { expect in
            let sound = HandSound(), ear = HandEar("これは何。")
            let steps = listen(sound, [ear], mode: .whileHeld)
            defer { stopListening() }
            hud.updateListening()
            spin(0.05)
            expect.equal(sound.isOpen, false, "not held: closed")
            hud.listening.isHeld = true
            hud.updateListening()
            expect.equal(reach { sound.isOpen }, true, "held: open")
            spin(0.05)
            sound.play(ms: 400, level: -62)
            sound.play(ms: 700, level: -25)
            hud.listening.isHeld = false
            hud.updateListening()
            expect.equal(sound.isOpen, false, "let go: closed at once")
            expect.equal(reach { steps() == [.ask(id: 1, text: "これは何。"), .commit(id: 1)] }, true, "asked and let go (\(steps()))")
            expect.equal(ear.heard, VoiceRule.samples(ms: 1000), "300 ms before and all of the 700 ms")
        }

        // Value: protects=issue 323: `説明が出ている間` listens while a page is up and not else, and Stop ends a hold;
        //   fails_when=the microphone is open while the user works alone; seam=the Explainer's own panel; no_claim=the keys
        report.test("W408", "the microphone follows what is on the screen, and Stop ends a hold") { expect in
            let sound = HandSound()
            _ = listen(sound, (0..<6).map { _ in HandEar(nil) }, mode: .whileExplaining)
            defer { stopListening() }
            hud.dialog.panel.orderOut(nil)
            hud.notePanel.panel.orderOut(nil)
            let wasUp = hud.explainer.panel.isVisible
            hud.explainer.panel.orderOut(nil)
            hud.updateListening()
            spin(0.05)
            hud.explainer.panel.orderOut(nil)
            hud.updateListening()
            expect.equal([sound.isOpen, hud.listening.state == .resting], [false, true], "nothing is explained")
            hud.listening.isHeld = true
            hud.updateListening()
            expect.equal(reach { sound.isOpen }, true, "the keys are held")
            hud.listening.isHeld = false
            hud.updateListening()
            expect.equal(sound.isOpen, false, "and let go")
            hud.listening.isHeld = true
            hud.updateListening()
            try? "on".write(toFile: stopSwitchPath, atomically: true, encoding: .utf8)
            hud.updateListening()
            expect.equal(sound.isOpen, false, "Stop ends the hold")
            try? FileManager.default.removeItem(atPath: stopSwitchPath)
            hud.listening.isHeld = false
            hud.explainer.panel.orderFrontRegardless()
            hud.updateListening()
            expect.equal(reach { sound.isOpen }, true, "a page is up")
            hud.explainer.panel.orderOut(nil)
            hud.updateListening()
            expect.equal(sound.isOpen, false, "the page is gone")
            // Words without a place explain as well
            hud.annotations.answer(id: "words", text: "ここには場所がありません", isWhole: true)
            expect.equal(reach { self.hud.updateListening(); return sound.isOpen }, true, "words of an Annotation without a target are out")
            hud.annotations.clear(also: true)
            if wasUp { hud.explainer.panel.orderFrontRegardless() }
        }

        // Value: protects=nothing is heard or sent whose answer the user could not see; fails_when=`いつも` goes on listening after the
        //   HUD was hidden, the grey words are asked all the same, or held keys listen behind a hidden HUD; seam=sound by hand
        report.test("W473", "a hidden HUD does not listen, takes grey words back, and comes back for the held keys") { expect in
            let sound = HandSound()
            let steps = listen(sound, [HandEar("これは何。"), HandEar(nil), HandEar(nil), HandEar(nil)])
            defer { if hudHidden { hud.toggleHidden() }; stopListening() }
            expect.equal(reach { sound.isOpen }, true, "it listens")
            spin(0.05)
            sound.say()
            expect.equal(reach { !steps().isEmpty }, true, "a sentence is asked as a draft")
            // Act
            hud.toggleHidden()
            hud.updateListening()
            let hidden = (sound.isOpen, hud.listening.state, hud.listening.letGo.count)
            hud.holdToSpeak(true)
            let held = (reach { sound.isOpen }, hudHidden)
            hud.toggleHidden()
            hud.updateListening()
            let hiddenInHold = sound.isOpen
            hud.holdToSpeak(false)
            // Assert
            expect.equal([hidden.0, hidden.1 == .resting, hidden.2 == 0], [false, true, true], "closed, and no question on its way")
            expect.equal([held.0, held.1], [true, false], "the keys bring the HUD back and listen")
            expect.equal(hiddenInHold, false, "hidden while they are held: closed")
        }

        // Value: protects=no question goes out that the user cannot see an answer to; fails_when=Stop and the hidden HUD count as one
        //   state, so that hiding the HUD during Stop takes nothing back and the closing microphone lets the words go
        //   seam=sound by hand, Stop's file
        report.test("W482", "hiding the HUD during Stop takes the grey words back") { expect in
            let sound = HandSound()
            let steps = listen(sound, [HandEar("これは何。"), HandEar(nil), HandEar(nil)])
            defer { if hudHidden { hud.toggleHidden() }; Session.stop(false); stopListening(); hud.refresh() }
            Session.stop(true)
            hud.refresh()
            expect.equal(reach { sound.isOpen }, true, "it listens during Stop")
            spin(0.05)
            sound.say()
            expect.equal(reach { steps() == [.ask(id: 1, text: "これは何。")] }, true, "a sentence is asked as a draft (\(steps()))")
            // Act
            hud.toggleHidden()
            hud.updateListening()
            // Assert
            expect.equal(steps(), [.ask(id: 1, text: "これは何。"), .cancel(id: 1)], "taken back, and not let go")
            expect.equal(sound.isOpen, false, "closed")
        }

        // Value: protects=nothing is asked after the user switched the setting off; fails_when=the end of the hold that the setting
        //   brings about counts as letting the keys go, or a sentence that is written down meanwhile is asked; seam=the setting as
        //   the Dialog writes it
        report.test("W474", "switching the setting off asks nothing, in the middle of a hold or while the words are written down") { expect in
            let sound = HandSound()
            let steps = listen(sound, [HandEar("消して。"), HandEar("これも消して。"), HandEar(nil)], mode: .whileHeld)
            defer { stopListening() }
            hud.listening.isHeld = true
            hud.updateListening()
            expect.equal(reach { sound.isOpen }, true, "held: open")
            spin(0.05)
            sound.play(ms: 400, level: -62)
            sound.play(ms: 700, level: -25)
            settings.set(VoiceRule.setting, 0)
            hud.updateListening()
            spin(0.5)
            expect.equal(sound.isOpen, false, "closed")
            expect.equal(steps(), [], "what was asked of half a sentence")
            // Act: a whole one, whose words are on their way
            settings.set(VoiceRule.setting, Double(VoiceMode.always.rawValue))
            hud.updateListening()
            expect.equal(reach { sound.isOpen }, true, "open again")
            spin(0.05)
            sound.say()
            settings.set(VoiceRule.setting, 0)
            hud.updateListening()
            spin(0.5)
            expect.equal(steps(), [], "what was asked of a whole one")
        }

        // Value: protects=a call that goes on as the setting is switched on is not heard, not for a moment; fails_when=the microphone
        //   opens before anybody has looked for another recording; seam=the first look as a value; no_claim=CoreAudio's list
        report.test("W475", "the microphone waits for the first look at other recordings, and not when the keys are held") { expect in
            let sound = HandSound()
            var hasLooked = false
            _ = listen(sound, [HandEar(nil), HandEar(nil), HandEar(nil)], mode: .off)
            defer { stopListening() }
            hud.listening.knowsOtherRecordings = { hasLooked }
            settings.set(VoiceRule.setting, Double(VoiceMode.always.rawValue))
            hud.updateListening()
            spin(0.05)
            hud.updateListening()
            let before = sound.isOpen
            hud.holdToSpeak(true)
            let held = reach { sound.isOpen }
            hud.holdToSpeak(false)
            let after = sound.isOpen
            hasLooked = true
            hud.updateListening()
            expect.equal([before, held, after, sound.isOpen], [false, true, false, true], "before the look, while the keys are held, after them, after the look")
        }

        // Value: protects=the microphone stays closed while nobody knows whether a call goes on; fails_when=an error of CoreAudio reads as
        //   "no other app records", and the first look lets the microphone open in the middle of a call; seam=the look's answer
        //   no_claim=when CoreAudio fails
        report.test("W481", "a look at other recordings that macOS does not answer counts as none") { expect in
            let watch = RecordingWatch(), lock = NSLock()
            var answer: Bool?, looks = 0
            watch.look = { lock.withLock { looks += 1; return answer } }
            defer { watch.run(false) }
            // Act
            watch.run(true)
            expect.equal(reach { lock.withLock { looks } > 0 }, true, "it looks")
            spin(0.1)
            let unanswered = watch.hasLooked
            lock.withLock { answer = true }
            let answered = reach { watch.hasLooked }
            let said = watch.isRecording
            lock.withLock { answer = nil }
            let forgotten = reach { !watch.hasLooked }
            // Assert
            expect.equal([unanswered, answered, said, forgotten], [false, true, true, true], "known after a look without an answer, after one with it, what that said, and unknown again")
        }

        // Value: protects=one transcriber that cannot be made does not make the HUD deaf; fails_when=an utterance without a text is
        //   waited for for good, and every later question with it; seam=ears that are never made; no_claim=why making one hangs
        report.test("W476", "when no transcriber can be made for a sentence the next one is asked all the same") { expect in
            let sound = HandSound(), first = HandEar(nil), second = HandEar(nil)
            (first.isNeverMade, second.isNeverMade) = (true, true)
            let steps = listen(sound, [first, second, HandEar("これは何。"), HandEar("これは何。")])
            defer { stopListening() }
            expect.equal(reach { sound.isOpen }, true, "it listens")
            spin(0.05)
            sound.say()
            spin(0.6)
            sound.say()
            expect.equal(reach { steps() == [.ask(id: 1, text: "これは何。")] }, true, "the second sentence (\(steps()))")
        }
    }
}
