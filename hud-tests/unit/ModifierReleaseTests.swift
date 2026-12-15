// Unit tests of hud/ModifierRelease.swift (issue 77): which modifiers `StatusHUD --release-modifiers` releases from
// the system's flags and the keys' states, with which flags (U302 to U304), and how it ends (U305).
// The flags are raw `CGEventFlags` values: 0x20000 Shift, 0x40000 Control, 0x80000 Option, 0x100000 Command,
// 0x10000 Caps Lock, 0x800000 Fn, 0x20000000 the bit the system sets on every event it did not coalesce.
// Each test is named by observable behavior and compares with hard-coded values.
import Foundation

/// U302 to U305: the modifiers a chord left set, their releases, and the exit status.
func modifierReleaseTests(_ report: TestReport) {
    // Value: protects=issue 77: Shift or Command left set by `agent-desktop press shift+down` / `cmd+c` (its flag on,
    //   neither of its keys down) gets the release of both its keys, with flags that no longer hold it, so the next
    //   click puts the caret where it lands;
    //   fails_when=a stuck modifier is skipped, only one of its keys is released, or the releases still carry it;
    //   no_claim=that the system takes the releases (P8 and P9 of hud-mirror-pointer-check, on macOS 26 and 27)
    report.test("U302", "a modifier a chord left set gets the release of both its keys, with flags that no longer hold it") { expect in
        // Arrange
        let nothingDown: (UInt16) -> Bool = { _ in false }
        // Act
        let shift = ModifierReleaseRule.plan(flags: 0x2002_0000, isKeyDown: nothingDown)
        let command = ModifierReleaseRule.plan(flags: 0x10_0008, isKeyDown: nothingDown)
        // Assert
        expect.equal(shift.released, [.shift], "modifiers released from Shift left set")
        expect.equal(shift.events, [ModifierKeyRelease(key: 56, flags: 0x2000_0000), ModifierKeyRelease(key: 60, flags: 0x2000_0000)],
                     "releases for Shift left set")
        expect.equal(command.released, [.command], "modifiers released from Command left set with its left key's bit")
        expect.equal(command.events, [ModifierKeyRelease(key: 55, flags: 0), ModifierKeyRelease(key: 54, flags: 0)],
                     "releases for Command left set")
    }

    // Value: protects=issue 77: a modifier the user really holds (its left or right key down) is never released, and
    //   the releases of the others carry its flag, so it stays held;
    //   fails_when=--release-modifiers lets go of a key under the user's finger, or drops its flag with another's release;
    //   no_claim=what the system reports as a key held down (P10 of hud-mirror-pointer-check posts a real key-down)
    report.test("U303", "a modifier whose key the user holds is left alone, and the other releases keep its flag") { expect in
        // Arrange
        let leftCommandDown: (UInt16) -> Bool = { $0 == 55 }
        let rightShiftDown: (UInt16) -> Bool = { $0 == 60 }
        // Act
        let shiftUnderHeldCommand = ModifierReleaseRule.plan(flags: 0x12_0008, isKeyDown: leftCommandDown)
        let heldShift = ModifierReleaseRule.plan(flags: 0x2_0004, isKeyDown: rightShiftDown)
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
        // Arrange
        let nothingDown: (UInt16) -> Bool = { _ in false }
        // Act
        let clear = ModifierReleaseRule.plan(flags: 0x2000_0000, isKeyDown: nothingDown)
        let control = ModifierReleaseRule.plan(flags: 0x85_0001, isKeyDown: nothingDown)
        let all = ModifierReleaseRule.plan(flags: 0x1E_0000, isKeyDown: nothingDown)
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
}
