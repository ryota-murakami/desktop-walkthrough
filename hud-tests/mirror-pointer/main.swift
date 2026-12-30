// Entry point of the Mirror's pointer check (issue 77), built and run by scripts/hud-mirror-pointer-check. Compiled
// against every hud/*.swift but hud/main.swift, with hud-tests/support/Report.swift and hud-tests/mirror-pointer/*.swift.
//
// Usage: hud-mirror-pointer-check <scratch state folder> [--captures] [--keep]
//   The folder is always the first argument: the HUD takes its state folder from it. HUD_MIRROR_POINTER_CHECK_RUN
//   names this run, and the folder must hold a marker with the same name; HUD_MIRROR_POINTER_STATUSHUD is the
//   StatusHUD the script built as dw builds it.
// Lines: S3, S4, P5 to P14, P16 to P19 and P25 to P32, then the last line (hud-tests/support/Report.swift).
// Exit: 0 passed; 1 a case or a setup step failed; 3 not checked (N0, N4) and nothing failed.
import AppKit
import ApplicationServices
@testable import StatusHUD

let report = TestReport(script: "hud-mirror-pointer-check")
let arguments = CommandLine.arguments
let scratchFolder = arguments.count > 1 ? arguments[1] : ""
let flags = Array(arguments.dropFirst(2))
let environment = ProcessInfo.processInfo.environment

/// The live HUD's process in a state folder, nil when none runs there.
func livePID(in folder: String) -> pid_t? {
    guard let text = try? String(contentsOfFile: "\(folder)/hud.pid", encoding: .utf8),
          let pid = pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines)), pid > 0, kill(pid, 0) == 0 else { return nil }
    return pid
}

