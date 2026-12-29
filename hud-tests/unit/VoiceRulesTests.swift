// Tests of a spoken Side question's rules (issue 323): where speech begins and ends, when its words are asked and let go,
// when the microphone is open, and a hold of the keys.
import Foundation

/// Levels written by hand, in pieces of 20 ms.
private func sound(_ parts: (ms: Int, level: Double)...) -> [Double] { parts.flatMap { Array(repeating: $0.level, count: $0.ms / 20) } }

/// What the gate makes of a sound, with times in ms.
private func heard(_ levels: [Double]) -> [String] {
    var gate = VoiceGate()
    let ms = { (sample: Int) in sample * 1000 / VoiceRule.sampleRate }
    return levels.compactMap { level in
        switch gate.hear(level) {
        case .began(let first, let from): return "begins \(ms(first)) from \(ms(from))"
        case .ended(let last, let through): return "ends \(ms(last)) heard to \(ms(through))"
        case nil: return nil
        }
    }
}

func voiceRuleTests(_ report: TestReport) {
    gateTests(report)
    turnTests(report)
    stateTests(report)
}

private func gateTests(_ report: TestReport) {
    // Value: protects=issue 323: a word in a quiet room is found with the 300 ms before it and ends 300 ms after its last
    //   loud piece, which is what gives the text after 0.4 s; fails_when=the word loses its first sound, or its end waits
    //   for the framework; seam=levels written by hand; no_claim=a real voice, room and microphone
    report.test("U650", "a word in a quiet room is heard from 300 ms before it, and is over 300 ms after its last sound") { expect in
        expect.equal(heard(sound((2000, -62), (600, -28), (1000, -62))), ["begins 2000 from 1700", "ends 2600 heard to 2900"], "a word of 0.6 s after 2 s")
        expect.equal(heard(sound((100, -62), (600, -28), (1000, -62))), ["begins 100 from 0", "ends 700 heard to 1000"], "a word right after the start")
    }

    // Value: protects=issue 323: the background follows the room, so a fan is no speech and a word over it is;
    //   fails_when=a fixed level hears the fan as one long sentence, or misses the word over it; seam=levels by hand;
    //   no_claim=a real fan, whose level wanders
    report.test("U651", "a fan that runs is silence, and a word over it is heard") { expect in
        expect.equal(heard(sound((8000, -42))), [], "a fan at -42 dB from the start, under the 12 dB above -50")
        expect.equal(heard(sound((6000, -42), (600, -22), (1000, -42))), ["begins 6000 from 5700", "ends 6600 heard to 6900"], "a word over the fan")
    }

    // Value: protects=issue 323: a fan that is switched on is heard as speech at first, and is the background 2 s later, so a
    //   word over it is heard; fails_when=the gate stays open until its 20 s and opens again at once, for as long as the fan
    //   runs; seam=levels by hand; no_claim=what the transcriber makes of it (no words)
    report.test("U652", "a fan that is switched on is taken for silence after 2 s, and a word over it is heard") { expect in
        expect.equal(heard(sound((3000, -62), (9000, -36), (600, -18), (1000, -36))),
                     ["begins 3000 from 2700", "ends 5060 heard to 5060", "begins 12000 from 11700", "ends 12600 heard to 12900"], "the fan, then the word")
    }

    // Value: protects=issue 323: a long sentence is one utterance to its end, however little silence came before it;
    //   fails_when=the sentence itself becomes the background after a few seconds, and its second half is lost (a sentence
    //   of 19 s was cut so on 2026-12-27); seam=a voice that rises and falls by 12 dB, by hand; no_claim=a real voice
    report.test("U665", "a sentence of 12 s without a pause is heard to its end, also right after the start") { expect in
        var voice: [Double] = []
        for _ in 0..<100 { voice += sound((60, -40), (60, -28)) }
        expect.equal(heard(sound((200, -62)) + voice + sound((1000, -62))), ["begins 260 from 0", "ends 12200 heard to 12500"], "0.2 s after the start, from its first loud piece")
        expect.equal(heard(sound((6000, -62)) + voice + sound((1000, -62))), ["begins 6000 from 5700", "ends 18000 heard to 18300"], "after 6 s of silence")
    }

    // Value: protects=issue 323: a pause of 0.2 s stays inside an utterance and one of 0.8 s ends it; fails_when=each short
    //   breath cuts a sentence, or two sentences come as one text; seam=levels by hand; no_claim=joining (U656)
    report.test("U653", "a breath of 0.2 s does not end an utterance, a pause of 0.8 s does") { expect in
        expect.equal(heard(sound((2000, -62), (500, -28), (200, -62), (500, -28), (1000, -62))).count, 2, "one utterance")
        expect.equal(heard(sound((2000, -62), (500, -28), (800, -62), (500, -28), (1000, -62))),
                     ["begins 2000 from 1700", "ends 2500 heard to 2800", "begins 3300 from 3000", "ends 3800 heard to 4100"], "two")
    }

    // Value: protects=issue 323: a click or a knock of one or two pieces opens nothing; an utterance is cut at 20 s;
    //   fails_when=every key press makes an analyzer, or one that never ends holds the question back; seam=levels by hand;
    //   no_claim=a loud keyboard, whose words the transcriber drops
    report.test("U654", "a knock of 40 ms is not speech, and an utterance ends after 20 s at the latest") { expect in
        expect.equal(heard(sound((2000, -62), (40, -20), (1000, -62))), [], "a knock")
        var levels = sound((2000, -62))
        // A voice that rises and falls: its quiet fifth keeps the background low
        for _ in 0..<110 { levels += sound((60, -62), (140, -25)) }
        let events = heard(levels)
        expect.equal(events.first, "begins 2060 from 1760", "it begins")
        expect.equal(events.dropFirst().first?.hasSuffix("heard to 22060"), true, "and is cut 20 s later (\(events))")
    }

    // Value: protects=issue 323: the level of a sound in dBFS, which every other number here is measured in; fails_when=it is
    //   counted from the peak or in another unit; seam=none; no_claim=none beyond protects
    report.test("U655", "a full square wave is 0 dBFS, a tenth of it -20, and silence -120") { expect in
        let wave = { (height: Int16) in (0..<320).map { $0 % 2 == 0 ? height : -height } }
        expect.equal(Int(VoiceRule.level(wave(32_767)[...]).rounded()), 0, "full")
        expect.equal(Int(VoiceRule.level(wave(3_277)[...]).rounded()), -20, "a tenth")
        expect.equal(VoiceRule.level(wave(0)[...]), -120, "silence")
        let halfSilent = (0..<320).map { $0 % 2 == 0 ? Int16(32_767) : 0 }
        expect.equal(Int(VoiceRule.level(halfSilent[...]).rounded()), -3, "full every second sample: half the power, the same peak")
    }
}

