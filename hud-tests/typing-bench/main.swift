// Entry point of the typing bench (issue 98), built and run by scripts/hud-typing-bench. Compiled against every
// hud/*.swift but hud/main.swift, with hud-tests/mirror-pointer/Driver.swift and hud-tests/typing-bench/*.swift.
//
// Usage: hud-typing-bench <scratch state folder> --box page|native [--keys N] [--updates N] [--rows N]
//                         [--shape walkthrough|tables] [--typing plain|japanese] [--label TEXT]
//        hud-typing-bench --select-input <input source id>   select that input source and exit (the script puts
//                         the one a run found back when the run could not)
//        hud-typing-bench --load-only <threads>   keep the machine busy until killed (the script runs it beside
//                         a starved row): see runLoad
//   --box      page: the Input box of the Mirror's page (a tree from before issue 98); native: the HUD's own box
//              (with -D NATIVE_INPUT_BOX the Input box of hud/InputBox.swift, without it the older message box)
//   --typing   plain (default): the keys `a`, `b`, `c` and Delete in turn; japanese: `nihongo`, Space, Return
//              through the system's Japanese input method (romaji), as a message is written in a walkthrough
//   --rows N   how many Rows the Transcript holds before the rewrites begin (default 560, about 600 KB)
//   --shape    walkthrough (default): Rows in the mix of a real walkthrough, each rewrite a tool call that begins or ends;
//              tables: replies of 18 code blocks and 18 tables each, the last reply growing (what tables cost the page)
//   The folder is always the first argument: the HUD takes its state folder from it. HUD_TYPING_BENCH_RUN names
//   this run, and the folder must hold a marker with the same name.
// It prints one line: the label, the box, how many keys, and the median, the 95th percentile and the worst time
// from a key posted at the HID event tap to the box showing what it did, in milliseconds, how many keys showed
// nothing within 5 s (`lost=`), and whether the box's text at the end is what the keys make (`text=ok`).
// Both boxes are timed at the same end: the frame after the change. The page says so itself (its next animation
// frame); the HUD's own box is looked at on each tick of the Mirror's display link.
// Whenever the Mirror's page is there it is shown with the Transcript, also under the HUD's own box, so both
// boxes are measured beside the same work; a row with rewrites in which the page took no Transcript fails.
// Japanese typing wants the input method's Live Conversion off (as a user who converts with Space has it): with
// it on, Space after `nihongo` changes nothing that can be seen, and counts as lost.
// Exit: 0 measured; 1 the HUD or the box did not come up, or the page took none of the rewrites; 3 not measured
// (no screen, or Accessibility not allowed).
import AppKit
import ApplicationServices
import Carbon
import WebKit
@testable import StatusHUD

let arguments = CommandLine.arguments
let scratchFolder = arguments.count > 1 ? arguments[1] : ""
let environment = ProcessInfo.processInfo.environment

/// The value after a flag, or the fallback.
func option(_ name: String, _ fallback: String) -> String {
    guard let at = arguments.firstIndex(of: name), at + 1 < arguments.count else { return fallback }
    return arguments[at + 1]
}

let boxKind = option("--box", "page")
let keyCount = max(1, Int(option("--keys", "40")) ?? 40)
let updatesPerSecond = max(0, Double(option("--updates", "0")) ?? 0)
let rowCount = max(2, Int(option("--rows", "560")) ?? 560)
let transcriptShape = option("--shape", "walkthrough")
let typingKind = option("--typing", "plain")

