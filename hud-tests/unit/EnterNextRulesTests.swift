// Unit tests of hud/EnterNextRules.swift (U520 to U531): whom Enter belongs to while a Next dialog is open.
import Foundation

private func moment(dialog: String? = "a", ready: Bool = true, keys: UInt32 = 100, idle: TimeInterval = 9, clicks: Int = 0, enterDown: Bool = false) -> EnterNextTracker.Look {
    EnterNextTracker.Look(dialog: dialog, isReady: ready, keys: keys, idle: idle, clicks: clicks, isEnterDown: enterDown)
}

/// A tracker that saw Dialog "a" come while nobody typed.
private func waitingForEnter() -> EnterNextTracker {
    var tracker = EnterNextTracker()
    tracker.look(moment())
    return tracker
}

func enterNextRuleTests(_ report: TestReport) {
    // Value: protects=issue 237: the first Enter after a Next dialog came answers it, once;
    //   fails_when=Enter is not taken, answers twice, or the poll that sees the key first gives it away;
    //   no_claim=that the system hands the key over (the VM)
    report.test("U520", "the first Enter after a Dialog came answers it") { expect in
        // Arrange
        var tracker = waitingForEnter()
        // Act and assert
        expect.equal([tracker.belongsToDialog, tracker.takesEnter], [true, true], "the Dialog waits: ⏎ shows, the key is taken")
        tracker.look(moment(keys: 101, idle: 0, enterDown: true))
        expect.equal(tracker.belongsToDialog, true, "the count moved before the Enter arrived")
        expect.equal(tracker.press(moment(keys: 101, idle: 0, enterDown: true)), .answer, "the Enter")
        expect.equal(tracker.press(moment(keys: 101, idle: 0, enterDown: true)), .ignore, "the same Enter again")
    }

    // Value: protects=whoever types keeps their Enter: a line break, or the end of a Japanese conversion;
    //   fails_when=Enter still answers the Dialog after another key; no_claim=a conversion open before the Dialog came
    report.test("U521", "after any other key Enter belongs to the app until the next Dialog") { expect in
        // Arrange
        var tracker = waitingForEnter()
        // Act
        tracker.look(moment(keys: 101, idle: 0))
        let typed = tracker.takesEnter
        tracker.look(moment(keys: 101, idle: 60))
        // Assert
        expect.equal([typed, tracker.takesEnter], [false, false], "right after the key, a minute later")
        tracker.look(moment(dialog: "b", keys: 101, idle: 60))
        expect.equal(tracker.takesEnter, true, "the next Dialog")
    }

    // Value: protects=a key and an Enter so close that the HUD had not let the key go yet do not answer the Dialog;
    //   fails_when=the press is judged by the last look; no_claim=that the Enter is handed on (the VM)
    report.test("U522", "an Enter that came with another key is passed on") { expect in
        // Arrange
        var tracker = waitingForEnter()
        // Act
        let press = tracker.press(moment(keys: 102, idle: 0, enterDown: true))
        // Assert
        expect.equal(press, .passOn, "two keys since the last look")
        expect.equal(tracker.takesEnter, false, "the key is the app's again")
    }

    // Value: protects=a Dialog that comes up while the user types does not take the Enter they are about to press;
    //   fails_when=the time since the last key is not asked, or the Enter that answered the Dialog before counts as typing;
    //   no_claim=none beyond protects
    report.test("U523", "a Dialog that comes within two seconds of a key leaves Enter to the app") { expect in
        // Arrange
        var typing = EnterNextTracker(), quiet = EnterNextTracker()
        // Act
        typing.look(moment(idle: 1.9))
        quiet.look(moment(idle: 2))
        // Assert
        expect.equal([typing.takesEnter, quiet.takesEnter], [false, true], "1.9 s and 2 s after a key")
        typing.look(moment(idle: 30))
        expect.equal(typing.takesEnter, false, "the same Dialog half a minute later")
    }

    // Value: protects=次へ by Enter, Dialog after Dialog, without a pause;
    //   fails_when=the Enter of one Dialog counts as typing before the next; no_claim=none beyond protects
    report.test("U524", "the next Dialog takes Enter right after an Enter that answered the one before") { expect in
        // Arrange
        var tracker = waitingForEnter()
        _ = tracker.press(moment(keys: 101, idle: 0, enterDown: true))
        // Act
        tracker.look(moment(dialog: nil, keys: 101, idle: 0.1))
        tracker.look(moment(dialog: "b", keys: 101, idle: 0.3))
        // Assert
        expect.equal(tracker.press(moment(dialog: "b", keys: 102, idle: 0, enterDown: true)), .answer, "the second Enter")
    }

    // Value: protects=an Enter that is held answers one Dialog, and its repeats break no line in the editor;
    //   fails_when=the key is let go while it is down, or the Dialog that comes meanwhile is answered too;
    //   no_claim=how the system repeats a key
    report.test("U525", "a held Enter answers one Dialog and stays with the HUD until it is let go") { expect in
        // Arrange
        var tracker = waitingForEnter()
        _ = tracker.press(moment(keys: 101, idle: 0, enterDown: true))
        // Act and assert
        tracker.look(moment(dialog: "b", keys: 101, idle: 1, enterDown: true))
        expect.equal([tracker.takesEnter, tracker.belongsToDialog], [true, false], "held, with the next Dialog open: taken, no ⏎")
        expect.equal(tracker.press(moment(dialog: "b", keys: 101, idle: 1, enterDown: true)), .ignore, "a repeat")
        tracker.look(moment(dialog: "b", keys: 101, idle: 1.5))
        expect.equal(tracker.belongsToDialog, true, "let go: the next Dialog's")
    }

    // Value: protects=a click in an app says that the user went there, and one on the Dialog that they are back;
    //   fails_when=either click is not counted; no_claim=which window got a click (W315)
    report.test("U526", "a click in an app gives Enter to it, and a click on the Dialog takes it back") { expect in
        // Arrange
        var tracker = waitingForEnter()
        // Act
        tracker.look(moment(keys: 130, clicks: 1))
        let away = tracker.takesEnter
        tracker.clickedDialog(moment(keys: 130, clicks: 1))
        tracker.look(moment(keys: 130, clicks: 1))
        // Assert
        expect.equal([away, tracker.takesEnter], [false, true], "after the click and some keys in the app, after one on the Dialog")
    }

    // Value: protects=nothing is taken without a Next dialog in sight, and a Dialog that comes back in sight has its Enter;
    //   fails_when=the key stays taken for a Dialog that is parked or gone; no_claim=what makes a Dialog ready (the acting check)
    report.test("U527", "without a Dialog in sight Enter is the app's") { expect in
        // Arrange
        var tracker = waitingForEnter()
        // Act and assert
        tracker.look(moment(ready: false))
        expect.equal(tracker.takesEnter, false, "parked, or the HUD hidden")
        tracker.look(moment())
        expect.equal(tracker.takesEnter, true, "back in sight")
        tracker.look(moment(dialog: nil))
        expect.equal(tracker.takesEnter, false, "no card")
        expect.equal(tracker.press(moment(dialog: nil, keys: 101, enterDown: true)), .passOn, "an Enter on its way when the Dialog went")
        expect.equal(tracker.isBusy, false, "nothing left to follow")
    }

    // Value: protects=an Enter right after a click in an app, or on its way when another Dialog took this one's place, reaches
    //   the app; fails_when=the press is judged by the last look, or a Dialog nobody saw yet is answered;
    //   no_claim=that the HUD hears the click in time (W315)
    report.test("U529", "an Enter right after a click in an app, or for a Dialog that has just changed, is passed on") { expect in
        // Arrange
        var clicked = waitingForEnter(), replaced = waitingForEnter()
        // Act and assert
        expect.equal(clicked.press(moment(keys: 101, idle: 0, clicks: 1, enterDown: true)), .passOn, "a click since the last look")
        expect.equal(replaced.press(moment(dialog: "b", keys: 101, idle: 0, enterDown: true)), .passOn, "another Dialog since the last look")
    }

    // Value: protects=who types while the Enter that answered a Dialog is still down keeps the next Enter;
    //   fails_when=the count of keys is taken when Enter is let go, with the typed letter in it; no_claim=none beyond protects
    report.test("U530", "a letter typed while Enter is held leaves the next Dialog's Enter to the app") { expect in
        // Arrange
        var tracker = waitingForEnter()
        _ = tracker.press(moment(keys: 101, idle: 0, enterDown: true))
        // Act
        tracker.look(moment(dialog: nil, keys: 102, idle: 0.1, enterDown: true))
        tracker.look(moment(dialog: nil, keys: 102, idle: 0.2))
        tracker.look(moment(dialog: "b", keys: 102, idle: 0.3))
        // Assert
        expect.equal(tracker.takesEnter, false, "the Dialog that comes 0.3 s after the letter")
    }

    // Value: protects=a Dialog whose answer could not be written is pressed again with Enter, as it is with a click;
    //   fails_when=the Enter that failed counts as another key, or its repeats try again; no_claim=a failed write (W317)
    report.test("U531", "a Dialog that stays after its Enter takes the next one, once the first is let go") { expect in
        // Arrange
        var tracker = waitingForEnter()
        _ = tracker.press(moment(keys: 101, idle: 0, enterDown: true))
        // Act and assert
        tracker.look(moment(keys: 101, idle: 0.5, enterDown: true))
        expect.equal([tracker.takesEnter, tracker.belongsToDialog], [true, false], "still down: taken, no ⏎")
        expect.equal(tracker.press(moment(keys: 101, idle: 0.5, enterDown: true)), .ignore, "a repeat")
        tracker.look(moment(keys: 101, idle: 1))
        expect.equal(tracker.belongsToDialog, true, "let go: ⏎ again")
        expect.equal(tracker.press(moment(keys: 102, idle: 0, enterDown: true)), .answer, "the next Enter")
    }

    // Value: protects=Enter is taken only with the option on, and never while the user writes, after Stop or while the
    //   agent acts; fails_when=one of the five is not asked; no_claim=that the HUD asks (the acting check)
    report.test("U528", "Enter is never taken with the option off, the HUD hidden, Stop on, the agent acting or the user typing into the HUD") { expect in
        func allowed(_ option: Bool = true, hidden: Bool = false, stopped: Bool = false, acting: Bool = false, writing: Bool = false) -> Bool {
            EnterNextRule.isAllowed(optionOn: option, hudHidden: hidden, stopped: stopped, performing: acting, hudHasKeyboard: writing)
        }
        expect.equal(allowed(), true, "the option on, nothing else")
        expect.equal([allowed(false), allowed(hidden: true), allowed(stopped: true), allowed(acting: true), allowed(writing: true)],
                     [false, false, false, false, false], "option off, hidden, Stop, acting, writing")
    }
}
