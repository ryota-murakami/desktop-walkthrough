// Status HUD for desktop walkthroughs: shows what the agent is doing while it operates the Mac.
//
// - Status bar: translucent and click-through; drag the grip to move it, the right edge to change its
//   width, the top or bottom edge to change its height (a taller bar shows more lines of the status).
//   Beside the display notch the text leaves the notch's span empty.
//   Always-visible controls: mirror on/off, settings, and a one-click stop at the trailing end.
// - Screen border and acting label: while the agent has the Mac, a glowing blue border around every
//   screen and "Claude using Mac" beside the stop button; "Claude preparing" on the same plate,
//   without the border and the button, between two stretches of a walkthrough; a state badge in
//   their place otherwise.
// - Mirror: the conversation of the agent session with a message box; close button in its header,
//   drag the header to move, any edge to resize.
// - Settings: one registry (Settings.swift) shown as a card above the bar (SettingsCard.swift).
// - Stop: the red button on the bar, or Control-Option-Command-S from anywhere.
// - Summon Mirror: Control-Option-Command-M (configurable in settings) shows the mirror on the
//   current desktop with its message box focused; Esc gives focus back to the previous app.
// - Hide: right Command with right Option, pressed together and let go (the user can record other
//   keys in the settings), takes every surface off the screen and brings it back; the HUD keeps
//   running meanwhile.
// - Menu bar item: optional NSStatusItem (off by default, settings → ステータスバー) showing the
//   session state as a compact SF Symbol with a standard menu.
//
// The status bar never takes focus. Clicking the mirror makes the HUD the frontmost app so dictation
// tools can reach its message box; Enter or Esc gives focus back to the app that had it.
// Everything is driven by small files under <state-dir>, shared with `dw` and the mod.
//
// Files: this one holds the paths shared with `dw` and the mod, and the HUD class with its
// stored views, launch, settings, stop and lifecycle. Each surface adds its methods in a file of
// its own: Bar.swift (status bar), Mirror.swift (conversation and message box), AskPrompt.swift
// (one-click answers), SettingsCard.swift (settings UI over Settings.swift), Controls.swift
// (shared controls and the stop shortcut). Reading.swift holds the reading feedback (what was read,
// achievements, the cleared page), with Sound.swift and Effects.swift for what answers it.
// KeyCast.swift draws the keys the walkthrough sends. Border.swift shows the screen border and
// ActingLabel.swift the acting label, both while the agent has the Mac; their rules are the plain
// functions of BorderGlow.swift and ActingRules.swift. The `Layout` menu's Default Layout is applied
// here (applyLayout), by the rules of LayoutRules.swift.
import AppKit
import Carbon.HIToolbox
import QuartzCore

/// State folder shared with the `dw` script and the hud-bridge mod: argument 1, else the default.
let stateDir: String = CommandLine.arguments.count > 1 && !CommandLine.arguments[1].hasPrefix("--")
    ? CommandLine.arguments[1]
    : "\(NSHomeDirectory())/.local/state/desktop-walkthrough"
let bridgeDir = "\(stateDir)/bridge"
let statusPath = "\(stateDir)/status.txt"
/// The section's flow, written by `dw step --flow`. It replaces an old sentence and is never marked old.
let flowPath = "\(stateDir)/flow.txt"
/// Present while `dw click-xy` needs the mirror out of the way.
let mirrorSuspendPath = "\(stateDir)/mirror-suspend"
/// `dw stage` asks for frames here: `{"bar": [x, y, width], "explain": [x, y, width, height], "mirror": [x, y, width, height]}`
/// in screen points from the bottom-left corner. Applied once, then the file is removed.
let placeRequestPath = "\(stateDir)/place.json"
let positionPath = "\(stateDir)/hud-position"
let widthPath = "\(stateDir)/hud-width"
/// Bar height chosen by dragging its top or bottom edge (points).
let heightPath = "\(stateDir)/hud-height"
/// Frame the Status bar had when Default Layout last placed it ("x,y,width,height" in screen points):
/// a launch whose saved bar files still match this frame recomputes Default Layout for the screen it
/// starts on (so a narrower display never leaves 停止 past the right edge). Removed when dragged away.
let barLayoutPath = "\(stateDir)/hud-layout"
/// Advisory lock held across the first-launch `.kept` check, frame copies and `.applied` mark so two
/// HUDs starting at once on one state folder never race to copy frames the first already moved.
let layoutLockPath = "\(stateDir)/.layout-lock"
/// Mirror frame chosen by dragging ("x,y,width,height" in screen points).
let mirrorFramePath = "\(stateDir)/mirror-frame"
/// Locked by the one HUD that runs on this state folder, for as long as it runs ({@link claimStateFolder}).
let hudLockPath = "\(stateDir)/hud.lock"
/// The descriptor that holds that lock; it stays open until the process ends.
private var hudLockDescriptor: Int32 = -1
/// True while this HUD holds the lock of its state folder, so no other HUD writes there. False for a HUD that
/// started without the lock because `hud.lock` could not be opened or locked ({@link claimStateFolder}): what
/// it would share with another HUD it must then not take for its own, so it keeps no Draft on disk
/// (`InputBox.keepsDraftOnDisk`).
var holdsStateFolder: Bool { hudLockDescriptor >= 0 }

/// Take the state folder for the HUD that starts, or end the process when another HUD has it (issue 98).
///
/// Why it exists: two commands that each found no HUD could each start one. Two HUDs on one state folder
/// write and remove the same Draft, overwrite each other's `hud.pid` and draw every surface twice. The HUD
/// that starts takes an exclusive lock on `hud.lock` before it writes anything and holds it until its process
/// ends; a HUD that finds the lock taken says so on standard error and ends with status 0, having changed
/// nothing. A HUD that `dw start` just ended may need a moment to be gone, so the lock is tried for one
/// second. Called first by {@link startHUD}.
func claimStateFolder() {
    try? FileManager.default.createDirectory(atPath: stateDir, withIntermediateDirectories: true)
    // O_CLOEXEC: a program the HUD starts never inherits the lock and keeps it past the HUD's end
    let descriptor = open(hudLockPath, O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0o600)
    guard descriptor >= 0 else {
        // A folder that cannot hold the lock file starts its HUD as it did before there was a lock
        FileHandle.standardError.write(Data("desktop-walkthrough HUD: \(hudLockPath) could not be opened: this HUD starts without the lock that keeps a second HUD out, and keeps no Draft on disk\n".utf8))
        return
    }
    var failure: Int32 = 0
    for _ in 0..<20 {
        if flock(descriptor, LOCK_EX | LOCK_NB) == 0 {
            hudLockDescriptor = descriptor
            return
        }
        failure = errno
        // Taken: tried again, 20 times a second
        guard failure == EWOULDBLOCK || failure == EINTR else { break }
        usleep(50_000)
    }
    if failure == EWOULDBLOCK {
        FileHandle.standardError.write(Data("desktop-walkthrough HUD: another HUD runs on \(stateDir): this one ends and changes nothing\n".utf8))
        exit(0)
    }
    // A file system without locks: the HUD starts as it did before there was a lock
    close(descriptor)
    FileHandle.standardError.write(Data("desktop-walkthrough HUD: \(hudLockPath) could not be locked (errno \(failure)): this HUD starts without the lock that keeps a second HUD out, and keeps no Draft on disk\n".utf8))
}
/// Where the Status bar is, for `dw stage` and `dw layout`, written by the HUD after it restored the
/// bar's frame and before its first heartbeat, then at every change of the bar's frame:
/// `{"name": "Default Layout", "pid": <the HUD's process id>, "screen": [x, y, width, height],
/// "bar": [x, y, width, height], "top": N, "primary": true}` in screen points from the bottom-left
/// corner. `top` (the bar's lower edge under the screen's top, rounded up) is there only while the
/// bar is in Default Layout; `primary` says whether its screen is the primary display.
let layoutPath = "\(stateDir)/layout.json"
/// Copies of the saved frames as they were before the first launch of a HUD with layouts applied
/// Default Layout (`hud-position`, `hud-width`, `hud-height`, `explain-frame`, `mirror-frame`,
/// `ask-position`, those that existed). They are the frames from before the first try, and once the
/// set is whole nothing writes them again. CLAUDE.md says how to put them back.
let layoutBeforeDir = "\(stateDir)/layout-before"
/// Present in `layout-before/` once every copy there succeeded: a later launch keeps that set.
let layoutKeptMark = "\(layoutBeforeDir)/.kept"
/// Present in `layout-before/` once Default Layout was applied by itself: a later launch applies
/// nothing, whatever `settings.json` says (a file deleted or broken starts without `layout.applied`).
let layoutAppliedMark = "\(layoutBeforeDir)/.applied"
/// Copies of the saved frames as they were when Default Layout was last chosen in the `Layout` menu with
/// the bar out of it, under the same names as in `layout-before/`. Turning the layout off reads this set
/// first, then `layout-before/` ({@link LayoutRule.offPlan}). Written by {@link HUD.keepFramesBeforeChoice}.
let layoutLastDir = "\(stateDir)/layout-last"
/// Present in `layout-last/` once every copy of its set was made: removed before the copies start.
let layoutLastKeptMark = "\(layoutLastDir)/.kept"
/// Keep 解除 available across restarts while restoring files from either kept set.
let layoutRestorePendingPath = "\(stateDir)/layout-restore-pending"
/// The frame files a layout moves, in the order `layout-before/` and `layout-last/` keep them.
let layoutFrameFiles = [positionPath, widthPath, heightPath, explainFramePath, mirrorFramePath, askPositionPath]
/// `dw ask` / `dw wait-user` write {"id","text"[,"ok","no","icon","buttons","read","anchor","page"]} here; the answer goes to askAnswerPath ("<id> ok|no").
/// `dw` writes it under a name of its own and renames it into place, so it is never seen half written.
let askPath = "\(stateDir)/ask.json"
/// Where a press holds the card it took from `ask.json` by rename, for the length of that one call:
/// removed when the press answered it, put back when it was another card ({@link AskHandover}).
let askHeldPath = "\(stateDir)/.ask-pressed.json"
/// The answer to one card, `"<id> ok|no"`, written by the HUD while a `dw` waits for that card. `dw` takes
/// it by rename. The HUD also claims it by rename once the waiter leaves (`HUD.followAskAnswer`).
///
/// @param cardID - The id of the card answered, as `ask.json` holds it.
/// @returns `ask-answer.<id>` in the state folder.
func askAnswerPath(for cardID: String) -> String { "\(stateDir)/ask-answer.\(cardID)" }
/// Where the user dragged the prompt ("x,y" in screen points); absent = it follows the status bar.
let askPositionPath = "\(stateDir)/ask-position"
/// `<pid> <card id>` of the `dw` process waiting for the answer to that card (absent, dead, or another card's =
/// nobody waits for the card on screen). The `dw` that wrote it last is the one there; it removes its own line only.
let askWaiterPath = "\(stateDir)/ask-waiter"
let feedPath = "\(bridgeDir)/feed.jsonl"
let statePath = "\(bridgeDir)/state.json"
/// One Prompt per line, `{"at": ms, "text": "…"}`; a line from the Prompt card (an answer nobody waited for, a feedback
/// button) adds `"card": true`, which the Bridge drops while Stop is set: a press may be a stray click on a
/// question asked before the Stop, and only a typed Prompt lifts Stop.
let inboxPath = "\(bridgeDir)/inbox.jsonl"
let controlPath = "\(bridgeDir)/control.jsonl"
/// Stop switch shared with the hud-bridge mod and the agent's shell helpers: "on" / "off"
let stopSwitchPath = "\(bridgeDir)/stop"
/// Milliseconds since 1970 of the last Stop, even if its control line failed.
let stopAtPath = "\(bridgeDir)/stop-at"
/// The Bridge holds this lock when a typed Prompt could lift Stop.
let stopLockPath = "\(bridgeDir)/stop.lock"
/// What the newest tool call of the running turn is, by the bridge mod: "skill", "waiting" or "other".
let toolClassPath = "\(bridgeDir)/tool-class"
/// Present while one or more tool calls of the owning session are executing (`{ count, class, startedAt }`).
let toolRunningPath = "\(bridgeDir)/tool-running"
/// The accepted Prompt card and the HUD's confirmation that the demonstration is visible.
let demonstrationPath = "\(bridgeDir)/demonstration"
let demonstrationShownPath = "\(bridgeDir)/demonstration-shown"
/// Touched by `dw` whenever it acts on the screen (keys, clicks, windows, terminal commands)…
let actionStampPath = "\(stateDir)/activity-action"
/// …and whenever it narrates (say, step, explain, note). Both can say the agent is preparing.
let narrationStampPath = "\(stateDir)/activity-narration"
/// Present while the person is typing in the HUD's message box: the agent's GUI steps wait
let typingPath = "\(stateDir)/typing"