// The script calls this after a run that could not put the input source back itself
if arguments.count > 2, arguments[1] == "--select-input" {
    exit(InputSource.select(arguments[2]) ? 0 : 1)
}
/// Keep this machine as busy as a Mac on which many apps draw at once, until the process is killed.
///
/// Why it exists: the Mac issue 98 was reported from ran some eighty browser processes and its window server used
/// a whole processor. Busy loops at the default priority do not show that: the threads of an app in front run
/// above them. This load is threads at the priority of an app in front, each busy half of the time, and a
/// full-screen window behind every other one whose picture changes on every frame, so the window server draws
/// all the time and what lies behind the see-through Mirror keeps changing. Run by scripts/hud-typing-bench.
///
/// @param threads - How many busy threads; four per processor core ask for two cores' worth each core.
func runLoad(threads: Int) -> Never {
    for _ in 0..<threads {
        let thread = Thread {
            while true {
                let end = ProcessInfo.processInfo.systemUptime + 0.004
                while ProcessInfo.processInfo.systemUptime < end {}
                usleep(4000)
            }
        }
        thread.qualityOfService = .userInteractive
        thread.start()
    }
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    var window: NSWindow?
    if let screen = NSScreen.main {
        let behind = NSWindow(contentRect: screen.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        behind.ignoresMouseEvents = true
        behind.isReleasedWhenClosed = false
        let view = NSView(frame: NSRect(origin: .zero, size: screen.frame.size))
        view.wantsLayer = true
        let gradient = CAGradientLayer()
        gradient.frame = view.bounds
        gradient.colors = [NSColor.systemBlue.cgColor, NSColor.systemPink.cgColor, NSColor.systemYellow.cgColor]
        gradient.startPoint = CGPoint(x: 0, y: 0)
        gradient.endPoint = CGPoint(x: 1, y: 1)
        let move = CABasicAnimation(keyPath: "locations")
        move.fromValue = [0, 0.1, 0.2]
        move.toValue = [0.8, 0.9, 1]
        move.duration = 1.5
        move.autoreverses = true
        move.repeatCount = .infinity
        gradient.add(move, forKey: "move")
        view.layer?.addSublayer(gradient)
        behind.contentView = view
        behind.orderBack(nil)
        window = behind
    }
    withExtendedLifetime(window) { app.run() }
    exit(0)
}

if arguments.count > 2, arguments[1] == "--load-only" {
    runLoad(threads: max(1, Int(arguments[2]) ?? 8))
}
/// Puts back what the run changed outside its scratch folder; called on every way out.
var restore: () -> Void = {}
let label = option("--label", "\(boxKind)")

func fail(_ message: String, code: Int32 = 1) -> Never {
    print("hud-typing-bench: \(message)")
    restore()
    exit(code)
}

// The same guard as the Mirror's pointer check: only the folder the script made for this run, and no live HUD
guard arguments.count > 1, !scratchFolder.hasPrefix("--"), stateDir == scratchFolder else {
    fail("the scratch folder must be the first argument; run scripts/hud-typing-bench, not this program")
}
let marker = "\(scratchFolder)/.hud-typing-bench"
let run = environment["HUD_TYPING_BENCH_RUN"] ?? ""
guard !run.isEmpty, (try? String(contentsOfFile: marker, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) == run else {
    fail("no marker of this run in \(scratchFolder); run scripts/hud-typing-bench, which makes a new folder each time")
}
try? FileManager.default.removeItem(atPath: marker)

// A run that hangs ends itself
signal(SIGALRM) { _ in _exit(1) }
alarm(240)

_ = NSApplication.shared
guard NSScreen.main != nil else { fail("no screen to draw on (no window server session): nothing was measured", code: 3) }
guard AXIsProcessTrusted(), CGPreflightPostEventAccess() else {
    fail("Accessibility is not allowed for this terminal (needed to post keys): nothing was measured", code: 3)
}

/// What the bench types into, and how it learns that a key arrived.
protocol TypingBox: AnyObject {
    /// How many changes the box has shown so far: a character, or a step of the input method's composition.
    var changes: Int { get }
    /// When the last change was reported, on the system's uptime clock.
    var changedAt: TimeInterval { get }
    /// True while the input method holds text that is not confirmed yet.
    var isComposing: Bool { get }
    /// The box's text as last reported.
    var text: String { get }
    /// Look for a change the box does not report by itself. Called between events while a key is awaited.
    func poll()
    /// True when the box has the keyboard.
    func hasKeyboard() -> Bool
}

/// The Mirror's page as the bench sees it: its Input box, in a tree whose page has one, and what a Transcript
/// costs it, in every tree. The page reports each change of its box after the frame that draws it.
///
/// Why it exists: the page runs in a process of its own, so the bench cannot read its box in the instant a key
/// lands. A listener put into the page posts the box's length once the browser has produced the next frame, and
/// the time that message reaches the HUD's process is what the user waits for, less the window server's own frame.
/// Under the HUD's own box the page still takes every Transcript: the bench counts them, so that both boxes are
/// measured beside the same work.
final class PageBox: NSObject, TypingBox, WKScriptMessageHandler {
    private let hud: HUD
    private(set) var changes = 0
    private(set) var changedAt: TimeInterval = 0
    private(set) var isComposing = false
    private(set) var text = ""

    init(hud: HUD) {
        self.hud = hud
        super.init()
        hud.mirrorPage.webView.configuration.userContentController.add(self, name: "typingBench")
    }

    /// The page reports by itself.
    func poll() {}

    /// Put the listener on the page's Input box.
    ///
    /// @returns False when the page has no Input box.
    func listen() -> Bool {
        var answer: Any?
        var done = false
        // Every character and every step of a composition counts as one change, reported after the frame that draws it
        let code = "(function(){var a=document.querySelector('textarea');if(!a)return 'none';var n=0,composing=false;"
            + "function report(){n++;var s={n:n,composing:composing,text:a.value};requestAnimationFrame(function(){"
            + "window.webkit.messageHandlers.typingBench.postMessage(s)})}"
            + "a.addEventListener('compositionstart',function(){composing=true;report()});"
            + "a.addEventListener('compositionupdate',report);"
            + "a.addEventListener('compositionend',function(){composing=false;report()});"
            + "a.addEventListener('input',report);return 'ok'})()"
        hud.mirrorPage.webView.evaluateJavaScript(code) { value, _ in
            answer = value
            done = true
        }
        _ = reach(within: 5) { done }
        return answer as? String == "ok"
    }

    /// What taking one Transcript cost the page, in milliseconds from the start of `receiveTranscript`: to its
    /// return, to the end of the page's own drawing pass (the microtasks queued by the call), and to the next frame.
    private(set) var takes: [(inCall: Double, drawn: Double, toFrame: Double)] = []

    /// Wrap the page's `receiveTranscript` so that it reports how long each Transcript took it.
    func timeTranscripts() {
        let code = "(function(){var m=window.dwMirror;if(!m||m.benchWrapped)return;var take=m.receiveTranscript;m.benchWrapped=true;"
            + "m.receiveTranscript=function(d){var a=performance.now();var r=take(d);var b=performance.now();var c=b;"
            + "Promise.resolve().then(function(){c=performance.now()});"
            + "requestAnimationFrame(function(){window.webkit.messageHandlers.typingBench.postMessage({inCall:b-a,drawn:c-a,toFrame:performance.now()-a})});return r}})()"
        hud.mirrorPage.webView.evaluateJavaScript(code, completionHandler: nil)
    }

    /// The processor time the page's process had used when the watch began, in seconds, and when that was.
    private var watchedFrom: (cpu: Double, at: TimeInterval)?

    /// Processor time the page's process has used so far, in seconds; nil when it cannot be read.
    private func processorSeconds() -> Double? {
        guard let pid = (hud.mirrorPage.webView.value(forKey: "_webProcessIdentifier") as? NSNumber)?.int32Value, pid > 0 else { return nil }
        var usage = rusage_info_v2()
        let result = withUnsafeMutablePointer(to: &usage) {
            $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V2, $0) }
        }
        guard result == 0 else { return nil }
        // The kernel counts in its own ticks: the timebase turns them into nanoseconds
        var timebase = mach_timebase_info_data_t()
        mach_timebase_info(&timebase)
        return Double(usage.ri_user_time + usage.ri_system_time) * Double(timebase.numer) / Double(timebase.denom) / 1e9
    }

    /// The scheduling priority `ps` shows for the page's process right now: 47 for a page the system counts as in
    /// front of the user, 20 or 4 for one it counts as in the background. Empty when it cannot be read.
    func schedulingPriority() -> String {
        guard let pid = (hud.mirrorPage.webView.value(forKey: "_webProcessIdentifier") as? NSNumber)?.int32Value, pid > 0 else { return "" }
        let ps = Process()
        ps.executableURL = URL(fileURLWithPath: "/bin/ps")
        ps.arguments = ["-o", "pri=", "-p", "\(pid)"]
        let pipe = Pipe()
        ps.standardOutput = pipe
        guard (try? ps.run()) != nil else { return "" }
        ps.waitUntilExit()
        return String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    /// Start a watch of the page: the processor time its process uses, and the longest gap between two of its frames.
    /// (A timer in the page would not do: WebKit holds a page's timers back, frames come at the display's rate.)
    func watchThread() {
        if let cpu = processorSeconds() { watchedFrom = (cpu, ProcessInfo.processInfo.systemUptime) }
        let code = "(function(){var w=window.dwBenchWatch={last:performance.now(),worst:0};"
            + "function tick(){var n=performance.now(),g=n-w.last;w.last=n;if(g>w.worst)w.worst=g;requestAnimationFrame(tick)}requestAnimationFrame(tick)})()"
        hud.mirrorPage.webView.evaluateJavaScript(code, completionHandler: nil)
    }

    /// What the watch saw since {@link watchThread}: the share of one processor the page's process used (nil when
    /// unread), and its longest gap between two frames in ms.
    func threadWatch() -> (share: Double?, worst: Double) {
        var answer: Any?
        var done = false
        hud.mirrorPage.webView.evaluateJavaScript("window.dwBenchWatch.worst") { value, _ in
            answer = value
            done = true
        }
        _ = reach(within: 5) { done }
        var share: Double?
        if let from = watchedFrom, let cpu = processorSeconds() {
            share = (cpu - from.cpu) / max(0.001, ProcessInfo.processInfo.systemUptime - from.at)
        }
        return (share, (answer as? NSNumber)?.doubleValue ?? 0)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        // What a Transcript cost the page
        if body["inCall"] != nil {
            func number(_ key: String) -> Double { (body[key] as? NSNumber)?.doubleValue ?? 0 }
            takes.append((number("inCall"), number("drawn"), number("toFrame")))
            return
        }
        // A change of the Input box
        changes = (body["n"] as? NSNumber)?.intValue ?? changes
        isComposing = (body["composing"] as? NSNumber)?.boolValue ?? false
        text = body["text"] as? String ?? text
        changedAt = ProcessInfo.processInfo.systemUptime
    }

    func hasKeyboard() -> Bool {
        var answer: Any?
        var done = false
        hud.mirrorPage.webView.evaluateJavaScript("document.activeElement===document.querySelector('textarea')&&document.hasFocus()") { value, _ in
            answer = value
            done = true
        }
        _ = reach(within: 5) { done }
        return (answer as? NSNumber)?.boolValue ?? false
    }
}

/// The HUD's own box: the Input box of hud/InputBox.swift, or in a tree from before it the older message box.
/// The bench looks at its text on each tick of the Mirror's display link: a change made since the last tick is on
/// screen with that frame, which is the same end the page's box is timed at.
final class NativeBox: NSObject, TypingBox {
    private let hud: HUD
    private(set) var changes = 0
    private(set) var changedAt: TimeInterval = 0
    private(set) var isComposing = false
    private(set) var text = ""
    /// The text and the marked range last seen: either one changing is a change the user sees.
    private var marked = NSRange(location: NSNotFound, length: 0)
    private var link: CADisplayLink?

    init(hud: HUD) {
        self.hud = hud
        super.init()
        if let view = hud.mirror.contentView {
            let link = view.displayLink(target: self, selector: #selector(frame))
            // Also while the bench takes events itself
            link.add(to: .main, forMode: .common)
            self.link = link
        }
    }

    /// The text view the user types into.
    private var editor: NSTextView? {
        #if NATIVE_INPUT_BOX
        return hud.inputBox.textView
        #else
        return hud.input.currentEditor() as? NSTextView
        #endif
    }

    /// A frame of the Mirror's display: what changed since the last one counts as shown now.
    @objc private func frame() {
        guard let editor else { return }
        let nowText = editor.string, nowMarked = editor.markedRange()
        guard nowText != text || !NSEqualRanges(nowMarked, marked) else { return }
        text = nowText
        marked = nowMarked
        isComposing = editor.hasMarkedText()
        changes += 1
        changedAt = ProcessInfo.processInfo.systemUptime
    }

    /// The display link reports by itself.
    func poll() {}

    func hasKeyboard() -> Bool {
        #if NATIVE_INPUT_BOX
        return hud.mirror.isKeyWindow && hud.mirror.firstResponder === hud.inputBox.textView
        #else
        return hud.mirror.isKeyWindow && hud.mirror.firstResponder is NSTextView && hud.input.currentEditor() != nil
        #endif
    }
}

/// Watches the HUD's main thread: a ping every 5 ms from another thread, whose wait on the main queue says how long
/// the thread was busy.
///
/// Why it exists: a key reaches the page through the HUD's main thread, and the page's frame comes back through it,
/// so a key can wait for either thread. The bench reports both, and the fix goes where the time is.
final class MainThreadWatch {
    /// How long each ping waited, in ms. Read and written on the main thread only.
    private var waits: [Double] = []
    private var isRunning = true

    func start() {
        Thread.detachNewThread { [weak self] in
            while self?.isRunning == true {
                let sent = ProcessInfo.processInfo.systemUptime
                DispatchQueue.main.async { self?.waits.append((ProcessInfo.processInfo.systemUptime - sent) * 1000) }
                usleep(5000)
            }
        }
    }

    /// The share of pings that waited over 10 ms (each stands for 5 ms of time), and the longest wait in ms.
    func stop() -> (share: Double, worst: Double) {
        isRunning = false
        guard !waits.isEmpty else { return (0, 0) }
        return (Double(waits.filter { $0 > 10 }.count) / Double(waits.count), waits.max() ?? 0)
    }
}

/// Rewrites the Transcript and the live state as a Bridge does while the agent works.
///
/// Why it has two shapes: what a Transcript costs the page depends on what its Rows hold. `walkthrough` is the mix
/// of a real walkthrough (read off the Transcript of one on 2026-12-16: 94 Rows in 103 KB, of them 47 tool calls
/// holding three quarters of the bytes, 20 prompts, 16 short replies with one table between them, 11 turn ends),
/// and each rewrite is a tool call that begins or ends, which is when a Bridge rewrites the file. `tables` is
/// replies of 18 code blocks and 18 tables each with the last reply growing: it shows what tables cost the page.
final class TranscriptWriter {
    private let folder: String
    private var timer: DispatchSourceTimer?
    /// `tables`: what the last reply grew by.
    private var tail = ""
    /// `walkthrough`: the tool calls added by the rewrites; the last one may still run.
    private var calls: [[String: Any]] = []
    private var written = 5200
    let rows: Int
    let shape: String

    init(folder: String, rows: Int, shape: String) {
        self.folder = folder
        self.rows = rows
        self.shape = shape
    }

    /// A text of the last Row the first Transcript holds: once the page shows it, the whole Transcript is drawn.
    var lastText: String { shape == "tables" ? "以上です（\(rows / 2 - 1)）" : "ここまでが最後の返事です" }

    /// What a shell command printed: lines of a log, about `bytes` long.
    private func printed(_ bytes: Int) -> [String: Any] {
        let line = "storage/logs/app.log:42 INFO 利用者 17 をグループ 3 に追加しました (membership.created)\n"
        return ["stdout": String(repeating: line, count: bytes / 60), "stderr": "", "interrupted": false, "isImage": false, "noOutputExpected": false]
    }

    /// One shell call that ended, with a command about `command` bytes long and about `output` bytes printed.
    private func shellCall(_ id: String, command: Int, output: Int) -> [String: Any] {
        ["kind": "tool", "id": id, "tool": "Bash",
         "input": ["command": String(repeating: "php artisan test --filter=Membership && ", count: max(1, command / 40)), "description": "テストを実行して結果を見る"],
         "isRunning": false, "isErrored": false, "isInterrupted": false, "ranMs": 1840, "output": printed(output)]
    }

    /// Rows in the mix of a real walkthrough: per turn a prompt, five tool calls, two short replies and the turn's end.
    private func walkthroughRows() -> [[String: Any]] {
        let prose = "この関数は、利用者とグループを結ぶ行を作ります。`membership` の行が無いと、権限の計算は先へ進みません。まず `attach` を呼び、次に `sync` で余分な行を消します。"
        var items: [[String: Any]] = []
        var turn = 0
        while items.count < rows - 1 {
            items.append(["kind": "prompt", "id": "p\(turn)", "text": "質問 \(turn): メンバーシップの行はどこで作られますか？", "origin": "composer"])
            items.append(shellCall("t\(turn)a", command: 600, output: 280))
            items.append(["kind": "tool", "id": "t\(turn)b", "tool": "Read", "input": ["file_path": "/srv/app/Models/Membership.php"],
                          "isRunning": false, "isErrored": false, "isInterrupted": false, "ranMs": 12,
                          "output": ["type": "text", "file": ["filePath": "/srv/app/Models/Membership.php", "numLines": 34, "startLine": 1, "totalLines": 34,
                                                             "content": String(repeating: "    public function attach(User $user, Group $group): void\n", count: 34)]]])
            items.append(shellCall("t\(turn)c", command: 1700, output: 4000))
            items.append(["kind": "reply", "id": "r\(turn)a", "text": prose + "\n\n- 一つ目: 行を作る\n- 二つ目: 余分な行を消す\n- 三つ目: 権限を計算し直す", "isFirstOfReply": true])
            items.append(shellCall("t\(turn)d", command: 190, output: 1000))
            items.append(shellCall("t\(turn)e", command: 120, output: 0))
            var answer = prose + prose + "\n\n" + prose
            // One reply in four holds a code block, one in eight a table
            if turn % 4 == 0 { answer += "\n\n```php\nforeach ($members as $member) {\n    $this->attach($member, $group);\n}\n```" }
            if turn % 8 == 0 { answer += "\n\n| 列 | 意味 |\n| --- | --- |\n| user_id | 利用者 |\n| group_id | グループ |" }
            items.append(["kind": "reply", "id": "r\(turn)b", "text": answer, "isFirstOfReply": true])
            items.append(["kind": "turn-duration", "id": "d\(turn)", "word": "Churned", "durationMs": 48_000 + turn])
            turn += 1
        }
        items.append(["kind": "reply", "id": "r-last", "text": "ここまでが最後の返事です。", "isFirstOfReply": true])
        return items + calls
    }

    /// Prompts and replies with 18 code blocks and 18 tables each; the last reply grows.
    private func tableRows() -> [[String: Any]] {
        let block = "この関数は、利用者とグループを結ぶ行を作ります。`membership` の行が無いと、権限の計算は先へ進みません。\n\n"
            + "```php\nforeach ($members as $member) {\n    $this->attach($member, $group);\n}\n```\n\n| 列 | 意味 |\n| --- | --- |\n| user_id | 利用者 |\n| group_id | グループ |\n"
        var items: [[String: Any]] = []
        for index in 0..<(rows / 2) {
            items.append(["kind": "prompt", "id": "p\(index)", "text": "質問 \(index): メンバーシップって何？", "origin": "composer"])
            let text = String(repeating: block, count: 18) + "\n\n以上です（\(index)）。" + (index == rows / 2 - 1 ? tail : "")
            items.append(["kind": "reply", "id": "r\(index)", "text": text, "isFirstOfReply": true])
        }
        return items
    }

    /// The Transcript as the file holds it, and how many Rows it has.
    func document() -> (json: String, rows: Int) {
        let items = shape == "tables" ? tableRows() : walkthroughRows()
        // The Session's id comes first, as a Bridge writes it: the HUD reads it from the document's first bytes
        let rowsJSON = String(data: (try? JSONSerialization.data(withJSONObject: items)) ?? Data(), encoding: .utf8) ?? "[]"
        return ("{\"v\":1,\"sessionId\":\"typing-bench-session\",\"dropped\":0,\"rows\":\(rowsJSON)}", items.count)
    }

    /// How many Rows the Transcript last written holds.
    private(set) var rowsWritten = 0

    func write() {
        let now = document()
        rowsWritten = now.rows
        try? now.json.write(toFile: "\(folder)/bridge/mirror-transcript.json", atomically: true, encoding: .utf8)
        let live = "{\"v\":1,\"isBusy\":true,\"startedAt\":1795000000000,\"spinner\":{\"word\":\"Puzzling\",\"suffix\":\"…\",\"mode\":\"responding\"},\"responseLength\":\(written),\"effort\":\"medium\",\"hints\":[\"esc to interrupt\"]}"
        try? live.write(toFile: "\(folder)/bridge/mirror-live.json", atomically: true, encoding: .utf8)
    }

    /// What one rewrite changes: a tool call begins, or the one that runs ends with what it printed (`walkthrough`);
    /// the last reply grows by a sentence (`tables`).
    private func step() {
        written += 40
        guard shape != "tables" else {
            tail += " 続きの文です。"
            return
        }
        if var last = calls.last, last["isRunning"] as? Bool == true {
            last["isRunning"] = false
            last["ranMs"] = 950
            last["output"] = printed(1800)
            calls[calls.count - 1] = last
        } else {
            calls.append(["kind": "tool", "id": "live\(calls.count)", "tool": "Bash",
                          "input": ["command": "php artisan test --filter=Membership", "description": "テストを実行して結果を見る"],
                          "isRunning": true, "isErrored": false, "isInterrupted": false])
        }
    }

    /// Write again `perSecond` times a second, off the main thread, as another process would.
    func start(perSecond: Double) {
        guard perSecond > 0 else { return }
        let source = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
        source.schedule(deadline: .now() + 1 / perSecond, repeating: 1 / perSecond)
        source.setEventHandler { [weak self] in
            guard let self else { return }
            self.step()
            self.write()
        }
        source.resume()
        timer = source
    }
}

let hud = startHUD()
hud.speak = { _ in }

Timer.scheduledTimer(withTimeInterval: 0.3, repeats: false) { _ in
    let writer = TranscriptWriter(folder: scratchFolder, rows: rowCount, shape: transcriptShape)
    let box: TypingBox
    // The page as it is in this row: shown with the Transcript whenever the script put it there, whichever box is typed into
    var page: PageBox?
    if exists(mirrorPagePath) {
        writer.write()
        guard reach(within: 30, { hud.panel.isVisible && hud.mirror.isVisible && hud.mirrorPage.isReady && !hud.mirrorPage.webView.isHidden }) else {
            fail("the Mirror's page did not come up within 30 s")
        }
        // The long Transcript has reached the page once its last Row is drawn
        var drawn = false
        _ = reach(within: 30) {
            hud.mirrorPage.webView.evaluateJavaScript("document.body.innerText.indexOf('\(writer.lastText)')>=0") { value, _ in drawn = (value as? NSNumber)?.boolValue ?? false }
            return drawn
        }
        guard drawn else { fail("the page did not draw the long Transcript within 30 s") }
        let shown = PageBox(hud: hud)
        shown.timeTranscripts()
        page = shown
        // --watch N: type nothing; say every 2 s for N s what priority the page's process runs at and how the
        // window server counts the HUD's windows, with the Mirror as the walkthrough left it (not summoned)
        if let seconds = Int(option("--watch", "")), seconds > 0 {
            for tick in 0..<(seconds / 2) {
                spin(2)
                let front = NSWorkspace.shared.frontmostApplication?.localizedName ?? "?"
print("watch t=\((tick + 1) * 2)s priority=\(shown.schedulingPriority()) front=\(front) active=\(NSApp.isActive) mirror: key=\(hud.mirror.isKeyWindow) visible=\(hud.mirror.occlusionState.contains(.visible)) page hidden=\(hud.mirrorPage.webView.isHiddenOrHasHiddenAncestor)")
            }
            for window in NSApp.windows where window.isVisible {
                print("window \(type(of: window)) level=\(window.level.rawValue) opaque=\(window.isOpaque) alpha=\(window.alphaValue) frame=\(window.frame) visible=\(window.occlusionState.contains(.visible))")
            }
            exit(0)
        }
    } else {
        // No page: the HUD shows its feed
        guard reach(within: 20, { hud.panel.isVisible && hud.mirror.isVisible }) else {
            fail("the Mirror did not come up within 20 s")
        }
    }
    if boxKind == "page" {
        guard let page, page.listen() else { fail("the page has no Input box: this tree's box is the HUD's own (--box native)") }
        box = page
    } else {
        box = NativeBox(hud: hud)
    }
    hud.summonMirror()
    guard reach(within: 10, { box.hasKeyboard() }) else { fail("the box did not take the keyboard within 10 s") }
    // The rewrites reach a page only: without one there is nothing to rewrite for
    writer.start(perSecond: page == nil ? 0 : updatesPerSecond)
    spin(1.0)
    let mainThread = MainThreadWatch()
    mainThread.start()
    page?.watchThread()

    // Japanese: the romaji of にほんご, Space to convert, Return to confirm, through the system's input method
    let isJapanese = typingKind == "japanese"
    if isJapanese {
        let before = InputSource.current()
        // The script puts the input source back when this run cannot (it reads the id from this file). The file is
        // there before the source changes: a run that ends between the two would leave the Mac on Japanese input
        // with nothing that says what to put back
        if let before {
            do {
                try before.write(toFile: "\(scratchFolder)/input-source", atomically: true, encoding: .utf8)
            } catch {
                fail("the input source to put back could not be noted (\(error.localizedDescription)): nothing was measured")
            }
        }
        guard InputSource.select(InputSource.japanese) else {
            try? FileManager.default.removeItem(atPath: "\(scratchFolder)/input-source")
            fail("the system has no Japanese input method (romaji): nothing was measured", code: 3)
        }
        if let before {
            restore = {
                if InputSource.select(before) { try? FileManager.default.removeItem(atPath: "\(scratchFolder)/input-source") }
            }
        }
        // The input method starts with the first key that needs it
        spin(1.0)
    }
    // Plain typing deletes too: Delete was the key that took 3 s in the report of issue 98
    let sequence: [CGKeyCode] = isJapanese
        ? [CGKeyCode(kVK_ANSI_N), CGKeyCode(kVK_ANSI_I), CGKeyCode(kVK_ANSI_H), CGKeyCode(kVK_ANSI_O), CGKeyCode(kVK_ANSI_N), CGKeyCode(kVK_ANSI_G),
           CGKeyCode(kVK_ANSI_O), CGKeyCode(kVK_Space), CGKeyCode(kVK_Return)]
        : [CGKeyCode(kVK_ANSI_A), CGKeyCode(kVK_ANSI_B), CGKeyCode(kVK_ANSI_C), CGKeyCode(kVK_Delete)]
    var sawComposition = false
    let source = CGEventSource(stateID: .hidSystemState)
    var times: [Double] = []
    var lost = 0
    // What the page took before the first key (the warm-up) says nothing about the keys
    let takenBeforeTheKeys = page?.takes.count ?? 0
    // The priority of the page's process, read at every tenth key
    var priorities: [String] = []
    for key in 0..<keyCount {
        if key % 10 == 0, let page { priorities.append(page.schedulingPriority()) }
        let code = sequence[key % sequence.count]
        // A Mirror that is no longer the key window gets no key: the next one would go to whatever has the keyboard
        // now. The window's own word for it costs nothing and is asked before the key's clock starts (asking the
        // page's box would run a script in the page before every key it is timed on)
        guard hud.mirror.isKeyWindow else {
            fail("\(label): the Mirror lost the keyboard before key \(key + 1) of \(keyCount): no further key is posted, and nothing was measured")
        }
        box.poll()
        let before = box.changes
        let posted = ProcessInfo.processInfo.systemUptime
        // The key, pressed and released, as a keyboard makes it
        CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true)?.post(tap: .cghidEventTap)
        CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)?.post(tap: .cghidEventTap)
        // A key that shows nothing within 5 s counts as lost
        let end = Date().addingTimeInterval(5)
        while Date() < end, !(box.changes > before && box.changedAt >= posted) {
            if let event = NSApp.nextEvent(matching: .any, until: Date().addingTimeInterval(0.002), inMode: .default, dequeue: true) {
                NSApp.sendEvent(event)
            }
            box.poll()
        }
        // Its own five seconds on the uptime clock: a change the last turn of the pump brought in after them is a
        // lost key, not a sample of more than five seconds
        if box.changes > before && box.changedAt >= posted && box.changedAt - posted <= 5 {
            times.append((box.changedAt - posted) * 1000)
        } else {
            lost += 1
            // A key that showed nothing: with the keyboard gone from the box, the next keys would go to whatever
            // has it now. Looked at only here, so a run that loses no key does no more work than before
            if !box.hasKeyboard() {
                fail("\(label): the box lost the keyboard at key \(key + 1) of \(keyCount): no further key is posted, and nothing was measured")
            }
        }
        if box.isComposing { sawComposition = true }
        // Without the input method the letters would go in as they are and Return would send them: stop there
        if isJapanese, key == 0, !sawComposition {
            fail("the Japanese input method did not take the first key (the box shows \(String(reflecting: box.text))): nothing was measured", code: 3)
        }
        // A person's pace: about seven keys a second
        spin(0.15)
    }
    // What the page took between the first key and the last: read here, before anything after the keys runs
    let takenWhileTyping = Array((page?.takes ?? []).dropFirst(takenBeforeTheKeys))
    times.sort()
    func at(_ share: Double) -> String {
        guard !times.isEmpty else { return "-" }
        return String(format: "%.0f", times[min(times.count - 1, Int((Double(times.count) * share).rounded(.down)))])
    }
    let size = ((try? FileManager.default.attributesOfItem(atPath: "\(scratchFolder)/bridge/mirror-transcript.json"))?[.size] as? NSNumber)?.intValue ?? 0
    // Which thread the keys waited for: the page's, read before the HUD's watch stops
    let pageThread = page?.threadWatch()
    let hudThread = mainThread.stop()
    var cost = String(format: "\tHUD main thread busy=%.0f%% (longest %.0f ms)", hudThread.share * 100, hudThread.worst)
    if let pageThread {
        let share = pageThread.share.map { String(format: "%.0f%% of a processor", $0 * 100) } ?? "unread"
        cost += "\tpage's process=\(share) (longest gap between frames \(String(format: "%.0f", pageThread.worst)) ms)"
    }
    if page != nil {
        let seen = hud.mirror.occlusionState.contains(.visible) ? "visible" : "not visible"
        cost += "\tpage's process priority=\(Set(priorities).sorted().joined(separator: ",")), Mirror's window \(seen) to the window server"
        // Every window of the HUD, for the run's log: which one covers the Mirror when it is not counted as visible
        for window in NSApp.windows where window.isVisible {
            FileHandle.standardError.write(Data("window \(type(of: window)) level=\(window.level.rawValue) opaque=\(window.isOpaque) alpha=\(window.alphaValue) frame=\(window.frame) visible=\(window.occlusionState.contains(.visible))\n".utf8))
        }
    }
    if !takenWhileTyping.isEmpty {
        func median(_ values: [Double]) -> Double { values.sorted()[values.count / 2] }
        cost += String(format: "\ttranscripts taken=%d, each: %.0f ms in the call, %.0f ms drawn, %.0f ms to the next frame (medians)",
                       takenWhileTyping.count, median(takenWhileTyping.map(\.inCall)), median(takenWhileTyping.map(\.drawn)), median(takenWhileTyping.map(\.toFrame)))
    }
    restore()
    // A row with rewrites measures nothing unless the page took them while the keys were typed: the ones it took
    // in the warm-up before the first key do not count
    if updatesPerSecond > 0, takenWhileTyping.isEmpty {
        fail("\(label): the page took no Transcript while the keys were typed: the row does not show what the rewrites cost")
    }
    // What the keys make: a, b, c and Delete leave "ab" each round; each whole round of the Japanese keys leaves 日本語
    // (a round cut off leaves a composition after them, which is not compared: whole rounds leave nothing after them)
    var made = ""
    if isJapanese {
        made = String(repeating: "日本語", count: keyCount / sequence.count)
    } else {
        for key in 0..<keyCount {
            if key % 4 == 3 { made.removeLast() } else { made.append(["a", "b", "c"][key % 4]) }
        }
    }
    let shown = box.text
    let endsInARoundCutOff = isJapanese && keyCount % sequence.count != 0
    let isRight = endsInARoundCutOff ? shown.hasPrefix(made) : shown == made
    let verdict = isRight ? "ok" : "wrong (\(String(reflecting: String(shown.suffix(16)))), expected \(String(reflecting: String(made.suffix(16)))))"
    print("\(label)\tbox=\(boxKind)\tkeys=\(keyCount)\tmedian=\(at(0.5)) ms\tp95=\(at(0.95)) ms\tworst=\(at(1.0)) ms\tlost=\(lost)\ttext=\(verdict)\ttranscript=\(size / 1024) KB in \(writer.rowsWritten) Rows\(cost)")
    exit(0)
}
NSApplication.shared.run()