/// S3: the folder is the one the script made for this run, no walkthrough's HUD runs, and the settings keep the
/// scratch HUD off the keyboard. Checked before any window shows, any event is posted or the HUD exists.
///
/// @returns What is wrong, or nil when the check may run.
func scratchFolderFault() -> (found: String, expected: String)? {
    // The HUD's own rule for its state folder: argument 1, unless it is missing or a flag
    guard arguments.count > 1, !scratchFolder.hasPrefix("--"), stateDir == scratchFolder else {
        return ("state folder \(stateDir)", "the scratch folder as the first argument; run scripts/hud-mirror-pointer-check, not this program")
    }
    let marker = "\(scratchFolder)/.hud-mirror-pointer-check"
    let run = environment["HUD_MIRROR_POINTER_CHECK_RUN"] ?? ""
    let written = (try? String(contentsOfFile: marker, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !run.isEmpty, written == run else {
        return ("no marker of this run in \(scratchFolder)", "the marker scripts/hud-mirror-pointer-check writes; run that script, which makes a new folder each time")
    }
    if let pid = livePID(in: scratchFolder) {
        return ("a HUD is running on \(scratchFolder) (process \(pid))", "a folder no HUD uses")
    }
    let liveState = environment["HUD_MIRROR_POINTER_LIVE_STATE"] ?? "\(NSHomeDirectory())/.local/state/desktop-walkthrough"
    if let pid = livePID(in: liveState) {
        return ("a walkthrough HUD is running on \(liveState) (process \(pid))", "no live HUD before posting real clicks and keys")
    }
    guard !settings.isOn("stop.hotkey"), settings.value("hud.toggleKey") == 0, settings.value("mirror.summonKey") == 0 else {
        return ("settings that register a system-wide shortcut", "stop.hotkey, hud.toggleKey and mirror.summonKey all 0 in \(scratchFolder)/settings.json")
    }
    guard let built = environment["HUD_MIRROR_POINTER_STATUSHUD"], FileManager.default.isExecutableFile(atPath: built) else {
        return ("no StatusHUD in HUD_MIRROR_POINTER_STATUSHUD", "the StatusHUD the script built")
    }
    try? FileManager.default.removeItem(atPath: marker)
    return nil
}

/// Print the last line, keep or remove the scratch folder, and end the process.
func endRun(notChecked reason: String? = nil) -> Never {
    if report.failed == 0, reason == nil, !flags.contains("--keep"), !flags.contains("--captures") {
        try? FileManager.default.removeItem(atPath: scratchFolder)
    } else {
        print("hud-mirror-pointer-check: kept \(scratchFolder)")
    }
    exit(report.finish(notChecked: reason))
}

if let fault = scratchFolderFault() {
    var s3 = Expectation()
    s3.isTrue(false, found: fault.found, expected: fault.expected)
    report.record("S3", "the check runs on a scratch folder made for this run, with no live walkthrough HUD and off the keyboard's shortcuts", s3)
    // The folder may be somebody's: it is neither removed nor called kept
    exit(report.finish())
}
report.record("S3", "the check runs on a scratch folder made for this run, with no live walkthrough HUD and off the keyboard's shortcuts", Expectation())

// A run that hangs ends itself, says where its evidence is, and leaves no modifier set
private var endingLine: [CChar] = []
endingLine = Array("hud-mirror-pointer-check: the check's process was ended by a signal (a crash, or 300 s passed); kept \(scratchFolder): read pointer.log there\n".utf8CString)
for number in [SIGALRM, SIGSEGV, SIGBUS, SIGILL, SIGTRAP, SIGABRT, SIGINT, SIGTERM] {
    signal(number) { _ in
        _ = write(STDOUT_FILENO, endingLine, endingLine.count - 1)
        _exit(1)
    }
}
alarm(300)

_ = NSApplication.shared
guard NSScreen.main != nil else {
    endRun(notChecked: "N0, this process has no screen to draw on (no window server session, as over ssh): run it in a logged-in macOS session. Nothing was checked")
}
guard AXIsProcessTrusted(), CGPreflightPostEventAccess() else {
    endRun(notChecked: "N4, Accessibility is not allowed for this terminal (System Settings, Privacy & Security, Accessibility): allow it and run the check again. Nothing was checked")
}

let hud = startHUD()
// Silent, and never opening a link in a browser
hud.speak = { _ in }

Timer.scheduledTimer(withTimeInterval: 0.3, repeats: false) { _ in
    let check = MirrorPointerCheck(hud: hud, report: report, scratch: scratchFolder, wantsCaptures: flags.contains("--captures"),
                                   statusHUD: environment["HUD_MIRROR_POINTER_STATUSHUD"] ?? "")
    // The HUD's clock runs on the system's, ahead by what the check adds: 30 s of a draft pass at once
    hud.actingClock = { ProcessInfo.processInfo.systemUptime + check.clockAhead }
    // S4: the bar, the Mirror and its page are up, and the system holds no modifier
    var s4 = Expectation()
    let ready = reach(within: 20) { hud.panel.isVisible && hud.mirror.isVisible && hud.mirrorPage.isReady && !hud.mirrorPage.webView.isHidden }
    s4.isTrue(ready, found: "bar \(hud.panel.isVisible), Mirror \(hud.mirror.isVisible), page ready \(hud.mirrorPage.isReady), page shown \(!hud.mirrorPage.webView.isHidden)",
              expected: "the bar, the Mirror and its page on screen within 20 s")
    s4.equal(hud.summonMirrorHotKey.isEnabled || hud.stopHotKey.isEnabled || hud.toggleHotKey.isEnabled, false, "a system-wide shortcut registered")
    s4.equal(systemHoldsAModifier(), false, "a modifier held by the system at the start (flags \(systemFlags()))")
    report.record("S4", "the scratch HUD shows its bar and the Mirror's page, holds no shortcut, and the system holds no modifier", s4)
    print("macOS \(ProcessInfo.processInfo.operatingSystemVersionString), screen \(NSScreen.main?.frame ?? .zero), Mirror \(hud.mirror.frame)")
    guard ready else {
        check.hands.cleanup()
        endRun()
    }
    check.run()
    check.hands.cleanup()
    check.other.cleanup()
    endRun()
}
NSApplication.shared.run()
