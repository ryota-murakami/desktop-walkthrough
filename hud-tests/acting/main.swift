// The acting check's program, which scripts/hud-acting-check builds and becomes: the real HUD on a
// scratch state folder, made to act through the files a session writes, and read from inside this
// same process. Compiled against every hud/*.swift but hud/main.swift, whose place this file takes.
//
// Usage: hud-acting-check <scratch state folder> [--no-screen] [--keep] [--navigation | --side=<pieces> | --places=<folder> | --part=1 | --part=2]
//        hud-acting-check <scratch state folder> --first-launch   (started by the check itself: one first
//                                                                 launch of the HUD, see FirstLaunch.swift)
//        hud-acting-check <scratch state folder> --second-hud     (started by the check itself on a folder whose
//                                                                 lock is held: W156, see InputBoxDraft.swift)
//   The folder is always the first argument: the HUD takes its state folder from it and falls back
//   to the real one when it is missing or begins with "--". HUD_ACTING_CHECK_RUN names this run;
//   the folder must hold a marker file with the same name.
// Lines: S3, S4, the W assertions, the R assertions, then the last line (hud-tests/support/Report.swift).
// Exit: 0 passed; 1 an assertion or a setup step failed; 3 not checked (N0, N1) and nothing failed.
import AppKit
@testable import StatusHUD

let report = TestReport(script: "hud-acting-check")
let arguments = CommandLine.arguments
let scratchFolder = arguments.count > 1 ? arguments[1] : ""
let flags = Array(arguments.dropFirst(2))

/// S3: the folder is the one the script made for this run, nobody else's HUD lives in it, and its
/// settings keep the scratch HUD off the keyboard. Checked before the HUD exists, so a wrong
/// folder is never touched.
///
/// @returns What is wrong with the folder, or nil when the HUD may be created on it.
func scratchFolderFault() -> (found: String, expected: String)? {
    // The HUD's own rule for its state folder (hud/HUD.swift): argument 1, unless it is missing or a flag
    guard arguments.count > 1, !scratchFolder.hasPrefix("--"), stateDir == scratchFolder else {
        return ("state folder \(stateDir)", "the scratch folder as the first argument; run scripts/hud-acting-check, not this program")
    }
    // A marker written for this run alone, used up here: a folder cannot be used twice
    let marker = "\(scratchFolder)/.hud-acting-check"
    let run = ProcessInfo.processInfo.environment["HUD_ACTING_CHECK_RUN"] ?? ""
    let written = (try? String(contentsOfFile: marker, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !run.isEmpty, written == run else {
        return ("no marker of this run in \(scratchFolder)", "the marker scripts/hud-acting-check writes; run that script, which makes a new folder each time")
    }
    // A HUD that is alive in this folder is somebody's HUD
    if let text = try? String(contentsOfFile: pidPath, encoding: .utf8), let pid = pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines)),
       pid > 0, kill(pid, 0) == 0 {
        return ("a HUD is running on \(scratchFolder) (process \(pid))", "a folder no HUD uses")
    }
    // The settings as the HUD will read them: a missing or broken file would arm the default shortcuts
    guard !settings.isOn("stop.hotkey"), settings.value("hud.toggleKey") == 0, settings.value("mirror.summonKey") == 0 else {
        return ("settings that register a system-wide shortcut (stop.hotkey \(settings.value("stop.hotkey")), hud.toggleKey \(settings.value("hud.toggleKey")), mirror.summonKey \(settings.value("mirror.summonKey")))",
                "all 0 in \(scratchFolder)/settings.json")
    }
    try? FileManager.default.removeItem(atPath: marker)
    return nil
}

/// Set to true right before a planned exit (S3 refusal or endRun); if AppKit terminates the scratch
/// HUD unexpectedly mid-run (`NSApp.terminate`), the `atexit` guard prints a failure and exits 1.
private var actingCheckFinishedCleanly = false
private var actingCheckKeptFolderPtr: UnsafePointer<CChar>?