private func turnTests(_ report: TestReport) {
    let ms = VoiceRule.samples(ms:)

    // Value: protects=issue 323: the words are asked as soon as they are written down and let go one second after the end of
    //   speech; fails_when=the question waits for the pause to end, which costs the user 0.6 s, or an answer shows before it;
    //   seam=none; no_claim=what the Bridge does with a draft
    report.test("U656", "a sentence is asked at once and let go a second after its end") { expect in
        var turn = VoiceTurn()
        expect.equal(turn.began(1), [], "it begins")
        turn.ended(1, at: ms(3000))
        expect.equal(turn.judged(through: ms(3300), pending: nil), [], "nothing to let go yet")
        expect.equal(turn.wrote("これどこで変えるの", for: 1), [.ask(id: 1, text: "これどこで変えるの")], "its words")
        expect.equal(turn.judged(through: ms(3980), pending: nil), [], "20 ms before the second is over")
        expect.equal(turn.judged(through: ms(4000), pending: nil), [.commit(id: 1)], "a second after")
        expect.equal(turn.judged(through: ms(4020), pending: nil), [], "once")
        expect.equal(turn.isEmpty, true, "the next one starts anew")
    }

    // Value: protects=issue 323: a sentence with a pause of 0.8 s or 0.95 s is one question, asked whole; fails_when=its first
    //   half is let go and answered, and the second is another question; seam=none; no_claim=the drawn answer
    report.test("U657", "a sentence with a pause in it is asked again as a whole, and its first half is cancelled") { expect in
        for pause in [800, 950] {
            var turn = VoiceTurn()
            _ = turn.began(1)
            turn.ended(1, at: ms(3000))
            _ = turn.wrote("この関数は", for: 1)
            expect.equal(turn.began(2), [.cancel(id: 1)], "speech goes on after \(pause) ms")
            turn.ended(2, at: ms(3000 + pause + 900))
            expect.equal(turn.judged(through: ms(3000 + pause + 1880), pending: nil), [], "no word of the second half yet")
            expect.equal(turn.wrote("どこから呼ばれているの", for: 2), [.ask(id: 2, text: "この関数はどこから呼ばれているの")], "both halves")
            expect.equal(turn.judged(through: ms(3000 + pause + 1900), pending: nil), [.commit(id: 2)], "let go")
        }
    }

    // Value: protects=issue 323: speech whose first loud sample falls within the second stops the commit, before the gate is
    //   sure of it; fails_when=the words are let go while the user goes on, for a beginning in the last 80 ms;
    //   seam=the gate's pending sample; no_claim=none beyond protects
    report.test("U658", "speech that begins at any 5 ms up to the second holds the words back, and speech after it does not") { expect in
        for begin in stride(from: 900, through: 1050, by: 5) {
            // The gate judges whole pieces: the first loud one is the piece the speech begins in
            let first = ms(3000 + begin) / VoiceRule.piece * VoiceRule.piece
            var turn = VoiceTurn()
            _ = turn.began(1)
            turn.ended(1, at: ms(3000))
            _ = turn.wrote("この関数は", for: 1)
            var steps: [VoiceTurn.Step] = []
            // The gate calls it speech with its third loud piece
            for piece in 0..<8 where steps.isEmpty {
                let through = ms(3940) + piece * VoiceRule.piece
                if through >= first + 3 * VoiceRule.piece { steps = turn.began(2) } else {
                    steps = turn.judged(through: through, pending: through > first ? first : nil)
                }
            }
            expect.equal(steps, begin < 1000 ? [.cancel(id: 1)] : [.commit(id: 1)], "speech \(begin) ms after the end")
        }
    }

    // Value: protects=issue 323: a noise in the pause brings nothing into the question and does not lose it; fails_when=the
    //   first words are gone with the draft that the noise cancelled; seam=none; no_claim=which noises the transcriber drops
    report.test("U659", "a cough after the sentence leaves the sentence as it was, and noises alone ask nothing") { expect in
        var turn = VoiceTurn()
        _ = turn.began(1)
        turn.ended(1, at: ms(3000))
        _ = turn.wrote("これは何", for: 1)
        expect.equal(turn.began(2), [.cancel(id: 1)], "a noise begins")
        turn.ended(2, at: ms(3900))
        expect.equal(turn.wrote("。", for: 2), [.ask(id: 2, text: "これは何")], "the first words again")
        expect.equal(turn.judged(through: ms(4900), pending: nil), [.commit(id: 2)], "let go a second after the noise")
        _ = turn.began(3)
        turn.ended(3, at: ms(8000))
        expect.equal(turn.wrote("。", for: 3), [], "a noise alone")
        expect.equal(turn.isEmpty, true, "and nothing stays")
    }

    // Value: protects=issue 323: esc takes the question back whole, and words that come later for it are not asked;
    //   fails_when=the transcriber's late text brings back what the user cancelled; seam=none; no_claim=the key itself
    report.test("U660", "esc drops what was said, also when its words come afterwards") { expect in
        var turn = VoiceTurn()
        _ = turn.began(1)
        turn.ended(1, at: ms(3000))
        expect.equal(turn.drop(), [], "esc before the words: no draft is out")
        expect.equal(turn.wrote("これは何", for: 1), [], "the words come late")
        _ = turn.began(2)
        turn.ended(2, at: ms(6000))
        _ = turn.wrote("これは何", for: 2)
        expect.equal(turn.drop(), [.cancel(id: 1)], "esc while it is grey")
        expect.equal(turn.judged(through: ms(9000), pending: nil), [], "nothing is let go")
    }

    // Value: protects=issue 323: a transcriber that hangs does not hold the question for ever, and one that wrote nothing in
    //   time leaves the other words; fails_when=an utterance without a text keeps all later ones waiting; seam=none;
    //   no_claim=the second try with the kept samples (W403)
    report.test("U661", "an utterance the transcriber never wrote down leaves the words of the others") { expect in
        var turn = VoiceTurn()
        _ = turn.began(1)
        turn.ended(1, at: ms(3000))
        _ = turn.began(2)
        turn.ended(2, at: ms(4200))
        expect.equal(turn.wrote("useState は何", for: 2), [], "the second comes first")
        expect.equal(turn.wrote(nil, for: 1), [.ask(id: 1, text: "useState は何")], "none came for the first")
    }

    // Value: protects=issue 323: with the microphone closed a sentence that is over is asked and let go when its words come, and
    //   speech that was cut off does not stand in the way of the next question; fails_when=the question of a hold is asked
    //   and never let go, or no later one is asked at all; seam=none; no_claim=the keys
    report.test("U666", "closing lets a finished sentence go when its words come, and forgets one that was cut off") { expect in
        var turn = VoiceTurn()
        _ = turn.began(1)
        turn.ended(1, at: ms(3000))
        expect.equal(turn.close(), [], "closed before the words")
        expect.equal(turn.wrote("これは何", for: 1), [.ask(id: 1, text: "これは何"), .commit(id: 1)], "they come")
        _ = turn.began(2)
        turn.ended(2, at: ms(6000))
        _ = turn.wrote("どこで変えるの", for: 2)
        expect.equal(turn.close(), [.commit(id: 2)], "closed while the words are grey")
        _ = turn.began(3)
        expect.equal(turn.close(), [], "closed in the middle of speech")
        _ = turn.began(4)
        turn.ended(4, at: ms(9000))
        expect.equal(turn.wrote("次", for: 4), [.ask(id: 3, text: "次")], "the next question is asked")
        expect.equal(turn.judged(through: ms(10000), pending: nil), [.commit(id: 3)], "after its second of quiet")
    }

    // Value: protects=issue 323: texts are joined as they are read, Japanese without a blank and Latin words with one;
    //   fails_when=code names grow together; seam=none; no_claim=none beyond protects
    report.test("U662", "halves of a sentence are joined without a blank, two Latin words with one") { expect in
        expect.equal(VoiceRule.joined(["この関数は", "どこから"]), "この関数はどこから", "Japanese")
        expect.equal(VoiceRule.joined(["use", "State"]), "use State", "Latin")
        expect.equal(VoiceRule.joined(["useState", "は何", "。", ""]), "useStateは何", "a noise between")
        expect.equal(VoiceRule.joined(["この関数は。", "どこから呼ばれているの ？"]), "この関数は、どこから呼ばれているの？", "as the transcriber writes them")
        expect.equal(VoiceRule.joined(["これは何 ？", "どこで変えるの。"]), "これは何？どこで変えるの。", "two sentences")
        expect.equal([VoiceRule.hasWords("。"), VoiceRule.hasWords("？ 、"), VoiceRule.hasWords("次"), VoiceRule.hasWords("3")], [false, false, true, true], "what holds a word")
    }
}

