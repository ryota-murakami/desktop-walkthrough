// The modifiers a chord leaves set, and their release (issue 77): `agent-desktop press <chord>` (v1.4.0) posts the
// key with the modifier's flag and never the modifier's own press or release, so the flag stays in the system's
// modifier state (`hidSystemState` too) and every later click and key on the Mac carries it: a Shift click selects
// from the caret to the click, a Command click leaves the HUD behind. `scripts/dw` runs
// `StatusHUD --release-modifiers` after such a chord and at `dw start` (`release_modifiers`).
// The rule is a plain function over the raw flags (tested by scripts/hud-unit, hud-tests/unit);
// the posting is the last function.
import CoreGraphics
import Foundation

/// One modifier a chord can leave set.
///
/// Why it exists: each of the four has a flag of its own, two bits that say which of its two keys is down, and
/// those two keys' codes; the rule and the posting read all of them from here. Caps Lock and Fn are no chord
/// modifiers of agent-desktop's and are never released.
enum ChordModifier: CaseIterable {
    case shift, control, option, command

    /// Its flag in an event's flags (raw `CGEventFlags`).
    var flag: UInt64 {
        switch self {
        case .shift: return 0x2_0000
        case .control: return 0x4_0000
        case .option: return 0x8_0000
        case .command: return 0x10_0000
        }
    }

    /// The bits that name its left and right key in an event's flags (IOLLEvent.h, NX_DEVICE…KEYMASK).
    var deviceBits: UInt64 {
        switch self {
        case .shift: return 0x2 | 0x4
        case .control: return 0x1 | 0x2000
        case .option: return 0x20 | 0x40
        case .command: return 0x8 | 0x10
        }
    }

    /// Its left and right keys' virtual key codes.
    var keys: [UInt16] {
        switch self {
        case .shift: return [56, 60]
        case .control: return [59, 62]
        case .option: return [58, 61]
        case .command: return [55, 54]
        }
    }

    /// Its name as the keyboard's legend and the user say it.
    var name: String {
        switch self {
        case .shift: return "Shift"
        case .control: return "Control"
        case .option: return "Option"
        case .command: return "Command"
        }
    }
}

/// The release of one modifier key: its code and the flags the event carries.
struct ModifierKeyRelease: Equatable {
    let key: UInt16
    let flags: UInt64
}

/// What `--release-modifiers` posts ({@link ModifierReleaseRule.plan}).
struct ModifierReleasePlan: Equatable {
    /// The modifiers set in the system's flags while neither of their keys is down (no bit of either key).
    let released: [ChordModifier]
    /// The releases to post, in order: both keys of each released modifier.
    let events: [ModifierKeyRelease]
}

/// Which modifiers to release, with which flags, and how the release ends.
///
/// Why it exists: a modifier the user really holds must never be released, and the releases must not carry the
/// flags they release (an event takes its source's flags, the very ones that are stuck) nor drop the others'.
/// Plain functions, so that scripts/hud-unit holds every case without posting an event.
enum ModifierReleaseRule {
    /// The releases for the system's flags.
    ///
    /// A key that is down sets the bit that names it beside its modifier's flag (a keyboard's events carry it); a
    /// chord's flag alone sets no such bit. `CGEventSource.keyState` cannot tell the two apart: it says a modifier's
    /// left key is down whenever the flag is set (measured in CI on macOS 26 and 27: flags 0x20020000, key 56 down).
    /// Called by {@link releaseStuckModifiers}.
    ///
    /// @param flags - The system's modifier flags (`CGEventSource.flagsState(.hidSystemState)`, raw).
    /// @returns The modifiers to release and their releases. Each release carries the flags without the released
    ///   modifiers' bits, so a held modifier, Caps Lock, Fn and the system's own bits stay as they are.
    static func plan(flags: UInt64) -> ModifierReleasePlan {
        // Set, and the bit of neither of its keys: an event's flags set it, no key that is down
        let released = ChordModifier.allCases.filter { modifier in
            flags & modifier.flag != 0 && flags & modifier.deviceBits == 0
        }
        let kept = released.reduce(flags) { $0 & ~($1.flag | $1.deviceBits) }
        let events = released.flatMap { modifier in modifier.keys.map { ModifierKeyRelease(key: $0, flags: kept) } }
        return ModifierReleasePlan(released: released, events: events)
    }

    /// How `--release-modifiers` ends, once the system had time to take the releases.
    ///
    /// Called by {@link releaseStuckModifiers}.
    ///
    /// @param released - The modifiers whose keys' releases were posted.
    /// @param flagsAfter - The system's flags afterwards (raw).
    /// @returns Exit status 1 with the line for standard error when a released modifier is still set, else 0 and no line.
    ///   A modifier that was held, and so not released, may stay set.
    static func outcome(released: [ChordModifier], flagsAfter: UInt64) -> (status: Int32, message: String?) {
        let stuck = released.filter { flagsAfter & $0.flag != 0 }
        guard !stuck.isEmpty else { return (0, nil) }
        let names = stuck.map(\.name)
        let listed = names.count == 1 ? names[0] : names.dropLast().joined(separator: ", ") + " and " + names[names.count - 1]
        let one = stuck.count == 1
        return (1, "StatusHUD --release-modifiers: \(listed) \(one ? "stays" : "stay") set after \(one ? "its" : "their") keys' release was posted, "
            + "so every click and key carries \(one ? "it" : "them"): ask the user to press and release \(listed) once")
    }
}

/// Release the modifiers a chord left set, and say whether the system took the releases.
///
/// Why it exists: see the head of this file. No window, no state folder and no HUD: hud/main.swift calls it before
/// anything else for `StatusHUD --release-modifiers`, which `scripts/dw` runs (`release_modifiers`).
///
/// @returns The exit status: 0 when nothing was set or every released modifier cleared; 1 when one stayed set, said
///   on standard error.
func releaseStuckModifiers() -> Int32 {
    let source = CGEventSource(stateID: .hidSystemState)
    let plan = ModifierReleaseRule.plan(flags: CGEventSource.flagsState(.hidSystemState).rawValue)
    guard !plan.released.isEmpty else { return 0 }
    for release in plan.events {
        let event = CGEvent(keyboardEventSource: source, virtualKey: release.key, keyDown: false)
        // Said on purpose: an event made from this source would take its flags, the very ones being released
        event?.flags = CGEventFlags(rawValue: release.flags)
        event?.post(tap: .cghidEventTap)
        usleep(5_000)
    }
    // The system takes posted events in its own time: look until the flags cleared, for half a second at most
    let deadline = Date().addingTimeInterval(0.5)
    var outcome = ModifierReleaseRule.outcome(released: plan.released, flagsAfter: CGEventSource.flagsState(.hidSystemState).rawValue)
    while outcome.status != 0, Date() < deadline {
        usleep(10_000)
        outcome = ModifierReleaseRule.outcome(released: plan.released, flagsAfter: CGEventSource.flagsState(.hidSystemState).rawValue)
    }
    if var line = outcome.message {
        // Without the permission the system drops posted events without a word
        if !CGPreflightPostEventAccess() { line += " (this process may not post events: allow Accessibility for the app dw runs in)" }
        FileHandle.standardError.write(Data((line + "\n").utf8))
    }
    return outcome.status
}