/// Print the last line, keep or remove the scratch folder, and end the process.
///
/// @param reason - Why assertions were not made (N0, N1), when some were not.
func endRun(notChecked reason: String? = nil) -> Never {
    actingCheckFinishedCleanly = true
    // A failed or unfinished run keeps its evidence (captures, acting.log, build.log) and says where,
    // before the last line: the last line is always the one with the counts or the reason
    if report.failed == 0, reason == nil, !flags.contains("--keep") {
        try? FileManager.default.removeItem(atPath: scratchFolder)
    } else {
        print("hud-acting-check: kept \(scratchFolder)")
    }
    exit(report.finish(notChecked: reason))
}

// S3, before anything is created or written
if let fault = scratchFolderFault() {
    actingCheckFinishedCleanly = true
    var s3 = Expectation()
    s3.isTrue(false, found: fault.found, expected: fault.expected)
    report.record("S3", "the HUD under test runs on the scratch folder made for this run, off the keyboard", s3)
    // The folder may be somebody's: it is neither removed nor called kept
    exit(report.finish())
}
report.record("S3", "the HUD under test runs on the scratch folder made for this run, off the keyboard", Expectation())
// The third form: a HUD started on a folder whose HUD already runs (W156). Its exit status is the HUD's own:
// startHUD ends the process with 0 before anything is written. A HUD that started all the same ends here with 7.
// It comes before the guard below, which turns every exit the check did not plan into status 1
if flags.contains("--second-hud") {
    _ = startHUD()
    exit(7)
}
if let dup = strdup("hud-acting-check: ended before finishing (quit through AppKit?); kept \(scratchFolder)\n") {
    actingCheckKeptFolderPtr = UnsafePointer(dup)
    atexit {
        guard !actingCheckFinishedCleanly else { return }
        if let ptr = actingCheckKeptFolderPtr {
            let flags = fcntl(STDOUT_FILENO, F_GETFL, 0)
            if flags >= 0 { _ = fcntl(STDOUT_FILENO, F_SETFL, flags | O_NONBLOCK) }
            _ = write(STDOUT_FILENO, ptr, strlen(ptr))
        }
        _exit(1)
    }
}
// 270 s, was 180: with W180 to W183 and W188 (the Dialog's line, the age mark, the flash, the section's flow) and
// its moves played in full, the suite no longer finishes inside 180 s on the CI runner. The limit is the suite's
// own budget. It is not a looser assertion. Both parts in one run take twice that at most: with the cases of Side
// questions and spoken ones they no longer end within 270 s in the VM (310 of 320 had passed, issue 323).
let isWholeRun = !flags.contains { $0.hasPrefix("--part=") || $0.hasPrefix("--side=") || $0.hasPrefix("--places=") || $0 == "--navigation" }
installEndings(folder: scratchFolder, limit: flags.contains("--first-launch") ? 30 : isWholeRun ? 540 : 270)

// N0: no screen to draw on (no window server session, as over ssh)
_ = NSApplication.shared
guard let screen = NSScreen.main else {
    endRun(notChecked: "N0, this process has no screen to draw on (no window server session, as over ssh): run it in a logged-in macOS session. Nothing was checked")
}

// The second form: a first launch of the HUD on a folder the check prepared, with its own settings and frames
if flags.contains("--first-launch") { runFirstLaunch(folder: scratchFolder) }

// The fixture: a bar of 1000 by 60 pt low on the main screen, clear of the notch, a fixed status
// line, and a turn that has ended. The HUD counts as having applied Default Layout once already
// (`layout.applied`), so its first launch leaves this bar where the fixture puts it
settings.set("layout.applied", 1)
try? "\(screen.frame.minX + 20),\(screen.frame.minY + 120)".write(toFile: positionPath, atomically: true, encoding: .utf8)
try? "1000".write(toFile: widthPath, atomically: true, encoding: .utf8)
try? "60".write(toFile: heightPath, atomically: true, encoding: .utf8)
try? "The acting check is running".write(toFile: statusPath, atomically: true, encoding: .utf8)
Session.busy(false)

// The app in front before the HUD starts: it stays there
let frontAtStart = NSWorkspace.shared.frontmostApplication

