// Unit tests of hud/ModifierRelease.swift (issue 77): which modifiers `StatusHUD --release-modifiers` releases from
// the system's flags, with which flags (U302 to U304), and how it ends (U305).
// The flags are raw `CGEventFlags` values: 0x20000 Shift, 0x40000 Control, 0x80000 Option, 0x100000 Command; the bits
// of a modifier's left and right key 0x2 and 0x4 (Shift), 0x1 and 0x2000 (Control), 0x20 and 0x40 (Option), 0x8 and
// 0x10 (Command), which the system sets for a key that is down;
// 0x10000 Caps Lock, 0x800000 Fn, 0x20000000 a bit the system's state carries once events were posted (seen in CI
// on macOS 26 and 27; no modifier).
// Each test is named by observable behavior and compares with hard-coded values.
import Foundation

/// U302 to U305: the modifiers a chord left set, their releases, and the exit status.
func modifierReleaseTests(_ report: TestReport) {
    // Value: protects=diagnosis of stuck modifiers after a click on the Input box
    //   fails_when=the log omits a key name, the flags or the outcome
    //   no_claim=the keyboard actually released a modifier
    report.test("U442", "a modifier released with no key down is logged with its name and result") { expect in
        // Arrange and Act
        let released = ModifierReleaseRule.logLine(names: "Shift", flags: 0x2002_0000, took: true)
        let failed = ModifierReleaseRule.logLine(names: "Command", flags: 0x2010_0000, took: false)
        // Assert
        expect.equal(released, "desktop-walkthrough HUD: Shift was set with no key down for 1.0 s (flags 0x20020000): released\n", "Shift")
        expect.equal(failed, "desktop-walkthrough HUD: Command was set with no key down for 1.0 s (flags 0x20100000): its release did not take; the next try is in a minute\n", "Command")
    }

    // Value: protects=issue 77: Shift or Command left set by `agent-desktop press shift+down` / `cmd+c` (its flag on,
    //   the bit of neither of its keys: an event's flags set it, no key) gets the release of both its keys, with flags
    //   that no longer hold it, so the next click puts the caret where it lands (flags as measured in CI);
    //   fails_when=a stuck modifier is skipped, only one of its keys is released, or the releases still carry it;
    //   no_claim=that the system takes the releases (P8 and P9 of hud-mirror-pointer-check, on macOS 26 and 27)
    report.test("U302", "a modifier a chord left set gets the release of both its keys, with flags that no longer hold it") { expect in
        // Arrange & Act
        let shift = ModifierReleaseRule.plan(flags: 0x2002_0000)
        let command = ModifierReleaseRule.plan(flags: 0x2010_0000)
        // Assert
        expect.equal(shift.released, [.shift], "modifiers released from Shift left set")
        expect.equal(shift.events, [ModifierKeyRelease(key: 56, flags: 0x2000_0000), ModifierKeyRelease(key: 60, flags: 0x2000_0000)],
                     "releases for Shift left set")
        expect.equal(command.released, [.command], "modifiers released from Command left set")
        expect.equal(command.events, [ModifierKeyRelease(key: 55, flags: 0x2000_0000), ModifierKeyRelease(key: 54, flags: 0x2000_0000)],
                     "releases for Command left set")
    }

    // Value: protects=issue 77: a modifier the user really holds (the bit of its left or right key set) is never
    //   released, and the releases of the others carry its flag and bit, so it stays held;
    //   fails_when=--release-modifiers lets go of a key under the user's finger, drops its flag with another's release,
    //   or asks CGEventSource.keyState, which says a modifier's left key is down whenever its flag is set (measured in
    //   CI on macOS 26 and 27): then nothing is ever released;
    //   no_claim=a real finger (P10 of hud-mirror-pointer-check presses Shift as a keyboard does, with its key's bit)
    report.test("U303", "a modifier whose key the user holds is left alone, and the other releases keep its flag") { expect in
        // Arrange & Act
        let shiftUnderHeldCommand = ModifierReleaseRule.plan(flags: 0x12_0008)
        let heldShift = ModifierReleaseRule.plan(flags: 0x2_0004)
        // Assert
        expect.equal(shiftUnderHeldCommand.released, [.shift], "modifiers released with Command held")
        expect.equal(shiftUnderHeldCommand.events,
                     [ModifierKeyRelease(key: 56, flags: 0x10_0008), ModifierKeyRelease(key: 60, flags: 0x10_0008)],
                     "releases of Shift with Command held")
        expect.equal(heldShift.released, [], "modifiers released while the right Shift is held")
        expect.equal(heldShift.events, [], "releases while the right Shift is held")
    }

    // Value: protects=issue 77: with no modifier set nothing is posted, and Caps Lock, Fn and the system's own bits stay
    //   on the releases (posted without them they could change the state of those keys); several stuck modifiers are
    //   released one after the other, each with its two keys;
    //   fails_when=a release is posted for nothing, Caps Lock or Fn is dropped, or a stuck modifier is missed;
    //   no_claim=how the system reads Caps Lock afterwards
    report.test("U304", "nothing is posted when no modifier is set, and Caps Lock, Fn and the system's bits stay on the releases") { expect in
        // Arrange & Act
        let clear = ModifierReleaseRule.plan(flags: 0x2000_0000)
        let control = ModifierReleaseRule.plan(flags: 0x85_0000)
        let all = ModifierReleaseRule.plan(flags: 0x1E_0000)
        // Assert
        expect.equal(clear.events, [], "releases with no modifier set")
        expect.equal(control.released, [.control], "modifiers released from Control with Caps Lock and Fn")
        expect.equal(control.events, [ModifierKeyRelease(key: 59, flags: 0x81_0000), ModifierKeyRelease(key: 62, flags: 0x81_0000)],
                     "releases of Control with Caps Lock and Fn on")
        expect.equal(all.released, [.shift, .control, .option, .command], "modifiers released when all four are set")
        expect.equal(all.events.map(\.key), [56, 60, 59, 62, 58, 61, 55, 54], "keys released when all four are set")
        expect.equal(all.events.map(\.flags), [0, 0, 0, 0, 0, 0, 0, 0], "flags of the releases when all four are set")
    }

    // Value: protects=issue 77: `StatusHUD --release-modifiers` exits 1 and names each modifier it released that is
    //   still set afterwards, with what the user can do, and 0 when they cleared or only a held one stays set;
    //   fails_when=a release that did not take passes in silence, or a held modifier counts as a failure;
    //   no_claim=the line dw prints around it (scripts/dw-check)
    report.test("U305", "--release-modifiers exits 1 naming a released modifier still set, and 0 when they cleared or only a held one stays") { expect in
        // Arrange & Act
        let stuck = ModifierReleaseRule.outcome(released: [.shift, .command], flagsAfter: 0x2012_0000)
        let cleared = ModifierReleaseRule.outcome(released: [.shift], flagsAfter: 0x2000_0000)
        let heldStays = ModifierReleaseRule.outcome(released: [.shift], flagsAfter: 0x10_0000)
        let nothing = ModifierReleaseRule.outcome(released: [], flagsAfter: 0x2000_0000)
        // Assert
        expect.equal(stuck.status, 1, "exit status when Shift and Command stay set")
        expect.equal(stuck.message, "StatusHUD --release-modifiers: Shift and Command stay set after their keys' release was posted, "
                     + "so every click and key carries them: ask the user to press and release Shift and Command once",
                     "message when Shift and Command stay set")
        expect.equal([cleared.status, heldStays.status, nothing.status], [0, 0, 0], "exit status when cleared, when a held Command stays, when nothing was set")
        expect.equal([cleared.message, heldStays.message, nothing.message], [nil, nil, nil], "message when cleared, when a held Command stays, when nothing was set")
    }

    // Value: protects=issue 77: the HUD releases a modifier only once it stayed set with no key down for a second (a
    //   program's own chord of flag-only events is over long before), counted for each modifier from the first look
    //   that saw it: a Command set just now is not released because a Shift was seen a second ago, nor with a Shift
    //   that is due; the count starts over once the modifier is no longer set, and a modifier whose key is down never counts;
    //   fails_when=a flag seen once is released at that look (it could cut another program's chord), one modifier's
    //   time counts for another, a stuck flag is never released, or a held key is;
    //   no_claim=the posting, and that the HUD looks at every refresh (P14 of the Mirror's pointer check);
    //   detail=while the watch rests for 60 s after a release that did not take, nothing is timed, so a modifier set
    //   again after the rest waits its whole second (`ModifierReleaseRule.watch`)
    report.test("U318", "the HUD's watch releases a modifier set with no key down once it stayed so for a second, each modifier by its own time, and never a held one") { expect in
        // Arrange
        func said(_ look: (since: [ChordModifier: TimeInterval], release: [ChordModifier])) -> String {
            let since = look.since.sorted { $0.value < $1.value || ($0.value == $1.value && $0.key.name < $1.key.name) }.map { "\($0.key.name) \($0.value)" }
            return "since [\(since.joined(separator: ", "))] release [\(look.release.map(\.name).joined(separator: ", "))]"
        }
        // Act
        let first = ModifierReleaseRule.watch(flags: 0x2_0000, since: [:], now: 10)
        let soon = ModifierReleaseRule.watch(flags: 0x2_0000, since: [.shift: 10], now: 10.6)
        let later = ModifierReleaseRule.watch(flags: 0x2_0000, since: [.shift: 10], now: 11)
        let gone = ModifierReleaseRule.watch(flags: 0x2000_0000, since: [.shift: 10], now: 12)
        let held = ModifierReleaseRule.watch(flags: 0x2_0002, since: [.shift: 10], now: 12)
        // Shift went and Command came between two looks; and Command joins a Shift that is due
        let replaced = ModifierReleaseRule.watch(flags: 0x10_0000, since: [.shift: 10], now: 11)
        let joined = ModifierReleaseRule.watch(flags: 0x12_0000, since: [.shift: 10], now: 11)
        // The watch rests after a release that did not take: Command, first seen 0.25 s before the rest, is still set
        // at a look in the rest, and is set again right after it
        let inRest = ModifierReleaseRule.watch(flags: 0x10_0000, since: [.command: 10.75], now: 30, resting: true)
        let afterRest = ModifierReleaseRule.watch(flags: 0x10_0000, since: inRest.since, now: 71)
        // Assert
        expect.equal(said(first), "since [Shift 10.0] release []", "the first look that sees Shift set")
        expect.equal(said(soon), "since [Shift 10.0] release []", "0.6 s later")
        expect.equal(said(later), "since [] release [Shift]", "1 s later")
        expect.equal(said(gone), "since [] release []", "once nothing is set")
        expect.equal(said(held), "since [] release []", "with the left Shift's key down")
        expect.equal(said(replaced), "since [Command 11.0] release []", "Command set at the look where Shift was due, Shift gone")
        expect.equal(said(joined), "since [Command 11.0] release [Shift]", "Command set at the look where Shift is due")
        expect.equal(said(inRest), "since [] release []", "a look while the watch rests")
        expect.equal(said(afterRest), "since [Command 71.0] release []", "the first look after the rest, Command set: its second starts there")
        expect.equal(ModifierReleaseRule.restSeconds, 60, "the seconds the watch rests")
        expect.equal(ModifierReleaseRule.plan(flags: 0x12_0000, only: [.shift]).released, [.shift], "what is released of Shift and Command when Shift alone is due")
    }
}