private func stateTests(_ report: TestReport) {
    func state(_ mode: VoiceMode, explaining: Bool = false, hidden: Bool = false, held: Bool = false, muted: Bool = false, elsewhere: Bool = false, stopped: Bool = false, allowed: Bool = true) -> VoiceState {
        VoiceRule.state(mode: mode, isExplaining: explaining, isHidden: hidden, isHeld: held, isMuted: muted, isRecordingElsewhere: elsewhere, isStopped: stopped, isAllowed: allowed)
    }

    // Value: protects=issue 323: the microphone opens only when the user chose it, and is closed for a call or a dictation;
    //   fails_when=`オフ` opens it for the held keys, a call is written down, or a dictation into the Mirror is asked twice;
    //   seam=none; no_claim=how the HUD learns of another recording (W402)
    report.test("U663", "each mode opens the microphone in its own time, and off never does") { expect in
        expect.equal([state(.off, explaining: true, held: true), state(.always), state(.whileExplaining), state(.whileExplaining, explaining: true), state(.whileHeld, explaining: true)],
                     [.off, .listening, .resting, .listening, .resting], "the four modes")
        expect.equal([state(.always, muted: true), state(.always, elsewhere: true), state(.always, allowed: false)], [.mutedByUser, .mutedByRecording, .notAllowed], "what closes it")
        expect.equal([state(.whileHeld, held: true), state(.always, held: true, muted: true), state(.whileExplaining, held: true, elsewhere: true)],
                     [.listening, .listening, .listening], "the held keys ask for it with the hand")
        expect.equal([state(.always, stopped: true), state(.whileHeld, held: true, stopped: true), state(.always, held: true, muted: true, stopped: true)],
                     [.listening, .resting, .mutedByUser], "Stop ends a hold and nothing else")
        expect.equal([state(.always, hidden: true), state(.whileExplaining, explaining: true, hidden: true), state(.whileHeld, hidden: true, held: true)],
                     [.resting, .resting, .resting], "a hidden HUD hears nothing: the keys show it again first")
    }

    // Value: protects=issue 323: the same keys open the Question field with a press and listen while held; fails_when=the field
    //   opens as a hold ends, or a short press opens the microphone; seam=times as numbers; no_claim=the keys (ModifierChord)
    report.test("U664", "a press under 0.3 s is a press, a longer one is a hold, and another key ends it") { expect in
        var press = VoicePress()
        press.down(at: 10)
        expect.equal([press.tick(at: 10.2), press.up(at: 10.25)], [nil, .pressed], "a short press")
        press.down(at: 20)
        expect.equal([press.tick(at: 20.3), press.tick(at: 21), press.up(at: 22)], [.holdBegan, nil, .holdEnded], "a hold of 2 s")
        press.down(at: 30)
        _ = press.tick(at: 30.4)
        expect.equal([press.broken(), press.up(at: 31)], [.holdEnded, nil], "another key, or Stop, during a hold")
        press.down(at: 40)
        expect.equal([press.broken(), press.up(at: 40.1)], [nil, nil], "another key within a press: a shortcut of its own")
    }

    // Value: protects=issue 323: the book at the left end of the bar's buttons stays clear of the display's notch when the
    //   microphone comes and pushes it there; fails_when=the plan counts the buttons without the microphone, so the book
    //   lies behind the camera; seam=frames as numbers; no_claim=the bar's own constraints (W406)
    report.test("U667", "the microphone counts among the buttons that keep clear of the display's notch") { expect in
        // Arrange: the notch, and a bar whose buttons begin 8 pt right of it and its margin with the long plate beside 停止
        let notch = CGRect(x: 771.5, y: 1085, width: 185, height: 32), bar = CGRect(x: 0, y: 1081, width: 1385, height: 36)
        let keepsPlate = { (hasVoice: Bool) in
            TrailingSlot.plan(barFrame: bar, plateWidth: 145, hasDialogButton: false, hasVoiceButton: hasVoice, notches: [notch]).useFullSlot
        }
        // Act & Assert: 44 pt more would reach under the notch
        expect.equal([keepsPlate(false), keepsPlate(true)], [true, false], "the long plate stays without the microphone, and makes room for it")
    }

    // Value: protects=issue 323: what the user says while they read an answer does not lie on that answer; fails_when=「なるほど」
    //   covers the words that it is about; seam=frames as numbers; no_claim=the drawing (film)
    report.test("U669", "spoken words stand under the answer on the screen, over it at the area's end, and else at the pointer") { expect in
        let area = CGRect(x: 0, y: 40, width: 1728, height: 1077)
        func top(_ y: CGFloat, _ taken: [CGRect]) -> CGFloat { VoiceRule.clear(CGRect(x: 700, y: y, width: 120, height: 40), of: taken, in: area).minY }
        let answer = CGRect(x: 680, y: 300, width: 240, height: 60), next = CGRect(x: 680, y: 370, width: 240, height: 60)
        expect.equal(top(320, []), 320, "nothing is written")
        expect.equal(top(320, [CGRect(x: 100, y: 300, width: 240, height: 60)]), 320, "the answer stands elsewhere")
        expect.equal(top(320, [answer]), 368, "8 pt under the answer")
        expect.equal(top(320, [next, answer]), 438, "under both Annotations")
        expect.equal(top(1070, [CGRect(x: 680, y: 1050, width: 240, height: 60)]), 1002, "over the answer at the end of the area")
        expect.equal(top(500, [CGRect(x: 0, y: 40, width: 1728, height: 1077)]), 500, "no room anywhere: at the pointer")
    }

    // Value: protects=issue 323: two holds of the keys are two questions, each let go in its time; fails_when=the words of the first
    //   come after the second began and both are asked as one, the second is asked first, or the end of the first, counted
    //   from the earlier opening, holds the second back for minutes; seam=samples as numbers; no_claim=the keys
    report.test("U670", "words that are still written down as the microphone closes are a question of their own, before the next one") { expect in
        var turn = VoiceTurn()
        _ = turn.began(1)
        turn.ended(1, at: 9_600_000)
        expect.equal(turn.close(), [], "closed ten minutes after it was opened, with the words on their way")
        // Opened again: the samples begin at 0
        _ = turn.began(2)
        turn.ended(2, at: 8_000)
        expect.equal(turn.wrote("何をするの？", for: 2), [], "the second one's words come first: it waits for its turn")
        expect.equal(turn.wrote("これは何。", for: 1), [.ask(id: 1, text: "これは何。"), .commit(id: 1), .ask(id: 2, text: "何をするの？")], "each asked by itself")
        expect.equal(turn.judged(through: 24_000, pending: nil), [.commit(id: 2)], "let go a second after its end")
        expect.equal(turn.isEmpty, true, "nothing is waited for")
        // A first one that no words come for, and one that esc takes back
        _ = turn.began(3)
        turn.ended(3, at: 8_000)
        _ = turn.close()
        _ = turn.began(4)
        turn.ended(4, at: 8_000)
        expect.equal(turn.wrote("次は？", for: 4) + turn.wrote(nil, for: 3), [.ask(id: 3, text: "次は？")], "one without words lets the next one go on")
        _ = turn.close()
        _ = turn.began(5)
        turn.ended(5, at: 8_000)
        _ = turn.close()
        expect.equal(turn.drop() + turn.wrote("消して", for: 5), [], "esc takes back one that is still written down")
    }

    // Value: protects=issue 323: a second of quiet ends a question however long the transcriber takes; fails_when=the next question
    //   is joined to the one before because its words were late, the two are asked in the wrong order, or speech that began
    //   within the second is cut off from its sentence; seam=samples as numbers; no_claim=how long Apple's transcriber takes
    report.test("U683", "after a second of quiet the next words are another question, also while the first ones are still written down") { expect in
        let ms = VoiceRule.samples(ms:)
        var turn = VoiceTurn()
        _ = turn.began(1)
        turn.ended(1, at: ms(3000))
        expect.equal(turn.judged(through: ms(3980), pending: nil), [], "20 ms before the second is over")
        expect.equal(turn.beginsQuestion, false, "what is said now goes on with it")
        expect.equal(turn.judged(through: ms(4000), pending: nil), [], "a second after, without a word yet")
        expect.equal([turn.beginsQuestion, turn.isEmpty], [true, false], "what is said now is another question, and the first is waited for")
        _ = turn.began(2)
        turn.ended(2, at: ms(5000))
        expect.equal(turn.wrote("何をするの？", for: 2), [], "the second one's words come first: it waits for its turn")
        expect.equal(turn.wrote("これは何。", for: 1), [.ask(id: 1, text: "これは何。"), .commit(id: 1), .ask(id: 2, text: "何をするの？")], "each asked by itself")
        expect.equal(turn.judged(through: ms(6000), pending: nil), [.commit(id: 2)], "the second one a second after its own end")
        expect.equal([turn.firstUtterance[1], turn.firstUtterance[2]], [1, 2], "where each began")
        expect.equal(turn.late, [1], "whose words came after it was over")
        // Speech that began within the second
        _ = turn.began(3)
        turn.ended(3, at: ms(9000))
        expect.equal(turn.judged(through: ms(10_000), pending: ms(9900)), [], "a loud sample 0.9 s after the end")
        expect.equal(turn.beginsQuestion, false, "the same question")
    }

    // Value: protects=issue 323: a question that waited behind many others still knows its Dialog and its place; fails_when=what is
    //   kept of the first ones goes before their words were asked; seam=samples as numbers
    report.test("U685", "of ten questions whose words come at once each knows where it began") { expect in
        var turn = VoiceTurn()
        for question in 1...10 {
            _ = turn.began(question)
            turn.ended(question, at: 8_000)
            _ = turn.close()
        }
        let early = (2...10).flatMap { turn.wrote("質問\($0)", for: $0) }
        let steps = turn.wrote("質問1", for: 1)
        expect.equal(early, [], "all wait for the first one")
        expect.equal(steps.count, 20, "ten asked and let go")
        expect.equal((1...10).map { turn.firstUtterance[$0] ?? 0 }, Array(1...10), "where each began")
    }

    // Value: protects=issue 323: no microphone is opened into a call that CoreAudio did not tell of; fails_when=a process that gave
    //   no answer reads as one that does not record; seam=its answers as values; no_claim=when CoreAudio gives none
    report.test("U684", "a process that did not say whether it records leaves it open, unless another one does") { expect in
        expect.equal(VoiceRule.isRecording([]), false, "no process")
        expect.equal(VoiceRule.isRecording([.no, .no]), false, "none records")
        expect.equal(VoiceRule.isRecording([.no, .unknown]), nil, "one did not answer")
        expect.equal(VoiceRule.isRecording([.unknown, .yes]), true, "one did not answer, another one records")
    }

    // Value: protects=issue 323: settings.json is a file that a hand can edit; fails_when=a number that no mode has ends the HUD
    //   at every launch, or opens the microphone; seam=numbers; no_claim=how the file is read
    report.test("U671", "a value of the setting that is no mode is off") { expect in
        expect.equal([0, 1, 2, 3].map { VoiceRule.mode($0) }, [.off, .whileExplaining, .always, .whileHeld], "the four modes")
        expect.equal([1e20, -1, 4, 1.5].map { VoiceRule.mode($0) }, [.off, .off, .off, .off], "no modes")
    }
}