// The real HUD, started as hud/main.swift starts it, and kept for as long as the app runs
let hud = startHUD()

Timer.scheduledTimer(withTimeInterval: 0.05, repeats: false) { _ in
    // S4. Arrange and act: the HUD has started; wait for its bar
    var s4 = Expectation()
    let drawn = reach(within: 10) { hud.panel.isVisible && hud.panel.frame.width == 1000 && hud.box.frame.width > 0 }
    // Assert
    s4.isTrue(drawn, found: "no bar of 1000 pt within 10 s (bar \(hud.panel.frame), visible: \(hud.panel.isVisible)); see \(scratchFolder)/acting.log",
              expected: "the status bar on screen")
    s4.equal([hud.stopHotKey.isEnabled, hud.toggleHotKey.isEnabled, hud.toggleChord.isEnabled, hud.summonMirrorHotKey.isEnabled, hud.summonMirrorChord.isEnabled],
             [false, false, false, false, false],
             "system-wide shortcuts registered (stop, hide key, hide chord, summon mirror key, summon mirror chord)")
    // The clock is read between two readings of the uptime, so a process held up between them fails nothing
    let uptimeBefore = ProcessInfo.processInfo.systemUptime
    let actingNow = hud.actingClock()
    let uptimeAfter = ProcessInfo.processInfo.systemUptime
    s4.isTrue(uptimeBefore <= actingNow && actingNow <= uptimeAfter, found: "the HUD's clock reads \(actingNow)",
              expected: "the system's uptime in seconds, between \(uptimeBefore) and \(uptimeAfter)")
    // Started from the shell of the app in front (a terminal), as dw starts the HUD: that app stays in front (issue 261;
    // W359 makes sure of an app in front). W332 reads later whether the HUD makes itself active
    let tookFront = reach(within: 1) { NSApp.isActive }
    s4.isTrue(!tookFront && NSWorkspace.shared.frontmostApplication == frontAtStart,
              found: "\(NSWorkspace.shared.frontmostApplication?.localizedName ?? "nothing") in front, this program active: \(tookFront)",
              expected: "\(frontAtStart?.localizedName ?? "nothing") in front, as before the start")
    report.record("S4", "the scratch HUD draws its bar, leaves the app in front there, holds no system-wide shortcut, and runs on the system's clock", s4)
    guard drawn else { endRun() }

    // From here on the check holds the HUD's clock, voice, and Mirror activation: a scratch HUD says nothing to
    // VoiceOver and never steals OS focus from the user's frontmost app during Stop checks
    let check = ActingCheck(hud: hud, report: report, scratch: scratchFolder, wantsCaptures: !flags.contains("--no-screen"))
    hud.actingClock = { check.clock.now }
    hud.speak = { check.spoken.append($0) }
    hud.activateMirror = {
        check.mirrorActivations += 1
        hud.mirror.orderFrontOnActiveSpace()
    }
    // The fade's next step starts from the check's clock
    spin(0.1)
    if flags.contains("--navigation") {
        check.phaseNavigation()
        endRun()
    }
    // Real windows and a real Claude's answers: the first run writes what a question carries, the second scores
    if let places = flags.first(where: { $0.hasPrefix("--places=") }) {
        hud.actingClock = { ProcessInfo.processInfo.systemUptime }
        let folder = String(places.dropFirst("--places=".count)), fixtures = "\(FileManager.default.currentDirectoryPath)/fixtures/side-places"
        if exists("\(folder)/answers.json") { check.scorePlaces(from: fixtures, answers: folder) } else { check.writePlaces(from: fixtures, to: folder) }
        endRun()
    }
    // Beside the clock of the machine: how long a real Claude's answers take from Return to the screen
    if let played = flags.first(where: { $0.hasPrefix("--side=") }) {
        hud.actingClock = { ProcessInfo.processInfo.systemUptime }
        check.playSideAnswers(String(played.dropFirst("--side=".count)))
        endRun()
    }
    endRun(notChecked: check.run(part: flags.contains("--part=1") ? 1 : flags.contains("--part=2") ? 2 : nil))
}
NSApplication.shared.run()