func isStopOn() -> Bool {
    ((try? String(contentsOfFile: stopSwitchPath, encoding: .utf8)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines) == "on"
}

/// Publish a Stop, a re-send or a resume from HUD.performStop. The control line lets the Bridge
/// see the press before the switch flips. The switch works even if the line fails.
///
/// @param at - The same press time the HUD uses for delivery progress.
/// @param turnId - The running turn a Stop should interrupt.
func setStop(_ on: Bool, at: Date, turnId: String? = nil) {
    try? FileManager.default.createDirectory(atPath: bridgeDir, withIntermediateDirectories: true)
    let fd = open(stopLockPath, O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0o600)
    defer { if fd >= 0 { close(fd) } }
    // Keep Stop usable if the folder can hold a switch but no lock.
    var locked = false
    if fd >= 0 {
        // A stalled Bridge must not freeze AppKit. Allow a short write to finish, then publish
        // the press directly. The Bridge checks stop-at again after changing the switch.
        let deadline = ProcessInfo.processInfo.systemUptime + 0.025
        repeat {
            locked = flock(fd, LOCK_EX | LOCK_NB) == 0
            if locked || (errno != EWOULDBLOCK && errno != EINTR) { break }
            usleep(1_000)
        } while ProcessInfo.processInfo.systemUptime < deadline
    }
    if !locked {
        FileHandle.standardError.write(Data("desktop-walkthrough HUD: \(stopLockPath) could not be locked\n".utf8))
    }
    let stamp = Int(at.timeIntervalSince1970 * 1000)
    var record: [String: Any] = on ? StopControlRule.stopRecord(turnId: turnId) : ["cmd": "resume"]
    if on { record["at"] = stamp }
    if !appendLine(controlPath, record) {
        let command = on ? "stop" : "resume"
        FileHandle.standardError.write(Data("desktop-walkthrough HUD: \(controlPath) could not be written: the \(command) goes by bridge/stop alone\n".utf8))
    }
    // A Bridge reading an active Stop under the lock must already have its time.
    if on {
        do {
            try String(stamp).write(toFile: stopAtPath, atomically: true, encoding: .utf8)
        } catch {
            FileHandle.standardError.write(Data("desktop-walkthrough HUD: \(stopAtPath) could not be written: \(error)\n".utf8))
        }
    }
    try? (on ? "on" : "off").write(toFile: stopSwitchPath, atomically: true, encoding: .utf8)
}

/// CGWindowID of the terminal window hosting the agent's chat (0 = unknown): the mirror hides while it is in front.
let claudeWindowID = CGWindowID(ProcessInfo.processInfo.environment["DW_CLAUDE_WINDOW"] ?? "") ?? 0
/// PID of the agent process at launch (0 = none). The agent CLI can restart under the same session
/// (model or effort change, update), so `dw` rewrites the current pid to `owner.pid` on every call.
let launchOwnerPID = pid_t(ProcessInfo.processInfo.environment["DW_OWNER_PID"] ?? "") ?? 0
let ownerPidPath = "\(stateDir)/owner.pid"
/// Seconds the owner may be gone before the HUD quits: long enough for a restarted agent to call `dw` again.
let ownerGraceSeconds: TimeInterval = 600
/// Written only when the user quits from the settings, so `dw` does not reopen a HUD the user closed.
let closedByUserPath = "\(stateDir)/hud-closed-by-user"
/// `dw end` creates this file to ask the HUD to quit through the same path as the settings item.
let quitRequestPath = "\(stateDir)/quit"
/// `dw start` writes the id of the walkthrough's agent-desktop session here; that session draws the cursor overlay.
let adSessionPath = "\(stateDir)/ad_session"
/// Rewritten every second: the mod and `dw` ignore the typing flag once this heartbeat is stale.
let alivePath = "\(stateDir)/hud.alive"
let pidPath = "\(stateDir)/hud.pid"
/// Present while the user has hidden the HUD with its shortcut ({@link HUD.toggleHidden}); it holds
/// the keys that bring the HUD back ("右⌥右⌘"). Read by `dw`, which tells the agent that what it
/// shows is out of sight.
let hiddenPath = "\(stateDir)/hud-hidden"

/// Option values, shared by the HUD and the settings card.
let settings = SettingsStore(stateDir: stateDir)

func exists(_ path: String) -> Bool { FileManager.default.fileExists(atPath: path) }
func mtime(_ path: String) -> Date? { (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date }

/// Holds the folder of the walkthrough being recorded (written by `dw start` / `dw record`).
let recordDirPath = "\(stateDir)/record_dir"

/// Add a line to the journal of the walkthrough being recorded, for events only the HUD sees
/// (a feedback button, an answer nobody was waiting for). `dw` writes the other lines.
///
/// Written as `dw`'s `journalTo` (packages/dw/src/record/store.ts) writes: appended in one write, never through a link at
/// Write one line into the walkthrough's timing log (`<state>/timing/hud.tsv`, issue 80).
///
/// Why it exists: `dw timing` measures to the moment the user sees a thing, and `dw` only learns of that moment a
/// poll later. The HUD writes it when it happens. The folder is `dw start`'s: with none (no walkthrough keeps a
/// log) nothing is written, and the HUD never makes it. Called where the bar is first drawn, a page says it
/// rendered, a Note's frame is reported, a card's button is pressed and a message leaves the Mirror.
///
/// @param event - What happened.
/// @param detail - What the HUD says about it, out of its closed list: a title, a question or a message cannot be given.
/// @param at - When it happened (now, unless the caller took the time before it wrote).
func timingMark(_ event: TimingEvent, _ detail: TimingDetail = .none, at: Date = Date()) {
    let folder = "\(stateDir)/timing"
    var isFolder: ObjCBool = false
    guard FileManager.default.fileExists(atPath: folder, isDirectory: &isFolder), isFolder.boolValue else { return }
    _ = SharedFile.append(TimingRule.line(event, detail: detail, at: at), to: "\(folder)/hud.tsv", create: true)
}

/// Leave the mark of a build's first render in the walkthrough's timing log: an empty file `timing/pages/<build>`.
///
/// Why it exists: "the first page" and "次へ → the next page" end when the page of a `dw explain` came on screen.
/// `dw explain` knows its build and reads the mark's time once it returns (`timingPageShown` in packages/dw,
/// which removes the mark); the HUD knows the moment. The mark is made once: a page drawn again (the reader turned back
/// to it) keeps the time of its first drawing. Called by the Explainer for each render report.
///
/// @param buildId - What the report names as its build; a report without one, or with one that is no id, leaves no mark.
func timingPageRendered(_ buildId: String?) {
    guard let name = TimingRule.pageMarkName(buildId) else { return }
    let folder = "\(stateDir)/timing"
    var isFolder: ObjCBool = false
    guard FileManager.default.fileExists(atPath: folder, isDirectory: &isFolder), isFolder.boolValue else { return }
    try? FileManager.default.createDirectory(atPath: "\(folder)/pages", withIntermediateDirectories: false,
                                             attributes: [.posixPermissions: 0o700])
    // Made only when no mark stands there, and never through a link
    let descriptor = open("\(folder)/pages/\(name)", O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    if descriptor >= 0 { close(descriptor) }
}

/// Leave the mark of a build at the moment it is handed to the page's web view: an empty file `timing/pages/<build>.in`.
///
/// Why it exists: `dw timing` splits the drawing of a page out of the `dw explain` that was running. The render mark
/// (`timingPageRendered`) says when the page came on screen; this one says when the HUD gave that build to WebKit.
/// `dw` reads both (`timingPageShown`). With no timing folder (no walkthrough keeps a log) nothing is written and
/// the folder is not made. Called by the Explainer immediately before `loadFileURL`.
///
/// @param buildId - The id embedded in the page; a page without one, or with one that is no id, leaves no mark.
func timingPageHanded(_ buildId: String?) {
    guard let name = TimingRule.handedMarkName(buildId) else { return }
    let folder = "\(stateDir)/timing"
    var isFolder: ObjCBool = false
    guard FileManager.default.fileExists(atPath: folder, isDirectory: &isFolder), isFolder.boolValue else { return }
    try? FileManager.default.createDirectory(atPath: "\(folder)/pages", withIntermediateDirectories: false,
                                             attributes: [.posixPermissions: 0o700])
    // Made only when no mark stands there, and never through a link. The name is `<id>.in` (handedMarkName)
    let descriptor = open("\(folder)/pages/\(name)", O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    if descriptor >= 0 { close(descriptor) }
}

/// Whether a walkthrough is keeping a timing log. The hand-over mark is left only then, so a page shown with no
/// walkthrough does not read its own file for an id nobody will use.
func timingLogIsOpen() -> Bool {
    var isFolder: ObjCBool = false
    return FileManager.default.fileExists(atPath: "\(stateDir)/timing", isDirectory: &isFolder) && isFolder.boolValue
}

/// `journal.md`, and never into a journal the record does not have ({@link SharedFile.append}).
///
/// @param text - The line after its time.
/// @returns False when no walkthrough is recorded or the line could not be written.
@discardableResult
func appendJournal(_ text: String) -> Bool {
    guard let dir = (try? String(contentsOfFile: recordDirPath, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines),
          !dir.isEmpty else { return false }
    let formatter = DateFormatter()
    formatter.dateFormat = "HH:mm:ss"
    return SharedFile.append("- \(formatter.string(from: Date())) \(text)\n", to: "\(dir)/journal.md", create: false)
}

/// Append one JSON object as a line to a bridge file the mod polls.
///
/// @param path - `inboxPath` or `controlPath`; made (0600) when missing.
/// @param object - The record, with a time in milliseconds on a Stop or an inbox line.
/// @returns False when the line could not be written: the caller says so, since the Bridge never sees it.
@discardableResult
func appendLine(_ path: String, _ object: [String: Any]) -> Bool {
    appendedLineEnd(path, object) != nil
}

/// Append one JSON object as a line, as {@link appendLine} does, and say where the line ends in the file.
///
/// Called for the Bridge's inbox by every control whose press goes there: the Bridge names a line by where it
/// ends, in its ack and in its record of a delivery it gave up (issue 126).
///
/// @param path - `inboxPath`; made (0600) when missing.
/// @param object - The record, written with sorted keys.
/// @returns The file's offset right behind the line; nil when the line could not be written.
func appendedLineEnd(_ path: String, _ object: [String: Any]) -> Int? {
    try? FileManager.default.createDirectory(atPath: bridgeDir, withIntermediateDirectories: true)
    // Keep the Mirror's send time. Presses on a Prompt card reach the inbox here too.
    var record = object
    if path == inboxPath && record["at"] == nil { record["at"] = Int(Date().timeIntervalSince1970 * 1000) }
    guard let data = try? JSONSerialization.data(withJSONObject: record, options: [.sortedKeys]),
          let line = String(data: data, encoding: .utf8) else { return nil }
    return SharedFile.appendedThrough(line + "\n", to: path, create: true)
}

/// Grip: dragging it moves the window it sits in (the grip of the bar and of each panel),
/// and the pointer shows an open hand over it.
final class Grip: HoverCursorView {
    override var hoverCursor: NSCursor { .openHand }
    override init(frame: NSRect) {
        super.init(frame: frame)
        uiTerm = .grip
    }
    required init?(coder: NSCoder) { fatalError("not used") }
    /// Called once the drag is over: when the primary button is up after the window server took the drag.
    var onDragEnd: (() -> Void)?
    /// Hands the drag of the window to the window server.
    ///
    /// Why it is a property: the acting check replaces it and moves the window itself, as the window
    /// server's drag moves it, so that no drag starts on the screen of the Mac it runs on.
    var dragWindow: (NSWindow, NSEvent) -> Void = { window, event in window.performDrag(with: event) }
    /// Asks for the primary button every 50 ms from the drag's start until it is up; nil between drags.
    private var releaseWatch: Timer?
    override func mouseDown(with event: NSEvent) {
        if let window { dragWindow(window, event) }
        // NSWindow.h of performWindowDragWithEvent: "The method will return right away, and a mouseUp may not
        // get sent." Its return is the drag's start: the end is the button's release, which the window server
        // tells nobody, so it is asked for. A move of the window with the button up (HUD.windowDidMove) may end
        // the drag first; each surface's end of a drag can run twice
        releaseWatch?.invalidate()
        let watch = Timer(timeInterval: 0.05, repeats: true) { [weak self] timer in
            guard NSEvent.pressedMouseButtons & 1 == 0 else { return }
            timer.invalidate()
            self?.releaseWatch = nil
            self?.onDragEnd?()
        }
        // In the common modes: a timer of the default mode alone waits while AppKit tracks a mouse or a menu
        RunLoop.main.add(watch, forMode: .common)
        releaseWatch = watch
    }
}

/// Prepare the app the HUD lives in and create the HUD.
///
/// Why it exists: the launch has one order (the lock on the state folder, the activation policy, the
/// appearance, the cursor, the activation observer, the HUD, then the main menu), and two programs start a HUD: hud/main.swift,
/// and the acting check, which runs the real HUD inside its own process (hud-tests/acting). Both
/// call this, so a check never tests a HUD started another way.
///
/// @returns The HUD. The caller keeps it for as long as the app runs: the HUD's timers hold it
///   weakly, and a HUD nobody keeps shows its bar once and never refreshes.
///
/// @example
/// ```swift
/// let hud = startHUD()
/// NSApplication.shared.run()
/// ```
func startHUD() -> HUD {
    // Before anything is written: a second HUD on the same state folder ends here
    claimStateFolder()
    let app = NSApplication.shared
    // macOS makes a program active that puts a window up while it launches, when the app in front started it: dw runs in
    // the Terminal of the chat, and the keys the user types there would go to the HUD. So the HUD cannot come to the front
    // before its launch is over (issue 261). Only a check can have finished it by now
    if NSRunningApplication.current.isFinishedLaunching {
        app.setActivationPolicy(.accessory)
    } else {
        app.setActivationPolicy(.prohibited)
        NotificationCenter.default.addObserver(forName: NSApplication.didFinishLaunchingNotification, object: nil, queue: nil) { _ in
            NSApplication.shared.setActivationPolicy(.accessory)
        }
    }
    // Launched from the shell, the HUD inherits default QoS. Give its event loop an app's main
    // thread QoS so the Input box and the input method can exchange replies under load (issue 108).
    // The command-line modes that never show a HUD do not enter startHUD.
    pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0)
    // Dark Aqua for every window, as this Mac runs in Dark Mode
    app.appearance = hudAppearance
    allowCursorInBackground()
    startActivationObserver()
    let hud = HUD()
    installMainMenu(for: hud)
    return hud
}

/// The HUD: status bar, conversation mirror and approval prompt.
///
/// Why it exists: it is the user's window into what the agent is doing, and their controls over it.
/// Created once at launch by {@link startHUD}; timers poll the state files.
final class HUD: NSObject, NSWindowDelegate, NSTextViewDelegate {
    let settingsCard = SettingsCard()
    /// Optional menu bar extra (`NSStatusItem`), enabled via the `bar.menuBarItem` toggle.
    let menuBarItem = MenuBarItemController()
    /// Delivers a system notification when a prompt card is out of sight or unanswered for a while.
    let askNotifier = AskNotifier()
    /// Watches the About window's end ({@link HUD.showAbout}).
    var aboutClosing: NSObjectProtocol? { didSet { oldValue.map(NotificationCenter.default.removeObserver) } }
    /// Seam for notification delivery (tests may override this without touching Notification Center).
    lazy var deliverAskNotification: (AskNotificationPayload) -> Void = { [unowned self] payload in
        self.askNotifier.deliver(payload)
    }

    // Status bar
    let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    let box = NSView()
    let sentenceLabel = SentenceLabel()
    lazy var explainerButton = IconButton(symbol: "book", label: "解説パネルを表示／隠す", target: self, action: #selector(toggleExplainer))
    /// The microphone, left of the Mirror's button while a mode of `voice.mode` is chosen (issue 323).
    lazy var voiceButton = IconButton(symbol: "microphone", label: "声で質問する", target: self, action: #selector(voiceButtonTapped))
    var voiceButtonWidth: NSLayoutConstraint?
    var voiceButtonGap: NSLayoutConstraint?
    /// The microphone, its words and why it is closed (VoiceBar.swift).
    var listening = Listening()
    /// macOS's question about the microphone is open.
    var isAskingForMicrophone = false
    lazy var mirrorButton = IconButton(symbol: "bubble.left.and.text.bubble.right", label: "ミラーを表示／隠す", target: self, action: #selector(toggleMirror))
    lazy var settingsButton = IconButton(symbol: "slider.horizontal.3", label: "設定", target: self, action: #selector(toggleSettings))
    /// Shown only while a question is open: shows or hides the prompt card (see {@link HUD.showAsk}).
    lazy var askButton = IconButton(symbol: "hand.raised", label: "確認の枠を表示／隠す", target: self, action: #selector(showAsk))
    /// Width of {@link HUD.askButton} and its gap to the next button: both zero while no question is open.
    var askButtonWidth: NSLayoutConstraint?
    var askButtonGap: NSLayoutConstraint?
    lazy var stopButton = StopButton(target: self, action: #selector(toggleStop))
    /// Shown in the stop button's place while the walkthrough is not acting (see {@link Activity}).
    let stateBadge = StateBadge()
    /// `"Claude using Mac"` on its plate, left of the stop button while the agent has the Mac (see ActingLabel.swift).
    let actingLabel = ActingLabel.acting()
    /// `"Claude preparing"` on the same plate, at the acting plate's left edge, while the agent prepares
    /// the next stretch of a walkthrough and the Mac is the user's (see {@link Activity.preparing}).
    let preparingLabel = ActingLabel.preparing()
    /// Compact blue ownership pill shown beside the stop button when the agent has the Mac but the
    /// full acting plate cannot show (narrow bar < ~734 pt or plate under display notch).
    let compactActingMark = CompactActingMark()
    /// The trailing end of the bar: the plate with the stop button, or the state badge. It has one
    /// width in every state, so nothing left of it moves when the state changes (see {@link TrailingSlot}).
    let trailingSlot = NSLayoutGuide()
    /// Width of {@link HUD.trailingSlot}: set by {@link HUD.layoutBarForHeight} from the bar's width.
    var slotWidth: NSLayoutConstraint?
    /// Trailing gap from `trailingSlot` to `barResizeHandle` (`-6` normally; wider to keep stop clear of a notch).
    var slotTrailingGap: NSLayoutConstraint?
    /// Gap from `settingsButton` to `divider` (`-12` normally; wider to bridge icon buttons clear of a notch).
    var controlsDividerGap: NSLayoutConstraint?
    /// True while the bar is wide enough for the acting label ({@link TrailingSlot.labelFits}).
    var actingLabelFits = false
    /// Whether the user was told that the agent has the Mac at the last refresh: a change is said to VoiceOver.
    var lastHandoff = false
    /// Pending standalone VoiceOver give-back line held briefly ({@link ActingRule.giveBackDelay}) so
    /// an incoming question (`確認：…`) replaces it instead of cutting it off mid-speech.
    var pendingGiveBack: (line: String, deadline: TimeInterval)?
    var lastActivity: Activity?
    /// Request read at the start of this refresh. Only this request may get an acknowledgment.
    var demonstration: String?
    let caption = Caption()
    /// `busy` of the bridge's state file: true while a turn runs, nil without a bridge.
    var modBusy: Bool?
    /// `turnId` of the running turn in `bridge/state.json` (nil when idle, absent, blank, or without a bridge):
    /// attached to stop records in `control.jsonl` and used to detect a queued turn starting within one refresh.
    var modTurnId: String?
    /// Timestamp (`at`) of the current `modTurnId` in `bridge/state.json`.
    var modTurnStartedAt: Date?
    /// Last `turnId` observed by {@link HUD.currentActivity}.
    var lastActivityTurnId: String?
    /// True when `bridge/state.json` advertises `tools: true` (Bridge writes `bridge/tool-running`).
    var modReportsTools = false
    /// When `.waiting` or `.stopped` last ended a walkthrough stretch (initialized to launch time so
    /// stale `activity-action` / `activity-narration` files from earlier runs never trigger preparing).
    var lastActivityEndedAt: Date? = Date()
    /// When `ActivityRule.step`'s output first diverged from `lastActivity` across `.thinking`/`.other`.
    var activityDiffersSince: Date?
    /// Latest observed `toolRunning` value (`nil` for older Bridge without `tools: true`).
    var lastToolRunning: Bool?
    /// Latest activity shown on `stateBadge`, so narrow-bar `.preparing` updates when tool-running changes.
    var lastBadgeActivity: Activity?
    /// When the narrow-bar `.preparing` badge's raw state first diverged from `lastBadgeActivity` across `.thinking`/`.other`.
    var badgeDiffersSince: Date?
    /// Screen border while the agent has the Mac. Created on first use.
    var screenBorder: NSPanel?
    /// The last image drawn into the Screen border, for reuse on refresh.
    var screenBorderImage: BorderImageKey?
    /// Opacity the border is wanted at: 1 while it shows, 0 otherwise (set by {@link HUD.updateScreenBorder}).
    var borderTarget = 0.0
    /// Opacity the border has now; {@link HUD.stepBorderFade} moves it toward the target.
    var borderOpacity = 0.0
    /// The border shown while a slider of its settings moves (set by {@link HUD.sampleBorder}).
    var borderSample = BorderSample.none
    /// The flashes shown while the slider of `bar.flashStrength` moves ({@link HUD.stepFlashSample}).
    var flashSample = FlashSample()
    /// Value of {@link HUD.actingClock} at the fade's previous step.
    var borderFadeTick: TimeInterval?
    /// Whether the HUD was hidden at the border's previous update: hiding and showing skip the fade.
    var borderHudHidden = false
    /// The clock of the acting UI, in seconds: the border's fade and the acting label read it.
    ///
    /// Why it is a property: the acting check (hud-tests/acting) replaces it and steps it by exact
    /// amounts, so a fade and a rhythm are compared exactly instead of timed on a busy machine.
    var actingClock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    /// Where {@link HUD.announce} sends a line: to VoiceOver, through AppKit.
    ///
    /// Why it is a property: the acting check replaces it, so that a scratch HUD made to "act" tells
    /// nobody that Claude has their Mac, and reads what would have been said.
    lazy var speak: (String) -> Void = { [unowned self] text in
        NSAccessibility.post(element: self.panel, notification: .announcementRequested,
                             userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.high.rawValue])
    }
    /// Bring the Mirror forward on the active Space, activate the HUD app, and make the Mirror key.
    ///
    /// Why it is a property: the acting check replaces it so a scratch HUD never steals focus from the
    /// user's frontmost app during Stop tests, while still recording activation requests.
    lazy var activateMirror: () -> Void = { [unowned self] in
        // Move to the active desktop if open on another Space, then activate the HUD and make Mirror key
        self.mirror.orderFrontOnActiveSpace()
        NSApp.activate(ignoringOtherApps: true)
        self.mirror.makeKeyAndOrderFront(nil)
    }
    /// True while the Mirror is the key window: only then can its Input box have the keyboard.
    ///
    /// Why it is a property: the acting check replaces it, so that it can give the box the keyboard without
    /// activating the scratch HUD, which would take the keyboard from the user's app. Read by
    /// {@link HUD.updateTypingFlag} and {@link HUD.toggleHidden}.
    lazy var mirrorIsKey: () -> Bool = { [unowned self] in self.mirror.isKeyWindow }
    /// Whether the window server reports the Status bar visible: a refresh leaves a visible bar where it is while the
    /// user types (issue 108), and raises one it reports covered.
    ///
    /// Why it is a property: on hosted Macs the window server at times never reports a window of a HUD that just
    /// started as visible, though nothing covers it (issue 168); the acting check's W185 then reads the window list and
    /// stands in for the report.
    lazy var barReportedVisible: () -> Bool = { [unowned self] in self.panel.occlusionState.contains(.visible) }
    /// Mirror visibility consults this on each refresh. The acting check can keep the chat in front without activating it.
    lazy var isClaudeInFront: () -> Bool = { [unowned self] in self.chatWindowIsFrontmost() }
    /// The display notches {@link HUD.refresh} keeps the sentence clear of, and the window that hangs from one in front
    /// of the bar ({@link HUD.textCover}).
    ///
    /// Why they are properties: a VM's display has no notch, so the acting check hands both over (W301).
    lazy var sentenceNotches: () -> [NSRect] = { [unowned self] in self.notchRects() }
    lazy var sentenceCover: () -> NSRect? = { [unowned self] in self.textCover() }
    /// When the draft in the Mirror's input lost the keyboard, on {@link HUD.actingClock} (issue 77).
    var draftClock = DraftClock()
    /// When each modifier now set with no key down was first seen so ({@link healStuckModifiers}).
    var stuckModifiersSince: [ChordModifier: TimeInterval] = [:]
    /// False switches the watch for a modifier left set off: the Mirror's pointer check leaves one set on purpose.
    var healsStuckModifiers = true
    /// When a release of the watch did not take (uptime): the watch rests for a minute after it, so that a Mac that
    /// lets this process post no events does not fill the log.
    var stuckReleaseFailedAt: TimeInterval?
    /// What that draft does now: `typing`, the bar's line and the Mirror button's dot follow it. Set by
    /// {@link HUD.updateTypingFlag}.
    var draftHold: DraftHold = .none
    /// When the walkthrough was last seen acting, since the last wait or stop: the state holds for a
    /// moment after that, and other work after the hold is preparing (see {@link ActivityRule.step}).
    var lastPerformingAt: Date?
    /// The input the user gave last, until the agent has reacted to it (see Pending.swift).
    var pendingInput: PendingInput?
    /// Distinguish presses even when their labels match. Card answers use the card id instead.
    var pendingPressID: UInt64 = 0
    /// Preserve ownership of a retry after the six-second failure notice disappears.
    var latestPress: AskNotificationRule.InputID?
    /// The inputs whose lines this HUD wrote into the Bridge's inbox, oldest first, twenty at most. When the Bridge
    /// gives a delivery up, its record names where the line ends, and this says which input that was
    /// ({@link HUD.noteFailedDeliveries}). Filled by {@link HUD.rememberSent}.
    var sentInputs: [SentInput] = []
    /// The presses on the Explain button whose pages are not there yet ({@link HUD.updateExplaining}).
    var explainRequests: [ExplainRequest] = []
    /// When `bridge/inbox-failed.json` was written, as it was read last: it is read again only once it changed.
    var failedRecordSeen: Date?
    /// A delivery the Bridge gave up, for the 6 s the bar says so: the input's words, and when it was noticed.
    var notDeliveredNotice: (text: String, at: Date)?
    /// Thin progress line along the bottom of the bar while an input is on its way.
    let pendingBar = CALayer()
    let divider = NSView()
    let barResizeHandle = BarResizeHandle()
    let barTopHandle = EdgeResizeHandle([.top])
    let barBottomHandle = EdgeResizeHandle([.bottom])
    /// True while the pointer shows a resize cursor set by the bar's polling (see updateClickThrough).
    var barEdgeHovered = false
    /// True while the pointer shows the resize cursor of a panel's border (see {@link HUD.updateEdgeCursor}).
    var panelEdgeHovered = false
    /// Height constraints of the bar's controls (buttons, then the divider), adjusted to the bar's height.
    var barControlHeights: [NSLayoutConstraint] = []
    let barGrip = Grip()
    let barGripMark = NSTextField(labelWithString: "⠿")
    /// Container of the bar's backdrop (`barMaterial` or `barGlass`) and `box`.
    let barContent = NSView()
    /// Material under the bar's tint: it blurs what the bar covers (see {@link makeHUDMaterial}).
    let barMaterial = makeHUDMaterial(cornerRadius: 14)
    /// Optional Liquid Glass view when `bar.liquidGlass` is on.
    var barGlass: NSGlassEffectView?
    /// True while the bar is currently backed by `barGlass` rather than `barMaterial`.
    var barUsesGlass = false
    /// Symbol before the status line (stopped, typing, a press on its way); empty for the agent's narration.
    let sentenceIcon = NSImageView()
    var sentenceIconWidth: NSLayoutConstraint?
    var sentenceIconGap: NSLayoutConstraint?
    /// Read the sentence and its age as one snapshot. The acting check can replace the file before refresh returns.
    var readStatus = { readFileSnapshot(statusPath) }
    /// The sentence last shown, after a newline became two spaces, without the age mark.
    var lastSentence = ""
    private var lastTypingHold: DraftHold?
    var lastMark = ""
    var lastSymbol: String?
    /// False until the first sentence has been shown. That line fades and does not flash.
    var shownOnce = false
    var lastMode = ""
    /// The open card's line, with that card's id. `updateAsk` keeps it. `refresh` reads it and does not read `ask.json` again.
    var askBarLine: (id: String, line: String, announced: Bool)?
    var positioned = false
    /// True while the bar is shown in Default Layout because its saved frame is off every screen
    /// (`placeStatusBar`) and nothing has saved it since: its files still hold that frame.
    var barShownForSavedFrameOffScreen = false
    /// True while the bar is tracking Default Layout (placed by Default Layout, reset, or dragged into it):
    /// a change of screens (`didChangeScreenParametersNotification`) recomputes Default Layout for the new
    /// display instead of leaving the bar at its old frame.
    var barInDefaultLayout = false
    /// Suppresses `windowDidMove` writes while the HUD itself repositions the bar or the mirror.
    var suppressBarMoveSave = false
    var suppressMirrorMoveSave = false
    /// True at a launch whose copies into `layout-before/` failed: placing the bar then writes none of its
    /// files, so the copies the next launch makes are the frames an earlier version saved.
    var framesOwed = false
    /// What the last `layout.json` said, with whether the bar was in the layout then: a difference
    /// means the file is written again ({@link HUD.writeLayoutFile}).
    var layoutWritten: LayoutRecord?
    /// When the status line began to say what Default Layout did (applied at this first launch, or turned
    /// off), on the HUD's clock, the time `status.txt` was last written then, and which of the two: a
    /// narration written after it takes the line back sooner ({@link HUD.layoutNoticeLine}).
    var layoutNotice: (since: TimeInterval, statusStamp: Date?, askStamp: Date?, kind: LayoutNotice)?
    /// A failed restore leaves the bar outside Default Layout. Keep 解除 available independently
    /// of the layout checkmark until a restore or a fresh application succeeds.
    private var layoutRestorePending: Bool { exists(layoutRestorePendingPath) }
    /// Active surface-move animation count: > 0 while a chosen layout moves the surfaces so the prompt
    /// card's own placing waits and `windowDidMove` does not mistake a step of the move for a drag.
    private var movingSurfacesCount = 0
    var isMovingSurfaces: Bool { movingSurfacesCount > 0 }
    /// True when the screens changed while the surfaces moved: {@link HUD.screenParametersChanged} runs
    /// once the move is over, on the frames the move left. Read by the acting check.
    private(set) var screensChangedDuringMove = false

    // Mirror
    // Not .nonactivatingPanel: clicking the mirror must make the HUD the frontmost app, or dictation tools
    // (which insert into the frontmost app's focused element) cannot reach the message box
    let mirror = KeyablePanel(contentRect: .zero, styleMask: [.borderless], backing: .buffered, defer: false)
    let mirrorTitle = NSTextField(labelWithString: "⠿ \(AgentIdentity.app)")
    let mirrorRoot = NSView()
    /// Material under the conversation and the mirror's colour over it (see {@link HUD.applyMirrorOpacity}).
    let mirrorMaterial = makeHUDMaterial(cornerRadius: surfaceCornerRadius)
    let mirrorTint = NSView()
    let mirrorGrip = Grip()
    lazy var mirrorCloseButton = IconButton(symbol: "xmark", label: "ミラーを閉じる", pointSize: 12, target: self, action: #selector(closeMirror))
    let mirrorResizeHandles: [EdgeResizeHandle] = [
        EdgeResizeHandle([.left]), EdgeResizeHandle([.right]), EdgeResizeHandle([.top]), EdgeResizeHandle([.bottom]),
        EdgeResizeHandle([.left, .top]), EdgeResizeHandle([.right, .top]), EdgeResizeHandle([.left, .bottom]), EdgeResizeHandle([.right, .bottom]),
    ]
    let mirrorStateLabel = NSTextField(labelWithString: "")
    let scroll = NSScrollView()
    let textView = FeedTextView()
    /// The Mirror's Input box: a native text box under the conversation, in both modes of the Mirror
    /// (see InputBox.swift). Wired by {@link HUD.buildMirror}.
    let inputBox = InputBox()
    lazy var mirrorZoomIn = IconButton(symbol: "plus", label: "文字を大きく", pointSize: 12, target: self, action: #selector(zoomInTapped))
    lazy var mirrorZoomOut = IconButton(symbol: "minus", label: "文字を小さく", pointSize: 12, target: self, action: #selector(zoomOutTapped))
    let mirrorZoomLabel = NSTextField(labelWithString: "")
    var feedStamp: Date?
    /// The Mirror's page: the conversation drawn the way Claude Code's terminal draws it (see
    /// MirrorPage.swift). It takes the place of the feed whenever the page and the Bridge's Transcript
    /// are both there.
    let mirrorPage = MirrorPage()
    let answers = Answers()
    let answerPreparingButton = AnswerButton()
    let answerArrivedButton = AnswerButton()
    let answerButtons = NSStackView()
    /// The room between {@link HUD.answerButtons} and the button on their right ({@link HUD.updateAnswersGap}).
    var answersGap: NSLayoutConstraint?
    let wholeLineButton = NSButton()
    let wholeLine = NSPanel(contentRect:.zero, styleMask:[.borderless,.nonactivatingPanel], backing:.buffered,defer:true)
    let wholeLineLabel = NSTextField(wrappingLabelWithString:"")
    var wholeHover: Date?
    var wholePinned = false
    var wholePlacement: (bar: NSRect, anchor: NSRect, bounds: NSRect)?
    let askAnswerLine = NSButton()
    /// The app the user came from when the Input box took the keyboard: it gets the keyboard back.
    var mirrorPreviousApp: NSRunningApplication?
    /// Keys of long tool entries the user expanded (like an open <details>), kept while the HUD runs.
    var expandedEntries = Set<String>()
    var zoom: CGFloat { CGFloat(settings.value("mirror.zoom")) }

    // Explainer (dw explain): long-form pages, see Explainer.swift
    let explainer = Explainer()
    // Note (dw note): a short explanation beside what it explains, see Note.swift
    let notePanel = NotePanel()
    // Code previews: the code a link on an explainer page points at, beside the explainer, see CodePreview.swift
    let codePreviews = CodePreviews()
    // Reading feedback, see Reading.swift: what was read, the sounds that answer it, the layer that celebrates it
    let reading = ReadingStore()
    let sounds = SoundPlayer()
    let effects = Effects()
    // Key display (dw press, dw keycast): the keys the walkthrough sends, see KeyCast.swift
    let keyDisplay = KeyDisplay()
    // UI term label (show UI term on hover): the name of the part under the pointer, see UITermLabel.swift
    let uiTermLabel = UITermLabel()

    // Approval prompt (dw ask)
    let askPanel = AskPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    let askLabel = NSTextField(wrappingLabelWithString: "")
    /// Writes a reading card's sentence out while the setting is on (issue 324).
    lazy var askWriter = LabelWriter(askLabel)
    /// Symbol before the question (a question mark, a raised hand); hidden when `dw` gave another icon.
    let askIcon = NSImageView()
    /// The question as the session is told about it: its icon as text, then the words.
    var askQuestion = ""
    let askOK = CapsuleButton(style: .primary)
    let askNo = CapsuleButton(style: .secondary)
    /// Feedback buttons of the current question (`--button`): a press sends its label to the agent and leaves the question open.
    let askExtras = NSStackView()
    var askExtraLabels: [String] = []
    /// Tags of the feedback buttons pressed less than 4 s ago: they stay disabled until their own timer
    /// re-enables them, whatever the card's parking does meanwhile.
    var askFeedbackCooling = Set<Int>()
    /// The place of what the open card explains (`dw ask --anchor`), nil when it names none.
    var askAnchor: NSRect?
    /// True while the open reading card is for the Explainer's page (`"page": true` in ask.json).
    var askIsForPage = false
    /// The card whose page the HUD has brought in front, or found there: once a card ({@link HUD.bringPageForCard}). The
    /// page is lit from then on.
    var askPageCameFor = ""
    /// When the Explainer was last seen on another Space than the user's, on the acting UI's clock.
    var pageAwayAt = -TimeInterval.infinity
    /// Seconds since the user last pressed a key, clicked, dragged or scrolled, in any app; 0 while a button is held. The
    /// acting check answers for itself.
    var secondsSinceInput: () -> TimeInterval = {
        NSEvent.pressedMouseButtons != 0 ? 0 : [CGEventType.keyDown, .leftMouseDown, .rightMouseDown, .leftMouseDragged, .scrollWheel]
            .map { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) }.min() ?? 0
    }
    /// Enter as a press on 次へ.
    let enterNext = EnterNext()
    /// The user presses the keys of a new shortcut in the settings card ({@link ShortcutRecorder}): they are the recorder's.
    var isRecordingShortcut = false
    /// The dark layer around what a card or a Note explains.
    let dimming = Dimming()
    /// Words beside what they are about, and the Guide pointer (issue 319).
    let annotations = AnnotationStage()
    /// What the user asks beside the work, and the field they ask it in (issue 320).
    let side = SideQuestions()
    /// The card's background: dragging moves the prompt; clicking a parked strip opens it in full.
    let askGrip = AskGrip()
    let askGripMark = NSTextField(labelWithString: "⠿")
    /// Size the card needs for the current question (see `layoutAsk`).
    var askSize = NSSize(width: 420, height: 58)
    var askID = ""
    /// The icon `dw` gave the open question: "🙋" for a hand-over (read this, do this), "❓" for an approval.
    var askIconText = "❓"
    /// True while the open question is a reading card (`dw wait-user --read`, `"read": true` in ask.json),
    /// whose second answer is a pause. Read by {@link HUD.answerAsk} for the message of a late answer.
    var askIsReadingCard = false
    var askStamp: Date?
    /// Origin the HUD last gave the prompt: a different origin later means the user dragged it.
    var askPlacedOrigin: NSPoint?
    /// Last saved `ask-position` that resolved to an unparked card on screen: if a taller question arrives
    /// for that same saved origin and pushes its top edge above the screen, it grows downward under the
    /// usable top instead of suddenly parking at the top edge.
    var askUnparkedOrigin: NSPoint?
    /// True while the saved prompt position is parked partly off-screen at an edge.
    var askParked = false
    /// True while a prompt parked off-screen is shown in full because the pointer is on it.
    var askRevealed = false
    /// True while a parked prompt was explicitly opened (strip click or bar hand button) and stays open.
    var askPinnedOpen = false
    /// False from the moment the user drags the prompt until the pointer has left it once.
    var askRevealArmed = true
    /// True while the card is behind the explainer because the user clicked the explainer (see {@link HUD.tuckAsk}).
    var askTucked = false
    /// True while the card is on a desktop the user called it to with the hand button, away from the
    /// page it asks about (see {@link HUD.showAsk}).
    var askSummoned = false
    /// True while the user has put the card away with the hand button: it stays off every desktop
    /// until the button is pressed again or another question arrives (see {@link HUD.showAsk}).
    var askPutAway = false
    /// When the current question arrived (for unanswered notification timing).
    var askArrivedAt: Date?
    /// When a card that `dw` had replaced was last pressed (nil = the last press was on the open card):
    /// presses within one double-click interval of it are passed over ({@link AskNotificationRule.ignoresPress}).
    var askReplacedCardPressedAt: Date?
    /// A new card may be answered while an earlier answer still waits for a writable inbox.
    lazy var askAnswersOut: [AskAnswerOut] = AskAnswerOut.recovered()
    /// When the current question was first observed continuously out of sight (nil while in sight).
    var askOutOfSightSince: Date?
    /// Id of the question for which a system notification was already delivered (at most one per question).
    var askNotifiedID: String?

    /// Control-Option-Command-S stops the agent: while the agent moves the pointer, aiming at a
    /// button is hard; a key works wherever the pointer is. Moved off `⌃⌥⌘.` (HIG Increase screen contrast).
    let stopHotKey = HotKey(id: 1, keyCode: Shortcut.stop.keyCode, modifiers: Shortcut.stop.modifiers)
    /// Command-C over the explainer, the note or a code preview, registered only while it would copy something there
    /// (see {@link HUD.updateCopyHotKey}).
    let copyHotKey = HotKey(id: 2, keyCode: kVK_ANSI_C, modifiers: cmdKey)
    /// Sees clicks in other apps: a selection left behind in a page is no longer what Command-C means.
    let copyClickWatcher = OutsideClickWatcher()
    /// Sees another app coming to the front: Command-C there is that app's, whatever a release outside a
    /// code preview gave its selection (see {@link HUD.anotherAppActivated}).
    let copyActivationWatcher = AppActivationWatcher()
    /// Sees pointer moves across the screen so the Status bar drops click-through on arrival (issue 8).
    let pointerMoveWatcher = PointerMoveWatcher()
    /// Hide and show the whole HUD with the keys of the "hud.toggleKey" setting: the chord while the
    /// setting is modifier keys alone, the hot key while it is a key with modifiers (see {@link HUD.applyToggleKey}).
    let toggleChord = ModifierChord()
    let toggleHotKey = HotKey(id: 3, keyCode: kVK_ANSI_H, modifiers: controlKey | optionKey | cmdKey)
    /// Summon the Mirror on the active Space with its message box focused (`mirror.summonKey`, default `⌃⌥⌘M`).
    let summonMirrorChord = ModifierChord()
    let summonMirrorHotKey = HotKey(id: 4, keyCode: Shortcut.summonMirrorDefault.keyCode, modifiers: Shortcut.summonMirrorDefault.modifiers)

    /// When the owning agent process was first seen missing (nil while it is alive).
    var ownerGoneSince: Date?

    var barMode: BarMode { isStopOn() ? .stopped : (exists(typingPath) ? .typing : .running) }
    var mode: String { barMode.rawValue }
    private var displayedStopPending = false
    var stopPending: Bool {
        guard isStopOn() else { return false }
        // A prepared step still needs Stop after the agent turn ends, even if the Bridge has acknowledged it.
        return preparedStepIsActing() || (pendingInput?.route == .stop && pendingInput?.delivered == nil && modBusy == true)
    }

    override init() {
        super.init()
        // Hold an exclusive lock on the state folder from the `.kept` check through the `.applied` mark
        // so two HUDs starting at once cannot both pass `.kept` and overwrite the original frames
        var layoutLockFD = settings.value("layout.applied") < 0.5 ? acquireLayoutLock() : nil
        defer { releaseLayoutLock(layoutLockFD) }
        // Re-read settings.json under the lock in case a concurrent HUD finished first launch while we waited
        if layoutLockFD != nil { settings.reload() }
        let needsFirstLaunch = settings.value("layout.applied") < 0.5
        // Before anything is placed (placing the bar may write its files): the first launch of a HUD with
        // layouts keeps the frames an earlier version saved, as that version left them
        let framesKept: Bool
        if !needsFirstLaunch {
            framesKept = false
        } else if layoutLockFD == nil {
            FileHandle.standardError.write("desktop-walkthrough HUD: Default Layout was not applied: \(layoutLockPath) could not be locked; the next launch tries again\n".data(using: .utf8)!)
            framesKept = false
        } else {
            framesKept = keepFramesBeforeLayout()
        }
        // While the copies are owed (they failed), the launch writes no frame: the next try copies the earlier ones
        framesOwed = needsFirstLaunch && !framesKept
        buildStatusBar()
        // Every surface is placed and clamped inside the usable frame: in Default Layout, under the bar
        explainer.usableFrame = { [unowned self] in self.usableFrame(of: $0) }
        explainer.barFrame = { [unowned self] in self.panel.frame }
        explainer.barInLayout = { [unowned self] in self.isInDefaultLayout }
        // On a warm resume, start loading the visible page while the Mirror and Prompt card are built.
        // The saved frame needs the bar above. The first refresh below still decides visibility.
        let loadBeforeMirror = !needsFirstLaunch && settings.isOn("explain.visible") && exists(explainIndexPath)
        if loadBeforeMirror { explainer.attach() }
        buildMirror()
        restoreMirrorDraft()
        buildAskPanel()
        notePanel.usableFrame = { [unowned self] in self.usableFrame(of: $0) }
        notePanel.barFrame = { [unowned self] in self.panel.frame }
        notePanel.barInLayout = { [unowned self] in self.isInDefaultLayout }
        codePreviews.usableFrame = { [unowned self] in self.usableFrame(of: $0) }
        keyDisplay.usableFrame = { [unowned self] in self.usableFrame(of: $0) }
        uiTermLabel.usableFrame = { [unowned self] in self.usableFrame(of: $0) }
        uiTermLabel.finder.menuBarIcon = { [weak self] in self?.menuBarItem.button }
        uiTermLabel.apply(isOn: settings.isOn(UITermRule.setting))
        if !loadBeforeMirror { explainer.attach() }
        // A click in the explainer puts it over the prompt card too
        explainer.panel.onMouseDown = { [weak self] in self?.tuckAsk() }
        notePanel.attach()
        for (key, code) in zip(enterNext.keys, [kVK_Return, kVK_ANSI_KeypadEnter]) { key.onPress = { [weak self] in self?.enterPressed(code) } }
        dimming.clock = { [unowned self] in self.actingClock() }
        dimming.explainer = explainer.panel
        dimming.mirror = mirror
        notePanel.onReopen = { [weak self] in self?.dimming.tracker.begin(note: $0) }
        codePreviews.attach(to: explainer)
        codePreviews.attach(to: notePanel)
        // What a copy button of a code preview did is said the way the bar says its changes
        codePreviews.announce = { [weak self] in self?.announce($0) }
        effects.attach()
        startReading()
        startExplaining()
        settings.actions["explain.reset"] = { [weak self] in
            self?.explainer.resetFrame()
            self?.codePreviews.forgetReaderSize()
        }
        settings.actions["ask.reset"] = { [weak self] in self?.resetAskPosition() }
        settings.actions["mirror.reset"] = { [weak self] in self?.resetMirrorFrame() }
        settings.actions["bar.reset"] = { [weak self] in self?.resetBarFrame() }
        settings.actions["hud.about"] = { [weak self] in self?.showAbout() }
        settings.actions["hud.quit"] = { [weak self] in self?.quitByUser() }
        // The `Layout` menu: choosing Default Layout applies it, its last item turns it off, and the row names it
        // while the bar is in it
        settings.actions["layout.name"] = { [weak self] in self?.chooseLayout() }
        settings.actions["layout.name.off"] = { [weak self] in self?.turnOffLayout() }
        for id in ["border.width", "border.glowStrength"] { settings.actions[id] = { [weak self] in self?.sampleBorder() } }
        settings.retryOff["layout.name"] = { [weak self] in self?.layoutRestorePending == true }
        settings.current["layout.name"] = { [weak self] in self?.isInDefaultLayout == true ? 0 : nil }
        NotificationCenter.default.addObserver(forName: SettingsStore.changed, object: settings, queue: .main) { [weak self] note in
            if let id = note.userInfo?["id"] as? String { self?.applySetting(id) }
        }
        // The shortcut only ever stops (or re-sends an unacknowledged stop): pressing it again must not clear a stop by accident
        stopHotKey.onPress = { [weak self] in
            self?.requestStop()
        }
        stopHotKey.setEnabled(settings.isOn("stop.hotkey"))
        startCopyShortcut()
        // A HUD starts in sight, whatever the last one was; drop any stale `place.json` left for an earlier HUD
        try? FileManager.default.removeItem(atPath: hiddenPath)
        try? FileManager.default.removeItem(atPath: placeRequestPath)
        toggleHotKey.onPress = { [weak self] in self?.toggleHidden() }
        toggleChord.onPress = { [weak self] in self?.toggleHidden() }
        applyToggleKey()
        summonMirrorHotKey.onPress = { [weak self] in self?.summonMirror() }
        summonMirrorChord.onPress = { [weak self] in self?.summonMirror() }
        applySummonMirrorKey()
        answers.sound = { [weak self] name in self?.sounds.play(name) }
        mirrorPage.onAnswer = { [weak self] message in
            guard let self else { return }
            self.answers.receive(message, hud: self)
        }
        askNotifier.onAnswer = { [weak self] id, answer in
            if id.hasPrefix("answer:") { self?.showNotifiedAnswer(id); return }
            guard let self, self.askID == id else { return }
            self.answerAsk(answer)
        }
        askNotifier.onReveal = { [weak self] id in
            // The press brings the HUD to the front, and the card takes no keys
            defer { self?.giveFocusBackAfterNotification() }
            if id.hasPrefix("answer:") { self?.showNotifiedAnswer(id); return }
            guard let self, self.askID == id else { return }
            self.revealAskOnActiveSpace()
        }
        // While the user records new keys the current ones must reach the recorder, not act
        NotificationCenter.default.addObserver(forName: ShortcutRecorder.recordingChanged, object: nil, queue: .main) { [weak self] note in
            guard let self else { return }
            self.isRecordingShortcut = (note.userInfo?["recording"] as? Bool) == true
            if self.isRecordingShortcut {
                self.toggleHotKey.setEnabled(false)
                self.toggleChord.setEnabled(false)
                self.summonMirrorHotKey.setEnabled(false)
                self.summonMirrorChord.setEnabled(false)
                self.side.hotKey.setEnabled(false)
                self.side.chord.setEnabled(false)
            } else {
                self.applyToggleKey()
                self.applySummonMirrorKey()
                self.applyAskKey()
            }
        }
        startAnnotations()
        startSideQuestions()
        startListening()
        settingsCard.attach(to: self)
        menuBarItem.attach(to: self)
        // Reduce transparency: follow it as it changes
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,
                                                          object: nil, queue: .main) { [weak self] _ in self?.applyDisplayOptions() }
        // Follow display connect/disconnect, arrangement and scaling changes while the HUD runs
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification,
                                               object: nil, queue: .main) { [weak self] _ in self?.screenParametersChanged() }
        Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in self?.refresh() }
        Timer.scheduledTimer(withTimeInterval: 0.03, repeats: true) { [weak self] _ in
            self?.updateClickThrough()
            self?.updatePending()
            self?.updateCopyHotKey()
            self?.updateKeyDisplay()
            self?.stepBorderFade()
            self?.stepFlashSample()
            self?.updateEnterNext()
            self?.followSurfacesWithDimming()
            self?.dimming.step()
            self?.updateActingLabel()
            self?.flushPendingGiveBack()
            self?.codePreviews.tick()
            self?.updateAnnotations()
            self?.updateSideQuestion()
            self?.uiTermLabel.step(isHidden: hudHidden)
        }
        // While a slider is held AppKit runs the run loop in its event tracking mode, where the timers above stand still
        RunLoop.main.add(Timer(timeInterval: 0.03, repeats: true) { [weak self] _ in
            self?.stepBorderFade()
            self?.stepFlashSample()
        }, forMode: .eventTracking)
        // Update Status bar click-through on every pointer move as well; the 0.03 s timer stays for
        // non-pointer changes (bar moves, resizes, buttons showing or hiding under a still pointer)
        startBarPointerMonitor()
        Timer.scheduledTimer(withTimeInterval: 0.4, repeats: true) { [weak self] _ in self?.reloadFeed(force: false) }
        Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in self?.updateTypingFlag() }
        // Every surface is built: the first launch of a HUD with layouts puts them in Default Layout once
        let firstLaunchApplied = applyLayoutAtFirstLaunch(framesKept: framesKept)
        releaseLayoutLock(layoutLockFD)
        layoutLockFD = nil
        // A bar shown in Default Layout at launch (e.g. its saved frame is off every screen, or it was saved
        // in Default Layout on another display) also clears other surfaces out from under it
        if isInDefaultLayout && !firstLaunchApplied {
            clearSurfaces(of: panel.frame, movingBar: false, animated: false,
                          persist: !barShownForSavedFrameOffScreen && !framesOwed) { _ in }
        }
        try? FileManager.default.createDirectory(atPath: bridgeDir, withIntermediateDirectories: true)
        try? "\(ProcessInfo.processInfo.processIdentifier)".write(toFile: pidPath, atomically: true, encoding: .utf8)
        // Before the first heartbeat, which `dw start` waits for: a `dw stage` right after it reads this HUD's file
        writeLayoutFile()
        Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in self?.housekeeping() }
        housekeeping()
        refresh()
        // The bar says what happens from here on: the moment "the HUD is on screen" is measured to (issue 80)
        timingMark(.hudShown)
        reloadFeed(force: true)
    }

    // MARK: settings

    /// React to a changed option; called for every change, whichever control made it.
    func applySetting(_ id: String) {
        switch id {
        case "explain.visible": explainer.updateVisibility()
        case "explain.floating": explainer.applyLevel()
        case "border.performing", "border.width", "border.glowStrength": updateScreenBorder()
        case "bar.flashStrength":
            flashSample.isDue = true
            stepFlashSample()
        case "explain.dimming", "explain.dimmingDepth": updateDimming()
        case "bar.shimmer": applyActingLabelLook()
        case VoiceRule.setting:
            if settings.value(id) > 0 { showVoiceNotice(VoiceRule.whatIsSent) }
            updateListening()
        case "explain.zoom":
            explainer.applyZoom()
            codePreviews.applyZoom()
        case "explain.codePreview": codePreviews.settingChanged()
        case "mirror.visible": updateMirrorVisibility()
        case "mirror.fold": reloadFeed(force: true, keepScroll: true)
        case "mirror.zoom":
            updateZoomLabel()
            inputBox.applyZoom()
            // Taller lines need a taller Mirror: it grows downward when it is too low for them
            holdMirrorLeastHeight()
            reloadFeed(force: true, keepScroll: true)
        case "mirror.opacity": applyMirrorOpacity()
        case "bar.opacity": applyBarColor()
        case "bar.menuBarItem": menuBarItem.syncVisibility()
        case "bar.liquidGlass": applyBarMaterial()
        case "ask.notify": if !settings.isOn(id), !askID.isEmpty { askNotifier.cancel(askID: askID) }
        case "stop.hotkey":
            stopHotKey.setEnabled(settings.isOn(id))
            // A shortcut change leaves the sentence and activity intact, so refresh both hints here.
            stopButton.setStopped(lastMode == "stopped", pending: displayedStopPending)
            if let lastBadgeActivity { stateBadge.show(lastBadgeActivity) }
            layoutBarForHeight()
        case "hud.toggleKey": applyToggleKey()
        case "mirror.summonKey": applySummonMirrorKey()
        case "side.askKey": applyAskKey()
        case "reading.marks", "reading.dim": applyReadingOptions()
        case "keycast.show": if !settings.isOn(id) { keyDisplay.hide() }
        case UITermRule.setting: uiTermLabel.apply(isOn: settings.isOn(id))
        default: break
        }
    }

    /// Redraw the surfaces that follow Reduce transparency ({@link DisplayOptions}).
    /// Called whenever the user changes an accessibility display setting.
    func applyDisplayOptions() {
        applyBarMaterial()
        applyBarColor()
        applyMirrorOpacity()
        applyAskLook()
        settingsCard.applyLook()
        updateScreenBorder()
    }

    /// Hand the key display what `dw` wrote since the last tick, with the bar's place so that its
    /// lines never cover the status line. Called by the fast timer.
    func updateKeyDisplay() {
        keyDisplay.poll(avoiding: panel.isVisible && panel.alphaValue > 0 ? panel.frame : nil)
    }

    @objc func toggleSettings() {
        settingsCard.toggle()
        settingsButton.isActive = settingsCard.isOpen
    }

    // MARK: hide and show

    /// Put the shortcut that hides and shows the HUD to work with the keys of the "hud.toggleKey"
    /// setting: modifier keys alone are watched as a chord, a key with modifiers is a hot key, and
    /// "なし" (no shortcut) is neither. Called at launch, when the setting changes and when a
    /// recording of new keys ends.
    func applyToggleKey() {
        let shortcut = Shortcut(packed: settings.value("hud.toggleKey"))
        let chord = shortcut.flatMap { $0.isModifiersOnly ? $0 : nil }
        let key = shortcut.flatMap { $0.isModifiersOnly ? nil : $0 }
        toggleChord.setKeys(chord?.modifiers ?? 0)
        toggleChord.setEnabled(chord != nil)
        if let key { toggleHotKey.setKeys(keyCode: key.keyCode, modifiers: key.modifiers) }
        toggleHotKey.setEnabled(key != nil)
        // Keys the system refuses are not kept: the setting then says what is true, no shortcut
        if key != nil, !toggleHotKey.isEnabled { settings.set("hud.toggleKey", 0) }
    }

    /// Put the shortcut that summons the Mirror and focuses its message box (`mirror.summonKey`)
    /// to work as a modifier chord or a Carbon hot key, or neither when cleared.
    func applySummonMirrorKey() {
        let shortcut = Shortcut(packed: settings.value("mirror.summonKey"))
        let chord = shortcut.flatMap { $0.isModifiersOnly ? $0 : nil }
        let key = shortcut.flatMap { $0.isModifiersOnly ? nil : $0 }
        summonMirrorChord.setKeys(chord?.modifiers ?? 0)
        summonMirrorChord.setEnabled(chord != nil)
        if let key { summonMirrorHotKey.setKeys(keyCode: key.keyCode, modifiers: key.modifiers) }
        summonMirrorHotKey.setEnabled(key != nil)
        // Keys the system refuses are not kept: the setting then says what is true, no shortcut
        if key != nil, !summonMirrorHotKey.isEnabled { settings.set("mirror.summonKey", 0) }
    }

    /// Hide every surface of the HUD, or bring them back as they were.
    ///
    /// Why it exists: the HUD lies over whatever the user works on, all day. For a screenshot, a call
    /// or a quiet moment they take it off the screen without quitting it. The surfaces are concealed,
    /// not closed ({@link NSWindow.setConcealed}): each keeps its desktop, its place and what it
    /// showed, the agent's commands keep working and the stop shortcut still stops. Only the same
    /// keys bring a hidden HUD back; `dw` tells the agent that it is hidden ({@link hiddenPath}).
    /// Called by {@link HUD.toggleChord} and {@link HUD.toggleHotKey}.
    func toggleHidden() {
        hudHidden.toggle()
        if hudHidden {
            pendingGiveBack = nil
            let keys = Shortcut(packed: settings.value("hud.toggleKey"))?.display ?? ""
            try? keys.write(toFile: hiddenPath, atomically: true, encoding: .utf8)
            settingsCard.dismiss()
            closeAbout()
            effects.hide()
            keyDisplay.hide()
            // An Input box left focused would take the user's typing unseen
            // An open Question field too, and it holds the agent back. Opened from the Mirror, it gives the keyboard back to it
            let wasAsking = side.field.isOpen
            side.field.close(keepsText: true)
            if mirrorIsKey() || wasAsking && NSApp.isActive { returnMirrorFocus() }
            // Clear typing flag synchronously before refresh() so mode updates cleanly while hidden
            updateTypingFlag()
            // Nothing looks at the bar's edges and the panels' borders now until the pointer moves: their resize cursor would stay
            if barEdgeHovered || panelEdgeHovered {
                barEdgeHovered = false
                panelEdgeHovered = false
                NSCursor.arrow.set()
            }
        } else {
            try? FileManager.default.removeItem(atPath: hiddenPath)
        }
        // Every surface conceals or shows itself in its own refresh
        refresh()
        announce(hudHidden ? "HUD を隠しました" : "HUD を表示しました")
    }

    // MARK: stop and lifecycle

    /// Stop: the mod aborts the running turn; the flag file also stops the agent's shell helpers,
    /// opens the Mirror if closed, and focuses its Input box unless concealed.
    /// Pressed again while the turn still runs and nothing acknowledged the first stop, it re-sends
    /// the stop line and applies the same Mirror open/focus plan; once the turn is idle or the stop
    /// was acknowledged, it clears the red state without force-focusing the Mirror (sending a message
    /// clears it too).
    @objc func toggleStop() {
        performStop(trigger: .button)
    }

    /// Stop-only trigger for the global shortcut and Mirror Esc: stops the running turn or re-sends
    /// an unacknowledged stop while the turn still runs, and never clears a stop.
    func requestStop() {
        performStop(trigger: .stopOnly)
    }

    /// Execute a stop, stop re-send, or resume based on fresh bridge state and delivery progress.
    ///
    /// @param trigger - Whether the request came from the Stop/解除 button or a stop-only shortcut.
    private func performStop(trigger: StopTrigger) {
        // The Bridge compares the press time with the Prompt time, even after a wait for stop.lock.
        let sentAt = Date()
        // Refresh bridge state and delivery progress first so a just-finished turn or just-arrived
        // ack is seen before deciding between re-sending stop and resuming.
        syncModState()
        updatePending()
        let stopAcknowledged = pendingInput?.route == .stop && pendingInput?.delivered != nil
        // A second press must leave Stop set until the prepared child has had a chance to see it.
        let acting = preparedStepIsActing()
        let action = StopControlRule.action(trigger: trigger, stopOn: isStopOn(), modBusy: acting ? true : modBusy,
                                            stopAcknowledged: stopAcknowledged && !acting)
        switch action {
        case .stop, .resendStop:
            // A quick 解除 before the next refresh must not revive permission.
            endDemonstration()
            setStop(true, at: sentAt, turnId: modTurnId)
            notePending("停止", route: .stop, at: sentAt)
        case .resume:
            setStop(false, at: sentAt)
            clearPendingStop()
        case .ignore:
            return
        }
        // The next thing the person does after Stop (or an unacknowledged re-send) is tell the agent
        // what to do instead; resuming never opens or force-focuses the Mirror.
        guard let plan = MirrorFocusRule.stopPlan(
            for: action,
            hudHidden: hudHidden,
            mirrorSuspended: exists(mirrorSuspendPath),
            claudeInFront: isClaudeInFront()
        ) else { return }
        if plan.openMirror {
            settings.set("mirror.visible", 1)
        }
        refresh()
        if plan.focusInput {
            focusMirrorInput()
        }
    }

    func windowDidMove(_ notification: Notification) {
        if (notification.object as? NSPanel) === mirror {
            guard !suppressMirrorMoveSave && !isMovingSurfaces else { return }
            // Wait for drag release before clamping under the bar so we never fight the user's drag
            if NSEvent.pressedMouseButtons & 1 == 1 { return }
            handleMirrorDragged()
            return
        }
        guard (notification.object as? NSPanel) === panel else { return }
        guard !suppressBarMoveSave && !isMovingSurfaces else { return }
        // Recalculate notch clearance for the controls and plate whenever the bar is dragged
        layoutBarForHeight()
        if NSEvent.pressedMouseButtons & 1 == 1 {
            // Mid-drag: update position without triggering layout-clear until release
            if !barShownForSavedFrameOffScreen {
                let o = panel.frame.origin
                try? "\(o.x),\(o.y)".write(toFile: positionPath, atomically: true, encoding: .utf8)
            }
            return
        }
        handleBarMoved()
    }

    func windowDidBecomeKey(_ notification: Notification) {
        if (notification.object as? NSPanel) === mirror { mirrorKeyChanged(isKey: true) }
    }

    func windowDidResignKey(_ notification: Notification) {
        if (notification.object as? NSPanel) === mirror { mirrorKeyChanged(isKey: false) }
    }

    /// The bar's height changes while a chosen layout moves it: its controls follow at each step. A Mirror
    /// of another height gives its Input box another number of lines.
    func windowDidResize(_ notification: Notification) {
        if (notification.object as? NSPanel) === mirror { inputBox.layoutLines() }
        guard (notification.object as? NSPanel) === panel, isMovingSurfaces else { return }
        layoutBarForHeight()
    }

    /// Heartbeat for the mod and `dw`, plus the two ways to quit without the settings:
    /// a quit request file (`dw end`) and the owning agent session having exited.
    func housekeeping() {
        // Include our PID so `dw`'s launchHud never accepts another HUD's heartbeat as ours
        try? "\(Date().timeIntervalSince1970) \(ProcessInfo.processInfo.processIdentifier)".write(toFile: alivePath, atomically: true, encoding: .utf8)
        if exists(quitRequestPath) { quitHUD() }
        // Quit only after the owner has been gone for the whole grace period
        if ownerIsGone() {
            if ownerGoneSince == nil { ownerGoneSince = Date() }
            if let since = ownerGoneSince, Date().timeIntervalSince(since) > ownerGraceSeconds { quitHUD() }
        } else {
            ownerGoneSince = nil
        }
    }

    /// True when the latest known owner pid (from `owner.pid`, else the launch pid) no longer exists.
    func ownerIsGone() -> Bool {
        let text = ((try? String(contentsOfFile: ownerPidPath, encoding: .utf8)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let pid = pid_t(text) ?? launchOwnerPID
        guard pid > 0 else { return false }
        return kill(pid, 0) != 0 && errno == ESRCH
    }

    /// Settings → quit: the user's own decision to close the HUD, remembered so `dw` does not reopen it.
    @objc func quitByUser() {
        FileManager.default.createFile(atPath: closedByUserPath, contents: Data())
        hideCursorOverlay()
        quitHUD()
    }

    /// Take the agent's cursor overlay off the screen along with the HUD.
    ///
    /// Why it exists: the overlay (an arrow with a label) is drawn by a process of the agent-desktop
    /// session, which outlives the HUD: after the user quit the HUD it stayed on screen until the
    /// next `dw end`. The session itself stays open, so a `dw ad` that follows still works. Called by
    /// {@link HUD.quitByUser}; `dw start` and `dw end` end the session.
    func hideCursorOverlay() {
        let session = ((try? String(contentsOfFile: adSessionPath, encoding: .utf8)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        // The program dw started the HUD with, from scripts/tools: without it nothing is looked up, and nothing runs
        guard let command = CursorOverlayRule.command(environment: ProcessInfo.processInfo.environment, session: session) else { return }
        let task = Process()
        task.executableURL = URL(fileURLWithPath: command.program)
        task.arguments = command.arguments
        task.environment = command.environment
        task.standardOutput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        try? task.run()
    }

    /// Quit the HUD. Removes every flag that could keep the agent waiting (typing, mirror suspend)
    /// so automation never blocks on a HUD that is no longer there. The Draft of the Input box goes to
    /// its file first: it is there again when the next HUD starts.
    @objc func quitHUD() {
        inputBox.flushDraft()
        pointerMoveWatcher.stop()
        menuBarItem.remove()
        askNotifier.withdrawAll()
        for path in [typingPath, mirrorSuspendPath, quitRequestPath, pidPath, alivePath, hiddenPath, placeRequestPath] {
            try? FileManager.default.removeItem(atPath: path)
        }
        NSApp.terminate(nil)
    }

    deinit {
        pointerMoveWatcher.stop()
    }

    /// Move HUD surfaces where `dw stage` asked: the explainer beside the app, the bar under it.
    /// Called on every refresh tick; a request is applied once and removed, and the new frames are
    /// remembered like a drag.
    func applyPlaceRequest() {
        guard let data = FileManager.default.contents(atPath: placeRequestPath) else { return }
        try? FileManager.default.removeItem(atPath: placeRequestPath)
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        // Ignore a request tagged for another HUD process
        if let pidNum = object["pid"] as? NSNumber, pid_t(pidNum.intValue) != ProcessInfo.processInfo.processIdentifier { return }
        func numbers(_ key: String, _ count: Int) -> [CGFloat]? {
            guard let list = object[key] as? [NSNumber], list.count == count else { return nil }
            return list.map { CGFloat($0.doubleValue) }
        }
        if let v = numbers("bar", 3) {
            let wasInLayout = barInDefaultLayout
            setBarFrameSilently(NSRect(x: v[0], y: v[1], width: max(480, v[2]), height: panel.frame.height))
            layoutBarForHeight()
            barInDefaultLayout = isInDefaultLayout
            // A width alone would go with the place and the height of a display that is gone
            if barShownForSavedFrameOffScreen {
                saveBarFrame()
            } else {
                try? "\(panel.frame.origin.x),\(panel.frame.origin.y)".write(toFile: positionPath, atomically: true, encoding: .utf8)
                try? "\(panel.frame.width)".write(toFile: widthPath, atomically: true, encoding: .utf8)
                syncBarLayoutMarker()
            }
            if !wasInLayout && barInDefaultLayout {
                clearSurfaces(of: panel.frame, movingBar: false, animated: false) { _ in }
            }
        }
        if let v = numbers("explain", 4) { explainer.place(NSRect(x: v[0], y: v[1], width: v[2], height: v[3])) }
        if let v = numbers("mirror", 4) {
            suppressMirrorMoveSave = true
            mirror.setFrame(NSRect(x: v[0], y: v[1], width: v[2], height: v[3]), display: true)
            suppressMirrorMoveSave = false
            saveMirrorFrame()
            // A frame from before may be too low for the zoom now
            holdMirrorLeastHeight()
        }
    }

    /// Release a modifier that stayed set with no key down for a second (issue 77), and write down that it was.
    ///
    /// Why it exists: an event some program posted with a modifier's flag alone leaves Shift or Command set for the
    /// whole Mac: a click on the Mirror's Input box then selects text or does not reach the HUD, and the user cannot
    /// write. The HUD puts it right whichever program did it, and the line in its log and in the journal says when,
    /// so the program can be found. Called by {@link refresh}. Each modifier is timed by itself, and nothing is
    /// released while Sticky Keys is on.
    func healStuckModifiers() {
        guard healsStuckModifiers else { return }
        let now = ProcessInfo.processInfo.systemUptime
        // After a release that did not take, the watch rests a minute and forgets what it had timed
        let resting = stuckReleaseFailedAt.map { now - $0 < ModifierReleaseRule.restSeconds } ?? false
        let flags = CGEventSource.flagsState(.hidSystemState).rawValue
        let look = ModifierReleaseRule.watch(flags: flags, since: stuckModifiersSince, now: now, resting: resting)
        stuckModifiersSince = look.since
        guard !look.release.isEmpty else { return }
        // Only those that stayed set for the second, and none while Sticky Keys is on (releaseStuckModifiers reads it)
        let result = releaseStuckModifiers(only: look.release)
        guard !result.released.isEmpty else { return }
        let names = result.released.map(\.name).joined(separator: ", ")
        let took = result.status == 0
        stuckReleaseFailedAt = took ? nil : now
        let line = ModifierReleaseRule.logLine(names: names, flags: flags, took: took)
        FileHandle.standardError.write(Data(line.utf8))
        // The journal says what was done: a release that did not take is in the log alone
        if took { appendJournal("⌨️ 押されたままになっていた \(names) を解除しました") }
    }

    func refresh() {
        // First: an answer whose dw is gone goes out as a late answer, and its line is on the bar below
        followAskAnswer()
        healStuckModifiers()
        // While the surfaces move a place request waits for a tick after the move: the move's last step would
        // overwrite the frames it asks for
        if !isMovingSurfaces { applyPlaceRequest() }
        syncModState()
        // The Prompt card follows the current Note or Explainer. Read its buttons and its line
        // together before choosing the sentence for this refresh of the Status bar.
        explainer.refresh()
        updateExplaining()
        notePanel.refresh()
        codePreviews.refresh()
        answers.refresh(self)
        let announcedQuestion = updateAsk()
        // After the Prompt card: its hand on the bar takes room from the words of these buttons
        updateAnswerButtons()
        bringPageForCard()
        let status = readStatus()
        let raw = status.flatMap { String(data: $0.data, encoding: .utf8) }?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let flowText = (try? String(contentsOfFile: flowPath, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
        let m = mode
        let notDelivered = notSentStatus().map { (symbol: $0.symbol ?? "exclamationmark.triangle.fill", sentence: $0.text) }
        var pending = pendingStatus().map { (symbol: $0.symbol, sentence: $0.text) }
        let cardLine = openCardLine()
        // Keep the receipt for a card press. An Answer can replace a typed Prompt's receipt.
        if pending == nil || pendingInput?.isPrompt == true {
            // A newer question takes the line while the unread Answer stays on its button.
            let cardStamp = cardLine == nil ? nil : askStamp
            let written = max(status?.mtime ?? .distantPast, cardStamp ?? .distantPast)
            let sent = pending == nil ? nil : pendingInput?.at
            if let line = answers.sentence(after: written, pendingPrompt: sent) {
                pending = ("text.bubble.fill", line)
            } else if let sent, written >= sent {
                pending = nil
            }
        }
        let noticeLine = layoutNoticeLine()
        let activity = currentActivity()
        let shortcut = Shortcut(packed: settings.value("mirror.summonKey"))?.display
        // A direct answer is a receipt, never a fresh narration or proof of an agent reaction.
        let receipt = navigationReceipt(after: status?.mtime, activity: activity, shortcut: shortcut)
        if receipt != nil, pendingInput?.route == .answer { pending = nil }
        let resending = stopPending
        let choice = StatusLineRule.line(
            mode: m, notDelivered: notDelivered, pending: pending,
            layoutNotice: noticeLine, layoutSymbol: layoutNotice?.kind.symbol, noteNotice: voiceNoticeLine() ?? noteNoticeLine(), cardLine: cardLine,
            statusText: raw, statusWritten: status?.mtime, now: Date(),
            flowText: (flowText?.isEmpty == false) ? flowText : nil, typingSentence: typingStatusText(),
            receipt: receipt, stopPending: resending)
        let sentence = choice.sentence + (draftHold == .left ? NavigationRule.draftLeft(shortcut) : "")
        // The sentence the label shows, without the age mark, after the label's own flattening
        let flat = sentence.replacingOccurrences(of: "\n", with: "  ")
        let markText = choice.mark ?? ""
        let modeChanged = shownOnce && m != lastMode
        let sentenceChanged = shownOnce && flat != lastSentence
        if !shownOnce || sentenceChanged || modeChanged || markText != lastMark || choice.symbol != lastSymbol || displayedStopPending != resending {
            displayedStopPending = resending
            let play = !shownOnce || sentenceChanged || modeChanged
            lastSentence = flat
            lastMark = markText
            lastSymbol = choice.symbol
            lastMode = m
            shownOnce = true
            stopButton.setStopped(m == "stopped", pending: resending)
            let tint: NSColor = choice.symbol == "exclamationmark.triangle.fill" ? .systemOrange : .labelColor
            setSentenceIcon(choice.symbol, tint: tint)
            // The mark is set first so the value-changed notification carries the sentence and the mark
            sentenceLabel.mark = markText
            sentenceLabel.stringValue = sentence
            // The age mark appearing or counting up plays nothing, not even the fade
            if play {
                playChangeEffect(modeChanged: modeChanged, sentenceChanged: sentenceChanged,
                                 modeColor: m == "stopped" ? .systemRed : .systemOrange,
                                 base: barColor(stopped: m == "stopped"))
            }
        }
        // A display without a notch does not ask which windows cover the band
        let notches = sentenceNotches()
        if notches.isEmpty {
            sentenceLabel.hole = nil
        } else {
            sentenceLabel.hole = NotchBandRule.hole(text: screenRect(of: sentenceLabel), cover: sentenceCover(), hardwareNotches: notches,
                                            plainOutsideNotch: settings.isOn("bar.plainOutsideNotch"))
        }
        updateWholeLine()
        settingsButton.isActive = settingsCard.isOpen
        // The card can arrive while typing, several ticks before its line shows. Only the
        // current card's spoken question is redundant. Keep independent handoff announcements.
        let repeatedQuestion = askBarLine?.announced == true && m == "running" && choice.sentence == cardLine
        // A Draft can lose the keyboard without leaving typing mode. Only speak a visible typing line.
        let visibleHold = m == "typing" && choice.symbol == "keyboard" ? draftHold : nil
        let typingChanged = BarAnnounceRule.typingChanged(from: lastTypingHold, to: visibleHold)
        lastTypingHold = visibleHold
        let modeLine = (modeChanged || typingChanged) && !repeatedQuestion ? choice.sentence : nil
        applyActivity(activity, modeLine: modeLine, announcedQuestion: announcedQuestion)
        updateMirrorVisibility()
        updateListening()
        // Lit while the surface is before the user on this desktop. One that is switched on but lies
        // behind another app's window, or is open on another desktop, is not lit: a press brings it forward
        explainer.refreshBookButton(explainerButton)
        mirrorButton.isActive = settings.isOn("mirror.visible") && !mirror.isOnAnotherSpace
        showDraftOnMirrorButton()
        settingsCard.follow()
        // A bar dragged, resized or moved by a layout: dw's file and the Layout row say where it is now. Not while
        // the surfaces move: the bar's frame is then a step of the move, and the move writes the file at its end
        if !isMovingSurfaces { writeLayoutFile() }
        // Reordering the bar can block the main thread while the Mirror paints a sent Prompt.
        // Keep a visible bar in place during typing and delivery unless a card can cover it.
        let sendingPrompt = pendingInput?.isPrompt == true && pendingInput?.done == nil
        let cardCoversBar = askPanel.isVisible && panel.frame.intersects(askPanel.frame)
        if (!sendingPrompt && draftHold != .typing) || !panel.isVisible || !barReportedVisible()
            || cardCoversBar || settingsCard.isOpen {
            panel.orderFrontRegardless()
        }
        // Out of sight while the user has hidden the HUD
        panel.setConcealed(false)
        confirmDemonstration()
    }
}

extension HUD {
    // MARK: layout

    /// The area of a screen where a surface may be placed or clamped: the screen's visible frame, cut
    /// at the Status bar's lower edge while the bar is in Default Layout on that screen.
    ///
    /// Why it exists: in Default Layout the bar lies directly under the menu bar, where every surface
    /// placed in the visible frame had its top edge; a Code preview's header (path, copy, pin, close)
    /// ended under the bar. Every placing and clamping of a surface goes through here (the Code
    /// preview, the Note, the Prompt card, the settings card, the resizes and the default frames of
    /// the Explainer and the Mirror, the key display), and this is the one place under hud/ that
    /// reads a screen's visible frame: scripts/check fails on any other.
    ///
    /// @param screen - The screen the surface is on.
    /// @param ignoringBar - True for the visible frame as the system gives it, whatever the bar does:
    ///   what the layout's own rule measures the menu bar by ({@link HUD.defaultBarFrame}).
    /// @returns The area, in screen points.
    func usableFrame(of screen: NSScreen, ignoringBar: Bool = false) -> NSRect {
        let visible = screen.visibleFrame
        // The menu bar's strip is measured on the frame as the system gives it
        guard !ignoringBar else { return visible }
        return LayoutRule.usable(visible: visible, bar: panel.frame, inLayout: LayoutRule.isIn(panel.frame, layout: defaultBarFrame(on: screen)))
    }

    /// The Status bar's frame in Default Layout on a screen ({@link LayoutRule.defaultBarFrame}).
    ///
    /// Called when the layout is applied, when the bar is placed without a saved frame, and wherever
    /// the HUD asks whether the bar is in the layout.
    func defaultBarFrame(on screen: NSScreen) -> NSRect {
        LayoutRule.defaultBarFrame(frame: screen.frame, visible: usableFrame(of: screen, ignoringBar: true),
                                   safeTop: Double(screen.safeAreaInsets.top), statusThickness: Double(NSStatusBar.system.thickness))
    }

    /// True while the Status bar is in Default Layout on the screen it is on.
    ///
    /// Read by the `Layout` row (its title and checkmark), `layout.json` (`top`) and
    /// {@link HUD.usableFrame}: one test, so the three never disagree.
    var isInDefaultLayout: Bool {
        guard let screen = panel.screen ?? NSScreen.main else { return false }
        return LayoutRule.isIn(panel.frame, layout: defaultBarFrame(on: screen))
    }

    /// Acquire an exclusive advisory lock on `layoutLockPath` so two HUDs starting simultaneously on
    /// one state folder serialize their first-launch backup and apply steps.
    private func acquireLayoutLock() -> Int32? {
        try? FileManager.default.createDirectory(atPath: stateDir, withIntermediateDirectories: true)
        let fd = open(layoutLockPath, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
        guard fd >= 0 else { return nil }
        while flock(fd, LOCK_EX) != 0 {
            if errno == EINTR { continue }
            close(fd)
            return nil
        }
        return fd
    }

    /// Release an advisory lock previously acquired by {@link HUD.acquireLayoutLock}.
    private func releaseLayoutLock(_ fd: Int32?) {
        guard let fd else { return }
        _ = flock(fd, LOCK_UN)
        close(fd)
    }

    /// React to display connect/disconnect, arrangement, or scaling changes while the HUD runs.
    ///
    /// Why it exists: without observing `didChangeScreenParametersNotification`, a bar in Default
    /// Layout kept its previous display's frame after a display or scaling change and read as out of
    /// the layout until the next launch.
    func screenParametersChanged() {
        // During a move of the surfaces the bar's frame is a step of it: the change is taken once the move is over
        if isMovingSurfaces {
            screensChangedDuringMove = true
            return
        }
        // Words beside a place that is another one now
        annotations.clear(also: true)
        guard positioned, let screen = NSScreen.main else { return }
        if barInDefaultLayout {
            let target = defaultBarFrame(on: screen)
            if !LayoutRule.isIn(panel.frame, layout: target) {
                setBarFrameSilently(target)
                layoutBarForHeight()
                if !barShownForSavedFrameOffScreen && !framesOwed {
                    saveBarFrame()
                }
                clearSurfaces(of: target, movingBar: false, animated: false,
                              persist: !barShownForSavedFrameOffScreen && !framesOwed) { _ in }
            }
        } else if !LayoutRule.isOnScreen(panel.frame, screen: screen.frame) {
            // A scale change left a custom-placed bar off screen: show it in Default Layout without touching its saved files
            let target = defaultBarFrame(on: screen)
            setBarFrameSilently(target)
            barShownForSavedFrameOffScreen = true
            barInDefaultLayout = true
            layoutBarForHeight()
            clearSurfaces(of: target, movingBar: false, animated: false, persist: false) { _ in }
        }
        // Surfaces still at their default frames follow the changed display / Dock
        if !exists(explainFramePath) { explainer.reapplyDefaultFrame() }
        if !exists(mirrorFramePath) { reapplyDefaultMirrorFrame() }
        notePanel.placeAgain()
        writeLayoutFile()
    }

    /// Put the surfaces in Default Layout on the screen the Status bar is on.
    ///
    /// Why it exists: the owner keeps the bar directly under the menu bar, across the whole screen and
    /// about as high as the menu bar, and asked for that place as a named layout in a `Layout` menu
    /// (issue 14). The bar takes {@link LayoutRule.defaultBarFrame}; the Explainer (240 pt at least),
    /// the Mirror (220) and a Prompt card the user placed (its own height) are moved out from under
    /// its strip ({@link LayoutRule.cleared}); surfaces that already have saved frames update them,
    /// while surfaces at their default frames keep following their defaults. The settings card closes
    /// first: it hangs on the bar and would jump under the pointer. Called when `Default Layout` is
    /// chosen in the `Layout` menu, and once at the first launch ({@link HUD.applyLayoutAtFirstLaunch}).
    ///
    /// @param animated - True: the surfaces move in 0.25 s, ease-out. False at launch: they are there at once.
    /// @returns True when the screen existed and every required frame write succeeded (meaningful for
    ///   synchronous `animated: false` launches).
    @discardableResult
    func applyLayout(animated: Bool = true) -> Bool {
        guard let screen = panel.screen ?? NSScreen.main else { return false }
        settingsCard.dismiss()
        let bar = defaultBarFrame(on: screen)
        var succeeded = false
        clearSurfaces(of: bar, movingBar: true, animated: animated, persist: true) { [weak self] surfacesSaved in
            guard let self else { return }
            self.barInDefaultLayout = true
            // Kept like a drag and a resize together: the next launch reads these
            let barSaved = self.saveBarFrame()
            // Keep the old set through a failed write. Once saved, the next drag can replace it.
            succeeded = surfacesSaved && barSaved
            if succeeded && self.layoutRestorePending {
                succeeded = self.restoreFrameFile(layoutRestorePendingPath, from: nil, fallback: nil) == nil
            }
            self.layoutBarForHeight()
            self.writeLayoutFile()
        }
        return succeeded
    }

    /// Choose Default Layout in the `Layout` menu: keep the frames to come back to, then apply it.
    ///
    /// Why it exists: turning the layout off puts the surfaces back where they were before it was chosen
    /// (issue 75), so the choice keeps their frames first, in `layout-last/`. Only a bar out of the layout
    /// has frames of its own to keep: choosing the checked item again applies the layout again and keeps
    /// nothing, or the set would hold the layout's own frames. Called by the setting's action (`layout.name`).
    func chooseLayout() {
        if !isInDefaultLayout && !layoutRestorePending { keepFramesBeforeChoice() }
        applyLayout()
    }

    /// Copy the frame files that exist into `layout-last/`, byte for byte, before Default Layout chosen in
    /// the menu moves them; `layout-before/` is never written here.
    ///
    /// The set's mark `.kept` goes first and comes back once every copy is made: a set left without it (a
    /// copy failed, or the HUD stopped in the middle) is passed over when the layout is turned off. The copy
    /// of a file that is gone goes too: the set holds the frames of this moment alone. Called by
    /// {@link HUD.chooseLayout}.
    ///
    /// @returns True when the set is whole; false when a step failed: a line names it on standard error
    ///   (`hud.log`), and the layout is applied all the same.
    @discardableResult
    func keepFramesBeforeChoice() -> Bool {
        let manager = FileManager.default
        // The step that failed, named on standard error
        var step = layoutLastDir
        do {
            try manager.createDirectory(atPath: layoutLastDir, withIntermediateDirectories: true)
            step = layoutLastKeptMark
            if manager.fileExists(atPath: layoutLastKeptMark) { try manager.removeItem(atPath: layoutLastKeptMark) }
            for path in layoutFrameFiles {
                step = path
                let copy = "\(layoutLastDir)/\((path as NSString).lastPathComponent)"
                if manager.fileExists(atPath: copy) { try manager.removeItem(atPath: copy) }
                if manager.fileExists(atPath: path) { try manager.copyItem(atPath: path, toPath: copy) }
            }
            step = layoutLastKeptMark
            try Data().write(to: URL(fileURLWithPath: layoutLastKeptMark))
            return true
        } catch {
            let line = "desktop-walkthrough HUD: \(step) could not be kept in \(layoutLastDir) (\(error.localizedDescription)); "
                + "Default Layout is applied, and turning it off passes that set over\n"
            FileHandle.standardError.write(line.data(using: .utf8)!)
            return false
        }
    }

    /// A kept set as {@link LayoutRule.offPlan} reads it: whether its mark `.kept` is there, and the text of
    /// each frame file in it (a file that is there but holds no text counts as one that cannot be read).
    ///
    /// @param folder - `layout-last/` or `layout-before/`.
    func keptFrames(in folder: String) -> KeptFrames {
        var files: [String: String] = [:]
        for path in layoutFrameFiles {
            let name = (path as NSString).lastPathComponent
            if exists("\(folder)/\(name)") { files[name] = (try? String(contentsOfFile: "\(folder)/\(name)", encoding: .utf8)) ?? "" }
        }
        return KeptFrames(whole: exists("\(folder)/.kept"), files: files)
    }

    /// Turn Default Layout off: put the surfaces back where they were before it was applied.
    ///
    /// Why it exists: the owner leaves the layout from the settings card, where it is applied (issue 75).
    /// The settings card closes first, as when the layout is applied. Every target is worked out before
    /// anything moves ({@link LayoutRule.offPlan}, from `layout-last/`, then `layout-before/`); the surfaces
    /// move in one group ({@link HUD.moveSurfaces}: 0.25 s); once they are
    /// there the files are written: the bar's three as its set kept them (a place alone stays a place
    /// alone), `hud-layout` removed, each other surface's file written back or removed, then the HUD's
    /// own state, and `layout.json` last. Called by the `Layout` menu's last item (`layout.name.off`),
    /// which stays enabled if a frame file needs another attempt.
    func turnOffLayout() {
        guard let screen = panel.screen ?? NSScreen.main else { return }
        settingsCard.dismiss()
        // A restart can interrupt any of the frame writes. Record the retry before moving anything.
        if let failure = restoreFrameFile(layoutRestorePendingPath, from: nil, fallback: "") {
            let notice = LayoutNotice.restored(failures: [failure])
            showLayoutNotice(notice)
            announce(notice.spoken)
            return
        }
        let sets = [layoutLastDir, layoutBeforeDir]
        let plan = LayoutRule.offPlan(sets: sets.map { keptFrames(in: $0) }, screen: screen.frame, layout: defaultBarFrame(on: screen))
        // A default surface takes the space under the menu bar again. Use the final bar position
        // for every target so no completion handler has to move a window a second time.
        let visible = usableFrame(of: screen, ignoringBar: true)
        let page: NSRect
        if case let .kept(_, frame) = plan.explainer { page = frame }
        else { page = explainer.defaultFrame(in: visible, bar: plan.bar, inLayout: false) }
        let proposed: NSRect
        if case let .kept(_, frame) = plan.mirror { proposed = frame }
        else { proposed = defaultMirrorFrame(on: screen, restoringBar: plan.bar) }
        let conversation = mirrorFrameHoldingLeastHeight(proposed, in: visible)
        var moves: [(window: NSWindow, frame: NSRect)] = [(panel, plan.bar), (explainer.panel, page), (mirror, conversation)]
        askUnparkedOrigin = nil
        if case let .kept(_, origin) = plan.promptCard { askPlacedOrigin = origin }
        else { askPlacedOrigin = nil }
        if askPanel.isVisible {
            let card = askFrame(restoring: (plan.bar, page, askPlacedOrigin))
            moves.append((askPanel, card))
            // This move belongs to the HUD. The next placement check must not save it as a drag.
            askPlacedOrigin = card.origin
        }
        moveSurfaces(moves, animated: true) { [weak self] in
            guard let self else { return }
            var failures = self.writeFramesBack(plan, from: sets)
            // A Mirror kept at a smaller zoom needs its adjusted size at the next launch too.
            if conversation != proposed, plan.mirror.set != nil, !failures.contains("mirror-frame"), !self.saveMirrorFrame() {
                failures.append("mirror-frame")
            }
            // A partial restore must leave the original set available on the next launch.
            if failures.isEmpty, let failure = self.restoreFrameFile(layoutRestorePendingPath, from: nil, fallback: nil) {
                failures.append(failure)
            }
            self.barInDefaultLayout = false
            self.barShownForSavedFrameOffScreen = false
            self.layoutBarForHeight()
            self.notePanel.placeAgain()
            let notice = LayoutNotice.restored(failures: failures)
            self.showLayoutNotice(notice)
            self.announce(notice.spoken)
            self.writeLayoutFile()
        }
    }

    /// Restore all frame files once the windows reach their targets. Keep the saved set intact for retries.
    ///
    /// @returns The names of every failed write or removal in a stable order for the Status bar.
    private func writeFramesBack(_ plan: LayoutOffPlan, from sets: [String]) -> [String] {
        let barSource = plan.barSet.map { sets[$0] }
        let files: [(String, String?, String?)] = [
            (positionPath, barSource, "\(plan.bar.minX),\(plan.bar.minY)"),
            (widthPath, barSource, "\(plan.bar.width)"),
            (heightPath, barSource, "\(plan.bar.height)"),
            (barLayoutPath, nil, nil),
            (explainFramePath, plan.explainer.set.map { sets[$0] }, nil),
            (mirrorFramePath, plan.mirror.set.map { sets[$0] }, nil),
            (askPositionPath, plan.promptCard.set.map { sets[$0] }, nil)
        ]
        return files.compactMap { restoreFrameFile($0.0, from: $0.1, fallback: $0.2) }
    }

    /// Restore a file byte for byte when a kept set owns it. A missing file in that set stays missing.
    ///
    /// @param fallback - The default bar value when neither kept set supplied its frame.
    /// @returns The failed file's name so the bar can tell the owner what to fix.
    private func restoreFrameFile(_ path: String, from folder: String?, fallback: String?) -> String? {
        let name = (path as NSString).lastPathComponent
        let destination = URL(fileURLWithPath: path)
        do {
            let data: Data?
            if let folder {
                // A kept position can omit its width or height. A read error must leave the live file alone.
                do { data = try Data(contentsOf: URL(fileURLWithPath: "\(folder)/\(name)")) }
                catch CocoaError.fileReadNoSuchFile { data = nil }
            } else {
                data = fallback?.data(using: .utf8)
            }
            if let data {
                try data.write(to: destination, options: .atomic)
            } else if unlink(path) != 0 && errno != ENOENT {
                // A frame path must never remove a directory with unrelated contents.
                throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
            }
            return nil
        } catch {
            let line = "desktop-walkthrough HUD: \(path) could not be restored (\(error.localizedDescription))\n"
            FileHandle.standardError.write(Data(line.utf8))
            return name
        }
    }

    /// Move the Explainer, the Mirror and a Prompt card the user placed out from under a bar's strip
    /// ({@link LayoutRule.cleared}: the Explainer keeps 240 pt at least, the Mirror the least height of
    /// its zoom, the card its own height), and update saved frame files for surfaces that already have
    /// one (leaving default-frame surfaces without a file so they continue to follow display/Dock
    /// changes). A surface the strip does not touch is neither moved nor saved again; an open Note is
    /// placed again once they have moved ({@link NotePanel.placeAgain}).
    ///
    /// @param bar - The bar's frame the surfaces keep clear of: where it goes, or where it is.
    /// @param movingBar - True: the bar's own window goes to `bar` in the same move.
    /// @param animated - True: in {@link LayoutRule.moveSeconds}; false: at once.
    /// @param persist - True to write updated saved frames to disk; false when preserving off-screen files.
    /// @param done - Called once every window is at its frame; receives whether every required write succeeded.
    func clearSurfaces(of bar: NSRect, movingBar: Bool, animated: Bool, persist: Bool = true, then done: @escaping (Bool) -> Void) {
        var moves: [(window: NSWindow, frame: NSRect)] = movingBar ? [(panel, bar)] : []
        let explainHadSaved = exists(explainFramePath)
        let mirrorHadSaved = exists(mirrorFramePath)
        let explainTarget = LayoutRule.cleared(explainer.panel.frame, of: bar, minHeight: 240, inLayout: true)
        let explainMoves = explainTarget != explainer.panel.frame
        if explainMoves { moves.append((explainer.panel, explainTarget)) }
        // Cleared of the strip, the Mirror keeps the least height of its zoom ({@link mirrorLeastHeight})
        let mirrorTarget = LayoutRule.cleared(mirror.frame, of: bar, minHeight: Double(mirrorLeastHeight), inLayout: true)
        let mirrorMoves = mirrorTarget != mirror.frame
        if mirrorMoves { moves.append((mirror, mirrorTarget)) }
        // A Prompt card the user placed keeps its place unless the strip covers it; one that follows
        // the bar follows it there by itself
        var writesOK = true
        let cardSize = NSSize(width: ceil(askSize.width), height: ceil(askSize.height))
        if let placed = savedAskOrigin() {
            let card = NSRect(origin: placed, size: cardSize)
            let target = LayoutRule.cleared(card, of: bar, minHeight: Double(cardSize.height), inLayout: true)
            if target != card {
                if persist {
                    do {
                        try "\(target.minX),\(target.minY)".write(toFile: askPositionPath, atomically: true, encoding: .utf8)
                    } catch {
                        writesOK = false
                    }
                }
                // Its new place is the HUD's, not a drag by the user
                askPlacedOrigin = target.origin
                if persist { askUnparkedOrigin = target.origin }
                if askPanel.isVisible { moves.append((askPanel, target)) }
            }
        }
        moveSurfaces(moves, animated: animated) { [weak self] in
            guard let self else { return }
            // Only update saved frames for surfaces that already had one; default-frame surfaces keep following defaults
            if persist, explainMoves, explainHadSaved, !self.explainer.saveFrame() { writesOK = false }
            if persist, mirrorMoves, mirrorHadSaved, !self.saveMirrorFrame() { writesOK = false }
            // A Note open meanwhile is placed again, in the area now under the bar
            self.notePanel.placeAgain()
            done(writesOK)
        }
    }

    /// Move windows to new frames: in {@link LayoutRule.moveSeconds} with an ease-out, or at once.
    ///
    /// @param moves - Each window and the frame it goes to.
    /// @param animated - False: at once.
    /// @param done - Called once every window is at its frame.
    func moveSurfaces(_ moves: [(window: NSWindow, frame: NSRect)], animated: Bool, then done: @escaping () -> Void) {
        // At once: at launch, or when nothing moves
        guard !moves.isEmpty, animated else {
            explainer.suppressMoveSave = true
            suppressMirrorMoveSave = true
            suppressBarMoveSave = true
            for move in moves { move.window.setFrame(move.frame, display: true) }
            explainer.suppressMoveSave = false
            suppressMirrorMoveSave = false
            suppressBarMoveSave = false
            done()
            return
        }
        movingSurfacesCount += 1
        explainer.suppressMoveSave = true
        suppressMirrorMoveSave = true
        suppressBarMoveSave = true
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = LayoutRule.moveSeconds
            context.timingFunction = CAMediaTimingFunction(name: .easeOut)
            for move in moves { move.window.animator().setFrame(move.frame, display: true) }
        }, completionHandler: { [weak self] in
            // Exactly at the frames, whatever the animation's last step left
            for move in moves where move.window.frame != move.frame { move.window.setFrame(move.frame, display: true) }
            if let self {
                self.movingSurfacesCount = max(0, self.movingSurfacesCount - 1)
                if self.movingSurfacesCount == 0 {
                    self.explainer.suppressMoveSave = false
                    self.suppressMirrorMoveSave = false
                    self.suppressBarMoveSave = false
                }
            }
            done()
            // A change of the screens during the move, on the frames and the files the move left
            if let self, !self.isMovingSurfaces, self.screensChangedDuringMove {
                self.screensChangedDuringMove = false
                self.screenParametersChanged()
            }
        })
    }

    /// Where the user dragged the Prompt card (`ask-position`), nil while it follows the bar.
    func savedAskOrigin() -> NSPoint? {
        guard let saved = try? String(contentsOfFile: askPositionPath, encoding: .utf8) else { return nil }
        let parts = saved.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        return parts.count == 2 ? NSPoint(x: parts[0], y: parts[1]) : nil
    }

    /// Apply Default Layout once, at the first launch of a HUD with layouts, and say so.
    ///
    /// Why it exists: the owner's running setup moves to the layout at the first start of this version
    /// without a press, and a bar dragged away afterwards stays where it was put. What was there is
    /// kept first: the init copies the saved frames into `layout-before/` before it places anything
    /// ({@link HUD.keepFramesBeforeLayout}), and nothing is applied, nor `layout.applied` stored, when a
    /// copy failed (the next launch tries again). Marks are written only when `applyLayout` actually
    /// succeeded (a screen existed and frame writes worked). When `settings.json` did not parse at
    /// launch, `.applied` is trusted and `settings.json` is left untouched so its values are not lost.
    ///
    /// @param framesKept - True when `layout-before/` holds a whole set of copies.
    /// @returns True when Default Layout was applied by this launch.
    @discardableResult
    func applyLayoutAtFirstLaunch(framesKept: Bool) -> Bool {
        // Applied once: a settings.json that says so was written by a HUD that applied it
        guard settings.value("layout.applied") < 0.5, framesKept, !layoutRestorePending else { return false }
        // Applied by an earlier launch, whose settings.json was lost or broken since: nothing moves
        if exists(layoutAppliedMark) {
            if !settings.unparseableOnLoad { settings.set("layout.applied", 1) }
            return false
        }
        guard applyLayout(animated: false) else {
            FileHandle.standardError.write("desktop-walkthrough HUD: Default Layout was not applied: the screen or frame files could not be updated; the next launch tries again\n".data(using: .utf8)!)
            return false
        }
        // After the frames were moved and saved: a launch cut off before this line applies again, on the same copies
        if !FileManager.default.createFile(atPath: layoutAppliedMark, contents: Data()) {
            FileHandle.standardError.write("desktop-walkthrough HUD: \(layoutAppliedMark) could not be written\n".data(using: .utf8)!)
        }
        // Trust `.applied` without clobbering an unparseable settings.json
        if !settings.unparseableOnLoad { settings.set("layout.applied", 1) }
        showLayoutNotice(.applied)
        // Said once the app runs: VoiceOver hears nothing of an app that has not started yet
        DispatchQueue.main.async { [weak self] in self?.announce(LayoutNotice.applied.spoken) }
        return true
    }

    /// Copy the saved frames that exist into `layout-before/`, byte for byte, before the first
    /// launch's Default Layout overwrites them; once.
    ///
    /// The copies are the frames from before the first try: once every copy succeeded the folder is
    /// marked ({@link layoutKeptMark}), and no later launch writes it again, also when `settings.json`
    /// lost `layout.applied` or a launch was cut off before it stored it. A set that was never finished
    /// (a copy failed) is made again from scratch: a copy left by that try is replaced, and the copy of
    /// a file that is gone is removed. Called by the HUD's init, first of all, when `settings.json` has
    /// no `layout.applied`.
    ///
    /// @returns True when the folder holds a whole set; false when a copy failed: a line says why on
    ///   standard error (`hud.log`).
    func keepFramesBeforeLayout() -> Bool {
        let manager = FileManager.default
        // A whole set from an earlier try stays: it holds the frames from before the first one
        if manager.fileExists(atPath: layoutKeptMark) { return true }
        do {
            try manager.createDirectory(atPath: layoutBeforeDir, withIntermediateDirectories: true)
            for path in layoutFrameFiles {
                let copy = "\(layoutBeforeDir)/\((path as NSString).lastPathComponent)"
                // A copy of a try that did not finish goes: the set is made again from scratch
                if manager.fileExists(atPath: copy) { try manager.removeItem(atPath: copy) }
                if manager.fileExists(atPath: path) { try manager.copyItem(atPath: path, toPath: copy) }
            }
            // The set is whole: no later launch writes it again
            try Data().write(to: URL(fileURLWithPath: layoutKeptMark))
            return true
        } catch {
            let line = "desktop-walkthrough HUD: Default Layout was not applied: the saved frames could not be copied into \(layoutBeforeDir) "
                + "(\(error.localizedDescription)); the next launch tries again\n"
            FileHandle.standardError.write(line.data(using: .utf8)!)
            return false
        }
    }

    /// Have the status line say what Default Layout did, from now on the HUD's clock.
    ///
    /// Called by {@link HUD.applyLayoutAtFirstLaunch} and {@link HUD.turnOffLayout}; the acting check
    /// calls it to step the 4 s on its own clock.
    ///
    /// @param kind - Applied at the first launch, or turned off.
    func showLayoutNotice(_ kind: LayoutNotice) {
        layoutNotice = (actingClock(), mtime(statusPath), mtime(askPath), kind)
    }

    /// The status line's text while it says what Default Layout did.
    ///
    /// Called by {@link HUD.refresh} for the line of the running mode.
    ///
    /// @returns The notice's line ({@link LayoutNotice.line}) for 4 s on the HUD's clock; nil after
    ///   that, once a narration rewrote `status.txt`, and while there is none.
    func layoutNoticeLine() -> String? {
        guard let notice = layoutNotice else { return nil }
        // A narration replaces it sooner; the time is up otherwise
        // A narration, or a card that opens, replaces the notice. The card's time is the file's, not the HUD clock.
        guard mtime(statusPath) == notice.statusStamp, mtime(askPath) == notice.askStamp,
              actingClock() - notice.since < LayoutRule.noticeSeconds else {
            layoutNotice = nil
            return nil
        }
        return notice.kind.line
    }

    /// Write `layout.json` ({@link layoutPath}) when what it says changed since it was last written (the
    /// bar's frame, its screen, or whether the bar is in Default
    /// Layout, which a change of the layout's own frame decides too), and show the change in the
    /// `Layout` row.
    ///
    /// Why it exists: `dw stage` and `dw layout` start the app windows under the bar while it is in
    /// Default Layout, and only the HUD knows where the bar is. Called by the HUD's init after the
    /// bar's frame was restored and before the first heartbeat, then on every refresh tick and once a
    /// chosen layout has moved the surfaces.
    func writeLayoutFile() {
        guard let screen = panel.screen ?? NSScreen.main else { return }
        let bar = panel.frame, frame = screen.frame
        // Keep layout.json compatible with dw stage and dw layout.
        let primary = true
        let record = LayoutRule.record(name: LayoutRule.name(for: settings.value("layout.name")),
                                       pid: Int(ProcessInfo.processInfo.processIdentifier), screen: frame, visible: usableFrame(of: screen, ignoringBar: true),
                                       bar: bar, primary: primary, layout: defaultBarFrame(on: screen))
        // Nothing it says changed: the file and the row are right
        if record == layoutWritten { return }
        var object: [String: Any] = [
            "name": record.name,
            "pid": record.pid,
            "screen": [frame.minX, frame.minY, frame.width, frame.height].map { Double($0) },
            "bar": [bar.minX, bar.minY, bar.width, bar.height].map { Double($0) },
            "primary": primary,
        ]
        // `top` only while the bar is in the layout: dw then starts the app windows under it
        if let top = record.top { object["top"] = top }
        if let bottom = record.bottom { object["bottom"] = bottom }
        // Remembered only once the file holds it: a write that failed is tried again at the next refresh
        if let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
           (try? data.write(to: URL(fileURLWithPath: layoutPath), options: .atomic)) != nil {
            layoutWritten = record
        }
        // The row names the layout the bar is in, or 選択…
        settingsCard.syncRows()
    }
}
